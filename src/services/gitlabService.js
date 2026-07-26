import axios from 'axios'
import { getSettings, peekSettings } from './configService'

const MSG_INVALID_URL =
  '❌ URL GitLab không đúng định dạng. Hệ thống hỗ trợ dạng: .../-/issues/123 hoặc .../-/work_items/123'

const MSG_MISSING_TOKEN =
  "⚠️ Chưa cấu hình GitLab Access Token. Vui lòng bấm vào '⚙️ Key Settings' để nhập Token."

class GitLabServiceError extends Error {
  /**
   * @param {string} message
   * @param {'INVALID_URL' | 'NOT_FOUND' | 'UNAUTHENTICATED' | 'MISSING_TOKEN' | 'API_ERROR'} code
   * @param {number} [status]
   */
  constructor(message, code, status) {
    super(message)
    this.name = 'GitLabServiceError'
    this.code = code
    this.status = status
  }
}

function getApiBase() {
  const env = typeof import.meta !== 'undefined' ? import.meta.env || {} : {}
  const fromEnv = String(env.VITE_API_BASE || '').replace(/\/$/, '')
  if (fromEnv) return fromEnv

  // Vite dev: empty → proxy /api → :8787
  if (env.DEV) return ''

  // Electron production (file://) hoặc preview không proxy
  return 'http://127.0.0.1:8787'
}

/**
 * Gỡ block ## Comments đã gộp trước đó (tránh nhân đôi).
 * @param {string} description
 */
export function stripMergedCommentsSection(description) {
  return String(description || '')
    .replace(/\n*---\s*\n+## Comments\n[\s\S]*$/i, '')
    .replace(/\n*## Comments\n[\s\S]*$/i, '')
    .trim()
}

/**
 * Gộp comments[] vào description nếu chưa có (hoặc build lại từ comments).
 * Dùng khi server cũ chưa merge — UI vẫn hiện đủ comment.
 * @param {object} task
 */
export function mergeTaskCommentsIntoDescription(task = {}) {
  const comments = Array.isArray(task.comments) ? task.comments : []
  if (!comments.length) return task

  const base = stripMergedCommentsSection(task.description || '')
  const blocks = []
  if (base) blocks.push(base)
  blocks.push('---')
  blocks.push('## Comments')
  for (const c of comments) {
    const author = String(c?.author || 'Unknown').trim() || 'Unknown'
    const body = String(c?.body || '').trim()
    const when = c?.createdAt ? ` · ${c.createdAt}` : ''
    blocks.push(`### ${author}${when}`)
    blocks.push(body || '(empty)')
  }

  return {
    ...task,
    description: blocks.join('\n\n').trim(),
    comments,
  }
}

function getConfig() {
  const env = typeof import.meta !== 'undefined' ? import.meta.env || {} : {}
  const nodeEnv = typeof process !== 'undefined' ? process.env || {} : {}
  const saved = peekSettings()

  const token =
    saved.gitlabToken ||
    env.VITE_GITLAB_TOKEN ||
    env.GITLAB_TOKEN ||
    nodeEnv.GITLAB_TOKEN ||
    nodeEnv.VITE_GITLAB_TOKEN ||
    ''

  const baseUrl = (
    env.VITE_GITLAB_URL ||
    env.GITLAB_URL ||
    nodeEnv.GITLAB_URL ||
    nodeEnv.VITE_GITLAB_URL ||
    'https://gitlab.com'
  ).replace(/\/$/, '')

  const projectPath = (
    env.VITE_GITLAB_PROJECT_PATH ||
    env.GITLAB_PROJECT_PATH ||
    nodeEnv.GITLAB_PROJECT_PATH ||
    ''
  ).replace(/^\/|\/$/g, '')

  return { token, baseUrl, projectPath }
}

/**
 * Parse issues | work_items URL (client-side validation).
 */
export function parseGitLabIssueRef(issueUrlOrId, options = {}) {
  const { baseUrl, projectPath: defaultProject } = {
    ...getConfig(),
    ...options,
  }
  const raw = String(issueUrlOrId || '').trim()

  if (!raw) {
    throw new GitLabServiceError(MSG_INVALID_URL, 'INVALID_URL', 400)
  }

  const itemRe =
    /^(?:(https?):\/\/([^/]+)\/)?(.+?)\/-\/(issues|work_items)\/(\d+)\/?(?:[?#].*)?$/i
  const itemMatch = raw.match(itemRe)
  if (itemMatch) {
    const [, protocol, host, projectPath, , issueIid] = itemMatch
    return {
      host: host ? `${protocol || 'https'}://${host}` : baseUrl,
      projectPath: decodeURIComponent(projectPath.replace(/^\/+/, '')),
      issueIid: Number(issueIid),
    }
  }

  const shortMatch = raw.match(/^([^#\s]+)#(\d+)$/)
  if (shortMatch) {
    return {
      host: baseUrl,
      projectPath: shortMatch[1].replace(/^\/+|\/+$/g, ''),
      issueIid: Number(shortMatch[2]),
    }
  }

  if (/^\d+$/.test(raw)) {
    if (!defaultProject) {
      throw new GitLabServiceError(MSG_INVALID_URL, 'INVALID_URL', 400)
    }
    return {
      host: baseUrl,
      projectPath: defaultProject,
      issueIid: Number(raw),
    }
  }

  throw new GitLabServiceError(MSG_INVALID_URL, 'INVALID_URL', 400)
}

function mapBackendError(error) {
  const status = error.response?.status
  const code = error.response?.data?.error
  const message =
    error.response?.data?.message || error.message || 'Backend error'

  // Ưu tiên message chi tiết từ backend
  if (code === 'INVALID_URL' || status === 400) {
    throw new GitLabServiceError(message || MSG_INVALID_URL, 'INVALID_URL', status)
  }
  if (code === 'MISSING_TOKEN') {
    throw new GitLabServiceError(message || MSG_MISSING_TOKEN, 'MISSING_TOKEN', status || 401)
  }
  if (code === 'UNAUTHENTICATED' || status === 401 || status === 403) {
    throw new GitLabServiceError(message, 'UNAUTHENTICATED', status)
  }
  if (code === 'NOT_FOUND' || status === 404) {
    throw new GitLabServiceError(message, 'NOT_FOUND', status)
  }
  throw new GitLabServiceError(message, 'API_ERROR', status)
}

/**
 * Fetch issue qua Express backend (cache + image strip).
 * Hỗ trợ URL .../-/issues/{id} và .../-/work_items/{id}.
 */
export async function fetchGitLabIssue(issueUrlOrId, options = {}) {
  await getSettings()
  const { token, baseUrl, projectPath } = getConfig()

  // Validate sớm để UI nhận message rõ ngay cả khi chưa hit backend
  try {
    parseGitLabIssueRef(issueUrlOrId, { baseUrl, projectPath })
  } catch (error) {
    if (error instanceof GitLabServiceError) throw error
    throw new GitLabServiceError(MSG_INVALID_URL, 'INVALID_URL', 400)
  }

  if (!token && !options.allowEmptyToken) {
    // Backend cũng check — báo sớm phía client
    // vẫn cho gọi backend để cache HIT không cần token
  }

  const apiBase = getApiBase()
  const url = `${apiBase}/api/gitlab/fetch`

  try {
    const { data } = await axios.post(
      url,
      {
        issueUrl: String(issueUrlOrId).trim(),
        gitlabToken: token,
        gitlabUrl: baseUrl,
        projectPath,
        forceRefresh: Boolean(options.forceRefresh),
      },
      { timeout: 45000 }
    )

    return mergeTaskCommentsIntoDescription({
      id: data.id,
      title: data.title || '',
      description: data.description || '',
      labels: Array.isArray(data.labels) ? data.labels : [],
      author: data.author || '',
      cachedAt: data.cachedAt,
      fromCache: Boolean(data.fromCache),
      comments: Array.isArray(data.comments) ? data.comments : [],
      sourceUrl: data.sourceUrl || '',
    })
  } catch (error) {
    if (error instanceof GitLabServiceError) throw error
    if (error.response) mapBackendError(error)
    throw new GitLabServiceError(
      `🌐 Không thể kết nối tới GitLab Server: ${error.message}. Chạy npm run server.`,
      'API_ERROR'
    )
  }
}

/** @deprecated dùng getTaskById */
export async function getCachedIssue(issueId) {
  return getTaskById(issueId)
}

export async function getSavedTasks() {
  const apiBase = getApiBase()
  try {
    const { data } = await axios.get(`${apiBase}/api/gitlab/tasks`, {
      timeout: 15000,
    })
    return Array.isArray(data) ? data : data?.items || []
  } catch (error) {
    if (error.response) mapBackendError(error)
    throw new GitLabServiceError(
      `🌐 Không thể kết nối tới GitLab Server: ${error.message}`,
      'API_ERROR'
    )
  }
}

export async function getTaskById(issueId) {
  const apiBase = getApiBase()
  try {
    const { data } = await axios.get(
      `${apiBase}/api/gitlab/tasks/${encodeURIComponent(issueId)}`,
      { timeout: 15000 }
    )
    return mergeTaskCommentsIntoDescription(data || {})
  } catch (error) {
    if (error.response) mapBackendError(error)
    throw new GitLabServiceError(
      `🌐 Không thể kết nối tới GitLab Server: ${error.message}`,
      'API_ERROR'
    )
  }
}

/**
 * Đọc cache local nếu có — không gọi GitLab API.
 * @returns {Promise<object|null>}
 */
export async function getCachedTaskIfExists(issueId) {
  try {
    return await getTaskById(issueId)
  } catch (error) {
    if (
      error instanceof GitLabServiceError &&
      (error.code === 'NOT_FOUND' || error.status === 404)
    ) {
      return null
    }
    if (error?.response?.status === 404) return null
    throw error
  }
}

/**
 * Lưu chỉnh sửa Human-in-the-Loop vào cache JSON trên disk.
 * @param {string|number} issueId
 * @param {{ title: string, description: string, labels?: string[] }} payload
 */
export async function updateTask(issueId, payload) {
  const apiBase = getApiBase()
  try {
    const { data } = await axios.put(
      `${apiBase}/api/gitlab/tasks/${encodeURIComponent(issueId)}`,
      {
        title: payload.title ?? '',
        description: payload.description ?? '',
        labels: Array.isArray(payload.labels) ? payload.labels : [],
      },
      { timeout: 15000 }
    )
    return data?.data || data
  } catch (error) {
    if (error.response) mapBackendError(error)
    throw new GitLabServiceError(
      `🌐 Không thể kết nối tới GitLab Server: ${error.message}`,
      'API_ERROR'
    )
  }
}

/**
 * Tạo task local (UUID) — lưu vào gitlab_tasks/, không cần GitLab.
 * @param {{ title?: string, description?: string, labels?: string[], author?: string }} [payload]
 */
export async function createLocalTask(payload = {}) {
  const apiBase = getApiBase()
  try {
    const { data } = await axios.post(
      `${apiBase}/api/gitlab/tasks`,
      {
        title: payload.title ?? '',
        description: payload.description ?? '',
        labels: Array.isArray(payload.labels) ? payload.labels : undefined,
        author: payload.author,
      },
      { timeout: 15000 }
    )
    return data?.data || data
  } catch (error) {
    if (error.response) mapBackendError(error)
    throw new GitLabServiceError(
      `🌐 Không thể kết nối tới GitLab Server: ${error.message}`,
      'API_ERROR'
    )
  }
}

/**
 * Xóa file cache issue_<id>.json trong gitlab_tasks/.
 * @param {string|number} issueId
 */
export async function deleteSavedTask(issueId) {
  const apiBase = getApiBase()
  try {
    const { data } = await axios.delete(
      `${apiBase}/api/gitlab/tasks/${encodeURIComponent(issueId)}`,
      { timeout: 15000 }
    )
    return data
  } catch (error) {
    if (error.response) mapBackendError(error)
    throw new GitLabServiceError(
      `🌐 Không thể kết nối tới GitLab Server: ${error.message}`,
      'API_ERROR'
    )
  }
}

/** Đường dẫn tuyệt đối folder gitlab_tasks trên disk */
export async function getGitlabTasksDir() {
  const apiBase = getApiBase()
  try {
    const { data } = await axios.get(`${apiBase}/api/gitlab/tasks-dir`, {
      timeout: 10000,
    })
    return data?.path || ''
  } catch (error) {
    if (error.response) mapBackendError(error)
    throw new GitLabServiceError(
      `🌐 Không thể kết nối tới GitLab Server: ${error.message}`,
      'API_ERROR'
    )
  }
}

export { GitLabServiceError, MSG_INVALID_URL, MSG_MISSING_TOKEN }
