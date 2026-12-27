# Paseo TUI

用键盘查看和控制 Paseo 主机上的会话。运行环境为 Node.js 22.19+（推荐 Node 24），界面为中文。终端宽度达到 88 列时显示按目录分组的侧栏。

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
| 切换会话 | Tab / Shift+Tab，也可单击侧栏或输入 `/find 关键词` |
| 新建 | `/new provider/model [主机目录]`，省略目录沿用当前会话。提供方和模型须已在主机上配置 |
| 发送 | Enter，运行期间默认排队。用 `/steer 内容` 追加。Shift+Enter 换行需要终端能区分组合键 |
| 审批 | Ctrl+P 跳至待审批会话，Ctrl+G 查看请求，Y 允许一次，N 拒绝，Esc 返回。问答和带自定义操作的请求请在 Paseo 或 Native 处理 |
| 复制 | Ctrl+C 复制选区，无选区时退出。Alt+C 或 `/copy` 复制最近一轮可见回复，Alt+B 或 `/code` 复制最后一个三反引号代码块 |
| 截图 | Ctrl+V 或 `/image` 添加剪贴板图片，`/clear-images` 移除本会话全部待发图片 |
| 阅读 | PgUp / PgDn、鼠标滚轮，`/refresh` 重新获取最近的时间线 |
| 帮助与退出 | F1 或 `/help`，Esc 返回，Ctrl+Q 或 `/quit` 退出 |

文本粘贴使用终端自身的粘贴操作，如 Ctrl+Shift+V。若终端拦截 Ctrl+V，可用 `/image`。图片随消息发送至当前主机。SSH 远端进程不能直接读取本机截图，请在本机运行 TUI 并指定主机地址。OSC 52 复制依赖终端和 tmux 设置。要发送与内置命令同名的原文，可以在开头再加一个斜杠。

每个会话独立持有编辑器、粘贴内容和图片，发送出错时恢复草稿。草稿只保留到进程退出。编辑器沿用 Kimi 的换行归一化、Tab 展开和提交前首尾空白清理。

当前只显示主机投影的最近 60 条时间线记录，工具调用以摘要显示。实时事件会合并触发对当前窗口的重读，重连后也会重新同步。尚未实现更早历史翻页、独立停止任务和 Git 审阅。

## 开发和验证

- `npm run dev -- --demo` 从 TypeScript 源码运行。
- `npm run check` 进行类型检查，`npm test` 验证交互、草稿、原文复制和时间线订阅。
- `npm run test:vendor` 运行上游编辑器、输入、Markdown、CJK 及剪贴板相关测试。Windows 上部分平台专用用例由上游跳过。
- `node --import tsx scripts/smoke.ts` 连接真实主机，使用虚拟终端渲染已有会话，不发送消息。需要至少一个会话。

## Kimi 源码

固定使用 [MoonshotAI/kimi-code 的 b506685](https://github.com/MoonshotAI/kimi-code/tree/b506685ad271c87f06a9d42edb4d901675ee0e8b)。`vendor/kimi` 包含上游 pi-tui、原生辅助模块、CLI 剪贴板目录、少量依赖和测试。使用 pi-tui 自带的 Editor 和 Markdown，应用层通过 `src/adapters` 提供语言与模块加载接口。没有引入 Kimi Agent Runtime。

直接运行 `npm run sync:kimi` 核对本地文件与锁定清单。升级时在 `scripts/sync-kimi.mjs` 更新提交和对应 GitHub 源码归档的 SHA-256，重新执行同步，检查差异并运行完整测试。脚本遇到本地修改会停止。适配逻辑放在 vendor 之外。重新构建会将原生辅助文件和许可证复制到 dist。

保留 [Moonshot AI 的 MIT 许可](vendor/kimi/LICENSE) 和 [Mario Zechner 的 pi-tui MIT 许可](vendor/kimi/packages/pi-tui/LICENSE)。依赖各自遵循其发行包中的许可。
