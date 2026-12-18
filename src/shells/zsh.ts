import { basename, dirname, isAbsolute, join } from 'node:path';
import { agents } from '../agents';
import { loginEnvironment } from '../environment';
import type { AgentLaunch, ShellAdapter } from './types';

export const zsh: ShellAdapter = { displayName: 'zsh', createLaunch };

function createLaunch(cwd: string, agentLaunch?: AgentLaunch) {
  if (agentLaunch && (!isAbsolute(agentLaunch.executable) || (agentLaunch.id !== undefined && !/^[a-zA-Z0-9_-]+$/.test(agentLaunch.id)))) {
    throw new Error('Agent CLI 启动参数无效');
  }
  const env = loginEnvironment();
  const appRoot = dirname(__dirname);
  // zsh runs outside Electron and needs the unpacked startup files.
  const startup = basename(appRoot) === 'app.asar'
    ? join(appRoot + '.unpacked', basename(__dirname), 'zsh-init')
    : join(__dirname, 'zsh-init');
  return {
    executable: '/bin/zsh',
    args: ['-l'],
    env: {
      ...env,
      ZDOTDIR: startup,
      MORE_AGENTS: Object.keys(agents).join(' '),
      MORE_PROJECT_CWD: cwd,
      MORE_USER_ZDOTDIR: process.env.ZDOTDIR ?? '',
      MORE_AGENT: agentLaunch?.agent ?? 'codex',
      MORE_AGENT_EXECUTABLE: agentLaunch?.executable ?? '',
      MORE_RESUME_ID: agentLaunch?.id ?? '',
    },
  };
}
