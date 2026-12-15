const assert = require('node:assert/strict');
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

test('three PowerShell sessions keep independent directories and state', { timeout: 25000 }, async t => {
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
});
