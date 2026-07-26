/**
 * Implement — Node đọc file theo approved plan trước; Worker chỉ sinh patch.
 * dryRun=true: không ghi disk, trả PREVIEW + diffs + pendingPatches để human confirm.
 */
import { buildWorkerBrief } from '../contextBuilder.js'
import {
  writeProjectFiles,
  applyProjectEdits,
  previewProjectEdits,
  previewProjectWrites,
} from '../fsTools.js'
import {
  OrchestratorError,
  extractJson,
  getAction,
  normalizeWriteFilesPayload,
  normalizeApplyEditsPayload,
} from '../json.js'
import { withWorkerSession } from '../worker.js'

/**
 * @param {{
 *   projectPath: string,
 *   taskData?: object,
 *   userClarifications?: unknown,
 *   fileTree?: unknown,
 *   approvedPlan?: object,
 *   maxTurns?: number,
 *   dryRun?: boolean,
 * }} payload
 */
export async function runImplement(payload = {}) {
  const {
    projectPath,
    taskData = {},
    userClarifications = {},
    fileTree,
    approvedPlan,
    maxTurns,
    dryRun = false,
  } = payload

  return withWorkerSession(projectPath, ({ sendMessages }) =>
    implementCore({
      projectPath,
      taskData,
      userClarifications,
      fileTree,
      approvedPlan,
      maxTurns,
      dryRun: Boolean(dryRun),
      sendMessages,
    })
  )
}

async function implementCore({
  projectPath,
  taskData,
  userClarifications,
  fileTree,
  approvedPlan,
  maxTurns: maxTurnsOpt,
  dryRun,
  sendMessages,
}) {
  const maxTurns = Math.min(Math.max(Number(maxTurnsOpt) || 6, 1), 8)
  const filesWritten = []
  let filesRead = []
  let lastSummary = ''
  /** @type {object[]} */
  const previewDiffs = []
  /** @type {{ applyEdits: object[], writeFiles: object[] }} */
  const pendingPatches = { applyEdits: [], writeFiles: [] }

  try {
    if (!projectPath || typeof projectPath !== 'string') {
      throw new OrchestratorError('Thiếu projectPath để implement task.', 'CONFIG')
    }

    const planPaths = Array.isArray(approvedPlan?.changes)
      ? approvedPlan.changes
          .map((c) => String(c?.path || '').replace(/\\/g, '/'))
          .filter(Boolean)
      : []

    const brief = await buildWorkerBrief(projectPath, {
      fileTree,
      taskData,
      userClarifications,
      forcePaths: planPaths,
      readLimit: 16,
      extraText: planPaths.join(' '),
      indexReason: 'before_implement',
    })
    filesRead = brief.filesRead

    const planBlock = approvedPlan
      ? [
          '=== APPROVED PLAN (human accepted — follow this) ===',
          `Summary: ${approvedPlan.summary || ''}`,
          Array.isArray(approvedPlan.risks) && approvedPlan.risks.length
            ? `Risks: ${approvedPlan.risks.join(' | ')}`
            : '',
          'Changes:',
          ...(Array.isArray(approvedPlan.changes)
            ? approvedPlan.changes.map(
                (c, i) =>
                  `${i + 1}. [${c.action}] ${c.path}\n   reason: ${c.reason || ''}\n   outline: ${c.outline || ''}`
              )
            : []),
        ]
          .filter(Boolean)
          .join('\n')
      : '=== APPROVED PLAN ===\n(none provided)'

    const system = [
      'You are a senior Software Engineer implementing an approved plan.',
      'Node ALREADY prepared file outlines + contents. Do NOT request GET_OUTLINE / READ_SNIPPET / READ_FILES.',
      '',
      'PREFERRED edit for existing files:',
      '{"action":"APPLY_EDITS","summary":"...","files":[{"path":"src/a.js","edits":[{"search":"exact old snippet","replace":"new snippet"}]}]}',
      'CREATE new file only:',
      '{"action":"WRITE_FILES","summary":"...","files":[{"path":"src/new.js","content":"...full file..."}]}',
      'When done:',
      '{"status":"DONE","summary":"...","files":["src/a.js"]}',
      '',
      'Rules: follow APPROVED PLAN; search must match EXACTLY once; minimal changes; valid JSON only.',
    ].join(' ')

    const history = [
      { role: 'system', content: system },
      {
        role: 'user',
        content: [
          dryRun
            ? 'Generate patches for human DIFF REVIEW (Node will NOT write yet). Return APPLY_EDITS / WRITE_FILES / DONE.'
            : 'Implement using ONLY Node-prepared context + approved plan.',
          'Return APPLY_EDITS / WRITE_FILES (creates) / DONE. No file-read tools.',
          '',
          planBlock,
          '',
          brief.userBrief,
        ].join('\n'),
      },
    ]

    const finishPreview = (turns) => {
      if (!previewDiffs.length) {
        throw new OrchestratorError(
          'Preview không có diff nào (APPLY_EDITS/WRITE_FILES thất bại hoặc trống).',
          'PARSE'
        )
      }
      return {
        status: 'PREVIEW',
        summary: lastSummary || 'Diff sẵn sàng — chờ Confirm Apply',
        diffs: previewDiffs,
        pendingPatches,
        files: previewDiffs.map((d) => d.path),
        source: 'live',
        mockReason: null,
        turns,
        filesRead: [...new Set(filesRead)],
        filesWritten: [],
        contextBuiltBy: 'node',
        dryRun: true,
      }
    }

    let turns = 0
    while (turns < maxTurns) {
      turns += 1
      const raw = await sendMessages(history)
      history.push({ role: 'assistant', content: raw })
      const parsed = extractJson(raw)
      const action = getAction(parsed)

      if (
        action === 'GET_OUTLINE' ||
        action === 'READ_SNIPPET' ||
        action === 'READ_FILES'
      ) {
        history.push({
          role: 'user',
          content:
            'Rejected: file tools disabled. Context is already in the prompt. Return APPLY_EDITS, WRITE_FILES (create only), or DONE.',
        })
        continue
      }

      if (action === 'APPLY_EDITS') {
        const toEdit = normalizeApplyEditsPayload(parsed)
        if (!toEdit.length) {
          history.push({
            role: 'user',
            content:
              'APPLY_EDITS cần files:[{path,edits:[{search,replace}]}].',
          })
          continue
        }

        if (dryRun) {
          const result = previewProjectEdits(projectPath, toEdit)
          if (parsed.summary) lastSummary = String(parsed.summary)
          if (result.diffs.length) {
            previewDiffs.push(...result.diffs)
            pendingPatches.applyEdits.push(...result.patches)
          }
          history.push({
            role: 'user',
            content: [
              'APPLY_EDITS previewed by Node (not written).',
              `Diff files: ${(result.diffs || []).map((d) => d.path).join(', ') || '(none)'}`,
              result.errors?.length
                ? `Errors: ${JSON.stringify(result.errors)} — fix and APPLY_EDITS again, or DONE.`
                : 'OK. More patches or DONE.',
            ].join('\n'),
          })
          continue
        }

        const result = applyProjectEdits(projectPath, toEdit)
        const okPaths = (result.applied || []).map((w) => w.path)
        filesWritten.push(...okPaths)
        if (parsed.summary) lastSummary = String(parsed.summary)
        history.push({
          role: 'user',
          content: [
            'APPLY_EDITS result from Node.',
            `Applied: ${JSON.stringify(result.applied || [])}`,
            result.errors?.length
              ? `Errors: ${JSON.stringify(result.errors)} — fix search and APPLY_EDITS again, or DONE if enough.`
              : 'No errors. More APPLY_EDITS / WRITE_FILES, or DONE.',
          ].join('\n'),
        })
        continue
      }

      if (action === 'WRITE_FILES') {
        const toWrite = normalizeWriteFilesPayload(parsed)
        if (!toWrite.length) {
          history.push({
            role: 'user',
            content:
              'WRITE_FILES cần files:[{path,content}]. Prefer APPLY_EDITS for existing files.',
          })
          continue
        }

        if (dryRun) {
          const result = previewProjectWrites(projectPath, toWrite)
          if (parsed.summary) lastSummary = String(parsed.summary)
          if (result.diffs.length) {
            previewDiffs.push(...result.diffs)
            pendingPatches.writeFiles.push(...result.patches)
          }
          history.push({
            role: 'user',
            content: [
              'WRITE_FILES previewed by Node (not written).',
              `Diff files: ${(result.diffs || []).map((d) => d.path).join(', ') || '(none)'}`,
              result.errors?.length
                ? `Errors: ${JSON.stringify(result.errors)}`
                : 'OK. Continue or DONE.',
            ].join('\n'),
          })
          continue
        }

        try {
          const result = writeProjectFiles(projectPath, toWrite)
          filesWritten.push(...(result.written || []).map((w) => w.path))
          if (parsed.summary) lastSummary = String(parsed.summary)
          history.push({
            role: 'user',
            content: [
              'WRITE_FILES applied by Node.',
              `Written: ${JSON.stringify(result.written || [])}`,
              result.errors?.length
                ? `Errors: ${JSON.stringify(result.errors)}`
                : 'No errors. Continue or DONE.',
            ].join('\n'),
          })
        } catch (writeErr) {
          history.push({
            role: 'user',
            content: `WRITE_FILES failed: ${writeErr?.message || writeErr}`,
          })
        }
        continue
      }

      if (
        parsed &&
        typeof parsed === 'object' &&
        String(parsed.status || '').toUpperCase() === 'DONE'
      ) {
        if (dryRun) return finishPreview(turns)
        return {
          status: 'DONE',
          summary: String(
            parsed.summary || lastSummary || 'Implementation complete'
          ),
          files: [
            ...new Set([
              ...filesWritten,
              ...(Array.isArray(parsed.files)
                ? parsed.files.map((f) =>
                    typeof f === 'string' ? f : f?.path || ''
                  )
                : []),
            ]),
          ].filter(Boolean),
          source: 'live',
          mockReason: null,
          turns,
          filesRead: [...new Set(filesRead)],
          filesWritten: [...new Set(filesWritten)],
          contextBuiltBy: 'node',
          raw: parsed,
        }
      }

      if (dryRun && previewDiffs.length) {
        history.push({
          role: 'user',
          content:
            'Return {"status":"DONE","summary":"..."} to finish preview, or more APPLY_EDITS.',
        })
        continue
      }

      if (filesWritten.length) {
        history.push({
          role: 'user',
          content:
            'Return {"status":"DONE","summary":"...","files":[...]} or more APPLY_EDITS. No READ_* tools.',
        })
        continue
      }

      history.push({
        role: 'user',
        content:
          'Invalid. Return APPLY_EDITS, WRITE_FILES (create), or DONE. Context already prepared by Node.',
      })
    }

    if (dryRun && previewDiffs.length) return finishPreview(maxTurns)

    if (filesWritten.length) {
      return {
        status: 'DONE',
        summary: lastSummary || 'Implementation finished (max turns)',
        files: [...new Set(filesWritten)],
        source: 'live',
        mockReason: null,
        turns: maxTurns,
        filesRead: [...new Set(filesRead)],
        filesWritten: [...new Set(filesWritten)],
        contextBuiltBy: 'node',
      }
    }

    throw new OrchestratorError(
      `Implement dừng sau ${maxTurns} lượt chưa DONE / chưa có patch.`,
      'PARSE'
    )
  } catch (error) {
    console.warn('[orchestrator/implement] failed:', error.message)
    return {
      status: 'ERROR',
      summary: error?.message || 'Implement failed',
      files: [],
      source: 'error',
      mockReason: error?.message || 'Implement failed',
      turns: 0,
      filesRead: [...new Set(filesRead)],
      filesWritten: [...new Set(filesWritten)],
      contextBuiltBy: 'node',
    }
  }
}
