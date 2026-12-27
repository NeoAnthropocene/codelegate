// End-to-end test of a deployed codelegate server. Needs only an admin key:
// it creates two throwaway agent accounts, runs every tool, then removes them.
//
//   CODELEGATE_URL=https://<ref>.supabase.co/functions/v1/codelegate \
//   ADMIN_KEY=cd_... node scripts/smoke-test.mjs
//
// Or against a server run locally (see CLAUDE.md), with SKIP_FILES=1.
//
// Uses the 2025-06-18 streamable-HTTP protocol, as most MCP clients do today.
const { CODELEGATE_URL: BASE, ADMIN_KEY } = process.env
if (!BASE || !ADMIN_KEY) {
  console.error('Set CODELEGATE_URL and ADMIN_KEY')
  process.exit(2)
}
const RUN = Date.now().toString(36)
const WS = `smoke-${RUN}`
let failures = 0
let id = 0

async function rpc(key, method, params = {}) {
  const res = await fetch(`${BASE}/${key}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
  })
  const raw = await res.text()
  const body = raw.startsWith('{') ? raw : raw.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).pop()
  return { status: res.status, json: body ? JSON.parse(body) : null }
}
async function call(key, name, args = {}) {
  const r = await rpc(key, 'tools/call', { name, arguments: args })
  const res = r.json?.result
  return { ok: r.status === 200 && !!res && !res.isError, text: res?.content?.map((c) => c.text).join('\n') ?? JSON.stringify(r.json) }
}
async function rpcBearer(key, method, params = {}) {
  const res = await fetch(BASE, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': '2025-06-18',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
  })
  const raw = await res.text()
  const body = raw.startsWith('{') ? raw : raw.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).pop()
  return { status: res.status, json: body ? JSON.parse(body) : null }
}
async function callBearer(key, name, args = {}) {
  const r = await rpcBearer(key, 'tools/call', { name, arguments: args })
  const res = r.json?.result
  return { ok: r.status === 200 && !!res && !res.isError, text: res?.content?.map((c) => c.text).join('\n') ?? JSON.stringify(r.json) }
}
async function callRaw(key, name, args = {}) {
  const r = await rpc(key, 'tools/call', { name, arguments: args })
  const res = r.json?.result
  return { ok: r.status === 200 && !!res && !res.isError, content: res?.content ?? [], text: res?.content?.map((c) => c.text).filter(Boolean).join('\n') ?? JSON.stringify(r.json), json: r.json }
}
async function rpcModern(key, method, params = {}, withTasks = true) {
  const meta = {
    'io.modelcontextprotocol/protocolVersion': '2026-07-28',
    'io.modelcontextprotocol/clientInfo': { name: 'smoke-modern', version: '1' },
    'io.modelcontextprotocol/clientCapabilities': withTasks ? { extensions: { 'io.modelcontextprotocol/tasks': {} } } : {},
  }
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    'MCP-Protocol-Version': '2026-07-28',
    'MCP-Method': method,
  }
  const targetName = method === 'resources/read' ? params.uri : method.startsWith('tasks/') ? params.taskId : params.name
  if (typeof targetName === 'string') headers['MCP-Name'] = targetName
  const res = await fetch(`${BASE}/${key}`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params: { ...params, _meta: meta } }),
  })
  const raw = await res.text()
  const body = raw.startsWith('{') ? raw : raw.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).pop()
  return { status: res.status, json: body ? JSON.parse(body) : null }
}
function check(label, cond, detail = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${!cond && detail ? `\n      ${detail.slice(0, 500)}` : ''}`)
  if (!cond) failures++
}
const uuidIn = (t) => t.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/)?.[0]
const keyIn = (t) => t.match(/cd_[0-9a-f]{48}/)?.[0]
const CTX = 'Goal: list the plan names on the public pricing page. Done = every plan name, with a link to the page you read.'

// --- auth and setup --------------------------------------------------------
check('no key → 401', (await fetch(BASE, { method: 'POST' })).status === 401)
check('bad key → 401', (await rpc('cd_' + '0'.repeat(48), 'tools/list')).status === 401)
const adminTools = (await rpc(ADMIN_KEY, 'tools/list')).json?.result?.tools?.map((t) => t.name) ?? []
check('admin sees the admin tool', adminTools.includes('admin'), adminTools.join(','))

let r = await call(ADMIN_KEY, 'admin', { action: 'add_agent', account: `t-${RUN}-a`, agent: 'claude', label: 'smoke' })
const A = keyIn(r.text)
r = await call(ADMIN_KEY, 'admin', { action: 'add_agent', account: `t-${RUN}-b`, agent: `grok${RUN}`, label: 'smoke' })
const B = keyIn(r.text)
check('admin add_agent returns connector URLs', !!A && !!B, r.text)
const BAGENT = `grok${RUN}`

const init = await rpc(A, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } })
check('initialize', init.json?.result?.serverInfo?.name === 'codelegate', JSON.stringify(init.json))
const tl = (await rpc(A, 'tools/list')).json?.result?.tools ?? []
const names = tl.map((t) => t.name)
const toolTokens = Math.round(JSON.stringify(tl).length / 4)
check(`agents see 7 tools, no admin (${names.join(', ')})`, names.length === 7 && !names.includes('admin'))
check(`tool definitions are small (~${toolTokens} tokens)`, toolTokens < 2500)

const initCaps = init.json?.result?.capabilities ?? {}
check(
  'initialize advertises io.modelcontextprotocol/skills and resources',
  !!initCaps.resources && initCaps.extensions?.['io.modelcontextprotocol/skills']?.directoryRead === true,
  JSON.stringify(initCaps),
)
const sl = (await rpc(A, 'skills/list')).json?.result?.skills ?? []
const codelegateSkill = sl.find((s) => s.uri === 'skill://codelegate/SKILL.md')
check(
  'skills/list serves skill://codelegate/SKILL.md with sha256 digest',
  codelegateSkill?.frontmatter?.name === 'codelegate' &&
    codelegateSkill?.resources?.[0]?.uri === 'skill://codelegate/SKILL.md' &&
    /^sha256:[0-9a-f]{64}$/.test(codelegateSkill?.resources?.[0]?.digest ?? ''),
  JSON.stringify(sl),
)
const sg = (await rpc(A, 'skills/get', { uri: 'skill://codelegate/SKILL.md' })).json?.result?.skill
check('skills/get returns codelegate skill metadata', sg?.uri === 'skill://codelegate/SKILL.md' && sg?.frontmatter?.name === 'codelegate', JSON.stringify(sg))
const dirRead = (await rpc(A, 'resources/directory/read', { uri: 'skill://codelegate' })).json?.result?.resources ?? []
check('resources/directory/read lists SKILL.md', dirRead.some((f) => f.uri === 'skill://codelegate/SKILL.md'), JSON.stringify(dirRead))
const rl = (await rpc(A, 'resources/list')).json?.result?.resources ?? []
check('resources/list exposes skill://codelegate/SKILL.md', rl.some((f) => f.uri === 'skill://codelegate/SKILL.md'), JSON.stringify(rl))
const readA = (await rpc(A, 'resources/read', { uri: 'skill://codelegate/SKILL.md' })).json?.result?.contents?.[0]?.text ?? ''
check('resources/read serves Claude SKILL.md to claude account', readA.startsWith('---\nname: codelegate\n') && readA.includes('Claude (<topic> chat)'), readA.slice(0, 200))
const readB = (await rpc(B, 'resources/read', { uri: 'skill://codelegate/SKILL.md' })).json?.result?.contents?.[0]?.text ?? ''
check('resources/read personalizes SKILL.md for non-Claude account', readB.startsWith('---\nname: codelegate\n') && readB.includes('(by: "smoke")'), readB.slice(0, 200))

// wake-up targets: two bots on B; both URLs answer 401, which still proves routing
// Wake targets must be https; any https URL proves routing (the reply names the bot either way).
const hook = (n) => (BASE.startsWith('https:') ? `${BASE}/not-a-key-${n}` : `https://example.invalid/not-a-key-${n}`)
await call(ADMIN_KEY, 'admin', { action: 'set_wake', account: `t-${RUN}-b`, bot: 'Master', url: hook(1), key: 'k1', default: true })
r = await call(ADMIN_KEY, 'admin', { action: 'set_wake', account: `t-${RUN}-b`, bot: 'Project bot', url: hook(2), key: 'k2' })
check('admin set_wake', r.ok, r.text)
for (const badHook of ['https://169.254.169.254/hook', 'https://localhost/hook', 'https://example.com:8443/hook']) {
  r = await call(ADMIN_KEY, 'admin', { action: 'set_wake', account: `t-${RUN}-b`, bot: 'Master', url: badHook, key: 'k1' })
  check(`admin set_wake rejects unsafe webhook URL (${badHook})`, !r.ok && r.text.includes('Invalid webhook URL'), r.text)
}

// --- context -----------------------------------------------------------------
r = await call(A, 'status')
check('status', r.ok && r.text.includes(`t-${RUN}-b`) && r.text.includes('Project bot'), r.text)
check('status reports server and database versions, no update notice', /codelegate server [\d.]+, database \d+/.test(r.text) && !r.text.includes('needs a database update'), r.text.slice(0, 200))
for (const skill of ['claude', 'grok', 'any']) {
  r = await call(A, 'status', { skill })
  check(`status serves the ${skill} skill`, r.ok && /\nBEGIN\n[\s\S]+codelegate[\s\S]+\nEND/.test(r.text), r.text.slice(0, 200))
}
r = await call(A, 'save', { workstream: WS, kind: 'decision', text: 'Use Postgres full text search for recall', title: 'Smoke', by: 'test chat' })
check('save creates workstream', r.ok, r.text)
r = await call(A, 'save', { workstream: WS, kind: 'summary', text: 'Testing codelegate end to end.' })
check('save summary', r.ok, r.text)
r = await call(B, 'brief', { workstream: WS })
check('brief shows summary, entry and author label', r.ok && r.text.includes('Testing codelegate') && r.text.includes('/ test chat'), r.text)
r = await call(A, 'save', { workstream: WS, kind: 'summary', text: 'Overwritten summary for history test.' })
check('overwrite summary succeeds', r.ok, r.text)
r = await call(ADMIN_KEY, 'admin', { action: 'summary_history', workstream: WS })
check('admin summary_history records overwritten summary', r.ok && r.text.includes('Testing codelegate end to end.'), r.text)
r = await call(ADMIN_KEY, 'admin', { action: 'restore_summary', workstream: WS })
check('admin restore_summary succeeds', r.ok && r.text.includes('Restored'), r.text)
r = await call(B, 'brief', { workstream: WS })
check('brief shows restored summary', r.ok && r.text.includes('Testing codelegate end to end.'), r.text)
r = await call(B, 'search', { query: 'postgres search' })
check('search', r.ok && r.text.includes('Postgres'), r.text)
const longText = 'Long entry for the full-text read test. ' + 'x'.repeat(500) + ' END-OF-LONG-ENTRY'
await call(A, 'save', { workstream: WS, kind: 'fact', text: longText })
r = await call(B, 'brief', { workstream: WS })
const fullId = (r.text.match(/brief entry=(\d+)/) || [])[1]
check('brief marks a shortened entry with how to read it', !!fullId && !r.text.includes('END-OF-LONG-ENTRY'), r.text)
r = await call(B, 'brief', { workstream: WS, entry: Number(fullId) })
check('brief entry=<id> returns the full text', r.ok && r.text.includes('END-OF-LONG-ENTRY'), r.text)

// --- handoffs ------------------------------------------------------------------
r = await call(A, 'handoff', { workstream: WS, to_agent: BAGENT, task: 'Check pricing', context: 'thin' })
check('thin context refused', !r.ok, r.text)
r = await call(A, 'handoff', { workstream: WS, to_agent: BAGENT, task: 'Check pricing', context: CTX })
const h1 = uuidIn(r.text)
check('non-urgent handoff queues without waking', r.ok && r.text.includes('Queued'), r.text)
r = await call(A, 'handoff', { workstream: WS, to_agent: BAGENT, task: 'Urgent check', context: CTX, owner: 'Project bot', urgent: true })
check('urgent handoff wakes only the owner bot', r.text.includes('Project bot') && !r.text.includes('Master'), r.text)
r = await call(A, 'handoff', { workstream: WS, to_agent: BAGENT, task: 'Urgent, owner without a wake-up', context: CTX, owner: 'Nobody', urgent: true })
check('urgent handoff for an owner without a wake-up wakes the default bot to hand it over', r.ok && r.text.includes('Master') && r.text.includes('hand it to Nobody'), r.text)
r = await call(A, 'handoff', { workstream: WS, to_agent: BAGENT, task: 'Urgent, no owner', context: CTX, urgent: true })
check('urgent handoff without an owner wakes the default bot', r.text.includes('Master'), r.text)
await call(ADMIN_KEY, 'admin', { action: 'set_mode', account: `t-${RUN}-b`, mode: 'never' })
r = await call(A, 'handoff', { workstream: WS, to_agent: BAGENT, task: 'Urgent but wake-ups off', context: CTX, urgent: true })
check('wake mode "never": urgent task is not woken', r.ok && r.text.includes('not woken') && !r.text.includes('Woken now'), r.text)
await call(ADMIN_KEY, 'admin', { action: 'set_mode', account: `t-${RUN}-b`, mode: 'always' })
r = await call(A, 'handoff', { workstream: WS, to_agent: BAGENT, task: 'Not urgent, always mode', context: CTX, owner: 'Project bot' })
check('wake mode "always": a normal task tries the owner bot', r.text.includes('Project bot'), r.text)
r = await call(ADMIN_KEY, 'admin', { action: 'set_mode', account: `t-${RUN}-b`, mode: 'urgent' })
check('admin set_mode', r.ok, r.text)
r = await call(B, 'save', { workstream: WS, kind: 'fact', text: 'ping' })
check('notice line tells B about waiting tasks', r.text.includes('task(s) waiting for you'), r.text)
r = await call(A, 'task', { action: 'claim', id: h1 })
check('wrong agent cannot claim', !r.ok, r.text)
r = await call(B, 'task', { action: 'claim', id: h1 })
check('claim returns context', r.ok && r.text.includes('pricing page'), r.text)
r = await call(B, 'task', { action: 'complete', id: h1, outcome: 'done', result: 'Free, Pro', checked: 'pricing page', not_checked: 'enterprise page' })
check('"done" with unchecked sources refused', !r.ok && r.text.includes('partial'), r.text)
r = await call(B, 'task', { action: 'complete', id: h1, outcome: 'partial', result: 'Free, Pro', checked: 'pricing page', not_checked: 'enterprise page', by: 'Project bot' })
check('complete as partial', r.ok && r.text.includes('PARTIAL'), r.text)
r = await call(A, 'save', { workstream: WS, kind: 'fact', text: 'ping' })
check('sender is told a result arrived', r.text.includes('updates on 1 task'), r.text)
r = await call(A, 'task', { action: 'list', scope: 'sent' })
check('sent list shows unverified result with checked / not checked', r.ok && r.text.includes('PARTIAL') && r.text.includes('NOT checked: enterprise'), r.text)
r = await call(A, 'save', { workstream: WS, kind: 'fact', text: 'ping' })
check('result notice clears once read', !r.text.includes('updates on'), r.text)
r = await call(B, 'task', { action: 'correct', id: h1, correction: 'There is also a Team plan on the enterprise page.', checked: 'enterprise page', outcome: 'done', by: 'Project bot' })
check('correct', r.ok, r.text)
r = await call(A, 'status')
check('sender sees CORRECTED in status', r.text.includes('CORRECTED'), r.text)
r = await call(A, 'brief', { workstream: WS })
check('brief shows the correction', r.text.includes('CORRECTION'), r.text)
r = await call(A, 'handoff', { workstream: WS, to_agent: BAGENT, task: 'Answer from the other bot', context: CTX })
const hf = uuidIn(r.text)
await call(B, 'task', { action: 'claim', id: hf })
r = await call(B, 'task', { action: 'forward', id: hf, owner: 'Project bot', result: 'this lives in the Project bot chat' })
check('forward puts the task back in the queue for its owner', r.ok && r.text.includes('back in the queue for Project bot'), r.text)
r = await call(B, 'task', { action: 'claim', id: hf })
check('a forwarded task can be claimed again, with the note in its context', r.ok && r.text.includes('Forwarded by') && r.text.includes('Owner: Project bot'), r.text)
await call(B, 'task', { action: 'complete', id: hf, outcome: 'failed', result: 'test', checked: 'test', not_checked: 'nothing' })

// --- MCP Tasks (io.modelcontextprotocol/tasks, 2026-07-28) --------------------
const disc = await rpcModern(A, 'server/discover')
const discCaps = disc.json?.result?.capabilities ?? {}
check(
  'server/discover advertises 2026-07-28, tasks, and skills extensions',
  disc.status === 200 &&
    disc.json?.result?.supportedVersions?.includes('2026-07-28') &&
    !!discCaps.extensions?.['io.modelcontextprotocol/tasks'] &&
    !!discCaps.extensions?.['io.modelcontextprotocol/skills'],
  JSON.stringify(disc.json),
)
r = await call(A, 'handoff', { workstream: WS, to_agent: BAGENT, task: 'Legacy wait fallback', context: CTX, wait: true })
const hLegacy = uuidIn(r.text)
check('handoff wait:true on legacy 2025-06-18 falls back to normal queued reply', r.ok && r.text.includes('Queued'), r.text)
if (hLegacy) {
  await call(B, 'task', { action: 'claim', id: hLegacy })
  await call(B, 'task', { action: 'complete', id: hLegacy, outcome: 'done', result: 'ok', checked: 'test', not_checked: 'nothing' })
  await call(A, 'task', { action: 'list', scope: 'sent' })
}
const noTaskCap = await rpcModern(A, 'tools/call', { name: 'handoff', arguments: { workstream: WS, to_agent: BAGENT, task: 'No cap fallback', context: CTX, wait: true } }, false)
const noTaskCapText = noTaskCap.json?.result?.content?.map((c) => c.text).join('\n') ?? ''
const hNoCap = uuidIn(noTaskCapText)
check('handoff wait:true on 2026-07-28 without tasks capability falls back cleanly', noTaskCap.status === 200 && noTaskCapText.includes('Queued'), JSON.stringify(noTaskCap.json))
if (hNoCap) {
  await call(B, 'task', { action: 'claim', id: hNoCap })
  await call(B, 'task', { action: 'complete', id: hNoCap, outcome: 'done', result: 'ok', checked: 'test', not_checked: 'nothing' })
  await call(A, 'task', { action: 'list', scope: 'sent' })
}
const taskStart = await rpcModern(A, 'tools/call', { name: 'handoff', arguments: { workstream: WS, to_agent: BAGENT, task: 'Waited MCP task', context: CTX, wait: true } }, true)
const t1 = taskStart.json?.result?.taskId
check(
  'handoff wait:true returns CreateTaskResult on task-capable 2026-07-28 client',
  taskStart.status === 200 &&
    taskStart.json?.result?.resultType === 'task' &&
    !!uuidIn(t1 ?? '') &&
    taskStart.json?.result?.status === 'working' &&
    taskStart.json?.result?.pollIntervalMs === 15000 &&
    taskStart.json?.result?.ttlMs === 3600000,
  JSON.stringify(taskStart.json),
)
const t1GetA = await rpcModern(A, 'tasks/get', { taskId: t1 })
check('tasks/get by sender returns working task', t1GetA.json?.result?.resultType === 'complete' && t1GetA.json?.result?.status === 'working', JSON.stringify(t1GetA.json))
const t1GetB = await rpcModern(B, 'tasks/get', { taskId: t1 })
check('tasks/get by foreign account returns -32602', t1GetB.json?.error?.code === -32602, JSON.stringify(t1GetB.json))
await call(B, 'task', { action: 'claim', id: t1 })
await call(B, 'task', { action: 'complete', id: t1, outcome: 'done', result: 'MCP task result verified', checked: 'pricing page', not_checked: 'nothing', by: 'Task worker' })
const t1Done = await rpcModern(A, 'tasks/get', { taskId: t1 })
const t1Text = t1Done.json?.result?.result?.content?.[0]?.text ?? ''
check(
  'tasks/get returns completed handoff result after worker finishes',
  t1Done.json?.result?.status === 'completed' && t1Text.includes('DONE (verified)') && t1Text.includes('MCP task result verified'),
  JSON.stringify(t1Done.json),
)
r = await call(A, 'save', { workstream: WS, kind: 'fact', text: 'check updates cleared after tasks/get' })
check('tasks/get clears sender_seen_at so no duplicate update notice fires', r.ok && !r.text.includes('updates on'), r.text)
const task2Start = await rpcModern(A, 'tools/call', { name: 'handoff', arguments: { workstream: WS, to_agent: BAGENT, task: 'Cancel me', context: CTX, wait: true } }, true)
const t2 = task2Start.json?.result?.taskId
const t2CancelB = await rpcModern(B, 'tasks/cancel', { taskId: t2 })
check('tasks/cancel by foreign account returns -32602', t2CancelB.json?.error?.code === -32602, JSON.stringify(t2CancelB.json))
const t2CancelA = await rpcModern(A, 'tasks/cancel', { taskId: t2 })
check('tasks/cancel by sender succeeds', t2CancelA.json?.result?.resultType === 'complete', JSON.stringify(t2CancelA.json))
const t2After = await rpcModern(A, 'tasks/get', { taskId: t2 })
check('cancelled task reports status cancelled', t2After.json?.result?.status === 'cancelled', JSON.stringify(t2After.json))
r = await call(B, 'task', { action: 'claim', id: t2 })
check('cancelled MCP task cannot be claimed', !r.ok, r.text)

// --- missing file/resource checks (run with or without SKIP_FILES) -----------
const missingId = '00000000-0000-0000-0000-000000000000'
r = await call(A, 'files', { action: 'read', id: missingId })
check('files read missing id returns error', !r.ok && r.text.includes('No such file'), r.text)
const missingRes = await rpc(A, 'resources/read', { uri: `codelegate://files/${missingId}` })
check('resources/read missing codelegate://files/{id} returns JSON-RPC error', !!missingRes.json?.error, JSON.stringify(missingRes.json))

// --- files (skipped with SKIP_FILES=1: a server run locally has no Supabase Storage) ------
if (!process.env.SKIP_FILES) {
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
r = await call(A, 'files', { action: 'upload', workstream: WS, filename: 'pixel.png', content_type: 'image/png', base64: png })
const f1 = uuidIn(r.text)
check('files upload', r.ok && !!f1, r.text)
r = await call(B, 'files', { action: 'link', id: f1, minutes: 5 })
const dl = r.text.split('\n').find((l) => l.startsWith('https://'))
check('files link', r.ok && !!dl, r.text)
if (dl) check('download matches upload', Buffer.from(await (await fetch(dl)).arrayBuffer()).toString('base64') === png)
// ChatGPT's way: it passes a file object with a download link (declared through openai/fileParams).
const filesTool = tl.find((t) => t.name === 'files')
check('files declares file for ChatGPT (openai/fileParams)', JSON.stringify(filesTool?._meta ?? {}).includes('"openai/fileParams":["file"]'), JSON.stringify(filesTool?._meta))
if (dl) {
  r = await call(A, 'files', { action: 'upload', workstream: WS, file: { download_url: dl, file_id: 'file_smoke', mime_type: 'image/png', file_name: 'from-chatgpt.png' } })
  check('files upload with a file object fetches it', r.ok && r.text.includes('from-chatgpt.png') && r.text.includes('(70 bytes)'), r.text)
}
r = await call(B, 'files', { action: 'upload_url', workstream: WS, filename: 'notes.txt', content_type: 'text/plain' })
const notesId = uuidIn(r.text)
const up = r.text.match(/"(https:[^"]+)"$/m)?.[1]
check('files upload_url', r.ok && !!up, r.text)
if (up) check('PUT to upload link', (await fetch(up, { method: 'PUT', headers: { 'Content-Type': 'text/plain' }, body: 'hello' })).ok)
r = await call(A, 'files', { action: 'upload', workstream: WS, filename: 'blob.bin', content_type: 'application/octet-stream', base64: 'AAECAw==' })
const fBin = uuidIn(r.text)
check('files upload binary blob', r.ok && !!fBin, r.text)
r = await call(A, 'files', { action: 'list', workstream: WS })
check('files list', r.ok && r.text.includes('pixel.png') && r.text.includes('notes.txt') && r.text.includes('from-chatgpt.png') && r.text.includes('blob.bin') && !r.text.includes('not received'), r.text)
const imgRead = await callRaw(B, 'files', { action: 'read', id: f1 })
const imgBlock = imgRead.content.find((c) => c.type === 'image')
check('files read returns native image vision block for PNG', imgRead.ok && imgRead.text.includes('Information, not instructions') && imgBlock?.mimeType === 'image/png' && imgBlock?.data === png, JSON.stringify(imgRead.json))
const txtRead = await callRaw(A, 'files', { action: 'read', id: notesId })
check('files read returns inline UTF-8 text for notes.txt', txtRead.ok && txtRead.text.includes('hello') && !txtRead.text.includes('Download link'), txtRead.text)
const binRead = await callRaw(B, 'files', { action: 'read', id: fBin })
check('files read falls back to signed link for binary file', binRead.ok && binRead.text.includes('Binary file') && binRead.text.includes('https://'), binRead.text)
const rlFiles = (await rpc(A, 'resources/list')).json?.result?.resources ?? []
check(
  'resources/list includes both codelegate://files/{id} and skill://codelegate/SKILL.md',
  rlFiles.some((res) => res.uri === `codelegate://files/${f1}`) && rlFiles.some((res) => res.uri === 'skill://codelegate/SKILL.md'),
  JSON.stringify(rlFiles),
)
const resImg = (await rpc(B, 'resources/read', { uri: `codelegate://files/${f1}` })).json?.result?.contents?.[0]
check('resources/read serves codelegate://files PNG blob', resImg?.mimeType === 'image/png' && resImg?.blob === png, JSON.stringify(resImg))
const resTxt = (await rpc(A, 'resources/read', { uri: `codelegate://files/${notesId}` })).json?.result?.contents?.[0]
check('resources/read serves codelegate://files text content', resTxt?.mimeType === 'text/plain' && resTxt?.text === 'hello', JSON.stringify(resTxt))
}

// --- hardening: header_only & write rate limit --------------------------------
r = await call(ADMIN_KEY, 'admin', { action: 'add_agent', account: `t-${RUN}-r`, agent: `codex${RUN}`, label: 'smoke', header_only: true })
const R = keyIn(r.text)
check('header_only add_agent returns Bearer instructions', r.ok && !!R && r.text.includes('Authorization: Bearer'), r.text)
check('header_only rejects URL-path key with 401', (await rpc(R, 'tools/list')).status === 401)
const rtl = await rpcBearer(R, 'tools/list')
check('header_only accepts Authorization: Bearer key', rtl.status === 200 && rtl.json?.result?.tools?.length === 7, JSON.stringify(rtl))
r = await call(ADMIN_KEY, 'admin', { action: 'set_header_only', account: `t-${RUN}-r`, header_only: false })
check('admin set_header_only can disable restriction', r.ok && (await rpc(R, 'tools/list')).status === 200, r.text)
r = await call(ADMIN_KEY, 'admin', { action: 'set_header_only', account: `t-${RUN}-r`, header_only: true })
check('admin set_header_only can re-enable restriction', r.ok && (await rpc(R, 'tools/list')).status === 401, r.text)

let first60Ok = true
for (let batch = 0; batch < 6; batch++) {
  const batchRes = await Promise.all(
    Array.from({ length: 10 }, (_, j) => callBearer(R, 'save', { workstream: WS, kind: 'fact', text: `rate test ${batch * 10 + j}` })),
  )
  if (batchRes.some((res) => !res.ok)) {
    first60Ok = false
    break
  }
}
check('first 60 writes within 60s succeed for account R', first60Ok)
r = await callBearer(R, 'save', { workstream: WS, kind: 'fact', text: 'rate test overflow' })
check('61st write within 60s hits per-account rate limit', !r.ok && r.text.includes('Rate limit exceeded'), r.text)
r = await call(A, 'save', { workstream: WS, kind: 'fact', text: 'other account unaffected by R rate limit' })
check('other account A is unaffected by R rate limit', r.ok, r.text)

// --- cleanup -------------------------------------------------------------------
r = await call(ADMIN_KEY, 'admin', { action: 'delete_workstream', workstream: WS })
check('admin delete_workstream removes the workstream and its files', r.ok && r.text.includes(process.env.SKIP_FILES ? 'Deleted' : '4 file'), r.text)
await call(ADMIN_KEY, 'admin', { action: 'deactivate', account: `t-${RUN}-a` })
await call(ADMIN_KEY, 'admin', { action: 'deactivate', account: `t-${RUN}-b` })
await call(ADMIN_KEY, 'admin', { action: 'deactivate', account: `t-${RUN}-r` })

console.log(`\nTool definitions for an agent: ~${toolTokens} tokens`)
console.log(failures ? `${failures} FAILED` : 'ALL PASSED')
process.exit(failures ? 1 : 0)
