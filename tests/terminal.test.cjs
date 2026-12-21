const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { createTerminal } = require('../dist/terminal.js');

function waitForOutput(terminal, expected) {
  return new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => {
      listener.dispose();
      reject(new Error(`Expected terminal output: ${expected}`));
    }, 15000);
    const listener = terminal.onData(data => {
      output += data;
      if (!output.includes(expected)) return;
      clearTimeout(timer);
      listener.dispose();
      resolve(output);
    });
  });
}

async function verifyPowerShellSessions(t) {
  const folders = [process.cwd(), join(process.cwd(), 'src'), join(process.cwd(), 'tests')];
  const terminals = await Promise.all(folders.map(async (folder, index) => {
    const terminal = createTerminal(folder, 110, 24);
    let running = true;
    terminal.onExit(() => { running = false; });
    t.after(() => { if (running) terminal.kill(); });
    const ready = waitForOutput(terminal, folder);
    await ready;
    const token = `PSTATION-${index}-READY`;
    const output = waitForOutput(terminal, token);
    terminal.write(`if ($env:TERM -eq 'xterm-256color') { [Console]::WriteLine(('PSTATION-' + ${index} + '-READY')) }\r`);
    await output;
    terminal.resize(90, 20);
    terminal.write('Start-Sleep -Seconds 60\r');
    await new Promise(resolve => setTimeout(resolve, 300));
    const prompt = waitForOutput(terminal, `PS ${folder}>`);
    terminal.write('\x03');
    await prompt;
    const interrupted = waitForOutput(terminal, `PSTATION-${index}-INTERRUPTED`);
    terminal.write(`[Console]::WriteLine(('PSTATION-' + ${index} + '-INTERRUPTED'))\r`);
    assert.match(await interrupted, /INTERRUPTED/);
    return terminal;
  }));
  for (const terminal of terminals) {
    const exited = new Promise(resolve => terminal.onExit(resolve));
    terminal.write('exit\r');
    assert.equal((await exited).exitCode, 0);
  }
}

const { shellAdapter } = require('../dist/platform.js');
const { parseLoginEnvironment } = require('../dist/environment.js');
const { findMacCodex, parseCodexRateLimits } = require('../dist/codex.js');
const { parseKimiRateLimits } = require('../dist/kimi.js');

test('Kimi usage prefers the detailed five-hour window and converts monthly used ratio to remaining', () => {
  assert.deepEqual(parseKimiRateLimits({
    limits: [{ window: { duration: 300, timeUnit: 'TIME_UNIT_MINUTE' }, detail: { limit: '100', used: '88', remaining: '12' } }],
    usages: {
      limit_5h: { used_ratio: 0, reset_time: '2026-12-21T16:05:00Z' },
      limit_month_code: { used_ratio: 0.25, reset_time: '2027-01-01T00:00:00+08:00' },
      limit_month_total: { used_ratio: 0.5 },
    },
  }), { agent: 'kimi', fiveHour: 12, monthly: 75, resetsAt: {
    fiveHour: Date.UTC(2026, 11, 21, 16, 5),
  } });
  assert.deepEqual(parseKimiRateLimits({ usages: { limit_5h: { used_ratio: 0.4 }, limit_month_total: { usedRatio: 30, reset_time: '2027-01-01T00:00:00Z' } } }),
    { agent: 'kimi', fiveHour: 60, monthly: 70, resetsAt: {} });
});

test('Kimi uses the 300-minute reset only, falling back to the 5h summary', () => {
  const detail = { resetTime: '2026-12-21T16:05:00.123456Z' };
  const payload = {
    limits: [{ window: { duration: 300, timeUnit: 'TIME_UNIT_MINUTE' }, detail }],
    usages: { limit_5h: { reset_time: '2026-12-21T16:05:00Z' }, limit_month_code: { reset_time: '2027-01-01T00:00:00Z' } },
  };
  assert.deepEqual(parseKimiRateLimits(payload).resetsAt, { fiveHour: Date.UTC(2026, 11, 21, 16, 5, 0, 123) });
  detail.resetTime = 'invalid';
  assert.deepEqual(parseKimiRateLimits(payload).resetsAt, { fiveHour: Date.UTC(2026, 11, 21, 16, 5) });
});

test('Codex quota uses account windows regardless of their order or terminal settings', () => {
  const codex = {
    primary: { usedPercent: 63, windowDurationMins: 10080, resetsAt: 1800000000 },
    secondary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 1799990000 },
  };
  const resetsAt = { fiveHour: 1799990000000, weekly: 1800000000000 };
  assert.deepEqual(parseCodexRateLimits({ rateLimitsByLimitId: { codex }, rateLimits: { limitId: 'other' } }),
    { agent: 'codex', fiveHour: 0, weekly: 37, resetsAt });
  codex.secondary.usedPercent = 0;
  assert.deepEqual(parseCodexRateLimits({ rateLimits: codex }), { agent: 'codex', fiveHour: 100, weekly: 37, resetsAt });
  assert.deepEqual(parseCodexRateLimits({ rateLimits: { limitId: 'other' } }), { agent: 'codex' });
});

test('native shell selection preserves Windows ConPTY and uses Unix PTY on macOS', () => {
  const windows = shellAdapter('win32', 'x64');
  assert.equal(windows.displayName, 'PowerShell');
  assert.deepEqual(windows.createLaunch(process.cwd()).ptyOptions, { useConptyDll: true });
  const kimi = windows.createLaunch(process.cwd(), { agent: 'kimi', executable: 'C:\\tools\\kimi.cmd', id: 'session_1' });
  const command = Buffer.from(kimi.args.at(-1), 'base64').toString('utf16le');
  assert.ok(command.includes("'C:\\tools\\kimi.cmd' --session 'session_1'"));
  const mac = shellAdapter('darwin', 'x64');
  assert.equal(mac.displayName, 'zsh');
  const launch = mac.createLaunch(process.cwd());
  assert.equal(launch.executable, '/bin/zsh');
  assert.deepEqual(launch.args, ['-l']);
  assert.equal(launch.ptyOptions, undefined);
});

test('login environment parser handles startup noise, newlines and equals signs', t => {
  const log = t.mock.method(console, 'warn', () => {});
  const env = parseLoginEnvironment('startup\n\0MORE_LOGIN_ENV\0PATH=/usr/local/bin\0DEMO=value=1\nline\0\0MORE_LOGIN_END\0logout');
  assert.deepEqual(env, { PATH: '/usr/local/bin', DEMO: 'value=1\nline' });
  assert.throws(() => parseLoginEnvironment('unexpected output'), /输出格式无效/);
  assert.equal(log.mock.callCount(), 0);
});

if (process.platform === 'win32') {
  test('three PowerShell sessions keep independent directories and state', { timeout: 25000 }, verifyPowerShellSessions);
} else if (process.platform === 'darwin') {
  test('zsh hooks recognize empty, ordinary, aliased and quoted commands', () => {
    const launch = shellAdapter('darwin', 'x64').createLaunch(process.cwd());
    const result = spawnSync(launch.executable, ['-ilc', [
      "_more_preexec '' '' ''",
      "_more_preexec 'sleep 1' 'sleep 1' 'sleep 1'",
      "_more_preexec 'cx --version' 'codex --version' 'codex --version'",
      "_more_preexec quoted ' --version' '\"/some dir/codex\" --version'",
      '_more_precmd',
    ].join('; ')], { env: { ...launch.env, HOME: '/private/tmp', MORE_USER_ZDOTDIR: '/private/tmp' }, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.stdout.match(/\x1b\]633;[^\x07]*\x07/g), [
      '\x1b]633;C\x07', '\x1b]633;C\x07', '\x1b]633;C;codex\x07',
      '\x1b]633;C;codex\x07', '\x1b]633;A\x07',
    ]);
  });

  test('zsh PTY launches the installed Intel Codex CLI and identifies its absolute path', async t => {
    const executable = findMacCodex(process.env);
    const terminal = createTerminal(process.cwd(), 110, 24);
    let running = true;
    terminal.onExit(() => { running = false; });
    t.after(() => { if (running) terminal.kill(); });
    await waitForOutput(terminal, '\x1b]633;A\x07');
    const version = waitForOutput(terminal, 'codex-cli ');
    terminal.write("'" + executable.replaceAll("'", "'\\''") + "' --version\r");
    assert.ok((await version).includes('\x1b]633;C;codex\x07'));
    const exited = new Promise(resolve => terminal.onExit(resolve));
    terminal.write('exit 0\r');
    assert.equal((await exited).exitCode, 0);
  });

  test('zsh resume preserves the project directory, executable path and session ID', async t => {
    const folder = mkdtempSync(join(tmpdir(), "more 项目's "));
    const executable = join(folder, "fake CLI's codex");
    writeFileSync(executable, '#!/bin/sh\nprintf "RESUME:%s:%s:%s\\n" "$PWD" "$1" "$2"\n', { mode: 0o700 });
    const terminal = createTerminal(folder, 110, 24, { executable, id: 'test-session_1' });
    let running = true;
    terminal.onExit(() => { running = false; });
    t.after(() => { if (running) terminal.kill(); });
    const output = await waitForOutput(terminal, '\x1b]633;A\x07');
    assert.ok(output.includes('\x1b]633;C;codex\x07'));
    assert.ok(output.includes('RESUME:' + folder + ':resume:test-session_1'));
    const exited = new Promise(resolve => terminal.onExit(resolve));
    terminal.write('exit 0\r');
    assert.equal((await exited).exitCode, 0);
  });

  test('three zsh PTYs keep independent directories and handle Ctrl+C', { timeout: 25000 }, async t => {
    const folders = [process.cwd(), join(process.cwd(), 'src'), join(process.cwd(), 'tests')];
    await Promise.all(folders.map(async (folder, index) => {
      const terminal = createTerminal(folder, 110, 24);
      let running = true;
      terminal.onExit(() => { running = false; });
      t.after(() => { if (running) terminal.kill(); });
      await waitForOutput(terminal, '\x1b]633;A\x07');
      const cwd = waitForOutput(terminal, 'PTY-CWD:' + folder);
      terminal.write("printf 'PTY-CWD:%s\\n' \"$PWD\"\r");
      await cwd;
      terminal.resize(90, 20);
      const sleeping = waitForOutput(terminal, 'PTY-SLEEPING\r\n');
      const node = "'" + process.execPath.replaceAll("'", "'\\''") + "'";
      terminal.write(node + " -e 'process.on(\"SIGINT\", () => process.exit(130)); console.log(\"PTY-\" + \"SLEEPING\"); setInterval(() => {}, 60000)'\r");
      await sleeping;
      const nextPrompt = waitForOutput(terminal, '\x1b]633;A\x07');
      terminal.write('\x03');
      await nextPrompt;
      const token = waitForOutput(terminal, 'PTY-INTERRUPTED-' + index);
      terminal.write("printf 'PTY-INTERRUPTED-%s\\n' " + index + '\r');
      await token;
      const exited = new Promise(resolve => terminal.onExit(resolve));
      terminal.write('exit 0\r');
      assert.equal((await exited).exitCode, 0);
    }));
  });
}
