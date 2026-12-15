const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');

if (!process.versions.electron) {
  const scratch = resolve('dist', 'smoke');
  mkdirSync(scratch, { recursive: true });
  const profile = mkdtempSync(join(scratch, 'profile-'));
  const project = join(profile, 'test-project');
  mkdirSync(project);
  copyFileSync(process.execPath, join(project, 'codex.exe'));
  writeFileSync(join(project, 'app-server'), `
    require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
      const request = JSON.parse(line);
      if (request.id === 0) console.log(JSON.stringify({ id: 0, result: {} }));
      if (request.id === 1) {
        if (request.params.cwd !== process.cwd() || request.params.limit !== 1) process.exit(1);
        require('node:assert/strict').equal(request.params.sourceKinds, undefined);
        console.log(JSON.stringify({ id: 1, result: { data: [{ id: 'test-session-id', name: 'Saved Codex thread', source: 'vscode' }] } }));
      }
    });
  `);
  writeFileSync(join(project, 'resume'), "console.log('RESUMED ' + process.argv[2]); setTimeout(() => { process.stdout.write(String.fromCharCode(27) + ']7501;state=idle:app=codex' + String.fromCharCode(7)); }, 1500); setTimeout(() => {}, 20000);");
  for (const stage of ['create', 'restore']) {
    const result = spawnSync(require('electron'), [__filename, profile, stage], {
      stdio: 'inherit', windowsHide: true, timeout: 45000,
      env: { ...process.env, PATH: project + ';' + process.env.PATH },
    });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status ?? 1);
  }
  assert.deepEqual(JSON.parse(readFileSync(join(profile, 'projects.json'), 'utf8')), []);
  assert.ok(existsSync(project));
  process.exit(0);
}

const { app, dialog, ipcMain } = require('electron');
const [profile, stage] = process.argv.slice(-2);
app.setPath('userData', profile);
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [join(profile, 'test-project')] });
  dialog.showMessageBoxSync = () => 1;
dialog.showErrorBox = (title, message) => {
  console.error(title, message);
  app.exit(1);
};
const started = [];
const handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, handler) => handle(channel, (...args) => {
  if (channel === 'terminal:start') started.push(args[1]);
  return handler(...args);
});

app.on('browser-window-created', (_event, window) => {
  window.hide();
  window.on('show', () => window.hide());
  window.webContents.setBackgroundThrottling(false);
  window.webContents.once('did-finish-load', async () => {
    const run = source => window.webContents.executeJavaScript(source);
    const click = async selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const waitFor = async condition => {
      for (let attempt = 0; attempt < 100; attempt++) {
        if (await run(condition)) return;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      const state = await run('({ notice: document.querySelector("#notice").textContent, rows: [...document.querySelectorAll(".xterm-rows")].map(rows => rows.textContent) })');
      throw new Error(`Timed out: ${condition}. ${JSON.stringify(state)}`);
    };
    try {
      await waitFor('!document.querySelector("#add").disabled');
      if (stage === 'restore') {
        assert.equal(await run('document.querySelector("details").open'), false);
        assert.equal(await run('document.querySelectorAll(".terminal-host").length'), 0);
        assert.equal(started.length, 0);
        const [project] = JSON.parse(readFileSync(join(profile, 'projects.json'), 'utf8'));
        assert.deepEqual(project.lastSession, { id: 'test-session-id', name: 'Saved Codex thread' });
        await click('summary');
        assert.equal(await run('document.querySelectorAll(".resume-session").length'), 1);
        assert.equal(await run('document.querySelector(".resume-session").textContent'), '上次会话');
        await click('.resume-session');
        await waitFor('document.querySelector(".xterm-rows")?.textContent.replace(/\\s/g, " ").includes("RESUMED test-session-id")');
        await waitFor('document.querySelector(".session-name img[data-agent=codex]")?.naturalWidth > 0');
        assert.equal(started.length, 1);
        await waitFor('!document.querySelector(".resume-session")');
        assert.equal(started.length, 1);
        await click('.remove-project');
        await click('#remove-project-dialog button[value=cancel]');
        await waitFor('!!document.querySelector("details")');
        assert.equal(await run('document.querySelectorAll(".terminal-host").length'), 1);
        assert.equal(JSON.parse(readFileSync(join(profile, 'projects.json'), 'utf8')).length, 1);
        await click('.remove-project');
        assert.equal(await run('document.querySelectorAll(".terminal-host").length'), 1);
        await click('#remove-project-dialog button[value=remove]');
        await waitFor('!document.querySelector("details") && !document.querySelector(".terminal-host")');
        console.log('Project restart, exact Codex session resume and project removal passed.');
        window.close();
        return;
      }
      await click('#add');
      await waitFor('!!document.querySelector(".resume-session")');
      await click('.new-terminal');
      await waitFor('/PS\\s/.test(document.querySelector(".xterm-rows")?.textContent)');
      assert.equal(await run('document.querySelector(".session-status").dataset.status'), 'ready');
      const write = (id, data) => run(`window.pstation.write(${JSON.stringify(id)}, ${JSON.stringify(data)})`);
      await write(started[0], `$emitStatus = { param($state) [Console]::Write(([char]27) + ']7501;state=' + $state + ':app=codex' + [char]27 + '\\') }; [Console]::Write(([char]27) + ']633;C;codex' + [char]7); & $emitStatus working; Start-Sleep -Seconds 1; [Console]::Write(([char]27) + ']633;A' + [char]7); Start-Sleep -Seconds 1\r`);
      await waitFor('document.querySelector(".session-status").dataset.status === "running"');
      assert.equal(await run('getComputedStyle(document.querySelector(".session-entry"), "::after").animationName'), 'session-dashes');
      assert.equal(await run('getComputedStyle(document.querySelector(".session-entry")).borderTopColor'), 'rgba(0, 0, 0, 0)');
      await waitFor('document.querySelector(".session-status").dataset.status === "complete"');
      await waitFor('document.querySelector(".session-status").dataset.status === "ready"');
      await write(started[0], '& $emitStatus blocked; Start-Sleep -Seconds 1; & $emitStatus idle; Start-Sleep -Seconds 2\r');
      await waitFor('document.querySelector(".session-status").dataset.status === "waiting"');
      assert.equal(await run('getComputedStyle(document.querySelector(".session-entry")).borderTopColor'), 'rgb(242, 198, 109)');
      await waitFor('document.querySelector(".session-status").dataset.status === "ready"');
      assert.equal(await run('getComputedStyle(document.querySelector(".session-entry"), "::after").animationName'), 'none');
      assert.equal(await run('getComputedStyle(document.querySelector(".session-entry")).borderTopColor'), 'rgb(136, 214, 163)');
      for (const agent of ['grok', 'deepseek']) {
        await write(started[0], 'function ' + agent + ' { Start-Sleep -Seconds 2 }\r');
        await write(started[0], agent + '\r');
        const icon = 'img[data-agent=' + agent + ']';
        await waitFor('document.querySelector(".session-name ' + icon + '")?.naturalWidth > 0 && document.querySelector(".pane-title ' + icon + '")?.naturalWidth > 0');
        await waitFor('!document.querySelector(".agent-icon")');
      }
      await click('#split');
      await click('.new-terminal');
      await waitFor('[...document.querySelectorAll(".xterm-rows")].filter(rows => /PS\\s/.test(rows.textContent)).length === 2');
      assert.equal(await run('document.querySelectorAll(".pane:not([hidden]) .terminal-host").length'), 2);
      assert.match(await run('getComputedStyle(document.querySelector(".pane.active .pane-header")).boxShadow'), /53, 224, 111/);
      const widths = () => run('[...document.querySelectorAll(".pane")].map(pane => pane.clientWidth)');
      const [leftBefore, rightBefore] = await widths();
      await run(`(() => {
        const divider = document.querySelector('#split-divider');
        const x = divider.getBoundingClientRect().left + divider.offsetWidth / 2;
        let capturedPointer;
        // Synthetic input in the hidden test window has no browser-managed pointer capture.
        divider.setPointerCapture = pointerId => { capturedPointer = pointerId; };
        divider.hasPointerCapture = pointerId => capturedPointer === pointerId;
        divider.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, isPrimary: true, button: 0, clientX: x }));
        divider.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, isPrimary: true, clientX: x + 120 }));
        delete divider.setPointerCapture;
        delete divider.hasPointerCapture;
      })()`);
      const [leftAfter, rightAfter] = await widths();
      assert.ok(leftAfter > leftBefore && rightAfter < rightBefore);
      await click('#split');
      assert.equal(await run('document.querySelectorAll(".pane:not([hidden]) .terminal-host").length'), 1);
      assert.equal(await run('document.querySelector("#split-divider").hidden'), true);
      await click('#split');
      assert.equal(await run('document.querySelectorAll(".pane:not([hidden]) .terminal-host").length'), 2);
      assert.deepEqual(await widths(), [leftAfter, rightAfter]);
      for (const [index, id] of started.entries()) {
        await write(id, 'exit\r');
        await waitFor(`document.querySelectorAll(".session-name")[${index}].textContent.includes("已退出")`);
      }
      console.log('PowerShell wait, run and completion states and split controls passed.');
      window.close();
    } catch (error) {
      console.error(error);
      window.close();
      app.exit(1);
    }
  });
});

require('../dist/main.js');
