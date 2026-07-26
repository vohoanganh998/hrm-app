/**
 * JSON extract + action helpers for Orchestrator tool loops.
 */

export class OrchestratorError extends Error {
  /**
   * @param {string} message
   * @param {'CONFIG' | 'PARSE' | 'SCHEMA' | 'AUTH' | 'PROVIDER'} code
   */
  constructor(message, code = 'PROVIDER') {
    super(message)
    this.name = 'OrchestratorError'
    this.code = code
  }
}

const ANALYSIS_STATUSES = new Set(['NEED_CLARIFICATION', 'READY'])
const PRIORITIES = new Set(['P1', 'P2', 'P3'])

export function extractJson(text) {
  const raw = String(text || '').trim()
  if (!raw) {
    throw new OrchestratorError('Model trả về nội dung rỗng.', 'PARSE')
  }

  try {
    return JSON.parse(raw)
  } catch {
    const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
    if (fenced) {
      try {
        return JSON.parse(fenced[1].trim())
      } catch {
        /* fall through */
      }
    }

    const objStart = raw.indexOf('{')
    const objEnd = raw.lastIndexOf('}')
    const arrStart = raw.indexOf('[')
    const arrEnd = raw.lastIndexOf(']')

    const candidates = []
    if (objStart !== -1 && objEnd > objStart) {
      candidates.push(raw.slice(objStart, objEnd + 1))
    }
    if (arrStart !== -1 && arrEnd > arrStart) {
      candidates.push(raw.slice(arrStart, arrEnd + 1))
    }

    for (const chunk of candidates) {
      try {
        return JSON.parse(chunk)
      } catch {
        /* try next */
      }
    }

    throw new OrchestratorError('Không parse được JSON từ API response.', 'PARSE')
  }
}

export function getAction(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return ''
  return String(parsed.action || '').toUpperCase()
}

/**
 * @param {unknown} data
 * @returns {{ status: 'NEED_CLARIFICATION'|'READY', summary: string, questions: string[] }}
 */
export function validateAnalysis(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new OrchestratorError('Analysis JSON không hợp lệ.', 'SCHEMA')
  }

  const status = data.status
  if (!ANALYSIS_STATUSES.has(status)) {
    throw new OrchestratorError(
      'Schema invalid: status phải là NEED_CLARIFICATION hoặc READY.',
      'SCHEMA'
    )
  }

  const summary = String(data.summary || '').trim()
  if (!summary) {
    throw new OrchestratorError('Schema invalid: thiếu summary.', 'SCHEMA')
  }

  const questions = Array.isArray(data.questions)
    ? data.questions.map((q) => String(q).trim()).filter(Boolean)
    : []

  if (status === 'NEED_CLARIFICATION' && !questions.length) {
    throw new OrchestratorError(
      'Schema invalid: NEED_CLARIFICATION cần ít nhất 1 question.',
      'SCHEMA'
    )
  }

  return {
    status,
    summary,
    questions: status === 'READY' ? [] : questions,
  }
}

/**
 * @param {unknown} data
 */
export function validateTestCases(data) {
  const list = Array.isArray(data)
    ? data
    : data && typeof data === 'object' && Array.isArray(data.testCases)
      ? data.testCases
      : null

  if (!list) {
    throw new OrchestratorError(
      'Schema invalid: cần JSON array test cases (hoặc { testCases: [...] }).',
      'SCHEMA'
    )
  }

  return list.map((item, index) => {
    if (!item || typeof item !== 'object') {
      throw new OrchestratorError(`Test case #${index + 1} không hợp lệ.`, 'SCHEMA')
    }

    const id = String(item.id || `TC-${String(index + 1).padStart(3, '0')}`)
    const moduleName = String(item.module || '').trim()
    const title = String(item.title || '').trim()
    const expectedResult = String(item.expectedResult || '').trim()

    let steps = item.steps
    if (Array.isArray(steps)) {
      steps = steps.map((s, i) => `${i + 1}. ${s}`).join('\n')
    } else {
      steps = String(steps || '').trim()
    }

    let priority = String(item.priority || 'P2').toUpperCase()
    if (priority === 'HIGH') priority = 'P1'
    if (priority === 'MEDIUM') priority = 'P2'
    if (priority === 'LOW') priority = 'P3'
    if (!PRIORITIES.has(priority)) priority = 'P2'

    if (!moduleName || !title || !steps || !expectedResult) {
      throw new OrchestratorError(
        `Test case #${index + 1} thiếu module/title/steps/expectedResult.`,
        'SCHEMA'
      )
    }

    return { id, module: moduleName, title, steps, expectedResult, priority }
  })
}

/**
 * @param {unknown} changes
 */
export function normalizePlanChanges(changes) {
  if (!Array.isArray(changes)) return []
  return changes
    .map((c) => {
      if (!c || typeof c !== 'object') return null
      const pathValue = String(c.path || c.file || '')
        .trim()
        .replace(/\\/g, '/')
      if (!pathValue) return null
      let actionType = String(c.action || 'modify').toLowerCase()
      if (!['modify', 'create', 'delete'].includes(actionType)) {
        actionType = 'modify'
      }
      return {
        path: pathValue,
        action: actionType,
        reason: String(c.reason || '').trim(),
        outline: String(c.outline || c.description || '').trim(),
      }
    })
    .filter(Boolean)
}

export function normalizeRequestedFiles(files) {
  return [
    ...new Set(
      (files || [])
        .map((f) => {
          if (typeof f === 'string') return f.trim().replace(/\\/g, '/')
          if (f && typeof f === 'object') {
            return String(f.path || f.file || f.filePath || '')
              .trim()
              .replace(/\\/g, '/')
          }
          return ''
        })
        .filter(Boolean)
    ),
  ].slice(0, 20)
}

export function normalizeSnippetRequest(parsed) {
  if (!parsed || typeof parsed !== 'object') return null

  const singlePath = String(parsed.file || parsed.path || parsed.filePath || '')
    .trim()
    .replace(/\\/g, '/')
  const singleStart = Number(parsed.startLine)
  const singleEnd = Number(parsed.endLine)

  const snippets = []
  if (
    singlePath &&
    Number.isFinite(singleStart) &&
    Number.isFinite(singleEnd) &&
    singleStart > 0 &&
    singleEnd > 0
  ) {
    snippets.push({
      path: singlePath,
      startLine: Math.floor(singleStart),
      endLine: Math.floor(singleEnd),
    })
  }

  if (Array.isArray(parsed.snippets)) {
    for (const item of parsed.snippets) {
      if (!item || typeof item !== 'object') continue
      const p = String(item.file || item.path || '')
        .trim()
        .replace(/\\/g, '/')
      const s = Number(item.startLine)
      const e = Number(item.endLine)
      if (!p || !Number.isFinite(s) || !Number.isFinite(e) || s <= 0 || e <= 0) continue
      snippets.push({ path: p, startLine: Math.floor(s), endLine: Math.floor(e) })
    }
  }

  const seen = new Set()
  return snippets
    .filter((s) => {
      const key = `${s.path}#${s.startLine}-${s.endLine}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice(0, 20)
}

export function normalizeWriteFilesPayload(parsed) {
  if (!parsed || typeof parsed !== 'object') return []

  const list = Array.isArray(parsed.files)
    ? parsed.files
    : Array.isArray(parsed.changes)
      ? parsed.changes
      : []

  return list
    .map((item) => {
      if (!item || typeof item !== 'object') return null
      const pathValue = String(item.path || item.file || '')
        .trim()
        .replace(/\\/g, '/')
      if (!pathValue || typeof item.content !== 'string') return null
      return { path: pathValue, content: item.content }
    })
    .filter(Boolean)
    .slice(0, 20)
}

/**
 * @param {unknown} parsed
 * @returns {Array<{ path: string, edits: Array<{ search: string, replace: string }> }>}
 */
export function normalizeApplyEditsPayload(parsed) {
  if (!parsed || typeof parsed !== 'object') return []

  const list = Array.isArray(parsed.files)
    ? parsed.files
    : Array.isArray(parsed.changes)
      ? parsed.changes
      : []

  return list
    .map((item) => {
      if (!item || typeof item !== 'object') return null
      const pathValue = String(item.path || item.file || '')
        .trim()
        .replace(/\\/g, '/')
      if (!pathValue) return null

      const rawEdits = Array.isArray(item.edits)
        ? item.edits
        : item.search != null
          ? [{ search: item.search, replace: item.replace }]
          : []

      const edits = rawEdits
        .map((e) => {
          if (!e || typeof e !== 'object') return null
          if (typeof e.search !== 'string' || !e.search.length) return null
          if (typeof e.replace !== 'string') return null
          return { search: e.search, replace: e.replace }
        })
        .filter(Boolean)

      if (!edits.length) return null
      return { path: pathValue, edits }
    })
    .filter(Boolean)
    .slice(0, 20)
}

/** Heuristic mock — UI không crash khi thiếu key / API fail. */
export function mockAnalyzeRequirement(issueData = {}) {
  const title = issueData.title || 'Untitled issue'
  const description = issueData.description || ''
  const text = `${title}\n${description}`.toLowerCase()
  const thin = description.trim().length < 80
  const vague = /tbd|todo|asap|etc\.|maybe|unclear|chưa rõ|làm sau|\?\?\?/.test(text)

  if (thin || vague) {
    return {
      status: 'NEED_CLARIFICATION',
      summary: `[Mock] Issue #${issueData.id ?? 'N/A'} — ${title}. Spec còn mơ hồ / thiếu chi tiết.`,
      questions: [
        'Acceptance criteria cụ thể cần pass là gì?',
        'Phạm vi ảnh hưởng gồm những màn hình / module nào?',
        'Có ràng buộc error handling hoặc edge case bắt buộc không?',
      ],
    }
  }

  return {
    status: 'READY',
    summary: `[Mock] Issue #${issueData.id ?? 'N/A'} — ${title}. Spec đủ rõ để sinh test cases.`,
    questions: [],
  }
}

export function mockGenerateTestCases(issueData = {}, clarificationsText = '(none)') {
  const title = issueData.title || 'Feature'
  const moduleName = (issueData.labels && issueData.labels[0]) || 'General'

  return [
    {
      id: 'TC-001',
      module: moduleName,
      title: `Happy path — ${title}`,
      steps:
        '1. Mở ứng dụng với config hợp lệ\n2. Thực hiện flow chính theo issue\n3. Kiểm tra kết quả hiển thị',
      expectedResult: 'Flow hoàn tất đúng requirement, không lỗi.',
      priority: 'P1',
    },
    {
      id: 'TC-002',
      module: moduleName,
      title: `Validation / negative — ${title}`,
      steps:
        '1. Chuẩn bị dữ liệu invalid hoặc thiếu field\n2. Trigger action liên quan\n3. Quan sát message/error state',
      expectedResult: 'Hệ thống chặn thao tác và báo lỗi rõ ràng.',
      priority: 'P2',
    },
    {
      id: 'TC-003',
      module: moduleName,
      title: `Edge case — ${title}`,
      steps: `1. Áp dụng clarification (nếu có): ${String(clarificationsText).slice(0, 120)}\n2. Chạy lại flow với biên / empty state\n3. Verify UI + data consistency`,
      expectedResult: 'Edge case được xử lý ổn định, không crash UI.',
      priority: 'P3',
    },
  ]
}
