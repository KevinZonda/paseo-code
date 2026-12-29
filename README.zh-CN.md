# Paseo Code

[English](README.md) · **简体中文**

在一个终端里管理多个 [Paseo](https://github.com/getpaseo/paseo) 编程会话。消息写到一半，也能切到另一个项目查看代码改动、处理审批，再回来接着写。

![Paseo Code 左侧按项目列出会话，右侧展示重试间隔的代码改动、测试结果和待发送的追问](https://raw.githubusercontent.com/KevinZonda/paseo-code/main/docs/screenshots/workspace-zh.png)

*截图使用离线示例会话。界面默认使用简体中文，输入 `/language en` 切换到英文，输入 `/language zh` 切回中文。*

## 安装并试用离线演示

准备好 **Node.js 22.19 或更高版本**、npm 和一个交互式终端。演示会话只保存在内存中，无需启动 Paseo 主机，也无需 API 密钥。

```sh
npm install -g paseo-code
paseo-code --demo
```

想先体验，可以直接运行 `npx paseo-code --demo`。全局安装后，`pcode` 是 `paseo-code` 的简写，运行 `pcode .` 即可打开当前目录。

从旧版 GitHub 安装升级时，请把脚本里的 `ptui` 和 `paseo-tui` 换成 `pcode`。已有设置和草稿仍保存在 `~/.paseo-tui`。npm 上的 `paseo-tui` 属于另一个项目。

先写半句话，按 **Tab** 切到下一个会话，再按 **Shift+Tab** 返回。每个会话都会保留自己的草稿、光标位置和图片，直到退出程序。按 **Ctrl+O** 可以展开工具调用，查看智能体读了哪些文件、改了哪些代码。

## 在多个会话间工作

| 查找会话 | 处理审批 |
| --- | --- |
| ![会话选择器列出最近的对话和对应工作目录](https://raw.githubusercontent.com/KevinZonda/paseo-code/main/docs/screenshots/sessions-zh.png) | ![读取文件的审批面板，显示文件路径以及允许一次和拒绝选项](https://raw.githubusercontent.com/KevinZonda/paseo-code/main/docs/screenshots/approval-zh.png) |
| 按 **F3**，直接输入关键词搜索。终端宽度达到 88 列时，按 **Ctrl+B** 打开项目侧栏。拖动右侧分隔线调整宽度，松开鼠标后自动保存。 | 按 **Ctrl+P** 跳到待审批会话。对于普通审批，按 **Y** 允许一次，**N** 拒绝，**Esc** 收起并保留请求，**Ctrl+G** 重新打开。 |

当前会话的输入框为空且有焦点时，请求会自动展开。正在编辑草稿时，可以等写完再按 **Ctrl+G** 查看请求。遇到智能体提问或带自定义选项的审批时，按照面板提示作答。

## 连接 Paseo

在运行智能体的机器上启动 [Paseo daemon](https://github.com/getpaseo/paseo)。Paseo Code 使用该主机上的服务提供方、模型和工作目录，默认连接 `ws://127.0.0.1:6767/ws`。

```sh
pcode --check
pcode
```

第一条命令显示连接状态和会话总数。第二条打开当前目录的本地草稿。发送第一条消息时才在主机上创建会话，直接退出不会留下空会话。模型依次取自 `-m`、`PASEO_MODEL`、这台主机上次选择的模型和当前目录最近会话的模型。如果都没有，首次发送消息时会弹出模型选择器，按 **Esc** 可保留草稿。用 `pcode -c` 继续最近的会话，或按 **F3** 查看会话列表。

连接远程主机时，用 `--url` 指定直连 WebSocket 地址，或设置环境变量 `PASEO_URL`。如果主机需要密码，请通过 `PASEO_PASSWORD` 传入。

```sh
pcode --url wss://paseo.example.com/ws --cwd /srv/project
```

文件补全、Shell 命令和 Git 工作树使用 Paseo 主机。剪贴板、外部编辑器、提示词文件和 Markdown 导出使用运行 `pcode` 的机器。想把桌面截图发给远程智能体，请在本机运行 `pcode` 并连接远程主机。

### 保存多台主机和使用 Relay

在 `/host` 里选择当前 daemon 已登记的在线主机，或输入 `/host @srv_example` 按服务器 ID 切换。用 `/host @origin` 返回负责转发的 daemon。Relay 凭据由 daemon 管理。仅在 Paseo 桌面端保存的连接需要先用 `paseo host add` 登记到 daemon。

用 `paseo host ls` 查看 daemon 的主机列表。启动时可用 `pcode --server srv_example` 直接进入目标主机，或用 `pcode --host lab --server srv_example` 通过已保存的 `lab` 转发。相对路径从目标主机的 `~` 开始。

可为直连地址或 Paseo 配对链接设置别名。以下 Relay 示例需要先将完整的配对链接或 `relay://` 地址放入本地环境变量 `HOME_PAIRING`。

```sh
pcode host add lab 192.168.1.20:6767 --cwd /srv/project
pcode host add home --from-env HOME_PAIRING --cwd /home/me/project
pcode host list
pcode --host home --check
pcode --host home .
pcode host use lab
pcode host use --default
pcode host remove lab
```

- `host use` 设置以后启动时的默认主机，`--host` 只对本次启动生效。进入界面后用 `/host` 选择主机，或用 `/host lab` 直接切换。`/host @default` 回到 `PASEO_URL` 或本机地址。网络中断后 SDK 会自动重连。
- `--from-env` 只保存变量名。单独设置密码时加上 `--password-env LAB_PASSWORD`，命名主机不会沿用全局 `PASEO_PASSWORD`。请妥善保管配对链接。无密码的链接也可通过管道传给 `pcode host add home --stdin`，地址和配对信息会写入 `~/.paseo-tui/hosts.json`。
- 用 `/cd` 浏览主机目录，或用 `/cd /srv/project` 直接打开。保存主机时设置的 `--cwd` 是相对路径的起点。未设置时远程主机从 `~` 开始，需要用 `-c` 精确匹配会话时建议指定主机上的绝对路径。

重连时若服务器 ID 发生变化，客户端会断开连接并暂停发送。请核对地址后再用 `/host` 重新选择主机。如果当前会话从列表中消失，草稿仍保留在原会话。按 **F3** 切换会话，或用 `/restore` 恢复已归档的会话。

## 命令行参数

显式传入空的 `--url` 会报错退出，避免脚本中的地址变量为空时把提示词发给默认主机。

`pcode .` 和 `pcode` 都会打开当前目录的草稿。用 `pcode ..` 在上级目录启动，或用 `pcode ./project` 在子目录启动。路径含空格时请加引号。`--cwd .` 与 `.` 使用相同的起始目录，两种写法任选其一。

| 命令 | 用途 |
| --- | --- |
| `pcode . -c` | 与 `pcode -c` 一样，继续当前目录最近更新的会话。如果没有匹配项，报错退出。 |
| `pcode -S` | 选择当前目录的会话。按 **Ctrl+A** 在当前目录和全部会话之间切换。 |
| `pcode --yolo -S` | 打开同一个选择器，为选中的会话请求无人值守模式。 |
| `pcode -S abc123` | 用完整 ID 或唯一前缀跨项目打开会话。 |
| `pcode -m codex/gpt-5.5` | 为首条消息预选服务提供方和模型。 |
| `pcode --yolo` 或 `pcode -yolo` | 为启动时打开的会话启用无人值守模式，或为首条消息预选该模式。 |
| `pcode . -w fix-login --worktree-base main` | 基于 `main` 创建 Git 工作树并在其中启动。 |
| `pcode --cwd /srv/project` | 指定主机上的工作目录。 |
| `pcode -h` / `pcode -V` | 查看帮助或版本。 |

**仅在可信的工作区使用 `--yolo`。** 服务提供方决定哪些操作可以免审批，包括修改文件和执行命令。状态栏显示所选模式的名称、ID 和服务提供方给出的说明。使用 `-p` 时，这些信息会写入标准错误流。退出后主机可能保留该会话的权限设置，可用 `/permission` 切换。切换会话或主机时不会再次应用这个参数。

可以搭配 `-m`、`-c`、`-S <id>` 或 `-p`，例如 `pcode -c --yolo` 会更改当前目录最近一次会话的权限。如果服务提供方不支持无人值守或拒绝切换，CLI 会报错并停止发送消息。已有的审批请求仍需手动处理。

长参数分别为 `--continue`、`--session`、`--model` 和 `--prompt`。`-r` / `--resume` 与 `-S` 等效。`-c`、`-S` 和 `-m` 三者只能选一个。

使用 `-w` 或 `--worktree` 时，省略名称可自动生成分支名，默认基于 `HEAD` 创建。工作树使用新会话，不能与 `-c` 或 `-S` 同用。进入交互界面后，用 `/worktree` 浏览或打开工作树，`/worktree new` 新建工作树。

### 单次提问

```sh
pcode -m codex/gpt-5.5 -p "解释这个项目"
pcode -c -p "应该先跑哪个测试？"
git diff | pcode -p --stdin
pcode -p --file prompt.txt
pcode -c -p "总结这次改动" --output-format stream-json
```

提示词可以来自命令行文本、管道或本地 UTF-8 文件，每次选一种。`-p` 默认新建会话，依次尝试使用 `-m`、环境变量 `PASEO_MODEL`、这台主机上次选择的模型和当前目录最近会话的模型。没有可用默认值时请指定 `-m`。要向已有会话发送消息，请加上 `-c` 或 `-S <id>`。

标准输出默认只包含回复。加上 `--output-format stream-json` 后，每行输出一个 JSON 事件，包括 `assistant`、`tool` 消息和最后一条带会话 ID、恢复命令的 `meta` 事件。工具结果可能包含文件内容，分享日志前请先检查。

出错时，错误信息写入标准错误流，退出码非零。需要审批时，用 `pcode -S <id>` 打开会话处理。CLI 不会自动批准请求。

## 快捷键与命令

输入 `/` 查看本地命令以及当前会话提供的命令和技能，按 **Tab** 补全，按 **Esc** 收起。遇到重名命令时，可以多加一个斜杠，例如输入 `//help` 把 `/help` 原样发给智能体。

### 输入与执行

| 操作 | 快捷键或命令 |
| --- | --- |
| 引用文件 | 输入 `@` 和部分路径，在主机项目中查找文件 |
| 编辑草稿 | **Shift+Enter** 换行，需终端支持。**Ctrl+E** 或 `/edit` 打开外部编辑器 |
| 附加图片 | **Ctrl+V** 或 `/image`，Windows 也可用 **Alt+V**。用 `/clear-images` 移除待发图片 |
| 发送或追加指令 | **Enter** 发送，智能体忙碌时自动排队。**Ctrl+S** 或 `/steer 内容` 给当前任务补充指令 |
| 停止生成 | 生成过程中在输入框按 **Ctrl+C** 或 **Esc**，或输入 `/stop` |
| 管理消息队列 | `/queue` 可撤回单条消息，或将选中消息连同排在它之前的消息一起提前发送 |
| 查看后台任务 | `/tasks` 列出任务及可用操作 |

使用外部编辑器前，将 `VISUAL` 或 `EDITOR` 设为会等待文件关闭的编辑器命令，例如 `code --wait`。保存并关闭文件后，回到草稿继续编辑。

要在主机上执行非交互式 Shell 命令，输入 `!git status` 并检查确认提示。按 **Y** 后命令会直接运行，无需智能体再审批。要把 `!git status` 作为普通消息发给智能体，输入 `!!git status`。

### 管理会话

| 操作 | 快捷键或命令 |
| --- | --- |
| 查找会话 | **F3** 或 `/resume` 打开会话列表，`/find 关键词` 按标题、路径或 ID 定位 |
| 打开本地草稿 | `/new` 返回当前目录的草稿，`/new provider/model [主机目录]` 可指定模型和目录 |
| 查看或修改标题 | `/title` 查看，`/title 修复登录问题` 重命名 |
| 选择模型 | 草稿中的 `/model` 默认打开「全部」，已有会话中默认打开当前服务提供方。按 **←** 和 **→** 切换标签。用 `/provider [名称]` 先选服务提供方，再选模型 |
| 调整智能体 | 用 `/effort` 调整推理强度、`/permission` 设置权限、`/plan` 切换计划模式 |
| 查看状态与用量 | `/status` 和 `/usage` |
| 阅读历史消息 | 向上滚动加载更早的记录，**PgUp** / **PgDn** 翻页，`/refresh` 刷新时间线 |
| 搜索对话 | **Ctrl+F** 搜索已加载的内容，`/search 关键词` 会先加载更早的记录再搜索 |
| 查看工具输出 | **Ctrl+O** 展开或收起详情 |
| 复制回复 | **Alt+C** 或 `/copy` 复制最近一轮回复，**Alt+B** 或 `/code` 复制其中最后一个代码块 |
| 导出对话 | `/export` 将对话保存为本地 Markdown 文件，`/export notes.md` 指定文件名 |
| 回退对话 | 空闲时在 600 毫秒内连按两次 **Esc**，或输入 `/undo`。用 **↑ / ↓** 选择提示词，按 **Enter** 立即移除该条及后续对话，并将所选提示词填回输入框。按 **Esc** 取消。工作区文件保持不变。 |

### 整理会话与审阅改动

| 操作 | 命令 |
| --- | --- |
| 筛选会话 | `/resume .` 查看当前目录，`/resume api` 筛选路径中包含 api 的会话，`/resume pinned` 查看置顶会话 |
| 标记会话 | `/pin` 切换置顶，`/favorite` 切换收藏，`/favorites` 查看收藏 |
| 归档与恢复 | `/archive` 确认后归档，`/restore` 打开归档列表，`/restore <id>` 支持唯一前缀 |
| 带上下文新建会话 | `/fork [指令]` 确认后发送主机生成的上下文附件及首条消息，默认请求总结进度 |
| 压缩上下文 | `/compact` 需要服务提供方声明支持该命令 |
| 查看工作区 | `/git` 查看分支、变更文件与行数，`/diff [文件]` 查看未提交的差异 |
| 逐文件审阅 | `/review` 打开第一份差异，按 **← / →** 切换文件，按 **L** 返回列表 |
| 查看会话改动 | `/changes` 仅列出会话中成功执行编辑和写入工具的文件。Shell 产生的改动请查看 Git 差异。 |

连接主机后，文本草稿和每个会话最近 100 条输入历史会按服务器 ID 分开，以明文保存在本机 `~/.paseo-tui/sessions/`。图片附件只保留在内存中。设置 `PASEO_TUI_NO_HISTORY=1` 可停止读写草稿和输入历史，模型偏好、置顶和收藏仍可使用。

### 偏好设置与快捷键

| 操作 | 快捷键或命令 |
| --- | --- |
| 调整界面 | **F2** 或 `/settings` 打开设置，用 `/theme auto`、`/theme dark` 或 `/theme light` 切换主题 |
| 切换语言 | `/language en` 或 `/language zh` |
| 浏览通知 | **Ctrl+N** 聚焦通知面板，用 `/notifications on` 和 `/notifications off` 开启或关闭桌面通知 |
| 帮助与退出 | **F1** 或 `/help` 查看帮助，**Ctrl+Q** 或 `/quit` 退出 |

粘贴文字请用终端本身的粘贴快捷键。**Ctrl+C** 优先复制选区。空闲时按 **Ctrl+C** 清空当前草稿和附件，输入框为空时连按两次退出。离线演示中的复制和图片粘贴仍会使用本机剪贴板。

发送首条消息前，可以用 `/title`、`/model`、`/effort` 和 `/permission` 预设标题、模型、推理强度和权限。没有预设标题时，主机可根据首条消息生成标题。按 **Tab** 切到已有会话后，可按 **Shift+Tab** 回到草稿。

在已有会话中，选择其他服务提供方的模型后，发送下一条消息时才会切换。主机需要支持会话内切换服务提供方。要取消待切换的选择，用 `/model` 重新选中当前模型即可。

退出时，终端会随机显示一句告别语。如果当前会话已创建，还会给出恢复命令，例如 `pcode -r <id>`。如果使用了已保存的主机，命令会带上主机名。通过 `--url` 连接时，请将 `<URL>` 换回原地址。离线演示会话在退出后失效。

<details>
<summary>自定义主题与设置</summary>

Paseo Code 将偏好设置保存到 `~/.paseo-tui/settings.json`，可通过 `PASEO_TUI_HOME` 更改目录。默认主题跟随终端背景，无法识别时使用深色。

自定义主题兼容 Kimi 的 JSON 格式。将下面的内容保存为 `~/.paseo-tui/themes/lake.json`，再输入 `/theme lake` 即可使用。

```json
{"name":"lake","base":"dark","colors":{"primary":"#70bfff","roleUser":"#7bd6cb"}}
```

</details>

## 当前限制

- 每个窗口同时显示一台主机。需要同时查看多台主机时，可打开多个终端。
- 模型、权限、工具详情和会话操作取决于主机及服务提供方。Git 审阅仅支持读取。
- 桌面通知默认关闭，开启后可能显示会话标题，需要终端或桌面环境支持。

<details>
<summary>开发、测试与上游源码</summary>

从 GitHub 安装开发版可运行 `npm install -g --allow-git=root github:KevinZonda/paseo-code`。从源码运行时可使用以下命令。最后一步 `npm link` 可选，用于在任意目录启动 CLI。修改源码后运行 `npm run build` 重新构建。

```sh
git clone https://github.com/KevinZonda/paseo-code.git
cd paseo-code
npm ci
npm run build
npm start -- --demo
npm link
```

终端界面、输入框、主题和剪贴板来自 [Kimi Code](https://github.com/MoonshotAI/kimi-code/tree/b506685ad271c87f06a9d42edb4d901675ee0e8b)。使用本项目无需 Kimi 账号。

- [App](src/app.ts) 负责启动、导航和退出。[核心模块](src/core/) 管理会话状态、目标选择、草稿和订阅生命周期。
- [Paseo 适配层](src/paseo/) 集中处理 SDK 调用和主机操作。[命令行模块](src/cli/) 处理参数、主机配置和流式输出。
- [界面层](src/ui/) 连接 Kimi 组件和[功能模块](src/features/)。添加本地命令时，更新[命令注册表](src/core/commands.ts)及对应的[处理函数](src/features/commands.ts)。补全和帮助使用同一份注册表。

| 命令 | 用途 |
| --- | --- |
| `npm run dev -- --demo` | 从 TypeScript 源码运行演示 |
| `npm run check` | 检查类型 |
| `npm run pack:release` | 在 `.cache/` 生成不含开发依赖和安装脚本的 npm 发布包 |
| `npm test` | 测试界面交互和会话更新 |
| `npm run test:vendor` | 运行选定的上游测试 |
| `node --import tsx scripts/smoke.ts` | 在虚拟终端渲染主机上的已有会话，不发送消息 |
| `npm run sync:kimi` | 按[文件清单](vendor/kimi.lock.json)核对锁定版本的上游源码 |

适配逻辑放在 [src](src/)，上游源码保留在 [vendor/kimi](vendor/kimi/)。升级 Kimi 时，先修改[同步脚本](scripts/sync-kimi.mjs)中的提交和归档校验值，再同步源码、检查差异并运行测试。

### 发布

在 [Publish](https://github.com/KevinZonda/paseo-code/actions/workflows/publish.yml) 里点击 **Run workflow** 并选择 `main` 即可演练。手动运行会执行测试和 `npm publish --dry-run`，不会发布 npm 包或创建 GitHub Release。

发布正式版前，先确认 `main` 已同步且工作区干净。运行 `npm version patch`（也可选 `minor` 或 `major`），先推送 `main`，再用 `git push origin vX.Y.Z` 单独推送 npm 输出的新标签。推送标签会触发公开发布。

CI 只在 Linux 上构建一个 npm 包，并用 Node.js 22.19 和 24 测试安装和运行。打包时会检查平台限制，并逐一核对 Linux、macOS 和 Windows 的 x64、ARM64 剪贴板模块。

标签必须与包版本一致，且指向已进入 `main` 的提交。只有发布任务能通过 GitHub 的 `npm` 环境使用 npm Trusted Publishing。官方源返回的完整性校验值匹配后，GitHub 才会创建 Release 并附上该安装包。如果官方源同步超时，可在同一次运行中重试失败的任务，复用已测试的安装包。

</details>

## 许可证

Paseo Code 采用 [GPL-3.0-only](LICENSE)。第三方组件保留各自的许可证，包括 [Kimi Code（MIT）](vendor/kimi/LICENSE)、[pi-tui（MIT）](vendor/kimi/packages/pi-tui/LICENSE) 和 [Paseo SDK（Apache-2.0）](https://github.com/getpaseo/paseo/blob/main/LICENSE)。
