const { spawnSync } = require('node:child_process');
const { mkdir, readFile, readdir, stat, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { version } = require('../package.json');

const root = path.resolve(__dirname, '..');
const release = path.join(root, 'release');
const appDirectory = path.join(release, 'win-unpacked');
const cache = path.join(process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE, 'AppData', 'Local'),
  'electron-builder', 'Cache');

async function findFile(directory, name) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const candidate = path.join(directory, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === name.toLowerCase()) return candidate;
    if (entry.isDirectory()) {
      const found = await findFile(candidate, name);
      if (found) return found;
    }
  }
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, windowsHide: true, stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${path.basename(command)} exited with ${result.status}`);
}

async function main() {
  await stat(path.join(appDirectory, 'more.exe'));
  await mkdir(release, { recursive: true });
  const zipTool = await findFile(cache, '7za.exe');
  const compilerCandidates = [
    path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  if (!zipTool) throw new Error('electron-builder 7-Zip was not found in the local cache');
  let csc;
  for (const candidate of compilerCandidates) {
    try { await stat(candidate); csc = candidate; break; } catch { }
  }
  if (!csc) throw new Error('The .NET Framework C# compiler is required to build the Windows launcher');

  const archive = path.join(release, `core-${version}.zip`);
  const launcher = path.join(release, `more-${version}.exe`);
  const generatedSource = path.join(root, 'dist', 'launcher.generated.cs');
  const launcherSource = (await readFile(path.join(__dirname, 'launcher.cs'), 'utf8'))
    .replace('__VERSION__', version);
  await writeFile(generatedSource, launcherSource, 'utf8');
  run(zipTool, ['a', '-tzip', '-mx=5', archive, '.'], { cwd: appDirectory });
  const framework = path.dirname(csc);
  run(csc, [
    '/nologo', '/target:winexe', '/platform:anycpu', '/optimize+',
    `/win32icon:${path.join(root, 'src', 'O.ico')}`,
    ...['M.png', 'O.png', 'R.png', 'E.png'].map(image =>
      `/resource:${path.join(root, 'src', image)},${image}`),
    `/reference:${path.join(framework, 'System.Windows.Forms.dll')}`,
    `/reference:${path.join(framework, 'System.Drawing.dll')}`,
    `/reference:${path.join(framework, 'System.IO.Compression.dll')}`,
    `/reference:${path.join(framework, 'System.IO.Compression.FileSystem.dll')}`,
    `/out:${launcher}`,
    generatedSource,
  ]);
  console.log(`Created ${path.relative(root, launcher)} and ${path.relative(root, archive)}`);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
