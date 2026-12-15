import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import { renameSync, writeFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { CodexSession, Project, TerminalEvent } from './bridge';
import { findCodex, findLatestSession } from './codex';
import { createTerminal } from './terminal';

const terminals = new Map<string, { project: Project; pty: ReturnType<typeof createTerminal>; closing?: Promise<void> }>();
const removing = new Set<string>();
let projects: Project[] = [];
let selecting = false;
let closingWindow = false;
let window: BrowserWindow;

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
  function saveProjects(updated: Project[]) {
    writeFileSync(settings + '.tmp', JSON.stringify(updated, null, 2), 'utf8');
    renameSync(settings + '.tmp', settings);
    projects = updated;
  }

  const queries = new Map<Project, Promise<CodexSession | null>>();
  ipcMain.handle('projects:list', () => projects);
  ipcMain.handle('projects:latest-session', (_event, path: string) => {
    const project = projects.find(item => item.path === path);
    if (!project) return null;
    const pending = queries.get(project);
    if (pending) return pending;
    const query = findLatestSession(findCodex(), path).then(session => {
      if (!projects.includes(project)) return null;
      if (project.lastSession?.id !== session?.id || project.lastSession?.name !== session?.name) {
        const updated = { ...project, lastSession: session ?? undefined };
        saveProjects(projects.map(item => item === project ? updated : item));
        for (const terminal of terminals.values()) {
          if (terminal.project === project) terminal.project = updated;
        }
      }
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
      const path = result.filePaths[0];
      const existing = projects.find(project => project.path.toLowerCase() === path.toLowerCase());
      if (existing) return existing;
      const project = { name: basename(path) || path, path };
      saveProjects([...projects, project]);
      return project;
    } finally {
      selecting = false;
    }
  });

  ipcMain.handle('terminal:start', async (_event, id: string, path: string, cols: number, rows: number, resume?: boolean) => {
    if (!validSize(cols, rows)) throw new Error('会话参数无效');
    if (!(await stat(path)).isDirectory()) throw new Error('项目目录不可用');
    const project = projects.find(item => item.path === path);
    if (!project || removing.has(path)) throw new Error('项目已移除或正在移除');
    if (terminals.has(id) || closingWindow || window.isDestroyed()) throw new Error('无法创建会话');
    const previous = project.lastSession;
    if (resume && !previous) throw new Error('该项目没有可恢复的 Codex 会话');
    const pty = createTerminal(path, cols, rows, resume && previous ? { executable: findCodex(), id: previous.id } : undefined);
    const terminal = { project, pty };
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
    if (validSize(cols, rows)) terminals.get(id)?.pty.resize(cols, rows);
  });
  ipcMain.handle('terminal:close', (_event, id: string) => closeTerminal(id));
}

if (app.getPath('userData') === join(app.getPath('appData'), 'more')) {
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
      title: 'more', width: 1200, height: 760, minWidth: 650, minHeight: 420,
      backgroundColor: '#111419', show: false,
      webPreferences: { preload: join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true },
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.on('close', event => {
      if (!closingWindow && !terminals.size) return;
      event.preventDefault();
      if (closingWindow || dialog.showMessageBoxSync(window, {
        type: 'warning', message: '退出 more 会结束所有正在运行的终端和任务。',
        buttons: ['取消', '退出'], defaultId: 0, cancelId: 0,
      }) !== 1) return;
      closingWindow = true;
      void (async () => {
        try {
          for (const id of terminals.keys()) await closeTerminal(id);
        } catch (error) {
          dialog.showErrorBox('关闭终端失败', String(error));
        } finally {
          closingWindow = false;
          if (!terminals.size && !window.isDestroyed()) window.close();
        }
      })();
    });
    await window.loadFile(join(__dirname, 'index.html'));
    if (!window.isDestroyed()) window.show();
  }).catch(error => {
    if (!window?.isDestroyed()) dialog.showErrorBox('more 启动失败', String(error));
    app.quit();
  });
  app.on('window-all-closed', () => app.quit());
}
