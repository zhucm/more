import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { clipboard } from 'electron';

const readMacFiles = `
ObjC.import('AppKit');
const pasteboard = $.NSPasteboard.generalPasteboard;
const items = pasteboard.pasteboardItems;
const paths = [];
for (let index = 0; index < items.count; index++) {
  const value = items.objectAtIndex(index).stringForType('public.file-url');
  if (!value.isNil()) {
    const url = $.NSURL.URLWithString(value);
    if (url.isFileURL) paths.push(ObjC.unwrap(url.path));
  }
}
const legacy = pasteboard.propertyListForType('NSFilenamesPboardType');
JSON.stringify(paths.length || legacy.isNil() ? paths : ObjC.deepUnwrap(legacy));
`;

export async function clipboardImages(droppedPaths: string[]) {
  let paths = droppedPaths;
  if (process.platform === 'darwin') {
    try {
      const { stdout } = await promisify(execFile)('/usr/bin/osascript', ['-l', 'JavaScript', '-e', readMacFiles], {
        timeout: 2000, maxBuffer: 256 * 1024,
      });
      const macPaths: unknown = JSON.parse(stdout);
      if (Array.isArray(macPaths) && macPaths.length) paths = macPaths;
    } catch {
      // Chromium may already have provided file paths for this paste event.
    }
  }
  const files = await Promise.all([...new Set(paths)].map(async path => {
    if (typeof path !== 'string' || !isAbsolute(path) || /[\x00-\x1f\x7f]/.test(path) ||
        !/\.(png|jpe?g|gif|webp|bmp|tiff?)$/i.test(path)) return null;
    if (!(await stat(path).catch(() => null))?.isFile()) return null;
    return process.platform === 'darwin' ? pathToFileURL(path).href : path;
  }));
  const images = files.filter((file): file is string => file !== null);
  return { files: images, bitmap: !images.length && !clipboard.readImage().isEmpty() };
}
