# MORE

MORE 是 Windows 和 macOS Intel 上的 Agent 本地终端工作台。Windows 使用 PowerShell，macOS Intel 使用登录 zsh。左侧按项目组织会话，右侧可同时显示两个终端。
<img width="1200" height="728" alt="image" src="https://github.com/user-attachments/assets/b102e183-f7f2-42f2-9cd9-656dc10f6039" />



## 使用

1. 双击 `release/more-<version>.exe`，选择「＋ 项目」添加本地目录。
2. 展开项目并点击「＋ 新建会话」，从下拉菜单选择本机可用的 Agent CLI。所选 CLI 从该项目目录启动。
3. 点击「左右分屏」，再从左侧选择或新建第二个会话。点选要操作的分栏后，可从项目树更换该栏的会话。
4. 收起分屏时会保留当前选中的视图，其他会话继续运行。关闭终端或退出应用时会提示运行中的任务可能终止。

macOS Intel 版将 `more-<version>-mac-x64.app` 和 `core-<version>-mac-x64.zip` 放在同一目录，双击启动器。首次启动时窗口显示解压进度，完成后自动打开工作台。工作台保存在 `~/Library/Application Support/MORE/<version>/`，后续启动复用缓存，并在同一窗口快速显示启动进度。

应用保存项目目录及 Codex、Kimi 的统一历史会话列表。启动时从同一配置加载并折叠项目树；展开项目会刷新该目录的历史记录，选择会话后按对应 Agent 的会话 ID 恢复。每个新会话使用独立的 PowerShell 或 zsh 进程。

终端节点显示「就绪」「执行中」「等待」「完成」或「失败」。支持 OSC 7501 的 Codex、Kimi CLI 会直接把 TUI 状态发送给终端工作台；Kimi CLI 需要终端先应答其能力查询。较旧的 CLI 版本仍使用 shell 命令状态回退。Codex 和 Kimi 会话会按对话内容自动命名，也可在分栏标题处手动重命名。左侧底部状态栏显示当前 Agent 的余量：Codex 为 5 小时和每周，Kimi 为 5 小时和每月。点击项目名称右侧的 × 并确认移除，可清除工作台记录并关闭该项目的终端。项目目录和 Agent 对话历史会保留。选择取消后项目和终端都会保留。

可以在分栏标题处重命名当前会话，用 `Ctrl+Alt+↑` 或 `Ctrl+Alt+↓` 切换会话。树上的圆点表示未显示的会话有新输出。

## 开发

在 Windows 或 macOS Intel 上运行 `npm ci` 安装项目依赖。Windows 默认优先使用 PowerShell 7，其次使用 Windows PowerShell；macOS Intel 使用系统登录 zsh。

- `npm run dev` 启动本地桌面应用。
- `npm test` 构建并验证本机 shell 终端行为。
- `npm run test:desktop` 验证本机桌面端的创建、分屏、收起与关闭流程。
- `npm run package` 生成 Windows x64 免安装版 `release/more-<version>.exe`，文件名中的版本号取自 `package.json`。
- `npm run package:mac` 在 Intel Mac 上生成可配套使用的启动器和核心 ZIP，输出到 `release/`。
