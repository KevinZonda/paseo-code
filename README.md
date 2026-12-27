# Paseo TUI

**English** · [简体中文](README.zh-CN.md)

A terminal client for [Paseo](https://github.com/getpaseo/paseo). Switch between coding agents, inspect the changes they make, and approve tool requests without losing the message you were typing.

![Paseo TUI showing sessions grouped by project, a retry delay fix, its test output, and a draft follow-up](docs/screenshots/workspace-en.png)

*Paseo TUI running with offline sample data. The interface is currently in Simplified Chinese. You can write prompts in any language your agent supports.*

## Try it offline

You'll need **Node.js 22.19 or later**, npm, and an interactive terminal. The demo runs entirely in memory. You can try it without a Paseo host or an API key.

```sh
git clone https://github.com/KevinZonda/paseo-tui.git
cd paseo-tui
npm ci
npm run build
npm start -- --demo
```

Try typing half a message. Press **Tab** to visit the next session, then **Shift+Tab** to come back. Your draft, cursor position, and attached images stay with that session until you quit. Press **Ctrl+O** to see what the agent read or changed.

## Work across sessions

| Find a session | Review a request |
| --- | --- |
| ![The session picker lists recent conversations and their working directories](docs/screenshots/sessions-en.png) | ![A file read request showing the path and the allow once and deny options](docs/screenshots/approval-en.png) |
| Press **F3** and type to search. For a persistent project list, press **Ctrl+B** in a terminal at least 88 columns wide. | Press **Ctrl+P** to jump to a session awaiting approval, then **Ctrl+G** to inspect the request. **Y** allows it once, **N** denies it, and **Esc** leaves it pending. |

## Connect to Paseo

Start the [Paseo daemon](https://github.com/getpaseo/paseo) on the machine where your agents run. Paseo TUI uses the providers, models, and working directories on that host. The default endpoint is `ws://127.0.0.1:6767/ws`.

```sh
npm start -- --check
npm start
```

The first command prints the connection status and the number of sessions on the first page, then exits. The second opens the interface. On Windows, you can also run `.\paseo-tui.cmd` after building.

For a remote host, pass its direct WebSocket URL or set `PASEO_URL`. Use `PASEO_PASSWORD` if the host requires a password.

```sh
npm start -- --url wss://paseo.example.com/ws
```

To attach screenshots from your desktop, run the TUI locally and connect to the remote host. A TUI running inside an SSH session can't read your desktop clipboard.

## Keyboard and commands

Type `/` for command completion. Press **Tab** to complete a command or **Esc** to dismiss the menu. Use `//help` to send the literal text `/help` to your agent.

| Action | Shortcut or command |
| --- | --- |
| Browse or jump to a session | **F3** or `/resume` · `/find query` matches a title, path, or ID |
| Start a session | `/new provider/model [host directory]` uses the current session's directory if omitted |
| Send a message | **Enter** queues it if the agent is busy · `/steer <message>` adds guidance to the active turn |
| Insert a line break | **Shift+Enter** in supported terminals |
| Read tool output | **Ctrl+O** expands or collapses details · **PgUp** / **PgDn** scroll · `/refresh` reloads the timeline |
| Browse notifications | **Ctrl+N** |
| Copy text | **Alt+C** or `/copy` for the last reply · **Alt+B** or `/code` for its last code block |
| Attach an image | **Ctrl+V** or `/image` · **Alt+V** also works on Windows · `/clear-images` removes pending images |
| Customize the interface | **F2** or `/settings` · `/theme auto`, `/theme dark`, or `/theme light` |
| Help and exit | **F1** or `/help` · **Ctrl+Q** or `/quit` |

Use your terminal's paste shortcut for text. **Ctrl+C** copies a selection or exits when nothing is selected. Clipboard actions in the demo still use your local clipboard.

<details>
<summary>Custom themes and settings</summary>

Paseo TUI saves preferences to `~/.paseo-tui/settings.json`. Set `PASEO_TUI_HOME` to use a different directory. The default theme follows the terminal background and falls back to dark.

Save this Kimi-compatible theme as `~/.paseo-tui/themes/lake.json` and run `/theme lake`.

```json
{"name":"lake","base":"dark","colors":{"primary":"#70bfff","roleUser":"#7bd6cb"}}
```

</details>

## Current limits

- One direct host per process. Pairing links and relay connections are unsupported.
- The conversation shows the latest 60 timeline entries. Tool details depend on the provider. The queue is read-only.
- Use Paseo for questions, custom approval actions, stopping a running task, or a full Git review.

<details>
<summary>Development and upstream code</summary>

The [Paseo adapter](src/paseo.ts) uses the SDK to handle sessions, timeline updates, queues, and approvals. [Kimi Code](https://github.com/MoonshotAI/kimi-code/tree/b506685ad271c87f06a9d42edb4d901675ee0e8b) supplies the terminal UI, editor, themes, and clipboard support. No Kimi account is required.

| Command | Purpose |
| --- | --- |
| `npm run dev -- --demo` | Run the demo from TypeScript |
| `npm run check` | Check types |
| `npm test` | Test interactions and session updates |
| `npm run test:vendor` | Run selected upstream tests |
| `node --import tsx scripts/smoke.ts` | Render an existing host session without sending a message |
| `npm run sync:kimi` | Verify the pinned source against [the manifest](vendor/kimi.lock.json) |

Keep integration code in [src](src/) and upstream sources in [vendor/kimi](vendor/kimi/). To upgrade Kimi, update the commit and archive checksum in [the sync script](scripts/sync-kimi.mjs), sync, review the diff, and run the tests.

</details>

## License

Paseo TUI is licensed under [GPL-3.0-only](LICENSE). Third-party components retain their licenses, including [Kimi Code (MIT)](vendor/kimi/LICENSE), [pi-tui (MIT)](vendor/kimi/packages/pi-tui/LICENSE), and [Paseo SDK (Apache-2.0)](https://github.com/getpaseo/paseo/blob/main/LICENSE).
