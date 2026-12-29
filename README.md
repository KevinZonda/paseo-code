# Paseo Code

**English** · [简体中文](https://github.com/KevinZonda/paseo-code/blob/main/README.zh-CN.md)

A terminal client for [Paseo](https://github.com/getpaseo/paseo). Switch between coding agents, inspect the changes they make, and approve tool requests without losing the message you were typing.

![Paseo Code showing sessions grouped by project, a retry delay fix, its test output, and a draft follow-up](https://raw.githubusercontent.com/KevinZonda/paseo-code/main/docs/screenshots/workspace-en.png)

*The screenshots use offline sample sessions. The interface defaults to Simplified Chinese. Type `/language en` for English or `/language zh` to switch back.*

## Install and try it offline

You'll need **Node.js 22.19 or later**, npm and an interactive terminal. The demo keeps sample sessions in memory. You can try it without a Paseo host or an API key.

```sh
npm install -g paseo-code
paseo-code --demo
```

To try it without installing globally, run `npx paseo-code --demo`. After installation, `pcode` is shorthand for `paseo-code`. Run `pcode .` to open the current directory.

Upgrading from the old GitHub installation? Replace `ptui` and `paseo-tui` in scripts with `pcode`. Existing settings and drafts stay in `~/.paseo-tui`. The npm package named `paseo-tui` belongs to a different project.

Try typing half a message. Press **Tab** to visit the next session, then **Shift+Tab** to come back. Your draft, cursor position, and attached images stay with that session until you quit. Press **Ctrl+O** to see what the agent read or changed.

## Work across sessions

| Find a session | Review a request |
| --- | --- |
| ![The session picker lists recent conversations and their working directories](https://raw.githubusercontent.com/KevinZonda/paseo-code/main/docs/screenshots/sessions-en.png) | ![A file read request showing the path and the allow once and deny options](https://raw.githubusercontent.com/KevinZonda/paseo-code/main/docs/screenshots/approval-en.png) |
| Press **F3** and type to search. At 88 columns or wider, press **Ctrl+B** to open the project sidebar. Drag its right edge to resize it. Release to save the width. | Press **Ctrl+P** to jump to a pending request. For a simple approval, **Y** allows it once and **N** denies it. **Esc** leaves it pending. Press **Ctrl+G** to reopen it. |

Requests open automatically when the current session's input box is empty and focused. While editing a draft, press **Ctrl+G** when you're ready to review the request. For questions and custom choices, follow the panel prompts.

## Connect to Paseo

Start the [Paseo daemon](https://github.com/getpaseo/paseo) on the machine where your agents run. Paseo Code uses the providers, models, and working directories on that host. The default endpoint is `ws://127.0.0.1:6767/ws`.

```sh
pcode --check
pcode
```

The first command prints the connection status and session count. The second opens a local draft for the current directory. Paseo Code creates the session on the host when you send the first message. Quitting before you send leaves no empty session. Paseo Code uses `-m`, then `PASEO_MODEL`, then the model you last chose on this host, then the latest session's model in this directory. If none is available, sending your first message opens the model picker. Press **Esc** to keep your draft. Use `pcode -c` to continue the latest session or **F3** to browse sessions.

For a remote host, pass its direct WebSocket URL or set `PASEO_URL`. Use `PASEO_PASSWORD` if the host requires a password.

```sh
pcode --url wss://paseo.example.com/ws --cwd /srv/project
```

File suggestions, shell commands, and Git worktrees use the Paseo host. The clipboard, external editor, prompt files, and Markdown exports use the machine running `pcode`. To paste desktop screenshots into a remote project, run `pcode` locally and connect to the host.

### Save hosts and connect through Relay

In `/host`, select an online host registered with the current daemon, or enter `/host @srv_example` using its server ID. Use `/host @origin` to return to the daemon that routed the connection. The daemon handles Relay credentials. Connections saved only in Paseo Desktop must first be registered with the daemon using `paseo host add`.

Use `paseo host ls` to see the daemon's registrations. Start directly on a destination with `pcode --server srv_example`, or use `pcode --host lab --server srv_example` to route through a saved daemon. Relative paths start at the destination's `~`.

Save a direct address or a Paseo pairing link under a short name. For the Relay example, put the complete pairing link or `relay://` URI in the local environment variable `HOME_PAIRING` first.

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

- `host use` changes the default for future launches. `--host` selects one for this launch. In the TUI, use `/host` or `/host lab` to switch, and `/host @default` for `PASEO_URL` or localhost. The SDK reconnects after a network interruption.
- `--from-env` stores only the variable name. For a separate password, add `--password-env LAB_PASSWORD`. Named hosts ignore the global `PASEO_PASSWORD`. Keep pairing links private. To save a password-free link from a pipe, use `pcode host add home --stdin`. Saved addresses and pairing data live in `~/.paseo-tui/hosts.json`.
- Use `/cd` to browse the current host or `/cd /srv/project` to open a directory. A saved `--cwd` becomes the base for relative paths. Without one, a remote host starts at `~`. Use an absolute host path for exact directory matching with `-c`.

If the server ID changes during reconnection, the client disconnects and pauses sending. Verify the endpoint before using `/host` to reconnect. If a session disappears, your draft stays with that session. Press **F3** to switch or use `/restore` to reopen an archived session.

## Command line

An explicitly empty `--url` is an error. This prevents a script with an empty address variable from sending prompts to the default host.

`pcode .` opens the current directory’s draft, just like `pcode`. Use `pcode ..` for the parent directory or `pcode ./project` for a subdirectory. Quote paths containing spaces. `--cwd .` and `.` use the same base directory. Supply only one directory.

| Command | What it does |
| --- | --- |
| `pcode . -c` | Continue the latest session in the current directory, just like `pcode -c`. Exit with an error if none exists. |
| `pcode -S` | Pick a session in the current directory. Press **Ctrl+A** to switch between this directory and all sessions. |
| `pcode --yolo -S` | Open the same picker and request unattended mode for the session you select. |
| `pcode -S abc123` | Open an exact session ID or unique prefix across projects. |
| `pcode -m codex/gpt-5.5` | Preselect a provider and model for the first message. |
| `pcode --yolo` or `pcode -yolo` | Request the provider's unattended mode for the session you open at startup or for the first message from the startup draft. |
| `pcode . -w fix-login --worktree-base main` | Start in a new Git worktree based on `main`. |
| `pcode --cwd /srv/project` | Use a working directory on the host. |
| `pcode -h` / `pcode -V` | Print help or the installed version. |

**Use `--yolo` only in a trusted workspace.** The provider determines which actions can run without approval, including file edits and commands. Check the mode name, ID and any provider description in the status bar. With `-p`, this information goes to stderr. The host can retain the setting after you quit. Use `/permission` to change it. Switching sessions or hosts does not apply the flag again.

You can combine it with `-m`, `-c`, `-S <id>` or `-p`. For example, `pcode -c --yolo` changes the latest session in this directory. If the provider offers no unattended mode or rejects the change, the CLI reports the error without sending the prompt. Existing approval requests still require a response.

The long forms are `--continue`, `--session`, `--model` and `--prompt`. `-r` / `--resume` works like `-S`. Choose one of `-c`, `-S` and `-m`.

Omit the name after `-w` / `--worktree` to generate a branch name. The default base is `HEAD`. Worktrees start new sessions, so omit `-c` and `-S`. Inside the TUI, use `/worktree` to browse or open worktrees and `/worktree new` to create one.

### Run one prompt

```sh
pcode -m codex/gpt-5.5 -p "Explain this project"
pcode -c -p "Which test should I run first?"
git diff | pcode -p --stdin
pcode -p --file prompt.txt
pcode -c -p "Summarize the changes" --output-format stream-json
```

Supply the prompt as text, piped input or a local UTF-8 file. By default, `-p` creates a new session. It uses `-m`, then `PASEO_MODEL`, then the model saved for that host, then the latest session's model in this directory. Specify `-m` if none is available. To send to an existing session, add `-c` or `-S <id>`.

By default, stdout contains just the reply. With `--output-format stream-json`, each line is a JSON event. Look for `assistant` and `tool` messages followed by a `meta` event with the session ID and resume command. Tool results can include file contents, so check the stream before sharing logs.

Errors go to stderr and return a nonzero status. If the agent needs approval, open the session with `pcode -S <id>` to review it. The CLI never approves a request automatically.

## Keyboard and commands

Type `/` for local commands and any commands or skills the session reports. Press **Tab** to complete or **Esc** to dismiss. If a name overlaps, use `//help` to send `/help` to the agent.

### Write and run

| Action | Shortcut or command |
| --- | --- |
| Mention a file | Type `@` and part of the path to search the host project |
| Edit a draft | **Shift+Enter** inserts a line break in supported terminals · **Ctrl+E** or `/edit` opens an external editor |
| Attach an image | **Ctrl+V** or `/image` · **Alt+V** also works on Windows · `/clear-images` removes pending images |
| Send or steer | **Enter** queues a message if busy · **Ctrl+S** or `/steer <message>` adds guidance to the active turn |
| Stop generation | Press **Ctrl+C** or **Esc** in the input box during a turn or use `/stop` |
| Manage queued messages | `/queue` lets you withdraw one message or send it along with earlier queued messages |
| Inspect background work | `/tasks` lists tasks and offers controls when available |

Set `VISUAL` or `EDITOR` to an editor that waits until you close the file, such as `code --wait`. Save and close to return to the draft.

To run a non-interactive shell command on the host, enter `!git status` and review the confirmation. Pressing **Y** runs it directly, outside the agent's approval flow. Type `!!git status` to send the literal text `!git status` to the agent.

### Manage a session

| Action | Shortcut or command |
| --- | --- |
| Browse sessions | **F3** or `/resume` · `/find query` matches a title, path, or ID |
| Open a local draft | `/new` returns to the current directory’s draft · `/new provider/model [host directory]` sets the model and directory |
| View or rename the session | `/title` or `/title Login fix` |
| Choose a model | `/model` opens **All** in a draft and the current provider in an existing session. Use **←** and **→** to switch tabs. `/provider [name]` starts with a provider. |
| Adjust the agent | `/effort` changes reasoning effort · `/permission` changes permissions · `/plan` toggles plan mode |
| Check session details | `/status` and `/usage` |
| Read earlier messages | Scroll up to load history · **PgUp** / **PgDn** scroll · `/refresh` reloads the timeline |
| Search the conversation | **Ctrl+F** searches loaded text · `/search query` loads earlier messages before searching |
| Read tool output | **Ctrl+O** expands or collapses details |
| Copy text | **Alt+C** or `/copy` for the last reply · **Alt+B** or `/code` for its last code block |
| Save the conversation | `/export` writes a local Markdown file · `/export notes.md` sets the filename |
| Rewind a conversation | When idle, press **Esc** twice within 600 ms or type `/undo`. Select a prompt with **↑ / ↓**. **Enter** immediately removes that prompt and all later messages, then puts the prompt back in the editor. **Esc** cancels. Files stay unchanged. |

### Organize sessions and review changes

| Action | Command |
| --- | --- |
| Filter sessions | `/resume .` for this directory, `/resume api` for paths containing “api”, `/resume pinned` for pinned sessions |
| Mark a session | `/pin` or `/favorite` toggles the marker. `/favorites` opens the list. |
| Archive or restore | `/archive` asks for confirmation. `/restore` opens the archive. `/restore <id>` accepts a unique prefix. |
| Carry context into a new session | `/fork [instruction]` asks before sending the host's context attachment and a first prompt. The default asks for a summary. |
| Compact context | `/compact` requires a provider that advertises this command. |
| Inspect the working tree | `/git` lists files and line counts. `/diff [file]` shows uncommitted changes. |
| Review file by file | `/review` opens the first change. Press **← / →** to switch files and **L** for the list. |
| See session edits | `/changes` lists successful edit and write tools in the conversation. Shell edits may only appear in the Git diff. |

On a connected host, text drafts and up to 100 prompt history entries per session are saved locally in plain text under `~/.paseo-tui/sessions/`, grouped by server ID. Attached images stay in memory. Set `PASEO_TUI_NO_HISTORY=1` to skip reading and writing drafts and prompt history. This keeps model preferences, pins and favorites available.

### Preferences and shortcuts

| Action | Shortcut or command |
| --- | --- |
| Customize the interface | **F2** or `/settings` · `/theme auto`, `/theme dark`, or `/theme light` |
| Change language | `/language en` or `/language zh` |
| Browse updates | **Ctrl+N** focuses updates · Use `/notifications on` or `/notifications off` for desktop alerts |
| Help and exit | **F1** or `/help` · **Ctrl+Q** or `/quit` |

Use your terminal's paste shortcut for text. **Ctrl+C** copies selected text first. When idle, it clears the current draft and its attachments. With an empty input, press **Ctrl+C** twice to quit. Clipboard actions in the demo still use your local clipboard.

Before you send the first message, use `/title`, `/model`, `/effort` and `/permission` to set the title, model, reasoning effort and permissions. If you omit the title, the host can derive it from your first message. Press **Tab** to visit an existing session and **Shift+Tab** to return to the draft.

In an existing session, choosing a model from another provider switches providers with your next message. The host must support provider switching. To cancel a pending switch, use `/model` to select the current model again.

When you quit, the terminal shows a random farewell. If the selected session exists on the host, you also get a resume command such as `pcode -r <id>`. The command includes the saved host name if you used one. For a direct `--url` connection, replace `<URL>` with the original address. Demo sessions expire on exit.

<details>
<summary>Custom themes and settings</summary>

Paseo Code saves preferences to `~/.paseo-tui/settings.json`. Set `PASEO_TUI_HOME` to use a different directory. The default theme follows the terminal background and falls back to dark.

Save this Kimi-compatible theme as `~/.paseo-tui/themes/lake.json` and run `/theme lake`.

```json
{"name":"lake","base":"dark","colors":{"primary":"#70bfff","roleUser":"#7bd6cb"}}
```

</details>

## Current limits

- Each window displays one host at a time. Open another terminal to monitor two hosts side by side.
- Models, permissions, tool details, and session controls vary by host and provider. Git review is read-only.
- Desktop alerts are off by default. They can include the session title and depend on terminal or desktop notification support.

<details>
<summary>Development and upstream code</summary>

To install the development version from GitHub, run `npm install -g --allow-git=root github:KevinZonda/paseo-code`. For a local checkout, run the following commands. The final step makes the commands available on your PATH and is optional. Run `npm run build` after editing the source.

```sh
git clone https://github.com/KevinZonda/paseo-code.git
cd paseo-code
npm ci
npm run build
npm start -- --demo
npm link
```

[Kimi Code](https://github.com/MoonshotAI/kimi-code/tree/b506685ad271c87f06a9d42edb4d901675ee0e8b) supplies the terminal UI, editor, themes, and clipboard support. No Kimi account is required.

- [App](src/app.ts) coordinates startup, navigation and shutdown. [Core](src/core/) owns session transitions, target selection, drafts and subscription lifetimes.
- [Paseo](src/paseo/) handles the SDK and host operations. [CLI](src/cli/) handles arguments, saved hosts and streaming output.
- [UI](src/ui/) connects Kimi components to [features](src/features/). To add a local command, update the [command registry](src/core/commands.ts) and its [handler](src/features/commands.ts). Completion and help use the same registry.

| Command | Purpose |
| --- | --- |
| `npm run dev -- --demo` | Run the demo from TypeScript |
| `npm run check` | Check types |
| `npm run pack:release` | Build the npm tarball under `.cache/` without development dependencies or install scripts |
| `npm test` | Test interactions and session updates |
| `npm run test:vendor` | Run selected upstream tests |
| `node --import tsx scripts/smoke.ts` | Render an existing host session without sending a message |
| `npm run sync:kimi` | Verify the pinned source against [the manifest](vendor/kimi.lock.json) |

Keep integration code in [src](src/) and upstream sources in [vendor/kimi](vendor/kimi/). To upgrade Kimi, update the commit and archive checksum in [the sync script](scripts/sync-kimi.mjs), sync, review the diff, and run the tests.

### Releases

To rehearse a release, select **Run workflow** on [Publish](https://github.com/KevinZonda/paseo-code/actions/workflows/publish.yml) and choose `main`. This runs the tests and `npm publish --dry-run` without publishing or creating a GitHub Release.

For a stable release, start with a clean, up-to-date `main`. Use `npm version patch` (or `minor` or `major`), push `main`, then push just the new tag with `git push origin vX.Y.Z`. Replace `vX.Y.Z` with the tag printed by npm. Pushing the tag starts a public release.

CI builds and tests one npm tarball on Linux with Node.js 22.19 and 24. It checks that the package has no platform restrictions and includes the x64 and ARM64 clipboard modules for Linux, macOS and Windows. Only Linux runs the CLI in CI.

The tag must match the package version and point to a commit on `main`. Only the publish job uses npm Trusted Publishing through the GitHub `npm` environment. Once the registry reports the same integrity hash, GitHub attaches that tarball to the release. If the registry is slow, rerun the failed jobs on the same run to reuse the tested artifact.

</details>

## License

Paseo Code is licensed under [GPL-3.0-only](LICENSE). Third-party components retain their licenses, including [Kimi Code (MIT)](vendor/kimi/LICENSE), [pi-tui (MIT)](vendor/kimi/packages/pi-tui/LICENSE), and [Paseo SDK (Apache-2.0)](https://github.com/getpaseo/paseo/blob/main/LICENSE).
