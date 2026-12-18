import type { Agent } from '../agents';

export interface AgentLaunch {
  agent?: Agent;
  executable: string;
  id?: string;
}

export interface ShellLaunch {
  executable: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  ptyOptions?: { useConptyDll?: boolean };
}

export interface ShellAdapter {
  displayName: string;
  createLaunch(cwd: string, agentLaunch?: AgentLaunch): ShellLaunch;
}
