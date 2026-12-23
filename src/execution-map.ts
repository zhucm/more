import { agents, lightAgentLogo, type Agent } from './agents';
import type { AgentModel, CodexRateLimits, Project } from './bridge';
import { createAnimation, returnTime, type Point, type Route } from './execution-animation';

const examples: Record<Agent, string> = {
  codex: 'GPT', kimi: 'Kimi', claude: 'Claude Sonnet', grok: 'Grok', deepseek: 'DeepSeek',
  agy: 'Gemini Pro', copilot: 'GPT', opencode: 'Claude Sonnet',
};
const activeStates = ['waiting', 'error', 'running', 'returning', 'background'];
const labels = { running: '执行中', waiting: '等待', error: '失败', ready: '就绪', complete: '完成' };
type Session = {
  project: Project; name: string; agent?: Agent; status: keyof typeof labels;
  exited: boolean; model?: AgentModel; interrupted?: boolean; hasCodexStatus: boolean; backgroundTasks: number;
};
type Task = Route & { description: string; model: string; source: string; effort: string };
type Row = { key: string; label: string; hint: string; agent?: Agent; source?: string; effort?: string };
const modelKey = (model: string, effort: string) => 'm:' + model + (effort ? '#' + effort : '');

export function createExecutionMap(projects: Project[], sessions: Map<string, Session>, select: (id: string) => void) {
  const root = document.querySelector<HTMLElement>('#execution-map')!;
  const toggle = root.querySelector<HTMLButtonElement>('#map-toggle')!;
  const body = root.querySelector<HTMLElement>('#map-body')!;
  const graph = root.querySelector<HTMLElement>('#map-graph')!;
  const grip = root.querySelector<HTMLElement>('#map-grip')!;
  const counts = root.querySelector<HTMLElement>('#map-counts')!;
  const stats = root.querySelectorAll<HTMLElement>('#map-stats dd');
  let total = 0, succeeded = 0, failed = 0;
  const failures: (Task & { at: number })[] = [];
  const menu = root.querySelector<HTMLElement>('#map-menu')!;
  const tooltip = document.createElement('div');
  tooltip.id = 'agent-tooltip';
  tooltip.setAttribute('role', 'tooltip');
  tooltip.hidden = true;
  document.body.append(tooltip);
  const failedStat = root.querySelector<HTMLElement>('#map-stats [data-state=error]')!;
  const lists = Array.from(graph.querySelectorAll<HTMLElement>('.map-list'));
  const overlay = graph.querySelector<HTMLCanvasElement>('#map-flow')!;
  const animation = createAnimation(graph.querySelector('#map-links')!, overlay);
  const all = Object.keys(agents) as Agent[];
  let available: Agent[] = [], tasks: Task[] = [], hover: string | undefined;
  const limits = new Map<Agent, CodexRateLimits>();
  function quotaState(agent: Agent): 'fiveHour' | 'period' | undefined {
    const agentLimits = limits.get(agent);
    const period = agent === 'kimi' ? agentLimits?.monthly : agentLimits?.weekly;
    if (period === 0) return 'period';
    if (agentLimits?.fiveHour === 0) return 'fiveHour';
  }
  let previous = new Map<string, Task>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let watchdog: ReturnType<typeof setInterval> | undefined;
  let pending = 0, signature = '';
  const visible = () => !body.hidden && !document.hidden;

  function choose(items: Route[], x: number, y: number) {
    const choices = items.filter(t => sessions.has(t.id));
    if (!choices.length) return;
    if (choices.length === 1) return select(choices[0].id);
    menu.replaceChildren();
    for (const task of choices) {
      const button = document.createElement('button');
      const session = sessions.get(task.id)!;
      button.textContent = session.project.name + ' / ' + session.name + ' · ' + labels[session.status];
      button.onclick = () => {
        menu.hidePopover();
        if (sessions.has(task.id)) select(task.id);
      };
      menu.append(button);
    }
    menu.showPopover();
    menu.style.left = Math.min(x, innerWidth - menu.offsetWidth) + 'px';
    menu.style.top = Math.min(y, innerHeight - menu.offsetHeight) + 'px';
  }
  function showFailures(x?: number, y?: number) {
    if (!failures.length) return;
    menu.replaceChildren();
    const heading = document.createElement('strong');
    heading.textContent = `失败任务（${failures.length}）`;
    menu.append(heading);
    for (const failure of failures) {
      const button = document.createElement('button');
      const time = document.createElement('time');
      time.textContent = new Date(failure.at).toLocaleTimeString('zh-CN', { hour12: false });
      const description = document.createElement('span');
      description.textContent = failure.description;
      description.title = failure.description;
      button.append(time, description);
      button.disabled = !sessions.has(failure.id);
      button.onclick = () => {
        menu.hidePopover();
        if (sessions.has(failure.id)) select(failure.id);
      };
      menu.append(button);
    }
    menu.classList.add('failure-list');
    menu.showPopover();
    const bounds = menu.getBoundingClientRect();
    menu.style.left = Math.max(0, Math.min(x ?? bounds.left, innerWidth - bounds.width)) + 'px';
    menu.style.top = Math.max(0, Math.min(y ?? bounds.top, innerHeight - bounds.height)) + 'px';
  }
  failedStat.onclick = e => showFailures(e.clientX, e.clientY);
  failedStat.onkeydown = e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    const bounds = failedStat.getBoundingClientRect();
    showFailures(bounds.left, bounds.bottom);
  };
  menu.addEventListener('beforetoggle', () => {
    if (menu.matches(':popover-open')) menu.classList.remove('failure-list');
  });
  overlay.onpointermove = e => {
    overlay.style.cursor = animation.hit(e.offsetX, e.offsetY).length ? 'pointer' : '';
  };
  overlay.onclick = e => choose(animation.hit(e.offsetX, e.offsetY), e.clientX, e.clientY);

  function layout() {
    pending = 0;
    if (!visible()) return;
    const bounds = graph.getBoundingClientRect();
    const columns = lists.map((list, column) => {
      const points = new Map<string, Point>();
      const rows = Array.from(list.children) as HTMLElement[];
      const size = Math.min(36, Math.max(22, bounds.height / Math.max(rows.length, 1)));
      list.style.setProperty('--row', size + 'px');
      list.style.paddingTop = Math.max(0, (bounds.height - size * rows.length) / 2) + 'px';
      const box = list.getBoundingClientRect();
      const x = (column === 0 ? box.right : column === 1 ? box.left + box.width / 2 : box.left + 8) - bounds.left;
      const first = parseFloat(list.style.paddingTop) + size / 2 - list.scrollTop;
      let above = 0, below = 0;
      rows.forEach((row, i) => {
        const y = first + i * size;
        if (y >= 0 && y <= bounds.height) points.set(row.dataset.key!, { x, y });
        else if (row.dataset.state || row.dataset.finished) {
          if (row.dataset.state) {
            if (y < 0) above++; else below++;
          }
          points.set(row.dataset.key!, { x, y: y < 0 ? 1 : bounds.height - 1 });
        }
      });
      const header = root.querySelector('#map-head')!.children[column];
      header.textContent = ['项目', 'Agent', '模型'][column] + (above ? ' ↑' + above : '') + (below ? ' ↓' + below : '');
      return points;
    });
    animation.layout(columns, tasks.filter(t => (activeStates.includes(t.state) || t.state === 'finished') && t.keys.length === 3), hover);
  }
  function schedule() {
    if (!pending && visible()) pending = requestAnimationFrame(layout);
  }
  function recoverAnimation() {
    if (performance.now() - animation.lastDraw() < 1000 || !visible()) return;
    // A lost layout callback can also leave schedule() blocked.
    cancelAnimationFrame(pending);
    layout();
  }
  for (const list of lists) list.onscroll = schedule;
  new ResizeObserver(schedule).observe(graph);

  function showAgentTooltip(button: HTMLElement, label: string) {
    tooltip.textContent = label;
    tooltip.hidden = false;
    const bounds = button.getBoundingClientRect();
    const left = Math.max(4, Math.min(bounds.left + (bounds.width - tooltip.offsetWidth) / 2,
      innerWidth - tooltip.offsetWidth - 4));
    const below = bounds.bottom + 6;
    const top = below + tooltip.offsetHeight <= innerHeight ? below : bounds.top - tooltip.offsetHeight - 6;
    tooltip.style.left = left + 'px';
    tooltip.style.top = Math.max(4, top) + 'px';
  }

  function renderRows(list: HTMLElement, rows: Row[]) {
    const scroll = list.scrollTop;
    const content = document.createDocumentFragment();
    for (const { key, label, hint, agent, source, effort } of rows) {
      const button = document.createElement('button');
      button.dataset.key = key;
      const linked = tasks.filter(task => task.keys.includes(key));
      const active = linked.filter(t => activeStates.includes(t.state));
      const state = activeStates.find(s => active.some(t => t.state === s));
      if (state) button.dataset.state = state;
      else if (linked.some(t => t.state === 'finished')) button.dataset.finished = 'true';
      const icon = document.createElement('i');
      button.append(icon);
      if (agent) {
        const quota = quotaState(agent);
        if (quota) button.dataset.quota = quota;
        const img = document.createElement('img');
        img.src = lightAgentLogo(agent);
        img.alt = label;
        icon.append(img);
        if (!available.includes(agent) && !linked.length) button.className = 'absent';
      } else {
        const name = document.createElement('span');
        name.textContent = label;
        button.append(name);
        if (effort) {
          const tag = document.createElement('small');
          tag.className = 'model-effort';
          tag.dataset.effort = effort;
          tag.textContent = effort;
          button.append(tag);
        }
        if (source === '配置默认') {
          const tag = document.createElement('small');
          tag.textContent = source;
          button.append(tag);
        }
      }
      if (active.length > 1) {
        const badge = document.createElement('b');
        badge.textContent = '×' + active.length;
        button.append(badge);
      }
      const description = [hint, ...linked.map(t => t.description)].join('\n');
      if (agent) button.setAttribute('aria-label', description);
      else button.title = description;
      button.tabIndex = linked.length ? 0 : -1;
      if (linked.length) {
        button.dataset.live = '';
        button.onclick = e => choose(state === 'waiting' ? linked.filter(t => t.state === state)
          : active.length ? active : linked, e.clientX, e.clientY);
      }
      button.onpointerenter = () => {
        hover = key;
        if (agent) showAgentTooltip(button, label);
        schedule();
      };
      button.onpointerleave = () => {
        hover = undefined;
        tooltip.hidden = true;
        schedule();
      };
      content.append(button);
    }
    tooltip.hidden = true;
    list.replaceChildren(content);
    list.scrollTop = scroll;
  }

  function update() {
    const now = performance.now();
    const next = new Map<string, Task>();
    let timeout = Infinity;
    for (const [id, s] of sessions) {
      if (s.exited && s.status !== 'error') continue;
      const agent = s.agent;
      const old = previous.get(id);
      const model = s.model?.name ?? '未知模型';
      const source = s.model?.source ?? '';
      const effort = s.model?.effort ?? '';
      const quota = agent ? quotaState(agent) : undefined;
      const keys = ['p:' + s.project.path];
      if (agent) keys.push('a:' + agent, modelKey(model, effort));
      let state: string = s.interrupted ? 'ready' : s.status;
      // Launching a CLI is not a model turn.
      if (agent && !s.hasCodexStatus && state === 'running') state = 'ready';
      if (agent && s.hasCodexStatus && !s.interrupted && !s.exited) {
        const pending = old?.keys[1] === keys[1] && (old.state === 'running' || old.state === 'waiting');
        if (!pending && (state === 'running' || state === 'waiting')) total++;
        if (pending && (state === 'complete' || state === 'ready')) succeeded++;
        if (pending && state === 'error') failed++;
      }
      if (agent && old?.keys[1] === keys[1] && !s.interrupted &&
          (state === 'complete' || state === 'ready') &&
          (old.state === 'running' || old.state === 'waiting' || old.state === 'returning' || old.state === 'finished')) {
        const returning = old.state === 'running' || old.state === 'returning' && now < old.since + returnTime;
        state = visible() && returning ? 'returning' : 'finished';
      }
      if (agent && s.backgroundTasks > 0 && (state === 'ready' || state === 'complete' || state === 'finished')) {
        state = 'background';
      }
      const since = old?.state === state ? old.since : now;
      if (state === 'returning') timeout = Math.min(timeout, since + returnTime - now);
      const description = [s.project.name, s.name, agent && agents[agent].name,
        agent && model, effort && '思考深度：' + effort, source, state === 'background' ? '后台执行' : labels[s.status]].filter(Boolean).join(' · ');
      const runningNow = state === 'running' || state === 'waiting' || state === 'returning' || state === 'background';
      const background = Boolean(agent && old?.background || agent && !visible() && runningNow) && !(visible() && runningNow);
      const task = { id, keys, state, since, description, model, source, effort, background, quota };
      if (agent && s.hasCodexStatus && !s.interrupted && !s.exited && old?.keys[1] === keys[1] &&
          (old.state === 'running' || old.state === 'waiting') && state === 'error') {
        failures.unshift({ ...task, at: Date.now() });
      }
      next.set(id, task);
    }
    previous = next;
    tasks = [...next.values()];
    clearTimeout(timer);
    if (isFinite(timeout)) timer = setTimeout(update, Math.ceil(timeout));
    const stamp = JSON.stringify([projects.map(p => [p.name, p.path]), available, tasks, [...limits], visible()]);
    if (stamp === signature) return;
    signature = stamp;
    const waiting = tasks.filter(t => t.keys.length === 3 && t.state === 'waiting').length;
    const running = tasks.filter(t => t.keys.length === 3 && t.state === 'running').length;
    if (tasks.some(t => t.state === 'running' || t.state === 'background') && visible()) {
      watchdog ??= setInterval(recoverAnimation, 1000);
    } else if (watchdog !== undefined) {
      clearInterval(watchdog);
      watchdog = undefined;
    }
    [total, succeeded, failed, waiting, running].forEach((value, i) => {
      if (stats[i].textContent !== String(value)) stats[i].textContent = String(value);
    });
    failedStat.tabIndex = failures.length ? 0 : -1;
    failedStat.setAttribute('role', 'button');
    failedStat.setAttribute('aria-label', `查看 ${failures.length} 条失败任务`);
    failedStat.title = failures.length ? '点击查看每条失败任务' : '暂无失败任务';
    counts.replaceChildren();
    for (const state of ['running', 'waiting', 'error'] as const) {
      const n = tasks.filter(t => t.state === state).length;
      const span = document.createElement('span');
      if (n) span.dataset.state = state;
      span.textContent = n + ' ' + labels[state];
      counts.append(span);
    }
    if (!visible()) {
      animation.stop();
      return;
    }
    hover = undefined;
    const ordered = [...all].sort((a, b) => Number(available.includes(b)) - Number(available.includes(a)));
    const models = new Map<string, Row>();
    for (const agent of ordered) {
      const linked = tasks.filter(t => t.keys[1] === 'a:' + agent);
      const entries = linked.length ? linked : [{ model: examples[agent], source: '示例', effort: '' }];
      for (const { model, source, effort } of entries) {
        const key = modelKey(model, effort);
        const old = models.get(key);
        if (old && (source === '示例' || old.source === '会话记录')) continue;
        const hint = [model, effort && '思考深度：' + effort, source].filter(Boolean).join(' · ');
        models.set(key, { key, label: model, hint, source, effort });
      }
    }
    renderRows(lists[0], projects.map(p => ({ key: 'p:' + p.path, label: p.name, hint: p.path })));
    renderRows(lists[1], ordered.map(agent => ({ agent, key: 'a:' + agent, label: agents[agent].name, hint: agents[agent].name })));
    renderRows(lists[2], [...models.values()]);
    schedule();
  }
  function collapse(value: boolean) {
    body.hidden = value;
    toggle.setAttribute('aria-expanded', String(!value));
    update();
  }
  function resize(value: number) {
    const height = Math.max(160, Math.min(value, innerHeight * .45));
    root.style.setProperty('--map-height', height + 'px');
    grip.setAttribute('aria-valuenow', String(Math.round(height)));
  }
  const saveHeight = () => localStorage.setItem('map-height', String(root.offsetHeight));
  grip.onpointerdown = e => {
    if (e.button === 0) { grip.setPointerCapture(e.pointerId); e.preventDefault(); }
  };
  grip.onpointermove = e => {
    if (grip.hasPointerCapture(e.pointerId)) resize(e.clientY - root.getBoundingClientRect().top + 3);
  };
  grip.onlostpointercapture = saveHeight;
  grip.onkeydown = e => {
    if (!['ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    resize(root.offsetHeight + (e.key === 'ArrowUp' ? -10 : 10));
    saveHeight();
  };
  toggle.onclick = () => {
    collapse(!body.hidden);
    localStorage.setItem('map-hidden', String(body.hidden));
  };
  document.addEventListener('visibilitychange', update);
  resize(Number(localStorage.getItem('map-height')) || 260);
  collapse(localStorage.getItem('map-hidden') === 'true');
  return {
    update,
    installed(items: Agent[]) { available = items; update(); },
    rateLimits(agent: Agent, value?: CodexRateLimits) {
      if (value) limits.set(agent, value);
      else limits.delete(agent);
      update();
    },
  };
}
