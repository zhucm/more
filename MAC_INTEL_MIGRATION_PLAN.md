# more macOS Intel 移植方案

> [!IMPORTANT]
> ## 给 Mac 端 Codex 的首要指令
>
> 先完整阅读项目根目录的 `AGENTS.md`、`README.md`、本文件，以及 `src/`、`tests/`、`scripts/` 中的全部源码和测试，再开始任何修改。
>
> 这是在现有 Windows 应用上增加 macOS Intel 支持，不是重写一个 Mac 专版。必须先梳理并记录当前 Windows 版的项目树、双分栏、终端生命周期、OSC 633/7501 状态、Codex 最近会话查询与恢复、快捷键和打包逻辑；随后先更新 `AGENTS.md`，再按本文阶段 A、B、C 顺序实施。
>
> 保留 Windows PowerShell、ConPTY、Windows 快捷键、Windows 打包入口及现有功能，通过平台适配器新增 zsh、Unix PTY、Mac 快捷键和 macOS x64 打包。不得用 Mac 实现直接覆盖 Windows 实现，不得把 iTerm2 作为运行依赖或尝试嵌入 iTerm2。
>
> 每个阶段先完成对应自动测试和真实 Intel Mac 验收，再进入下一阶段。失败时修复根因，不通过注释测试、跳过验证或增加绕过标记推进。不要复制或复用压缩包外的 Windows `node_modules/`、`dist/`、`release/`；在 Mac 上从源码执行干净的 `npm ci`。
>
> 不要安装全局依赖、修改系统配置、修改 `.env`/密钥/token/CI 配置、删除文件、执行 git 回滚、配置签名凭据、公证或公开发布。遇到缺少 Xcode Command Line Tools、Node.js、Codex CLI、签名证书或需要上述红线操作时，停止并向 Master 报告。阶段 C 完成后停止，提交测试结果、人工验收结果、未通过项和变更文件清单，不执行阶段 D。

## 1. 结论与目标

采用最高可行性路线：保留 Electron、xterm.js、node-pty 和现有项目树/双分栏架构，在 macOS Intel 上将 Windows PowerShell/ConPTY 适配层替换为 zsh/Unix PTY。

iTerm2 只作为用户日常使用的系统终端和环境行为参考，不作为 more 的运行依赖，也不尝试把 iTerm2 窗口嵌入 Electron。more 继续自行渲染内嵌终端，这样才能保留当前的分栏、会话切换、未读状态和终端生命周期管理。

### 成功标准

- 同一套源码可在 Windows x64 和 macOS Intel x64 上构建。
- Windows 行为保持不变。
- macOS 默认启动 `/bin/zsh -l`，终端初始目录为项目目录。
- macOS 能运行 Intel 版 Codex CLI、读取最近会话并执行 `codex resume <id>`。
- 项目树中的「就绪、执行中、等待、完成、失败」状态可正常更新。
- 双分栏、后台任务、中文输入、复制粘贴、`Control+C` 和窗口缩放正常。
- 能在 Intel Mac 本机生成可运行的 `.app`；后续经单独授权后再处理签名、公证和公开分发。

## 2. 范围与非目标

### 本次移植范围

- macOS Intel（`darwin/x64`）。
- macOS 12 或更高版本。
- 默认 Shell 为 zsh。
- 保留 PowerShell 7 作为后续可选 Shell，不作为首轮验收条件。
- Intel 版 Codex CLI。
- 本机开发版和未公开分发的测试包。

### 非目标

- 不嵌入或修改 iTerm2。
- 不接管外部 iTerm2 已运行的会话。
- 不迁移正在运行的 Windows 终端进程。
- 不在首轮同时制作 Apple Silicon 或 Universal 包。
- 不在未获得 Master 明确确认时执行签名、公证、上传或公开发布。

## 3. 执行前检查

在 Intel Mac 的项目根目录执行只读检查：

```bash
uname -s
uname -m
sw_vers
node --version
npm --version
xcode-select -p
command -v zsh
command -v codex
codex --version
```

预期结果：

- `uname -s` 为 `Darwin`。
- `uname -m` 为 `x86_64`。
- macOS 版本不低于 12。
- `zsh` 和 `codex` 可执行。
- Xcode Command Line Tools 已存在，以便编译 `node-pty`。

如果缺少 Xcode Command Line Tools、Node.js 或 Codex CLI，停止并向 Master 报告；安装全局依赖或修改系统配置属于红线，不自行安装。

## 4. 先更新项目规则

编码前先修改 `AGENTS.md`，将项目目标从「Windows PowerShell 工作台」调整为「Windows 与 macOS Intel 的本地终端工作台」，并补充：

- Windows 使用 PowerShell + ConPTY。
- macOS Intel 使用 zsh + Unix PTY。
- Windows 与 macOS 平台测试必须分别运行。
- macOS 构建、签名和公证约定。
- iTerm2 不属于运行依赖。
- macOS 文档、界面和错误信息仍使用中文，技术名称保留英文。

规则修改完成后再改源码。

## 5. 架构调整

### 5.1 新增平台与 Shell 适配层

建议新增：

```text
src/platform.ts
src/shells/types.ts
src/shells/powershell.ts
src/shells/zsh.ts
```

定义最小接口，不创建过度抽象：

```ts
export interface ShellLaunch {
  executable: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  ptyOptions?: { useConptyDll?: boolean };
}

export interface ShellAdapter {
  displayName: string;
  createLaunch(cwd: string, resume?: { executable: string; id: string }): ShellLaunch;
}
```

`src/terminal.ts` 只负责：

- 根据 `process.platform` 选择适配器；
- 调用 `node-pty.spawn`；
- 传入统一的 `cwd`、`cols`、`rows`、`TERM` 和 `COLORTERM`。

不得在 `terminal.ts` 中继续堆叠平台条件和大段 Shell 脚本。

### 5.2 Windows 适配器

将当前 PowerShell 查找、UTF-16LE `EncodedCommand`、OSC 633 注入和 `useConptyDll: true` 原样迁入 `src/shells/powershell.ts`。

目标是纯移动后行为不变，不顺便重构 PowerShell 逻辑。

### 5.3 macOS zsh 适配器

默认启动：

```text
/bin/zsh -l
```

通过临时 `ZDOTDIR` 注入 more 专用初始化脚本，避免直接编辑用户的 `~/.zshrc`。临时目录应位于 Electron `userData` 或系统临时目录，并在应用正常退出时清理；清理行为必须仅针对本应用创建的明确路径。

注入逻辑要求：

- 保留并加载用户原有 `~/.zshenv`、`~/.zprofile`、`~/.zshrc` 和 `~/.zlogin` 中适用的配置。
- 使用 `preexec` 在命令执行前发送 OSC 633。
- 使用 `precmd` 在提示符显示前发送 OSC 633。
- 命令首词为已知 Agent 时发送 `C;<agent>`，否则发送 `C`。
- 恢复会话时在初始化后执行 `codex resume <id>`。
- Shell 参数必须以安全数组传递；所有路径和会话 ID 必须校验或正确引用，不能拼接未转义命令。
- 不使用 iTerm2 私有 OSC 作为核心状态协议。

建议的 zsh Hook 结构：

```zsh
autoload -Uz add-zsh-hook

_more_preexec() {
  local command="$1"
  local first="${${(z)command}[1]:t}"
  case "$first" in
    codex|claude|gemini) printf '\e]633;C;%s\a' "$first" ;;
    *) printf '\e]633;C\a' ;;
  esac
}

_more_precmd() {
  printf '\e]633;A\a'
}

add-zsh-hook preexec _more_preexec
add-zsh-hook precmd _more_precmd
```

实际实现要验证 zsh 参数展开在空命令、别名、绝对路径和带引号命令下的行为，不能直接假设示例覆盖全部场景。

### 5.4 环境变量与 PATH

Electron 从 Finder 启动时的 `PATH` 可能不同于 iTerm2 登录 Shell。macOS 初始化时应通过登录 zsh 读取用户环境，然后供 PTY 与 Codex 查找复用。

建议新增：

```text
src/environment.ts
```

实现要求：

1. 在 macOS 上执行 `/bin/zsh -ilc 'env -0'`。
2. 解析 NUL 分隔的环境变量。
3. 设置合理超时并限制输出大小。
4. 读取失败时回退到 `process.env`，同时保留可诊断错误。
5. 不输出环境变量全文，避免泄漏密钥和 token。
6. Windows 继续使用当前 `process.env`。

不要依赖用户必须从 iTerm2 启动 more。

## 6. Codex CLI 适配

重写 `src/codex.ts` 的可执行文件发现逻辑。

### Windows

保留当前：

- `codex.exe`
- `codex-win32-x64`
- `x86_64-pc-windows-msvc`

### macOS Intel

按以下顺序查找：

1. 登录 zsh 环境中的 `PATH`。
2. `/usr/local/bin/codex`。
3. `$HOME/.local/bin/codex`。
4. npm 全局目录中的 `@openai/codex`。
5. `@openai/codex-darwin-x64` 或 `x86_64-apple-darwin` vendor 二进制。

不要把 Apple Silicon 的 `/opt/homebrew/bin` 当成 Intel Mac 的默认路径，但允许它通过实际 `PATH` 被发现。

可执行文件必须满足：

- 是普通文件；
- macOS 上具有执行权限；
- 平台和架构与 `darwin/x64` 匹配。

以下逻辑原则上保持不变，但必须在 Mac 上实测：

- `codex app-server`
- `thread/list`
- `codex resume <id>`
- OSC 7501 状态解析

不要修改 Codex 用户配置、认证信息或会话数据库。

## 7. 主进程与路径行为

修改 `src/main.ts`：

### 路径去重

不要在所有平台统一使用 `toLowerCase()` 比较路径。

- Windows：保持大小写不敏感。
- macOS：先用 `realpath` 规范化路径，再比较规范化结果。
- 允许区分大小写的 APFS 卷存在两个仅大小写不同的目录。

### 应用菜单

macOS 需要提供最小原生应用菜单，至少保证：

- `Command+Q` 退出；
- `Command+C`、`Command+V`、`Command+A` 可用；
- 标准 Edit 菜单与中文输入法兼容；
- 退出时仍执行当前的终端关闭确认。

### 窗口行为

- 不隐藏 macOS 原生红黄绿窗口按钮。
- 检查标题栏内容不会与窗口按钮重叠。
- 单实例锁和 `userData/projects.json` 可继续使用 Electron API。

## 8. 渲染层与键盘适配

修改 `src/renderer.ts`：

### 复制粘贴与中断

- macOS：选中内容后 `Command+C` 复制。
- macOS：`Command+V` 粘贴。
- `Control+C` 无论是否有选区都继续发送给 PTY，作为 SIGINT。
- Windows 保持当前 `Ctrl+C` 选区复制行为。
- 不拦截输入法组合事件。

### 会话切换

- Windows 保留 `Ctrl+Alt+↑/↓`。
- macOS 使用 `Command+Option+↑/↓`。
- 快捷键文字如出现在界面中，应根据平台显示。

### 终端字体

macOS 建议：

```text
Menlo, Monaco, monospace
```

Windows 保持当前字体序列。不要把 SF Mono 随应用打包。

### 会话默认名称

- Windows：`PowerShell 1`。
- macOS：`zsh 1`。

界面中所有写死的“PowerShell”说明都应改为平台相关文本或中性的“终端”。

## 9. 构建与打包

### package.json 脚本

保留 Windows 脚本，并新增：

```json
{
  "package:win": "npm run build && electron-builder --win portable --x64",
  "package:mac:x64": "npm run build && electron-builder --mac dir dmg --x64"
}
```

原有 `package` 可暂时指向当前平台，或保留为 Windows 兼容别名；不要无说明改变现有 Windows 自动化入口。

### electron-builder 配置

- Windows artifact 保持 `more-${version}.exe`。
- macOS artifact 使用 `more-${version}-mac-x64.${ext}`。
- 添加 `mac.target` 的 `dir` 与 `dmg`。
- 设置 `mac.minimumSystemVersion` 为 `12.0`。
- `node-pty` 保持 `asarUnpack`。
- 移除全局 `npmRebuild: false`，或按平台配置，确保 Mac 上重建 `node-pty`。
- 首轮不新增签名证书、token、`.env` 或 CI secrets。

### 原生模块

必须在 Intel Mac 上执行干净安装：

```bash
npm ci
npm run build
npm test
npm run test:desktop
npm run package:mac:x64
```

不得把 Windows `node_modules` 复制到 Mac 后直接使用。`node-pty` 必须针对当前 Electron ABI 和 x64 架构重建。

## 10. 测试改造

将测试分为共享行为和平台行为。可以保留现有文件结构，但不能在共享测试中继续写死 `codex.exe`、PowerShell 提示符和 `Start-Sleep`。

### 单元/集成测试

至少覆盖：

1. Windows 选择 PowerShell 适配器。
2. macOS 选择 zsh 适配器。
3. macOS 不传 `useConptyDll`。
4. zsh Hook 能发送 OSC 633 `C` 与 `A`。
5. `codex` 命令能识别 Agent 名称。
6. macOS Codex 路径能发现 `x86_64-apple-darwin`。
7. 路径去重遵循平台语义。
8. 环境解析不把环境内容写入日志。

### 桌面测试

macOS 测试 fixture 使用无 `.exe` 后缀的假 Codex 可执行文件，并赋予执行权限。

替换 Windows 专用测试命令：

```text
Start-Sleep -Seconds 1
```

为：

```text
sleep 1
```

不要用固定的 `PS` 提示符判断 Shell 已就绪；应依赖 OSC 信号或测试专用稳定标记。

## 11. Intel Mac 人工验收矩阵

自动测试通过后，在真实 Intel Mac 上逐项验收：

| 场景 | 通过标准 |
|---|---|
| 添加项目 | 能选择包含空格、中文和单引号的目录 |
| 新建终端 | 从项目目录启动 zsh，用户常用命令可用 |
| Codex | `codex` 登录与 TUI 正常显示 |
| 恢复会话 | 「上次会话」恢复正确 ID |
| 状态 | 就绪、执行中、等待、完成、失败可区分 |
| 分屏 | 两个终端可同时操作，切换不终止后台任务 |
| 复制 | `Command+C` 复制选区 |
| 粘贴 | `Command+V` 正常粘贴中英文 |
| 中断 | `Control+C` 能中止前台命令 |
| 输入法 | 中文输入不丢字、不重复提交 |
| 缩放 | 窗口和分栏调整后 PTY 行列同步 |
| 退出 | 有运行任务时提示，取消后任务保留 |
| 睡眠唤醒 | 唤醒后已有终端仍可输入和刷新 |
| 打包应用 | `.app` 直接运行，DMG 安装后能启动 |

同时在 iTerm2 中运行相同的 `zsh -l` 和 `codex`，对比 PATH、提示符和主要命令行为；只把差异作为环境诊断依据，不把 iTerm2 私有功能列为 more 必须复刻的能力。

## 12. 分阶段执行与验证门槛

### 阶段 A：平台内核

修改：

- `AGENTS.md`
- `src/terminal.ts`
- `src/platform.ts`
- `src/environment.ts`
- `src/shells/*`
- `src/codex.ts`

验证：

- TypeScript 构建通过。
- 新增平台单元测试通过。
- Windows 原有测试仍通过后才进入下一阶段。

### 阶段 B：Mac 交互

修改：

- `src/main.ts`
- `src/renderer.ts`
- 必要的界面文字和样式

验证：

- Mac 桌面测试通过。
- 中文输入、Command/Control 键位人工验收通过。

### 阶段 C：Mac Intel 打包

修改：

- `package.json`
- `package-lock.json`（仅由正常依赖安装/重建产生）
- macOS 图标或构建资源（确有需要时）
- `README.md`

验证：

- `.app` 运行成功。
- `.dmg` 安装成功。
- `file` 或 `lipo -info` 显示主程序及原生模块为 x86_64。
- 未签名构建的限制被如实记录。

### 阶段 D：签名与公证

此阶段不自动执行。先向 Master 确认，再配置 Developer ID、Hardened Runtime、公证凭据和发布流程。

## 13. Mac Codex 执行指令

将项目复制到 Intel Mac 后，可直接向 Codex 提交以下指令：

> 阅读项目根目录 `AGENTS.md`、`README.md` 和 `MAC_INTEL_MIGRATION_PLAN.md`。严格按迁移方案分阶段实施 more 的 macOS Intel 支持。先更新 `AGENTS.md`，再开始编码。采用 Electron + xterm.js + node-pty 内嵌终端方案，macOS 默认使用 zsh，不依赖或嵌入 iTerm2。每个阶段先完成对应自动验证，再进入下一阶段；发现失败要修复根因。保持 Windows 行为和测试不回归。不要安装全局依赖、修改系统配置、配置签名密钥、创建 CI secrets、删除文件、执行 git 回滚或公开发布；命中这些操作时先停止并请求确认。阶段 C 完成后停止，汇报自动测试、Intel Mac 人工验收结果、未通过项和变更文件清单，不执行阶段 D。

## 14. 主要风险与处理

| 风险 | 级别 | 处理方式 |
|---|---:|---|
| Electron GUI 的 PATH 与 iTerm2 不一致 | 高 | 使用登录 zsh 读取环境，不要求从 iTerm2 启动 |
| node-pty 原生模块 ABI/架构错误 | 高 | Intel Mac 干净 `npm ci`，按 Electron ABI 重建 |
| zsh Hook 破坏用户配置 | 高 | 临时 `ZDOTDIR` 注入，不改用户文件 |
| Command/Control 语义混淆 | 中 | 平台键位分支与人工验收 |
| APFS 大小写差异 | 中 | `realpath` 后按平台语义比较 |
| Codex 安装位置不固定 | 中 | 登录 Shell PATH + 常见路径 + vendor 路径 |
| 未签名应用被 Gatekeeper 阻止 | 中 | 开发期如实记录；正式分发前签名与公证 |
| Windows 回归 | 高 | 每阶段都保留 Windows 自动测试门槛 |

## 15. 参考资料

- Electron 支持 macOS `x64`：<https://www.electronjs.org/docs/latest/tutorial/installation>
- node-pty 支持 macOS：<https://github.com/microsoft/node-pty/>
- Codex 提供 `x86_64-apple-darwin`：<https://github.com/openai/codex>
- iTerm2 文档：<https://iterm2.com/documentation.html>
- iTerm2 tmux 集成：<https://iterm2.com/documentation-tmux-integration.html>
- electron-builder macOS：<https://www.electron.build/v26/docs/mac/>
- macOS 签名与公证：<https://www.electron.build/docs/notarization/>
