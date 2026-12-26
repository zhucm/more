import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { createExecutionMap } from './execution-map';
import type { AgentModel, Bridge, CodexRateLimits, Project } from './bridge';
import { agents, knownAgent, lightAgentLogo, type Agent } from './agents';

declare const MORE_VERSION: string;

document.querySelector<HTMLElement>('#app-version')!.textContent = `v${MORE_VERSION}`;

const api = (window as Window & { pstation?: Bridge }).pstation!;
const appStylesheet = document.querySelector<HTMLLinkElement>('link[href="./style.css"]')!;
api.onStylesChanged(() => { appStylesheet.href = `./style.css?${Date.now()}`; });
const mac = api.platform === 'darwin';
const tree = document.querySelector<HTMLElement>('#tree')!;
const usageValues = document.querySelector<HTMLElement>('#usage-values')!;
const usageAgentIcon = document.querySelector<HTMLImageElement>('#usage-agent-icon')!;
const notice = document.querySelector<HTMLElement>('#notice')!;
const agentPicker = document.querySelector<HTMLElement>('#agent-picker')!;
const splitButton = document.querySelector<HTMLButtonElement>('#split')!;
const addButton = document.querySelector<HTMLButtonElement>('#add')!;
const confirmation = document.querySelector<HTMLDialogElement>('#confirm')!;
const closeSessionTitle = document.querySelector<HTMLHeadingElement>('#close-session-title')!;
const renameDialog = document.querySelector<HTMLDialogElement>('#rename')!;
const removeProjectDialog = document.querySelector<HTMLDialogElement>('#remove-project-dialog')!;
const quitDialog = document.querySelector<HTMLDialogElement>('#quit-confirm')!;
const workspace = document.querySelector<HTMLElement>('#workspace')!;
const splitDivider = document.querySelector<HTMLElement>('#split-divider')!;
const sidebarDivider = document.querySelector<HTMLElement>('#sidebar-divider')!;
const panes = Array.from(document.querySelectorAll<HTMLElement>('.pane'));
const assignments: [string | undefined, string | undefined] = [undefined, undefined];
const projects: Project[] = [];
const expanded = new Set<string>();
const resuming = new Set<string>();
const histories = new Map<string, import('./bridge').CodexSession[]>();
const expandedHistories = new Set<string>();
const loadingHistory = new Set<string>();
const statusLabels = { ready: '就绪', running: '执行中', waiting: '等待', complete: '完成', error: '失败' };
type Session = {
  project: Project;
  name: string;
  threadId?: string;
  manualName?: string;
  nameCustomized?: boolean;
  viewportLine?: number;
  terminal: Terminal;
  fit: FitAddon;
  host: HTMLDivElement;
  started: boolean;
  exited: boolean;
  unread: boolean;
  status: keyof typeof statusLabels;
  agent?: Agent;
  model?: AgentModel;
  interrupted?: boolean;
  runningCodex: boolean;
  hasCodexStatus: boolean;
  backgroundTasks: number;
  resumedId?: string;
  resumeAgent?: Agent;
  resumeConfirmed?: boolean;
};
const sessions = new Map<string, Session>();
const executionMap = createExecutionMap(projects, sessions, selectSession);
let activePane = 0;
let usageAgent: Agent | undefined;
let usageRequest = 0;
const usageCache = new Map<Agent, CodexRateLimits>();
const resetTimeFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
let usageTimer: number | undefined;
let split = false;
let leftPaneShare = 50;
let draggedPane: number | undefined;
let dividerGrabOffset = 0;
let sidebarGrabOffset = 0;
let sidebarWidth = 300;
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

function saveAlias(project: Project, thread: string, name: string) {
  project.aliases = { ...project.aliases, [thread]: name };
  void api.saveAlias(project.path, thread, name).catch(showError);
}

function recordHistory(project: Project, session: import('./bridge').CodexSession) {
  project.history = [session, ...(project.history ?? []).filter(item =>
    item.id !== session.id || (item.agent ?? 'codex') !== (session.agent ?? 'codex'))]
    .sort((a, b) => (Date.parse(b.updatedAt ?? '') || 0) - (Date.parse(a.updatedAt ?? '') || 0));
  histories.set(project.path, project.history);
}

function fitSession(session: { terminal: Terminal; fit: FitAddon }) {
  const { terminal } = session;
  const { baseY, viewportY } = terminal.buffer.active;
  const linesFromBottom = baseY - viewportY;
  session.fit.fit();
  const resizedBuffer = terminal.buffer.active;
  terminal.scrollToLine(Math.max(0, resizedBuffer.baseY - linesFromBottom));
}

function fitVisible() {
  for (const [index, id] of assignments.entries()) {
    if (panes[index].hidden || !id) continue;
    const session = sessions.get(id);
    if (session) fitSession(session);
  }
}

function resizeSplit(share: number) {
  leftPaneShare = Math.max(20, Math.min(80, share));
  workspace.style.setProperty('--left-pane', leftPaneShare + 'fr');
  workspace.style.setProperty('--right-pane', (100 - leftPaneShare) + 'fr');
  splitDivider.setAttribute('aria-valuenow', String(Math.round(leftPaneShare)));
}

function resizeSidebar(width: number) {
  sidebarWidth = Math.max(175, Math.min(300, width));
  document.body.style.setProperty('--sidebar-width', sidebarWidth + 'px');
  sidebarDivider.setAttribute('aria-valuenow', String(Math.round(sidebarWidth)));
}

sidebarDivider.onpointerdown = event => {
  if (event.button !== 0 || !event.isPrimary) return;
  sidebarGrabOffset = event.clientX - sidebarDivider.getBoundingClientRect().left;
  sidebarDivider.setPointerCapture(event.pointerId);
  event.preventDefault();
};
sidebarDivider.onpointermove = event => {
  if (!sidebarDivider.hasPointerCapture(event.pointerId)) return;
  resizeSidebar(event.clientX - sidebarGrabOffset);
};
sidebarDivider.onkeydown = event => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  resizeSidebar(sidebarWidth + (event.key === 'ArrowLeft' ? -10 : 10));
};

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

function agentIcon(agent: Agent, placement: 'inline' | 'card' | 'sidebar' = 'inline') {
  const { name } = agents[agent];
  const element = document.createElement('img');
  element.className = 'agent-icon';
  element.dataset.agent = agent;
  element.src = lightAgentLogo(agent);
  element.alt = placement === 'card' ? '' : name;
  element.title = name;
  return element;
}

function renderEmptyPane(surface: HTMLElement, index: number) {
  let empty = surface.querySelector<HTMLElement>('.empty');
  if (!empty) {
    empty = document.createElement('div');
    empty.className = 'empty';
    const heading = document.createElement('h2');
    heading.textContent = '请选择 Agent 新建会话';
    const cards = document.createElement('fieldset');
    cards.className = 'agent-cards';
    cards.setAttribute('aria-label', '可用的 Agent');
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    status.textContent = '正在检测 Agent CLI…';
    const targetTitle = document.createElement('h3');
    targetTitle.className = 'empty-projects-title';
    targetTitle.id = `empty-projects-title-${index}`;
    targetTitle.textContent = '我的项目列表';
    const target = document.createElement('fieldset');
    target.className = 'empty-projects';
    target.setAttribute('aria-labelledby', targetTitle.id);
    const toast = document.createElement('p');
    toast.className = 'empty-project-toast';
    toast.setAttribute('role', 'status');
    let toastTimer: ReturnType<typeof setTimeout> | undefined;
    const clearProjectWarning = () => {
      toast.textContent = '';
      target.classList.remove('project-selection-warning');
      clearTimeout(toastTimer);
    };
    target.onchange = clearProjectWarning;
    empty.append(heading, cards, status, targetTitle, target, toast);
    surface.replaceChildren(empty);

    void api.availableAgents().then(available => {
      executionMap.installed(available);
      status.textContent = available.length ? '' : '未检测到可用的 Agent CLI';
      return available;
    }).catch((): Agent[] => {
      status.textContent = '检测 Agent CLI 失败';
      return [];
    }).then(available => {
      for (const agent of Object.keys(agents) as Agent[]) {
        const card = document.createElement('button');
        card.type = 'button';
        card.dataset.agent = agent;
        card.disabled = !available.includes(agent);
        const icon = agentIcon(agent, 'card');
        const label = document.createElement('span');
        label.textContent = agents[agent].name;
        card.append(icon, label);
        card.onclick = () => {
          const selected = target.querySelector<HTMLInputElement>('input:checked');
          const project = projects.find(item => item.path === selected?.value);
          if (!project) {
            clearProjectWarning();
            toast.textContent = projects.length ? '请先选择项目' : '请先添加一个项目目录';
            void target.offsetWidth; // Restart the border animation on repeated clicks.
            target.classList.add('project-selection-warning');
            toastTimer = setTimeout(clearProjectWarning, 2500);
            return;
          }
          activePane = index;
          startSession(project, agent);
        };
        cards.append(card);
      }
    });
  }

  const target = empty.querySelector<HTMLElement>('.empty-projects')!;
  if (target.childElementCount !== projects.length) {
    const previousPath = target.querySelector<HTMLInputElement>('input:checked')?.value;
    target.replaceChildren(...projects.map(project => {
      const row = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = `empty-project-${index}`;
      input.value = project.path;
      input.checked = project.path === previousPath;
      const name = document.createElement('span');
      name.textContent = project.name;
      const path = document.createElement('span');
      path.textContent = project.path;
      row.append(input, name, path);
      return row;
    }));
  }
}

function renderPanes(focus = false, refreshUsage = false) {
  const visibleHosts = new Map<HTMLElement, HTMLElement>();
  for (const session of sessions.values()) {
    if (!session.host.offsetParent || !session.host.parentElement) continue;
    visibleHosts.set(session.host, session.host.parentElement);
    const { baseY, viewportY } = session.terminal.buffer.active;
    session.viewportLine = viewportY < baseY ? viewportY : undefined;
  }
  splitDivider.hidden = !split;
  panes[1].hidden = !split;
  for (const [index, pane] of panes.entries()) {
    const id = assignments[index];
    const session = id ? sessions.get(id) : undefined;
    const surface = pane.querySelector<HTMLElement>('.surface')!;
    const title = pane.querySelector<HTMLButtonElement>('.pane-title')!;
    pane.classList.toggle('active', index === activePane);
    title.draggable = split;
    const emptyTitle = split ? (index === 0 ? '左侧会话' : '右侧会话') : 'Welcome';
    title.textContent = session ? `${session.project.name} / ${session.name}` : emptyTitle;
    title.title = title.draggable ? `${title.textContent}\n拖动到另一侧以互换会话` : title.textContent;
    if (session?.agent) {
      title.replaceChildren(`${session.project.name} / `, agentIcon(session.agent), session.name);
    }
    pane.querySelector<HTMLButtonElement>('.close')!.hidden = !session;
    pane.querySelector<HTMLButtonElement>('.rename')!.hidden = !session;
    if (session) {
      if (surface.firstChild !== session.host) surface.replaceChildren(session.host);
      if (!pane.hidden) session.unread = false;
    } else if (!pane.hidden) {
      renderEmptyPane(surface, index);
    }
  }
  const activeSession = assignments[activePane];
  updateUsageAgent(activeSession ? sessions.get(activeSession)?.agent : undefined, refreshUsage);
  fitVisible();
  for (const id of assignments) {
    const session = id ? sessions.get(id) : undefined;
    if (!session || !session.host.offsetParent ||
        visibleHosts.get(session.host) === session.host.parentElement) continue;
    const { baseY } = session.terminal.buffer.active;
    const line = Math.min(session.viewportLine ?? baseY, baseY);
    session.terminal.scrollToLine(line);
    // A hidden or reparented viewport can reset its native scrollbar independently of xterm.
    const viewport = session.host.querySelector<HTMLElement>('.xterm-viewport');
    if (viewport) {
      const maxScroll = viewport.scrollHeight - viewport.clientHeight;
      viewport.scrollTop = baseY ? maxScroll * line / baseY : 0;
    }
  }
  const id = assignments[activePane];
  if (focus && id) sessions.get(id)?.terminal.focus();
}

function selectSession(id: string) {
  const session = sessions.get(id);
  if (!session) return;
  expanded.add(session.project.path);
  const existing = assignments.indexOf(id);
  if (existing >= 0 && (split || existing === 0)) activePane = existing;
  else {
    if (existing >= 0) assignments[existing] = undefined;
    assignments[activePane] = id;
  }
  renderPanes(true, true);
  renderTree();
  tree.querySelector(`[data-session-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
}

function renderTree() {
  executionMap.update();
  const scrollTop = tree.scrollTop;
  const content = document.createDocumentFragment();
  if (!projects.length) {
    const empty = document.createElement('p');
    empty.textContent = '先添加一个项目目录';
    content.append(empty);
  }
  for (const project of projects) {
    const group = document.createElement('details');
    group.open = expanded.has(project.path);
    group.ontoggle = () => {
      if (!group.isConnected) return;
      if (group.open && !expanded.has(project.path)) {
        expanded.add(project.path);
        loadingHistory.add(project.path);
        renderTree();
        void api.history(project.path).then(history => {
          history.sort((a, b) => Date.parse(b.updatedAt ?? '') - Date.parse(a.updatedAt ?? ''));
          project.history = history;
          histories.set(project.path, history);
        }).catch(showError).finally(() => {
          loadingHistory.delete(project.path);
          renderTree();
        });
      } else if (!group.open) {
        expanded.delete(project.path);
      }
    };
    const title = document.createElement('summary');
    title.title = project.path;
    const projectName = document.createElement('span');
    projectName.className = 'project-name';
    projectName.textContent = project.name;
    const projectStatuses = new Set([...sessions.values()]
      .filter(session => session.project.path === project.path)
      .map(session => session.status));
    const statusIndicators = document.createElement('span');
    statusIndicators.className = 'project-status-indicators';
    const indicatorStatuses = ['ready', 'running', 'waiting', 'complete', 'error'] as const;
    const presentStatuses = indicatorStatuses.filter(status => projectStatuses.has(status));
    statusIndicators.hidden = presentStatuses.length === 0;
    statusIndicators.title = presentStatuses.map(status => statusLabels[status]).join('、');
    statusIndicators.setAttribute('aria-label', statusIndicators.title);
    for (const status of presentStatuses) {
      const dot = document.createElement('span');
      dot.className = 'project-status-dot';
      dot.dataset.status = status;
      dot.title = statusLabels[status];
      statusIndicators.append(dot);
    }
    title.append(projectName, statusIndicators);
    const projectLocation = document.createElement('div');
    projectLocation.className = 'project-location';
    const projectPath = document.createElement('span');
    projectPath.className = 'project-path';
    projectPath.textContent = project.path;
    projectPath.title = project.path;
    const openFolder = document.createElement('button');
    openFolder.className = 'open-project-folder';
    openFolder.type = 'button';
    openFolder.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 4h7v7M20 4l-9 9M18 13v6H4V5h6"/></svg>';
    openFolder.title = mac ? '在访达中打开' : '在资源管理器中打开';
    openFolder.setAttribute('aria-label', `${openFolder.title}：${project.path}`);
    openFolder.onclick = event => {
      event.stopPropagation();
      void api.openProject(project.path).then(error => {
        if (error) showError(error);
      }).catch(showError);
    };
    projectLocation.append(projectPath, openFolder);
    const remove = document.createElement('button');
    remove.className = 'remove-project';
    remove.type = 'button';
    remove.textContent = '×';
    remove.title = '移除项目';
    remove.setAttribute('aria-label', `移除项目 ${project.name}`);
    remove.onclick = () => void confirmRemoveProject(project);
    const create = document.createElement('button');
    create.className = 'new-session';
    create.type = 'button';
    create.textContent = '+';
    create.title = '新建会话';
    create.setAttribute('aria-label', `为项目 ${project.name} 新建会话`);
    create.setAttribute('aria-controls', agentPicker.id);
    create.onclick = () => void chooseAgent(project, create).catch(showError);
    const items = document.createElement('div');
    items.className = 'sessions';
    const projectSessions = [...sessions].filter(([, session]) => session.project.path === project.path);
    function sessionButton(id: string, session: Session) {
      const button = document.createElement('button');
      button.className = 'session-entry';
      button.dataset.sessionId = id;
      const label = document.createElement('span');
      label.className = 'session-name';
      label.textContent = session.name + (session.exited ? '（已退出）' : '');
      label.title = label.textContent;
      button.title = label.textContent;
      button.dataset.visible = String(assignments.includes(id));
      if (session.agent) label.prepend(agentIcon(session.agent, 'sidebar'));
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
      return button;
    }
    const liveNewThreadIds = new Set(projectSessions
      .filter(([, session]) => !session.resumedId && !session.exited)
      .map(([, session]) => session.threadId));
    const projectHistory = (histories.get(project.path) ?? []).filter(history => !liveNewThreadIds.has(history.id));
    const visibleHistory = expandedHistories.has(project.path) ? projectHistory : projectHistory.slice(0, 10);
    for (const history of visibleHistory) {
      const restored = projectSessions.find(([, session]) => session.resumedId === history.id &&
        session.resumeAgent === (history.agent ?? 'codex'));
      if (restored) {
        items.append(sessionButton(...restored));
        continue;
      }
      const resume = document.createElement('button');
      resume.className = 'resume-session';
      const name = document.createElement('span');
      name.className = 'history-name';
      const historyName = project.aliases?.[history.id] ?? history.name ?? agents[history.agent ?? 'codex'].name;
      name.title = historyName;
      resume.title = historyName;
      name.append(agentIcon(history.agent ?? 'codex', 'sidebar'), document.createTextNode(historyName));
      const time = document.createElement('time');
      time.className = 'history-time';
      const updatedAt = history.updatedAt ? new Date(history.updatedAt) : undefined;
      if (updatedAt && !Number.isNaN(updatedAt.getTime())) {
        time.dateTime = updatedAt.toISOString();
        const today = new Date();
        time.textContent = updatedAt.toDateString() === today.toDateString()
          ? `今天 ${updatedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
          : updatedAt.toLocaleString([], { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
      }
      resume.append(name, time);
      resume.onclick = () => void resumeHistory(project, history);
      items.append(resume);
    }
    if (projectHistory.length > 10) {
      const more = document.createElement('button');
      more.className = 'more-history';
      more.type = 'button';
      more.textContent = expandedHistories.has(project.path) ? '收起会话' : '更多会话';
      more.setAttribute('aria-expanded', String(expandedHistories.has(project.path)));
      more.onclick = () => {
        if (expandedHistories.has(project.path)) expandedHistories.delete(project.path);
        else expandedHistories.add(project.path);
        renderTree();
      };
      items.append(more);
    }
    const visibleHistoryIds = new Set(visibleHistory.map(history => history.id));
    for (const [id, session] of projectSessions) {
      if (session.resumedId && visibleHistoryIds.has(session.resumedId)) continue;
      const button = sessionButton(id, session);
      if (session.resumedId) items.append(button);
      else items.prepend(button);
    }
    if (loadingHistory.has(project.path)) {
      const loading = document.createElement('span');
      loading.textContent = '正在加载历史会话…';
      items.prepend(loading);
    }
    group.append(title, projectLocation, create, remove, items);
    content.append(group);
  }
  tree.replaceChildren(content);
  tree.scrollTop = scrollTop;
  api.reportRunningTasks([...sessions.values()].filter(session => session.status === 'running' && !session.exited).length);
}

api.onQuitRequested(runningTasks => {
  if (quitDialog.open) return;
  const message = runningTasks > 0
    ? `当前有 ${runningTasks} 个任务正在执行。退出 MORE 会结束所有终端会话并中断这些任务。`
    : '退出 MORE 会结束所有终端会话。';
  quitDialog.querySelector<HTMLElement>('#quit-message')!.textContent = message;
  quitDialog.returnValue = 'cancel';
  quitDialog.addEventListener('close', () => {
    if (quitDialog.returnValue === 'quit') void api.quit().catch(showError);
  }, { once: true });
  quitDialog.showModal();
});

function createSession(project: Project, id: string, name: string, resumedId: string | undefined, agent: Agent) {
  const terminal = new Terminal({
    fontFamily: mac ? 'Menlo, Monaco, monospace' : 'OpenMono, Cascadia Mono, Consolas, monospace',
    fontSize: 16, scrollback: 5000,
    cursorBlink: true, theme: { background: '#111419', foreground: '#e4e9f0' },
  });
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  const host = document.createElement('div');
  host.className = 'terminal-host';
  sessions.set(id, {
    project, name, terminal, fit, host, started: false, exited: false, unread: false,
    status: 'ready', runningCodex: false, hasCodexStatus: false, backgroundTasks: 0, resumedId,
    resumeAgent: resumedId ? agent : undefined,
  });
}

async function openSession(id: string, agent: Agent) {
  const session = sessions.get(id)!;
  const { project, terminal, host } = session;
  terminal.open(host);
  fitSession(session);
  const resume = Boolean(session.resumedId);
  let codexTitle: string | undefined;
  let titleTimer: ReturnType<typeof setTimeout> | undefined;
  let titleRevision = 0;
  let commandRevision = 0;
  let modelRevision = 0;
  function refreshModel() {
    const agent = session.agent;
    if (agent !== 'codex' && agent !== 'kimi') return;
    const revision = ++modelRevision;
    const thread = session.threadId ?? (session.resumeAgent === agent ? session.resumedId : undefined);
    void api.agentModel(id, agent, thread).then(model => {
      if (revision !== modelRevision || session.exited || session.agent !== agent || !sessions.has(id)) return;
      if (!model || (session.model?.source === '会话记录' && model.source === '配置默认')) return;
      session.model = model;
      executionMap.update();
    }).catch(() => { /* Model metadata is optional. */ });
  }
  let kimiTitle: string | undefined;
  let kimiTimer: ReturnType<typeof setTimeout> | undefined;
  let kimiRevision = 0;
  function checkKimiTitle() {
    clearTimeout(kimiTimer);
    const title = kimiTitle;
    const revision = ++kimiRevision;
    if (!title || resume || session.exited || session.agent !== 'kimi') return;
    kimiTimer = setTimeout(() => {
      if (session.exited) return;
      void api.kimiTitle(id, title).then(thread => {
        if (revision !== kimiRevision || session.exited) return;
        if (!thread) {
          // Kimi may flush state.json shortly after publishing the title; retry once.
          if (!session.threadId) kimiTimer = setTimeout(checkKimiTitle, 1200);
          return;
        }
        session.threadId = thread.id;
        refreshModel();
        recordHistory(project, thread);
        if (session.manualName) saveAlias(project, thread.id, session.manualName);
        if (!session.manualName && !project.aliases?.[thread.id] && thread.name && session.name !== thread.name) {
          session.name = thread.name;
          renderPanes();
        }
        renderTree();
      }).catch(() => {
        // Title lookup is optional for older Kimi versions.
      });
    }, 350);
  }
  function checkCodexTitle() {
    clearTimeout(titleTimer);
    const title = codexTitle;
    const revision = ++titleRevision;
    if (!title || resume || session.threadId || !session.runningCodex || !session.hasCodexStatus) return;
    titleTimer = setTimeout(() => {
      if (session.exited || session.threadId) return;
      void api.codexTitle(id, title).then(thread => {
        if (!thread || revision !== titleRevision || session.exited) return;
        session.threadId = thread.id;
        refreshModel();
        recordHistory(project, thread);
        if (session.manualName) saveAlias(project, thread.id, session.manualName);
        if (!session.nameCustomized) {
          session.name = project.aliases?.[thread.id] ?? thread.name ?? session.name;
          session.nameCustomized = true;
          renderPanes();
        }
        renderTree();
      }).catch(() => {
        // Title lookup is optional for older Codex versions.
      });
    }, 350);
  }
  terminal.onTitleChange(rawTitle => {
    if (resume) return;
    if (session.agent === 'kimi') {
      // Kimi reports the session title (generated from the first prompt, truncated to 32 chars);
      // the product name means the session is still untitled.
      const title = rawTitle.trim();
      if (!title || title === 'Kimi Code' || title === kimiTitle) return;
      kimiTitle = title;
      checkKimiTitle();
      return;
    }
    if (session.threadId) return;
    // The default Codex title is its thread name followed by the project name.
    const projectSeparator = rawTitle.lastIndexOf(' | ');
    const title = projectSeparator > 0
      ? rawTitle.slice(0, projectSeparator)
        .replace(/^(?:鈼?)?(?:[\u2800-\u28ff] |\[ [!.] \] Action Required )/, '')
        .trim()
      : undefined;
    if (title !== codexTitle) {
      codexTitle = title;
      checkCodexTitle();
    }
  });
  terminal.parser.registerOscHandler(633, signal => {
    if (session.exited) return true;
    const previousAgent = session.agent;
    const [marker, commandAgent] = signal.split(';');
    if (marker === 'C') {
      commandRevision++;
      modelRevision++;
      session.model = undefined;
      session.interrupted = false;
      session.threadId = undefined;
      codexTitle = undefined;
      kimiTitle = undefined;
      checkCodexTitle();
      session.resumeConfirmed = false;
      session.status = 'running';
      session.agent = knownAgent(commandAgent);
      session.runningCodex = session.agent === 'codex';
      session.hasCodexStatus = false;
    } else if (signal === 'A') {
      commandRevision++;
      modelRevision++;
      session.model = undefined;
      session.interrupted = false;
      session.threadId = undefined;
      codexTitle = undefined;
      checkCodexTitle();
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
    if (signal.startsWith('?')) {
      // pi-tui agents (Kimi CLI) only report state= after the terminal confirms OSC 7501 support.
      if (session.started) api.write(id, '\x1b]7501;?\x1b\\');
      return true;
    }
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
    const firstCodexStatus = !session.hasCodexStatus;
    const changed = session.status !== status || firstCodexStatus;
    const ended = status === 'complete' || status === 'error' ||
      (status === 'ready' && (session.status === 'running' || session.status === 'waiting'));
    session.status = status;
    if (status === 'running') session.interrupted = false;
    session.hasCodexStatus = true;
    const agent = knownAgent(/(?:^|:)app=([a-z]+)(?::|$)/.exec(signal)?.[1]);
    if (session.resumedId && (!agent || agent === session.resumeAgent) && status !== 'error') {
      session.resumeConfirmed = true;
      resuming.delete(session.project.path);
    }
    if (session.resumedId && status === 'error') resuming.delete(session.project.path);
    if (agent && agent !== session.agent) {
      session.model = undefined;
      session.agent = agent;
      if (agent === 'codex') session.runningCodex = true;
      renderPanes();
    }
    if (changed && status !== 'waiting') refreshModel();
    if (changed && ended && session.agent === usageAgent && (usageAgent === 'codex' || usageAgent === 'kimi')) {
      window.clearTimeout(usageTimer);
      usageTimer = window.setTimeout(refreshCurrentRateLimits, 800);
    }
    if (firstCodexStatus && (agent === 'codex' || (!agent && session.runningCodex))) checkCodexTitle();
    renderTree();
    return true;
  });
  terminal.onData(data => {
    if (data === '\x03' && (session.status === 'running' || session.status === 'waiting')) {
      session.interrupted = true;
      executionMap.update();
    }
    if (session.started && !session.exited) api.write(id, data);
  });
  terminal.onResize(({ cols, rows }) => {
    if (session.started && !session.exited) api.resize(id, cols, rows);
  });
  function canPasteImages() {
    return session.started && !session.exited && session.agent === 'codex' && session.hasCodexStatus &&
      session.status !== 'waiting' && terminal.modes.bracketedPasteMode;
  }
  host.addEventListener('paste', event => {
    if (!canPasteImages() || !event.clipboardData) return;
    const files = Array.from(event.clipboardData.files);
    const text = event.clipboardData.getData('text/plain');
    const revision = commandRevision;
    event.preventDefault();
    event.stopPropagation();
    void api.clipboardImages(id, files).then(images => {
      if (!canPasteImages() || revision !== commandRevision) return;
      if (images?.files.length) {
        // Codex treats each bracketed paste as a separate image attachment.
        for (const file of images.files) terminal.paste(file);
      } else if (images?.bitmap) {
        api.write(id, '\x16');
      } else if (text) {
        terminal.paste(text);
      }
    }).catch(error => {
      if (!canPasteImages() || revision !== commandRevision) return;
      if (text) terminal.paste(text);
      else showError(error);
    });
  }, true);
  terminal.attachCustomKeyEventHandler(event => {
    if (event.isComposing || event.keyCode === 229) return true;
    if (event.type === 'keydown' && (mac ? event.metaKey : event.ctrlKey) &&
        event.key.toLowerCase() === 'c' && terminal.hasSelection()) {
      event.preventDefault();
      void navigator.clipboard.writeText(terminal.getSelection()).catch(showError);
      return false;
    }
    return true;
  });
  async function launch() {
    try {
      await api.start(id, project.path, terminal.cols, terminal.rows, session.resumedId, agent);
    } catch (error) {
      if (!sessions.has(id)) return;
      session.exited = true;
      session.status = 'error';
      if (session.resumedId) resuming.delete(session.project.path);
      const failure = document.createElement('div');
      failure.className = 'session-start-failure';
      const message = document.createElement('p');
      message.setAttribute('role', 'alert');
      message.textContent = '终端启动失败。' + (error instanceof Error ? error.message : String(error));
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.textContent = '重试';
      retry.onclick = () => {
        if (!failure.isConnected || !sessions.has(id)) return;
        failure.remove();
        session.exited = false;
        session.status = 'ready';
        renderTree();
        terminal.focus();
        void launch();
      };
      failure.append(message, retry);
      host.append(failure);
      if (host.contains(document.activeElement)) retry.focus();
      renderTree();
      return;
    }
    session.started = true;
    if (sessions.has(id) && !session.exited) api.resize(id, terminal.cols, terminal.rows);
  }
  await launch();
}

async function chooseAgent(project: Project, trigger: HTMLButtonElement) {
  if (agentPicker.matches(':popover-open')) agentPicker.hidePopover();
  const anchor = trigger.getBoundingClientRect();
  agentPicker.textContent = '正在检测 Agent CLI…';
  agentPicker.showPopover();
  const loading = agentPicker.firstChild;
  const position = () => {
    agentPicker.style.left = `${Math.max(4, Math.min(anchor.right - agentPicker.offsetWidth, innerWidth - agentPicker.offsetWidth - 4))}px`;
    const below = anchor.bottom + 4;
    agentPicker.style.top = `${below + agentPicker.offsetHeight <= innerHeight
      ? below : Math.max(4, anchor.top - agentPicker.offsetHeight - 4)}px`;
  };
  position();

  const available = await api.availableAgents().catch(error => {
    if (agentPicker.firstChild === loading && agentPicker.matches(':popover-open')) agentPicker.hidePopover();
    throw error;
  });
  if (agentPicker.firstChild !== loading || !agentPicker.matches(':popover-open')) return;
  agentPicker.replaceChildren();
  if (!available.length) agentPicker.textContent = '未检测到可用的 Agent CLI';
  for (const agent of available) {
    const option = document.createElement('button');
    option.type = 'button';
    option.dataset.agent = agent;
    option.append(agentIcon(agent), document.createTextNode(agents[agent].name));
    option.onclick = () => {
      agentPicker.hidePopover();
      if (projects.includes(project)) startSession(project, agent);
    };
    agentPicker.append(option);
  }
  position();
  agentPicker.querySelector('button')?.focus();
}

function startSession(project: Project, agent: Agent, resumeId?: string, resumeName?: string) {
  notice.textContent = '';
  const id = crypto.randomUUID();
  createSession(project, id, resumeId ? (project.aliases?.[resumeId] ?? resumeName ?? agents[agent].name) : `${agents[agent].name} ${nextSession++}`,
    resumeId, agent);
  selectSession(id);
  void openSession(id, agent);
  sessions.get(id)!.terminal.focus();
}

async function resumeHistory(project: Project, history: import('./bridge').CodexSession) {
  const existing = [...sessions].find(([, session]) => session.project.path === project.path &&
    (session.threadId ?? session.resumedId) === history.id &&
    (!session.resumedId || session.resumeAgent === (history.agent ?? 'codex')) && !session.exited);
  if (existing) return selectSession(existing[0]);
  startSession(project, history.agent ?? 'codex', history.id, history.name ?? undefined);
}

function disposeSession(id: string) {
  const session = sessions.get(id);
  session?.terminal.dispose();
  if (session?.resumedId && !session.resumeConfirmed) resuming.delete(session.project.path);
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
    ? '\u9879\u76ee\u76ee\u5f55\u548c Codex \u4f1a\u8bdd\u5386\u53f2\u4f1a\u4fdd\u7559\u3002\u79fb\u9664\u540e\uff0c\u8be5\u9879\u76ee\u6b63\u5728\u8fd0\u884c\u7684\u7ec8\u7aef\u4f1a\u5173\u95ed\u3002'
    : '\u9879\u76ee\u76ee\u5f55\u548c Codex \u4f1a\u8bdd\u5386\u53f2\u4f1a\u4fdd\u7559\u3002';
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
    closeSessionTitle.replaceChildren();
    if (session.agent) {
      const icon = document.createElement('img');
      icon.src = lightAgentLogo(session.agent);
      icon.alt = agents[session.agent].name;
      icon.dataset.agent = session.agent;
      closeSessionTitle.append(icon);
    }
    closeSessionTitle.append(document.createTextNode(session.name));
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

function clearPaneDrag() {
  draggedPane = undefined;
  for (const pane of panes) pane.classList.remove('swap-target');
}

for (const [index, pane] of panes.entries()) {
  const title = pane.querySelector<HTMLButtonElement>('.pane-title')!;
  pane.addEventListener('focusin', () => {
    if (activePane === index) return;
    activePane = index;
    renderPanes();
    renderTree();
  });
  title.onclick = () => {
    activePane = index;
    renderPanes(true);
    renderTree();
  };
  title.ondragstart = event => {
    if (!title.draggable) {
      event.preventDefault();
      return;
    }
    draggedPane = index;
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', String(index));
    }
  };
  title.ondragend = clearPaneDrag;
  pane.ondragover = event => {
    if (draggedPane === undefined || draggedPane === index || !split) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    pane.classList.add('swap-target');
  };
  pane.ondragleave = event => {
    if (event.relatedTarget instanceof Node && pane.contains(event.relatedTarget)) return;
    pane.classList.remove('swap-target');
  };
  pane.ondrop = event => {
    const source = draggedPane;
    clearPaneDrag();
    if (source === undefined || source === index || !split) return;
    event.preventDefault();
    [assignments[source], assignments[index]] = [assignments[index], assignments[source]];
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
        session.manualName = session.name;
        const thread = session.threadId ?? session.resumedId;
        if (thread) saveAlias(session.project, thread, session.name);
        session.nameCustomized = true;
      }
      renderPanes(true);
      renderTree();
    }, { once: true });
    renameDialog.showModal();
    input.select();
  };
}

document.addEventListener('keydown', event => {
  if (event.isComposing || event.keyCode === 229 || !(mac ? event.metaKey : event.ctrlKey) ||
      !event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key) ||
      confirmation.open || renameDialog.open || sessions.size < 2) return;
  event.preventDefault();
  const ids = [...sessions.keys()];
  const current = ids.findIndex(id => id === assignments[activePane]);
  const offset = event.key === 'ArrowDown' ? 1 : -1;
  selectSession(ids[current < 0 ? 0 : (current + offset + ids.length) % ids.length]);
}, true);

function renderSplitButton() {
  splitButton.setAttribute('aria-pressed', String(split));
  splitButton.setAttribute('aria-label', split ? '收起分屏' : '左右分屏');
  splitButton.title = split ? '收起分屏' : '左右分屏';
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
    renderPanes();
    renderTree();
    await refreshProject(existing);
  } catch (error) {
    showError(error);
  }
};

function updateBackgroundTasks(session: Session) {
  if (session.agent !== 'kimi') return;
  const buffer = session.terminal.buffer.active;
  let count = 0;
  const statusStart = Math.max(buffer.baseY, buffer.baseY + session.terminal.rows - 4);
  for (let y = statusStart; y < buffer.baseY + session.terminal.rows; y++) {
    const line = buffer.getLine(y)?.translateToString(true).trim() ?? '';
    const match = /^K\S+\s+(?:Pro\s+)?thinking:\s*\S+\s+\[(\d+) tasks? running\]$/.exec(line);
    if (match) count = Number(match[1]);
  }
  if (session.backgroundTasks === count) return;
  session.backgroundTasks = count;
  renderTree();
}

api.onTerminalEvent(event => {
  const session = sessions.get(event.id);
  if (!session) return;
  if (event.type === 'title') {
    if (!session.runningCodex || session.exited || session.manualName || session.project.aliases?.[event.thread] ||
        (session.threadId ?? session.resumedId) !== event.thread || session.name === event.name) return;
    session.name = event.name;
    recordHistory(session.project, { id: event.thread, name: event.name, agent: 'codex', updatedAt: new Date().toISOString() });
    renderPanes();
    renderTree();
    return;
  }
  if (event.type === 'data') {
    session.terminal.write(event.data, () => updateBackgroundTasks(session));
    if (!session.unread && assignments[0] !== event.id && (!split || assignments[1] !== event.id)) {
      session.unread = true;
      renderTree();
    }
  }
  else {
    session.exited = true;
    session.status = 'complete';
    if (session.resumedId) resuming.delete(session.project.path);
    if (session.runningCodex) void refreshProject(session.project).catch(showError);
    if (session.agent) {
      session.agent = undefined;
      renderPanes();
    }
    session.terminal.writeln(`\r
\u8fdb\u7a0b\u5df2\u9000\u51fa\uff08${event.code})）`);
    renderTree();
  }
});
const paneResizeObserver = new ResizeObserver(fitVisible);
for (const pane of panes) paneResizeObserver.observe(pane);
addButton.disabled = true;
splitButton.disabled = true;
void api.projects().then(items => {
  projects.push(...items);
  for (const project of items) histories.set(project.path, project.history ?? []);
  renderPanes();
  renderTree();
  addButton.disabled = false;
  splitButton.disabled = false;
}).catch(error => {
  renderPanes();
  showError(error);
});

function updateUsageAgent(agent?: Agent, refresh = false) {
  if (agent === usageAgent && !refresh) return;
  usageAgent = agent;
  window.clearTimeout(usageTimer);
  const request = ++usageRequest;
  const known = knownAgent(agent);
  usageAgentIcon.hidden = !known;
  usageValues.hidden = !known;
  if (known) {
    const { name } = agents[known];
    usageAgentIcon.src = lightAgentLogo(known);
    usageAgentIcon.alt = name;
    usageAgentIcon.title = `${name} 余量`;
    document.querySelector<HTMLElement>('#usage-status')!.setAttribute('aria-label', `${name} 余量`);
    const secondaryLabel = known === 'kimi' ? 'Monthly' : 'Weekly';
    const secondary = usageValues.querySelector<HTMLElement>('[data-window="weekly"]')!;
    secondary.querySelector<HTMLElement>('.usage-label')!.textContent = secondaryLabel;
    secondary.querySelector<HTMLElement>('.usage-track')!.setAttribute('aria-label', `${secondaryLabel} 剩余量`);
  }
  usageValues.querySelectorAll<HTMLElement>('[data-window]').forEach(element => {
    element.querySelector<HTMLElement>('.usage-fill')!.style.width = '0%';
    element.querySelector<HTMLElement>('.usage-fill')!.style.backgroundColor = '';
    element.querySelector<HTMLElement>('.usage-track')!.removeAttribute('aria-valuenow');
    element.querySelector<HTMLElement>('.usage-percent')!.textContent = '--';
    element.querySelector<HTMLElement>('.usage-percent')!.style.color = '';
    element.querySelector<HTMLElement>('.usage-reset')!.textContent = '';
  });
  if (!known) return;
  const cached = usageCache.get(known);
  if (cached) renderRateLimits(known, cached);
  void refreshRateLimits(known, request);
}

function refreshCurrentRateLimits() {
  window.clearTimeout(usageTimer);
  if (!usageAgent || document.visibilityState === 'hidden') return;
  void refreshRateLimits(usageAgent, ++usageRequest);
}

window.setInterval(refreshCurrentRateLimits, 120_000);
window.addEventListener('focus', refreshCurrentRateLimits);
document.addEventListener('visibilitychange', refreshCurrentRateLimits);

async function refreshRateLimits(agent: Agent, request: number) {
  try {
    const limits = await api.rateLimits(agent);
    if (request !== usageRequest || limits?.agent !== agent) return;
    const valid = limits.fiveHour !== undefined || limits.weekly !== undefined || limits.monthly !== undefined;
    if (valid) usageCache.set(agent, limits);
    renderRateLimits(agent, valid ? limits : usageCache.get(agent), !valid);
    if (valid) {
      const now = Date.now();
      const resets = Object.values(limits.resetsAt ?? {}).filter((reset): reset is number =>
        typeof reset === 'number' && reset > now);
      if (resets.length) {
        usageTimer = window.setTimeout(refreshCurrentRateLimits, Math.min(...resets) - now + 1000);
      }
    }
  } catch {
    if (request !== usageRequest) return;
    renderRateLimits(agent, usageCache.get(agent), true);
  }
}

function renderRateLimits(agent: Agent, limits?: CodexRateLimits, stale = false) {
  usageValues.title = stale && limits ? '余量刷新失败，当前显示上次成功读取的数值' : '';
  executionMap.rateLimits(agent, limits);
  for (const key of agent === 'kimi' ? ['fiveHour', 'monthly'] as const : ['fiveHour', 'weekly'] as const) {
    const element = usageValues.querySelector<HTMLElement>(`[data-window="${key === 'monthly' ? 'weekly' : key}"]`)!;
    const track = element.querySelector<HTMLElement>('.usage-track')!;
    const fill = element.querySelector<HTMLElement>('.usage-fill')!;
    const percent = element.querySelector<HTMLElement>('.usage-percent')!;
    const value = limits?.[key];
    const reset = element.querySelector<HTMLElement>('.usage-reset')!;
    const timestamp = new Date(key === 'monthly' ? 0 : limits?.resetsAt?.[key] ?? 0);
    if (value !== undefined && timestamp.getTime() > Date.now()) {
      const full = resetTimeFormat.format(timestamp);
      reset.textContent = key === 'weekly' ? full.slice(5) : full.slice(-5);
      reset.title = `下次重置时间（北京时间）${full}`;
    } else {
      reset.textContent = '';
      reset.removeAttribute('title');
    }
    if (value === undefined) {
      fill.style.width = '0%';
      fill.style.backgroundColor = '';
      track.removeAttribute('aria-valuenow');
      percent.textContent = '不可用';
      percent.style.color = '';
    } else {
      const remaining = Math.max(0, Math.min(100, value));
      const ratio = remaining / 100;
      const green = [34, 197, 94];
      const darkRed = [255, 59, 48];
      const color = green.map((channel, index) =>
        Math.round(darkRed[index] + (channel - darkRed[index]) * ratio));
      const colorValue = `rgb(${color.join(', ')})`;
      fill.style.width = `${remaining}%`;
      fill.style.backgroundColor = colorValue;
      track.setAttribute('aria-valuenow', String(Math.round(remaining)));
      percent.textContent = `${Math.round(remaining)}%`;
      percent.style.color = colorValue;
    }
  }
}
