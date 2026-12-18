const { execFileSync } = require('node:child_process');
const { copyFileSync, mkdirSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const { version } = require('../package.json');

const root = path.resolve(__dirname, '..');
const release = path.join(root, 'release');
const app = path.join(release, 'mac', 'more.app');
const archive = path.join(release, `core-${version}-mac-x64.zip`);
const launcher = path.join(release, `more-${version}-mac-x64.app`);
const macOS = path.join(launcher, 'Contents', 'MacOS');
const resources = path.join(launcher, 'Contents', 'Resources');
const work = path.join(root, 'dist', 'macos-launcher');
const source = path.join(__dirname, 'launcher-macos.swift');
const squareIcon = path.join(work, 'square.png');
const icon = path.join(work, 'icon.png');
const launcherIcon = path.join(resources, 'More.icns');

function run(command, args) {
  execFileSync(command, args, { stdio: 'inherit' });
}

for (const directory of [macOS, resources, work]) mkdirSync(directory, { recursive: true });
run('/usr/bin/xcrun', [
  'swiftc', '-target', 'x86_64-apple-macos12.0', '-module-cache-path', path.join(work, 'module-cache'),
  '-O', source, '-o', path.join(macOS, 'more-launcher'),
]);
run('/usr/bin/sips', ['-p', '282', '282', path.join(root, 'src', 'O.png'), '--out', squareIcon]);
run('/usr/bin/sips', ['-z', '256', '256', squareIcon, '--out', icon]);
run('/usr/bin/sips', ['-s', 'format', 'icns', icon, '--out', launcherIcon]);
const appIconName = execFileSync('/usr/libexec/PlistBuddy', [
  '-c', 'Print :CFBundleIconFile', path.join(app, 'Contents', 'Info.plist'),
], { encoding: 'utf8' }).trim();
const appIconFile = appIconName.endsWith('.icns') ? appIconName : `${appIconName}.icns`;
copyFileSync(launcherIcon, path.join(app, 'Contents', 'Resources', appIconFile));
for (const image of ['M.png', 'O.png', 'R.png', 'E.png']) {
  copyFileSync(path.join(root, 'src', image), path.join(resources, image));
}
writeFileSync(path.join(launcher, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>local.pstation.launcher</string>
  <key>CFBundleName</key><string>MORE</string>
  <key>CFBundleExecutable</key><string>more-launcher</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleIconFile</key><string>More.icns</string>
  <key>CFBundleShortVersionString</key><string>${version}</string>
  <key>CFBundleVersion</key><string>${version}</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>NSHighResolutionCapable</key><true/>
</dict></plist>
`);
run('/usr/bin/codesign', ['--force', '--sign', '-', launcher]);
run('/usr/bin/ditto', ['-c', '-k', '--norsrc', '--keepParent', app, archive]);
console.log(`Created ${path.basename(launcher)} and ${path.basename(archive)}`);
