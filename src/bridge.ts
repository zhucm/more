export interface Project {
  name: string;
  path: string;
  lastSession?: CodexSession;
}

export interface CodexSession {
  id: string;
  name: string | null;
}

export type TerminalEvent =
  | { id: string; type: 'data'; data: string }
  | { id: string; type: 'exit'; code: number };

export interface Bridge {
  projects(): Promise<Project[]>;
  addProject(): Promise<Project | null>;
  removeProject(path: string): Promise<boolean>;
  latestSession(path: string): Promise<CodexSession | null>;
  start(id: string, path: string, cols: number, rows: number, resume?: boolean): Promise<void>;
  write(id: string, data: string): void;
  resize(id: string, cols: number, rows: number): void;
  close(id: string): Promise<void>;
  onTerminalEvent(listener: (event: TerminalEvent) => void): void;
}
