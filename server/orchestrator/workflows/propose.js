/**
 * Propose — Node soạn context trước; Worker chỉ trả PLAN JSON.
 */
import { buildWorkerBrief } from '../contextBuilder.js'
import {
  OrchestratorError,
  extractJson,
  normalizePlanChanges,
} from '../json.js'
import { withWorkerSession } from '../worker.js'

/**
 * @param {{
 *   projectPath: string,
 *   taskData?: object,
 *   userClarifications?: unknown,
 *   fileTree?: unknown,
 * }} payload
 */
export async function runPropose(payload = {}) {
  const {
    projectPath,
    taskData = {},
    userClarifications = {},
    fileTree,
  } = payload

  return withWorkerSession(projectPath, ({ sendMessages }) =>
    proposeCore({
      projectPath,
      taskData,
      userClarifications,
      fileTree,
      sendMessages,
    })
  )
}

async function proposeCore({
  projectPath,
  taskData,
  userClarifications,
  fileTree,
  sendMessages,
}) {
  try {
    if (!projectPath || typeof projectPath !== 'string') {
      throw new OrchestratorError('Thiếu projectPath để đề xuất plan.', 'CONFIG')
    }

    const brief = await buildWorkerBrief(projectPath, {
      fileTree,
      taskData,
      userClarifications,
      readLimit: 12,
      indexReason: 'before_propose',
    })

    const system = [
      'You are a senior Software Engineer proposing an implementation PLAN.',
      'Node already prepared file outlines + contents. Do NOT request GET_OUTLINE / READ_*.',
      'Do NOT WRITE_FILES. Return ONLY plan JSON:',
      '{"status":"PLAN","summary":"high-level approach","risks":["..."],"changes":[{"path":"src/a.js","action":"modify"|"create"|"delete","reason":"why","outline":"what will change"}]}',
      'Keep changes minimal. Prefer modify over create. Valid JSON only.',
    ].join(' ')

    const history = [
      { role: 'system', content: system },
      {
        role: 'user',
        content: [
          'Propose an edit plan. Human will review before any write.',
          'Use ONLY the Node-prepared context.',
          '',
          brief.userBrief,
        ].join('\n'),
      },
    ]

    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const raw = await sendMessages(history)
      history.push({ role: 'assistant', content: raw })
      const parsed = extractJson(raw)
      const status = String(parsed?.status || '').toUpperCase()
      const changes = normalizePlanChanges(parsed?.changes)

      if ((status === 'PLAN' || status === 'READY') && changes.length) {
        return {
          status: 'PLAN',
          summary: String(parsed.summary || '').trim() || 'Implementation plan',
          risks: Array.isArray(parsed.risks)
            ? parsed.risks.map((r) => String(r)).filter(Boolean)
            : [],
          changes,
          source: 'live',
          mockReason: null,
          turns: attempt,
          filesRead: brief.filesRead,
          outlinesFetched: brief.outlinesFetched,
          contextBuiltBy: 'node',
          raw: parsed,
        }
      }

      history.push({
        role: 'user',
        content:
          'Invalid. Return PLAN JSON with non-empty changes[]. No file tools.',
      })
    }

    throw new OrchestratorError('Worker không trả PLAN hợp lệ.', 'PARSE')
  } catch (error) {
    console.warn('[orchestrator/propose] failed:', error.message)
    return {
      status: 'ERROR',
      summary: error?.message || 'Propose plan failed',
      risks: [],
      changes: [],
      source: 'error',
      mockReason: error?.message || 'Propose failed',
      turns: 0,
      filesRead: [],
      outlinesFetched: [],
      contextBuiltBy: 'node',
    }
  }
}
