type EnvLike = { get(key: string): string | undefined }
type DenoLike = {
  env?: EnvLike
  resolveDns?: (query: string, recordType: 'A' | 'AAAA') => Promise<string[]>
}
const denoRuntime = (): DenoLike | undefined => (globalThis as { Deno?: DenoLike }).Deno

export const MAX_FILE_BYTES = 50 * 1024 * 1024
export const DEFAULT_FILE_HOST_PATTERNS = ['*.oaiusercontent.com'] as const

const IPV4_RE = /^\d{1,3}(\.\d{1,3}){3}$/
const HEX_GROUP_RE = /^[0-9a-f]{1,4}$/i
const MIME_TYPE_RE = /^[a-z0-9][a-z0-9.+-]{0,63}\/[a-z0-9][a-z0-9.+_-]{0,127}$/

function parseIpv4Octets(ip: string): number[] | null {
  if (!IPV4_RE.test(ip)) return null
  const parts = ip.split('.').map(Number)
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null
  return parts
}

function parseIpv6Groups(ip: string): number[] | null {
  const hasDoubleColon = ip.includes('::')
  if (hasDoubleColon && ip.indexOf('::') !== ip.lastIndexOf('::')) return null

  const parseSide = (parts: string[], allowIpv4Tail: boolean): number[] | null => {
    const out: number[] = []
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]
      if (allowIpv4Tail && i === parts.length - 1 && part.includes('.')) {
        const octets = parseIpv4Octets(part)
        if (!octets) return null
        out.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3])
      } else {
        if (!HEX_GROUP_RE.test(part)) return null
        out.push(parseInt(part, 16))
      }
    }
    return out
  }

  if (hasDoubleColon) {
    const [headStr, tailStr] = ip.split('::')
    const head = headStr ? headStr.split(':') : []
    const tail = tailStr ? tailStr.split(':') : []
    const headGroups = parseSide(head, false)
    const tailGroups = parseSide(tail, true)
    if (!headGroups || !tailGroups) return null
    const missing = 8 - (headGroups.length + tailGroups.length)
    if (missing < 1) return null
    return [...headGroups, ...new Array<number>(missing).fill(0), ...tailGroups]
  }

  const groups = parseSide(ip.split(':'), true)
  return groups && groups.length === 8 ? groups : null
}

function ipv4FromTailGroups(g6: number, g7: number): string {
  return `${(g6 >> 8) & 0xff}.${g6 & 0xff}.${(g7 >> 8) & 0xff}.${g7 & 0xff}`
}

export function isPrivateOrReservedIp(ip: string): boolean {
  let clean = ip.trim().toLowerCase()
  if (clean.startsWith('[') && clean.endsWith(']')) clean = clean.slice(1, -1)
  const zoneIdx = clean.indexOf('%')
  if (zoneIdx !== -1) clean = clean.slice(0, zoneIdx)
  if (!clean) return true

  if (!clean.includes(':')) {
    const octets = parseIpv4Octets(clean)
    if (!octets) return true
    const [a, b, c] = octets
    if (a === 0) return true // 0.0.0.0/8
    if (a === 10) return true // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true // 100.64.0.0/10 (CGNAT)
    if (a === 127) return true // 127.0.0.0/8 (loopback)
    if (a === 169 && b === 254) return true // 169.254.0.0/16 (link-local / metadata)
    if (a === 172 && b >= 16 && b <= 31) return true // 172.16.0.0/12
    if (a === 192 && b === 0 && c === 0) return true // 192.0.0.0/24
    if (a === 192 && b === 0 && c === 2) return true // 192.0.2.0/24 (TEST-NET-1)
    if (a === 192 && b === 168) return true // 192.168.0.0/16
    if (a === 198 && (b === 18 || b === 19)) return true // 198.18.0.0/15
    if (a === 198 && b === 51 && c === 100) return true // 198.51.100.0/24 (TEST-NET-2)
    if (a === 203 && b === 0 && c === 113) return true // 203.0.113.0/24 (TEST-NET-3)
    if (a >= 224) return true // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved + 255.255.255.255
    return false
  }

  const groups = parseIpv6Groups(clean)
  if (!groups) return true

  if (groups.every((g) => g === 0)) return true // ::
  if (groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1) return true // ::1
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
    // ::ffff:0:0/96 IPv4-mapped
    return isPrivateOrReservedIp(ipv4FromTailGroups(groups[6], groups[7]))
  }
  if (groups.slice(0, 6).every((g) => g === 0)) {
    // ::/96 deprecated IPv4-compatible
    return isPrivateOrReservedIp(ipv4FromTailGroups(groups[6], groups[7]))
  }
  if (groups[0] === 0x0064 && groups[1] === 0xff9b && groups[2] === 0 && groups[3] === 0 && groups[4] === 0 && groups[5] === 0) {
    // 64:ff9b::/96 NAT64
    return isPrivateOrReservedIp(ipv4FromTailGroups(groups[6], groups[7]))
  }
  if ((groups[0] & 0xfe00) === 0xfc00) return true // fc00::/7 ULA
  if ((groups[0] & 0xffc0) === 0xfe80) return true // fe80::/10 link-local
  if ((groups[0] & 0xffc0) === 0xfec0) return true // fec0::/10 site-local
  if ((groups[0] & 0xff00) === 0xff00) return true // ff00::/8 multicast
  if (groups[0] === 0x2001 && groups[1] === 0x0db8) return true // 2001:db8::/32 documentation
  if (groups[0] === 0x0100 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0) return true // 100::/64 discard
  return false
}

export function isIpLiteral(hostname: string): boolean {
  const h = hostname.trim()
  if (!h) return false
  if (h.includes(':') || h.startsWith('[')) return true
  if (/^[\d.]+$/.test(h) || /^0x[0-9a-f]+$/i.test(h)) return true
  if (/^(?:0x[0-9a-f]+|\d+)(?:\.(?:0x[0-9a-f]+|\d+)){0,3}$/i.test(h)) return true
  return false
}

function isLocalHostname(host: string): boolean {
  return host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')
}

export function hostMatchesPattern(hostname: string, pattern: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/\.$/, '')
  const p = pattern.trim().toLowerCase().replace(/\.$/, '')
  if (!h || !p || p === '*' || p === '*.') return false
  if (p.startsWith('*.')) {
    const suffix = p.slice(1)
    if (suffix.length <= 1) return false
    return h.endsWith(suffix) && h.length > suffix.length
  }
  return h === p
}

export function allowedFileHosts(env?: EnvLike): string[] {
  const out: string[] = [...DEFAULT_FILE_HOST_PATTERNS]
  const e = env ?? denoRuntime()?.env
  const supaUrl = e?.get('SUPABASE_URL')
  if (supaUrl) {
    try {
      const u = new URL(supaUrl)
      if (u.protocol === 'https:') {
        const host = u.hostname.toLowerCase().replace(/\.$/, '')
        if (host && !isLocalHostname(host) && !isIpLiteral(host) && !out.includes(host)) {
          out.push(host)
        }
      }
    } catch {
      // Ignore malformed SUPABASE_URL; allowlist keeps defaults.
    }
  }
  const extra = e?.get('CODELEGATE_FILE_HOSTS')
  if (extra) {
    for (const raw of extra.split(',')) {
      const p = raw.trim().toLowerCase().replace(/\.$/, '')
      if (!p || p === '*' || p === '*.') continue
      if (!out.includes(p)) out.push(p)
    }
  }
  return out
}

export async function defaultResolveDns(host: string): Promise<string[] | null> {
  const resolve = denoRuntime()?.resolveDns
  if (typeof resolve !== 'function') return null

  const results = await Promise.allSettled([resolve(host, 'A'), resolve(host, 'AAAA')])
  const ips: string[] = []
  let permDenied = 0
  let otherErrors = 0
  let notFound = 0

  for (const r of results) {
    if (r.status === 'fulfilled') {
      ips.push(...r.value)
    } else {
      const errName = (r.reason as { name?: string } | undefined)?.name ?? ''
      if (errName === 'PermissionDenied' || errName === 'NotCapable') permDenied++
      else if (errName === 'NotFound') notFound++
      else otherErrors++
    }
  }

  if (ips.length === 0) {
    if (permDenied === 2 || (permDenied > 0 && otherErrors === 0 && notFound === 0)) return null
    if (otherErrors > 0) throw new Error(`DNS lookup failed for ${host}`)
  }
  return ips
}

export async function validateDownloadUrl(
  rawUrl: string,
  opts?: {
    allowedPatterns?: string[]
    resolveDns?: (host: string) => Promise<string[] | null>
  },
): Promise<URL> {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    throw new Error('invalid file URL')
  }
  if (url.protocol !== 'https:') throw new Error('the file link must be https')
  if (url.username || url.password) throw new Error('file link must not contain credentials')
  if (url.port !== '' && url.port !== '443') throw new Error('file link must use default HTTPS port 443')

  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (!host || isLocalHostname(host) || isIpLiteral(host)) {
    throw new Error('private or IP-literal hosts are not allowed')
  }

  const patterns = opts?.allowedPatterns ?? allowedFileHosts()
  if (!patterns.some((p) => hostMatchesPattern(host, p))) {
    throw new Error(`host "${host}" is not allowed for file downloads (set CODELEGATE_FILE_HOSTS to allow additional trusted hosts)`)
  }

  const ips = await (opts?.resolveDns ?? defaultResolveDns)(host)
  if (ips && ips.some((ip) => isPrivateOrReservedIp(ip))) {
    throw new Error(`host "${host}" resolved to a private or reserved IP address`)
  }
  return url
}

export async function fetchVerifiedFile(
  rawUrl: string,
  opts?: {
    maxBytes?: number
    timeoutMs?: number
    maxRedirects?: number
    allowedPatterns?: string[]
    fetchFn?: typeof fetch
    resolveDns?: (host: string) => Promise<string[] | null>
  },
): Promise<{ bytes: Uint8Array; contentType?: string }> {
  const maxBytes = opts?.maxBytes ?? MAX_FILE_BYTES
  const timeoutMs = opts?.timeoutMs ?? 30_000
  const maxRedirects = opts?.maxRedirects ?? 3
  const fetchFn = opts?.fetchFn ?? fetch
  const signal = AbortSignal.timeout(timeoutMs)

  let currentUrl = rawUrl
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const url = await validateDownloadUrl(currentUrl, opts)
    const res = await fetchFn(url.toString(), { redirect: 'manual', signal })

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      await res.body?.cancel().catch(() => {})
      if (hop === maxRedirects) throw new Error('too many redirects')
      const loc = res.headers.get('location')
      if (!loc) throw new Error('redirect missing Location header')
      currentUrl = new URL(loc, url).toString()
      continue
    }

    if (!res.ok) {
      await res.body?.cancel().catch(() => {})
      throw new Error(`HTTP ${res.status}`)
    }

    const clHeader = res.headers.get('content-length')
    if (clHeader !== null) {
      const cl = Number(clHeader)
      if (Number.isFinite(cl) && cl > maxBytes) {
        await res.body?.cancel().catch(() => {})
        throw new Error('larger than 50 MB')
      }
    }

    let bytes: Uint8Array
    if (res.body) {
      const reader = res.body.getReader()
      const chunks: Uint8Array[] = []
      let total = 0
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          if (value) {
            total += value.byteLength
            if (total > maxBytes) {
              await reader.cancel().catch(() => {})
              throw new Error('larger than 50 MB')
            }
            chunks.push(value)
          }
        }
      } finally {
        reader.releaseLock()
      }
      bytes = new Uint8Array(total)
      let offset = 0
      for (const chunk of chunks) {
        bytes.set(chunk, offset)
        offset += chunk.byteLength
      }
    } else {
      bytes = new Uint8Array(await res.arrayBuffer())
      if (bytes.length > maxBytes) throw new Error('larger than 50 MB')
    }

    return { bytes, contentType: res.headers.get('content-type') ?? undefined }
  }

  throw new Error('too many redirects')
}

export function sanitizeContentType(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const media = raw.split(';')[0].trim().toLowerCase()
  return MIME_TYPE_RE.test(media) ? media : undefined
}

export async function validateWebhookUrl(
  rawUrl: string,
  opts?: {
    resolveDns?: (host: string) => Promise<string[] | null>
  },
): Promise<URL> {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    throw new Error('invalid webhook URL')
  }
  if (url.protocol !== 'https:') throw new Error('webhook URL must use https')
  if (url.username || url.password) throw new Error('webhook URL must not contain credentials')
  if (url.port !== '' && url.port !== '443') throw new Error('webhook URL must use default HTTPS port 443')

  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (!host || isLocalHostname(host) || isIpLiteral(host)) {
    throw new Error('private, local, or IP-literal webhook hosts are not allowed')
  }

  const ips = await (opts?.resolveDns ?? defaultResolveDns)(host)
  if (ips && ips.some((ip) => isPrivateOrReservedIp(ip))) {
    throw new Error(`webhook host "${host}" resolved to a private or reserved IP address`)
  }
  return url
}

export async function postVerifiedWebhook(
  rawUrl: string,
  bearerKey: string,
  payload: unknown,
  opts?: {
    timeoutMs?: number
    fetchFn?: typeof fetch
    resolveDns?: (host: string) => Promise<string[] | null>
  },
): Promise<{ ok: boolean; status: number }> {
  const url = await validateWebhookUrl(rawUrl, opts)
  const res = await (opts?.fetchFn ?? fetch)(url.toString(), {
    method: 'POST',
    headers: { Authorization: `Bearer ${bearerKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    redirect: 'manual',
    signal: AbortSignal.timeout(opts?.timeoutMs ?? 8000),
  })
  await res.body?.cancel().catch(() => {})
  if (res.status >= 300 && res.status < 400) {
    throw new Error(`HTTP ${res.status} (redirect blocked)`)
  }
  return { ok: res.ok, status: res.status }
}

export const MAX_IMAGE_READ_BYTES = 5 * 1024 * 1024
export const MAX_TEXT_READ_BYTES = 1 * 1024 * 1024
export const MAX_RESOURCE_READ_BYTES = 5 * 1024 * 1024

export type FileReadMode = 'image' | 'text' | 'binary'

const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
const IMAGE_EXT_MIMES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
}
const TEXT_MIMES = new Set([
  'application/json',
  'application/xml',
  'application/javascript',
  'application/typescript',
  'application/x-javascript',
  'application/yaml',
  'application/x-yaml',
  'application/toml',
  'application/sql',
  'application/xhtml+xml',
  'image/svg+xml',
])
const TEXT_EXT_MIMES: Record<string, string> = {
  '.md': 'text/markdown',
  '.txt': 'text/plain',
  '.json': 'application/json',
  '.jsonl': 'text/plain',
  '.yaml': 'text/plain',
  '.yml': 'text/plain',
  '.toml': 'text/plain',
  '.csv': 'text/csv',
  '.tsv': 'text/plain',
  '.xml': 'application/xml',
  '.html': 'text/html',
  '.css': 'text/plain',
  '.js': 'text/plain',
  '.mjs': 'text/plain',
  '.cjs': 'text/plain',
  '.ts': 'text/plain',
  '.tsx': 'text/plain',
  '.jsx': 'text/plain',
  '.py': 'text/plain',
  '.sql': 'text/plain',
  '.sh': 'text/plain',
  '.ps1': 'text/plain',
  '.rs': 'text/plain',
  '.go': 'text/plain',
  '.java': 'text/plain',
  '.c': 'text/plain',
  '.h': 'text/plain',
  '.cpp': 'text/plain',
  '.rb': 'text/plain',
  '.php': 'text/plain',
  '.ini': 'text/plain',
  '.log': 'text/plain',
  '.svg': 'image/svg+xml',
}

function fileExtension(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? filename
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(dot).toLowerCase() : ''
}

export function classifyFileForRead(contentType: string | undefined, filename: string): { mode: FileReadMode; mimeType: string } {
  const normalized = sanitizeContentType(contentType)
  const ext = fileExtension(filename)

  if (normalized && IMAGE_MIMES.has(normalized)) {
    return { mode: 'image', mimeType: normalized }
  }
  if ((!normalized || normalized === 'application/octet-stream') && ext in IMAGE_EXT_MIMES) {
    return { mode: 'image', mimeType: IMAGE_EXT_MIMES[ext] }
  }
  if (
    normalized &&
    (normalized.startsWith('text/') || TEXT_MIMES.has(normalized) || normalized.endsWith('+json') || normalized.endsWith('+xml'))
  ) {
    return { mode: 'text', mimeType: normalized }
  }
  if ((!normalized || normalized === 'application/octet-stream') && ext in TEXT_EXT_MIMES) {
    return { mode: 'text', mimeType: TEXT_EXT_MIMES[ext] }
  }
  return { mode: 'binary', mimeType: normalized ?? 'application/octet-stream' }
}

export function hasBinaryNul(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.length, 8192)
  for (let i = 0; i < limit; i++) {
    if (bytes[i] === 0) return true
  }
  return false
}

