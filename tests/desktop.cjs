const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } = require('node:fs');
const { delimiter, join, resolve } = require('node:path');

const mac = process.platform === 'darwin';
const projectName = mac ? "测试 project's" : 'test-project';
const shellQuote = value => "'" + value.replaceAll("'", "'\\''") + "'";

if (!process.versions.electron) {
  const scratch = resolve('dist', 'smoke');
  mkdirSync(scratch, { recursive: true });
  const profile = mkdtempSync(join(scratch, 'profile-'));
  const project = join(profile, projectName);
  mkdirSync(project);
  const codexHome = join(profile, 'codex-home');
  mkdirSync(codexHome);
  writeFileSync(join(codexHome, 'session_index.jsonl'), '');
  const kimiHome = join(profile, 'kimi-home');
  mkdirSync(kimiHome);
  writeFileSync(join(kimiHome, 'config.toml'), 'default_model = "kimi-default"\n[thinking]\neffort = "high"\n');
  if (mac) {
    symlinkSync(project, join(profile, 'project-link'));
    writeFileSync(join(project, 'codex'), '#!/bin/sh\nexec ' +
      shellQuote(process.execPath) + ' ' + shellQuote(project + '/') + '"$1" "${2-}"\n', { mode: 0o700 });
    writeFileSync(join(profile, '.zlogin'), 'export PATH=' + shellQuote(project) + ':$PATH\nexport LC_ALL=C\n');
  } else {
    copyFileSync(process.execPath, join(project, 'codex.exe'));
    writeFileSync(join(project, 'kimi.cmd'), '@echo off\r\nnode "%~dp0kimi.js" %*\r\n');
  }
  writeFileSync(join(project, mac ? 'agy' : 'agy.cmd'), mac
    ? '#!/bin/sh\nprintf "MORE-AGENT-AGY\\n"\n'
    : '@echo MORE-AGENT-AGY\r\n', { mode: 0o700 });
  const kimiScript = String.raw`
if (process.argv[2] === '--session') console.log('RESUMED-KIMI ' + process.argv[3]);
process.stdout.write('\x1b[?2004h\x1b]7501;?\x1b\\');
console.log('KIMI-STARTED');
let input = '';
let phase = 0;
process.stdin.on('data', data => {
  input += data.toString();
  if (input.includes('exit') || input.includes('\x03')) {
    process.stdout.write('\x1b]7501;state=clear\x1b\\');
    process.exit(0);
  }
  if (phase === 0 && input.includes('\x1b]7501;?')) {
    phase = 1;
    setTimeout(() => {
      process.stdout.write('\x1b]7501;state=idle:app=kimi-code\x1b\\');
      console.log('KIMI-IDLE');
    }, 600);
  } else if (phase === 1 && input.includes('\r')) {
    phase = 2;
    const typed = input.replaceAll('\x1b]7501;?\x1b\\', '');
    const prompt = typed.slice(0, typed.indexOf('\r')).trim();
    if (prompt) {
      const sessionId = 'session_kimitest' + Date.now().toString(36);
      const stateDir = require('node:path').join(process.env.KIMI_CODE_HOME, 'sessions', 'wd_fake', sessionId);
      require('node:fs').mkdirSync(stateDir, { recursive: true });
      require('node:fs').writeFileSync(require('node:path').join(stateDir, 'state.json'), JSON.stringify({
        id: sessionId, version: 2, cwd: process.cwd().replaceAll('\\', '/'), archived: false,
        title: '修复登录页样式并补充单元测试', titleKind: 'generated', lastPrompt: prompt,
        createdAt: Date.now(), updatedAt: Date.now(), isCustomTitle: false,
      }));
      const wire = require('node:path').join(stateDir, 'agents', 'main');
      require('node:fs').mkdirSync(wire, { recursive: true });
      require('node:fs').writeFileSync(require('node:path').join(wire, 'wire.jsonl'),
        JSON.stringify({ type: 'profile.bind', modelAlias: 'kimi-demo', thinkingEffort: 'low' }) + '\n');
      process.stdout.write('\x1b]0;' + '修复登录页样式并补充单元测试'.slice(0, 32) + '\x07');
      console.log('KIMI-TITLED');
    }
    setTimeout(() => process.stdout.write('\x1b]7501;state=working:app=kimi-code\x1b\\'), 100);
    setTimeout(() => {
      process.stdout.write('\x1b]7501;state=done:app=kimi-code\x1b\\');
      console.log('KIMI-DONE');
    }, 3600);
    setTimeout(() => {
      process.stdout.write('\x1b]7501;state=idle:app=kimi-code\x1b\\');
      console.log('KIMI-IDLE-AGAIN');
    }, 4100);
  } else if (phase === 2 && input.includes('\r')) {
    phase = 3;
    console.log('历史回复：K3.1 Pro thinking: low [1 task running]');
    setTimeout(() => process.stdout.write('\x1b]7501;state=working:app=kimi-code\x1b\\'), 100);
    setTimeout(() => process.stdout.write('\x1b]7501;state=done:app=kimi-code\x1b\\'), 300);
    setTimeout(() => {
      process.stdout.write('\x1b]7501;state=idle:app=kimi-code\x1b\\');
      console.log('KIMI-BACKGROUND-DONE');
    }, 500);
  } else if (phase === 3 && input.includes('\r')) {
    phase = 4;
    process.stdout.write('\x1b[999;1H\x1b[KK3.1 Pro thinking: low  [1 task running]');
  } else if (phase === 4 && input.includes('\r')) {
    phase = 5;
    process.stdout.write('\x1b[2J\x1b[H');
  }
});
process.stdin.resume();
if (process.stdin.isTTY) process.stdin.setRawMode(true);
`;
  if (mac) writeFileSync(join(project, 'kimi'), '#!/usr/bin/env node\n' + kimiScript, { mode: 0o700 });
  else writeFileSync(join(project, 'kimi.js'), kimiScript);
  writeFileSync(join(project, 'app-server'), `
    require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
      const request = JSON.parse(line);
      if (request.id === 0) console.log(JSON.stringify({ id: 0, result: {} }));
      if (request.id === 1) {
        const title = request.params.searchTerm;
        const limits = title ? [20] : [1, 1000];
        if (request.params.cwd !== __dirname || process.cwd() !== (process.platform === 'darwin' ? require('node:os').homedir() : __dirname) || !limits.includes(request.params.limit)) process.exit(1);
        require('node:assert/strict').equal(request.params.sourceKinds, undefined);
        const data = title
          ? [{ id: 'different-id', name: 'Other terminal title' },
            { id: 'current-id', name: 'Fix clipboard input' },
            { id: 'second-id', name: 'Review project layout' }]
          : process.env.MORE_TEST_STAGE === 'restore'
            ? [{ id: 'current-id', name: 'Fix clipboard input' }]
            : [{ id: 'second-id', name: 'Review project layout', source: 'vscode' },
              { id: 'current-id', name: 'Fix clipboard input' }];
        console.log(JSON.stringify({ id: 1, result: { data } }));
      }
    });
  `);
  writeFileSync(join(project, 'resume'), String.raw`
    console.log('RESUMED ' + process.argv[2]);
    setTimeout(() => process.stdout.write('\x1b[?2004h\x1b]7501;state=idle:app=codex\x07'), 1500);
    if (process.stdin.isTTY) process.stdin.setRawMode(true);
    let input = '';
    process.stdin.on('data', data => {
      input += data.toString();
      const bracket = value => '\x1b[200~' + value + '\x1b[201~';
      if (input.includes(bracket('file:///tmp/first.png') + bracket('file:///tmp/second.jpg'))) {
        console.log('TWO IMAGE PASTES');
        input = '';
      } else if (input.includes('\x16')) {
        console.log('BITMAP PASTE');
        input = '';
      } else if (input.includes(bracket('普通文本'))) {
        console.log('TEXT PASTE');
        input = '';
      }
    });
  `);
  for (const stage of ['scroll', 'create', 'restore']) {
    if (stage === 'restore') {
      const projects = JSON.parse(readFileSync(join(profile, 'projects.json'), 'utf8'));
      projects[0].lastSession = { id: 'current-id', name: 'Fix clipboard input' };
      writeFileSync(join(profile, 'projects.json'), JSON.stringify(projects, null, 2));
    }
    const result = spawnSync(require('electron'), ['--force-device-scale-factor=1', __filename, profile, stage], {
      stdio: 'inherit', windowsHide: true, timeout: 45000,
      env: { ...process.env, CODEX_HOME: codexHome, KIMI_CODE_HOME: kimiHome,
        MORE_TEST_STAGE: stage, PATH: project + delimiter + process.env.PATH, ...(mac ? { ZDOTDIR: profile } : {}) },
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
let directorySelections = 0;
dialog.showOpenDialog = async () => ({
  canceled: false,
  filePaths: [join(profile, mac && directorySelections++ > 0 ? 'project-link' : projectName)],
});
dialog.showMessageBoxSync = () => 1;
dialog.showErrorBox = (title, message) => {
  console.error(title, message);
  app.exit(1);
};
const started = [];
let finishHistory;
let failedStart;
let clipboardRequests = 0;
let kimiUsageRequests = 0;
let kimiCompleted = false;
let kimiResetAt = 0;
let codexRecovered = false;
const handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, handler) => handle(channel, (...args) => {
  if (stage === 'scroll' && channel === 'projects:list') {
    return Array.from({ length: 60 }, (_, index) => ({
      name: `Scroll project ${index + 1}`, path: join(profile, `scroll-${index}`),
    }));
  }
  if (stage === 'scroll' && channel === 'projects:history') {
    return new Promise(resolve => {
      finishHistory = () => resolve([{ id: 'scroll-history', name: 'Loaded history', agent: 'codex' }]);
    });
  }
  if (channel === 'terminal:start') {
    if (stage === 'scroll') return; // The scroll fixture uses virtual project paths.
    const launch = [args[1], args[2], args[5], args[6]];
    if (!failedStart) {
      failedStart = launch;
      throw new Error('测试启动失败');
    }
    if (!started.length) assert.deepEqual(launch, failedStart);
    started.push(args[1]);
  }
  if (stage === 'create' && channel === 'agent:available') {
    return handler(...args).filter(agent => agent !== 'copilot');
  }
  if (channel === 'agent:rate-limits' && args[1] === 'kimi') {
    kimiUsageRequests++;
    if (kimiCompleted) return { agent: 'kimi', fiveHour: Date.now() >= kimiResetAt ? 100 : 0, monthly: 35,
      resetsAt: { fiveHour: kimiResetAt } };
    return kimiUsageRequests === 2 ? { agent: 'kimi', fiveHour: 64, monthly: 37,
      resetsAt: { fiveHour: Date.UTC(2099, 0, 2, 16, 3), monthly: Date.UTC(2099, 0, 31, 16) } } : { agent: 'kimi' };
  }
  if (channel === 'agent:rate-limits' && args[1] === 'codex') {
    return codexRecovered ? { agent: 'codex', fiveHour: 81, weekly: 36,
      resetsAt: { fiveHour: Date.UTC(2099, 0, 2, 4, 5), weekly: Date.UTC(2099, 0, 7, 17, 6) } } : { agent: 'codex', fiveHour: 0, weekly: 37 };
  }
  if (mac && channel === 'terminal:clipboard-images') {
    return [
      { files: ['file:///tmp/first.png', 'file:///tmp/second.jpg'], bitmap: false },
      { files: [], bitmap: true },
      { files: [], bitmap: false },
    ][clipboardRequests++];
  }
  return handler(...args);
});

app.on('browser-window-created', (_event, window) => {
  const shellOutput = new Map();
  const send = window.webContents.send.bind(window.webContents);
  window.webContents.send = (channel, event) => {
    if (channel === 'terminal:event' && event.type === 'data') {
      shellOutput.set(event.id, (shellOutput.get(event.id) ?? '') + event.data);
    }
    send(channel, event);
  };
  window.hide();
  window.on('show', () => window.hide());
  window.webContents.setBackgroundThrottling(false);
  window.webContents.once('did-finish-load', async () => {
    const run = source => window.webContents.executeJavaScript(source);
    const click = async selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const waitFor = async condition => {
      for (let attempt = 0; attempt < 100; attempt++) {
        if (await (typeof condition === 'function' ? condition() : run(condition))) return;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      const state = await run('({ notice: document.querySelector("#notice").textContent, rows: [...document.querySelectorAll(".xterm-rows")].map(rows => rows.textContent) })');
      throw new Error(`Timed out: ${condition}. ${JSON.stringify(state)}`);
    };
    const retryFailedSession = async () => {
      await waitFor('document.querySelector(".session-start-failure [role=alert]")?.textContent.includes("测试启动失败")');
      assert.equal(await run('document.querySelector(".session-status").dataset.status'), 'error');
      assert.equal(await run('document.querySelector(".session-start-failure button").textContent'), '重试');
      await click('.session-start-failure button');
      await waitFor('!document.querySelector(".session-start-failure")');
      assert.equal(await run('document.querySelectorAll(".session-entry").length'), 1);
    };
    try {
      await waitFor('!document.querySelector("#add").disabled');
      assert.equal(await run('document.querySelector("#app-version").textContent.trim()'),
        'v' + require('../package.json').version);
      if (stage === 'scroll') {
        assert.equal(await run('document.querySelector(".empty-projects-title").textContent'), '我的项目列表');
        assert.ok(await run(`(() => {
          const list = document.querySelector('.empty-projects');
          const surface = list.closest('.surface');
          list.scrollTop = list.scrollHeight;
          return list.scrollTop > 0 &&
            list.getBoundingClientRect().bottom <= surface.getBoundingClientRect().bottom &&
            surface.scrollHeight === surface.clientHeight;
        })()`));
        await click('#split');
        assert.ok(await run(`(() => {
          const list = document.querySelector('.pane:last-child .empty-projects');
          list.scrollTop = list.scrollHeight;
          return list.scrollTop > 0 && document.documentElement.scrollHeight === innerHeight;
        })()`), 'Split panes must keep long project lists scrolling internally');
        await click('#split');
        const scrollTop = await run(`(() => {
          const tree = document.querySelector('#tree');
          tree.scrollTop = tree.scrollHeight;
          return tree.scrollTop;
        })()`);
        assert.ok(scrollTop > 0);
        await click('#tree details:last-child summary');
        await waitFor('document.querySelector("#tree details:last-child .sessions")?.textContent.includes("正在加载历史会话")');
        assert.equal(await run('document.querySelector("#tree").scrollTop'), scrollTop);
        await click('.empty-projects label:last-child');
        await waitFor('!!document.querySelector(".agent-cards button[data-agent=agy]:enabled")');
        await click('.agent-cards button[data-agent=agy]');
        const rows = '#tree details:last-child .sessions';
        assert.equal(await run(`document.querySelector('${rows}').firstElementChild.textContent`), '正在加载历史会话…');
        assert.ok(await run(`!!document.querySelector('${rows} > span + .session-entry')`));
        // Selecting the new session scrolls it into view before history finishes.
        const selectedScrollTop = await run('document.querySelector("#tree").scrollTop');
        finishHistory();
        await waitFor('document.querySelector("#tree details:last-child .resume-session")?.textContent.includes("Loaded history")');
        assert.ok(await run(`!!document.querySelector('${rows} > .session-entry:first-child + .resume-session')`));
        assert.equal(await run('document.querySelector("#tree").scrollTop'), selectedScrollTop);
        console.log('Project tree scroll position survives expansion and history loading.');
        window.close();
        return;
      }
      if (stage === 'restore') {
        assert.equal(await run('document.querySelector("details").open'), false);
        assert.equal(await run('document.querySelectorAll(".terminal-host").length'), 0);
        assert.equal(started.length, 0);
        const [project] = JSON.parse(readFileSync(join(profile, 'projects.json'), 'utf8'));
        assert.deepEqual(project.lastSession, { id: 'current-id', name: 'Fix clipboard input' });
        assert.equal(project.aliases?.['second-id'], 'Manual name');
        assert.ok(project.history.some(item => item.id === 'current-id' && item.agent === 'codex'));
        assert.ok(project.history.some(item => item.agent === 'kimi'));
        await click('summary');
        await waitFor('document.querySelectorAll(".resume-session").length === 2');
        await run(`[...document.querySelectorAll('.resume-session')].find(item => item.textContent.startsWith('Fix clipboard input')).click()`);
        await retryFailedSession();
        await waitFor('document.querySelector(".xterm-rows")?.textContent.replace(/\\s/g, " ").includes("RESUMED current-id")');
        await waitFor('document.querySelector(".session-name img[data-agent=codex]")?.naturalWidth > 0');
        assert.equal(await run('document.querySelector(".session-name").textContent'), 'Fix clipboard input');
        writeFileSync(join(profile, 'codex-home', 'session_index.jsonl'),
          JSON.stringify({ id: 'current-id', thread_name: 'Restored live title' }) + '\n' +
          JSON.stringify({ id: 'second-id', thread_name: 'Unrelated thread title' }) + '\n');
        await waitFor('document.querySelector(".session-name").textContent === "Restored live title"');
        assert.ok(await run('document.querySelector(".pane-title").textContent.endsWith("Restored live title")'));
        await new Promise(resolve => setTimeout(resolve, 1300));
        assert.equal(await run('document.querySelector(".session-name").textContent'), 'Restored live title');
        assert.equal(started.length, 1);
        await waitFor('document.querySelectorAll(".resume-session").length === 1');
        assert.equal(started.length, 1);
        const kimiHistory = project.history.find(item => item.agent === 'kimi');
        await run(`[...document.querySelectorAll('.resume-session')].find(item => item.textContent.startsWith(${JSON.stringify(kimiHistory.name)})).click()`);
        await waitFor(() => started.length === 2 && shellOutput.get(started[1])?.includes('RESUMED-KIMI ' + kimiHistory.id));
        await waitFor('document.querySelector(".session-name img[data-agent=kimi]")?.naturalWidth > 0');
        assert.ok(await run(`(() => {
          const icons = [...document.querySelectorAll('img[src*="kimi-color.svg"]')];
          return icons.length >= 3 && icons.every(img => img.naturalWidth > 0 && img.src.includes('/agent-icons/map/'));
        })()`), 'All Kimi icons must use the light SVG');
        await run(`[...document.querySelectorAll('.session-entry')].find(item => item.textContent.startsWith('Restored live title')).click()`);
        if (mac) {
          const paste = text => run(`(() => {
            const data = new DataTransfer();
            data.setData('text/plain', ${JSON.stringify(text)});
            document.querySelector('.xterm-helper-textarea').dispatchEvent(
              new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
          })()`);
          await paste('Finder fallback');
          await waitFor(() => shellOutput.get(started[0])?.includes('TWO IMAGE PASTES'));
          await paste('');
          await waitFor(() => shellOutput.get(started[0])?.includes('BITMAP PASTE'));
          await paste('普通文本');
          await waitFor(() => shellOutput.get(started[0])?.includes('TEXT PASTE'));
        }
        await click('.remove-project');
        await click('#remove-project-dialog button[value=cancel]');
        await waitFor('!document.querySelector("#remove-project-dialog").open');
        await waitFor('!!document.querySelector("details")');
        assert.equal(await run('document.querySelectorAll(".terminal-host").length'), 1);
        assert.equal(JSON.parse(readFileSync(join(profile, 'projects.json'), 'utf8')).length, 1);
        await click('.remove-project');
        await waitFor('document.querySelector("#remove-project-dialog").open');
        assert.equal(await run('document.querySelectorAll(".terminal-host").length'), 1);
        await click('#remove-project-dialog button[value=remove]');
        await waitFor('!document.querySelector("details") && !document.querySelector(".terminal-host")');
        console.log('Project restart, exact Codex session resume and project removal passed.');
        window.close();
        return;
      }
      await click('#add');
      await waitFor('document.querySelector("details")?.open && !!document.querySelector(".new-session")');
      if (mac) {
        const project = await run('window.pstation.addProject()');
        const records = JSON.parse(readFileSync(join(profile, 'projects.json'), 'utf8'));
        assert.deepEqual(records, [project]);
      }
      await waitFor('!!document.querySelector(".agent-cards button[data-agent=agy]:enabled")');
      assert.ok(await run(`!document.querySelector('.agent-cards [data-agent=gemini], [data-key="a:gemini"]')`));
      assert.ok(await run('!!document.querySelector(".agent-cards button[data-agent=claude]")'));
      await waitFor('document.querySelectorAll(".map-list img").length === 8 && document.querySelector("#map-links").width > 300');
      assert.ok(await run(`[...document.querySelectorAll('.map-list i')].every(icon =>
        getComputedStyle(icon).borderTopWidth === '2px')`), 'All map icon borders must match the quota warning width');
      assert.match(await run('getComputedStyle(document.querySelector("#map-graph")).backgroundImage'),
        /radial-gradient\(circle, rgb\(170, 178, 186\) 0%,.*rgb\(13, 21, 32\) 38%, rgb\(13, 21, 32\) 100%\)/);
      assert.ok(await run(`(() => {
        const icons = [...document.querySelectorAll('.map-list .absent img')];
        return icons.length > 0 && icons.every(img =>
          getComputedStyle(img).filter.startsWith('brightness(0)') && getComputedStyle(img).opacity === '0.42');
      })()`), 'Unavailable map icons must use the same neutral brightness');
      await waitFor('[...document.querySelectorAll(".agent-cards img")].every(img => img.complete)');
      assert.ok(await run(`(() => {
        const cards = [...document.querySelectorAll('.agent-cards img')];
        const logos = new Map([...document.querySelectorAll('.map-list img')].map(img => [img.alt, img.src]));
        return cards.length === logos.size && cards.every(img =>
          img.naturalWidth > 0 && img.src === logos.get(img.title) && getComputedStyle(img).filter === 'none');
      })()`), 'All startup cards must display the same light SVGs as the map without recoloring them');
      const hoverPoint = await run(`(() => {
        const rect = document.querySelector('[data-key="a:codex"] i').getBoundingClientRect();
        return { x: Math.floor(rect.x + rect.width / 2), y: Math.floor(rect.y + rect.height / 2) };
      })()`);
      window.webContents.sendInputEvent({ type: 'mouseMove', ...hoverPoint });
      await waitFor('getComputedStyle(document.querySelector(\'[data-key="a:codex"] i\')).filter === "brightness(1.3)"');
      assert.ok(await run(`(() => {
        const tooltip = document.querySelector('#agent-tooltip');
        return !tooltip.hidden && tooltip.textContent === 'Codex' && document.querySelector('[data-key="a:codex"]').title === '';
      })()`), 'Agent names must appear immediately without a delayed native title');
      window.webContents.sendInputEvent({ type: 'mouseMove', x: 0, y: 0 });
      await waitFor('document.querySelector("#agent-tooltip").hidden');
      assert.equal(await run('document.querySelector(".map-list span").textContent'), projectName);
      await click('#map-toggle');
      assert.equal(await run('document.querySelector("#execution-map").offsetHeight'), 32);
      await click('#map-toggle');
      assert.ok(await run('document.querySelector("#execution-map").offsetHeight >= 160'));
      assert.ok(await run(`(() => {
        const rect = selector => document.querySelector(selector).getBoundingClientRect();
        const stats = document.querySelector('#map-stats');
        const body = rect('#map-body');
        const aligned = () => {
          const graph = rect('#map-graph'), head = rect('#map-head');
          return Math.abs(head.left - graph.left) < .01 && Math.abs(head.bottom - graph.top) < .01 &&
            graph.height >= body.height - 28 && Math.abs(graph.bottom - rect('#map-grip').top) < .01;
        };
        const tiles = [...stats.children].map(tile => tile.getBoundingClientRect());
        if (!aligned() || rect('#map-stats svg').width === 0 || rect('#map-stats dd').height < 16 ||
            Math.abs(rect('#map-stats').right - rect('#map-graph').left) >= .01 ||
            tiles.length !== 5 || tiles[0].right !== tiles[2].right || tiles[0].bottom >= tiles[1].top ||
            tiles[1].right >= tiles[2].left || tiles[2].bottom >= tiles[4].top || tiles[3].right >= tiles[4].left) return false;
        // Reproduce a CSS-only update in a window opened before the dashboard existed.
        stats.remove();
        try {
          return aligned() && rect('#map-graph').width === body.width;
        } finally {
          document.querySelector('#map-body').prepend(stats);
        }
      })()`), 'Dashboard and legacy layouts must keep the full graph below its headings');
      const requestStats = () => run('[...document.querySelectorAll("#map-stats dd")].map(el => Number(el.textContent))');
      assert.deepEqual(await requestStats(), [0, 0, 0, 0, 0]);
      const hasInk = selector => `(() => {
        const canvas = document.querySelector('${selector}');
        return new Uint32Array(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.buffer).some(Boolean);
      })()`;
      const hasColor = (selector, r, g, b) => `(() => {
        const canvas = document.querySelector('${selector}');
        const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i] === ${r} && pixels[i+1] === ${g} && pixels[i+2] === ${b} && pixels[i+3] === 255) return true;
        }
        return false;
      })()`;
      await waitFor(hasInk('#map-links'));
      const unavailableCard = '.agent-cards button[data-agent=copilot]:disabled';
      assert.ok(await run(`!!document.querySelector('${unavailableCard} img')`));
      await click(unavailableCard);
      assert.equal(await run('document.querySelector(".empty-project-toast").textContent'), '');
      assert.equal(await run('document.querySelector(".empty h2").textContent'), '请选择 Agent 新建会话');
      assert.ok(await run('document.querySelector(".agent-cards button[data-agent=codex] img")'));
      const projectRow = '.empty-projects label';
      assert.deepEqual(await run(`[...document.querySelectorAll('${projectRow} span')].map(span => span.textContent)`),
        [projectName, join(profile, projectName)]);
      assert.equal(await run('!!document.querySelector(".empty-projects input:checked")'), false);
      await click('.agent-cards button[data-agent=agy]');
      assert.equal(await run('document.querySelector(".empty-project-toast").textContent'), '请先选择项目');
      assert.ok(await run('!!document.querySelector(".empty-projects.project-selection-warning")'));
      assert.equal(started.length, 0);
      await click(projectRow);
      assert.equal(await run('document.querySelector(".empty-project-toast").textContent'), '');
      await click('.agent-cards button[data-agent=agy]');
      await retryFailedSession();
      const shellReady = index => () => shellOutput.get(started[index])?.includes('\x1b]633;A\x07');
      await waitFor(shellReady(0));
      await waitFor(() => shellOutput.get(started[0])?.includes('MORE-AGENT-AGY'));
      assert.match(await run('document.querySelector(".session-name").textContent'), /^Antigravity 1$/);
      assert.equal(await run('document.querySelector(".session-status").dataset.status'), 'ready');
      await click('#split');
      assert.ok(await run(`(() => {
        const panes = [...document.querySelectorAll('.pane')];
        const terminal = panes[0].querySelector('.terminal-host');
        const drag = (source, target) => {
          const data = new DataTransfer();
          const title = panes[source].querySelector('.pane-title');
          title.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: data }));
          panes[target].dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data }));
          panes[target].dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
          title.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: data }));
        };
        if (!panes[1].querySelector('.pane-title').draggable) return false;
        drag(1, 0);
        const swapped = !!panes[0].querySelector('.empty') &&
          panes[1].querySelector('.terminal-host') === terminal && panes[0].classList.contains('active');
        drag(0, 1);
        return swapped && panes[0].querySelector('.terminal-host') === terminal &&
          !!panes[1].querySelector('.empty') && panes[1].classList.contains('active');
      })()`), 'Empty startup panes must drag in both directions without replacing the terminal');
      await click('#split');
      const write = (id, data) => run(`window.pstation.write(${JSON.stringify(id)}, ${JSON.stringify(data)})`);
      const titleCommand = (title, wait = 2) => mac
        ? String.raw`printf '\e]633;C;codex\a\e]7501;state=working:app=codex\a\e]0;%s\a' '${title} | project'; sleep ${wait}` + '\r'
        : `[Console]::Write(([char]27 + ']633;C;codex' + [char]7 + [char]27 + ']7501;state=working:app=codex' + [char]7 + [char]27 + ']0;${title} | project' + [char]7)); Start-Sleep -Seconds ${wait}\r`;
      if (mac) {
        await write(started[0], "printf 'MORE-LOCALE:%s\\n' \"$(locale charmap)\"; printf 'MORE-INPUT:%s\\n' ");
        await write(started[0], '中');
        await write(started[0], '文');
        await write(started[0], '\r');
        await waitFor(() => shellOutput.get(started[0])?.includes('MORE-LOCALE:UTF-8\r\nMORE-INPUT:中文\r\n'));
        await waitFor('document.querySelector(".xterm-rows").textContent.includes("MORE-INPUT:中文")');
      }
      await write(started[0], mac
        ? String.raw`emitStatus() { printf '\e]7501;state=%s:app=codex\e\\' "$1"; }; printf '\e]633;C;codex\a'; emitStatus working; sleep 1; printf '\e]633;A\a'; sleep 1` + '\r'
        : `$emitStatus = { param($state) [Console]::Write(([char]27) + ']7501;state=' + $state + ':app=codex' + [char]27 + '\\') }; [Console]::Write(([char]27) + ']633;C;codex' + [char]7); & $emitStatus working; Start-Sleep -Seconds 1; [Console]::Write(([char]27) + ']633;A' + [char]7); Start-Sleep -Seconds 1\r`);
      await waitFor('document.querySelector(".session-status").dataset.status === "running"');
      assert.equal(await run('getComputedStyle(document.querySelector(".session-entry"), "::after").animationName'), 'session-dashes');
      assert.equal(await run('getComputedStyle(document.querySelector(".session-entry")).borderTopColor'), 'rgba(0, 0, 0, 0)');
      await waitFor('document.querySelector(".session-status").dataset.status === "complete"');
      await waitFor('document.querySelector(".session-status").dataset.status === "ready"');
      await waitFor('document.querySelector(\'[data-key="a:codex"]\')?.dataset.quota === "fiveHour"');
      assert.equal(await run('getComputedStyle(document.querySelector(\'[data-key="a:codex"] i\')).borderTopColor'), 'rgb(239, 68, 68)');
      assert.ok(await run('parseFloat(getComputedStyle(document.querySelector(\'[data-key="a:codex"] i\')).borderTopWidth) > 1.5'));
      assert.match(await run('getComputedStyle(document.querySelector(\'[data-key="a:codex"] img\')).filter'), /saturate/);
      const beforeWait = await requestStats();
      codexRecovered = true;
      await write(started[0], mac
        ? 'emitStatus blocked; sleep 1; emitStatus idle; sleep 2\r'
        : '& $emitStatus blocked; Start-Sleep -Seconds 1; & $emitStatus idle; Start-Sleep -Seconds 2\r');
      await waitFor('document.querySelector(".session-status").dataset.status === "waiting"');
      assert.deepEqual(await requestStats(), [beforeWait[0] + 1, beforeWait[1], beforeWait[2], 1, 0]);
      assert.equal(await run('getComputedStyle(document.querySelector(".session-entry")).borderTopColor'), 'rgb(53, 224, 111)');
      await waitFor('document.querySelector(".session-status").dataset.status === "ready"');
      assert.equal(await run('getComputedStyle(document.querySelector(".session-entry"), "::after").animationName'), 'none');
      assert.equal(await run('getComputedStyle(document.querySelector(".session-entry")).borderTopColor'), 'rgb(53, 224, 111)');
      assert.deepEqual(await requestStats(), [beforeWait[0] + 1, beforeWait[1] + 1, beforeWait[2], 0, 0]);
      await waitFor('document.querySelector("[data-window=weekly] .usage-percent").textContent === "36%"');
      await waitFor('document.querySelector("[data-window=fiveHour] .usage-percent").textContent === "81%"');
      const resetTimes = () => run('[...document.querySelectorAll(".usage-reset")].map(el => el.textContent)');
      assert.deepEqual(await resetTimes(), ['12:05', '01/08 01:06']);
      const emit = mac ? 'emitStatus' : '& $emitStatus';
      await write(started[0], ['working', 'working', 'blocked', 'working', 'error', 'error', 'idle']
        .map(state => emit + ' ' + state).join('; ') + '\r');
      await waitFor(async () => (await requestStats())[2] === beforeWait[2] + 1);
      assert.deepEqual(await requestStats(), [beforeWait[0] + 2, beforeWait[1] + 1, beforeWait[2] + 1, 0, 0]);
      await click('#map-stats [data-state=error]');
      await waitFor('document.querySelectorAll("#map-menu.failure-list:popover-open button").length === 1');
      assert.ok(await run(`document.querySelector('#map-menu.failure-list button span').textContent.includes('Codex')`));
      assert.ok(await run(`document.querySelector('#map-menu.failure-list button span').textContent.includes('失败')`));
      await run(`document.querySelector('#map-menu').hidePopover()`);
      for (const agent of ['grok', 'deepseek']) {
        await write(started[0], mac ? agent + '() { sleep 2; }\r' : 'function ' + agent + ' { Start-Sleep -Seconds 2 }\r');
        await write(started[0], agent + '\r');
        const icon = 'img[data-agent=' + agent + ']';
        await waitFor('document.querySelector(".session-name ' + icon + '")?.naturalWidth > 0 && document.querySelector(".pane-title ' + icon + '")?.naturalWidth > 0');
        await waitFor('!document.querySelector(".session-name .agent-icon, .pane-title .agent-icon")');
      }
      await write(started[0], titleCommand('Unsaved prompt'));
      await waitFor('document.querySelector(".session-status").dataset.status === "running"');
      await waitFor('!document.querySelector(".session-name .agent-icon, .pane-title .agent-icon")');
      assert.match(await run('document.querySelector(".session-name").textContent'), /^Antigravity 1$/);
      await write(started[0], titleCommand('Fix clipboard input'));
      await waitFor('document.querySelector(".session-name").textContent === "Fix clipboard input"');
      assert.match(await run('document.querySelector(".pane-title").textContent'), /Fix clipboard input$/);
      await waitFor('document.querySelector(".session-name img[data-agent=codex]")?.naturalWidth > 0');
      await click('.pane.active .close');
      await waitFor('document.querySelector("#confirm").open');
      assert.equal(await run('document.querySelector("#close-session-title").textContent'), 'Fix clipboard input');
      await waitFor('document.querySelector("#close-session-title img[data-agent=codex]")?.naturalWidth > 0');
      assert.equal(await run('document.querySelector("#confirm p").textContent'), '关闭会话可能终止正在运行的任务。');
      assert.equal(await run('document.querySelector("#confirm button[value=close]").textContent'), '关闭会话');
      await click('#confirm button[value=cancel]');
      await waitFor('!document.querySelector("#confirm").open');
      assert.equal(await run('document.querySelectorAll(".terminal-host").length'), 1);
      await waitFor('!document.querySelector(".session-name .agent-icon, .pane-title .agent-icon")');
      await write(started[0], titleCommand('Review project layout'));
      await waitFor('!!document.querySelector(".session-name .agent-icon, .pane-title .agent-icon")');
      await waitFor('!document.querySelector(".session-name .agent-icon, .pane-title .agent-icon")');
      assert.equal(await run('document.querySelector(".session-name").textContent'), 'Fix clipboard input');
      await click('.new-session');
      await waitFor('!!document.querySelector("#agent-picker:popover-open button[data-agent=kimi]")');
      await click('#agent-picker button[data-agent=kimi]');
      const kimiOutput = () => shellOutput.get(started[1]) ?? '';
      await waitFor(() => kimiOutput().includes('KIMI-STARTED'));
      assert.match(await run('document.querySelector(".session-name").textContent'), /^Kimi 2$/);
      await waitFor('document.querySelector("[data-window=weekly] .usage-label").textContent === "Monthly"');
      await waitFor('document.querySelector("[data-window=fiveHour] .usage-percent").textContent === "不可用"');
      assert.deepEqual(await resetTimes(), ['', '']);
      await click('.session-entry');
      await waitFor('document.querySelector("[data-window=fiveHour] .usage-percent").textContent === "64%" && document.querySelector("[data-window=weekly] .usage-percent").textContent === "37%"');
      await click('.session-entry');
      await waitFor(() => kimiUsageRequests >= 3);
      await new Promise(resolve => setTimeout(resolve, 100));
      assert.equal(await run('document.querySelector("[data-window=fiveHour] .usage-percent").textContent'), '64%');
      assert.equal(await run('document.querySelector("[data-window=weekly] .usage-percent").textContent'), '37%');
      assert.deepEqual(await resetTimes(), ['00:03', '']);
      assert.ok(await run(`(() => {
        const values = document.querySelector('#usage-values');
        const meters = [...values.querySelectorAll('.usage-meter')];
        const fits = () => values.scrollWidth <= values.clientWidth &&
          meters.every(el => el.scrollWidth <= el.clientWidth && el.querySelector('.usage-track').offsetWidth >= 12);
        if (!fits() || meters[0].offsetTop !== meters[1].offsetTop) return false;
        document.body.style.setProperty('--sidebar-width', '175px');
        try {
          return fits() && meters[0].offsetTop < meters[1].offsetTop;
        } finally {
          document.body.style.removeProperty('--sidebar-width');
        }
      })()`), 'Reset times and bars must fit both default and narrow sidebars');
      assert.ok(await run('document.querySelector(".session-name img[data-agent=kimi]")?.naturalWidth > 0 && document.querySelector(".pane-title img[data-agent=kimi]")?.naturalWidth > 0'));
      await waitFor('document.querySelector(".session-status").dataset.status === "running"');
      await waitFor(() => kimiOutput().includes('KIMI-IDLE'));
      await waitFor('document.querySelector(".session-status").dataset.status === "ready"');
      assert.equal(await run('document.querySelectorAll(".map-list [data-state=running]").length'), 0);
      await waitFor(`document.querySelector('[data-key="m:kimi-default#high"] .model-effort')?.textContent === 'high'`);
      assert.equal(await run(`getComputedStyle(document.querySelector('[data-key="m:kimi-default#high"] .model-effort')).color`), 'rgb(255, 212, 59)');
      const beforePrompt = await requestStats();
      const kimiPrompt = '请修复登录页面的样式问题并补充对应的单元测试代码保证整体覆盖率不低于百分之八十';
      const kimiTitle = '修复登录页样式并补充单元测试';
      await write(started[1], kimiPrompt + '\r');
      await waitFor('document.querySelector(".session-status").dataset.status === "running"');
      assert.equal(await run('getComputedStyle(document.querySelector(".session-entry"), "::after").getPropertyValue("--running-border-color").trim()'), '#8ebdff');
      await waitFor(() => kimiOutput().includes('KIMI-TITLED'));
      await waitFor('document.querySelectorAll(".map-list [data-state=running]").length === 3');
      assert.deepEqual(await requestStats(), [beforePrompt[0] + 1, beforePrompt[1], beforePrompt[2], 0, 1]);
      await waitFor(hasInk('#map-flow'));
      // Drop one scheduled animation frame without changing the task or layout.
      await run(`(() => {
        const request = window.requestAnimationFrame;
        window.requestAnimationFrame = function (callback) {
          if (callback.name !== 'draw') return request.call(window, callback);
          window.requestAnimationFrame = request;
          const canvas = document.querySelector('#map-flow');
          canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
          window.mapStoppedAt = performance.now();
          return 0;
        };
      })()`);
      await waitFor('!!window.mapStoppedAt');
      await waitFor(hasInk('#map-flow'));
      assert.ok(await run('performance.now() - window.mapStoppedAt < 2600'));
      assert.deepEqual(await requestStats(), [beforePrompt[0] + 1, beforePrompt[1], beforePrompt[2], 0, 1]);
      await waitFor(`document.querySelector(".session-name").textContent === ${JSON.stringify(kimiTitle)}`);
      assert.ok(await run(`document.querySelector(".pane-title").textContent.endsWith(${JSON.stringify(kimiTitle)})`));
      await waitFor(() => {
        const history = JSON.parse(readFileSync(join(profile, 'projects.json'), 'utf8'))[0].history;
        return history?.some(item => item.agent === 'kimi' && item.name === kimiTitle) &&
          history.some(item => item.agent === 'codex' && item.id === 'current-id');
      });
      await waitFor(() => kimiOutput().includes('KIMI-DONE'));
      kimiCompleted = true;
      kimiResetAt = Date.now() + 4000;
      await waitFor('document.querySelector(".session-status").dataset.status === "complete"');
      await waitFor('document.querySelectorAll(".map-list [data-state=returning]").length === 3');
      await waitFor(() => kimiOutput().includes('KIMI-IDLE-AGAIN'));
      await waitFor('document.querySelector("[data-window=fiveHour] .usage-percent").textContent === "0%" && document.querySelector("[data-window=weekly] .usage-percent").textContent === "35%"');
      assert.equal(await run('getComputedStyle(document.querySelector("[data-window=fiveHour] .usage-percent")).color'), 'rgb(255, 59, 48)');
      assert.match((await resetTimes())[0], /^\d{2}:\d{2}$/);
      assert.equal((await resetTimes())[1], '');
      await waitFor('!document.querySelector(".map-list [data-state=returning]")');
      await waitFor('document.querySelector(".session-status").dataset.status === "ready"');
      await waitFor(`document.querySelector('[data-key="m:kimi-demo#low"] .model-effort')?.textContent === 'low'`);
      assert.equal(await run(`getComputedStyle(document.querySelector('[data-key="m:kimi-demo#low"] .model-effort')).color`), 'rgb(99, 230, 190)');
      await waitFor('!!document.querySelector(\'[data-key="m:kimi-demo#low"][data-finished]\')');
      assert.ok(await run(`(() => {
        const icons = [...document.querySelectorAll('.map-list [data-finished] i')];
        return icons.length === 3 && icons.every(icon => {
          const expected = icon.closest('button').dataset.quota ? 'rgb(239, 68, 68)' : 'rgb(57, 255, 182)';
          return getComputedStyle(icon).borderTopColor === expected;
        });
      })()`), 'Finished task circles must be green unless a quota warning takes priority');
      await waitFor(hasColor('#map-flow', 239, 68, 68));
      assert.deepEqual(await requestStats(), [beforePrompt[0] + 1, beforePrompt[1] + 1, beforePrompt[2], 0, 0]);
      await waitFor('document.querySelector("[data-window=fiveHour] .usage-percent").textContent === "100%" && document.querySelector("[data-window=weekly] .usage-percent").textContent === "35%"');
      assert.deepEqual(await resetTimes(), ['', '']);
      assert.equal(await run('document.querySelector(\'[data-key="a:kimi"]\').dataset.quota'), undefined);
      await run(`Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange'))`);
      await write(started[1], '完全在后台执行任务\r');
      await waitFor(async () => {
        const current = await requestStats();
        return current[0] === beforePrompt[0] + 2 && current[1] === beforePrompt[1] + 2;
      });
      await run(`delete document.hidden; document.dispatchEvent(new Event('visibilitychange'))`);
      await waitFor(`(() => {
        const canvas = document.querySelector('#map-flow');
        const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i] === 125 && pixels[i+1] === 135 && pixels[i+2] === 148 && pixels[i+3] === 255) return true;
        }
        return false;
      })()`);
      await waitFor('document.querySelector(".pane.active .xterm-rows").textContent.includes("历史回复：K3.1 Pro thinking: low [1 task running]")');
      await waitFor(() => kimiOutput().includes('KIMI-BACKGROUND-DONE'));
      assert.equal(await run('document.querySelectorAll(".map-list [data-state=background]").length'), 0);
      await write(started[1], '启动内部后台任务\r');
      await waitFor('document.querySelectorAll(".map-list [data-state=background]").length === 3');
      await click('#tree summary');
      await waitFor('!document.querySelector("#tree details").open');
      assert.ok(await run(`(() => {
        const tree = document.querySelector('#tree');
        const style = document.createElement('style');
        style.textContent = '#tree::before, #tree::after { content: ""; display: block; height: 100vh; }';
        document.head.append(style);
        tree.scrollTop = 0;
        const canvas = document.querySelector('#map-flow');
        const rect = canvas.getBoundingClientRect();
        const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
        const index = pixels.findIndex((v, i) => i % 4 === 0 && v === 125 &&
          pixels[i + 1] === 135 && pixels[i + 2] === 148 && pixels[i + 3] === 255) >> 2;
        canvas.dispatchEvent(new MouseEvent('click', {
          clientX: rect.left + (index % canvas.width) * rect.width / canvas.width,
          clientY: rect.top + Math.floor(index / canvas.width) * rect.height / canvas.height,
        }));
        const session = document.querySelector('.session-entry[aria-current=true] .session-name').getBoundingClientRect();
        const bounds = tree.getBoundingClientRect();
        const located = document.querySelector('#tree details').open &&
          session.top >= bounds.top && session.bottom <= bounds.bottom;
        style.remove();
        tree.scrollTop = 0;
        return located;
      })()`), 'Clicking a task line must expand and reveal the selected session name');
      await write(started[1], '清除内部后台任务\r');
      await waitFor('!document.querySelector(".map-list [data-state=background]")');
      const promptMarkers = () => (kimiOutput().match(/\x1b\]633;A\x07/g) ?? []).length;
      const prompts = promptMarkers();
      await write(started[1], 'exit\r');
      await waitFor(() => promptMarkers() > prompts);
      await waitFor('!' + hasInk('#map-flow'));
      await write(started[1], 'exit\r');
      await waitFor('document.querySelectorAll(".session-name")[0].textContent.includes("已退出")');
      await click('#split');
      await click('.new-session');
      await waitFor('!!document.querySelector("#agent-picker:popover-open button[data-agent=agy]")');
      assert.ok(await run('document.querySelector("#agent-picker button[data-agent=codex]")'));
      assert.ok(await run('!document.querySelector("#agent-picker [data-agent=gemini]")'));
      await click('#agent-picker button[data-agent=agy]');
      await waitFor(shellReady(2));
      await click('.pane.active .rename');
      await run('document.querySelector("#rename input").value = "Manual name"');
      await click('#rename button[value=save]');
      await waitFor('document.querySelector(".pane.active .pane-title").textContent.endsWith("Manual name")');
      await write(started[2], titleCommand('Review project layout'));
      await waitFor('!!document.querySelectorAll(".session-entry")[0].querySelector(".agent-icon")');
      await waitFor('!document.querySelectorAll(".session-entry")[0].querySelector(".agent-icon")');
      assert.equal(await run('document.querySelectorAll(".session-name")[0].textContent'), 'Manual name');
      await write(started[2], titleCommand('Review project layout', 12));
      await waitFor('document.querySelectorAll(".session-entry")[0].querySelector(".session-status").dataset.status === "running"');
      writeFileSync(join(profile, 'codex-home', 'session_index.jsonl'),
        JSON.stringify({ id: 'second-id', thread_name: 'Other thread title' }) + '\n');
      await new Promise(resolve => setTimeout(resolve, 1300));
      assert.equal(await run('document.querySelectorAll(".session-name")[0].textContent'), 'Manual name');
      assert.ok(await run('[...document.querySelectorAll(".pane:not([hidden]) .pane-title")].some(title => title.textContent.endsWith("Manual name"))'));
      assert.equal(await run('document.querySelectorAll(".session-name")[2].textContent'), 'Fix clipboard input');
      await write(started[2], '\x03');
      await waitFor('document.querySelectorAll(".session-entry")[0].querySelector(".session-status").dataset.status !== "running"');
      await waitFor(() => JSON.parse(readFileSync(join(profile, 'projects.json'), 'utf8'))[0].aliases?.['second-id'] === 'Manual name');
      assert.equal(await run('document.querySelectorAll(".pane:not([hidden]) .terminal-host").length'), 2);
      assert.match(await run('getComputedStyle(document.querySelector(".pane.active .pane-header")).boxShadow'), /53, 224, 111/);
      const widths = () => run('[...document.querySelectorAll(".pane")].map(pane => pane.clientWidth)');
      await run(`document.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'ArrowUp', altKey: true, ${mac ? 'metaKey' : 'ctrlKey'}: true, bubbles: true,
      }))`);
      assert.equal(await run('document.querySelector(".pane.active") === document.querySelector(".pane")'), true);
      const paneTitles = () => run('[...document.querySelectorAll(".pane")].map(pane => pane.querySelector(".pane-title").textContent)');
      const titlesBeforeSwap = await paneTitles();
      const widthsBeforeSwap = await widths();
      const targetHighlight = await run(`(() => {
        const panes = [...document.querySelectorAll('.pane')];
        window.hostsBeforeSwap = panes.map(pane => pane.querySelector('.terminal-host'));
        const data = new DataTransfer();
        const title = panes[0].querySelector('.pane-title');
        title.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: data }));
        panes[1].dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data }));
        const style = getComputedStyle(panes[1]);
        const highlighted = panes[1].classList.contains('swap-target');
        const outline = [style.outlineStyle, style.outlineWidth, style.outlineColor];
        panes[1].dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
        title.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: data }));
        return { highlighted, outline, cleared: !document.querySelector('.swap-target') };
      })()`);
      assert.deepEqual(targetHighlight, {
        highlighted: true, outline: ['solid', '1px', 'rgb(142, 189, 255)'], cleared: true,
      });
      assert.deepEqual(await paneTitles(), titlesBeforeSwap.toReversed());
      assert.deepEqual(await widths(), widthsBeforeSwap);
      assert.ok(await run(`(() => {
        const panes = [...document.querySelectorAll('.pane')];
        return panes[1].classList.contains('active') && panes.every((pane, index) =>
          pane.querySelector('.terminal-host') === window.hostsBeforeSwap[1 - index]);
      })()`), 'Dragging a title must swap the existing terminals and keep focus on the dragged session');
      await click('.pane:first-child .pane-title');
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
        await waitFor(`document.querySelectorAll(".session-name")[${started.length - index - 1}].textContent.includes("已退出")`);
      }
      console.log('Shell wait, run and completion states and split controls passed.');
      window.close();
    } catch (error) {
      console.error(error);
      window.close();
      app.exit(1);
    }
  });
});

require('../dist/main.js');
