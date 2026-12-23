export type Point = { x: number; y: number };
export type Route = {
  id: string; keys: string[]; state: string; since: number; background?: boolean;
  quota?: 'fiveHour' | 'period';
};
export const returnTime = 1000;

function curve(a: Point, b: Point, active: boolean) {
  const mid = (a.x + b.x) / 2;
  const path = new Path2D();
  path.moveTo(a.x, a.y);
  path.bezierCurveTo(mid, a.y, mid, b.y, b.x, b.y);
  const points = [a];
  let distance = 0;
  for (let i = 1; active && i <= 48; i++) {
    const t = i / 48, u = 1 - t;
    const x = u ** 3 * a.x + 3 * t * u * mid + t ** 3 * b.x;
    const y = a.y + (b.y - a.y) * t * t * (3 - 2 * t);
    const prev = points[i - 1];
    distance += Math.hypot(x - prev.x, y - prev.y);
    points.push({ x, y });
  }
  return { path, points, distance };
}
type Curve = ReturnType<typeof curve>;

function quotaColor(quota: NonNullable<Route['quota']>) {
  return quota === 'period' ? '#7f1d1d' : '#ef4444';
}

function drop(ctx: CanvasRenderingContext2D, edge: Curve, t: number, reverse: boolean, background: boolean, quota?: Route['quota']) {
  const color = quota ? quotaColor(quota) : reverse ? '#39ffb6' : background ? '#a1a8b2' : '#44deff';
  const step = 2 / Math.max(edge.distance, 1);
  ctx.fillStyle = color;
  for (let i = 10; i >= 0; i--) {
    const progress = t - i * step;
    if (progress < 0) continue;
    const index = (reverse ? 1 - progress : progress) * 48;
    const n = Math.min(47, Math.floor(index));
    const a = edge.points[n], b = edge.points[n + 1];
    const x = a.x + (b.x - a.x) * (index - n), y = a.y + (b.y - a.y) * (index - n);
    ctx.globalAlpha = 1 - i / 11;
    ctx.beginPath();
    ctx.arc(x, y, 2.6 - .18 * i, 0, 2 * Math.PI);
    ctx.fill();
    if (!i) {
      const image = quota ? quota === 'period' ? periodRed : fiveHourRed : reverse ? green : background ? gray : cyan;
      ctx.drawImage(image, x - 9, y - 9, 18, 18);
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(x, y, 1.6, 0, 2 * Math.PI);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}

function glow(color: string) {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 36;
  const ctx = tile.getContext('2d')!;
  const gradient = ctx.createRadialGradient(18, 18, 0, 18, 18, 18);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, color + '00');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 36, 36);
  return tile;
}
const cyan = glow('#44deff'), green = glow('#39ffb6'), gray = glow('#a1a8b2');
const fiveHourRed = glow('#ef4444'), periodRed = glow('#7f1d1d');

export function createAnimation(base: HTMLCanvasElement, overlay: HTMLCanvasElement) {
  const bg = base.getContext('2d')!, ctx = overlay.getContext('2d')!;
  const edges: { line: Curve; tasks: Route[]; leg: number; running: Route[]; returning: Route[] }[] = [];
  let period = 0;
  let frame = 0, last = 0, interval = 33;
  function stop() {
    cancelAnimationFrame(frame);
    frame = 0;
    ctx.clearRect(0, 0, overlay.width, overlay.height);
  }
  function draw(now: number) {
    if (now - last < interval) {
      frame = requestAnimationFrame(draw);
      return;
    }
    last = now;
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    let moving = false;
    for (const { line, tasks, leg, running, returning } of edges) {
      const state = running.length ? running.every(t => t.state === 'background') ? 'background' : 'running'
        : returning.length ? 'returning' : tasks.find(t => t.state !== 'finished')?.state ?? 'finished';
      const quota = tasks.find(t => t.quota)?.quota;
      const completed = state === 'returning' || state === 'finished' && !tasks.every(t => t.background);
      ctx.strokeStyle = quota && completed ? quotaColor(quota) : state === 'background' ? '#7d8794' : state === 'running' ? '#29bcd9'
        : state === 'finished' && tasks.every(t => t.background) ? '#7d8794'
        : state === 'returning' || state === 'finished' ? '#39ffb6'
        : state === 'waiting' ? '#ffb84d' : '#ff637e';
      ctx.lineWidth = 1.5;
      ctx.stroke(line.path);
      for (const group of [running, returning]) {
        if (!group.length) continue;
        moving = true;
        const reverse = group === returning;
        const count = Math.min(3, group.length);
        for (let i = 0; i < count; i++) {
          const elapsed = Math.max(0, now - group[i].since);
          const t = reverse ? elapsed / (returnTime / 2) - (1 - leg)
            : ((elapsed / period + i / count) % 1) * 2.35 - leg;
          if (t >= 0 && t <= 1) drop(ctx, line, t, reverse, group[i].state === 'background', reverse ? group[i].quota : undefined);
        }
      }
    }
    frame = moving ? requestAnimationFrame(draw) : 0;
  }

  function layout(columns: Map<string, Point>[], routes: Route[], hover?: string) {
    stop();
    edges.length = 0;
    const width = base.clientWidth, height = base.clientHeight;
    if (!width || !height) return;
    period = Math.max(1150, width * 1.45);
    const scale = Math.min(devicePixelRatio, 2);
    for (const c of [bg, ctx]) {
      if (c.canvas.width !== Math.round(width * scale)) c.canvas.width = Math.round(width * scale);
      if (c.canvas.height !== Math.round(height * scale)) c.canvas.height = Math.round(height * scale);
      c.setTransform(scale, 0, 0, scale, 0, 0);
    }
    bg.clearRect(0, 0, width, height);
    bg.setLineDash([3, 5]);
    const total = (columns[0].size + columns[2].size) * columns[1].size;
    const alpha = Math.min(.38, 3.5 / Math.sqrt(total)) * (hover ? .35 : 1);
    const related = routes.filter(r => hover && r.keys.includes(hover));
    for (let leg = 0; leg < 2; leg++) {
      for (const [from, a] of columns[leg]) for (const [to, b] of columns[leg + 1]) {
        const tasks = routes.filter(r => r.keys[leg] === from && r.keys[leg + 1] === to);
        const line = curve(a, b, tasks.length > 0);
        const focus = hover === from || hover === to || tasks.some(t => related.includes(t));
        bg.strokeStyle = focus ? '#608eb9' : 'rgba(94,130,165,' + alpha + ')';
        bg.stroke(line.path);
        if (tasks.length) edges.push({
          line, tasks, leg,
          running: tasks.filter(t => t.state === 'running' || t.state === 'background'),
          returning: tasks.filter(t => t.state === 'returning'),
        });
      }
    }
    const active = routes.filter(t => t.state !== 'finished').length;
    interval = active > 20 ? 65 : active > 6 ? 48 : 32;
    last = -100;
    draw(performance.now());
  }
  function hit(x: number, y: number) {
    ctx.lineWidth = 10;
    return edges.find(e => ctx.isPointInStroke(e.line.path,
      x * overlay.width / overlay.clientWidth, y * overlay.height / overlay.clientHeight))?.tasks ?? [];
  }
  return { layout, stop, hit, lastDraw: () => last };
}
