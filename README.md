# Magik Chat

A minimal Electron + React + TypeScript chat GUI for local CLI LLM agents.

Instead of connecting to cloud APIs, Magik Chat spawns the CLI tools you already have installed (`kimi`, `claude`, `codex`, `gemini`) in non-interactive mode and streams their output back into a clean chat interface.

## Prerequisites

Make sure these CLI tools are installed and available in your PATH:

- **Kimi** — `kimi -p "prompt"` ([docs](https://moonshotai.github.io/kimi-cli/en/reference/kimi-command.html))
- **Claude Code** — `claude -p "prompt"` ([docs](https://institute.sfeir.com/en/claude-code/claude-code-headless-mode-and-ci-cd/cheatsheet/))
- **OpenAI Codex** — `codex exec "prompt"` ([docs](https://developers.openai.com/codex/noninteractive))
- **Gemini CLI** — `gemini -p "prompt"` ([docs](https://geminicli.com/docs/cli/cli-reference/))

## Quick Start

```bash
# Install dependencies
npm install

# Development mode (starts Vite dev server + Electron)
npm run dev

# Production build
npm run build

# Start the built app
npm start
```

## How it works

1. **Select an agent** in the top bar (Kimi / Claude / Codex / Gemini).
2. **Optionally set a working directory** — the CLI tool will run from that folder (defaults to your home directory).
3. **Type a message and hit Send** (or press Enter).
4. Magik Chat spawns the corresponding CLI process, captures **stdout** as the agent response, and **stderr** as progress/logs.
5. Responses stream in real-time. You can expand "stderr / progress" on any message to see what the agent is doing under the hood.
6. Click **Cancel** while a message is pending to kill the process.

## Project Structure

```
magik-chat/
├── electron/
│   ├── main.ts      # Electron main process (spawns CLI agents)
│   └── preload.ts   # Secure IPC bridge
├── src/
│   ├── App.tsx      # React chat UI
│   ├── main.tsx     # React entry point
│   └── index.css    # Dark theme styles
├── package.json
├── tsconfig.json
├── tsconfig.electron.json
└── vite.config.ts
```

## Troubleshooting

- **"Command not found"** — Make sure the CLI tool is installed globally and is in your system PATH.
- **Codex hangs** — Codex waits for stdin EOF when spawned in a pipe. Magik Chat handles this by ignoring stdin (`stdio: ['ignore', 'pipe', 'pipe']`), but if you still see hangs, try running `codex exec "prompt" < NUL` manually to verify your installation.
- **Working directory matters** — Agents like Claude Code and Kimi inspect the current folder context. If you want them to look at a specific project, set the Working Dir input to that project's root.
