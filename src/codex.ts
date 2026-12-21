import { spawn, spawnSync } from 'node:child_process';
import { accessSync, closeSync, constants, existsSync, openSync, readSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import type { CodexRateLimits, CodexSession } from './bridge';
import { loginEnvironment } from './environment';

export function findCodex(): string | undefined {
  if (process.platform === 'darwin' && process.arch === 'x64') {
    try {
      return findMacCodex(loginEnvironment());
    } catch {
      return undefined;
    }
  }
  return findWindowsCodex();
}

function findWindowsCodex(): string | undefined {
  const directories = (process.env.PATH ?? '').split(delimiter).filter(Boolean).map(path => path.replace(/^"|"$/g, ''));
  if (process.env.APPDATA) directories.push(join(process.env.APPDATA, 'npm'));
  const target = process.arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc';
  for (const directory of directories) {
    const codex = join(directory, 'node_modules', '@openai', 'codex');
    const vendor = [codex, join(codex, 'node_modules', '@openai', `codex-win32-${process.arch}`),
      join(directory, 'node_modules', '@openai', `codex-win32-${process.arch}`)];
    const executable = [join(directory, 'codex.exe'), ...vendor.map(path => join(path, 'vendor', target, 'bin', 'codex.exe'))].find(existsSync);
    if (executable) return executable;
  }
}

function macExecutable(path: string, allowScript: boolean) {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    if (allowScript) {
      const descriptor = openSync(path, 'r');
      try {
        const header = Buffer.alloc(2);
        if (readSync(descriptor, header, 0, 2, 0) === 2 && header.toString() === '#!') return true;
      } finally {
        closeSync(descriptor);
      }
    }
    const result = spawnSync('/usr/bin/file', ['-Lb', path], {
      encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'],
    });
    return result.status === 0 && /Mach-O[^\n]*\bx86_64\b/.test(result.stdout);
  } catch {
    return false;
  }
}

export function findMacCodex(env: NodeJS.ProcessEnv): string {
  const directories = [...(env.PATH ?? '').split(':').filter(Boolean), '/usr/local/bin',
    join(env.HOME ?? homedir(), '.local', 'bin')].map(directory => resolve(directory));
  const moduleRoots = directories.map(directory => resolve(directory, '../lib/node_modules'));
  const prefix = env.npm_config_prefix ?? env.NPM_CONFIG_PREFIX;
  if (prefix) moduleRoots.push(resolve(prefix, 'lib/node_modules'));
  const vendorPath = ['vendor', 'x86_64-apple-darwin', 'bin', 'codex'];
  function vendorCandidates(root: string) {
    return [
      join(root, 'codex', ...vendorPath),
      join(root, 'codex', 'node_modules', '@openai', 'codex-darwin-x64', ...vendorPath),
      join(root, 'codex-darwin-x64', ...vendorPath),
    ];
  }
  for (const directory of new Set(directories)) {
    const executable = join(directory, 'codex');
    if (!macExecutable(executable, true)) continue;
    const target = realpathSync(executable);
    if (target.endsWith('/@openai/codex/bin/codex.js')) {
      const vendor = vendorCandidates(resolve(dirname(target), '../..')).find(path => macExecutable(path, false));
      if (vendor) return vendor;
      continue;
    }
    return executable;
  }
  for (const root of new Set(moduleRoots)) {
    const vendor = vendorCandidates(join(root, '@openai')).find(path => macExecutable(path, false));
    if (vendor) return vendor;
  }
  const npm = spawnSync('npm', ['root', '-g'], {
    env, encoding: 'utf8', timeout: 3000, maxBuffer: 64 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (npm.status === 0 && npm.stdout.trim().startsWith('/')) {
    const vendor = vendorCandidates(join(npm.stdout.trim(), '@openai')).find(path => macExecutable(path, false));
    if (vendor) return vendor;
  }
  throw new Error('找不到适用于 macOS Intel 的 Codex CLI');
}

export function findLatestSession(executable: string, cwd: string, searchTerm?: string): Promise<CodexSession | null> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, ['app-server'], {
      cwd: process.platform === 'darwin' ? homedir() : cwd, env: loginEnvironment(), windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    });
    const lines = createInterface({ input: child.stdout });
    let finished = false;
    const timeout = setTimeout(() => finish(new Error('查询 Codex 会话超时')), 12000);
    function finish(error?: Error, session: CodexSession | null = null) {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      lines.close();
      child.stdin.end();
      child.kill();
      if (error) reject(error);
      else resolve(session);
    }
    const send = (message: object) => child.stdin.write(JSON.stringify(message) + '\n');
    child.once('error', finish);
    child.stdin.on('error', finish);
    child.once('exit', () => finish(new Error('Codex 会话查询提前结束')));
    lines.on('line', line => {
      try {
        const message = JSON.parse(line);
        if (message.id !== 0 && message.id !== 1) return;
        if (message.error) throw new Error('Codex 无法读取会话列表');
        if (message.id === 0) {
          send({ method: 'initialized', params: {} });
          send({ id: 1, method: 'thread/list', params: {
            cwd, limit: searchTerm ? 20 : 1, sortKey: 'updated_at', archived: false, searchTerm,
          } });
          return;
        }
        const thread = searchTerm
          ? message.result.data.find((item: { name?: unknown }) => item.name === searchTerm)
          : message.result.data[0];
        if (!thread) return finish();
        if (typeof thread.id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(thread.id)) throw new Error('Codex 返回的会话 ID 无效');
        finish(undefined, { id: thread.id, name: typeof thread.name === 'string' ? thread.name : null, agent: 'codex' });
      } catch (error) {
        finish(error instanceof Error ? error : new Error('Codex 会话查询失败'));
      }
    });
    send({ id: 0, method: 'initialize', params: { clientInfo: { name: 'more', title: 'more', version: '0.1.0' } } });
  });
}

function queryCodex(executable: string, cwd: string, method: string, params: object): Promise<any> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, ['app-server'], { cwd: process.platform === 'darwin' ? homedir() : cwd,
      env: loginEnvironment(), windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    const lines = createInterface({ input: child.stdout });
    let finished = false;
    const timeout = setTimeout(() => finish(new Error('查询 Codex 超时')), 12000);
    function finish(error?: Error, result?: unknown) {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      lines.close();
      child.stdin.end();
      child.kill();
      if (error) reject(error);
      else resolve(result);
    }
    const send = (message: object) => child.stdin.write(JSON.stringify(message) + '\n');
    child.once('error', finish);
    child.stdin.on('error', finish);
    child.once('exit', () => finish(new Error('Codex 查询提前结束')));
    lines.on('line', line => {
      try {
        const message = JSON.parse(line);
        if (message.id === 0) {
          if (message.error) throw new Error('Codex 查询失败');
          send({ method: 'initialized', params: {} });
          send({ id: 1, method, params });
        } else if (message.id === 1) {
          if (message.error) throw new Error('Codex 查询失败');
          finish(undefined, message.result);
        }
      } catch (error) { finish(error instanceof Error ? error : new Error('Codex 查询失败')); }
    });
    send({ id: 0, method: 'initialize', params: { clientInfo: { name: 'more', title: 'more', version: '0.1.0' } } });
  });
}

export async function listSessions(executable: string, cwd: string): Promise<CodexSession[]> {
  const result = await queryCodex(executable, cwd, 'thread/list', { cwd, limit: 1000, sortKey: 'updated_at', archived: false });
  const data = Array.isArray(result?.data) ? result.data : [];
  return data.filter((item: any) => typeof item.id === 'string' && /^[a-zA-Z0-9_-]+$/.test(item.id))
    .map((item: any) => {
      const updatedAt = item.updatedAt ?? item.updated_at ?? item.createdAt ?? item.created_at;
      return { id: item.id, name: typeof item.name === 'string' ? item.name : null, agent: 'codex',
        updatedAt: typeof updatedAt === 'string' ? updatedAt :
          typeof updatedAt === 'number' ? new Date(updatedAt < 1e12 ? updatedAt * 1000 : updatedAt).toISOString() : '' };
    });
}

export function parseCodexRateLimits(result: any): CodexRateLimits {
  const limits = result?.rateLimitsByLimitId?.codex ?? result?.rateLimits;
  if (!limits || (limits.limitId && limits.limitId !== 'codex')) return { agent: 'codex' };
  const resetsAt: NonNullable<CodexRateLimits['resetsAt']> = {};
  const remaining = (minutes: number, key: 'fiveHour' | 'weekly') => {
    const window = [limits.primary, limits.secondary].find(item => item?.windowDurationMins === minutes);
    if (Number.isFinite(window?.resetsAt)) resetsAt[key] = window.resetsAt * 1000;
    return Number.isFinite(window?.usedPercent) ? Math.max(0, Math.min(100, 100 - window.usedPercent)) : undefined;
  };
  return { agent: 'codex', fiveHour: remaining(300, 'fiveHour'), weekly: remaining(10080, 'weekly'), resetsAt };
}

let pendingUsage: Promise<CodexRateLimits> | undefined;

export function readRateLimits(): Promise<CodexRateLimits> {
  if (pendingUsage) return pendingUsage;
  const executable = findCodex();
  if (!executable) return Promise.resolve({ agent: 'codex' });
  pendingUsage = queryCodex(executable, homedir(), 'account/rateLimits/read', {})
    .then(parseCodexRateLimits)
    .catch((): CodexRateLimits => ({ agent: 'codex' }))
    .finally(() => { pendingUsage = undefined; });
  return pendingUsage;
}
