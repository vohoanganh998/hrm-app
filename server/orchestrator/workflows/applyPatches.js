/**
 * Apply pending patches đã preview (không gọi AI lại).
 */
import {
  applyProjectEdits,
  writeProjectFiles,
} from '../fsTools.js'
import { OrchestratorError } from '../json.js'
import { ensureProjectIndex } from '../../projectIndex/index.js'

/**
 * @param {{
 *   projectPath: string,
 *   pendingPatches?: { applyEdits?: object[], writeFiles?: object[] },
 * }} payload
 */
export async function runApplyPatches(payload = {}) {
  const projectPath = payload.projectPath
  const pending = payload.pendingPatches || {}
  const applyEdits = Array.isArray(pending.applyEdits) ? pending.applyEdits : []
  const writeFiles = Array.isArray(pending.writeFiles) ? pending.writeFiles : []

  if (!projectPath || typeof projectPath !== 'string') {
    throw new OrchestratorError('Thiếu projectPath để apply patches.', 'CONFIG')
  }
  if (!applyEdits.length && !writeFiles.length) {
    throw new OrchestratorError('Không có pendingPatches để ghi.', 'CONFIG')
  }

  const filesWritten = []
  const errors = []

  if (applyEdits.length) {
    const result = applyProjectEdits(projectPath, applyEdits)
    filesWritten.push(...(result.applied || []).map((w) => w.path))
    if (result.errors?.length) errors.push(...result.errors)
  }

  if (writeFiles.length) {
    const result = writeProjectFiles(projectPath, writeFiles)
    filesWritten.push(...(result.written || []).map((w) => w.path))
    if (result.errors?.length) errors.push(...result.errors)
  }

  if (!filesWritten.length) {
    return {
      status: 'ERROR',
      summary:
        errors.map((e) => `${e.path}: ${e.message}`).join('; ') ||
        'Apply patches thất bại',
      files: [],
      errors,
      source: 'error',
      mockReason: 'apply failed',
    }
  }

  // Fire-and-forget: refresh SQLite index after successful writes
  ensureProjectIndex(projectPath, { reason: 'after_apply' }).catch((err) => {
    console.warn(
      `[applyPatches] ensureProjectIndex after_apply failed · ${err?.message || err}`
    )
  })

  return {
    status: 'DONE',
    summary: `Đã ghi ${[...new Set(filesWritten)].length} file từ diff đã duyệt`,
    files: [...new Set(filesWritten)],
    errors,
    source: 'live',
    mockReason: null,
  }
}
