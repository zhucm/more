import { open, readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { AgentModel } from './bridge';

function modelName(value: unknown) {
  return typeof value === 'string' && /^[\w./:@+-]{1,100}$/.test(value) ? value : undefined;
}

function modelEffort(value: unknown) {
  return typeof value === 'string' && /^[a-z][\w-]{0,19}$/i.test(value) ? value.toLowerCase() : undefined;
}

// Look only in the session's creation day (UUIDv7) and today's directory.
async function sessionFile(home: string, id: string, kimi: boolean) {
  const root = join(home, 'sessions');
  if (kimi) {
    for (const slug of await readdir(root)) {
      const path = join(root, slug, id, 'agents', 'main', 'wire.jsonl');
      const file = await open(path, 'r').catch(() => undefined);
      if (file) return file;
    }
  } else {
    const dates = [new Date()];
    if (/^[\da-f]{8}-[\da-f]{4}-7/i.test(id)) {
      dates.push(new Date(parseInt(id.slice(0, 13).replace('-', ''), 16)));
    }
    const days = new Set(dates.flatMap(date => [
      date.toISOString().slice(0, 10),
      new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10),
    ]));
    for (const day of days) {
      const dir = join(root, ...day.split('-'));
      const name = (await readdir(dir).catch(() => [] as string[])).find(n => n.endsWith('-' + id + '.jsonl'));
      if (name) return open(join(dir, name), 'r');
    }
  }
}

async function recentModel(home: string, id: string, kimi: boolean) {
  const file = await sessionFile(home, id, kimi);
  if (!file) return;
  try {
    const { size } = await file.stat();
    // Large tool outputs can separate model metadata from the tail by several blocks.
    const block = 128 * 1024;
    let suffix = Buffer.alloc(0);
    let fallback: { name: string; effort?: string } | undefined;
    for (let end = size; end > 0 && size - end < 8 * block; end -= block) {
      const chunk = Buffer.alloc(Math.min(end, block));
      const { bytesRead } = await file.read(chunk, 0, chunk.length, end - chunk.length);
      const data = Buffer.concat([chunk.subarray(0, bytesRead), suffix]);
      const first = end <= block ? 0 : data.indexOf(10) + 1 || data.length;
      suffix = data.subarray(0, Math.min(first, block));
      for (const line of data.toString('utf8', first).split('\n').reverse()) {
        if (!/"type"\s*:\s*"(turn_context|config\.update|profile\.bind|usage\.record)"/.test(line.slice(0, 256))) continue;
        try {
          const record = JSON.parse(line);
          const model = kimi
            ? record.type === 'usage.record' ? record.model : record.modelAlias
            : record.type === 'turn_context' ? record.payload?.model : undefined;
          const name = modelName(model);
          if (!name) continue;
          const effort = modelEffort(kimi ? record.thinkingEffort : record.payload?.effort ??
            record.payload?.collaboration_mode?.settings?.reasoning_effort);
          if (!fallback) fallback = { name, effort };
          if (effort && fallback.name === name) return { name, effort };
        } catch { /* A concurrent append may leave an incomplete record. */ }
      }
    }
    return fallback;
  } finally {
    await file.close();
  }
}

export async function readAgentModel(agent: string, id?: string): Promise<AgentModel | null> {
  if (agent !== 'codex' && agent !== 'kimi') return null;
  const kimi = agent === 'kimi';
  const home = kimi ? process.env.KIMI_CODE_HOME || join(homedir(), '.kimi-code')
    : process.env.CODEX_HOME || join(homedir(), '.codex');
  if (id && /^[\w-]+$/.test(id)) {
    const model = await recentModel(home, id, kimi).catch(() => undefined);
    if (model) return { ...model, source: '会话记录' };
  }
  const config = await readFile(join(home, 'config.toml'), 'utf8').catch(() => '');
  const root = config.split(/^\s*\[/m, 1)[0];
  const name = modelName((kimi ? /^\s*default_model\s*=\s*["']([^"']+)/m : /^\s*model\s*=\s*["']([^"']+)/m).exec(root)?.[1]);
  const scope = kimi ? config.split(/^\s*\[/m).find(section => section.startsWith('thinking]')) ?? '' : root;
  const effort = modelEffort((kimi ? /^\s*effort\s*=\s*["']([^"']+)/m : /^\s*model_reasoning_effort\s*=\s*["']([^"']+)/m).exec(scope)?.[1]);
  return name ? { name, source: '配置默认', effort } : null;
}
