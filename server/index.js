import express from 'express'
import cors from 'cors'
import axios from 'axios'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  ensureTasksDir,
  readCachedIssue,
  writeCachedIssue,
  createLocalTask,
  listCachedIssues,
  listTasksAsync,
  readTaskAsync,
  deleteCachedIssue,
  getIssueFilePath,
  getTasksDir,
} from './gitlabCache.js'
import { sanitizeTaskImages } from './stripImages.js'
import {
  applyEditsToContent,
  backupProjectFile,
} from './applyEdits.js'
import {
  MSG_INVALID_URL,
  msgMissingToken,
  msgUnauthorized,
  msgNotFound,
  msgNetwork,
} from './gitlabErrors.js'
import { parseGitLabUrl } from './parseGitLabUrl.js'
import {
  DEFAULT_MAX_FULL_FILE_LINES,
  extractFileOutline,
  normalizeReadFileRequests,
  sliceFileLines,
} from './fileOutline.js'
import { runCursorJsonChat } from './cursorChat.js'
import {
  startCursorAgentSession,
  sendCursorAgentSession,
  sendCursorAgentSessionStream,
  endCursorAgentSession,
} from './cursorSession.js'
import {
  runOrchestrator,
  OrchestratorError,
} from './orchestrator/index.js'
import {
  ensureProjectIndex,
  getIndexStatus,
  listScanLogs,
} from './projectIndex/index.js'

const PORT = Number(process.env.PORT || 8787)
const DEFAULT_GITLAB_URL = (process.env.GITLAB_URL || 'https://gitlab.com').replace(
  /\/$/,
  ''
)
const DEFAULT_PROJECT_PATH = (
  process.env.GITLAB_PROJECT_PATH ||
  process.env.VITE_GITLAB_PROJECT_PATH ||
  ''
).replace(/^\/|\/$/g, '')

const app = express()
app.use(cors())
app.use(express.json({ limit: '12mb' }))

const MAX_READ_FILE_BYTES = 2 * 1024 * 1024
const MAX_READ_FILES_PER_REQUEST = 20
const MAX_OUTLINE_FILE_BYTES = 5 * 1024 * 1024

/**
 * Resolve relative path safely under project root (chặn path traversal).
 * @returns {string|null} absolute path hoặc null nếu unsafe
 */
function resolveSafeProjectFile(projectPath, relativePath) {
  const root = path.resolve(String(projectPath || ''))
  const relInput = String(relativePath || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')

  if (!root || !relInput || relInput.includes('\0')) return null
  if (path.isAbsolute(String(relativePath || ''))) return null

  const full = path.resolve(root, relInput)
  const relToRoot = path.relative(root, full)

  if (!relToRoot || relToRoot.startsWith('..') || path.isAbsolute(relToRoot)) {
    return null
  }

  return full
}

function makeError(message, code, status) {
  const err = new Error(message)
  err.code = code
  err.status = status
  return err
}

/**
 * Parse GitLab issues / work_items URL hoặc numeric ID.
 */
function parseIssueRef(issueUrlOrId, options = {}) {
  try {
    return parseGitLabUrl(issueUrlOrId, {
      fallbackHost: options.fallbackHost || DEFAULT_GITLAB_URL,
      projectPath: options.projectPath || DEFAULT_PROJECT_PATH,
    })
  } catch (error) {
    throw makeError(error.message || MSG_INVALID_URL, 'INVALID_URL', 400)
  }
}

async function fetchFromGitLab({ host, projectPath, issueIid, token }) {
  const headers = { Accept: 'application/json' }
  if (token) headers['PRIVATE-TOKEN'] = token

  const projectId = encodeURIComponent(projectPath)
  const client = axios.create({
    baseURL: `${host}/api/v4`,
    headers,
    timeout: 30000,
  })

  try {
    // work_items URLs vẫn resolve qua Issues API bằng iid
    const [issueRes, notesRes] = await Promise.all([
      client.get(`/projects/${projectId}/issues/${issueIid}`),
      client.get(`/projects/${projectId}/issues/${issueIid}/notes`, {
        params: { sort: 'asc', per_page: 100 },
      }),
    ])

    const issue = issueRes.data
    const notes = Array.isArray(notesRes.data) ? notesRes.data : []
    const comments = notes
      .filter((n) => !n.system)
      .map((n) => ({
        id: n.id,
        body: n.body || '',
        author: n.author?.name || n.author?.username || 'Unknown',
        createdAt: n.created_at,
      }))

    return sanitizeTaskImages({
      id: String(issue.iid ?? issue.id),
      title: issue.title || '',
      description: issue.description || '',
      labels: Array.isArray(issue.labels) ? issue.labels : [],
      author: issue.author?.name || issue.author?.username || 'Unknown',
      comments,
      projectPath,
    })
  } catch (error) {
    const status = error.response?.status

    if (status === 401 || status === 403) {
      throw makeError(msgUnauthorized(projectPath), 'UNAUTHENTICATED', status)
    }
    if (status === 404) {
      throw makeError(msgNotFound(issueIid, projectPath), 'NOT_FOUND', 404)
    }

    throw makeError(
      msgNetwork(error.response?.data?.message || error.message),
      'API_ERROR',
      status || 502
    )
  }
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'hr-orbit-gitlab-cache',
    tasksDir: getTasksDir(),
    time: new Date().toISOString(),
  })
})

app.get('/api/gitlab/issues', (_req, res) => {
  res.json({ items: listCachedIssues() })
})

app.get('/api/gitlab/issues/:id', (req, res) => {
  const cached = readCachedIssue(req.params.id)
  if (!cached) {
    return res.status(404).json({
      error: 'NOT_FOUND',
      message: msgNotFound(req.params.id, 'cache'),
    })
  }
  return res.json(cached)
})

app.get('/api/gitlab/tasks', async (_req, res) => {
  try {
    const items = await listTasksAsync()
    res.json(items)
  } catch (error) {
    res.status(500).json({
      error: 'API_ERROR',
      message: msgNetwork(error.message),
    })
  }
})

/**
 * Tạo task local (UUID) — không fetch GitLab.
 * Body optional: { title, description, labels, author }
 */
app.post('/api/gitlab/tasks', async (req, res) => {
  try {
    const body = req.body || {}
    const task = createLocalTask({
      title: body.title,
      description: body.description,
      labels: body.labels,
      author: body.author,
    })
    return res.status(201).json({
      success: true,
      data: {
        ...task,
        filePath: getIssueFilePath(task.id),
      },
    })
  } catch (error) {
    return res.status(500).json({
      error: 'API_ERROR',
      message: error.message || 'Tạo task thất bại',
    })
  }
})

app.get('/api/gitlab/tasks/:id', async (req, res) => {
  try {
    const task = await readTaskAsync(req.params.id)
    if (!task) {
      return res.status(404).json({
        error: 'NOT_FOUND',
        message: msgNotFound(req.params.id, 'cache'),
      })
    }
    return res.json({
      ...task,
      filePath: getIssueFilePath(req.params.id),
    })
  } catch (error) {
    return res.status(500).json({
      error: 'API_ERROR',
      message: msgNetwork(error.message),
    })
  }
})

/**
 * Xóa cache issue_<id>.json trong gitlab_tasks/.
 */
app.delete('/api/gitlab/tasks/:id', async (req, res) => {
  try {
    const id = String(req.params.id || '').trim()
    if (!id) {
      return res.status(400).json({
        error: 'INVALID',
        message: 'Thiếu issue id',
      })
    }
    const deleted = await deleteCachedIssue(id)
    if (!deleted) {
      return res.status(404).json({
        error: 'NOT_FOUND',
        message: msgNotFound(id, 'cache'),
      })
    }
    return res.json({
      success: true,
      id,
      message: `Đã xóa issue_${id}.json`,
    })
  } catch (error) {
    return res.status(500).json({
      error: 'API_ERROR',
      message: error.message || 'Xóa task thất bại',
    })
  }
})

/** Đường dẫn tuyệt đối tới folder gitlab_tasks trên PC */
app.get('/api/gitlab/tasks-dir', (_req, res) => {
  try {
    ensureTasksDir()
    return res.json({ path: getTasksDir() })
  } catch (error) {
    return res.status(500).json({
      error: 'API_ERROR',
      message: error.message || 'Không lấy được tasks dir',
    })
  }
})

/**
 * Human-in-the-loop: cập nhật title/description/labels trên cache JSON,
 * giữ nguyên author, cachedAt và metadata khác.
 */
app.put('/api/gitlab/tasks/:id', async (req, res) => {
  try {
    const existing = await readTaskAsync(req.params.id)
    if (!existing) {
      return res.status(404).json({
        error: 'NOT_FOUND',
        message: msgNotFound(req.params.id, 'cache'),
      })
    }

    const body = req.body || {}
    const updated = writeCachedIssue({
      ...existing,
      title: body.title != null ? String(body.title) : existing.title,
      description:
        body.description != null ? String(body.description) : existing.description,
      labels: Array.isArray(body.labels) ? body.labels : existing.labels,
      updatedAt: new Date().toISOString(),
      author: existing.author,
      cachedAt: existing.cachedAt,
      comments: existing.comments,
      sourceUrl: existing.sourceUrl,
      projectPath: existing.projectPath,
      origin: existing.origin,
    })

    return res.json({ success: true, data: updated })
  } catch (error) {
    return res.status(500).json({
      error: 'API_ERROR',
      message: msgNetwork(error.message),
    })
  }
})

app.post('/api/gitlab/fetch', async (req, res) => {
  try {
    const {
      issueUrl,
      gitlabToken = process.env.GITLAB_TOKEN || '',
      gitlabUrl = DEFAULT_GITLAB_URL,
      projectPath = DEFAULT_PROJECT_PATH,
      forceRefresh = false,
    } = req.body || {}

    const parsed = parseIssueRef(issueUrl, {
      fallbackHost: String(gitlabUrl).replace(/\/$/, ''),
      projectPath,
    })
    const issueId = String(parsed.issueIid)

    if (!forceRefresh) {
      const cached = readCachedIssue(issueId)
      if (cached) {
        const saved = writeCachedIssue({
          ...cached,
          sourceUrl: cached.sourceUrl || parsed.sourceUrl,
        })
        return res.json({
          ...saved,
          fromCache: true,
        })
      }
    }

    if (!gitlabToken) {
      return res.status(401).json({
        error: 'MISSING_TOKEN',
        message: msgMissingToken(),
      })
    }

    const remote = await fetchFromGitLab({
      host: parsed.host,
      projectPath: parsed.projectPath,
      issueIid: parsed.issueIid,
      token: gitlabToken,
    })

    const saved = writeCachedIssue({
      ...remote,
      cachedAt: new Date().toISOString(),
      sourceUrl: parsed.sourceUrl,
    })

    return res.json({
      ...saved,
      fromCache: false,
    })
  } catch (error) {
    const status = error.status || 500
    return res.status(status).json({
      error: error.code || 'API_ERROR',
      message: error.message || msgNetwork('Fetch failed'),
    })
  }
})

app.post('/api/project/index/ensure', async (req, res) => {
  try {
    const { projectPath, reason } = req.body || {}
    if (typeof projectPath !== 'string' || !projectPath.trim()) {
      return res.status(400).json({
        success: false,
        error: 'INVALID_PROJECT_PATH',
        message: 'projectPath phải là chuỗi đường dẫn hợp lệ',
      })
    }
    const summary = await ensureProjectIndex(projectPath.trim(), {
      reason: reason || 'manual',
    })
    return res.json({ success: true, ...summary })
  } catch (error) {
    return res.status(500).json({
      success: false,
      error: 'API_ERROR',
      message: error.message || 'project index ensure failed',
    })
  }
})

app.get('/api/project/index/status', (req, res) => {
  try {
    const projectPath = String(req.query.projectPath || '').trim()
    if (!projectPath) {
      return res.status(400).json({
        success: false,
        error: 'INVALID_PROJECT_PATH',
        message: 'Thiếu query projectPath',
      })
    }
    const status = getIndexStatus(projectPath)
    return res.json({ success: true, ...status })
  } catch (error) {
    return res.status(500).json({
      success: false,
      error: 'API_ERROR',
      message: error.message || 'project index status failed',
    })
  }
})

app.get('/api/project/index/logs', (req, res) => {
  try {
    const projectPath = String(req.query.projectPath || '').trim()
    if (!projectPath) {
      return res.status(400).json({
        success: false,
        error: 'INVALID_PROJECT_PATH',
        message: 'Thiếu query projectPath',
      })
    }
    const limit = Number(req.query.limit) || 20
    const logs = listScanLogs(projectPath, limit)
    return res.json({ success: true, logs })
  } catch (error) {
    return res.status(500).json({
      success: false,
      error: 'API_ERROR',
      message: error.message || 'project index logs failed',
    })
  }
})

app.post('/api/project/file-outline', (req, res) => {
  try {
    const { projectPath, filePath } = req.body || {}

    if (typeof projectPath !== 'string' || !projectPath.trim()) {
      return res.status(400).json({
        success: false,
        error: 'INVALID_PROJECT_PATH',
        message: 'projectPath phải là chuỗi đường dẫn hợp lệ',
      })
    }

    if (typeof filePath !== 'string' || !filePath.trim()) {
      return res.status(400).json({
        success: false,
        error: 'INVALID_FILE_PATH',
        message: 'filePath phải là relative path hợp lệ',
      })
    }

    const root = path.resolve(projectPath.trim())
    if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
      return res.status(400).json({
        success: false,
        error: 'PROJECT_NOT_FOUND',
        message: `Không tìm thấy project root: ${root}`,
      })
    }

    const rel = filePath.trim().replace(/\\/g, '/')
    const safeFull = resolveSafeProjectFile(root, rel)
    if (!safeFull) {
      return res.status(400).json({
        success: false,
        error: 'UNSAFE_PATH',
        message: `Từ chối path không an toàn: ${rel}`,
      })
    }

    if (!fs.existsSync(safeFull) || !fs.statSync(safeFull).isFile()) {
      return res.status(404).json({
        success: false,
        error: 'FILE_NOT_FOUND',
        message: `Không tìm thấy file: ${rel}`,
      })
    }

    const stat = fs.statSync(safeFull)
    if (stat.size > MAX_OUTLINE_FILE_BYTES) {
      return res.status(413).json({
        success: false,
        error: 'FILE_TOO_LARGE',
        message: `File quá lớn để scan outline (${stat.size} bytes)`,
      })
    }

    const content = fs.readFileSync(safeFull, 'utf8')
    const outline = extractFileOutline(content, rel)
    const totalLines = content.split(/\r?\n/).length

    return res.json({
      success: true,
      filePath: rel,
      totalLines,
      outline,
    })
  } catch (error) {
    return res.status(500).json({
      success: false,
      error: 'API_ERROR',
      message: error.message || 'file-outline failed',
    })
  }
})

app.post('/api/project/read-files', (req, res) => {
  try {
    const { projectPath, filePaths, files } = req.body || {}

    if (typeof projectPath !== 'string' || !projectPath.trim()) {
      return res.status(400).json({
        success: false,
        error: 'INVALID_PROJECT_PATH',
        message: 'projectPath phải là chuỗi đường dẫn hợp lệ',
      })
    }

    const requestItems = normalizeReadFileRequests(
      Array.isArray(files) && files.length
        ? files
        : Array.isArray(filePaths)
          ? filePaths
          : []
    )

    if (!requestItems.length) {
      return res.status(400).json({
        success: false,
        error: 'INVALID_FILE_PATHS',
        message:
          'Cần files[{path,startLine?,endLine?}] hoặc filePaths[] không rỗng',
      })
    }

    const root = path.resolve(projectPath.trim())
    if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
      return res.status(400).json({
        success: false,
        error: 'PROJECT_NOT_FOUND',
        message: `Không tìm thấy project root: ${root}`,
      })
    }

    /** @type {Record<string, string>} */
    const contents = {}
    /** @type {Record<string, { startLine: number, endLine: number, totalLines: number, truncated: boolean }>} */
    const meta = {}

    for (const item of requestItems.slice(0, MAX_READ_FILES_PER_REQUEST)) {
      const relPath = item.path
      const rangeKey =
        item.startLine && item.endLine
          ? `${relPath}#${item.startLine}-${item.endLine}`
          : relPath

      const safeFull = resolveSafeProjectFile(root, relPath)
      if (!safeFull) {
        contents[rangeKey] =
          `[UNSAFE_PATH] Từ chối đọc (path traversal / absolute path): ${relPath}`
        continue
      }

      if (!fs.existsSync(safeFull) || !fs.statSync(safeFull).isFile()) {
        contents[rangeKey] = `[FILE_NOT_FOUND] Không tìm thấy file: ${relPath}`
        continue
      }

      try {
        const stat = fs.statSync(safeFull)
        if (stat.size > MAX_READ_FILE_BYTES) {
          contents[rangeKey] =
            `[FILE_TOO_LARGE] File vượt ${MAX_READ_FILE_BYTES} bytes (${stat.size} bytes): ${relPath}. Dùng GET_OUTLINE + READ_SNIPPET.`
          continue
        }

        const raw = fs.readFileSync(safeFull, 'utf8')
        const sliced = sliceFileLines(raw, item.startLine, item.endLine, {
          maxLines: DEFAULT_MAX_FULL_FILE_LINES,
          label: relPath,
        })

        contents[rangeKey] = sliced.text
        meta[rangeKey] = {
          startLine: sliced.startLine,
          endLine: sliced.endLine,
          totalLines: sliced.totalLines,
          truncated: sliced.truncated,
        }
      } catch (error) {
        contents[rangeKey] =
          `[READ_ERROR] Không đọc được file ${relPath}: ${error.message}`
      }
    }

    return res.json({ success: true, contents, meta })
  } catch (error) {
    return res.status(500).json({
      success: false,
      error: 'API_ERROR',
      message: error.message || 'read-files failed',
    })
  }
})

/**
 * Ghi đè / tạo file trong project local (path-safe).
 * Body: { projectPath, files: [{ path, content }], backup?: boolean }
 * backup=true (default): sao lưu file đã tồn tại trước khi overwrite.
 */
app.post('/api/project/write-files', (req, res) => {
  try {
    const { projectPath, files, backup = true } = req.body || {}

    if (typeof projectPath !== 'string' || !projectPath.trim()) {
      return res.status(400).json({
        success: false,
        error: 'INVALID_PROJECT_PATH',
        message: 'projectPath phải là chuỗi đường dẫn hợp lệ',
      })
    }

    if (!Array.isArray(files) || !files.length) {
      return res.status(400).json({
        success: false,
        error: 'INVALID_FILES',
        message: 'files phải là mảng [{ path, content }] không rỗng',
      })
    }

    const root = path.resolve(projectPath.trim())
    if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
      return res.status(400).json({
        success: false,
        error: 'PROJECT_NOT_FOUND',
        message: `Không tìm thấy project root: ${root}`,
      })
    }

    const written = []
    const errors = []
    const doBackup = backup !== false

    for (const item of files.slice(0, MAX_READ_FILES_PER_REQUEST)) {
      const relPath = String(item?.path || item?.file || '')
        .trim()
        .replace(/\\/g, '/')
      if (!relPath) {
        errors.push({ path: '(empty)', message: 'Thiếu path' })
        continue
      }

      const safeFull = resolveSafeProjectFile(root, relPath)
      if (!safeFull) {
        errors.push({
          path: relPath,
          message: 'UNSAFE_PATH — từ chối path traversal / absolute',
        })
        continue
      }

      if (typeof item.content !== 'string') {
        errors.push({ path: relPath, message: 'content phải là string' })
        continue
      }

      try {
        fs.mkdirSync(path.dirname(safeFull), { recursive: true })
        const existed = fs.existsSync(safeFull)
        let backupPath = null
        if (doBackup && existed) {
          backupPath = backupProjectFile(root, safeFull, relPath)
        }
        fs.writeFileSync(safeFull, item.content, 'utf8')
        written.push({
          path: relPath,
          bytes: Buffer.byteLength(item.content, 'utf8'),
          created: !existed,
          backup: backupPath,
        })
      } catch (error) {
        errors.push({ path: relPath, message: error.message || 'write failed' })
      }
    }

    return res.json({
      success: errors.length === 0,
      written,
      errors,
    })
  } catch (error) {
    return res.status(500).json({
      success: false,
      error: 'API_ERROR',
      message: error.message || 'write-files failed',
    })
  }
})

/**
 * Search & Replace exact trên file đã tồn tại (path-safe).
 * Body: {
 *   projectPath,
 *   files: [{ path, edits: [{ search, replace }] }],
 *   backup?: boolean  // default true
 * }
 * Mỗi search phải khớp đúng 1 lần trên content hiện tại (sau các edit trước đó).
 */
app.post('/api/project/apply-edits', (req, res) => {
  try {
    const { projectPath, files, backup = true } = req.body || {}

    if (typeof projectPath !== 'string' || !projectPath.trim()) {
      return res.status(400).json({
        success: false,
        error: 'INVALID_PROJECT_PATH',
        message: 'projectPath phải là chuỗi đường dẫn hợp lệ',
      })
    }

    if (!Array.isArray(files) || !files.length) {
      return res.status(400).json({
        success: false,
        error: 'INVALID_FILES',
        message: 'files phải là mảng [{ path, edits:[{search,replace}] }] không rỗng',
      })
    }

    const root = path.resolve(projectPath.trim())
    if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
      return res.status(400).json({
        success: false,
        error: 'PROJECT_NOT_FOUND',
        message: `Không tìm thấy project root: ${root}`,
      })
    }

    const applied = []
    const errors = []
    const doBackup = backup !== false

    for (const item of files.slice(0, MAX_READ_FILES_PER_REQUEST)) {
      const relPath = String(item?.path || item?.file || '')
        .trim()
        .replace(/\\/g, '/')
      if (!relPath) {
        errors.push({ path: '(empty)', message: 'Thiếu path' })
        continue
      }

      const safeFull = resolveSafeProjectFile(root, relPath)
      if (!safeFull) {
        errors.push({
          path: relPath,
          message: 'UNSAFE_PATH — từ chối path traversal / absolute',
        })
        continue
      }

      if (!fs.existsSync(safeFull) || !fs.statSync(safeFull).isFile()) {
        errors.push({
          path: relPath,
          message: 'FILE_NOT_FOUND — APPLY_EDITS chỉ sửa file đã có; dùng WRITE_FILES để tạo mới',
        })
        continue
      }

      const edits = Array.isArray(item.edits) ? item.edits : []
      if (!edits.length) {
        errors.push({ path: relPath, message: 'edits[] rỗng' })
        continue
      }

      let original
      try {
        original = fs.readFileSync(safeFull, 'utf8')
      } catch (error) {
        errors.push({ path: relPath, message: error.message || 'read failed' })
        continue
      }

      const result = applyEditsToContent(original, edits)
      if (!result.ok) {
        errors.push({
          path: relPath,
          message: result.error,
          editIndex: result.editIndex,
          matches: result.matches,
        })
        continue
      }

      try {
        let backupPath = null
        if (doBackup) {
          backupPath = backupProjectFile(root, safeFull, relPath)
        }
        fs.writeFileSync(safeFull, result.content, 'utf8')
        applied.push({
          path: relPath,
          edits: result.applied,
          bytes: Buffer.byteLength(result.content, 'utf8'),
          backup: backupPath,
        })
      } catch (error) {
        errors.push({ path: relPath, message: error.message || 'write failed' })
      }
    }

    return res.json({
      success: errors.length === 0,
      applied,
      errors,
    })
  } catch (error) {
    return res.status(500).json({
      success: false,
      error: 'API_ERROR',
      message: error.message || 'apply-edits failed',
    })
  }
})

/**
 * Cursor Agent JSON chat — chỉ dùng Cursor API Key từ config.txt (không OpenAI).
 * Body: { messages: [{role,content}], projectPath?: string }
 */
app.post('/api/ai/complete', async (req, res) => {
  try {
    const { messages, projectPath } = req.body || {}
    const result = await runCursorJsonChat({ messages, projectPath })
    return res.json({
      success: true,
      content: result.content,
      model: result.model,
      status: result.status,
    })
  } catch (error) {
    const status = error.status || 500
    return res.status(status).json({
      success: false,
      error: error.code || 'CURSOR_ERROR',
      message: error.message || 'Cursor AI complete failed',
    })
  }
})

/**
 * Bắt đầu phiên Agent.create (reuse send).
 * Body: { projectPath?: string, name?: string }
 */
app.post('/api/ai/session/start', async (req, res) => {
  try {
    const { projectPath, name } = req.body || {}
    const result = await startCursorAgentSession({ projectPath, name })
    return res.json({ success: true, ...result })
  } catch (error) {
    const status = error.status || 500
    return res.status(status).json({
      success: false,
      error: error.code || 'CURSOR_SESSION_ERROR',
      message: error.message || 'session start failed',
    })
  }
})

/**
 * Gửi tiếp trong phiên (delta hoặc priming full messages).
 * Body: { sessionId, message?, messages?, priming?, force? }
 */
app.post('/api/ai/session/send', async (req, res) => {
  try {
    const result = await sendCursorAgentSession(req.body || {})
    return res.json({ success: true, ...result })
  } catch (error) {
    const status = error.status || 500
    return res.status(status).json({
      success: false,
      error: error.code || 'CURSOR_SESSION_ERROR',
      message: error.message || 'session send failed',
    })
  }
})

/**
 * Stream session send (SSE) — Agent Chat cảm giác nhanh hơn.
 * Body: giống /session/send + light?
 */
app.post('/api/ai/session/send-stream', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
  res.setHeader('Cache-Control', 'no-cache, no-transform')
  res.setHeader('Connection', 'keep-alive')
  res.setHeader('X-Accel-Buffering', 'no')
  if (typeof res.flushHeaders === 'function') res.flushHeaders()

  const write = (obj) => {
    if (res.writableEnded) return
    res.write(`data: ${JSON.stringify(obj)}\n\n`)
  }

  try {
    await sendCursorAgentSessionStream(req.body || {}, { write })
  } catch (error) {
    write({
      type: 'error',
      error: error.code || 'CURSOR_SESSION_ERROR',
      message: error.message || 'session stream failed',
    })
  } finally {
    if (!res.writableEnded) res.end()
  }
})

/**
 * Đóng phiên — Agent asyncDispose.
 * Body: { sessionId }
 */
app.post('/api/ai/session/end', async (req, res) => {
  try {
    const { sessionId } = req.body || {}
    const result = await endCursorAgentSession(sessionId)
    return res.json({ success: true, ...result })
  } catch (error) {
    const status = error.status || 500
    return res.status(status).json({
      success: false,
      error: error.code || 'CURSOR_SESSION_ERROR',
      message: error.message || 'session end failed',
    })
  }
})

/**
 * Orchestrator API helpers — Node owns multi-turn; Worker is Cursor only.
 */
function orchestratorErrorResponse(res, error) {
  const status =
    error?.status ||
    (error instanceof OrchestratorError && error.code === 'CONFIG'
      ? 400
      : error?.code === 'MISSING_CURSOR_KEY' || error?.code === 'AUTH'
        ? 401
        : 500)
  return res.status(status).json({
    success: false,
    error: error?.code || 'ORCHESTRATOR_ERROR',
    message: error?.message || 'Orchestrator failed',
  })
}

async function handleOrchestratorCommand(command, req, res) {
  try {
    const result = await runOrchestrator(command, req.body || {})
    return res.json({ success: true, ...result })
  } catch (error) {
    return orchestratorErrorResponse(res, error)
  }
}

app.post('/api/orchestrator/analyze', (req, res) =>
  handleOrchestratorCommand('analyze', req, res)
)
app.post('/api/orchestrator/propose', (req, res) =>
  handleOrchestratorCommand('propose', req, res)
)
app.post('/api/orchestrator/revise', (req, res) =>
  handleOrchestratorCommand('revise', req, res)
)
app.post('/api/orchestrator/implement', (req, res) =>
  handleOrchestratorCommand('implement', req, res)
)
app.post('/api/orchestrator/apply-patches', (req, res) =>
  handleOrchestratorCommand('applyPatches', req, res)
)
app.post('/api/orchestrator/generate-tests', (req, res) =>
  handleOrchestratorCommand('generateTests', req, res)
)
app.post('/api/orchestrator/chat', (req, res) =>
  handleOrchestratorCommand('chat', req, res)
)
app.post('/api/orchestrator/chat/end', (req, res) =>
  handleOrchestratorCommand('chatEnd', req, res)
)

/**
 * Chat SSE — same event shape as /api/ai/session/send-stream (delta/done/error).
 */
app.post('/api/orchestrator/chat-stream', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
  res.setHeader('Cache-Control', 'no-cache, no-transform')
  res.setHeader('Connection', 'keep-alive')
  res.setHeader('X-Accel-Buffering', 'no')
  if (typeof res.flushHeaders === 'function') res.flushHeaders()

  const write = (obj) => {
    if (res.writableEnded) return
    res.write(`data: ${JSON.stringify(obj)}\n\n`)
  }

  try {
    write({ type: 'start' })
    const result = await runOrchestrator('chat', req.body || {}, {
      onDelta: (text) => write({ type: 'delta', text }),
    })
    write({
      type: 'done',
      content: result?.message || '',
      result,
    })
  } catch (error) {
    write({
      type: 'error',
      error: error?.code || 'ORCHESTRATOR_ERROR',
      message: error?.message || 'chat-stream failed',
    })
  } finally {
    if (!res.writableEnded) res.end()
  }
})

/**
 * Start HTTP server. Used by CLI (`node server/index.js`) and Electron embed.
 * @param {{ port?: number }} [opts]
 * @returns {Promise<import('node:http').Server>}
 */
export function startServer(opts = {}) {
  const port = Number(opts.port || process.env.PORT || PORT)
  ensureTasksDir()

  return new Promise((resolve, reject) => {
    const server = app.listen(port, () => {
      console.log(`[server] GitLab cache API listening on http://localhost:${port}`)
      console.log(`[server] Tasks dir: ${getTasksDir()}`)
      resolve(server)
    })
    server.on('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        console.error(
          `[server] Port ${port} đang bị chiếm bởi process khác (thường là server cũ / nhiều npm run dev).`
        )
        console.error(
          `[server] Windows: netstat -ano | findstr ":${port}"  rồi  taskkill /PID <pid> /F`
        )
        console.error(`[server] Chỉ chạy MỘT lần: npm run dev`)
      } else {
        console.error('[server] Listen error:', err)
      }
      // Thoát hẳn để node --watch không “treo” trong khi process cũ vẫn phục vụ lỗi
      reject(err)
      setTimeout(() => process.exit(1), 50)
    })
  })
}

/** Chỉ auto-listen khi chạy trực tiếp `node server/index.js` (không import embed). */
function isCliEntrypoint() {
  if (process.env.HR_ORBIT_EMBEDDED === '1') return false
  const entry = process.argv[1]
  if (!entry) return false
  try {
    return pathToFileURL(path.resolve(entry)).href === import.meta.url
  } catch {
    return false
  }
}

if (isCliEntrypoint()) {
  startServer().catch(() => process.exit(1))
}
