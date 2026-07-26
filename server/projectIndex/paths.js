import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PROJECT_ROOT = path.join(__dirname, '..', '..')

/** Dev: <repo>/project_indexes · Prod Electron: userData/project_indexes (INDEXES_DIR env) */
export function getIndexesDir() {
  if (process.env.INDEXES_DIR?.trim()) {
    return path.resolve(process.env.INDEXES_DIR.trim())
  }
  return path.join(PROJECT_ROOT, 'project_indexes')
}

export function ensureIndexesDir() {
  const dir = getIndexesDir()
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

/**
 * Hash of resolved absolute project path → idx_<hash12>.sqlite
 * @param {string} projectPath
 * @returns {string}
 */
export function dbPathForProject(projectPath) {
  const resolved = path.resolve(String(projectPath || '').trim())
  const hash = crypto.createHash('sha256').update(resolved).digest('hex').slice(0, 12)
  return path.join(ensureIndexesDir(), `idx_${hash}.sqlite`)
}
