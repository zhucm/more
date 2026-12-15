const { build } = require('esbuild');
const { copyFile, cp } = require('node:fs/promises');

async function main() {
  await Promise.all([
    build({
      entryPoints: ['src/main.ts', 'src/preload.ts', 'src/terminal.ts'],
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
    }),
  ]);
  await Promise.all([
    copyFile('src/index.html', 'dist/index.html'),
    copyFile('src/style.css', 'dist/style.css'),
    cp('src/agent-icons', 'dist/agent-icons', { recursive: true }),
    copyFile('node_modules/@xterm/xterm/css/xterm.css', 'dist/xterm.css'),
  ]);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
