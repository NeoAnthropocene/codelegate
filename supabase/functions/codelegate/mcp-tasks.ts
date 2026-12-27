import {
  type CreateTaskParams,
  type DetailedTask,
  type InputResponses,
  type Task,
  type TaskAccess,
  TasksExtension,
  type TaskStore,
} from '@modelcontextprotocol/server/ext/tasks'
import { type Me, sql } from './db.ts'
import {
  clampTaskTtlMs,
  DEFAULT_TASK_POLL_INTERVAL_MS,
  DEFAULT_TASK_TTL_MS,
  handoffRowToDetailedTask,
  type HandoffTaskRow,
  MAX_TASK_TTL_MS,
} from './task-format.ts'

export { clampTaskTtlMs, DEFAULT_TASK_POLL_INTERVAL_MS, DEFAULT_TASK_TTL_MS, handoffRowToDetailedTask, type HandoffTaskRow, MAX_TASK_TTL_MS }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export class PostgresTaskStore implements TaskStore {
  async create(params: CreateTaskParams): Promise<Task> {
    const handoffId = typeof params.context?.handoffId === 'string' ? params.context.handoffId : undefined
    const note = typeof params.context?.note === 'string' ? params.context.note : undefined
    const principal = params.principal
    if (!handoffId || !UUID_RE.test(handoffId) || !principal || !UUID_RE.test(principal)) {
      throw new Error('handoffId and principal are required to create a codelegate task')
    }
    const r = await sql<{ id: string; to_agent: string; owner: string | null; created_at: Date }[]>`
      select id, to_agent, owner, created_at
        from codelegate.handoffs
       where id = ${handoffId} and from_participant = ${principal}`
    if (!r[0]) {
      throw new Error('handoff not found for task creation')
    }
    const ttlMs = clampTaskTtlMs(params.ttlMs)
    const createdAt = r[0].created_at.toISOString()
    return {
      taskId: r[0].id,
      status: 'working',
      statusMessage: note ?? `Queued for ${r[0].to_agent}`,
      createdAt,
      lastUpdatedAt: createdAt,
      ttlMs,
      pollIntervalMs: params.pollIntervalMs ?? DEFAULT_TASK_POLL_INTERVAL_MS,
    }
  }

  async get(taskId: string, access?: TaskAccess): Promise<DetailedTask | undefined> {
    if (!UUID_RE.test(taskId) || !access?.principal || !UUID_RE.test(access.principal)) return undefined
    const rows = await sql<HandoffTaskRow[]>`
      select h.id, w.slug, h.task, h.status, h.to_agent, h.owner, h.result, h.checked, h.not_checked,
             h.completed_by_label, h.correction, h.created_at, h.claimed_at, h.completed_at, h.corrected_at
        from codelegate.handoffs h
        join codelegate.workstreams w on w.id = h.workstream_id
       where h.id = ${taskId} and h.from_participant = ${access.principal}`
    if (!rows[0]) return undefined
    const detailed = handoffRowToDetailedTask(rows[0])
    if (!detailed) return undefined
    if (detailed.status === 'completed') {
      await sql`
        update codelegate.handoffs
           set sender_seen_at = now()
         where id = ${taskId} and from_participant = ${access.principal}
           and (sender_seen_at is null or sender_seen_at < greatest(completed_at, coalesce(corrected_at, completed_at)))`
    }
    return detailed as DetailedTask
  }

  async update(taskId: string, _inputResponses: InputResponses, access?: TaskAccess): Promise<boolean> {
    if (!UUID_RE.test(taskId) || !access?.principal || !UUID_RE.test(access.principal)) return false
    const rows = await sql<{ id: string }[]>`
      select id from codelegate.handoffs
       where id = ${taskId} and from_participant = ${access.principal}
         and created_at >= now() - interval '60 minutes'`
    return rows.length > 0
  }

  async cancel(taskId: string, access?: TaskAccess): Promise<boolean> {
    if (!UUID_RE.test(taskId) || !access?.principal || !UUID_RE.test(access.principal)) return false
    const rows = await sql<{ status: string; created_at: Date }[]>`
      select status, created_at
        from codelegate.handoffs
       where id = ${taskId} and from_participant = ${access.principal}`
    if (!rows[0] || Date.now() - rows[0].created_at.getTime() > DEFAULT_TASK_TTL_MS) return false
    if (rows[0].status === 'pending' || rows[0].status === 'claimed') {
      await sql`
        update codelegate.handoffs
           set status = 'cancelled', completed_at = now()
         where id = ${taskId} and from_participant = ${access.principal}
           and status in ('pending', 'claimed')`
    }
    return true
  }
}

const store = new PostgresTaskStore()

export function tasksFor(me: Me): TasksExtension {
  return new TasksExtension(store, {
    principal: () => me.id,
    defaultTtlMs: DEFAULT_TASK_TTL_MS,
    defaultPollIntervalMs: DEFAULT_TASK_POLL_INTERVAL_MS,
  })
}
