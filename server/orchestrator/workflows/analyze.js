/**
 * Analyze — Node soạn context trước, Worker chỉ trả NEED_CLARIFICATION | READY.
 * Không còn vòng AI yêu cầu GET_OUTLINE / READ_* rồi Node mới chạy.
 */
import { buildWorkerBrief } from '../contextBuilder.js'
import {
  OrchestratorError,
  extractJson,
  validateAnalysis,
  validateTestCases,
  normalizePlanChanges,
} from '../json.js'
import { withWorkerSession } from '../worker.js'

/**
 * Node tự chặn khi spec quá mỏng / mơ hồ — hỏi human, chưa gọi Worker.
 * @param {object} taskData
 * @returns {{ status: 'NEED_CLARIFICATION', summary: string, questions: string[], source: 'node', mockReason: null, turns: 0, filesRead: [], outlinesFetched: [], contextBuiltBy: 'node' } | null}
 */
function nodePrecheckClarification(taskData = {}) {
  const title = String(taskData.title || '').trim()
  const description = String(taskData.description || '').trim()
  const text = `${title}\n${description}`.toLowerCase()
  const thin = description.length < 80
  const vague =
    /tbd|todo|asap|etc\.|maybe|unclear|chưa rõ|làm sau|\?\?\?|tạm thời|sẽ nói sau/i.test(
      text
    )
  const noTitle = title.length < 3

  if (!thin && !vague && !noTitle) return null

  const questions = []
  if (noTitle || thin) {
    questions.push(
      'Acceptance criteria cụ thể cần pass là gì? (kết quả mong đợi khi xong task)'
    )
    questions.push(
      'Phạm vi ảnh hưởng gồm những màn hình / API / module nào?'
    )
  }
  if (vague || thin) {
    questions.push(
      'Có edge case / error handling / quyền (permission) bắt buộc không?'
    )
    questions.push(
      'Có ràng buộc kỹ thuật cố định không? (file/API phải đụng, không được đụng đâu)'
    )
  }
  if (!questions.length) {
    questions.push('Hãy bổ sung mô tả task rõ hơn để có thể lên plan chỉnh sửa.')
  }

  return {
    status: 'NEED_CLARIFICATION',
    summary: noTitle
      ? 'Task thiếu title/mô tả — cần human làm rõ trước khi phân tích code.'
      : thin
        ? 'Mô tả task còn ngắn / thiếu chi tiết — cần human làm rõ trước khi lên plan.'
        : 'Task còn dấu hiệu mơ hồ (TBD/chưa rõ…) — cần human làm rõ trước khi đoán requirement.',
    questions: [...new Set(questions)].slice(0, 6),
    source: 'node',
    mockReason: null,
    turns: 0,
    filesRead: [],
    outlinesFetched: [],
    contextBuiltBy: 'node',
  }
}

/**
 * @param {{
 *   projectPath: string,
 *   fileTree?: unknown,
 *   taskData?: object,
 *   maxTurns?: number,
 * }} payload
 */
export async function runAnalyze(payload = {}) {
  const { projectPath, fileTree, taskData = {} } = payload

  // Node brain: thiếu thông tin → hỏi human ngay, không gọi AI
  const precheck = nodePrecheckClarification(taskData)
  if (precheck) return precheck

  return withWorkerSession(projectPath, ({ sendMessages }) =>
    analyzeCore({ projectPath, fileTree, taskData, sendMessages })
  )
}

async function analyzeCore({ projectPath, fileTree, taskData, sendMessages }) {
  let filesRead = []
  let outlinesFetched = []

  try {
    if (!projectPath || typeof projectPath !== 'string') {
      throw new OrchestratorError(
        'Thiếu projectPath cho analysis.',
        'CONFIG'
      )
    }

    // 1) Node = brain: chọn file + đọc + soạn brief
    const brief = await buildWorkerBrief(projectPath, {
      fileTree,
      taskData,
      readLimit: 12,
      indexReason: 'before_analyze',
    })
    filesRead = brief.filesRead
    outlinesFetched = brief.outlinesFetched

    const system = [
      'You are a senior Requirement Analyst & QA Agent.',
      'Node (Orchestrator) ALREADY selected relevant files and attached outlines + contents below.',
      'Do NOT request GET_OUTLINE, READ_SNIPPET, or READ_FILES. You have no file tools.',
      'Your ONLY job: analyze task + provided context and return ONE final JSON.',
      '',
      'PRIORITY: If anything important is still unclear after reading the context, you MUST return NEED_CLARIFICATION.',
      'Unclear examples: missing acceptance criteria, vague business rules, unknown edge cases, UX copy, permissions, API contracts, which screens/modules are in scope.',
      'Do NOT guess missing requirements. Prefer 2-6 concrete questions for the human.',
      'Only return READY when task + code context are clear enough to draft an edit plan.',
      '',
      'JSON shapes:',
      '{"status":"NEED_CLARIFICATION","summary":"...","questions":["Question 1?"]}',
      '{"status":"READY","summary":"...","questions":[],"risks":["..."],"changes":[{"path":"src/a.js","action":"modify"|"create"|"delete","reason":"why","outline":"what will change"}]}',
      'READY.changes requires at least 1 item. Valid JSON only.',
    ].join(' ')

    const history = [
      { role: 'system', content: system },
      {
        role: 'user',
        content: [
          'Analyze this task using ONLY the Node-prepared context below.',
          'If unclear → NEED_CLARIFICATION with questions for the human.',
          'If clear → READY(+changes). Do not invent business rules.',
          '',
          brief.userBrief,
        ].join('\n'),
      },
    ]

    // 2) Worker = execute once (+ optional JSON retry)
    let lastParsed = null
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const raw = await sendMessages(history)
      history.push({ role: 'assistant', content: raw })
      const parsed = extractJson(raw)
      lastParsed = parsed

      if (
        parsed &&
        typeof parsed === 'object' &&
        !Array.isArray(parsed) &&
        parsed.status
      ) {
        const data = validateAnalysis(parsed)
        const planChanges = normalizePlanChanges(parsed.changes)
        const risks = Array.isArray(parsed.risks)
          ? parsed.risks.map((r) => String(r)).filter(Boolean)
          : []

        if (data.status === 'READY' && !planChanges.length) {
          history.push({
            role: 'user',
            content:
              'READY thiếu changes[]. Trả lại READY kèm changes[{path,action,reason,outline}]. Không dùng file tools.',
          })
          continue
        }

        return {
          ...data,
          risks,
          changes: planChanges,
          source: 'live',
          mockReason: null,
          turns: attempt,
          filesRead: [...new Set(filesRead)],
          outlinesFetched: [...new Set(outlinesFetched)],
          contextBuiltBy: 'node',
          raw: parsed,
        }
      }

      if (
        Array.isArray(parsed) ||
        (parsed &&
          typeof parsed === 'object' &&
          Array.isArray(parsed.testCases))
      ) {
        const testCases = validateTestCases(parsed)
        return {
          testCases,
          source: 'live',
          mockReason: null,
          turns: attempt,
          filesRead: [...new Set(filesRead)],
          outlinesFetched: [...new Set(outlinesFetched)],
          contextBuiltBy: 'node',
          raw: parsed,
        }
      }

      history.push({
        role: 'user',
        content:
          'Invalid shape. Return only final JSON: NEED_CLARIFICATION or READY(+changes). No file tools.',
      })
    }

    if (lastParsed?.status) {
      const data = validateAnalysis(lastParsed)
      return {
        ...data,
        risks: Array.isArray(lastParsed.risks)
          ? lastParsed.risks.map((r) => String(r)).filter(Boolean)
          : [],
        changes: normalizePlanChanges(lastParsed.changes),
        source: 'live',
        mockReason: null,
        turns: 2,
        filesRead: [...new Set(filesRead)],
        outlinesFetched: [...new Set(outlinesFetched)],
        contextBuiltBy: 'node',
        raw: lastParsed,
      }
    }

    throw new OrchestratorError(
      'Worker không trả được final analysis sau khi Node đã soạn context.',
      'PARSE'
    )
  } catch (error) {
    console.warn('[orchestrator/analyze] failed:', error.message)
    return {
      status: 'ERROR',
      summary: error?.message || 'Analyze failed',
      questions: [],
      changes: [],
      risks: [],
      source: 'error',
      mockReason: error?.message || 'Analyze failed',
      turns: 0,
      filesRead: [...new Set(filesRead)],
      outlinesFetched: [...new Set(outlinesFetched)],
      contextBuiltBy: 'node',
    }
  }
}
