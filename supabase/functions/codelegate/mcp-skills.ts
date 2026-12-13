import { memorySkillFiles, type SkillCatalog, SkillsExtension } from '@modelcontextprotocol/server/ext/skills'
import type { Me } from './db.ts'
import { SKILLS } from './skills.ts'

const FALLBACK_FRONTMATTER =
  "---\nname: codelegate\ndescription: Shared desk and task handoffs with the user's other AI agents through the codelegate connector.\n---"

function extractFrontmatter(md: string): string {
  const m = md.match(/^---\r?\n[\s\S]*?\r?\n---/)
  return m ? m[0] : FALLBACK_FRONTMATTER
}

const FRONTMATTER = extractFrontmatter(SKILLS.claude)
const MAX_CACHE = 64
const catalogs = new Map<string, Promise<SkillCatalog>>()

function skillMarkdownFor(me: Me): { cacheKey: string; markdown: string } {
  if (me.agent === 'claude' || me.agent === 'claude-code' || me.agent === 'admin') {
    return { cacheKey: 'claude', markdown: SKILLS.claude }
  }
  if (me.agent === 'grok') {
    return { cacheKey: 'grok', markdown: `${FRONTMATTER}\n\n${SKILLS.grok}` }
  }
  const author = (me.label || me.name).replace(/["\\\r\n]+/g, ' ').trim() || me.name
  return {
    cacheKey: `any:${author}`,
    markdown: `${FRONTMATTER}\n\n${SKILLS.any.replaceAll('<me>', author)}`,
  }
}

export function skillsFor(me: Me): Promise<SkillCatalog> {
  const { cacheKey, markdown } = skillMarkdownFor(me)
  const hit = catalogs.get(cacheKey)
  if (hit) return hit

  if (catalogs.size >= MAX_CACHE) {
    const oldest = catalogs.keys().next().value
    if (oldest !== undefined) catalogs.delete(oldest)
  }

  const pending = SkillsExtension.load(
    memorySkillFiles({ 'codelegate/SKILL.md': markdown }),
    { strict: true, cacheHint: { ttlMs: 300_000, cacheScope: 'private' } },
  ).catch((err) => {
    catalogs.delete(cacheKey)
    throw err
  })

  catalogs.set(cacheKey, pending)
  return pending
}
