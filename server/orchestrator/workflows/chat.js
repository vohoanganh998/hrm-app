/**
 * Freeform chat — Orchestrator decides single chat turn (or small REPLY-only loop).
 * KeepAlive session on Worker. Stream via onDelta.
 */
import { extractJson, OrchestratorError } from '../json.js'
import { withWorkerSession, endChatSession } from '../worker.js'

/**
 * @param {{
 *   userMessage?: string,
 *   message?: string,
 *   projectPath?: string,
 *   hasTask?: boolean,
 *   taskSummary?: string,
 *   maxTurns?: number,
 *   clientSessionKey?: string,
 *   onTurn?: Function,
 *   onDelta?: Function,
 * }} payload
 * @param {{ onDelta?: Function }} [io]
 */
export async function runChat(payload = {}, io = {}) {
  const userMessage = payload.userMessage || payload.message || ''
  const onDelta =
    typeof io.onDelta === 'function'
      ? io.onDelta
      : typeof payload.onDelta === 'function'
        ? payload.onDelta
        : null
  const onTurn = typeof payload.onTurn === 'function' ? payload.onTurn : null
  const maxTurns = Math.min(Math.max(Number(payload.maxTurns) || 5, 1), 8)
  const hasTask = Boolean(payload.hasTask)
  const clientSessionKey = payload.clientSessionKey || 'default'

  return withWorkerSession(
    payload.projectPath,
    ({ sendMessages }) =>
      chatCore({
        userMessage,
        hasTask,
        taskSummary: payload.taskSummary,
        maxTurns,
        onTurn,
        onDelta,
        sendMessages,
      }),
    {
      keepAlive: true,
      clientSessionKey,
      name: 'hr-orbit-chat',
    }
  )
}

async function chatCore({
  userMessage,
  hasTask,
  taskSummary,
  maxTurns,
  onTurn,
  onDelta,
  sendMessages,
}) {
  const system = [
    'Orbit fast chat. Vietnamese OK. JSON only.',
    'Reply with: {"status":"REPLY","message":"..."}',
    'No tools. No file edits. Keep answers short and helpful.',
  ].join(' ')

  const history = [
    { role: 'system', content: system },
    {
      role: 'user',
      content: [
        `hasTask=${hasTask}`,
        taskSummary ? `taskSummary=${taskSummary}` : '',
        '',
        'User:',
        String(userMessage || ''),
      ]
        .filter(Boolean)
        .join('\n'),
    },
  ]

  try {
    let turns = 0
    while (turns < maxTurns) {
      turns += 1
      onTurn?.({ phase: 'ai_request', turn: turns, maxTurns })
      const raw = await sendMessages(history, {
        stream: true,
        light: true,
        onDelta: (partial) => {
          onDelta?.(partial)
          onTurn?.({ phase: 'ai_stream', turn: turns, partial })
        },
      })
      history.push({ role: 'assistant', content: raw })
      const parsed = extractJson(raw)
      onTurn?.({ phase: 'ai_response', turn: turns, parsed })

      if (
        String(parsed?.status || '').toUpperCase() === 'REPLY' ||
        typeof parsed?.message === 'string'
      ) {
        return {
          status: 'REPLY',
          message:
            String(parsed.message || parsed.summary || '').trim() ||
            'Đã xử lý.',
          source: 'live',
          mockReason: null,
          turns,
        }
      }

      history.push({
        role: 'user',
        content: 'Invalid shape. Return {"status":"REPLY","message":"..."}.',
      })
    }

    throw new OrchestratorError(
      `Chat dừng sau ${maxTurns} lượt chưa có REPLY.`,
      'PARSE'
    )
  } catch (error) {
    console.warn('[orchestrator/chat] failed:', error.message)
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
 * @param {{ clientSessionKey?: string }} [payload]
 */
export async function runChatEnd(payload = {}) {
  return endChatSession(payload.clientSessionKey || 'default')
}
