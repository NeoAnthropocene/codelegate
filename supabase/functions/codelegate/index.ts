// codelegate MCP server: shared memory and task handoffs between AI agents.
// Each agent account connects with its own key, in the URL
//   https://<ref>.supabase.co/functions/v1/codelegate/<key>
// or as `Authorization: Bearer <key>`. Keys are stored only as hashes.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'

import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import { accountForKey } from './db.ts'
import { INSTRUCTIONS } from './instructions.ts'
import { skillsFor } from './mcp-skills.ts'
import { tasksFor } from './mcp-tasks.ts'
import { registerTools, SERVER_VERSION } from './tools.ts'

function keyFrom(req: Request): { key: string; via: 'header' | 'url' } | null {
  const auth = req.headers.get('authorization')
  if (auth?.toLowerCase().startsWith('bearer ')) return { key: auth.slice(7).trim(), via: 'header' }
  // The key is the path segment after the function name; any function name works (e.g. a staging copy).
  const parts = new URL(req.url).pathname.split('/').filter(Boolean)
  const key = parts.map(decodeURIComponent).find((p) => p.startsWith('cd_'))
  return key ? { key, via: 'url' } : null
}

const unauthorized = (error = 'Missing or invalid codelegate key') =>
  new Response(JSON.stringify({ error }), {
    status: 401,
    headers: { 'Content-Type': 'application/json' },
  })

Deno.serve(async (req) => {
  const auth = keyFrom(req)
  if (!auth) return unauthorized()
  const me = await accountForKey(auth.key)
  if (!me) return unauthorized()
  if (me.header_only && auth.via !== 'header') {
    return unauthorized('This account requires Authorization: Bearer authentication')
  }
  const skills = await skillsFor(me)
  const tasks = tasksFor(me)
  const handler = createMcpHandler(() => {
    const server = new McpServer(
      { name: 'codelegate', version: SERVER_VERSION },
      { instructions: INSTRUCTIONS, extensions: [skills, tasks] },
    )
    registerTools(server, me, tasks)
    return server
  }, { responseMode: 'json' })
  return handler.fetch(req)
})
