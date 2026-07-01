# Obsidian Local Agent

A local-first AI agent for Obsidian that can chat and operate on your notes via
tool calling. It works with any OpenAI-compatible endpoint (Ollama, LM Studio,
llama.cpp server, or a hosted OpenAI-compatible API).

The agent behavior is inspired by agentic Hermes-style models: a tool-calling
loop that decides when to read, create, update, append to, or search your notes,
and streams its replies back to a sidebar chat.

## Features

- Sidebar chat view with streaming token output.
- Configurable OpenAI-compatible backend (base URL, API key, model name).
- Tool calling against your vault:
  - `read_note` - read a note by path
  - `create_note` - create a new note
  - `update_note` - overwrite an existing note
  - `append_to_note` - append text to a note
  - `search_notes` - substring search across markdown files (returns snippets)
  - `list_notes` - list entries under a folder
- Iteration cap to prevent runaway tool loops.
- Stop button to abort an in-flight run.

## Requirements

- Obsidian 1.4.0 or newer (desktop).
- An OpenAI-compatible model server that supports the `tools` field in
  `/v1/chat/completions` and (optionally) SSE streaming. Examples:
  - Ollama: `http://localhost:11434/v1` (e.g. `ollama run hermes`)
  - LM Studio: `http://localhost:1234/v1`
  - llama.cpp server: `http://localhost:8080/v1`

## Build

```bash
npm install
npm run build
```

This produces `main.js`. For development with auto-rebuild:

```bash
npm run dev
```

## Install into Obsidian

1. Build the plugin (above).
2. Create a folder in your vault, e.g.
   `<vault>/.obsidian/plugins/obsidian-local-agent/`.
3. Copy `main.js`, `manifest.json`, and `styles.css` into that folder.
4. In Obsidian: Settings -> Community plugins -> reload, then enable
   "Local Agent".
5. Open Settings -> Local Agent and configure the API Base URL, API key
   (optional for local servers), and model name.
6. Click the agent icon in the ribbon, or run the "Open Local Agent chat"
   command.

## Configuration notes

- The default base URL is `http://localhost:11434/v1` (Ollama). Change it in
  settings to point at your server.
- For Hermes-style models, set the model name to whatever your server exposes
  (e.g. `hermes`, `nous-hermes2`, `Hermes-3-Llama-3.1-8B`).
- If your server does not support SSE streaming, disable "Stream Response" in
  settings; the plugin will fall back to a single buffered completion per round.
- Tool calls require a model that emits OpenAI-style `tool_calls`. If the model
  only produces text, the agent will still chat but cannot edit notes.

## Project structure

```
manifest.json          Plugin manifest for Obsidian
package.json           Build scripts and dev dependencies
esbuild.config.mjs     Bundler config
tsconfig.json          TypeScript config
styles.css             Chat view styles
src/
  main.ts              Plugin entry: registers view, ribbon, commands, settings
  settings.ts          Settings tab
  types.ts             Shared types and defaults
  tools.ts             Tool definitions and vault operation execution
  agent.ts             Agent loop, streaming, tool-call orchestration
  chat-view.ts         Sidebar chat UI
```
