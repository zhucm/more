import { spawnSync } from 'node:child_process';

let cached: NodeJS.ProcessEnv | undefined;

export function parseLoginEnvironment(output: string): NodeJS.ProcessEnv {
  const start = output.indexOf('\0MORE_LOGIN_ENV\0');
  const end = output.lastIndexOf('\0MORE_LOGIN_END\0');
  if (start < 0 || end <= start) throw new Error('登录 zsh 的环境输出格式无效');
  return Object.fromEntries(output.slice(start + '\0MORE_LOGIN_ENV\0'.length, end)
    .split('\0')
    .filter(entry => /^[a-zA-Z_][a-zA-Z0-9_]*=/.test(entry))
    .map(entry => [entry.slice(0, entry.indexOf('=')), entry.slice(entry.indexOf('=') + 1)]));
}

export function loginEnvironment(): NodeJS.ProcessEnv {
  if (process.platform !== 'darwin') return process.env;
  if (cached) return cached;
  const result = spawnSync('/bin/zsh', ['-ilc', "printf '\\0MORE_LOGIN_ENV\\0'; /usr/bin/env -0; printf '\\0MORE_LOGIN_END\\0'"], {
    encoding: 'utf8', timeout: 5000, maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
  });
  try {
    if (result.error || result.status !== 0) throw new Error('登录 zsh 环境读取失败');
    cached = parseLoginEnvironment(result.stdout);
  } catch {
    console.warn('无法读取登录 zsh 环境，使用进程环境。', (result.error as NodeJS.ErrnoException | undefined)?.code ?? result.status);
    cached = process.env;
  }
  return cached;
}
