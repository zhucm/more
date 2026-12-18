import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import type { Agent } from './agents';
import { findCodex } from './codex';
import { loginEnvironment } from './environment';

export function findAgentExecutable(agent: Agent): string | undefined {
  if (agent === 'codex') {
    const executable = findCodex();
    if (executable) return executable;
  }

  const env = loginEnvironment();
  const windows = process.platform === 'win32';
  const directories = (env.PATH ?? '').split(delimiter).map(path => path.replace(/^"|"$/g, ''));
  if (windows && env.APPDATA) directories.push(join(env.APPDATA, 'npm'));
  const extensions = windows ? ['.exe', '.com', '.cmd', '.bat', '.ps1'] : [''];
  for (const directory of directories.filter(isAbsolute)) {
    for (const extension of extensions) {
      const executable = join(directory, agent + extension);
      try {
        if (!statSync(executable).isFile()) continue;
        accessSync(executable, windows ? constants.F_OK : constants.X_OK);
        return executable;
      } catch {
        continue;
      }
    }
  }
}
