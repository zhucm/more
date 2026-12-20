import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron';
import { renameSync, writeFileSync, watchFile, unwatchFile } from 'node:fs';
import { copyFile, opendir, readFile, realpath, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { CodexSession, Project, TerminalEvent } from './bridge';
import { agents, knownAgent, type Agent } from './agents';
import { readAgentModel } from './agent-models';
import { findAgentExecutable } from './agent-executable';
import { findCodex, findLatestSession, listSessions, readRateLimits } from './codex';
import { clipboardImages } from './clipboard-images';
import { findKimiSession, listKimiSessions, readKimiRateLimits } from './kimi';
import { homedir } from 'node:os';
import { loginEnvironment } from './environment';
import { createTerminal } from './terminal';

const terminals = new Map<string, { project: Project; pty: ReturnType<typeof createTerminal>; threadId?: string; closing?: Promise<void> }>();
const removing = new Set<string>();
let projects: Project[] = [];
let selecting = false;
let closingWindow = false;
let runningTaskCount = 0;
let window: BrowserWindow;
const mac = process.platform === 'darwin';

function send(event: TerminalEvent) {
  if (!window.isDestroyed()) window.webContents.send('terminal:event', event);
}

async function closeTerminal(id: string) {
  const terminal = terminals.get(id);
  if (!terminal) return;
  terminal.closing ??= new Promise<void>(resolve => {
    const timer = setTimeout(finish, 4000);
    const exit = terminal.pty.onExit(finish);
    function finish() {
      clearTimeout(timer);
      exit.dispose();
      resolve();
    }
    try {
      terminal.pty.kill();
    } catch (error) {
      finish();
      throw error;
    }
  });
  try {
    await terminal.closing;
  } catch (error) {
    terminal.closing = undefined;
    throw error;
  }
  terminals.delete(id);
}

function validSize(cols: number, rows: number) {
  return Number.isInteger(cols) && Number.isInteger(rows) && cols > 0 && rows > 0 && cols <= 500 && rows <= 500;
}

function registerHandlers(settings: string) {
  ipcMain.on('window:running-tasks', (_event, count: number) => {
    if (Number.isInteger(count) && count >= 0) runningTaskCount = Math.min(count, terminals.size);
  });
  ipcMain.handle('window:quit', async () => {
    if (closingWindow) return;
    closingWindow = true;
    try {
      for (const id of terminals.keys()) await closeTerminal(id);
    } catch (error) {
      dialog.showErrorBox('关闭终端失败', String(error));
    } finally {
      closingWindow = false;
      if (!terminals.size && !window.isDestroyed()) window.close();
    }
  });
  function saveProjects(updated: Project[]) {
    writeFileSync(settings + '.tmp', JSON.stringify(updated, null, 2), 'utf8');
    renameSync(settings + '.tmp', settings);
    projects = updated;
  }

  function storeHistory(project: Project, history: CodexSession[]) {
    history.sort((a, b) => (Date.parse(b.updatedAt ?? '') || 0) - (Date.parse(a.updatedAt ?? '') || 0));
    const updated = { ...project, history, lastSession: history[0] };
    saveProjects(projects.map(item => item === project ? updated : item));
    for (const terminal of terminals.values()) {
      if (terminal.project === project) terminal.project = updated;
    }
    return updated;
  }

  function recordSession(project: Project, session: CodexSession) {
    const current = { ...session, updatedAt: session.updatedAt || new Date().toISOString() };
    const history = [current, ...(project.history ?? []).filter(item =>
      item.id !== current.id || (item.agent ?? 'codex') !== (current.agent ?? 'codex'))];
    storeHistory(project, history);
  }

  async function queryHistory(path: string) {
    const executable = findCodex();
    const [codex, kimi] = await Promise.all([
      executable ? listSessions(executable, path) : [],
      listKimiSessions(path),
    ]);
    return [...codex, ...kimi];
  }

  const index = join(loginEnvironment().CODEX_HOME || join(homedir(), '.codex'), 'session_index.jsonl');
  let indexRevision = 0;
  watchFile(index, { persistent: false, interval: 1000 }, async () => {
    const revision = ++indexRevision;
    if (![...terminals.values()].some(t => t.threadId)) return;
    const contents = await readFile(index, 'utf8').catch(() => '');
    if (revision !== indexRevision) return;
    const names = new Map<string, string>();
    for (const line of contents.split('\n')) {
      try {
        const row = JSON.parse(line);
        if (typeof row.id === 'string' && typeof row.thread_name === 'string' && row.thread_name.trim()) {
          names.set(row.id, row.thread_name);
        }
      } catch { /* A writer may still be appending the last record. */ }
    }
    for (const [id, terminal] of terminals) {
      const thread = terminal.threadId;
      const name = thread && names.get(thread);
      if (thread && name) {
        recordSession(terminal.project, { id: thread, name, agent: 'codex' });
        send({ type: 'title', id, thread, name });
      }
    }
  });
  app.once('will-quit', () => unwatchFile(index));
  const queries = new Map<Project, Promise<CodexSession | null>>();
  ipcMain.handle('terminal:codex-title', async (_event, id: string, title: string) => {
    const terminal = terminals.get(id);
    if (!terminal || terminal.closing || typeof title !== 'string' || !title || title.length > 120) return null;
    const executable = findCodex();
    if (!executable) return null;
    const session = await findLatestSession(executable, terminal.project.path, title);
    if (terminals.get(id) !== terminal) return null;
    if (session) {
      terminal.threadId = session.id;
      recordSession(terminal.project, session);
    }
    return session;
  });
  ipcMain.handle('terminal:kimi-title', async (_event, id: string, title: string) => {
    const terminal = terminals.get(id);
    if (!terminal || terminal.closing || typeof title !== 'string' || !title || title.length > 120) return null;
    const session = await findKimiSession(terminal.project.path, title, terminal.threadId);
    if (terminals.get(id) !== terminal) return null;
    if (session) {
      terminal.threadId = session.id;
      recordSession(terminal.project, session);
    }
    return session;
  });
  ipcMain.handle('terminal:clipboard-images', (_event, id: string, paths: string[]) => {
    if (!terminals.has(id) || !Array.isArray(paths)) return null;
    return clipboardImages(paths);
  });
  ipcMain.handle('projects:save-alias', (_event, path: string, thread: string, name: string) => {
    const project = projects.find(item => item.path === path);
    if (!project || typeof thread !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(thread) ||
        typeof name !== 'string' || !name.trim()) throw new Error('会话名称保存失败');
    const aliases = { ...project.aliases, [thread]: name };
    saveProjects(projects.map(item => item === project ? { ...project, aliases } : item));
    // Keep live terminal and pending lookup references attached to this project.
    project.aliases = aliases;
    projects = projects.map(item => item.path === path ? project : item);
  });
  ipcMain.handle('projects:list', () => projects);
  ipcMain.handle('projects:open', async (_event, path: string) => {
    if (!projects.some(project => project.path === path)) return '项目不存在';
    return shell.openPath(path);
  });
  ipcMain.handle('projects:history', async (_event, path: string) => {
    const project = projects.find(item => item.path === path);
    if (!project) return [];
    const history = await queryHistory(path);
    if (!projects.includes(project)) return history;
    storeHistory(project, history);
    return history;
  });
  ipcMain.handle('terminal:model', (_event, id: string, agent: Agent, thread?: string) => {
    const terminal = terminals.get(id);
    if (!terminal || terminal.closing) return null;
    return readAgentModel(agent, thread === terminal.threadId ? thread : undefined);
  });
  ipcMain.handle('agent:available', () =>
    (Object.keys(agents) as Agent[]).filter(agent => findAgentExecutable(agent)));
  ipcMain.handle('agent:rate-limits', (_event, agent: string) => {
    if (agent === 'codex') return readRateLimits();
    if (agent === 'kimi') return readKimiRateLimits();
    return { agent };
  });
  ipcMain.handle('projects:latest-session', (_event, path: string) => {
    const project = projects.find(item => item.path === path);
    if (!project) return null;
    const pending = queries.get(project);
    if (pending) return pending;
    const query = queryHistory(path).then(history => {
      if (!projects.includes(project)) return null;
      const session = storeHistory(project, history).lastSession ?? null;
      return session;
    }).finally(() => queries.delete(project));
    queries.set(project, query);
    return query;
  });
  ipcMain.handle('projects:remove', async (_event, path: string) => {
    const project = projects.find(item => item.path === path);
    if (!project || removing.has(path)) return false;
    const ids = [...terminals].filter(([, terminal]) => terminal.project === project).map(([id]) => id);
    removing.add(path);
    try {
      for (const id of ids) await closeTerminal(id);
      saveProjects(projects.filter(item => item.path !== path));
      return true;
    } finally {
      removing.delete(path);
    }
  });
  ipcMain.handle('projects:add', async () => {
    if (selecting) return null;
    selecting = true;
    try {
      const result = await dialog.showOpenDialog(window, { properties: ['openDirectory'], title: '选择项目目录' });
      if (result.canceled) return null;
      const path = mac ? await realpath(result.filePaths[0]) : result.filePaths[0];
      const canonicalPaths = mac ? await Promise.all(projects.map(project =>
        realpath(project.path).catch(error => {
          if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return project.path;
          throw error;
        }),
      )) : projects.map(project => project.path.toLowerCase());
      const existing = projects[canonicalPaths.indexOf(mac ? path : path.toLowerCase())];
      if (existing) return existing;
      const project = { name: basename(path) || path, path };
      saveProjects([...projects, project]);
      return project;
    } finally {
      selecting = false;
    }
  });

  ipcMain.handle('terminal:start', async (_event, id: string, path: string, cols: number, rows: number, resumeId?: string, requestedAgent = 'codex') => {
    if (!validSize(cols, rows)) throw new Error('会话参数无效');
    if (!(await stat(path)).isDirectory()) throw new Error('项目目录不可用');
    const project = projects.find(item => item.path === path);
    if (!project || removing.has(path)) throw new Error('项目已移除或正在移除');
    if (terminals.has(id) || closingWindow || window.isDestroyed()) throw new Error('无法创建会话');
    if (mac) {
      try {
        const directory = await opendir(path);
        await directory.close();
      } catch (error) {
        if (['EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) {
          throw new Error('请在系统设置中允许 MORE 读取项目目录后重试');
        }
        throw error;
      }
      if (!projects.includes(project) || closingWindow || window.isDestroyed()) throw new Error('项目或窗口已关闭');
    }
    if (resumeId && !/^[a-zA-Z0-9_-]+$/.test(resumeId)) throw new Error('会话 ID 无效');
    const agent = knownAgent(requestedAgent);
    if (!agent || (resumeId && agent !== 'codex' && agent !== 'kimi')) throw new Error('Agent CLI 启动参数无效');
    const executable = findAgentExecutable(agent);
    if (!executable) throw new Error(`找不到 ${agents[agent].name} CLI`);
    const pty = createTerminal(path, cols, rows, { executable, agent, id: resumeId });
    const terminal = { project, pty, threadId: resumeId };
    terminals.set(id, terminal);
    pty.onData(data => {
      if (terminals.get(id) === terminal) send({ id, type: 'data', data });
    });
    pty.onExit(({ exitCode }) => {
      if (terminals.get(id) !== terminal) return;
      terminals.delete(id);
      send({ id, type: 'exit', code: exitCode });
    });
  });
  ipcMain.on('terminal:write', (_event, id: string, data: string) => terminals.get(id)?.pty.write(data));
  ipcMain.on('terminal:resize', (_event, id: string, cols: number, rows: number) => {
    const terminal = terminals.get(id);
    if (terminal && !terminal.closing && validSize(cols, rows)) terminal.pty.resize(cols, rows);
  });
  ipcMain.handle('terminal:close', (_event, id: string) => closeTerminal(id));
}

if (['more', 'MORE'].some(name => app.getPath('userData') === join(app.getPath('appData'), name))) {
  app.setPath('userData', join(app.getPath('appData'), 'pstation'));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (!window || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.whenReady().then(async () => {
    const settings = join(app.getPath('userData'), 'projects.json');
    try {
      projects = JSON.parse(await readFile(settings, 'utf8'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    registerHandlers(settings);
    window = new BrowserWindow({
      title: 'More to build', width: 1200, height: 760, minWidth: 650, minHeight: 420,
      backgroundColor: '#111419', show: false, icon: join(__dirname, 'O.png'), autoHideMenuBar: true,
      webPreferences: { preload: join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true },
    });
    if (!app.isPackaged) {
      const sourceStyle = join(__dirname, '../src/style.css');
      const builtStyle = join(__dirname, 'style.css');
      const refreshStyle = () => {
        void copyFile(sourceStyle, builtStyle).then(() => {
          if (!window.isDestroyed()) window.webContents.send('dev:style-changed');
        }).catch(error => console.error('Failed to refresh development styles', error));
      };
      watchFile(sourceStyle, { interval: 300, persistent: false }, refreshStyle);
      app.once('will-quit', () => unwatchFile(sourceStyle, refreshStyle));
    }
    Menu.setApplicationMenu(null);
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.on('close', event => {
      if (closingWindow || !terminals.size) return;
      event.preventDefault();
      window.webContents.send('window:confirm-quit', Math.min(runningTaskCount, terminals.size));
    });
    await window.loadFile(join(__dirname, 'index.html'));
    if (!window.isDestroyed()) window.show();
  }).catch(error => {
    if (!window?.isDestroyed()) window?.close();
    if (!window?.isDestroyed()) dialog.showErrorBox('more 启动失败', String(error));
    app.quit();
  });
  app.on('window-all-closed', () => app.quit());
}
