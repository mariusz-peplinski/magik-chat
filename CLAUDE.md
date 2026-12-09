# CLAUDE.md

Guide for AI coding agents working in this repository.

## What this is

Magik Chat is an Electron + React desktop app that fans one prompt out to several locally installed CLI coding agents (`claude`, `codex`, `kimi`, `agy`), shows the answers side by side, and lets the user verify one answer with other agents or consolidate a group of answers into one. There is no server and no cloud API usage of its own; every answer comes from spawning a CLI in non-interactive mode.

Main use case: cross-checking an answer or a completed task between different models.

## Commands

```bash
npm install
npm run typecheck        # tsc for renderer (tsconfig.json) and main (tsconfig.electron.json)
npm run build            # vite build -> dist/, tsc -> dist-electron/
npm run dev              # vite on :5173 (strict port) + electron . --dev with devtools
npm start                # build, then run the built app
npm run dist             # electron-builder, portable win x64 -> release/
```

Always run `npm run typecheck && npm run build` before finishing a change. There is no automated test suite; verification is manual (see below).

## Layout

```
electron/main.ts        BrowserWindow, navigation guards, IPC handlers (thin wiring only)
electron/agents.ts      resolving CLIs on PATH, building per-provider argv, spawning, parsing output, cancel/timeout
electron/store.ts       atomic JSON persistence under ~/.magik-chat/
electron/preload.ts     contextBridge exposing ElectronAPI (typed in shared/types.ts)
shared/types.ts         all types crossing the IPC boundary + Settings/UiState/Message
shared/catalog.ts       PROVIDERS (provider -> models, efforts, notes), DEFAULT_SETTINGS, catalog helpers
src/App.tsx             state, fan-out, verify/consolidate orchestration, persistence, layout
src/components/         Roster (chips + two-level picker), MessageCard, Modals (Saved/Settings/Verify/Consolidate)
src/lib/chat.ts         ids, markdown rendering (sanitised), per-agent history building, grouping, formatting
src/styles.css          app layout on top of magik-design-system (mc-* classes, tokens only, no colours)
dev/                    dev-server only: preload mock (mock-electron-api.ts) and sample conversations
vite.config.mts         React plugin + CSP injection (strict in build, relaxed for HMR in dev) + dev mock
```

**Styling** comes from the Magik Design System (`magik-design-system`, a GitHub dependency pinned to a release tag): `src/main.tsx` imports `magik-design-system/dist/magik.css` (the flat bundle: fonts, `--mg-*` tokens, `.mg-*` components) and `magik-design-system` (magik.js, which defines `window.Magik`; the package's `types/magik.d.ts` types it); `index.html` has `class="mg"`. The UI is built from library components: roster `mg-chip` (missing CLI: `aria-disabled="true"`) with an `mg-stepper--xs mg-stepper--narrow` whose `mg-stepper__unit` prefix shows `×N`; the agent picker is a library `.mg-menu` with a split list (`mg-menu__list--split`, providers as `role="option"` items with `aria-selected` in a `data-mg-keep-open` listbox, `mg-menu__hint` for "not installed", effort `mg-seg--sm`, models with `mg-count--plain` keys); answer `mg-card` with an `mg-tag--inline` provider title, `mg-card__meta--mono` stats, `mg-prose mg-prose--dense` and an `mg-disclosure` progress log; `mg-msg--user` prompts; `mg-composer` with an `mg-seg--xs` tool mode; `mg-dialog--md/--lg`; `mg-input--mono` for the catalog JSON. magik.js opens, closes and places the picker (outside click, Escape, a chosen model, focus leaving the list; arrow keys move through items, Tab also reaches the effort switch, whose arrows stay with it; the list is kept inside the window or the dialog body; once open it keeps its top-left corner, so a provider with more models grows the list downward, over its button if it opened upward, and the rows never slide under the pointer, which matters because hovering a provider selects it; only a window resize places it afresh; `data-mg-opened="up|down"` says which way it opened): React renders its list with constant `hidden` and `aria-expanded="false"` and must not turn them into state. Dialogs: magik.js focuses `[data-mg-autofocus]`, else the first text field (selects and number fields are skipped), else the Close button, and scrolls the body only when that field's first line is out of view. Verify and Consolidate focus their optional "Additional focus" textarea at the bottom (Consolidate marks it because its first text field is the template) and open at the top anyway (`Modal`'s `scrollStart`, i.e. `data-mg-scroll="start"`), so what runs on which agents stays in view in a short window; typing scrolls the field in. Keep `src/styles.css` to layout: the picker only sets `--mg-menu-split-w` and pads the effort control and the provider note. React sets radio `checked` as a property, so after a store-driven change call `window.Magik?.refresh(el)` to move a segment's sliding indicator. No literal colours, no shadows or gradients; the accent is only for focus and the `^` caret. Its docs live in the package's `AGENTS.md`. To upgrade: `npm i git+https://github.com/mariusz-peplinski/magik-design-system.git#<tag>`. npm may record the spec as `github:…` and a `git+ssh://` `resolved` URL in package-lock.json; either form is fine, `npm ci` downloads over HTTPS (codeload tarball) with either URL.

**Renderer without Electron:** `npx vite` and open http://localhost:5173 in a browser. The Vite plugin injects `dev/mock-electron-api.ts` (serve only, never in `vite build`), which fakes the preload API with in-memory data: `?scenario=empty|answers|consolidated|thread|errors|load-error`, `&saved=1`, `&missing=kimi,agy`, `&hold=1` (runs never finish), `&theme=light`. Sends get a canned reply after a few seconds.

`tsconfig.electron.json` has `rootDir: "."` so `shared/` compiles into `dist-electron/shared/`; the main entry is therefore `dist-electron/electron/main.js`.

## Data flow

1. Renderer builds one `SendRequest` per agent copy (`fanOut` in App.tsx): prompt (+ per-agent history when `Thread context` is on), cwd, tool mode, effort.
2. `send-prompt` IPC -> `runAgent` in agents.ts builds the argv for the provider, spawns it (no shell), streams `agent-chunk` events (`stderr` text to append, `tick` = latest stdout line for the live ticker), then one `agent-done` with the parsed final content and stats, or `agent-error`.
3. Messages are grouped by `groupId` (user prompt + N answers) in `groupMessages`; a group of finished answers gets a Consolidate button.
4. Verify and Consolidate are just new groups with `kind: 'verify' | 'consolidate'` and a generated prompt; they never include chat history.

## Conventions and gotchas

- **Provider invocation lives only in `buildCommand`** (agents.ts). Flags were verified against the CLI versions listed in README.md; when a CLI changes, fix it there and update the README table.
- **Never spawn through a shell.** On Windows, npm installs `.cmd` shims; `resolveBin` unwraps them to `node <pkg>/bin/x.js` or the packaged `.exe` so prompts with quotes/newlines survive. The regex requires a `node_modules\` target on purpose (the shim also mentions `node.exe`).
- **Prompt transport:** Claude and Codex get the prompt on stdin. Kimi and Antigravity need it as an argument (`argvPrompt: true` in the catalog), which caps it at 30 000 characters; `runAgent` rejects longer prompts with a clear error.
- **Read-only mode** is enforced by CLI flags for every provider except Kimi (`-p` cannot be combined with `--plan`/`-y`), where a constraint sentence is prepended to the prompt. Keep the composer tooltip and README honest if this changes.
- **Antigravity:** headless mode denies every permission prompt unless `--dangerously-skip-permissions` is set; `--mode plan` makes writes into plan artifacts. Base Gemini keys (`gemini-3.8-flash`) require `--effort`; keys with a `-low/-medium/-high` suffix must not get one.
- **Kimi output** is parsed from `--output-format stream-json` (assistant lines); plain text mode prefixes bullets and echoes to stderr.
- **Claude** runs with `--output-format json` (gives `total_cost_usd` and usage) and `--safe-mode` by default so it acts as a neutral verifier without the user's CLAUDE.md/hooks/MCP.
- **Cancellation:** `cancelAgent` marks the id and kills the process tree (`taskkill /T /F` on Windows); the subsequent `close` event is swallowed so the renderer's "Cancelled" state is not overwritten. Timeouts reuse the same path.
- **Renderer security:** the built page has a strict CSP (`script-src 'self'`), markdown is rendered with raw HTML escaped and only http(s)/mailto links allowed, and `main.ts` blocks in-app navigation (links open in the OS browser). Do not weaken these to "fix" a rendering issue.
- **Performance:** `MessageCard` is memoised and renders markdown via `useMemo`; the 1 s ticker is only passed to pending cards; `patch` in App.tsx bails out when nothing changed. Keep new per-chunk work out of the render path.
- **History/context:** `buildHistory` pairs each question with *this agent's* own answer, keeps pinned context first, and trims by turns then characters. Context is intentionally per agent so models do not see each other's answers unless the user pins one.
- **Persistence:** everything is JSON under `~/.magik-chat/` via `store.ts` (atomic rename writes). Settings are merged over `DEFAULT_SETTINGS`, so adding a setting only needs a default in `shared/catalog.ts` plus a field in the Settings modal. History is trimmed before saving (last 600 messages, stderr tails).
- Style: TypeScript strict, 2-space indent, single quotes, semicolons, functional React with hooks, no state library. Keep comments for the non-obvious (why, not what).

## Adding a provider or model

- Model only: add `{ key, name }` to the provider in `shared/catalog.ts` (key = what the CLI's model flag accepts). Users can also override lists in Settings.
- New provider: add a `ProviderDef` to `PROVIDERS` (key, name, bin, `color` as a Magik tag colour name such as `'orange'`, models, `efforts` if the CLI has a per-run flag, `argvPrompt` if the prompt must go on the command line, `note` for caveats), then a `case` in `buildCommand` and, if the CLI's stdout needs parsing, a branch in `finalize`. Probe the CLI first: run it by hand with a trivial prompt in read-only and full mode, and check how it reports tokens.

## Manual verification checklist

Launch with `npx electron . --remote-debugging-port=9333` after `npm run build` (or `npm run dev`) and check:

1. Picker lists providers with installed/not-installed state; adding a model creates a chip; effort selection on chip and in picker shows up in the card title as `(effort)`.
2. Send one prompt to at least two providers with the working directory set to this repo: both answer, cards show duration and (Claude/Codex) tokens.
3. Cancel one running card: it stays "Cancelled" after the process exits.
4. Verify one answer with another agent; Consolidate a finished group.
5. Restart the app: roster, cwd, mode and history come back.
