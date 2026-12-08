# Magik Chat

Desktop app that sends one prompt to several AI coding agents at once, shows their answers side by side, and lets another agent verify or merge them.

![Codex, Gemini and Claude answering the same question side by side](docs/screenshots/answers.png)

Magik Chat runs the agent CLIs you already have installed and logged in: Claude Code (`claude`), OpenAI Codex (`codex`), Kimi Code (`kimi`) and Antigravity (`agy`). Each answer comes from a CLI process started in non-interactive mode on your machine, under that CLI's own login and plan. The app itself has no API keys and no server.

Why send one question to several agents:

- Models make different mistakes. When independent answers agree, you can usually move on; where they disagree is the part to check yourself.
- Consolidation hands all answers to one agent, which is asked to write a single answer, keep details only one model mentioned, and point out contradictions and likely hallucinations.
- Verification sends an answer to a different model with a review prompt, so the check doesn't come from the model that wrote it.
- `×N` runs several copies of the same agent, which shows how stable its answer is.
- With a working directory set, every agent reads the same repository, so you can compare how each one understands your code.

## Requirements

- Windows. It has only been run on Windows 11 (see [Limitations](#limitations)).
- Node.js 22.12 or newer, with npm. Electron 44 and the dev tooling require it.
- At least one of these CLIs on your `PATH`, logged in and working on its own:

| Agent | Binary | Last checked with | Notes |
|---|---|---|---|
| Claude Code | `claude` | 2.1.331 | Cost and token usage shown per answer |
| OpenAI Codex | `codex` | 0.171.0 | Token usage shown per answer |
| Kimi Code | `kimi` | 0.34.0 | No per-run effort flag; thinking is set in `~/.kimi/config.toml` |
| Antigravity | `agy` | 1.3.3 | Gemini, Claude and GPT-OSS models through one CLI |

Providers whose binary can't be found are greyed out in the picker.

## Install and run

```bash
git clone https://github.com/mariusz-peplinski/magik-chat.git
cd magik-chat
npm install
npm start
```

`npm start` builds the app and opens it. The other scripts:

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server on port 5173 with hot reload, plus Electron with DevTools in a separate window |
| `npm run build` | Production build into `dist/` (renderer) and `dist-electron/` (main process) |
| `npm run typecheck` | TypeScript check of both processes |
| `npm run dist` | Portable Windows x64 `.exe` in `release/` |

## Usage

1. Pick the agents. `+ Agent` opens a picker with providers on the left and models on the right. If the provider has effort levels, choose one before clicking the model (`auto` keeps the CLI's default). Each chip in the roster has its own effort selector and a `− N +` stepper for up to six copies. `One of each` adds the first model of every installed provider that isn't in the roster yet.

   ![The roster picker with Codex selected](docs/screenshots/roster-picker.png)

2. Choose a tool mode above the prompt box. `Read-only + web` lets agents read files in the working directory but not change anything. `Full access` turns off the CLIs' permission prompts, so agents can edit files and run commands. Use it only in a directory you can afford to have changed.
3. Set the working directory in `Dir` or with the folder button next to it. Every agent starts there, so questions about a repository work. Empty means your home directory.
4. Send with Enter (Shift+Enter adds a new line). Each agent gets a card with a live timer and the last line of its output. When the CLI exits, the card shows the answer, the run time, and tokens and cost where the CLI reports them. `Cancel` on a card, or `Stop all`, kills the process tree.
5. Use the answers. Finished cards have `Copy`, `Save` (kept in the `Saved` list), `Verify`, and `Use as context`, which pins the answer at the top of a new thread. When every card in a group has finished, a `Consolidate N answers` button appears under the group.

`Thread context` sends earlier turns along with a new prompt. Each agent gets the earlier questions and its own earlier answers, never another agent's, up to 6 exchanges and 16,000 characters by default (both set in Settings). Older turns are dropped first. `+ Thread` starts a fresh context.

## How verification and merging work

Both are started by hand on finished answers. Each starts a new group of cards, sent without thread history, and those cards work like any other answer.

- `Verify` sends one answer to the agents you pick (the current roster by default) with the verify prompt from Settings, the name of the agent that wrote the answer, and an optional focus such as "check the code examples actually compile".
- `Consolidate` sends the question and every answer in the group that has text, each under its agent's name, to one agent you choose. The default template asks for a single answer that includes points only some models made and calls out outliers, contradictions and likely hallucinations. You can edit the template for one run, or permanently in Settings with the `{question}` and `{answers}` placeholders, and add a focus line.

![Codex merging the three answers above into one](docs/screenshots/consolidated.png)

In this run the merged answer adds that a merge can fast-forward, which none of the three source answers mentioned.

## How the CLIs are called

The flags are built in `buildCommand` in `electron/agents.ts`. When a CLI changes its interface, that is the place to fix it.

| CLI | Read-only + web | Full access | Effort |
|---|---|---|---|
| `claude` | `-p --output-format json --no-session-persistence --allowedTools Read,Glob,Grep,WebSearch,WebFetch`, plus `--safe-mode` unless turned off in Settings | `--dangerously-skip-permissions` instead of `--allowedTools` | `--effort low` to `max` |
| `codex` | `exec - --skip-git-repo-check --color never --ephemeral -s read-only` | `--dangerously-bypass-approvals-and-sandbox` instead of `-s read-only` | `-c model_reasoning_effort="..."` |
| `kimi` | `-p <prompt> --output-format stream-json`, with a read-only instruction put in front of the prompt | the same, without the instruction | none |
| `agy` | `-p <prompt> --output-format text --add-dir <cwd> --dangerously-skip-permissions --mode plan` | the same, without `--mode plan` | `--effort low/medium/high` for base Gemini models (default `medium`) |

The model is passed with `--model` (`-m` for Codex and Kimi).

- Claude and Codex read the prompt from stdin. Kimi and Antigravity take it as an argument, which limits it to 30,000 characters on Windows.
- Nothing runs through a shell. On Windows, npm's `.cmd` shims are resolved to the underlying `node <script>.js` or `.exe`, so quotes and newlines in a prompt reach the CLI unchanged.
- `Run Claude in safe mode` (Settings, on by default) passes `--safe-mode`, which skips your CLAUDE.md, hooks, MCP servers and skills. Claude then reviews as a neutral model and uses fewer tokens. Claude Code's own user settings still apply. Turn safe mode off when you want Claude to use your project setup.

## Configuration

Everything is stored as JSON in `~/.magik-chat/`:

| File | Contents |
|---|---|
| `settings.json` | Verify and consolidation prompts, context limits, run timeout (default 900 s, 0 means none), Claude safe mode, model list overrides |
| `ui-state.json` | Roster, working directory, tool mode, thread-context toggle |
| `history.json` | The chat: last 600 messages, progress logs cut to 4 KB each |
| `saved-messages.json` | The `Saved` list |

The built-in model lists are in `shared/catalog.ts`. To change them without editing code, paste JSON keyed by provider into Settings. A list replaces the built-in one for that provider, and each `key` is passed as-is to the CLI's model flag:

```json
{ "codex": [{ "key": "gpt-6-astra", "name": "GPT-6 Astra" }, { "key": "gpt-5.6-luna", "name": "GPT-5.6 Luna" }] }
```

## Development

```
electron/   main process: window and IPC (main.ts), CLI detection and spawning (agents.ts), JSON storage (store.ts)
shared/     types and the provider/model catalog used by both processes
src/        React renderer: App.tsx, components/, lib/chat.ts, styles.css
```

Run `npm run typecheck && npm run build` before committing. There is no automated test suite. [CLAUDE.md](CLAUDE.md) has the architecture notes, conventions and a manual test checklist. It is written for coding agents and works as a contributor guide too.

To add a provider, add a `ProviderDef` to `PROVIDERS` in `shared/catalog.ts`, a `case` in `buildCommand`, and a branch in `finalize` if its stdout needs parsing. Run the CLI by hand in both modes first to find the right flags.

## Troubleshooting

- A provider shows "not installed": its binary isn't on the `PATH` the app started with. Check with `where <bin>` in a new terminal, then restart the app.
- A card stays on `Starting…`: open `Progress log` on the card to see the CLI's stderr. Runs are killed after the timeout set in Settings.
- A model is rejected, for example Codex saying a model "is not supported when using Codex with a ChatGPT account": which models work depends on the CLI version and your plan. Pick another one or override the list in Settings.
- Antigravity says a model "conflicts with --effort": the key already ends in `-low`, `-medium` or `-high`. Use the base key and set the effort in the app.
- "Prompt too long" for Kimi or Antigravity: lower the context limits in Settings or start a new thread.
- `npm run dev` stops with "Port 5173 is already in use": free the port. The dev server uses a fixed port so Electron always loads the right page.

## Limitations

- Only run on Windows 11. The code has macOS and Linux branches (`which` instead of `where`, a plain kill instead of `taskkill`), but they have never been run, and `npm run dist` only produces a Windows build.
- Answers are not streamed. A card shows the last output line while the CLI runs and the full answer when it exits.
- Kimi's read-only mode is only an instruction in the prompt. Antigravity always runs with `--dangerously-skip-permissions`, because its headless mode refuses every tool otherwise; in read-only mode it relies on `--mode plan`.
- The built-in model lists date from September 2026 and will go stale.
- Every agent in the roster is a separate run on your own subscription or API quota.
- No automated tests.

## License

MIT. See [LICENSE](LICENSE).
