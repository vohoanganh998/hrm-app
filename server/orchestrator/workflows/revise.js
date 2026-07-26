/**
 * Revise plan from human chat feedback — single Worker turn, no file writes.
 */
import {
  buildIssueContext,
  formatClarifications,
} from '../context.js'
import {
  OrchestratorError,
  extractJson,
  normalizePlanChanges,
} from '../json.js'
import { withWorkerSession } from '../worker.js'

/**
 * @param {{
 *   projectPath: string,
 *   currentPlan?: object,
 *   userFeedback?: string,
 *   taskData?: object,
 *   userClarifications?: unknown,
 * }} payload
 */
export async function runRevise(payload = {}) {
  const {
    projectPath,
    currentPlan,
    userFeedback,
    taskData = {},
    userClarifications = {},
  } = payload

  return withWorkerSession(projectPath, ({ sendMessages }) =>
    reviseCore({
      projectPath,
      currentPlan,
      userFeedback,
      taskData,
      userClarifications,
      sendMessages,
    })
  )
}

async function reviseCore({
  projectPath,
  currentPlan,
  userFeedback,
  taskData,
  userClarifications,
  sendMessages,
}) {
  try {
    if (!projectPath || !currentPlan) {
      throw new OrchestratorError('Thiếu projectPath/plan để revise.', 'CONFIG')
    }
    const feedback = String(userFeedback || '').trim()
    if (!feedback) {
      throw new OrchestratorError('Feedback rỗng.', 'CONFIG')
    }

    const system = [
      'You revise an implementation PLAN based on human chat feedback.',
      'Do NOT write files. Return ONLY updated PLAN JSON:',
      '{"status":"PLAN","summary":"...","risks":["..."],"changes":[{"path":"...","action":"modify"|"create"|"delete","reason":"...","outline":"..."}]}',
      'Keep the plan concrete and minimal. Apply the human feedback faithfully.',
    ].join(' ')

    const user = [
      'Revise this plan according to the human feedback.',
      '',
      '=== GITLAB TASK ===',
      buildIssueContext(taskData),
      '',
      '=== USER CLARIFICATIONS ===',
      formatClarifications(userClarifications),
      '',
      '=== CURRENT PLAN ===',
      JSON.stringify(currentPlan, null, 2),
      '',
      '=== HUMAN FEEDBACK (chat) ===',
      feedback,
    ].join('\n')

    const raw = await sendMessages([
      { role: 'system', content: system },
      { role: 'user', content: user },
    ])
    const parsed = extractJson(raw)
    const changes = normalizePlanChanges(parsed.changes || parsed?.plan?.changes)
    if (!changes.length) {
      throw new OrchestratorError('Plan sau chỉnh sửa thiếu changes[].', 'SCHEMA')
    }

    return {
      status: 'PLAN',
      summary: String(parsed.summary || currentPlan.summary || '').trim(),
      risks: Array.isArray(parsed.risks)
        ? parsed.risks.map((r) => String(r)).filter(Boolean)
        : currentPlan.risks || [],
      changes,
      source: 'live',
      mockReason: null,
    }
  } catch (error) {
    console.warn('[orchestrator/revise] failed:', error.message)
    return {
      status: 'ERROR',
      summary: error?.message || 'Revise plan failed',
      risks: currentPlan?.risks || [],
      changes: currentPlan?.changes || [],
      source: 'error',
      mockReason: error?.message || 'Revise plan failed',
    }
  }
}
