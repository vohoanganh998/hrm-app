/**
 * Thin HTTP client → Orchestrator (Node).
 * Multi-turn AI tool loops live on server/orchestrator — NOT in the browser.
 */
import axios from 'axios'

class AiAgentError extends Error {
  /**
   * @param {string} message
   * @param {'CONFIG' | 'PARSE' | 'SCHEMA' | 'AUTH' | 'PROVIDER'} code
   */
  constructor(message, code = 'PROVIDER') {
    super(message)
    this.name = 'AiAgentError'
    this.code = code
  }
}

export function joinProjectPath(projectRoot, relativePath) {
  const root = String(projectRoot || '').replace(/[/\\]+$/, '')
  const rel = String(relativePath || '')
    .replace(/^[/\\]+/, '')
    .replace(/\\/g, '/')
  const sep = root.includes('\\') ? '\\' : '/'
  return `${root}${sep}${rel.split('/').join(sep)}`
}

function getLocalApiBase() {
  const viteEnv = typeof import.meta !== 'undefined' ? import.meta.env || {} : {}
  const fromEnv = String(viteEnv.VITE_API_BASE || '').replace(/\/$/, '')
  if (fromEnv) return fromEnv
  if (viteEnv.DEV) return ''
  return 'http://127.0.0.1:8787'
}

function apiUrl(path) {
  const base = getLocalApiBase()
  return `${base || ''}${path}`
}

function mapHttpError(error) {
  if (error instanceof AiAgentError) throw error
  const status = error.response?.status
  const data = error.response?.data
  if (status === 401 || status === 403 || data?.error === 'MISSING_CURSOR_KEY') {
    throw new AiAgentError(
      'Unauthenticated — kiểm tra Cursor API Key trong Settings.',
      'AUTH'
    )
  }
  throw new AiAgentError(
    data?.message || error.message || 'Orchestrator request failed',
    'PROVIDER'
  )
}

/**
 * POST /api/orchestrator/* — returns result fields (strips success wrapper).
 * @param {string} path
 * @param {object} body
 * @param {{ timeout?: number }} [opts]
 */
async function postOrchestrator(path, body, opts = {}) {
  try {
    const { data, status } = await axios.post(apiUrl(path), body, {
      headers: {
        'Content-Type': 'application/json',
      },
      timeout: opts.timeout ?? 300000,
    })

    if (status === 401 || status === 403 || data?.error === 'MISSING_CURSOR_KEY') {
      throw new AiAgentError(
        'Unauthenticated — kiểm tra Cursor API Key trong Settings.',
        'AUTH'
      )
    }

    if (!data?.success) {
      throw new AiAgentError(
        data?.message || `Orchestrator ${path} thất bại.`,
        'PROVIDER'
      )
    }

    const { success: _s, ...result } = data
    return result
  } catch (error) {
    mapHttpError(error)
  }
}

/**
 * SSE client for /api/orchestrator/chat-stream.
 * @param {object} body
 * @param {(text: string) => void} [onDelta]
 */
async function fetchChatStream(body, onDelta) {
  const res = await fetch(apiUrl('/api/orchestrator/chat-stream'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify(body),
  })

  if (!res.ok) {
    let message = `chat-stream HTTP ${res.status}`
    try {
      const errBody = await res.json()
      message = errBody?.message || message
    } catch {
      /* ignore */
    }
    throw new AiAgentError(message, res.status === 401 ? 'AUTH' : 'PROVIDER')
  }

  if (!res.body) {
    throw new AiAgentError(
      'Trình duyệt/Electron không hỗ trợ stream body.',
      'PROVIDER'
    )
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let finalResult = null
  let lastDelta = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const chunks = buffer.split('\n\n')
    buffer = chunks.pop() || ''
    for (const chunk of chunks) {
      const line = chunk
        .split('\n')
        .map((l) => l.trim())
        .find((l) => l.startsWith('data:'))
      if (!line) continue
      let evt
      try {
        evt = JSON.parse(line.slice(5).trim())
      } catch {
        continue
      }
      if (evt.type === 'delta' && typeof evt.text === 'string') {
        lastDelta = evt.text
        onDelta?.(evt.text)
      } else if (evt.type === 'done') {
        finalResult = evt.result || {
          status: 'REPLY',
          message: String(evt.content || lastDelta || ''),
          source: 'live',
          mockReason: null,
        }
        if (evt.content) onDelta?.(String(evt.content))
      } else if (evt.type === 'error') {
        throw new AiAgentError(
          evt.message || 'chat-stream failed',
          'PROVIDER'
        )
      }
    }
  }

  if (!finalResult) {
    throw new AiAgentError(
      'Stream kết thúc nhưng không có kết quả chat.',
      'PROVIDER'
    )
  }
  return finalResult
}

/** Presentation helper — UI tree scan may still call backend read-files. */
async function readProjectFiles(projectPath, fileRequests) {
  const files = (fileRequests || []).map((item) => {
    if (typeof item === 'string') return { path: item }
    return {
      path: item.path || item.file || '',
      startLine: item.startLine,
      endLine: item.endLine,
    }
  })

  const { data } = await axios.post(
    apiUrl('/api/project/read-files'),
    { projectPath, files },
    {
      timeout: 30000,
    }
  )

  if (!data?.success || !data.contents || typeof data.contents !== 'object') {
    throw new AiAgentError(
      data?.message || 'Backend read-files thất bại.',
      'PROVIDER'
    )
  }
  return { contents: data.contents, meta: data.meta || {} }
}

async function fetchFileOutline(projectPath, filePath) {
  const { data } = await axios.post(
    apiUrl('/api/project/file-outline'),
    { projectPath, filePath },
    {
      timeout: 30000,
    }
  )

  if (!data?.success || !Array.isArray(data.outline)) {
    throw new AiAgentError(
      data?.message || `Backend file-outline thất bại cho ${filePath}`,
      'PROVIDER'
    )
  }

  return {
    filePath: data.filePath || filePath,
    totalLines: data.totalLines || 0,
    outline: data.outline,
  }
}

async function writeProjectFiles(projectPath, files) {
  const { data } = await axios.post(
    apiUrl('/api/project/write-files'),
    { projectPath, files, backup: true },
    {
      timeout: 60000,
    }
  )

  if (!data?.success) {
    const detail =
      (data?.errors || []).map((e) => `${e.path}: ${e.message}`).join('; ') ||
      data?.message ||
      'write-files failed'
    throw new AiAgentError(detail, 'PROVIDER')
  }
  return data
}

export async function analyzeWithMultiTurn(
  projectPath,
  fileTree,
  taskData,
  options = {}
) {
  return postOrchestrator('/api/orchestrator/analyze', {
    projectPath,
    fileTree,
    taskData,
    maxTurns: options.maxTurns,
  })
}

export async function reviseTaskPlan(
  projectPath,
  currentPlan,
  userFeedback,
  taskData,
  userClarifications = {}
) {
  return postOrchestrator('/api/orchestrator/revise', {
    projectPath,
    currentPlan,
    userFeedback,
    taskData,
    userClarifications,
  })
}

export async function proposeTaskChanges(
  projectPath,
  taskData,
  userClarifications = {},
  options = {}
) {
  return postOrchestrator('/api/orchestrator/propose', {
    projectPath,
    taskData,
    userClarifications,
    fileTree: options.fileTree,
    maxTurns: options.maxTurns,
  })
}

export async function implementTaskChanges(
  projectPath,
  taskData,
  userClarifications = {},
  options = {}
) {
  return postOrchestrator('/api/orchestrator/implement', {
    projectPath,
    taskData,
    userClarifications,
    fileTree: options.fileTree,
    approvedPlan: options.approvedPlan,
    maxTurns: options.maxTurns,
    dryRun: Boolean(options.dryRun),
  })
}

/**
 * Ghi file từ pendingPatches đã preview (không gọi AI).
 */
export async function applyPendingPatches(projectPath, pendingPatches) {
  return postOrchestrator('/api/orchestrator/apply-patches', {
    projectPath,
    pendingPatches,
  })
}

export async function generateTestCases(
  issueData,
  userClarifications = {},
  options = {}
) {
  return postOrchestrator('/api/orchestrator/generate-tests', {
    issueData,
    userClarifications,
    projectPath: options.projectPath,
  })
}

/**
 * Freeform chat via orchestrator SSE. KeepAlive session lives on Node.
 */
export async function runFreeformAgentChat(userMessage, options = {}) {
  try {
    return await fetchChatStream(
      {
        userMessage,
        projectPath: options.projectPath,
        hasTask: options.hasTask,
        taskSummary: options.taskSummary,
        maxTurns: options.maxTurns,
        clientSessionKey: options.clientSessionKey,
      },
      options.onDelta
    )
  } catch (error) {
    console.warn(
      '[aiAgentService] runFreeformAgentChat failed:',
      error.message
    )
    return {
      status: 'ERROR',
      message: error?.message || 'Chat agent thất bại',
      source: 'error',
      mockReason: error?.message || 'AI call failed',
      turns: 0,
    }
  }
}

/**
 * Dispose phiên Agent Chat keep-alive trên Orchestrator.
 */
export async function endChatAgentSession(clientSessionKey) {
  try {
    await postOrchestrator('/api/orchestrator/chat/end', {
      clientSessionKey: clientSessionKey || 'default',
    })
  } catch {
    /* ignore end errors */
  }
}

export { AiAgentError, readProjectFiles, fetchFileOutline, writeProjectFiles }
