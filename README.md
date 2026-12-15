# more

more 是 Windows 上的 PowerShell 工作台。左侧按项目组织会话，右侧可同时显示两个终端。

## 使用

1. 双击 `release/more-<version>.exe`，选择「＋ 项目」添加本地目录。
2. 展开项目并选择「＋ 新建终端」。终端从该项目目录启动，可以运行本机已安装的 `codex`。
3. 点击「左右分屏」，再从左侧选择或新建第二个会话。点选要操作的分栏后，可从项目树更换该栏的会话。
4. 收起分屏时会保留当前选中的视图，其他会话继续运行。关闭终端或退出应用时会提示运行中的任务可能终止。

应用保存项目目录。启动时只加载并折叠项目树。展开项目后，如果该目录有可恢复的 Codex CLI 对话，选择「上次会话」可按会话 ID 恢复最近一次对话。「新建终端」启动独立的 PowerShell。

终端节点显示「就绪」「执行中」「等待」「完成」或「失败」。支持 OSC 7501 的 Codex CLI 会直接把 TUI 状态发送给终端工作台。较旧的 CLI 版本仍使用 PowerShell 命令状态回退。点击项目名称右侧的 × 并确认移除，可清除工作台记录并关闭该项目的终端。项目目录和 Codex 对话历史会保留。选择取消后项目和终端都会保留。

可以在分栏标题处重命名当前会话，用 `Ctrl+Alt+↑` 或 `Ctrl+Alt+↓` 切换会话。树上的圆点表示未显示的会话有新输出。

## 开发

在 Windows x64 上运行 `npm ci` 安装项目依赖。默认优先使用 PowerShell 7，其次使用 Windows PowerShell。

- `npm run dev` 启动本地桌面应用。
- `npm test` 构建并验证多个 PowerShell 进程。
- `npm run test:desktop` 验证桌面端的创建、分屏、收起与关闭流程。
- `npm run package` 生成 Windows x64 免安装版 `release/more-<version>.exe`，文件名中的版本号取自 `package.json`。
