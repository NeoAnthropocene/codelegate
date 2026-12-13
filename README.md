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

## Hardened branch highlights (v1.5.0)

What `hardened` adds on top of upstream `main`:

- **SSRF-hardened file fetching & storage hygiene ([`security.ts`](supabase/functions/codelegate/security.ts)):** HTTPS port-443 enforcement, host allowlisting (`*.oaiusercontent.com`, your `SUPABASE_URL` host, and optional `CODELEGATE_FILE_HOSTS`), manual redirect re-validation (max 3 hops), DNS private/reserved/metadata IP blocking, streaming 50 MB byte limit, MIME `content_type` sanitization, loud storage-delete error handling, exact-pinned `deno.json` versions, and unit tests ([`scripts/security-test.mjs`](scripts/security-test.mjs)).
- **Multi-host Bearer-auth manual setup:** step-by-step configuration for Claude, Claude Code, Codex CLI, ChatGPT, Antigravity, and Cline using `Authorization: Bearer <key>` headers where supported and a disconnected `setup` admin key.
- **Quota-aware project delegation:** standing Orchestrator/worker rules (`"delegate ... with codelegate"`, `agent-capacity` 5-hour/weekly headroom tracking, explicit host pins winning, disjoint file ownership, and mid-task `partial` handbacks on rate limits).
- **Native Skills over MCP ([`mcp-skills.ts`](supabase/functions/codelegate/mcp-skills.ts)):** serves per-account `skill://codelegate/SKILL.md` via `io.modelcontextprotocol/skills` (SEP-2640) and standard MCP `resources/read`, verified end-to-end in [`scripts/smoke-test.mjs`](scripts/smoke-test.mjs).

See [`TODO.md`](TODO.md) for upcoming `hardened` roadmap items (inline vision/text reading for ChatGPT-produced files and opt-in MCP Tasks handoff auto-resume).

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

- **Optional local lockfile:** all 5 direct dependencies in `supabase/functions/codelegate/deno.json` are exact-pinned. If you have Deno 2 installed locally and want a transitive lockfile too, run `(cd supabase/functions/codelegate && deno cache --lock=deno.lock index.ts)` before deploying (if an older local Supabase CLI rejects a Deno v2 lockfile, deploy with `npx -y supabase@latest ... --use-api`).
- **Optional file-download allowlist:** by default `files` `download_url` allows `*.oaiusercontent.com` and `<PROJECT_REF>.supabase.co`. Add extra trusted HTTPS hosts if needed:

  ```bash
  npx -y supabase@latest secrets set --project-ref <PROJECT_REF> CODELEGATE_FILE_HOSTS="cdn.example.com,*.trusted.example"
  ```

- **Verify:**

  ```bash
  curl -i https://<PROJECT_REF>.supabase.co/functions/v1/codelegate
  ```

  Expected: HTTP `401` with JSON `{"error":"Missing or invalid codelegate key"}` (a `404` means the deploy failed; a `401` without that JSON means JWT verification is still enabled).

### 4. Mint per-agent keys & run the smoke test

1. Run one query in **SQL Editor** to create a disconnected `setup` admin account plus one account per agent (using distinct `claude` and `claude-code` agent types keeps their task inboxes separate):

   ```sql
   select 'setup'            as account, codelegate.add_agent('setup',            'admin',       'setup and maintenance', true)  as key
   union all select 'claude-main',      codelegate.add_agent('claude-main',      'claude',      'Claude (web/desktop)')
   union all select 'claude-code-main', codelegate.add_agent('claude-code-main', 'claude-code', 'Claude Code (CLI)')
   union all select 'codex-main',       codelegate.add_agent('codex-main',       'codex',       'Codex CLI')
   union all select 'chatgpt-main',     codelegate.add_agent('chatgpt-main',     'chatgpt',     'ChatGPT')
   union all select 'antigravity-main', codelegate.add_agent('antigravity-main', 'antigravity', 'Antigravity')
   union all select 'cline-main',       codelegate.add_agent('cline-main',       'cline',       'Cline');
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
  Claude Code `v2.1.332+` interactive sessions auto-discover `codelegate:codelegate` over MCP (`/skills`). Only copy [`skills/claude/SKILL.md`](skills/claude/SKILL.md) to `~/.claude/skills/codelegate/SKILL.md` (`%USERPROFILE%\.claude\skills\codelegate\SKILL.md` on Windows) for older versions or headless `claude -p` runs (avoid keeping both installed so `/skills` doesn't duplicate it). Check `/mcp`.
- **Codex CLI:** export `CODELEGATE_CODEX_KEY="<codex-main-key>"` (raw `cd_...` key only, no `Bearer ` prefix or quotes) before starting Codex, and add to `~/.codex/config.toml` (`%USERPROFILE%\.codex\config.toml` on Windows):
  ```toml
  [mcp_servers.codelegate]
  url = "https://<PROJECT_REF>.supabase.co/functions/v1/codelegate"
  bearer_token_env_var = "CODELEGATE_CODEX_KEY"
  startup_timeout_sec = 30
  ```
  *(If GUI/IDE env-var inheritance gives trouble, you can use `http_headers = { "Authorization" = "Bearer <codex-main-key>" }` instead of `bearer_token_env_var`.)* Append the instructions below `---` in [`skills/any-agent/INSTRUCTIONS.md`](skills/any-agent/INSTRUCTIONS.md) (with `<me>` set to `Codex`) to `~/.codex/AGENTS.md`. Tip: `/mcp` then `F2` shows connection failure details.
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
| Cursor | On demand | MCP settings or `.cursor/mcp.json` | A rules file |
| Codex CLI | On demand | `~/.codex/config.toml` (`bearer_token_env_var` / `http_headers`) | `~/.codex/AGENTS.md` |
| Antigravity | On demand | `mcp_config.json` (`serverUrl` + Bearer header) | Custom skill or `~/.gemini/GEMINI.md` |
| Cline | On demand | `cline_mcp_settings.json` (`streamableHttp` + Bearer header) | Global Cline Rules |
| Others | On demand (wakeable if it has an inbound webhook) | Remote MCP, or `npx mcp-remote` | Standing instructions |

## Security

- The `codelegate` schema is private: not exposed to Supabase's Data API and revoked from public roles. Only the edge function reaches it. Disable **Enable Data API** on new dedicated Supabase projects to close unused PostgREST endpoints.
- Each agent account has its own key; only its SHA-256 hash is stored. Prefer `Authorization: Bearer <key>` headers for local/IDE clients so keys stay out of URL paths; for hosted clients that put the key in the connector URL, **treat connector URLs like passwords**. Rotate a leaked key with `admin` → `rotate_key`.
- Webhook keys for wake-ups are stored in Supabase Vault.
- On the `hardened` branch (`supabase/functions/codelegate/security.ts`), remote `files` `download_url` fetches enforce HTTPS on port 443, reject URL credentials and IP literals/local domains, restrict hosts to `*.oaiusercontent.com` plus your `SUPABASE_URL` host (extensible via `CODELEGATE_FILE_HOSTS`), re-validate manual redirects (max 3 hops), block private/reserved/metadata DNS IP resolutions, enforce a streaming 50 MB byte limit, sanitize MIME `content_type` values, fail loudly on storage delete errors in `delete_workstream`, and pin exact dependency versions in `deno.json`.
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
supabase/functions/    the MCP server (Deno, Supabase Edge Function; includes security.ts and mcp-skills.ts)
skills/                each agent's rules and setup texts (the server serves the skills)
scripts/smoke-test.mjs end-to-end check of a deployed server
scripts/security-test.mjs unit tests for SSRF, IP, redirect, byte-cap, and MIME checks
SETUP.md               the setup playbook your AI assistant follows
TROUBLESHOOTING.md     symptoms, causes, fixes
```

Hardened branch co-developed and maintained by [@NeoAnthropocene](https://github.com/NeoAnthropocene), based on [aproli90/codelegate](https://github.com/aproli90/codelegate).

MIT licensed.
