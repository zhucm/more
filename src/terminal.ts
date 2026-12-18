import { spawn } from 'node-pty';
import { shellAdapter } from './platform';
import type { AgentLaunch } from './shells/types';

export function createTerminal(cwd: string, cols: number, rows: number, agentLaunch?: AgentLaunch) {
  const launch = shellAdapter(process.platform, process.arch).createLaunch(cwd, agentLaunch);
  return spawn(launch.executable, launch.args, {
    cwd, cols, rows, name: 'xterm-256color', ...launch.ptyOptions,
    env: { ...launch.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' },
  });
}
