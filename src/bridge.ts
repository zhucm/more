import type { Agent } from './agents';

export interface Project {
  name: string;
  path: string;
  aliases?: Record<string, string>;
  history?: CodexSession[];
  lastSession?: CodexSession;
}

export interface CodexSession {
  id: string;
  name: string | null;
  agent?: Agent;
  updatedAt?: string;
}

export interface CodexRateLimits {
  agent?: Agent;
  fiveHour?: number;
  weekly?: number;
  monthly?: number;
  resetsAt?: Partial<Record<'fiveHour' | 'weekly', number>>; // Unix milliseconds
}

export type TerminalEvent =
  | { id: string; type: 'data'; data: string }
  | { id: string; type: 'title'; thread: string; name: string }
  | { id: string; type: 'exit'; code: number };

export type AgentModel = { name: string; source: '会话记录' | '配置默认'; effort?: string };

export interface Bridge {
  agentModel(id: string, agent: Agent, thread?: string): Promise<AgentModel | null>;
  platform: NodeJS.Platform;
  projects(): Promise<Project[]>;
  openProject(path: string): Promise<string>;
  addProject(): Promise<Project | null>;
  removeProject(path: string): Promise<boolean>;
  latestSession(path: string): Promise<CodexSession | null>;
  history(path: string): Promise<CodexSession[]>;
  availableAgents(): Promise<Agent[]>;
  rateLimits(agent: Agent): Promise<CodexRateLimits | null>;
  codexTitle(id: string, title: string): Promise<CodexSession | null>;
  kimiTitle(id: string, title: string): Promise<CodexSession | null>;
  saveAlias(path: string, thread: string, name: string): Promise<void>;
  clipboardImages(id: string, files: File[]): Promise<{ files: string[]; bitmap: boolean } | null>;
  start(id: string, path: string, cols: number, rows: number, resumeId?: string, agent?: Agent): Promise<void>;
  write(id: string, data: string): void;
  resize(id: string, cols: number, rows: number): void;
  close(id: string): Promise<void>;
  reportRunningTasks(count: number): void;
  quit(): Promise<void>;
  onQuitRequested(listener: (runningTasks: number) => void): void;
  onStylesChanged(listener: () => void): void;
  onTerminalEvent(listener: (event: TerminalEvent) => void): void;
}
