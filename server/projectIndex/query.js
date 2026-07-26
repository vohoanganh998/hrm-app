import path from 'node:path'
import { getMeta, openDatabase } from './db.js'
import { dbPathForProject } from './paths.js'

/**
 * Score & rank indexed paths by token overlap; forcePaths first.
 * @param {string} projectPath
 * @param {{ tokens?: string[], forcePaths?: string[], limit?: number }} [opts]
 * @returns {string[]}
 */
export function searchRelevantPaths(projectPath, opts = {}) {
  const limit = Math.min(Math.max(Number(opts.limit) || 12, 1), 40)
  const tokens = (opts.tokens || [])
    .map((t) => String(t || '').toLowerCase().trim())
    .filter((t) => t.length >= 2)
  const forcePaths = (opts.forcePaths || [])
    .map((p) => String(p || '').replace(/\\/g, '/'))
    .filter(Boolean)

  let db
  try {
    db = openDatabase(projectPath)
  } catch {
    return [...forcePaths].slice(0, limit)
  }

  const rows = db.prepare('SELECT path, tokens, ext FROM files').all()
  if (!rows.length) {
    return [...forcePaths].slice(0, limit)
  }

  /** @type {Map<string, number>} */
  const scores = new Map()

  for (const row of rows) {
    const rel = String(row.path || '').replace(/\\/g, '/')
    if (!rel) continue
    const lower = rel.toLowerCase()
    const tokCol = String(row.tokens || '').toLowerCase()
    const base = lower.split('/').pop() || ''
    let score = 0

    for (const t of tokens) {
      if (lower.includes(t)) score += 3
      if (base.includes(t)) score += 6
      if (tokCol.includes(t)) score += 4
    }

    if (score > 0) scores.set(rel, score)
  }

  for (const p of forcePaths) {
    scores.set(p, Math.max(scores.get(p) || 0, 1000))
  }

  const ranked = [...scores.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([p]) => p)

  // Fill remaining slots with unscored indexed paths (stable order) so index
  // can still serve as the candidate universe when token overlap is weak.
  const rankedSet = new Set(ranked)
  for (const row of rows) {
    const rel = String(row.path || '').replace(/\\/g, '/')
    if (!rel || rankedSet.has(rel)) continue
    ranked.push(rel)
    rankedSet.add(rel)
  }

  const picked = []
  const seen = new Set()
  const push = (p) => {
    const key = String(p || '').replace(/\\/g, '/')
    if (!key || seen.has(key)) return
    seen.add(key)
    picked.push(key)
  }

  for (const p of forcePaths) push(p)
  for (const p of ranked) {
    if (picked.length >= limit) break
    push(p)
  }

  return picked.slice(0, limit)
}

/**
 * @param {string} projectPath
 */
export function getIndexStatus(projectPath) {
  const root = path.resolve(String(projectPath || '').trim())
  const dbPath = dbPathForProject(root)
  try {
    const db = openDatabase(root)
    const fileCount = Number(getMeta(db, 'file_count') || 0)
    const lastScanAt = getMeta(db, 'last_scan_at')
    const gitHead = getMeta(db, 'git_head') || null
    const storedPath = getMeta(db, 'project_path')
    const lastLog = db
      .prepare(
        `SELECT id, started_at, finished_at, reason, status,
                git_head_before, git_head_after,
                files_seen, files_added, files_updated, files_removed,
                duration_ms, message
         FROM scan_logs ORDER BY id DESC LIMIT 1`
      )
      .get()

    return {
      ok: true,
      projectPath: storedPath || root,
      dbPath,
      fileCount,
      lastScanAt,
      gitHead: gitHead || null,
      lastLog: lastLog || null,
    }
  } catch (err) {
    return {
      ok: false,
      projectPath: root,
      dbPath,
      fileCount: 0,
      lastScanAt: null,
      gitHead: null,
      lastLog: null,
      message: err?.message || String(err),
    }
  }
}

/**
 * @param {string} projectPath
 * @param {number} [limit]
 */
export function listScanLogs(projectPath, limit = 20) {
  const lim = Math.min(Math.max(Number(limit) || 20, 1), 100)
  try {
    const db = openDatabase(projectPath)
    return db
      .prepare(
        `SELECT id, started_at, finished_at, reason, status,
                git_head_before, git_head_after,
                files_seen, files_added, files_updated, files_removed,
                duration_ms, message
         FROM scan_logs ORDER BY id DESC LIMIT ?`
      )
      .all(lim)
  } catch {
    return []
  }
}
