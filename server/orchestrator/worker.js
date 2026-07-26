/**
 * Worker — wraps cursorSession. Orchestrator owns workflow; Worker only talks to AI.
 *
 * Chat keep-alive: module-level map keyed by clientSessionKey (default: "default").
 */
import {
  startCursorAgentSession,
  sendCursorAgentSession,
  sendCursorAgentSessionStream,
  endCursorAgentSession,
} from '../cursorSession.js'
import { OrchestratorError } from './json.js'

/**
 * @typedef {{
 *   sessionId: string,
 *   primed: boolean,
 *   lastHistoryLen: number,
 *   projectPath?: string,
 *   keepAlive?: boolean,
 * }} WorkerSessionState
 */

/** @type {Map<string, WorkerSessionState>} */
const chatSessions = new Map()

const DEFAULT_CHAT_KEY = 'default'

/**
 * @param {string} [projectPath]
 * @param {string} [name]
 */
export async function createSession(projectPath, name) {
  try {
    return await startCursorAgentSession({
      projectPath: projectPath || undefined,
      name: name || 'hr-orbit-session',
    })
  } catch (error) {
    const err = new OrchestratorError(
      error?.message || 'Không start được AI session.',
      error?.code === 'MISSING_CURSOR_KEY' ? 'CONFIG' : 'PROVIDER'
    )
    err.status = error?.status || 500
    throw err
  }
}

/**
 * @param {string} sessionId
 * @param {{
 *   messages?: Array<{ role: string, content: string }>,
 *   message?: string,
 *   priming?: boolean,
 *   light?: boolean,
 *   force?: boolean,
 * }} body
 */
export async function send(sessionId, body = {}) {
  try {
    const result = await sendCursorAgentSession({
      sessionId,
      ...body,
    })
    return result.content
  } catch (error) {
    throw mapWorkerError(error)
  }
}

/**
 * @param {string} sessionId
 * @param {object} body
 * @param {(text: string) => void} [onDelta]
 */
export async function sendStream(sessionId, body = {}, onDelta) {
  let finalContent = ''
  try {
    await sendCursorAgentSessionStream(
      { sessionId, ...body },
      {
        write: (evt) => {
          if (evt?.type === 'delta' && typeof evt.text === 'string') {
            onDelta?.(evt.text)
          } else if (evt?.type === 'done') {
            finalContent = String(evt.content || '')
            if (finalContent) onDelta?.(finalContent)
          } else if (evt?.type === 'error') {
            throw new OrchestratorError(
              evt.message || 'session stream failed',
              'PROVIDER'
            )
          }
        },
      }
    )
  } catch (error) {
    if (error instanceof OrchestratorError) throw error
    throw mapWorkerError(error)
  }

  if (!finalContent) {
    throw new OrchestratorError(
      'Stream kết thúc nhưng không có content.',
      'PROVIDER'
    )
  }
  return finalContent
}

/**
 * @param {string} sessionId
 */
export async function endSession(sessionId) {
  if (!sessionId) return { ok: true, ended: false }
  try {
    return await endCursorAgentSession(sessionId)
  } catch {
    return { ok: true, ended: false }
  }
}

function mapWorkerError(error) {
  if (error instanceof OrchestratorError) return error
  const status = error?.status
  const code =
    error?.code === 'MISSING_CURSOR_KEY'
      ? 'CONFIG'
      : status === 401 || status === 403
        ? 'AUTH'
        : 'PROVIDER'
  const err = new OrchestratorError(
    error?.message || 'Cursor worker error',
    code
  )
  err.status = status || 500
  return err
}

/**
 * Build send body from message history + session priming state (delta optimization).
 * @param {WorkerSessionState} state
 * @param {Array<{ role: string, content: string }>} payloadMessages
 * @param {{ light?: boolean }} [opts]
 */
function buildSendBody(state, payloadMessages, opts = {}) {
  const prevLen = state.lastHistoryLen || 0
  if (!state.primed) {
    return {
      sessionId: state.sessionId,
      messages: payloadMessages,
      priming: true,
      light: Boolean(opts.light),
    }
  }
  if (payloadMessages.length > prevLen) {
    const delta = payloadMessages
      .slice(prevLen)
      .filter((m) => String(m.role || '').toLowerCase() === 'user')
    const message =
      delta.map((m) => String(m.content || '')).join('\n\n').trim() ||
      String(payloadMessages[payloadMessages.length - 1]?.content || '')
    return {
      sessionId: state.sessionId,
      message,
      priming: false,
      light: Boolean(opts.light),
    }
  }
  const lastUser = [...payloadMessages]
    .reverse()
    .find((m) => String(m.role || '').toLowerCase() === 'user')
  return {
    sessionId: state.sessionId,
    message: String(
      lastUser?.content ||
        payloadMessages[payloadMessages.length - 1]?.content ||
        ''
    ),
    priming: false,
    light: Boolean(opts.light),
  }
}

/**
 * Ephemeral or keep-alive worker session around a workflow.
 *
 * @template T
 * @param {string|undefined} projectPath
 * @param {(api: {
 *   sendMessages: (messages: Array<{role:string,content:string}>, opts?: { stream?: boolean, light?: boolean, onDelta?: Function }) => Promise<string>
 * }) => Promise<T>} fn
 * @param {{ keepAlive?: boolean, clientSessionKey?: string, name?: string }} [opts]
 * @returns {Promise<T>}
 */
export async function withWorkerSession(projectPath, fn, opts = {}) {
  const keepAlive = Boolean(opts.keepAlive)
  const clientKey = String(opts.clientSessionKey || DEFAULT_CHAT_KEY)
  const nextPath = projectPath || undefined

  if (keepAlive) {
    let state = chatSessions.get(clientKey)
    if (
      state &&
      nextPath &&
      state.projectPath &&
      state.projectPath !== nextPath
    ) {
      await endChatSession(clientKey)
      state = null
    }

    if (!state) {
      const created = await createSession(
        nextPath,
        opts.name || 'hr-orbit-chat'
      )
      state = {
        sessionId: created.sessionId,
        primed: false,
        lastHistoryLen: 0,
        projectPath: nextPath,
        keepAlive: true,
      }
      chatSessions.set(clientKey, state)
    }

    return fn({
      sendMessages: (messages, sendOpts = {}) =>
        sendViaState(state, messages, sendOpts),
    })
  }

  // Ephemeral: create → run → end. If chat keep-alive exists, park it.
  const parkedEntries = []
  for (const [key, s] of chatSessions) {
    parkedEntries.push([key, s])
    chatSessions.delete(key)
  }

  const created = await createSession(
    nextPath,
    opts.name || 'hr-orbit-session'
  )
  /** @type {WorkerSessionState} */
  const state = {
    sessionId: created.sessionId,
    primed: false,
    lastHistoryLen: 0,
    projectPath: nextPath,
    keepAlive: false,
  }

  try {
    return await fn({
      sendMessages: (messages, sendOpts = {}) =>
        sendViaState(state, messages, sendOpts),
    })
  } finally {
    await endSession(state.sessionId)
    for (const [key, s] of parkedEntries) {
      chatSessions.set(key, s)
    }
  }
}

/**
 * @param {WorkerSessionState} state
 * @param {Array<{ role: string, content: string }>} payloadMessages
 * @param {{ stream?: boolean, light?: boolean, onDelta?: Function }} [opts]
 */
async function sendViaState(state, payloadMessages, opts = {}) {
  const body = buildSendBody(state, payloadMessages, opts)
  let content
  if (opts.stream) {
    content = await sendStream(state.sessionId, body, opts.onDelta)
  } else {
    content = await send(state.sessionId, body)
  }
  state.primed = true
  state.lastHistoryLen = payloadMessages.length
  return content
}

/**
 * End chat keep-alive session (Reset chat / đổi project).
 * @param {string} [clientSessionKey]
 */
export async function endChatSession(clientSessionKey = DEFAULT_CHAT_KEY) {
  const key = String(clientSessionKey || DEFAULT_CHAT_KEY)
  const state = chatSessions.get(key)
  chatSessions.delete(key)
  if (!state?.sessionId) return { ok: true, ended: false }
  return endSession(state.sessionId)
}
