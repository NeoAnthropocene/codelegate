# Ideas, not yet built

Ideas worth trying once real use shows they're needed. Each says what it is, why it might help, and what is known so far.

## Next up (hardened branch roadmap)

- [x] **1. Live production cutover & verification (`v1.6.0` on `hardened`):** live `codelegate` deployed from `hardened`, `scripts/smoke-test.mjs` printed `ALL PASSED`, and temporary `codelegate-staging` removed.
- [x] **2. Instant cross-agent vision & inline reading for ChatGPT outputs (`files` `action: "read"` + `codelegate://files/{id}` resources) — shipped in `v1.7.0` on `hardened`:**
  - Returns native MCP `{ type: "image", data, mimeType }` content blocks for PNG/JPEG/WebP/GIF (≤ 5 MB) so Claude, Claude Code, Antigravity, Codex, and Cline can *see* ChatGPT-generated images, mockups, and charts directly with vision instead of getting only a signed URL that hosted web chats cannot fetch.
  - Returns inline UTF-8 text (and exposes `codelegate://files/{id}` via `resources/read`) for Markdown/JSON/CSV/code files (≤ 1 MB), with signed-URL fallback for larger binaries up to 50 MB.
- [x] **3. Opt-in MCP Tasks (`io.modelcontextprotocol/tasks`) on `handoff` (`wait: true`) — shipped in `v1.7.0` on `hardened`:**
  - Lets task-capable `2026-07-28` clients opt into a durable `CreateTaskResult` (`taskId = handoff.id`, `status: "working"`, `pollIntervalMs: 15000`, capped 60 min `ttlMs`) via `wait: true` on `handoff`, backed by `TasksExtension` (`tasks/get`, `tasks/cancel`, principal-isolated) over `codelegate.handoffs`, while keeping normal queued handoffs and legacy clients zero-polling.
- [ ] **Watchlist — Anthropic `io.modelcontextprotocol/files` (SEP-3635 File Uploads):** revisit once `@modelcontextprotocol/server` ships stable `ext/files` so `claude.ai` user attachments upload directly alongside ChatGPT's `openai/fileParams`.

## A Claude chat checks back on tasks it handed off

**Idea:** after a Claude chat hands a task to another agent (for example GrokBot), it schedules a check-in for itself (say in 15 minutes). When the check-in fires, it looks up the task: if it's finished, it reports the result in the same chat and carries on with the next step; if not, it checks again later.

**Why:** today the result reaches the asking chat only the next time the person talks there (the reply carries an "updates on tasks you sent" notice). Checking back would let a chat continue on its own once the other agent is done.

**Known so far (Dec 2026):**
- Only some Claude sessions can schedule a message to themselves (cloud sessions with a "send later" tool). Regular claude.ai chats can't, so they would keep today's behaviour.
- Nothing outside a chat can post into an existing Claude chat. Claude's scheduled-task API trigger (`/fire`) always starts a new session; in Claude Projects a scheduled run can continue a project thread, but not the chat that asked.
- This would be a rule change in `skills/claude/SKILL.md` (and the server instructions), not a server change.
- Open question: whether it's useful enough to be worth the extra runs.

## Wake Claude for urgent tasks (decided against for now)

Claude scheduled tasks can have an API trigger: a POST with a bearer token to `https://api.anthropic.com/v1/claude_code/routines/<id>/fire`, headers `anthropic-beta: experimental-cc-routine-2026-04-01` and `anthropic-version: 2023-06-01`, body `{"text": "..."}`. The text arrives marked as untrusted, so the task's prompt must say to act on it. codelegate's wake-up would need a small change to send that shape. Not built because each wake starts a new session rather than continuing a chat, which the user judged not very useful (5 Dec 2026). The feature is a research preview.
