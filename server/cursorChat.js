import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Agent, Cursor, JsonlLocalAgentStore } from '@cursor/sdk'
import { readSettingsFromFile } from './configStore.js'

export const DEFAULT_MODEL = process.env.CURSOR_MODEL || 'composer-2.5'

let jsonlStore = null
let cursorConfigured = false

/**
 * Electron / Node cũ không có node:sqlite — dùng JSONL store thay SQLite mặc định.
 */
export function getLocalAgentStore() {
  if (jsonlStore) return jsonlStore
  const root =
    process.env.CURSOR_AGENT_STORE?.trim() ||
    path.join(os.homedir(), '.hr-orbit', 'cursor-agent-store')
  fs.mkdirSync(root, { recursive: true })
  jsonlStore = new JsonlLocalAgentStore(root)
  return jsonlStore
}

export function ensureCursorSdkConfigured() {
  if (cursorConfigured) return
  Cursor.configure({
    local: { store: getLocalAgentStore() },
  })
  cursorConfigured = true
}

/**
 * Flatten chat messages into one prompt for Cursor Agent.
 * @param {Array<{ role: string, content: string }>} messages
 */
export function formatMessagesPrompt(messages = []) {
  const parts = [
    'IMPORTANT CONSTRAINTS:',
    '- Do NOT modify, create, or delete any files in the workspace.',
    '- Do NOT run shell commands that change the project.',
    '- Reply with VALID JSON only (no markdown fences unless the JSON itself requires strings with newlines).',
    '- Your entire response must be a single JSON object or array as instructed in the conversation.',
    '',
    '=== CONVERSATION ===',
  ]

  for (const msg of messages) {
    const role = String(msg?.role || 'user').toUpperCase()
    const content = String(msg?.content || '')
    parts.push(`[${role}]\n${content}`)
  }

  parts.push('', '[ASSISTANT]\nReturn the next JSON response now:')
  return parts.join('\n\n')
}

/**
 * Shorter priming prompt for freeform Agent Chat (light mode).
 * @param {Array<{ role: string, content: string }>} messages
 */
export function formatLightChatPrompt(messages = []) {
  const parts = [
    'Fast chat mode. Reply with VALID JSON only (no markdown fences).',
    'Do NOT modify or delete project files. Do NOT run destructive shell commands.',
    '',
    '=== CONVERSATION ===',
  ]
  for (const msg of messages) {
    const role = String(msg?.role || 'user').toUpperCase()
    parts.push(`[${role}]\n${String(msg?.content || '')}`)
  }
  parts.push('', '[ASSISTANT]\nReturn the JSON now:')
  return parts.join('\n\n')
}

/**
 * @param {import('@cursor/sdk').Run} run
 * @param {number} [timeoutMs]
 */
export async function waitRunWithTimeout(run, timeoutMs) {
  const AGENT_TIMEOUT_MS =
    timeoutMs ?? Number(process.env.CURSOR_AGENT_TIMEOUT_MS || 120000)
  let timeoutId
  try {
    return await Promise.race([
      run.wait(),
      new Promise((_, reject) => {
        timeoutId = setTimeout(() => {
          const err = new Error(
            `Cursor không phản hồi sau ${Math.round(AGENT_TIMEOUT_MS / 1000)}s (timeout / không kết nối được).`
          )
          err.code = 'CURSOR_TIMEOUT'
          err.status = 504
          reject(err)
        }, AGENT_TIMEOUT_MS)
        if (typeof timeoutId.unref === 'function') timeoutId.unref()
      }),
    ])
  } finally {
    if (timeoutId) clearTimeout(timeoutId)
  }
}

/**
 * @param {import('@cursor/sdk').RunResult} result
 * @param {string} [fallbackModel]
 */
export function extractRunContent(result, fallbackModel = DEFAULT_MODEL) {
  if (result.status === 'error') {
    const err = new Error(
      result.error?.message || 'Cursor agent run failed'
    )
    err.code = result.error?.code || 'CURSOR_RUN_ERROR'
    err.status = 502
    throw err
  }

  const content = String(result.result || '').trim()
  if (!content) {
    const err = new Error('Cursor agent không trả về nội dung')
    err.code = 'EMPTY_RESPONSE'
    err.status = 502
    throw err
  }

  return {
    content,
    status: result.status,
    model: result.model?.id || fallbackModel,
    durationMs: result.durationMs,
    usage: result.usage,
  }
}

/**
 * Call Cursor local agent (uses Cursor API key from config.txt).
 * One-shot: Agent.prompt = create → send → dispose.
 * @param {{ messages: Array<{role:string,content:string}>, projectPath?: string }} opts
 * @returns {Promise<{ content: string, status: string, model?: string }>}
 */
export async function runCursorJsonChat({ messages, projectPath } = {}) {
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

  if (!Array.isArray(messages) || !messages.length) {
    const err = new Error('messages phải là mảng không rỗng')
    err.code = 'INVALID_MESSAGES'
    err.status = 400
    throw err
  }

  const cwd =
    typeof projectPath === 'string' && projectPath.trim()
      ? path.resolve(projectPath.trim())
      : process.cwd()

  const prompt = formatMessagesPrompt(messages)
  const modelId = DEFAULT_MODEL

  const AGENT_TIMEOUT_MS = Number(process.env.CURSOR_AGENT_TIMEOUT_MS || 120000)

  let result
  let timeoutId
  try {
    const agentPromptPromise = Agent.prompt(prompt, {
      apiKey: String(cursorKey).trim(),
      model: { id: modelId },
      local: {
        cwd,
        store: getLocalAgentStore(),
      },
      name: 'hr-orbit-json-chat',
    })

    result = await Promise.race([
      agentPromptPromise,
      new Promise((_, reject) => {
        timeoutId = setTimeout(() => {
          const err = new Error(
            `Cursor không phản hồi sau ${Math.round(AGENT_TIMEOUT_MS / 1000)}s (timeout / không kết nối được).`
          )
          err.code = 'CURSOR_TIMEOUT'
          err.status = 504
          reject(err)
        }, AGENT_TIMEOUT_MS)
        if (typeof timeoutId.unref === 'function') timeoutId.unref()
      }),
    ])
  } catch (error) {
    if (error?.code === 'CURSOR_TIMEOUT') throw error
    const err = new Error(
      error?.message || 'Không kết nối được Cursor Agent.'
    )
    err.code = error?.code || 'CURSOR_CONNECT_ERROR'
    err.status = error?.status || 502
    throw err
  } finally {
    if (timeoutId) clearTimeout(timeoutId)
  }

  return extractRunContent(result, DEFAULT_MODEL)
}
