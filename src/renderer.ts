import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import type { Bridge, Project } from './bridge';
import { agents, knownAgent, type Agent } from './agents';

const api = (window as Window & { pstation?: Bridge }).pstation!;
const tree = document.querySelector<HTMLElement>('#tree')!;
const notice = document.querySelector<HTMLElement>('#notice')!;
const splitButton = document.querySelector<HTMLButtonElement>('#split')!;
const addButton = document.querySelector<HTMLButtonElement>('#add')!;
const confirmation = document.querySelector<HTMLDialogElement>('#confirm')!;
const renameDialog = document.querySelector<HTMLDialogElement>('#rename')!;
const removeProjectDialog = document.querySelector<HTMLDialogElement>('#remove-project-dialog')!;
const workspace = document.querySelector<HTMLElement>('#workspace')!;
const splitDivider = document.querySelector<HTMLElement>('#split-divider')!;
const panes = Array.from(document.querySelectorAll<HTMLElement>('.pane'));
const assignments: [string | undefined, string | undefined] = [undefined, undefined];
const projects: Project[] = [];
const expanded = new Set<string>();
const resuming = new Set<string>();
const statusLabels = { ready: '就绪', running: '执行中', waiting: '等待', complete: '完成', error: '失败' };
const sessions = new Map<string, {
  project: Project;
  name: string;
  terminal: Terminal;
  fit: FitAddon;
  host: HTMLDivElement;
  started: boolean;
  exited: boolean;
  unread: boolean;
  status: keyof typeof statusLabels;
  agent?: Agent;
  runningCodex: boolean;
  hasCodexStatus: boolean;
  resumedId?: string;
  resumeConfirmed?: boolean;
}>();
let activePane = 0;
let split = false;
let leftPaneShare = 50;
let dividerGrabOffset = 0;
let nextSession = 1;

function showError(error: unknown) {
  notice.textContent = error instanceof Error ? error.message : String(error);
}

async function refreshProject(project: Project) {
  const previous = project.lastSession;
  project.lastSession = await api.latestSession(project.path) ?? undefined;
  if (previous?.id !== project.lastSession?.id && projects.includes(project)) renderTree();
  return project.lastSession;
}

function fitVisible() {
  for (const [index, id] of assignments.entries()) {
    if (!panes[index].hidden && id) sessions.get(id)?.fit.fit();
  }
}

function resizeSplit(share: number) {
  leftPaneShare = Math.max(20, Math.min(80, share));
  workspace.style.setProperty('--left-pane', leftPaneShare + 'fr');
  workspace.style.setProperty('--right-pane', (100 - leftPaneShare) + 'fr');
  splitDivider.setAttribute('aria-valuenow', String(Math.round(leftPaneShare)));
}

splitDivider.onpointerdown = event => {
  if (event.button !== 0 || !event.isPrimary) return;
  dividerGrabOffset = event.clientX - splitDivider.getBoundingClientRect().left;
  splitDivider.setPointerCapture(event.pointerId);
  event.preventDefault();
};
splitDivider.onpointermove = event => {
  if (!splitDivider.hasPointerCapture(event.pointerId)) return;
  const { left, width } = workspace.getBoundingClientRect();
  resizeSplit(100 * (event.clientX - left - dividerGrabOffset) / (width - splitDivider.offsetWidth));
};
splitDivider.onkeydown = event => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  resizeSplit(leftPaneShare + (event.key === 'ArrowLeft' ? -5 : 5));
};

function agentIcon(agent: Agent) {
  const { name, logo } = agents[agent];
  const element = document.createElement('img');
  element.className = 'agent-icon';
  element.dataset.agent = agent;
  element.src = 'agent-icons/' + logo;
  element.alt = name;
  element.title = name;
  return element;
}

function renderPanes(focus = false) {
  splitDivider.hidden = !split;
  panes[1].hidden = !split;
  for (const [index, pane] of panes.entries()) {
    const id = assignments[index];
    const session = id ? sessions.get(id) : undefined;
    const surface = pane.querySelector<HTMLElement>('.surface')!;
    const title = pane.querySelector<HTMLButtonElement>('.pane-title')!;
    pane.classList.toggle('active', index === activePane);
    title.textContent = session ? `${session.project.name} / ${session.name}` : index === 0 ? '左侧终端' : '右侧终端';
    title.title = title.textContent;
    if (session?.agent) {
      title.replaceChildren(`${session.project.name} / `, agentIcon(session.agent), session.name);
    }
    pane.querySelector<HTMLButtonElement>('.close')!.hidden = !session;
    pane.querySelector<HTMLButtonElement>('.rename')!.hidden = !session;
    if (session) {
      if (surface.firstChild !== session.host) surface.replaceChildren(session.host);
      if (!pane.hidden) session.unread = false;
    } else if (!surface.querySelector('.empty')) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = '从左侧选择或新建终端';
      surface.replaceChildren(empty);
    }
  }
  fitVisible();
  const id = assignments[activePane];
  if (focus && id) sessions.get(id)?.terminal.focus();
}

function selectSession(id: string) {
  const existing = assignments.indexOf(id);
  if (existing >= 0 && (split || existing === 0)) activePane = existing;
  else {
    if (existing >= 0) assignments[existing] = undefined;
    assignments[activePane] = id;
  }
  renderPanes(true);
  renderTree();
}

function renderTree() {
  tree.replaceChildren();
  if (!projects.length) {
    const empty = document.createElement('p');
    empty.textContent = '先添加一个项目目录';
    tree.append(empty);
  }
  for (const project of projects) {
    const group = document.createElement('details');
    group.open = expanded.has(project.path);
    group.ontoggle = () => {
      if (!group.isConnected) return;
      if (group.open && !expanded.has(project.path)) {
        expanded.add(project.path);
        void refreshProject(project).catch(showError);
      } else if (!group.open) {
        expanded.delete(project.path);
      }
    };
    const title = document.createElement('summary');
    title.textContent = project.name;
    title.title = project.path;
    const remove = document.createElement('button');
    remove.className = 'remove-project';
    remove.type = 'button';
    remove.textContent = '×';
    remove.title = '移除项目';
    remove.setAttribute('aria-label', `移除项目 ${project.name}`);
    remove.onclick = () => void confirmRemoveProject(project);
    const items = document.createElement('div');
    items.className = 'sessions';
    if (project.lastSession && ![...sessions.values()].some(session =>
      session.project === project && session.resumedId === project.lastSession?.id &&
      session.resumeConfirmed && session.runningCodex && !session.exited)) {
      const resume = document.createElement('button');
      resume.className = 'resume-session';
      resume.textContent = '上次会话';
      resume.disabled = resuming.has(project.path);
      resume.onclick = () => void resumeSession(project);
      items.append(resume);
    }
    for (const [id, session] of sessions) {
      if (session.project.path !== project.path) continue;
      const button = document.createElement('button');
      button.className = 'session-entry';
      const label = document.createElement('span');
      label.className = 'session-name';
      label.textContent = session.name + (session.exited ? '（已退出）' : '');
      if (session.agent) label.prepend(agentIcon(session.agent));
      if (session.unread) {
        button.dataset.unread = 'true';
      }
      const status = document.createElement('span');
      status.className = 'session-status';
      status.dataset.status = session.status;
      status.textContent = statusLabels[session.status];
      button.append(label, status);
      button.setAttribute('aria-current', String(assignments[activePane] === id));
      button.onclick = () => selectSession(id);
      items.append(button);
    }
    const create = document.createElement('button');
    create.className = 'new-terminal';
    create.textContent = '＋ 新建终端';
    create.onclick = () => void startSession(project);
    items.append(create);
    group.append(title, remove, items);
    tree.append(group);
  }
}

function createSession(project: Project, id: string, name: string, resumedId?: string) {
  const terminal = new Terminal({
    fontFamily: 'OpenMono, Cascadia Mono, Consolas, monospace', fontSize: 16, scrollback: 5000,
    cursorBlink: true, theme: { background: '#111419', foreground: '#e4e9f0' },
  });
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  const host = document.createElement('div');
  host.className = 'terminal-host';
  sessions.set(id, {
    project, name, terminal, fit, host, started: false, exited: false, unread: false,
    status: 'ready', runningCodex: false, hasCodexStatus: false, resumedId,
  });
}

async function openSession(id: string, resume: boolean) {
  const session = sessions.get(id)!;
  const { project, terminal, fit, host } = session;
  terminal.open(host);
  fit.fit();
  terminal.parser.registerOscHandler(633, signal => {
    if (session.exited) return true;
    const previousAgent = session.agent;
    const [marker, commandAgent] = signal.split(';');
    if (marker === 'C') {
      session.resumeConfirmed = false;
      session.status = 'running';
      session.agent = knownAgent(commandAgent);
      session.runningCodex = session.agent === 'codex';
      session.hasCodexStatus = false;
    } else if (signal === 'A') {
      if (session.runningCodex && session.status === 'running') {
        session.status = 'complete';
      } else if (!session.runningCodex) {
        session.status = 'ready';
      } else if (session.status === 'waiting') {
        session.status = 'ready';
      }
      if (session.runningCodex) {
        void refreshProject(project).catch(showError);
      }
      session.runningCodex = false;
      session.hasCodexStatus = false;
      session.agent = undefined;
    } else {
      return signal === 'A';
    }
    if (session.agent !== previousAgent) renderPanes();
    renderTree();
    return true;
  });
  terminal.parser.registerOscHandler(7501, signal => {
    if (session.exited) return true;
    const state = /^state=([a-z]+)(?::|$)/.exec(signal)?.[1];
    const statuses: Record<string, keyof typeof statusLabels> = {
      working: 'running',
      idle: 'ready',
      blocked: 'waiting',
      done: 'complete',
      error: 'error',
    };
    const status = state ? statuses[state] : undefined;
    if (!status) return false;
    session.status = status;
    session.hasCodexStatus = true;
    const agent = knownAgent(/(?:^|:)app=([a-z]+)(?::|$)/.exec(signal)?.[1]);
    if (session.resumedId && (agent === 'codex' || (!agent && session.runningCodex)) && status !== 'error') {
      session.resumeConfirmed = true;
    }
    if (agent && agent !== session.agent) {
      session.agent = agent;
      if (agent === 'codex') session.runningCodex = true;
      renderPanes();
    }
    renderTree();
    return true;
  });
  terminal.onData(data => {
    if (session.started && !session.exited) api.write(id, data);
  });
  terminal.onResize(({ cols, rows }) => {
    if (session.started && !session.exited) api.resize(id, cols, rows);
  });
  terminal.attachCustomKeyEventHandler(event => {
    if (event.type === 'keydown' && event.ctrlKey && event.key.toLowerCase() === 'c' && terminal.hasSelection()) {
      event.preventDefault();
      void navigator.clipboard.writeText(terminal.getSelection()).catch(showError);
      return false;
    }
    return true;
  });
  try {
    await api.start(id, project.path, terminal.cols, terminal.rows, resume);
    session.started = true;
    if (!session.exited) api.resize(id, terminal.cols, terminal.rows);
  } catch (error) {
    if (!sessions.has(id)) return;
    session.exited = true;
    session.status = 'complete';
    terminal.writeln('终端启动失败。');
    showError(error);
    renderTree();
  }
}

function startSession(project: Project, resume = false) {
  notice.textContent = '';
  const id = crypto.randomUUID();
  createSession(project, id, resume ? 'Codex' : `PowerShell ${nextSession++}`, resume ? project.lastSession?.id : undefined);
  selectSession(id);
  void openSession(id, resume);
  sessions.get(id)!.terminal.focus();
}

async function resumeSession(project: Project) {
  if (resuming.has(project.path)) return;
  resuming.add(project.path);
  renderTree();
  try {
    const previous = await refreshProject(project);
    if (!previous || !projects.includes(project)) {
      showError('该项目没有可恢复的 Codex 会话');
      return;
    }
    const existing = [...sessions].find(([, session]) =>
      session.project === project && session.resumedId === previous.id && !session.exited &&
      (session.runningCodex || session.status === 'ready'));
    if (existing) selectSession(existing[0]);
    else startSession(project, true);
  } catch (error) {
    showError(error);
  } finally {
    resuming.delete(project.path);
    renderTree();
  }
}

function disposeSession(id: string) {
  sessions.get(id)?.terminal.dispose();
  sessions.delete(id);
  for (const [pane, assigned] of assignments.entries()) {
    if (assigned === id) assignments[pane] = undefined;
  }
}

async function removeProject(project: Project) {
  try {
    if (!await api.removeProject(project.path)) return;
    const projectIndex = projects.findIndex(item => item.path === project.path);
    if (projectIndex < 0) return;
    projects.splice(projectIndex, 1);
    expanded.delete(project.path);
    for (const [id, session] of sessions) {
      if (session.project.path === project.path) disposeSession(id);
    }
    renderPanes(true);
    renderTree();
  } catch (error) {
    showError(error);
  }
}

async function confirmRemoveProject(project: Project) {
  if (removeProjectDialog.open) return;
  const running = [...sessions.values()].some(session => session.project.path === project.path && !session.exited);
  removeProjectDialog.querySelector<HTMLElement>('.dialog-note')!.textContent = running
    ? '项目目录和 Codex 会话历史会保留。移除后，该项目正在运行的终端会关闭。'
    : '项目目录和 Codex 会话历史会保留。';
  removeProjectDialog.returnValue = 'cancel';
  const confirmed = await new Promise<boolean>(resolve => {
    removeProjectDialog.addEventListener('close', () => {
      resolve(removeProjectDialog.returnValue === 'remove');
    }, { once: true });
    removeProjectDialog.showModal();
  });
  if (confirmed) await removeProject(project);
}

async function closeSession(index: number) {
  const id = assignments[index];
  if (!id || confirmation.open) return;
  const session = sessions.get(id);
  if (!session || (!session.started && !session.exited)) return;
  if (!session.exited) {
    const confirmed = await new Promise<boolean>(resolve => {
      confirmation.returnValue = 'cancel';
      confirmation.addEventListener('close', () => resolve(confirmation.returnValue === 'close'), { once: true });
      confirmation.showModal();
    });
    if (!confirmed) return;
  }
  try {
    await api.close(id);
    disposeSession(id);
    renderPanes(true);
    renderTree();
  } catch (error) {
    showError(error);
  }
}

for (const [index, pane] of panes.entries()) {
  pane.addEventListener('focusin', () => {
    if (activePane === index) return;
    activePane = index;
    renderPanes();
    renderTree();
  });
  pane.querySelector<HTMLButtonElement>('.pane-title')!.onclick = () => {
    activePane = index;
    renderPanes(true);
    renderTree();
  };
  pane.querySelector<HTMLButtonElement>('.close')!.onclick = () => void closeSession(index);
  pane.querySelector<HTMLButtonElement>('.rename')!.onclick = () => {
    const id = assignments[index];
    const session = id && sessions.get(id);
    if (!session || renameDialog.open) return;
    const input = renameDialog.querySelector('input')!;
    input.value = session.name;
    renameDialog.returnValue = 'cancel';
    renameDialog.addEventListener('close', () => {
      if (renameDialog.returnValue === 'save' && input.value.trim()) {
        session.name = input.value.trim();
      }
      renderPanes(true);
      renderTree();
    }, { once: true });
    renameDialog.showModal();
    input.select();
  };
}

document.addEventListener('keydown', event => {
  if (!event.ctrlKey || !event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key) ||
      confirmation.open || renameDialog.open || sessions.size < 2) return;
  event.preventDefault();
  const ids = [...sessions.keys()];
  const current = ids.findIndex(id => id === assignments[activePane]);
  const offset = event.key === 'ArrowDown' ? 1 : -1;
  selectSession(ids[current < 0 ? 0 : (current + offset + ids.length) % ids.length]);
}, true);

function renderSplitButton() {
  splitButton.setAttribute('aria-pressed', String(split));
  splitButton.textContent = split ? '收起分屏' : '左右分屏';
}

splitButton.onclick = () => {
  split = !split;
  if (split) {
    assignments[1] ??= [...sessions.keys()].find(id => id !== assignments[0]);
    activePane = 1;
  } else {
    if (activePane === 1 && assignments[1]) [assignments[0], assignments[1]] = [assignments[1], assignments[0]];
    activePane = 0;
  }
  renderSplitButton();
  renderPanes(true);
  renderTree();
};

addButton.onclick = async () => {
  try {
    const project = await api.addProject();
    if (!project) return;
    const existing = projects.find(item => item.path === project.path) ?? project;
    if (existing === project) projects.push(project);
    expanded.add(existing.path);
    renderTree();
    await refreshProject(existing);
  } catch (error) {
    showError(error);
  }
};

api.onTerminalEvent(event => {
  const session = sessions.get(event.id);
  if (!session) return;
  if (event.type === 'data') {
    session.terminal.write(event.data);
    if (!session.unread && assignments[0] !== event.id && (!split || assignments[1] !== event.id)) {
      session.unread = true;
      renderTree();
    }
  }
  else {
    session.exited = true;
    session.status = 'complete';
    if (session.runningCodex) void refreshProject(session.project).catch(showError);
    if (session.agent) {
      session.agent = undefined;
      renderPanes();
    }
    session.terminal.writeln(`\r\n进程已退出（${event.code}）`);
    renderTree();
  }
});
const paneResizeObserver = new ResizeObserver(fitVisible);
for (const pane of panes) paneResizeObserver.observe(pane);
renderPanes();
addButton.disabled = true;
splitButton.disabled = true;
void api.projects().then(items => {
  projects.push(...items);
  renderTree();
  addButton.disabled = false;
  splitButton.disabled = false;
}).catch(showError);
