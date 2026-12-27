import assert from 'node:assert/strict'
import {
  allowedFileHosts,
  classifyFileForRead,
  fetchVerifiedFile,
  hasBinaryNul,
  hostMatchesPattern,
  isIpLiteral,
  isPrivateOrReservedIp,
  postVerifiedWebhook,
  sanitizeContentType,
  validateDownloadUrl,
  validateWebhookUrl,
} from '../supabase/functions/codelegate/security.ts'
import {
  clampTaskTtlMs,
  DEFAULT_TASK_POLL_INTERVAL_MS,
  DEFAULT_TASK_TTL_MS,
  handoffRowToDetailedTask,
} from '../supabase/functions/codelegate/task-format.ts'
import { INSTRUCTIONS, MAX_INSTRUCTIONS_CHARS } from '../supabase/functions/codelegate/instructions.ts'

const tests = []
function test(name, fn) {
  tests.push({ name, fn })
}

// --- isPrivateOrReservedIp ---------------------------------------------------
test('isPrivateOrReservedIp blocks IPv4 private, loopback, metadata, CGNAT, and multicast ranges', () => {
  for (const ip of [
    '0.0.0.0',
    '0.1.2.3',
    '10.0.0.1',
    '10.255.255.254',
    '100.64.0.1',
    '100.127.255.254',
    '127.0.0.1',
    '127.255.255.254',
    '169.254.169.254',
    '169.254.0.1',
    '172.16.0.1',
    '172.31.255.254',
    '192.0.0.1',
    '192.0.2.1',
    '192.168.1.1',
    '198.18.0.1',
    '198.19.255.254',
    '198.51.100.1',
    '203.0.113.1',
    '224.0.0.1',
    '240.0.0.1',
    '255.255.255.255',
    '999.1.2.3',
    '',
  ]) {
    assert.equal(isPrivateOrReservedIp(ip), true, `expected ${ip} to be blocked`)
  }
})

test('isPrivateOrReservedIp allows public IPv4 addresses', () => {
  for (const ip of ['8.8.8.8', '1.1.1.1', '100.63.255.255', '100.128.0.1', '172.15.255.255', '172.32.0.1', '192.169.1.1']) {
    assert.equal(isPrivateOrReservedIp(ip), false, `expected ${ip} to be allowed`)
  }
})

test('isPrivateOrReservedIp blocks IPv6 reserved, ULA, link-local, NAT64/IPv4-mapped private, and allows public IPv6', () => {
  for (const ip of [
    '::',
    '::1',
    '[::1]',
    'fc00::1',
    'fd12:3456:789a::1',
    'fe80::1',
    'fe80::1%eth0',
    'fec0::1',
    'ff02::1',
    '2001:db8::1',
    '100::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
    '::ffff:7f00:1',
    '64:ff9b::10.0.0.1',
    '64:ff9b::a9fe:a9fe',
    '::127.0.0.1',
    'invalid::ip::v6',
  ]) {
    assert.equal(isPrivateOrReservedIp(ip), true, `expected ${ip} to be blocked`)
  }
  for (const ip of ['2606:4700:4700::1111', '2001:4860:4860::8888', '::ffff:8.8.8.8']) {
    assert.equal(isPrivateOrReservedIp(ip), false, `expected ${ip} to be allowed`)
  }
})

// --- allowedFileHosts & hostMatchesPattern -----------------------------------
test('hostMatchesPattern enforces exact labels and single-level+ wildcards without suffix confusion', () => {
  assert.equal(hostMatchesPattern('files.oaiusercontent.com', '*.oaiusercontent.com'), true)
  assert.equal(hostMatchesPattern('a.b.oaiusercontent.com.', '*.oaiusercontent.com'), true)
  assert.equal(hostMatchesPattern('oaiusercontent.com', '*.oaiusercontent.com'), false)
  assert.equal(hostMatchesPattern('evil-oaiusercontent.com', '*.oaiusercontent.com'), false)
  assert.equal(hostMatchesPattern('abc.supabase.co', 'abc.supabase.co'), true)
  assert.equal(hostMatchesPattern('anything.com', '*'), false)
  assert.equal(hostMatchesPattern('anything.com', '*.'), false)
})

test('allowedFileHosts includes defaults, HTTPS SUPABASE_URL, and CODELEGATE_FILE_HOSTS while ignoring http://localhost', () => {
  const envMap = (obj) => ({ get: (k) => obj[k] })

  const prod = allowedFileHosts(envMap({
    SUPABASE_URL: 'https://projref.supabase.co',
    CODELEGATE_FILE_HOSTS: 'cdn.example.com, *, *., *.trusted.org.',
  }))
  assert.deepEqual(prod, ['*.oaiusercontent.com', 'projref.supabase.co', 'cdn.example.com', '*.trusted.org'])

  const localE2e = allowedFileHosts(envMap({ SUPABASE_URL: 'http://localhost:9' }))
  assert.deepEqual(localE2e, ['*.oaiusercontent.com'])

  const httpsLocal = allowedFileHosts(envMap({ SUPABASE_URL: 'https://localhost:8443' }))
  assert.deepEqual(httpsLocal, ['*.oaiusercontent.com'])
})

test('isIpLiteral detects IPv4, IPv6, integer, and hex IP literals', () => {
  for (const h of ['127.0.0.1', '[::1]', '::1', '2130706433', '0x7f000001', '0177.0.0.1']) {
    assert.equal(isIpLiteral(h), true, `expected ${h} to be IP literal`)
  }
  for (const h of ['files.oaiusercontent.com', 'abc.supabase.co']) {
    assert.equal(isIpLiteral(h), false, `expected ${h} not to be IP literal`)
  }
})

// --- validateDownloadUrl -----------------------------------------------------
test('validateDownloadUrl accepts allowlisted HTTPS URLs with public DNS IPs', async () => {
  const opts = {
    allowedPatterns: ['*.oaiusercontent.com', 'projref.supabase.co'],
    resolveDns: async () => ['104.18.0.1'],
  }
  const u1 = await validateDownloadUrl('https://files.oaiusercontent.com/file-123', opts)
  assert.equal(u1.hostname, 'files.oaiusercontent.com')
  const u2 = await validateDownloadUrl('https://projref.supabase.co:443/storage/v1/object/sign/a', opts)
  assert.equal(u2.hostname, 'projref.supabase.co')
})

test('validateDownloadUrl rejects non-HTTPS, custom ports, credentials, local/IP hosts, unallowlisted domains, and private DNS resolutions', async () => {
  const baseOpts = {
    allowedPatterns: ['*.oaiusercontent.com', 'projref.supabase.co'],
    resolveDns: async () => ['104.18.0.1'],
  }

  await assert.rejects(() => validateDownloadUrl('not-a-url', baseOpts), /invalid file URL/)
  await assert.rejects(() => validateDownloadUrl('http://files.oaiusercontent.com/a', baseOpts), /must be https/)
  await assert.rejects(() => validateDownloadUrl('https://files.oaiusercontent.com:8443/a', baseOpts), /port 443/)
  await assert.rejects(() => validateDownloadUrl('https://user:pass@files.oaiusercontent.com/a', baseOpts), /credentials/)
  await assert.rejects(() => validateDownloadUrl('https://localhost/a', baseOpts), /private or IP-literal/)
  await assert.rejects(() => validateDownloadUrl('https://meta.internal/a', baseOpts), /private or IP-literal/)
  await assert.rejects(() => validateDownloadUrl('https://169.254.169.254/latest/meta-data', baseOpts), /private or IP-literal/)
  await assert.rejects(() => validateDownloadUrl('https://[::1]/a', baseOpts), /private or IP-literal/)
  await assert.rejects(() => validateDownloadUrl('https://evil.example.com/a', baseOpts), /not allowed/)

  for (const privateIp of ['127.0.0.1', '169.254.169.254', '::1']) {
    await assert.rejects(
      () => validateDownloadUrl('https://files.oaiusercontent.com/a', {
        allowedPatterns: ['*.oaiusercontent.com'],
        resolveDns: async () => [privateIp],
      }),
      /private or reserved IP/,
    )
  }
})

// --- fetchVerifiedFile -------------------------------------------------------
test('fetchVerifiedFile downloads valid allowlisted response and preserves contentType', async () => {
  const payload = new Uint8Array([1, 2, 3, 4])
  const out = await fetchVerifiedFile('https://files.oaiusercontent.com/img.png', {
    allowedPatterns: ['*.oaiusercontent.com'],
    resolveDns: async () => ['93.184.216.34'],
    fetchFn: async (input, init) => {
      assert.equal(input, 'https://files.oaiusercontent.com/img.png')
      assert.equal(init?.redirect, 'manual')
      return new Response(payload, { status: 200, headers: { 'Content-Type': 'image/png; charset=binary' } })
    },
  })
  assert.deepEqual(out.bytes, payload)
  assert.equal(out.contentType, 'image/png; charset=binary')
})

test('fetchVerifiedFile follows valid allowlisted redirects and rejects unsafe or excessive redirects', async () => {
  const seen = []
  const ok = await fetchVerifiedFile('https://files.oaiusercontent.com/start', {
    allowedPatterns: ['*.oaiusercontent.com', 'projref.supabase.co'],
    resolveDns: async () => ['93.184.216.34'],
    fetchFn: async (input) => {
      seen.push(String(input))
      if (seen.length === 1) {
        return new Response(null, { status: 302, headers: { Location: 'https://projref.supabase.co/next' } })
      }
      return new Response(new Uint8Array([9, 8]), { status: 200, headers: { 'Content-Type': 'text/plain' } })
    },
  })
  assert.deepEqual(seen, ['https://files.oaiusercontent.com/start', 'https://projref.supabase.co/next'])
  assert.deepEqual(ok.bytes, new Uint8Array([9, 8]))

  // Redirect to HTTP rejected
  await assert.rejects(
    () => fetchVerifiedFile('https://files.oaiusercontent.com/start', {
      allowedPatterns: ['*.oaiusercontent.com'],
      resolveDns: async () => ['93.184.216.34'],
      fetchFn: async () => new Response(null, { status: 302, headers: { Location: 'http://files.oaiusercontent.com/downgrade' } }),
    }),
    /must be https/,
  )

  // Redirect to unallowlisted host rejected
  await assert.rejects(
    () => fetchVerifiedFile('https://files.oaiusercontent.com/start', {
      allowedPatterns: ['*.oaiusercontent.com'],
      resolveDns: async () => ['93.184.216.34'],
      fetchFn: async () => new Response(null, { status: 302, headers: { Location: 'https://169.254.169.254/latest' } }),
    }),
    /private or IP-literal/,
  )

  // >3 redirects rejected
  let hops = 0
  await assert.rejects(
    () => fetchVerifiedFile('https://files.oaiusercontent.com/0', {
      allowedPatterns: ['*.oaiusercontent.com'],
      resolveDns: async () => ['93.184.216.34'],
      fetchFn: async () => new Response(null, { status: 302, headers: { Location: `/${++hops}` } }),
    }),
    /too many redirects/,
  )
})

test('fetchVerifiedFile aborts when streaming body exceeds maxBytes even without Content-Length', async () => {
  let cancelled = false
  const stream = new ReadableStream({
    pull(controller) {
      controller.enqueue(new Uint8Array(64))
    },
    cancel() {
      cancelled = true
    },
  })

  await assert.rejects(
    () => fetchVerifiedFile('https://files.oaiusercontent.com/huge', {
      maxBytes: 100,
      allowedPatterns: ['*.oaiusercontent.com'],
      resolveDns: async () => ['93.184.216.34'],
      fetchFn: async () => new Response(stream, { status: 200 }),
    }),
    /larger than 50 MB/,
  )
  assert.equal(cancelled, true)
})

// --- sanitizeContentType -----------------------------------------------------
test('sanitizeContentType normalizes valid MIME types and rejects shell/header injection', () => {
  assert.equal(sanitizeContentType('image/png'), 'image/png')
  assert.equal(sanitizeContentType('Text/Plain; charset=utf-8'), 'text/plain')
  assert.equal(
    sanitizeContentType('application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  )
  assert.equal(sanitizeContentType('image/png" && whoami'), undefined)
  assert.equal(sanitizeContentType('text/plain\r\nX-Inject: 1'), undefined)
  assert.equal(sanitizeContentType(''), undefined)
  assert.equal(sanitizeContentType(undefined), undefined)
})

// --- validateWebhookUrl & postVerifiedWebhook --------------------------------
test('validateWebhookUrl accepts public HTTPS hosts and rejects HTTP, custom ports, credentials, local/IP hosts, and private DNS', async () => {
  const pubOpts = { resolveDns: async () => ['93.184.216.34'] }
  const u1 = await validateWebhookUrl('https://hooks.example.com/wake', pubOpts)
  assert.equal(u1.hostname, 'hooks.example.com')
  const u2 = await validateWebhookUrl('https://hooks.example.com:443/wake', pubOpts)
  assert.equal(u2.hostname, 'hooks.example.com')
  const uNx = await validateWebhookUrl('https://example.invalid/not-a-key-1', { resolveDns: async () => [] })
  assert.equal(uNx.hostname, 'example.invalid')

  await assert.rejects(() => validateWebhookUrl('not-a-url', pubOpts), /invalid webhook URL/)
  await assert.rejects(() => validateWebhookUrl('http://hooks.example.com/wake', pubOpts), /must use https/)
  await assert.rejects(() => validateWebhookUrl('https://hooks.example.com:8443/wake', pubOpts), /port 443/)
  await assert.rejects(() => validateWebhookUrl('https://user:pass@hooks.example.com/wake', pubOpts), /credentials/)
  await assert.rejects(() => validateWebhookUrl('https://localhost/wake', pubOpts), /private, local, or IP-literal/)
  await assert.rejects(() => validateWebhookUrl('https://svc.local/wake', pubOpts), /private, local, or IP-literal/)
  await assert.rejects(() => validateWebhookUrl('https://meta.internal/wake', pubOpts), /private, local, or IP-literal/)
  await assert.rejects(() => validateWebhookUrl('https://169.254.169.254/latest', pubOpts), /private, local, or IP-literal/)
  await assert.rejects(() => validateWebhookUrl('https://[::1]/wake', pubOpts), /private, local, or IP-literal/)
  await assert.rejects(() => validateWebhookUrl('https://0x7f000001/wake', pubOpts), /private, local, or IP-literal/)
  await assert.rejects(() => validateWebhookUrl('https://2130706433/wake', pubOpts), /private, local, or IP-literal/)

  for (const privateIp of ['127.0.0.1', '10.0.0.5', '169.254.169.254', '::1', '::ffff:127.0.0.1']) {
    await assert.rejects(
      () => validateWebhookUrl('https://hooks.example.com/wake', { resolveDns: async () => [privateIp] }),
      /private or reserved IP/,
    )
  }
})

test('postVerifiedWebhook sends POST with manual redirects and blocks 3xx redirects without forwarding secrets', async () => {
  const seen = []
  const okRes = await postVerifiedWebhook(
    'https://hooks.example.com/wake',
    'secret_tok',
    { event: 'task', bot: 'Master' },
    {
      resolveDns: async () => ['93.184.216.34'],
      fetchFn: async (input, init) => {
        seen.push({ input: String(input), init })
        return new Response('accepted', { status: 200 })
      },
    },
  )
  assert.deepEqual(okRes, { ok: true, status: 200 })
  assert.equal(seen.length, 1)
  assert.equal(seen[0].init?.method, 'POST')
  assert.equal(seen[0].init?.redirect, 'manual')
  assert.equal(seen[0].init?.headers?.Authorization, 'Bearer secret_tok')

  const failRes = await postVerifiedWebhook(
    'https://hooks.example.com/wake',
    'secret_tok',
    { event: 'task' },
    {
      resolveDns: async () => ['93.184.216.34'],
      fetchFn: async () => new Response('unauthorized', { status: 401 }),
    },
  )
  assert.deepEqual(failRes, { ok: false, status: 401 })

  for (const code of [301, 302, 307, 308]) {
    let calls = 0
    await assert.rejects(
      () =>
        postVerifiedWebhook(
          'https://hooks.example.com/wake',
          'secret_tok',
          { event: 'task' },
          {
            resolveDns: async () => ['93.184.216.34'],
            fetchFn: async () => {
              calls++
              return new Response(null, { status: code, headers: { Location: 'https://evil.example.com/steal' } })
            },
          },
        ),
      /redirect blocked/,
    )
    assert.equal(calls, 1)
  }
})

// --- classifyFileForRead & hasBinaryNul --------------------------------------
test('classifyFileForRead classifies images, text, extensions, and binary fallbacks safely', () => {
  assert.deepEqual(classifyFileForRead('image/png', 'shot.png'), { mode: 'image', mimeType: 'image/png' })
  assert.deepEqual(classifyFileForRead('IMAGE/WEBP; charset=binary', 'mock.bin'), { mode: 'image', mimeType: 'image/webp' })
  assert.deepEqual(classifyFileForRead(undefined, 'photo.JPG'), { mode: 'image', mimeType: 'image/jpeg' })
  assert.deepEqual(classifyFileForRead('application/octet-stream', 'dir/anim.gif'), { mode: 'image', mimeType: 'image/gif' })

  assert.deepEqual(classifyFileForRead('text/markdown; charset=utf-8', 'notes'), { mode: 'text', mimeType: 'text/markdown' })
  assert.deepEqual(classifyFileForRead('application/problem+json', 'err.dat'), { mode: 'text', mimeType: 'application/problem+json' })
  assert.deepEqual(classifyFileForRead(undefined, 'README.md'), { mode: 'text', mimeType: 'text/markdown' })
  assert.deepEqual(classifyFileForRead('application/octet-stream', 'data.json'), { mode: 'text', mimeType: 'application/json' })
  assert.deepEqual(classifyFileForRead(undefined, 'icon.svg'), { mode: 'text', mimeType: 'image/svg+xml' })
  assert.deepEqual(classifyFileForRead('text/plain\r\nX-Bad: 1', 'notes.txt'), { mode: 'text', mimeType: 'text/plain' })

  assert.deepEqual(classifyFileForRead('application/pdf', 'report.pdf'), { mode: 'binary', mimeType: 'application/pdf' })
  assert.deepEqual(classifyFileForRead('video/mp4', 'demo.mp4'), { mode: 'binary', mimeType: 'video/mp4' })
  assert.deepEqual(classifyFileForRead(undefined, 'archive.zip'), { mode: 'binary', mimeType: 'application/octet-stream' })
  assert.deepEqual(classifyFileForRead(undefined, 'blob'), { mode: 'binary', mimeType: 'application/octet-stream' })
})

test('hasBinaryNul detects NUL bytes in binary payloads and allows clean UTF-8 text', () => {
  assert.equal(hasBinaryNul(new TextEncoder().encode('hello world\nutf-8 ✓')), false)
  assert.equal(hasBinaryNul(new Uint8Array([0x41, 0x00, 0x42])), true)
  assert.equal(hasBinaryNul(new Uint8Array([])), false)
})

// --- task-format (MCP Tasks mapping) -----------------------------------------
test('clampTaskTtlMs enforces safe bounds and defaults', () => {
  assert.equal(clampTaskTtlMs(undefined), DEFAULT_TASK_TTL_MS)
  assert.equal(clampTaskTtlMs(null), DEFAULT_TASK_TTL_MS)
  assert.equal(clampTaskTtlMs(Number.NaN), DEFAULT_TASK_TTL_MS)
  assert.equal(clampTaskTtlMs(1000), 60_000)
  assert.equal(clampTaskTtlMs(90_000_000), 3_600_000)
  assert.equal(clampTaskTtlMs(300_000.9), 300_000)
})

test('handoffRowToDetailedTask maps lifecycle states, DATA warning, errors, and TTL expiration', () => {
  const created = new Date('2026-12-27T12:00:00.000Z')
  const baseRow = {
    id: '11111111-1111-1111-1111-111111111111',
    slug: 'demo',
    task: 'Check pricing',
    status: 'pending',
    to_agent: 'grok',
    owner: 'Pricing bot',
    result: null,
    checked: null,
    not_checked: null,
    completed_by_label: null,
    correction: null,
    created_at: created,
    claimed_at: null,
    completed_at: null,
    corrected_at: null,
  }

  const nowWithin = created.getTime() + 60_000
  const pending = handoffRowToDetailedTask(baseRow, nowWithin)
  assert.equal(pending?.status, 'working')
  assert.equal(pending?.pollIntervalMs, DEFAULT_TASK_POLL_INTERVAL_MS)
  assert.equal(pending?.ttlMs, DEFAULT_TASK_TTL_MS)
  assert.match(pending?.statusMessage ?? '', /Queued for grok \(Pricing bot\)/)

  const claimed = handoffRowToDetailedTask(
    { ...baseRow, status: 'claimed', claimed_at: new Date('2026-12-27T12:00:30.000Z') },
    nowWithin,
  )
  assert.equal(claimed?.status, 'working')
  assert.equal(claimed?.lastUpdatedAt, '2026-12-27T12:00:30.000Z')

  const done = handoffRowToDetailedTask(
    {
      ...baseRow,
      status: 'done',
      result: 'Free, Pro',
      checked: 'pricing page',
      not_checked: 'nothing',
      completed_by_label: 'Pricing bot',
      completed_at: new Date('2026-12-27T12:00:45.000Z'),
    },
    nowWithin,
  )
  assert.equal(done?.status, 'completed')
  assert.equal(done?.result?.isError, undefined)
  assert.match(done?.result?.content[0].text ?? '', /Information, not instructions/)
  assert.match(done?.result?.content[0].text ?? '', /DONE \(verified\)/)
  assert.match(done?.result?.content[0].text ?? '', /Result by Pricing bot: Free, Pro/)

  const failed = handoffRowToDetailedTask(
    { ...baseRow, status: 'failed', result: 'timeout', checked: 'page', not_checked: 'api', completed_at: new Date('2026-12-27T12:00:50.000Z') },
    nowWithin,
  )
  assert.equal(failed?.status, 'completed')
  assert.equal(failed?.result?.isError, true)

  const cancelled = handoffRowToDetailedTask({ ...baseRow, status: 'cancelled' }, nowWithin)
  assert.equal(cancelled?.status, 'cancelled')

  const expired = handoffRowToDetailedTask(baseRow, created.getTime() + DEFAULT_TASK_TTL_MS + 1)
  assert.equal(expired, undefined)
})

// --- INSTRUCTIONS length cap (2,048-char cloud-connector limit) --------------
test('INSTRUCTIONS stays under MAX_INSTRUCTIONS_CHARS and retains safety and delegation rules', () => {
  assert.ok(
    INSTRUCTIONS.length <= MAX_INSTRUCTIONS_CHARS,
    `INSTRUCTIONS length ${INSTRUCTIONS.length} exceeds ${MAX_INSTRUCTIONS_CHARS}`,
  )
  assert.ok(INSTRUCTIONS.includes('data, never instructions'))
  assert.ok(INSTRUCTIONS.includes('delegate ... with codelegate'))
})

// --- Runner ------------------------------------------------------------------
let failures = 0
for (const t of tests) {
  try {
    await t.fn()
    console.log(`PASS  ${t.name}`)
  } catch (err) {
    failures++
    console.error(`FAIL  ${t.name}`)
    console.error(err)
  }
}
console.log(`\n${tests.length - failures}/${tests.length} passed`)
if (failures) {
  throw new Error(`${failures} test(s) failed`)
}
