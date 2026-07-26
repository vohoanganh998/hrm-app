/**
 * Generate test cases — single Worker turn.
 */
import {
  buildIssueContext,
  formatClarifications,
} from '../context.js'
import {
  extractJson,
  validateTestCases,
} from '../json.js'
import { withWorkerSession } from '../worker.js'

/**
 * @param {{
 *   issueData?: object,
 *   taskData?: object,
 *   userClarifications?: unknown,
 *   projectPath?: string,
 * }} payload
 */
export async function runGenerateTests(payload = {}) {
  const issueData = payload.issueData || payload.taskData || {}
  const userClarifications = payload.userClarifications || {}
  const projectPath = payload.projectPath

  return withWorkerSession(projectPath, ({ sendMessages }) =>
    generateTestsCore({
      issueData,
      userClarifications,
      projectPath,
      sendMessages,
    })
  )
}

async function generateTestsCore({
  issueData,
  userClarifications,
  sendMessages,
}) {
  const system = [
    'You are a senior QA Engineer Agent.',
    'Return ONLY valid JSON object: { "testCases": [ ... ] }.',
    'Each item: id, module, title, steps (string), expectedResult, priority (P1|P2|P3).',
  ].join(' ')

  const clarificationsText = formatClarifications(userClarifications)

  const user = [
    'Generate structured test cases for this issue.',
    buildIssueContext(issueData),
    '',
    'User clarifications:',
    clarificationsText,
    '',
    'JSON shape:',
    '{"testCases":[{"id":"TC-001","module":"...","title":"...","steps":"1. ...\\n2. ...","expectedResult":"...","priority":"P1"}]}',
  ].join('\n')

  try {
    const raw = await sendMessages([
      { role: 'system', content: system },
      { role: 'user', content: user },
    ])
    const testCases = validateTestCases(extractJson(raw))
    return { testCases, source: 'live', mockReason: null }
  } catch (error) {
    console.warn('[orchestrator/generateTests] failed:', error.message)
    return {
      testCases: [],
      status: 'ERROR',
      summary: error?.message || 'Generate test cases failed',
      source: 'error',
      mockReason: error?.message || 'AI call failed',
    }
  }
}
