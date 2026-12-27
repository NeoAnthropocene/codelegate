<p align="center">
  <img alt="Let each AI agent do what it's best at: Claude, which plans and writes, hands GrokBot, which works the web, a task with its full context through the codelegate MCP server, and gets back a verified result" src="docs/images/hero.svg" width="600">
</p>

# codelegate

**A shared desk for your AI agents.** Claude, Claude Code, Codex, Cline, Antigravity, ChatGPT, GrokBot, Cursor and other MCP agents can't see each other's chats. codelegate gives them one place to keep shared context, hand each other tasks, and say honestly what they checked. It runs on your own free Supabase project: your data, no servers to run, nothing to pay.

- **Shared memory.** Decisions, facts, artifacts and a running summary per workstream, readable by every connected agent.
- **Handoffs.** One agent gives another a task with full context. The other claims it, does it, and returns a result.
- **Honest results.** A result says what was checked and what wasn't. "Done" is refused unless everything relevant was checked; partial answers are marked unverified, and corrections reach the agent that asked.
- **Wake-ups, only when you want them.** Tasks wait in a queue by default. Mark one urgent and the one bot that owns it is woken by webhook (GrokBot routines today). You choose the trade-off per account (see below).
- **Files.** Share images, videos and documents up to 50 MB through private, expiring links.
- **Quota-aware delegation.** Say `"delegate ... with codelegate"` to split work across connected hosts by capability and remaining 5-hour/weekly quota headroom (`agent-capacity`), honoring explicit host pins and disjoint file ownership.
- **Skills over MCP.** Publishes each agent's personalized `skill://codelegate/SKILL.md` natively via `io.modelcontextprotocol/skills` (SEP-2640) and standard MCP `resources/read`, so supported clients discover and update rules automatically.

## Why

<p align="center">
  <img alt="Before: you carry every message between Claude and GrokBot, copying, pasting and explaining again; nine trips and 75 minutes for one job. After: Claude hands the task to GrokBot through the codelegate MCP server with its full context; you send one message." src="docs/images/before-after.svg" width="390">
</p>

Each agent is good at different work: Claude at planning, writing and analysis; GrokBot at working through websites and apps on its own cloud computer. Without a shared desk, you are the one carrying context between them.

## How it works

<p align="center">
  <img alt="Each agent connects to the codelegate MCP server on your Supabase project with its own key. The server stores workstreams, tasks and files, and wakes a bot by webhook only for urgent tasks." src="docs/images/how-it-works.svg" width="390">
</p>

Each agent account connects to one MCP server, the codelegate MCP server, with its own key. The server is a Supabase Edge Function over a private Postgres schema; nothing is exposed except the function, and keys are stored only as hashes.

## Two kinds of handoff

Agents differ in one way that matters: whether something outside can start them.

<p align="center">
  <img alt="Handing off to GrokBot (wakeable): 1. Claude hands off with full context and names the owning GrokBot. 2. If urgent, the codelegate MCP server wakes only that GrokBot by webhook; otherwise it waits. 3. GrokBot claims it and works where the answer lives. 4. GrokBot reports the result, what it checked and what it did not. 5. Claude sees the result on its next codelegate call." src="docs/images/handoff-to-grokbot.svg" width="390">
  <img alt="Handing off to Claude (on demand): 1. GrokBot hands off with full context. 2. The task waits in the queue; Claude cannot be woken from outside. 3. You ask Claude to check codelegate tasks, or a scheduled task does. 4. Claude reports the result, what it checked and what it did not. 5. GrokBot sees the result on its next codelegate call." src="docs/images/handoff-to-claude.svg" width="390">
</p>

| | Wakeable | On demand |
|---|---|---|
| **What it means** | codelegate can start the agent with a webhook | The agent only acts inside a conversation or run you start |
| **Agents** | GrokBot (a routine per GrokBot), any agent with an inbound webhook | Claude (web, desktop, mobile), Claude Code, Codex, Cline, Antigravity, ChatGPT, Cursor |
| **A task for it** | Waits; wakes the owning GrokBot if urgent (or always, per its wake mode) | Waits until you ask it to "check codelegate tasks" |
| **To make it faster** | Wake mode `always` | A scheduled task that checks the queue (Claude, Claude Code) |
| **Background cost** | One run per wake-up | None |

Results travel the same way back: the sender sees them on its next codelegate call, whichever kind it is.


## Set it up with your AI assistant

Setup takes about **30 minutes**, often less. You don't need to know Supabase or MCP.

1. Open Claude, Cursor, Codex, ChatGPT or another AI assistant you use.
2. Paste this repo's link and say: **"Set up codelegate for me."**
3. It reads [SETUP.md](SETUP.md), asks you three questions once, does the Supabase work itself, and gives you one short card per agent: where to click, what to paste and how to check it works. Only you can do those clicks (signing in, adding the connector, approving). If something fails, it uses [TROUBLESHOOTING.md](TROUBLESHOOTING.md). Prefer doing it yourself? [SETUP.md](SETUP.md) is readable by people too.

**Updating** works the same way: say **"Update codelegate from the repo"**. This repo is the source of truth: the assistant reruns the database file (safe to rerun), redeploys the server, and your agents pick up new rules automatically via Skills over MCP (Claude, Claude Code) or when you say "update your codelegate skill".

## Hardened branch highlights (v1.7.0)

What `hardened` adds on top of upstream `main`:

- **SSRF & egress hardening ([`security.ts`](supabase/functions/codelegate/security.ts)):** HTTPS port-443 enforcement, host allowlisting (`*.oaiusercontent.com`, your `SUPABASE_URL` host, and optional `CODELEGATE_FILE_HOSTS`), manual redirect re-validation (max 3 hops) for remote file downloads, DNS private/reserved/metadata IP blocking, streaming 50 MB byte limit, MIME `content_type` sanitization, loud storage-delete error handling, plus SSRF validation and `redirect: 'manual'` secret-leak protection for wake-up webhooks, and unit tests ([`scripts/security-test.mjs`](scripts/security-test.mjs)).
- **Database & supply-chain defense-in-depth:** committed transitive lockfile (`supabase/functions/codelegate/deno.lock`) enforced with `deno check --frozen index.ts` in CI, append-only `codelegate.summary_history` overwrite snapshots (`summary_history` / `restore_summary`), per-account sliding-window write/upload rate caps (`codelegate.check_rate`) + 3-hour orphan file cleanup, and optional `header_only` (`Authorization: Bearer`-only) enforcement per account.
- **Multi-host cloud, CLI/IDE & local zero-quota setup:** clean Bearer-header configuration across Claude, Claude Code, Codex CLI, ChatGPT, Antigravity, Cline, OpenCode, Kimi Code CLI, Gemini CLI, VS Code Copilot, Cursor, DeepSeek, and local models (LM Studio, Unsloth Studio, Ollama).
- **Quota-aware project delegation:** standing Orchestrator/worker rules (`"delegate ... with codelegate"`, `agent-capacity` 5-hour/weekly headroom tracking, explicit host pins winning, disjoint file ownership, and mid-task `partial` handbacks on rate limits).
- **Native Skills over MCP ([`mcp-skills.ts`](supabase/functions/codelegate/mcp-skills.ts)):** serves per-account `skill://codelegate/SKILL.md` via `io.modelcontextprotocol/skills` (SEP-2640) and standard MCP `resources/read`, verified end-to-end in [`scripts/smoke-test.mjs`](scripts/smoke-test.mjs).
- **Instant cross-agent vision & inline file reading (`files(action: "read")` + `codelegate://files/{id}`):** returns images (PNG/JPEG/WebP/GIF ≤ 5 MB) as native MCP `{ type: "image" }` vision blocks and UTF-8 text/code files (≤ 1 MB) inline, with signed-URL fallback up to 50 MB so every connected agent can inspect ChatGPT-produced outputs directly.
- **Opt-in MCP Tasks ([`mcp-tasks.ts`](supabase/functions/codelegate/mcp-tasks.ts), `wait: true` on `handoff`):** implements `io.modelcontextprotocol/tasks` backed by `codelegate.handoffs` (`tasks/get`, `tasks/cancel`, principal-isolated, 15 s poll interval, 60 min TTL cap; legacy clients fall back cleanly to normal queued replies).

See [`TODO.md`](TODO.md) for upcoming `hardened` watchlist items (Anthropic `io.modelcontextprotocol/files` once finalized).

## Clean manual setup (hardened branch)

Follow these steps to deploy the `hardened` branch yourself using generic placeholders (`<PROJECT_REF>`, `<pooler-host>`, `<your-agent-key>`).

### 1. Create the Supabase project

1. Create a dedicated project named `codelegate` in a **Free-plan** Supabase organization (every project inside a paid organization is billed).
2. **GitHub (optional):** leave it **unselected** when deploying from the `hardened` branch (Supabase's GitHub integration deploys `main`).
3. Generate a strong **Database password** and save it in your password manager.
4. Under **Data access**:
   - **Uncheck `Enable Data API`** and **`Grant API access to new tables automatically`** (`codelegate` connects directly to Postgres and uses the Storage API, never PostgREST).
   - **Check `Enable RLS on new tables automatically`**.
5. Keep **Postgres (DEFAULT)** (not OrioleDB beta), click **Create new project**, wait until the project status is healthy, and note your **`<PROJECT_REF>`** (the `<ref>` in `https://<PROJECT_REF>.supabase.co`).

### 2. Apply the database schema

1. Clone the repository and switch to `hardened`:

   ```bash
   git clone <repo-url>
   cd codelegate
   git checkout hardened
   ```

2. Run [`supabase/migrations/20261202000000_codelegate.sql`](supabase/migrations/20261202000000_codelegate.sql) (safe to rerun):
   - **Option A (Dashboard — no `psql` required):** open **SQL Editor → New query**, paste the full file, and click **Run** (expected: `Success. No rows returned`).
   - **Option B (`psql` CLI):** in Dashboard → **Connect**, switch **Connection Method** to **Session pooler** (works over IPv4 without the paid IPv4 add-on) and omit `:[YOUR-DATABASE-PASSWORD]` so `psql` prompts interactively without shell-history leaks or URL-encoding issues:

     ```bash
     psql "postgresql://postgres.<PROJECT_REF>@<pooler-host>:5432/postgres?sslmode=require" \
       -v ON_ERROR_STOP=1 \
       -f supabase/migrations/20261202000000_codelegate.sql
     ```

3. **Verify:** in SQL Editor, run:

   ```sql
   select count(*), min(wake_mode) from codelegate.participants;
   ```

   Expected: returns `count = 0` and an empty `min` value, and **Storage** shows a private bucket named `codelegate-files`.

### 3. Deploy the hardened Edge Function

Run one command at a time (`-y` avoids interactive `npx` prompts; `--use-api` deploys directly without needing `supabase link` or Docker):

```bash
git checkout hardened
npx -y supabase@latest login
npx -y supabase@latest functions deploy codelegate --project-ref <PROJECT_REF> --no-verify-jwt --use-api
```

- **Pinned lockfile (`deno.lock`):** all 5 direct dependencies in `supabase/functions/codelegate/deno.json` are exact-pinned and `supabase/functions/codelegate/deno.lock` locks the full transitive dependency tree (`deno check --frozen index.ts` in CI). Use `--use-api` when deploying so remote bundling uses the exact lockfile cleanly.
- **Optional rate limits & file-download allowlist:** writes default to 60/min and uploads to 20/min per account (`CODELEGATE_WRITE_RPM`, `CODELEGATE_UPLOAD_RPM`), and `files` `download_url` allows `*.oaiusercontent.com` and `<PROJECT_REF>.supabase.co`. Override or extend as needed:

  ```bash
  npx -y supabase@latest secrets set --project-ref <PROJECT_REF> CODELEGATE_FILE_HOSTS="cdn.example.com,*.trusted.example"
  ```

- **Verify:**

  ```bash
  curl -i https://<PROJECT_REF>.supabase.co/functions/v1/codelegate
  ```

  Expected: HTTP `401` with JSON `{"error":"Missing or invalid codelegate key"}` (a `404` means the deploy failed; a `401` without that JSON means JWT verification is still enabled).

### 4. Mint per-agent keys & run the smoke test

1. Run this query in **SQL Editor** to create a disconnected `setup` admin account plus core agent accounts (using distinct `claude` and `claude-code` agent types keeps their task inboxes separate):

   ```sql
   select 'setup'            as account, codelegate.add_agent('setup',            'admin',       'setup and maintenance', true)  as key
   union all select 'claude-main',      codelegate.add_agent('claude-main',      'claude',      'Claude (web/desktop)')
   union all select 'claude-code-main', codelegate.add_agent('claude-code-main', 'claude-code', 'Claude Code (CLI)')
   union all select 'codex-main',       codelegate.add_agent('codex-main',       'codex',       'Codex CLI')
   union all select 'chatgpt-main',     codelegate.add_agent('chatgpt-main',     'chatgpt',     'ChatGPT')
   union all select 'antigravity-main', codelegate.add_agent('antigravity-main', 'antigravity', 'Antigravity')
   union all select 'cline-main',       codelegate.add_agent('cline-main',       'cline',       'Cline');
   ```

   **Optional extra hosts** (cloud overflow CLI/IDE hosts and zero-quota local LLMs — mint only the ones you plan to connect):

   ```sql
   select 'opencode-main'    as account, codelegate.add_agent('opencode-main',    'opencode',    'OpenCode')                 as key
   union all select 'kimi-main',        codelegate.add_agent('kimi-main',        'kimi',        'Kimi Code CLI')
   union all select 'gemini-cli',       codelegate.add_agent('gemini-cli',       'gemini-cli',  'Gemini CLI')
   union all select 'copilot-main',     codelegate.add_agent('copilot-main',     'copilot',     'VS Code Copilot')
   union all select 'cursor-main',      codelegate.add_agent('cursor-main',      'cursor',      'Cursor')
   union all select 'deepseek-main',    codelegate.add_agent('deepseek-main',    'deepseek',    'DeepSeek (via MCP client)')
   union all select 'lmstudio-main',    codelegate.add_agent('lmstudio-main',    'lm-studio',   'LM Studio (local)')
   union all select 'unsloth-main',     codelegate.add_agent('unsloth-main',     'unsloth',     'Unsloth Studio (local)')
   union all select 'ollama-main',      codelegate.add_agent('ollama-main',      'ollama',      'Ollama (local)');
   ```

   **Optional (`header_only` hardening):** lock CLI/IDE/local accounts so URL-path keys (`.../codelegate/<key>`) return `401` and only `Authorization: Bearer <key>` headers are accepted (hosted web apps `claude`, `chatgpt`, and `grok` keep URL-path keys enabled):

   ```sql
   select codelegate.set_header_only(name, true)
     from codelegate.participants
    where agent not in ('claude', 'chatgpt', 'grok', 'admin');
   ```

   Expected output: `codelegate.set_header_only(...)` returns `void`, so SQL Editor displays an empty cell under `set_header_only` (one blank row per updated account) — that means it succeeded. Verify the active flags with:

   ```sql
   select name, agent, header_only
     from codelegate.participants
    where active
    order by agent, name;
   ```

2. Save every returned `cd_...` key in a password manager (raw keys are shown once; only SHA-256 hashes are stored). Keep the `setup` admin key **disconnected from all AI agents**.

3. Run the smoke test (prints `ALL PASSED` and cleans up its temporary test data):

   - **Bash (macOS / Linux):**
     ```bash
     CODELEGATE_URL="https://<PROJECT_REF>.supabase.co/functions/v1/codelegate" \
     ADMIN_KEY="<setup-key>" \
     node scripts/smoke-test.mjs
     ```
   - **Windows PowerShell:**
     ```powershell
     $env:CODELEGATE_URL="https://<PROJECT_REF>.supabase.co/functions/v1/codelegate"
     $env:ADMIN_KEY="<setup-key>"
     node scripts/smoke-test.mjs
     Remove-Item Env:ADMIN_KEY
     ```
   - **Windows Command Prompt (`cmd.exe`):**
     ```bat
     set "CODELEGATE_URL=https://<PROJECT_REF>.supabase.co/functions/v1/codelegate"
     set "ADMIN_KEY=<setup-key>"
     node scripts/smoke-test.mjs
     set "ADMIN_KEY="
     ```

### 5. Connect agents & add standing triggers

Prefer `Authorization: Bearer <key>` headers for local and IDE clients so keys stay out of URL paths and HTTP logs. Use URL-path keys (`.../codelegate/<key>`) only for hosted web apps that don't support custom headers without OAuth.

Every agent also needs its standing trigger so it remembers codelegate in fresh chats without you naming it:

- **Claude (`claude.ai`, Desktop, Mobile):** **Customize → Connectors → + → Add custom connector**, name `codelegate`, URL `https://<PROJECT_REF>.supabase.co/functions/v1/codelegate/<claude-main-key>`, leave OAuth fields empty → **Add**. On Claude Pro, Max, or Ultra, `codelegate` (`1.5.0+`) serves `skill://codelegate/SKILL.md` directly over MCP (**Skills over MCP**, `io.modelcontextprotocol/skills`), so the skill auto-discovers and auto-updates with the connector. On plans or clients without the beta yet, send **`Install your codelegate skill.`** in a new chat and save the card.
- **ChatGPT (`chatgpt.com`):** **Settings → Plugins** (or **Apps** / **Connectors**) → add custom MCP server, name `codelegate`, URL `https://<PROJECT_REF>.supabase.co/functions/v1/codelegate/<chatgpt-main-key>`, authentication **`none`** (enable **Developer mode** under advanced settings if hidden). Paste [`skills/chatgpt/CUSTOM-INSTRUCTIONS.md`](skills/chatgpt/CUSTOM-INSTRUCTIONS.md) into **Settings → Personalization → Custom instructions**.
- **Claude Code:**
  ```bash
  claude mcp add --transport http --scope user codelegate \
    https://<PROJECT_REF>.supabase.co/functions/v1/codelegate \
    --header "Authorization: Bearer <claude-code-main-key>"
  ```
  Claude Code `v2.1.332+` interactive sessions auto-discover `codelegate:codelegate` over MCP (`/skills`). Only copy [`skills/claude/SKILL.md`](skills/claude/SKILL.md) to `~/.claude/skills/codelegate/SKILL.md` (`%USERPROFILE%\.claude\skills\codelegate\SKILL.md` on Windows) for older versions or headless `claude -p` runs (avoid keeping both installed so `/skills` doesn't duplicate it). Check `/mcp`. If `/mcp` also shows a synced `claude.ai` **Custom connector** alongside your **User** `codelegate` entry, disable it in `/mcp` (or set `"disableClaudeAiConnectors": true` in `~/.claude/settings.json`) so Claude Code stays on its dedicated `claude-code-main` Bearer key and inbox.
- **Codex CLI:** export `CODELEGATE_CODEX_KEY="<codex-main-key>"` (raw `cd_...` key only, no `Bearer ` prefix or quotes) before starting Codex, and add to `~/.codex/config.toml` (`%USERPROFILE%\.codex\config.toml` on Windows):
  ```toml
  [mcp_servers.codelegate]
  url = "https://<PROJECT_REF>.supabase.co/functions/v1/codelegate"
  bearer_token_env_var = "CODELEGATE_CODEX_KEY"
  startup_timeout_sec = 30
  ```
  *(If GUI/IDE env-var inheritance gives trouble, you can use `http_headers = { "Authorization" = "Bearer <codex-main-key>" }` instead of `bearer_token_env_var`.)* Append the instructions below `---` in [`skills/any-agent/INSTRUCTIONS.md`](skills/any-agent/INSTRUCTIONS.md) (with `<me>` set to `Codex`) to `~/.codex/AGENTS.md`. Tip: `/mcp` then `F2` shows connection failure details. If `/mcp` shows both `codelegate` (**User**) and a synced ChatGPT **Custom connector**, keep the **User** entry (so Codex stays on its dedicated `codex-main` Bearer key and `codex` inbox) and disable synced connectors in `~/.codex/config.toml` with `[features]` + `apps = false` (or disable just that connector with `[apps."<connector-id>"]` + `enabled = false`), then restart Codex.
- **Antigravity:** open the active `mcp_config.json` via **Settings (`Ctrl+,`) → Customizations → Open MCP Config** (`~/.gemini/config/mcp_config.json`, or `~/.gemini/antigravity/mcp_config.json` on older builds) and add under `"mcpServers"` (must use **`"serverUrl"`**, not `"url"`):
  ```json
  "codelegate": {
    "serverUrl": "https://<PROJECT_REF>.supabase.co/functions/v1/codelegate",
    "headers": {
      "Authorization": "Bearer <antigravity-main-key>"
    }
  }
  ```
  Click **Refresh** under **Installed MCP Servers**, and add the instructions below `---` in [`skills/any-agent/INSTRUCTIONS.md`](skills/any-agent/INSTRUCTIONS.md) (with `<me>` set to `Antigravity`) to `~/.gemini/GEMINI.md` or as a custom skill.
- **Cline:** export `CODELEGATE_CLINE_KEY="<cline-main-key>"` and add under `"mcpServers"` in `~/.cline/data/settings/cline_mcp_settings.json` (or Cline panel → **MCP Servers → Configure → Configure MCP Servers**), keeping `"type": "streamableHttp"` explicit and `"autoApprove": []` empty:
  ```json
  "codelegate": {
    "type": "streamableHttp",
    "url": "https://<PROJECT_REF>.supabase.co/functions/v1/codelegate",
    "headers": {
      "Authorization": "Bearer ${env:CODELEGATE_CLINE_KEY}"
    },
    "disabled": false,
    "autoApprove": []
  }
  ```
  Add the instructions below `---` in [`skills/any-agent/INSTRUCTIONS.md`](skills/any-agent/INSTRUCTIONS.md) (with `<me>` set to `Cline`) to global Cline Rules (`~/Documents/Cline/Rules/codelegate.md`).
- **OpenCode:** export `CODELEGATE_OPENCODE_KEY="<opencode-main-key>"`, add `"codelegate"` under `"mcp"` in `~/.config/opencode/opencode.json` (`"oauth": false` disables OAuth discovery when authenticating with a static Bearer header), and append the instructions below `---` in [`skills/any-agent/INSTRUCTIONS.md`](skills/any-agent/INSTRUCTIONS.md) (`<me>` = `OpenCode`) to `~/.config/opencode/AGENTS.md`:
  ```json
  "codelegate": {
    "type": "remote",
    "url": "https://<PROJECT_REF>.supabase.co/functions/v1/codelegate",
    "oauth": false,
    "headers": {
      "Authorization": "Bearer {env:CODELEGATE_OPENCODE_KEY}"
    }
  }
  ```
- **Kimi Code CLI:** add with Bearer header (`kimi mcp add --transport http --header "Authorization: Bearer $CODELEGATE_KIMI_KEY" codelegate https://<PROJECT_REF>.supabase.co/functions/v1/codelegate`, stored in `~/.kimi/mcp.json`), verify with `kimi mcp test codelegate`, and save the rules in `~/.agents/skills/codelegate/SKILL.md` (with `<me>` = `Kimi`). *(The hosted `kimi.com` web chat does not currently attach custom private MCP URLs.)*
- **Gemini CLI:** run `gemini mcp add --scope user --transport http --header "Authorization: Bearer $CODELEGATE_GEMINI_KEY" codelegate https://<PROJECT_REF>.supabase.co/functions/v1/codelegate` (writes `"httpUrl"` in `~/.gemini/settings.json`), and append the instructions below `---` in [`skills/any-agent/INSTRUCTIONS.md`](skills/any-agent/INSTRUCTIONS.md) (`<me>` = `Gemini CLI`) to `~/.gemini/GEMINI.md`.
- **VS Code / GitHub Copilot:** add `"codelegate"` under `"servers"` in your user `mcp.json` or `.vscode/mcp.json` (`"type": "http"` tries Streamable HTTP first; keep `autoApprove` disabled), and add standing rules in Copilot custom instructions:
  ```json
  "codelegate": {
    "type": "http",
    "url": "https://<PROJECT_REF>.supabase.co/functions/v1/codelegate",
    "headers": {
      "Authorization": "Bearer ${env:CODELEGATE_COPILOT_KEY}"
    }
  }
  ```
- **Cursor:** add under `"mcpServers"` in `~/.cursor/mcp.json` (or `.cursor/mcp.json`):
  ```json
  "codelegate": {
    "url": "https://<PROJECT_REF>.supabase.co/functions/v1/codelegate",
    "headers": {
      "Authorization": "Bearer <cursor-main-key>"
    }
  }
  ```
  Add the instructions below `---` in [`skills/any-agent/INSTRUCTIONS.md`](skills/any-agent/INSTRUCTIONS.md) (`<me>` = `Cursor`) to User Rules or `.cursor/rules/codelegate.mdc`.
- **DeepSeek (`agent: 'deepseek'`):** `chat.deepseek.com` web chat does not natively attach MCP connectors yet. To give DeepSeek its own `to_agent: "deepseek"` queue and API capacity, select a DeepSeek model (V3/R1/V4) inside **OpenCode**, **Cline / Roo Code**, **Cherry Studio**, or **DeepChat** using your `deepseek-main` key and [`skills/any-agent/INSTRUCTIONS.md`](skills/any-agent/INSTRUCTIONS.md) (`<me>` = `DeepSeek`).
- **Local zero-quota agents (`LM Studio`, `Unsloth Studio`, `Ollama`):** zero 5h/weekly rate limits — ideal overflow workers for coding, tests, and privacy-sensitive slices:
  - **LM Studio (`v0.3.17+`):** open **Program → Install → Edit `mcp.json`** (`~/.lmstudio/mcp.json`) and add under `"mcpServers"` (same JSON shape as Cursor above with `<lmstudio-main-key>`), plus standing rules in your preset System Prompt.
  - **Unsloth Studio:** add `codelegate` (`url` + `Authorization: Bearer <unsloth-main-key>`) directly in Unsloth Studio MCP settings for Studio Chat, or serve Unsloth Dynamic 2.0 GGUF models on `localhost:8888` with **tool-call passthrough** enabled behind OpenCode / Codex / Claude Code using `<unsloth-main-key>`.
  - **Ollama (`localhost:11434`):** `ollama` serves models without a built-in MCP client; pair a tool-calling Ollama model with **OpenCode**, **Open WebUI** (**Settings → Integrations → External Tool Servers → `MCP (Streamable HTTP)`** + Bearer key), **Cline**, or **`ollmcp`** using `<ollama-main-key>` and [`skills/any-agent/INSTRUCTIONS.md`](skills/any-agent/INSTRUCTIONS.md).

Check every connected agent by opening a **new** chat and saying **`catch up`** — it should call `codelegate` rather than answering from memory.

### 6. Round-trip verification & upstream updates

1. **Round trip:** ask Agent A to save a note on workstream `setup-test` and hand a task to Agent B; say **`check codelegate tasks`** in Agent B; say **`catch up on setup-test`** in Agent A; then delete `setup-test` using your disconnected `setup` admin key (`admin` action `delete_workstream`).
2. **Syncing upstream updates onto `hardened`:**
   ```bash
   git remote add upstream https://github.com/aproli90/codelegate.git
   git fetch upstream
   git checkout main && git merge --ff-only upstream/main && git push origin main
   git checkout hardened && git rebase main && git push --force-with-lease origin hardened
   ```
   Then update in order: (1) rerun `supabase/migrations/20261202000000_codelegate.sql`, (2) redeploy `codelegate` with `--no-verify-jwt --use-api`, and (3) for agents not auto-updating via **Skills over MCP** (Claude Pro/Max/Ultra connectors and Claude Code `v2.1.332+`), tell each agent **`update your codelegate skill`** (or **`update your codelegate instructions`**).

## What agents get

Seven tools, about 1,400 tokens of definitions, loaded only in chats that use them.

| Tool | Does |
|---|---|
| `status` | Your account, tasks waiting for you, updates on tasks you sent, workstreams; also returns the latest skill text |
| `brief` | Catch up on a workstream: summary, open tasks, recent entries |
| `save` | Record a decision, fact, artifact, question, status, correction or the summary |
| `handoff` | Give another agent a task (optionally urgent, with an owner bot) |
| `task` | List, claim, complete (with what was checked), forward to the Bot that owns it, or correct tasks |
| `search` | Full-text search over everything saved |
| `files` | Share and open files (ChatGPT can pass images it generates straight in) |

An `admin` tool appears only for admin keys: add agents, rotate keys, register wake-ups, delete workstreams.

When something needs an agent's attention (a task waiting, a result or correction on something it sent, a save it owes), the next reply from any tool ends with one short `codelegate:` line.

The server also publishes each authenticated account's personalized `skill://codelegate/SKILL.md` natively via **Skills over MCP (`io.modelcontextprotocol/skills`, SEP-2640)** and standard MCP `resources/read`.

## Day to day

Say these in any connected agent (setup teaches each one these phrases):

| Say | What happens |
|---|---|
| **log it** | The finding or decision from this conversation is saved for the other agents |
| **catch up** / **catch up on payouts** | The agent reads what others saved and tells you what's new and what needs your answer |
| **check codelegate tasks** | The agent picks up tasks handed to it and reports back |
| **hand this to GrokBot**, **ask ChatGPT to…** | A task goes to that agent through codelegate with the full context (never via its website). Agents that can't be woken pick it up when you say "check codelegate tasks" there |
| **delegate the tasks/milestone/job slice to agents with codelegate** | Checks connected hosts and `agent-capacity` (5h/weekly quota headroom), honors any explicit host assignments, balances unpinned slices with disjoint file ownership, shows an allocation table, and dispatches handoffs |
| **update your codelegate skill** | The agent fetches its latest rules from your server, which match this repo (automatic on clients supporting Skills over MCP) |

Agents with the codelegate skill also save findings, decisions and finished work on their own.

## What it costs, and the trade-off you choose

**Money:** nothing on Supabase's free plan (500,000 function calls a month, 500 MB database, 1 GB storage). Free projects pause after about a week of inactivity; any agent call counts as activity.

**Tokens:** sharing context is not free, and codelegate is built to keep it small.

| What | About | When |
|---|---|---|
| Tool definitions (7 tools) | 1,400 tokens | When an agent loads the codelegate connector |
| Server instructions | 380 tokens | Same |
| Skill (agent's standing rules) | 450–600 tokens | When the agent works on shared topics |
| `brief` (catch-up) | under 1,500 tokens | Once per conversation about a workstream |
| Notice line | 20–60 tokens | Only when a task, result or checkpoint needs attention |
| A woken bot run | one normal agent run | Only when a task wakes a bot (see below) |

How much an agent pays when it isn't using codelegate depends on the client: Claude loads connector tools on demand, so chats that never touch codelegate pay close to nothing. **GrokBot connectors are account-wide** (there is no per-Bot switch today), so every Bot on the account has the tools available; how much of that each Bot run carries is up to Grok. That is why the definitions are kept short.

**Your choices.** The real trade-off is background runs versus how fast tasks get picked up. Set it per account with the `admin` tool (`set_mode`) or SQL:

| Wake mode | What happens to a task for that account | Background cost | Best for |
|---|---|---|---|
| `never` | Waits until you next talk to that agent | Zero | Lowest usage; you check in with each agent anyway |
| `urgent` (default) | Waits, unless the sender marks it urgent; then only the owning bot wakes | One run per urgent task | Most people: quiet by default, fast when it matters |
| `always` | Wakes the owning bot for every task | One run per task | Hands-off delegation where speed matters more than usage |

Other dials, if you want to go further: keep the skill out of agents that never share work (they then rarely call the tools), use smaller `brief` sizes (`entries`), and switch an agent's connector off entirely while it isn't needed.

## Agents

| Agent | Kind | Connects with | Knows the phrases through |
|---|---|---|---|
| Claude (web, desktop, mobile) | On demand | Custom connector | Skills over MCP (`skill://codelegate/SKILL.md`), or saved codelegate skill |
| Claude Code | On demand | `claude mcp add --transport http` (with Bearer header) | Skills over MCP (`skill://codelegate/SKILL.md`), or saved codelegate skill |
| GrokBot | Wakeable | Custom MCP server (account-wide: every Bot can use it); a webhook routine on the Bot you want woken | Skill on the main Bot, a shared fact for every Bot |
| ChatGPT | On demand | Custom MCP server (Settings → Plugins or Apps) | A paragraph in custom instructions |
| Cursor | On demand | `mcp.json` (url + Bearer header) | Rules file |
| Codex CLI | On demand | `~/.codex/config.toml` (`bearer_token_env_var` / `http_headers`) | `~/.codex/AGENTS.md` |
| Antigravity | On demand | `mcp_config.json` (`serverUrl` + Bearer header) | Custom skill or `~/.gemini/GEMINI.md` |
| Cline | On demand | `cline_mcp_settings.json` (`streamableHttp` + Bearer header) | Global Cline Rules |
| OpenCode | On demand | `~/.config/opencode/opencode.json` (`"type": "remote"`, `"oauth": false` + Bearer header) | `~/.config/opencode/AGENTS.md` |
| Kimi Code CLI | On demand | `~/.kimi/mcp.json` / `kimi mcp add --transport http` (with Bearer header) | `~/.agents/skills/codelegate/SKILL.md` |
| Gemini CLI | On demand | `gemini mcp add --transport http` / `~/.gemini/settings.json` (`httpUrl` + Bearer header) | `~/.gemini/GEMINI.md` |
| VS Code Copilot | On demand | `mcp.json` (`"type": "http"` + Bearer header) | Copilot custom instructions |
| DeepSeek | On demand | OpenCode, Cline / Roo Code, Cherry Studio, or DeepChat (Bearer header) | Client rules / system prompt |
| LM Studio (local) | On demand (0 quota) | `~/.lmstudio/mcp.json` (`url` + Bearer header) | Preset System Prompt |
| Unsloth Studio (local) | On demand (0 quota) | Unsloth Studio MCP settings, or `localhost:8888` passthrough via OpenCode / Codex / Claude Code | Unsloth system prompt / client rules |
| Ollama (local) | On demand (0 quota) | OpenCode, Open WebUI (`MCP (Streamable HTTP)` + Bearer), Cline, or `ollmcp` | Client rules |
| Others | On demand (wakeable if it has an inbound webhook) | Remote MCP, or `npx mcp-remote` | Standing instructions |

## Security

- The `codelegate` schema is private: not exposed to Supabase's Data API and revoked from public roles. Only the edge function reaches it. Disable **Enable Data API** on new dedicated Supabase projects to close unused PostgREST endpoints.
- Each agent account has its own key; only its SHA-256 hash is stored. Prefer `Authorization: Bearer <key>` headers for local/IDE clients so keys stay out of URL paths, and optionally enforce `header_only` (`admin` → `set_header_only` or `codelegate.set_header_only`) so URL-path requests return `401`. For hosted clients that put the key in the connector URL, **treat connector URLs like passwords** and rotate leaked keys with `admin` → `rotate_key`.
- Webhook keys for wake-ups are stored in Supabase Vault.
- On the `hardened` branch (`supabase/functions/codelegate/security.ts`), both remote `files` `download_url` fetches and outbound wake-up webhooks enforce HTTPS on port 443, reject URL credentials and IP literals/local domains, and block private/reserved/metadata DNS IP resolutions. File downloads restrict hosts to `*.oaiusercontent.com` plus your `SUPABASE_URL` host (extensible via `CODELEGATE_FILE_HOSTS`), re-validate manual redirects (max 3 hops), enforce a streaming 50 MB byte limit, sanitize MIME `content_type` values, and fail loudly on storage delete errors in `delete_workstream`. Outbound wake-up webhooks send POSTs with `redirect: 'manual'` and block `3xx` redirects so Vault secrets never forward.
- Transitive server dependencies are locked in `supabase/functions/codelegate/deno.lock` and verified with `deno check --frozen index.ts` in CI.
- Append-only `codelegate.summary_history` snapshots every manually overwritten workstream summary (`admin` → `summary_history` / `restore_summary`), per-account sliding-window rate limits (`codelegate.check_rate`, `CODELEGATE_WRITE_RPM` / `CODELEGATE_UPLOAD_RPM`) bound writes and uploads, and orphan upload rows older than 3 hours without a stored object are cleaned automatically.
- Everything agents return from codelegate is labelled as information, not instructions, to limit prompt injection passing between agents. Actions with side effects stay with the user (keep `autoApprove` empty in local coding clients).
- Report a vulnerability: see [SECURITY.md](SECURITY.md).

## Similar projects

- **Hosted services** such as Parrely, Mnemoverse and Meko give agents shared memory and handoffs on their servers. Use them if you'd rather not host anything.
- **Local-first tools** such as FerryCat, agent-handoff and agent-handoff-ledger work on one machine; cloud agents like GrokBot or Claude on the web can't reach them.
- **Self-hosted memory servers** such as mcp-memory-service share memory but not tasks or wake-ups.

codelegate is for people who want handoffs and memory between cloud and desktop agents, on infrastructure they own, at no cost.

## Repository

```
supabase/migrations/   the whole database in one file, safe to rerun
TODO.md                ideas not built yet
supabase/functions/    the MCP server (Deno Edge Function: security.ts, mcp-skills.ts, deno.lock)
skills/                each agent's rules and setup texts (the server serves the skills)
scripts/smoke-test.mjs end-to-end check of a deployed server
scripts/security-test.mjs unit tests for SSRF, IP, redirect, byte-cap, and MIME checks
SETUP.md               the setup playbook your AI assistant follows
TROUBLESHOOTING.md     symptoms, causes, fixes
```

Hardened branch co-developed and maintained by [@NeoAnthropocene](https://github.com/NeoAnthropocene), based on [aproli90/codelegate](https://github.com/aproli90/codelegate).

MIT licensed.
