import { DatabaseSync } from 'node:sqlite'
import { dbPathForProject, ensureIndexesDir } from './paths.js'

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS files (
  path TEXT PRIMARY KEY,
  ext TEXT,
  size INTEGER NOT NULL,
  mtime_ms INTEGER NOT NULL,
  outline_json TEXT NOT NULL DEFAULT '[]',
  tokens TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS scan_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  reason TEXT NOT NULL,
  status TEXT NOT NULL,
  git_head_before TEXT,
  git_head_after TEXT,
  files_seen INTEGER DEFAULT 0,
  files_added INTEGER DEFAULT 0,
  files_updated INTEGER DEFAULT 0,
  files_removed INTEGER DEFAULT 0,
  duration_ms INTEGER,
  message TEXT
);
CREATE INDEX IF NOT EXISTS idx_files_tokens ON files(tokens);
CREATE INDEX IF NOT EXISTS idx_files_ext ON files(ext);
`

/** @type {Map<string, import('node:sqlite').DatabaseSync>} */
const openDbs = new Map()

/**
 * Run fn inside BEGIN/COMMIT (node:sqlite has no db.transaction helper).
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {() => void} fn
 */
export function runInTransaction(db, fn) {
  db.exec('BEGIN')
  try {
    fn()
    db.exec('COMMIT')
  } catch (err) {
    try {
      db.exec('ROLLBACK')
    } catch {
      /* ignore */
    }
    throw err
  }
}

/**
 * @param {string} projectPath
 * @returns {import('node:sqlite').DatabaseSync}
 */
export function openDatabase(projectPath) {
  ensureIndexesDir()
  const dbPath = dbPathForProject(projectPath)
  const cached = openDbs.get(dbPath)
  if (cached) {
    try {
      cached.prepare('SELECT 1').get()
      return cached
    } catch {
      openDbs.delete(dbPath)
      try {
        cached.close()
      } catch {
        /* ignore */
      }
    }
  }

  const db = new DatabaseSync(dbPath)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec(SCHEMA_SQL)
  openDbs.set(dbPath, db)
  return db
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} key
 * @returns {string|null}
 */
export function getMeta(db, key) {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key)
  return row?.value != null ? String(row.value) : null
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} key
 * @param {string|number|null|undefined} value
 */
export function setMeta(db, key, value) {
  db.prepare(
    `INSERT INTO meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(key, value == null ? '' : String(value))
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {Record<string, string|number|null|undefined>} entries
 */
export function setMetaMany(db, entries) {
  const stmt = db.prepare(
    `INSERT INTO meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  )
  runInTransaction(db, () => {
    for (const [k, v] of Object.entries(entries)) {
      stmt.run(k, v == null ? '' : String(v))
    }
  })
}
