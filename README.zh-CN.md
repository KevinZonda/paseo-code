# Paseo TUI

[English](README.md) · **简体中文**

在一个终端里管理多个 [Paseo](https://github.com/getpaseo/paseo) 编程会话。消息写到一半，也能切到另一个项目查看代码改动、处理审批，再回来接着写。

![Paseo TUI 左侧按项目列出会话，右侧展示重试间隔的代码改动、测试结果和待发送的追问](docs/screenshots/workspace-zh.png)

*截图使用离线示例数据。当前界面为简体中文，对话可以使用智能体支持的任意语言。*

## 安装并试用离线演示

准备好 **Node.js 22.19 或更高版本**、npm、Git 和一个交互式终端。演示会话只保存在内存中，无需启动 Paseo 主机，也无需 API 密钥。

```sh
npm install -g github:KevinZonda/paseo-tui
ptui --demo
```

安装后可以用 `ptui` 或 `paseo-tui` 启动。如果 npm 提示 `EALLOWGIT`，可以仅为这次安装允许直接指定的 Git 依赖。

```sh
npm install -g --allow-git=root github:KevinZonda/paseo-tui
```

先写半句话，按 **Tab** 切到下一个会话，再按 **Shift+Tab** 返回。每个会话都会保留自己的草稿、光标位置和图片，直到退出程序。按 **Ctrl+O** 可以展开工具调用，查看智能体读了哪些文件、改了哪些代码。

## 在多个会话间工作

| 查找会话 | 处理审批 |
| --- | --- |
| ![会话选择器列出最近的对话和对应工作目录](docs/screenshots/sessions-zh.png) | ![读取文件的审批面板，显示文件路径以及允许一次和拒绝选项](docs/screenshots/approval-zh.png) |
| 按 **F3**，直接输入关键词搜索。终端宽度达到 88 列时，按 **Ctrl+B** 可打开按项目分组的侧栏。 | 按 **Ctrl+P** 跳到待审批会话，再按 **Ctrl+G** 查看请求。**Y** 允许一次，**N** 拒绝，**Esc** 返回并保留请求。 |

## 连接 Paseo

在运行智能体的机器上启动 [Paseo daemon](https://github.com/getpaseo/paseo)。Paseo TUI 使用该主机上的服务提供方、模型和工作目录，默认连接 `ws://127.0.0.1:6767/ws`。

```sh
ptui --check
ptui
```

第一条命令显示连接状态和会话总数。第二条打开当前目录最近更新的会话。如果没有匹配的会话，可输入 `/new provider/model` 在该目录新建，或按 **F3** 选择其他会话。

连接远程主机时，用 `--url` 指定直连 WebSocket 地址，或设置环境变量 `PASEO_URL`。如果主机需要密码，请通过 `PASEO_PASSWORD` 传入。

```sh
ptui --url wss://paseo.example.com/ws --cwd /srv/project
```

想把桌面截图发给远程智能体，请在本机运行 TUI 并连接远程主机。在 SSH 会话里运行的 TUI 无法读取本机剪贴板中的图片。

## 命令行参数

`ptui .` 和 `ptui` 都会打开当前目录。用 `ptui ..` 打开上级目录，或用 `ptui ./project` 打开子目录。路径含空格时请加引号。CLI 在本机解析这些路径。指定远程目录时，请改用 `--cwd`，不要同时传入两个目录。

| 命令 | 用途 |
| --- | --- |
| `ptui . -c` | 与 `ptui -c` 一样，继续当前目录最近更新的会话。如果没有匹配项，报错退出。 |
| `ptui -S` | 打开会话选择器。 |
| `ptui -S abc123` | 用完整 ID 或唯一前缀跨项目打开会话。 |
| `ptui -m codex/gpt-5.5` | 使用主机上可用的服务提供方和模型新建会话。 |
| `ptui --cwd /srv/project` | 指定主机上的工作目录。 |
| `ptui -h` / `ptui -V` | 查看帮助或版本。 |

长参数分别为 `--continue`、`--session`、`--model` 和 `--prompt`。`-r` / `--resume` 与 `-S` 等效。`-c`、`-S` 和 `-m` 三者只能选一个。

### 单次提问

```sh
ptui -m codex/gpt-5.5 -p "解释这个项目"
ptui -c -p "应该先跑哪个测试？"
git diff | ptui -p --stdin
ptui -p --file prompt.txt
```

提示词可以来自命令行文本、管道或本地 UTF-8 文件，每次选一种。`-p` 默认新建会话，依次尝试使用 `-m`、环境变量 `PASEO_MODEL` 和当前目录最近会话的模型。新目录首次使用时请指定模型。要向已有会话发送消息，请加上 `-c` 或 `-S <id>`。

标准输出只包含回复。出错时，错误信息写入标准错误流，退出码非零。会话忙碌或等待审批时，请进入交互界面处理。CLI 不会自动批准请求。

## 快捷键与命令

输入 `/` 打开命令菜单，按 **Tab** 补全，按 **Esc** 收起。要把 `/help` 原样发给智能体，可以输入 `//help`。

| 操作 | 快捷键或命令 |
| --- | --- |
| 查找会话 | **F3** 或 `/resume` 打开会话列表，`/find 关键词` 按标题、路径或 ID 定位 |
| 新建会话 | `/new provider/model [主机目录]`，省略目录时沿用当前会话的工作目录 |
| 发送消息 | **Enter** 发送，智能体忙碌时自动排队。用 `/steer 内容` 给当前任务补充指令 |
| 输入换行 | **Shift+Enter**，需要终端支持该组合键 |
| 查看工具输出 | **Ctrl+O** 展开或收起详情，**PgUp** / **PgDn** 翻页，`/refresh` 刷新时间线 |
| 浏览通知 | **Ctrl+N** |
| 复制回复 | **Alt+C** 或 `/copy` 复制最近一轮回复，**Alt+B** 或 `/code` 复制其中最后一个代码块 |
| 附加图片 | **Ctrl+V** 或 `/image`，Windows 也可用 **Alt+V**。用 `/clear-images` 移除待发图片 |
| 调整界面 | **F2** 或 `/settings` 打开设置，用 `/theme auto`、`/theme dark` 或 `/theme light` 切换主题 |
| 帮助与退出 | **F1** 或 `/help` 查看帮助，**Ctrl+Q** 或 `/quit` 退出 |

粘贴文字请用终端本身的粘贴快捷键。**Ctrl+C** 在选中文字时复制，没有选区时退出。离线演示中的复制和图片粘贴仍会使用本机剪贴板。

<details>
<summary>自定义主题与设置</summary>

Paseo TUI 将偏好设置保存到 `~/.paseo-tui/settings.json`，可通过 `PASEO_TUI_HOME` 更改目录。默认主题跟随终端背景，无法识别时使用深色。

自定义主题兼容 Kimi 的 JSON 格式。将下面的内容保存为 `~/.paseo-tui/themes/lake.json`，再输入 `/theme lake` 即可使用。

```json
{"name":"lake","base":"dark","colors":{"primary":"#70bfff","roleUser":"#7bd6cb"}}
```

</details>

## 当前限制

- 每次运行只能直连一台主机，暂不支持配对链接或中继连接。
- 每个会话显示最近 60 条时间线记录。工具详情取决于服务提供方返回的数据，消息队列只供查看。
- 问答、带自定义操作的审批、停止任务和完整的 Git 审阅，请在 Paseo 中处理。

<details>
<summary>开发、测试与上游源码</summary>

从源码运行时可使用以下命令。最后一步 `npm link` 可选，用于在任意目录启动 CLI。修改源码后运行 `npm run build` 重新构建。

```sh
git clone https://github.com/KevinZonda/paseo-tui.git
cd paseo-tui
npm ci
npm run build
npm start -- --demo
npm link
```

[Paseo 适配层](src/paseo.ts) 通过 SDK 管理会话、时间线更新、队列和审批。终端界面、输入框、主题和剪贴板来自 [Kimi Code](https://github.com/MoonshotAI/kimi-code/tree/b506685ad271c87f06a9d42edb4d901675ee0e8b)。使用本项目无需 Kimi 账号。

| 命令 | 用途 |
| --- | --- |
| `npm run dev -- --demo` | 从 TypeScript 源码运行演示 |
| `npm run check` | 检查类型 |
| `npm test` | 测试界面交互和会话更新 |
| `npm run test:vendor` | 运行选定的上游测试 |
| `node --import tsx scripts/smoke.ts` | 在虚拟终端渲染主机上的已有会话，不发送消息 |
| `npm run sync:kimi` | 按[文件清单](vendor/kimi.lock.json)核对锁定版本的上游源码 |

适配逻辑放在 [src](src/)，上游源码保留在 [vendor/kimi](vendor/kimi/)。升级 Kimi 时，先修改[同步脚本](scripts/sync-kimi.mjs)中的提交和归档校验值，再同步源码、检查差异并运行测试。

</details>

## 许可证

Paseo TUI 采用 [GPL-3.0-only](LICENSE)。第三方组件保留各自的许可证，包括 [Kimi Code（MIT）](vendor/kimi/LICENSE)、[pi-tui（MIT）](vendor/kimi/packages/pi-tui/LICENSE) 和 [Paseo SDK（Apache-2.0）](https://github.com/getpaseo/paseo/blob/main/LICENSE)。
