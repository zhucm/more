import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { CodexRateLimits, CodexSession } from './bridge';

const SESSION_ID = /^[a-zA-Z0-9_-]+$/;

interface KimiState {
  id?: unknown;
  cwd?: unknown;
  title?: unknown;
  updatedAt?: unknown;
}

interface StoredKimiSession {
  id: string;
  title: string;
  updatedAt: number;
}

function normalizePath(path: string) {
  const normalized = path.replaceAll('\\', '/');
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

async function readState(path: string): Promise<KimiState | undefined> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as KimiState;
  } catch {
    return undefined;
  }
}

async function readSessions(cwd: string, sessionId?: string): Promise<StoredKimiSession[]> {
  const home = process.env.KIMI_CODE_HOME || join(homedir(), '.kimi-code');
  const root = join(home, 'sessions');
  const wanted = normalizePath(cwd);
  const matches: StoredKimiSession[] = [];
  let slugs: string[];
  try {
    slugs = await readdir(root);
  } catch {
    return [];
  }
  for (const slug of slugs) {
    let ids: string[];
    try {
      ids = await readdir(join(root, slug));
    } catch {
      continue;
    }
    for (const id of ids) {
      if (!SESSION_ID.test(id) || (sessionId && id !== sessionId)) continue;
      const state = await readState(join(root, slug, id, 'state.json'));
      if (!state || typeof state.id !== 'string' || state.id !== id) continue;
      if (typeof state.cwd !== 'string' || normalizePath(state.cwd) !== wanted) continue;
      const title = typeof state.title === 'string' ? state.title.trim() : '';
      const updatedAt = typeof state.updatedAt === 'number' ? state.updatedAt : 0;
      matches.push({ id, title, updatedAt });
    }
  }
  return matches.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function listKimiSessions(cwd: string): Promise<CodexSession[]> {
  return (await readSessions(cwd)).map(session => ({
    id: session.id, name: session.title || null, agent: 'kimi', updatedAt: new Date(session.updatedAt).toISOString(),
  }));
}

export async function findKimiSession(cwd: string, titlePrefix?: string, sessionId?: string): Promise<CodexSession | null> {
  const matches = await readSessions(cwd, sessionId);
  const session = sessionId ? matches[0] : matches.find(item => titlePrefix && item.title.startsWith(titlePrefix));
  if (!session) return null;
  return {
    id: session.id, name: session.title || null, agent: 'kimi', updatedAt: new Date(session.updatedAt).toISOString(),
  };
}

function remainingAmount(detail: any): number | undefined {
  const remaining = Number(detail?.remaining);
  const used = Number(detail?.used);
  const limit = Number(detail?.limit);
  if (Number.isFinite(remaining) && Number.isFinite(limit) && limit > 0) {
    return Math.max(0, Math.min(100, remaining / limit * 100));
  }
  if (Number.isFinite(used) && Number.isFinite(limit) && limit > 0) {
    return Math.max(0, Math.min(100, 100 - used / limit * 100));
  }
}

function remainingRatio(snapshot: any): number | undefined {
  const amount = remainingAmount(snapshot);
  if (amount !== undefined) return amount;
  const rawRatio = snapshot?.used_ratio ?? snapshot?.usedRatio;
  const ratio = Number(rawRatio);
  if (!Number.isFinite(ratio)) return undefined;
  return Math.max(0, Math.min(100, ratio <= 1 ? 100 - ratio * 100 : 100 - ratio));
}

export function parseKimiRateLimits(payload: any): CodexRateLimits {
  const fiveHourDetail = payload?.limits?.find((item: any) =>
    item?.window?.duration === 300 && item?.window?.timeUnit === 'TIME_UNIT_MINUTE')?.detail;
  const monthly = payload?.usages?.limit_month_code ?? payload?.usages?.limit_month_total;
  const fiveHour = payload?.usages?.limit_5h;
  const detailReset = Date.parse(fiveHourDetail?.resetTime);
  const shortReset = Number.isFinite(detailReset) ? detailReset : Date.parse(fiveHour?.reset_time);
  return {
    agent: 'kimi',
    fiveHour: remainingAmount(fiveHourDetail) ?? remainingRatio(fiveHour),
    monthly: remainingRatio(monthly),
    resetsAt: Number.isFinite(shortReset) ? { fiveHour: shortReset } : {},
  };
}

export async function readKimiRateLimits(): Promise<CodexRateLimits> {
  try {
    const home = process.env.KIMI_CODE_HOME || join(homedir(), '.kimi-code');
    const config = await readFile(join(home, 'config.toml'), 'utf8').catch(() => '');
    const managed = config.indexOf('[providers."managed:kimi-code"]');
    const provider = managed >= 0 ? config.slice(managed) : '';
    const key = /(?:^|\n)\s*key\s*=\s*["']oauth\/(kimi-code(?:-env-[a-f0-9]+)?)["']/.exec(provider)?.[1] ?? 'kimi-code';
    const configuredUrl = /(?:^|\n)\s*base_url\s*=\s*["']([^"']+)["']/.exec(provider)?.[1];
    const baseUrl = new URL(configuredUrl ?? 'https://api.kimi.com/coding/v1');
    if (baseUrl.protocol !== 'https:' || !['api.kimi.com', 'api.kimi.ai'].includes(baseUrl.hostname)) {
      return { agent: 'kimi' };
    }
    const credentials = JSON.parse(await readFile(join(home, 'credentials', key + '.json'), 'utf8'));
    if (typeof credentials.access_token !== 'string' || !credentials.access_token) return { agent: 'kimi' };
    if (Number.isFinite(credentials.expires_at)) {
      const expiresAt = credentials.expires_at < 1e12 ? credentials.expires_at * 1000 : credentials.expires_at;
      if (expiresAt <= Date.now() + 60000) return { agent: 'kimi' };
    }
    const response = await fetch(new URL('usages', baseUrl.href.replace(/\/?$/, '/')), {
      headers: { Authorization: `Bearer ${credentials.access_token}` },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return { agent: 'kimi' };
    return parseKimiRateLimits(await response.json());
  } catch {
    return { agent: 'kimi' };
  }
}
