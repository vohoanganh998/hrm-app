import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { sanitizeTaskImages } from './stripImages.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const PROJECT_ROOT = path.join(__dirname, '..')

/** Dev: <repo>/gitlab_tasks · Prod Electron: userData/gitlab_tasks (TASKS_DIR env) */
export function getTasksDir() {
  if (process.env.TASKS_DIR?.trim()) {
    return path.resolve(process.env.TASKS_DIR.trim())
  }
  return path.join(PROJECT_ROOT, 'gitlab_tasks')
}

/** Alias runtime cho log/API — luôn resolve mới */
export { getTasksDir as resolveTasksDir }

export function ensureTasksDir() {
  const dir = getTasksDir()
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

export function getIssueFilePath(issueId) {
  const id = String(issueId).trim()
  return path.join(getTasksDir(), `issue_${id}.json`)
}

export function readCachedIssue(issueId) {
  ensureTasksDir()
  const filePath = getIssueFilePath(issueId)
  if (!fs.existsSync(filePath)) return null
  try {
    const raw = fs.readFileSync(filePath, 'utf8')
    return sanitizeTaskImages(JSON.parse(raw))
  } catch {
    return null
  }
}

export function writeCachedIssue(payload) {
  ensureTasksDir()
  const cleaned = sanitizeTaskImages(payload)
  const id = String(cleaned.id)
  const filePath = getIssueFilePath(id)
  const data = {
    id,
    title: cleaned.title || '',
    description: cleaned.description || '',
    labels: Array.isArray(cleaned.labels) ? cleaned.labels : [],
    author: cleaned.author || 'Unknown',
    cachedAt: cleaned.cachedAt || new Date().toISOString(),
    comments: Array.isArray(cleaned.comments) ? cleaned.comments : [],
    sourceUrl: cleaned.sourceUrl || payload.sourceUrl || '',
    projectPath: cleaned.projectPath || payload.projectPath || '',
  }
  if (cleaned.updatedAt || payload.updatedAt) {
    data.updatedAt = cleaned.updatedAt || payload.updatedAt
  }
  const origin = cleaned.origin || payload.origin
  if (origin) data.origin = String(origin)
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8')
  return data
}

/**
 * ID task tự tạo — không trùng GitLab IID số.
 * @returns {string}
 */
export function createLocalTaskId() {
  const uuid = crypto.randomUUID().replace(/-/g, '')
  return `local_${uuid.slice(0, 12)}`
}

/**
 * Tạo task local (không GitLab), lưu vào gitlab_tasks/.
 * @param {{ title?: string, description?: string, labels?: string[], author?: string }} [input]
 */
export function createLocalTask(input = {}) {
  ensureTasksDir()
  let id = createLocalTaskId()
  // Cực hiếm — tránh ghi đè nếu trùng
  while (fs.existsSync(getIssueFilePath(id))) {
    id = createLocalTaskId()
  }
  const now = new Date().toISOString()
  return writeCachedIssue({
    id,
    title: String(input.title || '').trim() || 'Untitled task',
    description: String(input.description || ''),
    labels: Array.isArray(input.labels) ? input.labels : ['Local'],
    author: String(input.author || '').trim() || 'Local',
    cachedAt: now,
    updatedAt: now,
    comments: [],
    sourceUrl: '',
    projectPath: '',
    origin: 'local',
  })
}

export function listCachedIssues() {
  ensureTasksDir()
  return fs
    .readdirSync(getTasksDir())
    .filter((name) => /^issue_.+\.json$/i.test(name))
    .map((name) => {
      try {
        const raw = fs.readFileSync(path.join(getTasksDir(), name), 'utf8')
        return sanitizeTaskImages(JSON.parse(raw))
      } catch {
        return null
      }
    })
    .filter(Boolean)
    .sort((a, b) => String(b.cachedAt || '').localeCompare(String(a.cachedAt || '')))
}

/**
 * Async scan for GET /api/gitlab/tasks (newest cachedAt first).
 */
export async function listTasksAsync() {
  ensureTasksDir()
  const names = await fsPromises.readdir(getTasksDir())
  const issueFiles = names.filter((name) => /^issue_.+\.json$/i.test(name))

  const items = await Promise.all(
    issueFiles.map(async (name) => {
      try {
        const raw = await fsPromises.readFile(path.join(getTasksDir(), name), 'utf8')
        const task = sanitizeTaskImages(JSON.parse(raw))
        return {
          id: String(task.id),
          title: task.title || '',
          description: task.description || '',
          labels: Array.isArray(task.labels) ? task.labels : [],
          author: task.author || 'Unknown',
          cachedAt: task.cachedAt || '',
          origin: task.origin || '',
          filePath: path.join(getTasksDir(), name),
        }
      } catch {
        return null
      }
    })
  )

  return items
    .filter(Boolean)
    .sort((a, b) => String(b.cachedAt || '').localeCompare(String(a.cachedAt || '')))
}

export async function readTaskAsync(issueId) {
  ensureTasksDir()
  const filePath = getIssueFilePath(issueId)
  try {
    const raw = await fsPromises.readFile(filePath, 'utf8')
    return sanitizeTaskImages(JSON.parse(raw))
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

/**
 * Xóa file cache issue_<id>.json. Trả về true nếu đã xóa.
 * @param {string|number} issueId
 * @returns {Promise<boolean>}
 */
export async function deleteCachedIssue(issueId) {
  ensureTasksDir()
  const filePath = getIssueFilePath(issueId)
  try {
    await fsPromises.unlink(filePath)
    return true
  } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  }
}
