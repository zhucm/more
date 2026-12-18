import { spawn, spawnSync } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { accessSync, closeSync, constants, existsSync, openSync, readSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import type { CodexSession } from './bridge';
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

export function listSessions(executable: string, cwd: string): Promise<CodexSession[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, ['app-server'], { cwd: process.platform === 'darwin' ? homedir() : cwd,
      env: loginEnvironment(), windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    const lines = createInterface({ input: child.stdout });
    let finished = false;
    const timeout = setTimeout(() => finish(new Error('查询 Codex 会话超时')), 12000);
    function finish(error?: Error, sessions: CodexSession[] = []) {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      lines.close();
      child.stdin.end();
      child.kill();
      if (error) reject(error);
      else resolve(sessions);
    }
    const send = (message: object) => child.stdin.write(JSON.stringify(message) + '\n');
    child.once('error', finish);
    child.once('exit', () => finish(new Error('Codex 会话查询提前结束')));
    lines.on('line', line => {
      try {
        const message = JSON.parse(line);
        if (message.id === 0) {
          if (message.error) throw new Error('Codex 无法读取会话列表');
          send({ method: 'initialized', params: {} });
          send({ id: 1, method: 'thread/list', params: { cwd, limit: 1000, sortKey: 'updated_at', archived: false } });
        } else if (message.id === 1) {
          if (message.error) throw new Error('Codex 无法读取会话列表');
          const data = Array.isArray(message.result?.data) ? message.result.data : [];
          finish(undefined, data.filter((item: any) => typeof item.id === 'string' && /^[a-zA-Z0-9_-]+$/.test(item.id))
            .map((item: any) => {
              const updatedAt = item.updatedAt ?? item.updated_at ?? item.createdAt ?? item.created_at;
              return { id: item.id, name: typeof item.name === 'string' ? item.name : null, agent: 'codex',
                updatedAt: typeof updatedAt === 'string' ? updatedAt :
                  typeof updatedAt === 'number' ? new Date(updatedAt < 1e12 ? updatedAt * 1000 : updatedAt).toISOString() : '' };
            }));
        }
      } catch (error) { finish(error instanceof Error ? error : new Error('Codex 会话查询失败')); }
    });
    send({ id: 0, method: 'initialize', params: { clientInfo: { name: 'more', title: 'more', version: '0.1.0' } } });
  });
}

export async function readRateLimits(): Promise<{ agent: 'codex'; fiveHour?: number; weekly?: number }> {
  const codexHome = process.env.CODEX_HOME || join(homedir(), '.codex');
  const sessionsPath = join(codexHome, 'sessions');
  const files: { path: string; modified: number }[] = [];
  async function collect(directory: string) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await collect(path);
      else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
        files.push({ path, modified: (await stat(path)).mtimeMs });
      }
    }
  }
  try {
    await collect(sessionsPath);
  } catch {
    return { agent: 'codex' };
  }
  files.sort((a, b) => b.modified - a.modified);
  for (const file of files) {
    let snapshot: any;
    const lines = createInterface({ input: createReadStream(file.path), crlfDelay: Infinity });
    for await (const line of lines) {
      try {
        const event = JSON.parse(line);
        if (event.type === 'event_msg' && event.payload?.rate_limits) snapshot = event.payload.rate_limits;
      } catch {
        // Skip incomplete or malformed JSONL records.
      }
    }
    const primary = snapshot?.primary;
    const secondary = snapshot?.secondary;
    if (!Number.isFinite(primary?.used_percent) || !Number.isFinite(secondary?.used_percent)) continue;
    return {
      agent: 'codex',
      fiveHour: Math.max(0, Math.min(100, 100 - primary.used_percent)),
      weekly: Math.max(0, Math.min(100, 100 - secondary.used_percent)),
    };
  }
  return { agent: 'codex' };
}
