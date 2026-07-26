/**
 * Reuse Agent.create() across multiple send() trong một phiên.
 * Dùng bởi /api/ai/session/* — không thay thế one-shot Agent.prompt.
 */
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { Agent } from '@cursor/sdk'
import { readSettingsFromFile } from './configStore.js'
import {
  DEFAULT_MODEL,
  ensureCursorSdkConfigured,
  formatMessagesPrompt,
  formatLightChatPrompt,
  getLocalAgentStore,
  waitRunWithTimeout,
  extractRunContent,
} from './cursorChat.js'

/** @type {Map<string, { agent: import('@cursor/sdk').SDKAgent, agentId: string, cwd: string, createdAt: number, sendCount: number }>} */
const sessions = new Map()

const SESSION_TTL_MS = Number(process.env.CURSOR_SESSION_TTL_MS || 30 * 60 * 1000)

function sweepExpiredSessions() {
  const now = Date.now()
  for (const [id, s] of sessions) {
    if (now - s.createdAt > SESSION_TTL_MS) {
      sessions.delete(id)
      Promise.resolve()
        .then(() => s.agent[Symbol.asyncDispose]())
        .catch(() => {})
    }
  }
}

/**
 * @param {{ projectPath?: string, name?: string }} [opts]
 */
export async function startCursorAgentSession(opts = {}) {
  sweepExpiredSessions()
  ensureCursorSdkConfigured()

  const { cursorKey } = readSettingsFromFile()
  if (!cursorKey || !String(cursorKey).trim()) {
    const err = new Error(
      'Thiếu Cursor API Key. Vào Settings → Cursor API Key (config.txt).'
    )
    err.code = 'MISSING_CURSOR_KEY'
    err.status = 401
    throw err
  }

  const cwd =
    typeof opts.projectPath === 'string' && opts.projectPath.trim()
      ? path.resolve(opts.projectPath.trim())
      : process.cwd()

  const modelId = DEFAULT_MODEL

  const agent = await Agent.create({
    apiKey: String(cursorKey).trim(),
    model: { id: modelId },
    name: opts.name || 'hr-orbit-session',
    local: {
      cwd,
      store: getLocalAgentStore(),
    },
  })

  const sessionId = randomUUID()
  sessions.set(sessionId, {
    agent,
    agentId: agent.agentId,
    cwd,
    createdAt: Date.now(),
    sendCount: 0,
  })

  return {
    sessionId,
    agentId: agent.agentId,
    cwd,
    model: modelId,
  }
}

function resolveSessionSendText(opts = {}) {
  if (opts.priming && Array.isArray(opts.messages) && opts.messages.length) {
    return opts.light
      ? formatLightChatPrompt(opts.messages)
      : formatMessagesPrompt(opts.messages)
  }
  if (typeof opts.message === 'string' && opts.message.trim()) {
    return opts.message.trim()
  }
  if (Array.isArray(opts.messages) && opts.messages.length) {
    return opts.light
      ? formatLightChatPrompt(opts.messages)
      : formatMessagesPrompt(opts.messages)
  }
  return ''
}

function textFromSdkMessage(msg) {
  if (!msg || typeof msg !== 'object') return ''
  if (msg.type === 'assistant' && msg.message?.content) {
    return (msg.message.content || [])
      .filter((b) => b && b.type === 'text' && b.text)
      .map((b) => b.text)
      .join('')
  }
  if (msg.type === 'thinking' && typeof msg.text === 'string') {
    return ''
  }
  return ''
}

/**
 * @param {{
 *   sessionId: string,
 *   message?: string,
 *   messages?: Array<{ role: string, content: string }>,
 *   priming?: boolean,
 *   force?: boolean,
 *   light?: boolean,
 * }} opts
 */
export async function sendCursorAgentSession(opts = {}) {
  const sessionId = String(opts.sessionId || '').trim()
  const entry = sessions.get(sessionId)
  if (!entry) {
    const err = new Error(`AI session không tồn tại hoặc đã đóng: ${sessionId}`)
    err.code = 'SESSION_NOT_FOUND'
    err.status = 404
    throw err
  }

  const text = resolveSessionSendText(opts)
  if (!text) {
    const err = new Error('session send cần message hoặc messages')
    err.code = 'INVALID_MESSAGES'
    err.status = 400
    throw err
  }

  const sendOpts =
    opts.force === true ? { local: { force: true } } : undefined

  let run
  try {
    run = sendOpts
      ? await entry.agent.send(text, sendOpts)
      : await entry.agent.send(text)
  } catch (error) {
    const msg = String(error?.message || '')
    if (/active run/i.test(msg) && opts.force !== true) {
      run = await entry.agent.send(text, { local: { force: true } })
    } else {
      throw error
    }
  }

  const result = await waitRunWithTimeout(run)
  entry.sendCount += 1

  const parsed = extractRunContent(result, DEFAULT_MODEL)

  return {
    ...parsed,
    sessionId,
    agentId: entry.agentId,
    runId: run.id,
    sendCount: entry.sendCount,
  }
}

/**
 * Stream Agent.send qua SSE writer.
 * @param {object} opts — giống sendCursorAgentSession + light?
 * @param {{ write: (obj: object) => void }} io
 */
export async function sendCursorAgentSessionStream(opts, io) {
  const write = typeof io?.write === 'function' ? io.write : () => {}
  const sessionId = String(opts.sessionId || '').trim()
  const entry = sessions.get(sessionId)
  if (!entry) {
    const err = new Error(`AI session không tồn tại hoặc đã đóng: ${sessionId}`)
    err.code = 'SESSION_NOT_FOUND'
    err.status = 404
    throw err
  }

  const text = resolveSessionSendText(opts)
  if (!text) {
    const err = new Error('session send cần message hoặc messages')
    err.code = 'INVALID_MESSAGES'
    err.status = 400
    throw err
  }

  const sendIndex = entry.sendCount + 1

  write({
    type: 'start',
    sessionId,
    agentId: entry.agentId,
    sendIndex,
  })

  let run
  try {
    run =
      opts.force === true
        ? await entry.agent.send(text, { local: { force: true } })
        : await entry.agent.send(text)
  } catch (error) {
    const msg = String(error?.message || '')
    if (/active run/i.test(msg) && opts.force !== true) {
      run = await entry.agent.send(text, { local: { force: true } })
    } else {
      throw error
    }
  }

  let assembled = ''
  try {
    if (typeof run.supports === 'function' && run.supports('stream')) {
      for await (const msg of run.stream()) {
        const piece = textFromSdkMessage(msg)
        if (!piece) {
          if (msg?.type === 'status') {
            write({ type: 'status', status: msg.status, message: msg.message })
          }
          continue
        }
        if (piece.startsWith(assembled)) assembled = piece
        else assembled += piece
        write({ type: 'delta', text: assembled })
      }
    }
  } catch (streamErr) {
    write({
      type: 'status',
      status: 'STREAM_WARN',
      message: streamErr?.message || 'stream interrupted',
    })
  }

  const result = await waitRunWithTimeout(run)
  entry.sendCount += 1
  const parsed = extractRunContent(result, DEFAULT_MODEL)

  write({
    type: 'done',
    content: parsed.content,
    status: parsed.status,
    model: parsed.model,
    durationMs: parsed.durationMs,
    usage: parsed.usage,
    sessionId,
    agentId: entry.agentId,
    runId: run.id,
    sendCount: entry.sendCount,
    streamedPreview: assembled || undefined,
  })

  return {
    ...parsed,
    sessionId,
    agentId: entry.agentId,
    runId: run.id,
    sendCount: entry.sendCount,
  }
}

/**
 * @param {string} sessionId
 */
export async function endCursorAgentSession(sessionId) {
  const id = String(sessionId || '').trim()
  const entry = sessions.get(id)
  if (!entry) return { ok: true, ended: false }
  sessions.delete(id)
  try {
    await entry.agent[Symbol.asyncDispose]()
  } catch {
    try {
      entry.agent.close()
    } catch {
      /* ignore */
    }
  }
  return { ok: true, ended: true, agentId: entry.agentId, sendCount: entry.sendCount }
}

export function getActiveCursorSessionCount() {
  return sessions.size
}
