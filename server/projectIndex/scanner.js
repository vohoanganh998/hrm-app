import { execFile } from 'node:child_process'
import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { extractFileOutline } from '../fileOutline.js'
import { getMeta, openDatabase, runInTransaction, setMetaMany } from './db.js'
import { dbPathForProject } from './paths.js'

const execFileAsync = promisify(execFile)

export const IGNORE_DIR_NAMES = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'release',
  'vendor',
  'coverage',
  '.next',
  '.nuxt',
  '.hr-orbit-backups',
  '.hr-orbit',
  'project_indexes',
  'gitlab_tasks',
  '__pycache__',
  '.turbo',
  '.cache',
  'target',
  'out',
  'tmp',
  'temp',
  'bower_components',
])

export const CODE_EXTS = new Set([
  'js',
  'jsx',
  'ts',
  'tsx',
  'vue',
  'php',
  'py',
  'java',
  'go',
  'rb',
  'cs',
  'json',
  'yml',
  'yaml',
])

const MAX_OUTLINE_BYTES = 2 * 1024 * 1024
const MAX_INDEX_BYTES = 5 * 1024 * 1024
const MAX_WALK_FILES = 80000

/** @type {Map<string, Promise<object>>} */
const scanLocks = new Map()

/**
 * @param {string} projectPath
 * @returns {Promise<string|null>}
 */
export async function readGitHead(projectPath) {
  try {
    const { stdout } = await execFileAsync(
      'git',
      ['rev-parse', 'HEAD'],
      {
        cwd: path.resolve(projectPath),
        windowsHide: true,
        timeout: 8000,
        maxBuffer: 1024 * 64,
      }
    )
    const head = String(stdout || '').trim()
    return head || null
  } catch {
    return null
  }
}

/**
 * @param {string} root
 * @returns {AsyncGenerator<{ relPath: string, absPath: string, size: number, mtimeMs: number }>}
 */
export async function* walkCodeFiles(root) {
  const rootAbs = path.resolve(root)
  const stack = [rootAbs]
  let yielded = 0
  let capped = false

  while (stack.length) {
    const dir = stack.pop()
    let entries
    try {
      entries = await fsPromises.readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }

    for (const ent of entries) {
      const name = ent.name
      if (!name || name === '.' || name === '..') continue

      const absPath = path.join(dir, name)

      if (ent.isDirectory()) {
        if (IGNORE_DIR_NAMES.has(name)) continue
        // Skip hidden dirs except known code roots already handled by IGNORE list
        if (name.startsWith('.') && name !== '.github') continue
        stack.push(absPath)
        continue
      }

      if (!ent.isFile()) continue

      const ext = path.extname(name).slice(1).toLowerCase()
      if (!CODE_EXTS.has(ext)) continue

      let st
      try {
        st = await fsPromises.stat(absPath)
      } catch {
        continue
      }
      if (!st.isFile()) continue
      if (st.size > MAX_INDEX_BYTES) continue

      const relPath = path.relative(rootAbs, absPath).split(path.sep).join('/')
      if (!relPath || relPath.startsWith('..')) continue

      if (yielded >= MAX_WALK_FILES) {
        if (!capped) {
          capped = true
          console.warn(
            `[projectIndex] WALK CAP · stopped at ${MAX_WALK_FILES} code files (huge monorepo safety)`
          )
        }
        return
      }

      yielded += 1
      yield {
        relPath,
        absPath,
        size: st.size,
        mtimeMs: Math.floor(st.mtimeMs),
      }
    }
  }
}

/**
 * Build searchable token string from path + outline symbol names.
 * @param {string} relPath
 * @param {Array<{ name?: string }>} outline
 */
function buildTokens(relPath, outline = []) {
  const parts = new Set()
  const norm = String(relPath || '').replace(/\\/g, '/')
  for (const seg of norm.split(/[\/_.\-]+/)) {
    const s = seg.toLowerCase()
    if (s.length >= 2) parts.add(s)
  }
  for (const sym of outline) {
    const name = String(sym?.name || '')
    if (!name) continue
    parts.add(name.toLowerCase())
    const camel = name
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      .toLowerCase()
      .split(/[\s_]+/)
    for (const p of camel) {
      if (p.length >= 2) parts.add(p)
    }
  }
  return [...parts].join(' ')
}

/**
 * @param {string} absPath
 * @param {string} relPath
 * @param {number} size
 */
function extractOutlineForFile(absPath, relPath, size) {
  if (size > MAX_OUTLINE_BYTES) return []
  try {
    const content = fs.readFileSync(absPath, 'utf8')
    return extractFileOutline(content, relPath)
  } catch {
    return []
  }
}

/**
 * @param {string} projectPath
 * @param {{ reason?: string }} [opts]
 */
async function runScan(projectPath, opts = {}) {
  const reason = String(opts.reason || 'manual')
  const root = path.resolve(String(projectPath || '').trim())
  const startedAt = new Date().toISOString()
  const t0 = Date.now()

  if (!root || !fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new Error(`Project path không hợp lệ: ${projectPath}`)
  }

  const db = openDatabase(root)
  const gitHeadBefore = getMeta(db, 'git_head') || null

  const insertLog = db.prepare(`
    INSERT INTO scan_logs (
      started_at, finished_at, reason, status,
      git_head_before, git_head_after,
      files_seen, files_added, files_updated, files_removed,
      duration_ms, message
    ) VALUES (?, NULL, ?, 'running', ?, NULL, 0, 0, 0, 0, NULL, NULL)
  `)
  const logResult = insertLog.run(startedAt, reason, gitHeadBefore)
  const logId = Number(logResult.lastInsertRowid)

  console.log(
    `[projectIndex] START reason=${reason} project=${root} db=${dbPathForProject(root)}`
  )

  let filesSeen = 0
  let filesAdded = 0
  let filesUpdated = 0
  let filesRemoved = 0
  let newHead = null
  let status = 'ok'
  let message = ''

  try {
    newHead = await readGitHead(root)

    const existingRows = db.prepare('SELECT path, size, mtime_ms FROM files').all()
    /** @type {Map<string, { size: number, mtime_ms: number }>} */
    const existing = new Map(
      existingRows.map((r) => [
        String(r.path),
        { size: Number(r.size), mtime_ms: Number(r.mtime_ms) },
      ])
    )

    const upsert = db.prepare(`
      INSERT INTO files (path, ext, size, mtime_ms, outline_json, tokens)
      VALUES (@path, @ext, @size, @mtime_ms, @outline_json, @tokens)
      ON CONFLICT(path) DO UPDATE SET
        ext = excluded.ext,
        size = excluded.size,
        mtime_ms = excluded.mtime_ms,
        outline_json = excluded.outline_json,
        tokens = excluded.tokens
    `)

    const seenPaths = new Set()

    /** @type {object[]} */
    let batch = []
    const flushBatch = () => {
      if (!batch.length) return
      const rows = batch
      batch = []
      runInTransaction(db, () => {
        for (const row of rows) upsert.run(row)
      })
    }

    for await (const file of walkCodeFiles(root)) {
      filesSeen += 1
      seenPaths.add(file.relPath)

      const prev = existing.get(file.relPath)
      const changed =
        !prev ||
        prev.size !== file.size ||
        prev.mtime_ms !== file.mtimeMs

      if (!changed) continue

      const outline = extractOutlineForFile(file.absPath, file.relPath, file.size)
      const ext = path.extname(file.relPath).slice(1).toLowerCase()
      const tokens = buildTokens(file.relPath, outline)

      batch.push({
        path: file.relPath,
        ext,
        size: file.size,
        mtime_ms: file.mtimeMs,
        outline_json: JSON.stringify(outline),
        tokens,
      })

      if (!prev) filesAdded += 1
      else filesUpdated += 1

      if (batch.length >= 200) flushBatch()
    }
    flushBatch()

    const toRemove = [...existing.keys()].filter((p) => !seenPaths.has(p))
    if (toRemove.length) {
      const del = db.prepare('DELETE FROM files WHERE path = ?')
      runInTransaction(db, () => {
        for (const p of toRemove) del.run(p)
      })
      filesRemoved = toRemove.length
    }

    const fileCount = Number(
      db.prepare('SELECT COUNT(*) AS n FROM files').get()?.n || 0
    )
    const finishedAt = new Date().toISOString()
    const durationMs = Date.now() - t0

    setMetaMany(db, {
      project_path: root,
      git_head: newHead || '',
      last_scan_at: finishedAt,
      file_count: String(fileCount),
    })

    message = `seen=${filesSeen} +${filesAdded}/~${filesUpdated}/-${filesRemoved}`

    db.prepare(`
      UPDATE scan_logs SET
        finished_at = ?,
        status = ?,
        git_head_after = ?,
        files_seen = ?,
        files_added = ?,
        files_updated = ?,
        files_removed = ?,
        duration_ms = ?,
        message = ?
      WHERE id = ?
    `).run(
      finishedAt,
      status,
      newHead,
      filesSeen,
      filesAdded,
      filesUpdated,
      filesRemoved,
      durationMs,
      message,
      logId
    )

    console.log(
      `[projectIndex] DONE reason=${reason} added=${filesAdded} updated=${filesUpdated} removed=${filesRemoved} durationMs=${durationMs} files=${fileCount} head=${newHead ? newHead.slice(0, 8) : 'n/a'}`
    )

    return {
      ok: true,
      status,
      reason,
      projectPath: root,
      dbPath: dbPathForProject(root),
      gitHeadBefore,
      gitHeadAfter: newHead,
      filesSeen,
      filesAdded,
      filesUpdated,
      filesRemoved,
      fileCount,
      durationMs,
      message,
      logId,
      inProgress: false,
    }
  } catch (err) {
    status = 'error'
    message = err?.message || String(err)
    const durationMs = Date.now() - t0
    const finishedAt = new Date().toISOString()

    try {
      db.prepare(`
        UPDATE scan_logs SET
          finished_at = ?,
          status = ?,
          git_head_after = ?,
          files_seen = ?,
          files_added = ?,
          files_updated = ?,
          files_removed = ?,
          duration_ms = ?,
          message = ?
        WHERE id = ?
      `).run(
        finishedAt,
        status,
        newHead,
        filesSeen,
        filesAdded,
        filesUpdated,
        filesRemoved,
        durationMs,
        message,
        logId
      )
    } catch {
      /* ignore log update failure */
    }

    console.error(
      `[projectIndex] ERROR reason=${reason} durationMs=${durationMs} · ${message}`
    )

    return {
      ok: false,
      status,
      reason,
      projectPath: root,
      dbPath: dbPathForProject(root),
      gitHeadBefore,
      gitHeadAfter: newHead,
      filesSeen,
      filesAdded,
      filesUpdated,
      filesRemoved,
      fileCount: Number(getMeta(db, 'file_count') || 0),
      durationMs,
      message,
      logId,
      inProgress: false,
    }
  }
}

/**
 * Incremental project indexer. Concurrent calls for same project share one scan.
 * @param {string} projectPath
 * @param {{ reason?: string }} [opts]
 */
export async function ensureProjectIndex(projectPath, opts = {}) {
  const key = path.resolve(String(projectPath || '').trim()).toLowerCase()
  const existing = scanLocks.get(key)
  if (existing) {
    console.log(
      `[projectIndex] WAIT reason=${opts.reason || 'manual'} · scan already running for ${key}`
    )
    const summary = await existing
    return {
      ...summary,
      reason: opts.reason || summary.reason,
      waited: true,
      inProgress: false,
    }
  }

  const promise = runScan(projectPath, opts).finally(() => {
    scanLocks.delete(key)
  })
  scanLocks.set(key, promise)
  return promise
}
