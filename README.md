# Scaler Clone Agent

A conversational CLI agent — Cursor/Windsurf-style — that chats in the terminal and, when asked, generates a multi-file webpage loosely inspired by the Scaler Academy site (header + hero + footer, navy/orange palette, real interactive JS). Built on Google Gemini's structured output.

> _screenshot: place a `docs/demo.gif` here once recorded._

---

## Features

- **Conversational REPL** with persistent chat history, `/clear`, `/exit`.
- **Strict 5-step JSON agent loop** — `START → THINK → TOOL → OBSERVE → OUTPUT` — enforced by Gemini's `responseSchema`, not by prompt-only tricks.
- **6 sandboxed tools**: web fetching, shell execution with a denylist, and four filesystem ops with path-traversal protection.
- **Hard caps & retries**: 25 iterations max, 3 invalid-JSON retries, exponential backoff on Gemini errors.
- **Tested safety logic** — `node --test` covers the path-traversal and command denylist rules.
- **Generated landing page** matches the assignment brief: original copy, navy + orange palette, real JS behavior (mobile nav, smooth scroll, animated stats, or sticky header).

---

## Architecture

```
┌──────────────────┐    user input     ┌────────────────────┐
│   REPL           │ ─────────────────▶│   Agent.run()      │
│   src/index.js   │                   │   src/agent.js     │
└──────────────────┘                   └─────────┬──────────┘
                                                 │
                              structured JSON    │   tool result
                              (responseSchema)   │   ([OBSERVATION])
                                                 ▼
                                       ┌──────────────────┐
                                       │  Gemini API      │
                                       │  @google/genai   │
                                       └─────────┬────────┘
                                                 │
                                          step="TOOL"
                                                 │
                                                 ▼
                                       ┌──────────────────┐
                                       │  Tool registry   │
                                       │  src/tools/*     │
                                       │                  │
                                       │  fetchUrl        │
                                       │  executeCommand  │
                                       │  writeFile       │
                                       │  readFile        │
                                       │  createDirectory │
                                       │  listDirectory   │
                                       └──────────────────┘
```

---

## Setup

```bash
git clone <this-repo>
cd AI_Agent_CLI
npm install

cp .env.example .env       # on Windows: copy .env.example .env
# open .env and paste your Gemini key
# get one at https://aistudio.google.com/app/apikey

npm start
```

Optional: override the model with `GEMINI_MODEL=gemini-2.5-pro` in `.env`. Default is `gemini-2.5-flash`.

---

## Try these prompts

The headline assignment prompt:

> **Clone the Scaler Academy website into a folder called `scaler_clone` with a header, hero section, and footer using HTML, CSS, and JS.**

Other things to try:

- _What's in the current directory?_
- _Create a folder `landing` with a simple `index.html` that says hello._
- _Fetch https://example.com and tell me what's on the page._
- _Read `package.json` and tell me what scripts are defined._

After the Scaler clone runs, open `scaler_clone/index.html` in a browser.

---

## How the loop works

Every model turn emits exactly one JSON object:

```json
{
  "step":      "START | THINK | TOOL | OBSERVE | OUTPUT",
  "content":   "string",
  "tool_name": "string (only when step=TOOL)",
  "tool_args": "object (only when step=TOOL)"
}
```

1. **START** — agent restates the user's intent.
2. **THINK** (≥ 2×) — agent plans, considers edge cases, picks a tool.
3. **TOOL** — agent emits a tool call. The runtime executes it.
4. **OBSERVE** — runtime injects the tool result back as a `user`-role message prefixed `[OBSERVATION]` (Gemini has no `developer` role).
5. **OUTPUT** — agent emits the final user-facing answer; the loop terminates.

Hard cap: 25 iterations per user request. If the model returns invalid JSON, the runtime asks it to re-emit (3 retries max). Tool-loop messages are merged back into chat history so follow-up prompts have full context.

---

## Tool reference

| Tool              | Args                            | Notes                                                                 |
| ----------------- | ------------------------------- | --------------------------------------------------------------------- |
| `fetchUrl`        | `{ url, mode? }`                | `mode`: `"html"` raw or `"text"` extracted (cheerio). 20k char cap.   |
| `executeCommand`  | `{ cmd }`                       | 30s timeout, runs in cwd, denylisted patterns refused.                |
| `writeFile`       | `{ path, content }`             | UTF-8. Creates parent dirs. Path-traversal blocked.                   |
| `readFile`        | `{ path }`                      | UTF-8. Path-traversal blocked.                                        |
| `createDirectory` | `{ path }`                      | `mkdir -p` semantics under cwd.                                       |
| `listDirectory`   | `{ path? }`                     | Returns `{ name, type: "file"\|"dir" }[]`. Defaults to `.`.           |

All tools return JSON-serializable values. Errors are returned as `{ error: "..." }` so the agent can recover instead of crashing the loop.

---

## Tests

```bash
npm test
```

Covers path-traversal refusal, command denylist patterns, and tool-arg validation. 15 cases.

---

## Known limitations

- Gemini occasionally drifts from the JSON schema on long traces. The runtime catches this and asks for a re-emit, but you may see retries in the logs.
- The 20k-char fetch truncation can cut off long pages mid-section — fine for inspiration, not for full mirroring.
- Generated CSS targets modern evergreen browsers only (Grid, custom properties, `:has`) — no IE/legacy fallbacks.
- `executeCommand` shells out via `cmd.exe` on Windows / `sh` on Unix; commands must be portable if you want them to work cross-platform.
- Single-process, synchronous REPL — no concurrent requests.

---

## Project layout

```
.
├── package.json
├── .env.example
├── .gitignore
├── README.md
├── src/
│   ├── index.js          # CLI entry: REPL loop
│   ├── agent.js          # Gemini client + agent loop
│   ├── systemPrompt.js   # exports the system prompt string
│   └── tools/
│       ├── index.js      # tool registry + arg validator
│       ├── fetchUrl.js
│       ├── executeCommand.js
│       └── fs.js         # writeFile, readFile, createDirectory, listDirectory
├── tests/
│   └── safety.test.js
└── examples/
    └── sample-session.md # transcript of a real run
```

---

## License

MIT.
