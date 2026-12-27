# Paseo TUI

用键盘查看和控制 Paseo 主机上的会话。运行环境为 Node.js 22.19+（推荐 Node 24），界面为中文。默认使用 Kimi Code 的全屏 DOM 渲染器、欢迎页、聊天区、Composer 和底栏。侧栏默认隐藏，按 Ctrl+B 可在宽度达到 88 列时显示。已有用户保留保存过的设置。

## 运行

从源码首次运行时，在本目录执行以下命令。

```sh
npm ci
npm run build
npm start -- --demo
```

Windows 已构建的工作区可直接在 PowerShell 运行。

```powershell
.\paseo-tui.cmd --demo
.\paseo-tui.cmd --check
.\paseo-tui.cmd
```

默认直连 `ws://127.0.0.1:6767/ws`，需要已经启动的 Paseo daemon。用 `--url wss://host/path/ws` 或 `PASEO_URL` 指定地址。密码通过环境变量 `PASEO_PASSWORD` 传入。建议跨机器使用 wss 或 SSH 本地端口转发。当前不解析配对链接，不支持中继配对。每次启动连接一台主机。

`--demo` 使用内存会话，不连接主机。复制和截图快捷键仍会访问本机剪贴板。`--check` 仅读取首屏会话数量后退出。没有参数时打开交互界面，首次连接超时为 9 秒。

## 使用

| 操作 | 用法 |
| --- | --- |
| 设置 | F2 或 `/settings`，调整主题、工具调用密度、思考分组、选中即复制、滚轮速度和会话侧栏 |
| 主题 | `/theme` 打开选择器，或直接用 `/theme light`、`/theme dark`、`/theme auto` |
| 工具与侧栏 | Ctrl+O 展开或收起工具输出，Ctrl+B 或 `/sidebar` 切换侧栏 |
| 切换会话 | F3 或 `/resume` 打开会话选择器，Tab / Shift+Tab 快速切换，也可单击侧栏或输入 `/find 关键词` |
| 新建 | `/new provider/model [主机目录]`，省略目录沿用当前会话。提供方和模型须已在主机上配置 |
| 发送 | Enter，运行期间默认排队。用 `/steer 内容` 追加。Shift+Enter 换行需要终端能区分组合键 |
| 审批 | Ctrl+P 跳至待审批会话，Ctrl+N 浏览通知，Ctrl+G 查看请求，用方向键和 Enter 选择，也可按 Y 允许一次，N 拒绝，Esc 返回。问答和带自定义操作的请求请在 Paseo 或 Native 处理 |
| 复制 | Ctrl+C 复制选区，无选区时退出。Alt+C 或 `/copy` 复制最近一轮可见回复，Alt+B 或 `/code` 复制最后一个三反引号代码块 |
| 截图 | Ctrl+V 或 `/image` 添加剪贴板图片，`/clear-images` 移除本会话全部待发图片 |
| 阅读 | PgUp / PgDn、鼠标滚轮，`/refresh` 重新获取最近的时间线 |
| 帮助与退出 | F1 或 `/help`，Esc 返回，Ctrl+Q 或 `/quit` 退出 |

文本粘贴使用终端自身的粘贴操作，如 Ctrl+Shift+V。若终端拦截 Ctrl+V，可用 `/image`，Windows 还可用 Alt+V。图片随消息发送至当前主机。SSH 远端进程不能直接读取本机截图，请在本机运行 TUI 并指定主机地址。OSC 52 复制依赖终端和 tmux 设置。要发送与内置命令同名的原文，可以在开头再加一个斜杠。

输入 `/` 会显示本地命令菜单，Tab 补全，Esc 关闭。以 `!` 开头的消息按原文发送。界面不会执行本地 shell 命令，也不会补全本地文件路径。

切换会话时保留光标位置、输入历史、粘贴内容和图片。可在输入框内删除图片标记以取消附加。发送出错时恢复草稿。草稿只保留到进程退出。编辑器沿用 Kimi 的换行归一化、Tab 展开和提交前首尾空白清理。

底栏从 Paseo 读取模型和上下文用量，主机未提供用量时显示横线。排队面板只读，显示当前会话主机队列。

当前只显示主机投影的最近 60 条时间线记录。工具卡片的内容取决于提供方返回的参数和结果。实时事件会合并触发对当前窗口的重读，重连后也会重新同步。尚未实现更早历史翻页、独立停止任务和 Git 审阅。

## 个性化

设置自动保存到 `~/.paseo-tui/settings.json`。用 `PASEO_TUI_HOME` 可更改这个目录。默认跟随终端的背景变化，无法识别时使用深色。切换主题会改变文字和组件配色，终端底色由终端自身控制。

自定义主题采用 Kimi 的 JSON 格式。例如将以下内容保存为 `~/.paseo-tui/themes/lake.json`，然后输入 `/theme lake`。程序不读取或改写 Kimi 的个人配置。

```json
{"name":"lake","base":"dark","colors":{"primary":"#70bfff","roleUser":"#7bd6cb"}}
```

## 开发和验证

- `npm run dev -- --demo` 从 TypeScript 源码运行。
- `npm run check` 进行类型检查，`npm test` 验证交互、草稿、原文复制和时间线订阅。
- `npm run test:vendor` 运行上游编辑器、输入、Markdown、CJK、主题及剪贴板相关测试。Windows 上部分平台专用用例由上游跳过。
- `node --import tsx scripts/smoke.ts` 连接真实主机，使用虚拟终端渲染已有会话，不发送消息。需要至少一个会话。

## Kimi 源码

固定使用 [MoonshotAI/kimi-code 的 b506685](https://github.com/MoonshotAI/kimi-code/tree/b506685ad271c87f06a9d42edb4d901675ee0e8b)。`vendor/kimi` 保留 pi-tui、原生辅助模块、剪贴板、TUI 组件、主题和相关测试的锁定版本。应用从这些源码直接导入组件，保持上游文件原样。Kimi 的账号、模型、执行器、遥测和会话管理入口均未接入。

- `src/shell.ts` 调用上游 `createTUIState`，由 `TuiRendererSession` 和 `TuiLayoutShell` 挂载全屏主界面。`src/app.ts` 连接活动、通知、队列、会话选择和审批。
- `src/kimi.ts` 导出聊天组件和选择器。`src/transcript.ts` 将 Paseo 的消息、思考和工具详情接入 TranscriptContainer 与 TranscriptView。
- `src/editor.ts` 通过 Composer 的 `handOver` 和 `takeOver` 切换草稿，限制本地命令补全范围。`src/approval.ts` 负责审批详情，`src/preferences.ts` 负责可用的界面设置。会话侧栏和快捷键由 Paseo TUI 管理。
- `src/adapters` 提供路径、原生模块和不启用的 Kimi 功能所需的最小接口。`types` 中的声明只参与类型检查。品牌和按键提示由 `locale.ts` 和 `tips.ts` 适配。主机连接、会话和队列订阅、发送和审批均由 `src/paseo.ts` 通过 Paseo SDK 处理。

直接运行 `npm run sync:kimi` 核对本地文件与锁定清单。升级时在 `scripts/sync-kimi.mjs` 更新提交和对应 GitHub 源码归档的 SHA-256，重新执行同步，检查差异并运行完整测试。脚本遇到本地修改会停止。适配逻辑放在 vendor 之外。重新构建会将原生辅助文件和许可证复制到 dist。

## 许可证

Paseo TUI 采用 [GNU 通用公共许可证第 3 版](LICENSE)，仅限第 3 版（`GPL-3.0-only`）。

第三方代码保留各自的许可证和版权声明。Kimi Code 与 pi-tui 分别保留 [Moonshot AI 的 MIT 许可证](vendor/kimi/LICENSE) 和 [Mario Zechner 的 MIT 许可证](vendor/kimi/packages/pi-tui/LICENSE)。Paseo 客户端 SDK 采用 [Apache 2.0 许可证](https://github.com/getpaseo/paseo/blob/main/LICENSE)。
