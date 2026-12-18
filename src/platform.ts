import { powerShell } from './shells/powershell';
import { zsh } from './shells/zsh';

export function shellAdapter(platform: NodeJS.Platform, arch: string) {
  if (platform === 'win32') return powerShell;
  if (platform === 'darwin' && arch === 'x64') return zsh;
  throw new Error('当前平台不受支持。more 支持 Windows 和 macOS Intel。');
}
