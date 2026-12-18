import { existsSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { agents } from '../agents';

import type { AgentLaunch, ShellAdapter } from './types';

const shellIntegration = String.raw`
$global:PStationOriginalPrompt = (Get-Command prompt).ScriptBlock
function global:prompt {
  & $global:PStationOriginalPrompt
  [Console]::Write(([char]27 + ']633;A' + [char]7))
}
$global:PStationOriginalReadLine = (Get-Command PSConsoleHostReadLine -ErrorAction SilentlyContinue).ScriptBlock
if ($global:PStationOriginalReadLine) {
  function global:PSConsoleHostReadLine {
    $command = & $global:PStationOriginalReadLine
    if ($command -and $command.Trim()) {
      $marker = if ($command.TrimStart() -match '^(${Object.keys(agents).join('|')})(?:\.(?:exe|cmd|bat|ps1))?(?:\s|$)') {
        'C;' + $Matches[1].ToLowerInvariant()
      } else { 'C' }
      [Console]::Write(([char]27 + ']633;' + $marker + [char]7))
    }
    $command
  }
}
`;

function quotePowerShell(value: string) {
  return "'" + value.replace(/'/g, "''") + "'";
}

export const powerShell: ShellAdapter = { displayName: 'PowerShell', createLaunch };

function createLaunch(cwd: string, agentLaunch?: AgentLaunch) {
  const candidates = (process.env.PATH ?? '').split(delimiter).filter(Boolean);
  if (process.env.ProgramFiles) candidates.push(join(process.env.ProgramFiles, 'PowerShell', '7'));
  const pwsh = candidates.map(directory => join(directory.replace(/^"|"$/g, ''), 'pwsh.exe')).find(existsSync);
  const shell = pwsh ?? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const command = agentLaunch ? `
Set-Location -LiteralPath ${quotePowerShell(cwd)} -ErrorAction Stop
[Console]::Write(([char]27 + ']633;C;${agentLaunch.agent ?? 'codex'}' + [char]7))
& ${quotePowerShell(agentLaunch.executable)}${agentLaunch.id ? (agentLaunch.agent === 'kimi' ? ' --session ' : ' resume ') + quotePowerShell(agentLaunch.id) : ''}
` : '';
  const encoded = Buffer.from(shellIntegration + command, 'utf16le').toString('base64');
  return {
    executable: shell,
    args: ['-NoLogo', '-NoExit', '-EncodedCommand', encoded],
    env: process.env,
    ptyOptions: { useConptyDll: true },
  };
}
