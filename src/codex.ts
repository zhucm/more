import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { createInterface } from 'node:readline';
import type { CodexSession } from './bridge';

export function findCodex(): string {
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
  throw new Error('找不到 Codex CLI');
}

export function findLatestSession(executable: string, cwd: string): Promise<CodexSession | null> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, ['app-server'], { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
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
            cwd, limit: 1, sortKey: 'updated_at', archived: false,
          } });
          return;
        }
        const thread = message.result.data[0];
        if (!thread) return finish();
        if (typeof thread.id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(thread.id)) throw new Error('Codex 返回的会话 ID 无效');
        finish(undefined, { id: thread.id, name: typeof thread.name === 'string' ? thread.name : null });
      } catch (error) {
        finish(error instanceof Error ? error : new Error('Codex 会话查询失败'));
      }
    });
    send({ id: 0, method: 'initialize', params: { clientInfo: { name: 'more', title: 'more', version: '0.1.0' } } });
  });
}
