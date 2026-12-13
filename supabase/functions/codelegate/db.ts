import postgres from 'postgres'

// One pool per isolate; prepare:false keeps it compatible with the pooler.
export const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, {
  prepare: false,
  max: 3,
  idle_timeout: 20,
  connect_timeout: 10,
})

export type Me = { id: string; name: string; agent: string; label: string | null; is_admin: boolean; header_only?: boolean }

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export async function accountForKey(key: string): Promise<Me | null> {
  if (!/^cd_[0-9a-f]{48}$/.test(key)) return null
  const hash = await sha256Hex(key)
  try {
    const rows = await sql<Me[]>`
      update codelegate.participants set last_seen_at = now()
       where key_hash = ${hash} and active
      returning id, name, agent, label, is_admin, header_only`
    return rows[0] ?? null
  } catch {
    // Allow an upgraded server to still serve a helpful UPDATE_DB notice against a v2 schema.
    const rows = await sql<Me[]>`
      update codelegate.participants set last_seen_at = now()
       where key_hash = ${hash} and active
      returning id, name, agent, label, is_admin`
    return rows[0] ?? null
  }
}
