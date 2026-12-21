const { build } = require('esbuild');
const { chmod, copyFile, cp, mkdir, readdir, readFile, stat, writeFile } = require('node:fs/promises');
const { version } = require('../package.json');

async function buildAgentIcons() {
  const source = 'src/agent-icons';
  const output = 'dist/agent-icons';
  await cp(source, output, { recursive: true });
  await mkdir(`${output}/map`, { recursive: true });
  for (const name of await readdir(source)) {
    if (!name.endsWith('.svg')) continue;
    const svg = await readFile(`${source}/${name}`, 'utf8');
    await writeFile(`${output}/map/${name}`, svg.replaceAll('fill="currentColor"', 'fill="#edf5ff"'));
  }
}

async function main() {
  if (process.platform === 'darwin' && process.arch === 'x64') {
    // The npm tarball ships node-pty's Intel helper without execute permission.
    const helper = 'node_modules/node-pty/prebuilds/darwin-x64/spawn-helper';
    try {
      const { mode } = await stat(helper);
      if (!(mode & 0o100)) await chmod(helper, mode | 0o111);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  await Promise.all([
    build({
      entryPoints: ['src/main.ts', 'src/preload.ts', 'src/terminal.ts', 'src/platform.ts', 'src/codex.ts', 'src/kimi.ts', 'src/environment.ts'],
      outdir: 'dist',
      bundle: true,
      platform: 'node',
      external: ['electron', 'node-pty'],
    }),
    build({
      entryPoints: ['src/renderer.ts'],
      outdir: 'dist',
      bundle: true,
      platform: 'browser',
      define: { MORE_VERSION: JSON.stringify(version) },
    }),
  ]);
  await Promise.all([
    copyFile('src/index.html', 'dist/index.html'),
    copyFile('src/style.css', 'dist/style.css'),
    cp('src/shells/zsh-init', 'dist/zsh-init', { recursive: true }),
    buildAgentIcons(),
    ...['M.png', 'O.png', 'R.png', 'E.png', 'logo.png'].map(name => copyFile(`src/${name}`, `dist/${name}`)),
    copyFile('node_modules/@xterm/xterm/css/xterm.css', 'dist/xterm.css'),
  ]);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
