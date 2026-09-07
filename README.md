# Magik Chat

Desktop chat that fans one prompt out to several local CLI coding agents at once and lets you compare, verify and consolidate their answers. No cloud API keys: it spawns the CLIs you already have installed and logged in (`claude`, `codex`, `kimi`, `agy`, `copilot`, `opencode`) in non-interactive mode.

Typical use: ask a question or describe a finished task, get answers from three or four different models (or three copies of the same one) side by side, then have another agent verify the best answer or merge them into one.

## Requirements

- Node.js 20+ and npm.
- At least one of these CLIs on your `PATH`, already authenticated:

| Provider | Binary | Tested with | Notes |
|---|---|---|---|
| Claude Code | `claude` | 2.1.263 | Cost and token usage shown per answer |
| OpenAI Codex | `codex` | 0.153.4 | Token usage shown per answer |
| Kimi Code | `kimi` | 0.34.0 | No per-run effort flag; thinking set in `~/.kimi/config.toml` |
| Antigravity | `agy` | 1.1.27 | Gemini, Claude and GPT-OSS models via one CLI |
| GitHub Copilot | `copilot` | 0.0.399 | Model availability depends on your plan; keep the CLI updated |
| OpenCode | `opencode` | 1.17.6 | Needs `opencode auth` for at least one provider |

Providers that are not installed show up greyed out in the picker.

## Quick start

```bash
npm install
npm run dev      # Vite dev server + Electron with devtools
npm run build    # production build into dist/ and dist-electron/
npm start        # build and run the packaged renderer
npm run dist     # portable Windows x64 build into release/
```

## Using it

1. **Build a roster** with `+ Agent`. The picker is two-level: provider on the left, model on the right. For providers that support it, pick a reasoning effort first (`auto` leaves the CLI default). Each chip has a `×N` stepper to run several copies of the same agent, and its own effort selector. `⚡ One of each` adds every installed provider with its first model.
2. **Choose the tool mode** in the composer:
   - `Read-only + web`: agents may read files in the working directory and search the web, but not edit or run things.
   - `Full access`: agents may edit files and run commands without asking. Use it only in a directory you can afford to have changed.
3. **Set the working directory** (`Dir` field or the `…` folder picker). Every agent starts there, so "look at this repo" prompts work. Defaults to your home directory.
4. **Type and press Enter** (`Shift+Enter` for a newline). Every roster agent answers in its own card with elapsed time, and afterwards tokens/cost where the CLI reports them.
5. On any finished answer: **Copy**, **Save** (kept in the `Saved` list across sessions), **Verify** (send the answer to one or more other agents with the verify prompt from Settings, plus an optional focus), or **Use as context** (pin it and start a new thread on top of it).
6. When a whole group has finished, **Consolidate N answers** asks one agent to merge them, using the consolidation template from Settings.

`Thread context` sends the previous turns of the current thread along with a new prompt. Context is per agent: each agent sees the questions and *its own* earlier answers, capped by the two limits in Settings (default 6 exchanges / 16 000 characters). `+ Thread` draws a divider so nothing before it is sent. Pinned context always goes first and is never trimmed away.

## How agents are invoked

The prompt goes to stdin where the CLI allows it (Claude, Codex) and on the command line otherwise (limited to 30 000 characters on Windows). Exact flags, for reference and for adjusting when a CLI changes:

| Provider | Read-only + web | Full access | Effort |
|---|---|---|---|
| claude | `-p --output-format json --no-session-persistence --allowedTools Read,Glob,Grep,WebSearch,WebFetch` (+ `--safe-mode` unless disabled in Settings) | `--dangerously-skip-permissions` | `--effort low…max` |
| codex | `exec - --skip-git-repo-check --color never --ephemeral -s read-only` | `--dangerously-bypass-approvals-and-sandbox` | `-c model_reasoning_effort="…"` |
| kimi | `-p <prompt> --output-format stream-json` with a read-only instruction prepended to the prompt (`-p` cannot be combined with `--plan`) | same, without the instruction | none |
| agy | `-p <prompt> --output-format text --add-dir <cwd> --dangerously-skip-permissions --mode plan` | without `--mode plan` | `--effort low/medium/high` (Gemini bases default to medium) |
| copilot | `-p <prompt> -s --allow-all-tools --allow-all-urls --no-ask-user --deny-tool write --deny-tool shell` | `--allow-all-paths` | none |
| opencode | `run --dir <cwd> --agent plan` | `--dangerously-skip-permissions` | `--variant` |

Web search is on by default in Claude, Codex, Kimi and Antigravity. Read-only is enforced by the CLI for Claude, Codex, Antigravity, Copilot and OpenCode; for Kimi it is only a prompt-level instruction.

`Run Claude in safe mode` (Settings, on by default) runs Claude without your CLAUDE.md, hooks, MCP servers and skills. That keeps it a neutral verifier and saves tokens; turn it off when you want Claude to use your project setup.

## Settings and data

Everything lives in `~/.magik-chat/`:

- `settings.json`: verify/consolidation prompts, context limits, run timeout (default 15 min), Claude safe mode, model catalog overrides.
- `ui-state.json`: roster, working directory, tool mode, context toggle.
- `history.json`: the chat (last 600 messages, progress logs trimmed).
- `saved-messages.json`: the Saved list.

**Model catalog overrides** let you add or rename models without touching code. In Settings, paste JSON keyed by provider with `{key, name}` entries; the key is passed verbatim to the CLI's model flag:

```json
{ "codex": [{ "key": "gpt-6-astra", "name": "GPT-6 Astra" }, { "key": "gpt-5.5", "name": "GPT-5.5" }] }
```

## Project layout

```
electron/   main process: window, IPC, process spawning (agents.ts), JSON persistence (store.ts)
shared/     types and the provider/model catalog used by both processes
src/        React renderer: App.tsx orchestration, components/, lib/chat.ts helpers, styles.css
```

See `CLAUDE.md` for architecture notes and conventions.

## Troubleshooting

- **A provider shows "not installed"**: the binary is not on the `PATH` the app was started with. Check with `where <bin>` / `which <bin>` in a fresh shell, then restart the app.
- **Copilot answers "model is not supported"**: the CLI is out of date or the model is not in your plan; run `copilot update` and pick another model.
- **OpenCode answers with 401 / Invalid API key**: configure a provider with `opencode auth login`, then run `opencode models` to see valid `provider/model` keys.
- **Antigravity says "conflicts with --effort"**: the model key already ends with `-low/-medium/-high`; use the base key (for example `gemini-3.8-flash`) and pick the effort in the app.
- **An agent sits on "Starting…"**: expand `Progress log` on the card to see its stderr. Runs are killed after the timeout in Settings; `Stop all` kills every running process tree.
- **Prompt too long**: Kimi, Antigravity, Copilot and OpenCode receive the prompt as a command-line argument. Lower the context limits in Settings or start a new thread.
- **`npm run dev` hangs on wait-on**: port 5173 is taken; the dev server uses a strict port so that Electron always connects to the right one.
