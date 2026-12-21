export const agents = {
  codex: { name: 'Codex', logo: 'codex-color.svg' },
  grok: { name: 'Grok', logo: 'grok.svg' },
  kimi: { name: 'Kimi', logo: 'kimi-color.svg' },
  deepseek: { name: 'DeepSeek', logo: 'deepseek-color.svg' },
  claude: { name: 'Claude Code', logo: 'claudecode-color.svg' },
  gemini: { name: 'Gemini', logo: 'gemini-color.svg' },
  agy: { name: 'Antigravity', logo: 'antigravity-color.svg' },
  copilot: { name: 'GitHub Copilot', logo: 'githubcopilot.svg' },
  opencode: { name: 'OpenCode', logo: 'opencode.svg' },
};

export type Agent = keyof typeof agents;

export function lightAgentLogo(agent: Agent) {
  return 'agent-icons/map/' + agents[agent].logo;
}

export function knownAgent(value: string | undefined): Agent | undefined {
  return value && Object.hasOwn(agents, value) ? value as Agent : undefined;
}
