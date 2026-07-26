/**
 * FS tool actions against projectPath — GET_OUTLINE / READ_SNIPPET / READ_FILES /
 * WRITE_FILES / APPLY_EDITS. No HTTP loopback.
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  applyEditsToContent,
  backupProjectFile,
} from '../applyEdits.js'
import {
  DEFAULT_MAX_FULL_FILE_LINES,
  extractFileOutline,
  normalizeReadFileRequests,
  sliceFileLines,
} from '../fileOutline.js'
import { OrchestratorError } from './json.js'

const MAX_READ_FILE_BYTES = 2 * 1024 * 1024
const MAX_READ_FILES_PER_REQUEST = 20
const MAX_OUTLINE_FILE_BYTES = 5 * 1024 * 1024

/**
 * Resolve relative path safely under project root (chặn path traversal).
 * @returns {string|null}
 */
export function resolveSafeProjectFile(projectPath, relativePath) {
  const root = path.resolve(String(projectPath || ''))
  const relInput = String(relativePath || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')

  if (!root || !relInput || relInput.includes('\0')) return null
  if (path.isAbsolute(String(relativePath || ''))) return null

  const full = path.resolve(root, relInput)
  const relToRoot = path.relative(root, full)

  if (!relToRoot || relToRoot.startsWith('..') || path.isAbsolute(relToRoot)) {
    return null
  }

  return full
}

function assertProjectRoot(projectPath) {
  const root = path.resolve(String(projectPath || '').trim())
  if (!root || !fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new OrchestratorError(
      `Không tìm thấy project root: ${root || '(empty)'}`,
      'CONFIG'
    )
  }
  return root
}

/**
 * @param {string} projectPath
 * @param {Array<string|{ path: string, startLine?: number, endLine?: number }>} fileRequests
 * @returns {{ contents: Record<string, string>, meta: Record<string, object> }}
 */
export function readProjectFiles(projectPath, fileRequests) {
  const root = assertProjectRoot(projectPath)
  const requestItems = normalizeReadFileRequests(
    (fileRequests || []).map((item) => {
      if (typeof item === 'string') return { path: item }
      return {
        path: item.path || item.file || '',
        startLine: item.startLine,
        endLine: item.endLine,
      }
    })
  )

  /** @type {Record<string, string>} */
  const contents = {}
  /** @type {Record<string, { startLine: number, endLine: number, totalLines: number, truncated: boolean }>} */
  const meta = {}

  for (const item of requestItems.slice(0, MAX_READ_FILES_PER_REQUEST)) {
    const relPath = item.path
    const rangeKey =
      item.startLine && item.endLine
        ? `${relPath}#${item.startLine}-${item.endLine}`
        : relPath

    const safeFull = resolveSafeProjectFile(root, relPath)
    if (!safeFull) {
      contents[rangeKey] =
        `[UNSAFE_PATH] Từ chối đọc (path traversal / absolute path): ${relPath}`
      continue
    }

    if (!fs.existsSync(safeFull) || !fs.statSync(safeFull).isFile()) {
      contents[rangeKey] = `[FILE_NOT_FOUND] Không tìm thấy file: ${relPath}`
      continue
    }

    try {
      const stat = fs.statSync(safeFull)
      if (stat.size > MAX_READ_FILE_BYTES) {
        contents[rangeKey] =
          `[FILE_TOO_LARGE] File vượt ${MAX_READ_FILE_BYTES} bytes (${stat.size} bytes): ${relPath}. Dùng GET_OUTLINE + READ_SNIPPET.`
        continue
      }

      const raw = fs.readFileSync(safeFull, 'utf8')
      const sliced = sliceFileLines(raw, item.startLine, item.endLine, {
        maxLines: DEFAULT_MAX_FULL_FILE_LINES,
        label: relPath,
      })

      contents[rangeKey] = sliced.text
      meta[rangeKey] = {
        startLine: sliced.startLine,
        endLine: sliced.endLine,
        totalLines: sliced.totalLines,
        truncated: sliced.truncated,
      }
    } catch (error) {
      contents[rangeKey] =
        `[READ_ERROR] Không đọc được file ${relPath}: ${error.message}`
    }
  }

  return { contents, meta }
}

/**
 * @param {string} projectPath
 * @param {string} filePath
 */
export function fetchFileOutline(projectPath, filePath) {
  const root = assertProjectRoot(projectPath)
  const rel = String(filePath || '')
    .trim()
    .replace(/\\/g, '/')

  const safeFull = resolveSafeProjectFile(root, rel)
  if (!safeFull) {
    throw new OrchestratorError(`UNSAFE_PATH: ${rel}`, 'CONFIG')
  }
  if (!fs.existsSync(safeFull) || !fs.statSync(safeFull).isFile()) {
    throw new OrchestratorError(`FILE_NOT_FOUND: ${rel}`, 'CONFIG')
  }

  const stat = fs.statSync(safeFull)
  if (stat.size > MAX_OUTLINE_FILE_BYTES) {
    throw new OrchestratorError(
      `File quá lớn để scan outline (${stat.size} bytes)`,
      'PROVIDER'
    )
  }

  const content = fs.readFileSync(safeFull, 'utf8')
  const outline = extractFileOutline(content, rel)
  const totalLines = content.split(/\r?\n/).length

  return {
    filePath: rel,
    totalLines,
    outline,
  }
}

/**
 * @param {string} projectPath
 * @param {string[]} filePaths
 */
export function fetchFileOutlines(projectPath, filePaths) {
  const results = {}
  for (const filePath of filePaths) {
    try {
      results[filePath] = fetchFileOutline(projectPath, filePath)
    } catch (error) {
      results[filePath] = {
        filePath,
        totalLines: 0,
        outline: [],
        error: error?.message || 'outline failed',
      }
    }
  }
  return results
}

/**
 * @param {string} projectPath
 * @param {Array<{ path: string, content: string }>} files
 */
export function writeProjectFiles(projectPath, files, { backup = true } = {}) {
  const root = assertProjectRoot(projectPath)
  const written = []
  const errors = []
  const doBackup = backup !== false

  for (const item of (files || []).slice(0, MAX_READ_FILES_PER_REQUEST)) {
    const relPath = String(item?.path || item?.file || '')
      .trim()
      .replace(/\\/g, '/')
    if (!relPath) {
      errors.push({ path: '(empty)', message: 'Thiếu path' })
      continue
    }

    const safeFull = resolveSafeProjectFile(root, relPath)
    if (!safeFull) {
      errors.push({
        path: relPath,
        message: 'UNSAFE_PATH — từ chối path traversal / absolute',
      })
      continue
    }

    if (typeof item.content !== 'string') {
      errors.push({ path: relPath, message: 'content phải là string' })
      continue
    }

    try {
      fs.mkdirSync(path.dirname(safeFull), { recursive: true })
      const existed = fs.existsSync(safeFull)
      let backupPath = null
      if (doBackup && existed) {
        backupPath = backupProjectFile(root, safeFull, relPath)
      }
      fs.writeFileSync(safeFull, item.content, 'utf8')
      written.push({
        path: relPath,
        bytes: Buffer.byteLength(item.content, 'utf8'),
        created: !existed,
        backup: backupPath,
      })
    } catch (error) {
      errors.push({ path: relPath, message: error.message || 'write failed' })
    }
  }

  if (errors.length && !written.length) {
    throw new OrchestratorError(
      errors.map((e) => `${e.path}: ${e.message}`).join('; ') || 'write-files failed',
      'PROVIDER'
    )
  }

  return {
    success: errors.length === 0,
    written,
    errors,
  }
}

/**
 * @param {string} projectPath
 * @param {Array<{ path: string, edits: Array<{ search: string, replace: string }> }>} files
 */
export function applyProjectEdits(projectPath, files, { backup = true } = {}) {
  const root = assertProjectRoot(projectPath)
  const applied = []
  const errors = []
  const doBackup = backup !== false

  for (const item of (files || []).slice(0, MAX_READ_FILES_PER_REQUEST)) {
    const relPath = String(item?.path || item?.file || '')
      .trim()
      .replace(/\\/g, '/')
    if (!relPath) {
      errors.push({ path: '(empty)', message: 'Thiếu path' })
      continue
    }

    const safeFull = resolveSafeProjectFile(root, relPath)
    if (!safeFull) {
      errors.push({
        path: relPath,
        message: 'UNSAFE_PATH — từ chối path traversal / absolute',
      })
      continue
    }

    if (!fs.existsSync(safeFull) || !fs.statSync(safeFull).isFile()) {
      errors.push({
        path: relPath,
        message:
          'FILE_NOT_FOUND — APPLY_EDITS chỉ sửa file đã có; dùng WRITE_FILES để tạo mới',
      })
      continue
    }

    const edits = Array.isArray(item.edits) ? item.edits : []
    if (!edits.length) {
      errors.push({ path: relPath, message: 'edits[] rỗng' })
      continue
    }

    let original
    try {
      original = fs.readFileSync(safeFull, 'utf8')
    } catch (error) {
      errors.push({ path: relPath, message: error.message || 'read failed' })
      continue
    }

    const result = applyEditsToContent(original, edits)
    if (!result.ok) {
      errors.push({
        path: relPath,
        message: result.error,
        editIndex: result.editIndex,
        matches: result.matches,
      })
      continue
    }

    try {
      let backupPath = null
      if (doBackup) {
        backupPath = backupProjectFile(root, safeFull, relPath)
      }
      fs.writeFileSync(safeFull, result.content, 'utf8')
      applied.push({
        path: relPath,
        edits: result.applied,
        bytes: Buffer.byteLength(result.content, 'utf8'),
        backup: backupPath,
      })
    } catch (error) {
      errors.push({ path: relPath, message: error.message || 'write failed' })
    }
  }

  return {
    success: errors.length === 0,
    applied,
    errors,
  }
}

/**
 * Unified diff rút gọn để hiện trên chat.
 * @param {string} filePath
 * @param {string} before
 * @param {string} after
 * @param {number} [maxHunkLines]
 */
export function buildUnifiedDiff(filePath, before, after, maxHunkLines = 60) {
  const a = String(before ?? '').split(/\r?\n/)
  const b = String(after ?? '').split(/\r?\n/)
  const lines = [`--- a/${filePath}`, `+++ b/${filePath}`]
  let i = 0
  let j = 0
  let emitted = 0
  while ((i < a.length || j < b.length) && emitted < maxHunkLines) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      i += 1
      j += 1
      continue
    }
    // emit a small context window of changes
    while (i < a.length && (j >= b.length || a[i] !== b[j]) && emitted < maxHunkLines) {
      lines.push(`-${a[i]}`)
      i += 1
      emitted += 1
    }
    while (j < b.length && (i >= a.length || a[i] !== b[j]) && emitted < maxHunkLines) {
      lines.push(`+${b[j]}`)
      j += 1
      emitted += 1
    }
  }
  if (i < a.length || j < b.length) {
    lines.push('… (diff truncated)')
  }
  if (lines.length <= 2) {
    lines.push(' (no textual diff — identical or empty)')
  }
  return lines.join('\n')
}

/**
 * Dry-run APPLY_EDITS — không ghi disk.
 * @returns {{ success: boolean, diffs: object[], patches: object[], errors: object[] }}
 */
export function previewProjectEdits(projectPath, files) {
  const root = assertProjectRoot(projectPath)
  const diffs = []
  const patches = []
  const errors = []

  for (const item of (files || []).slice(0, MAX_READ_FILES_PER_REQUEST)) {
    const relPath = String(item?.path || item?.file || '')
      .trim()
      .replace(/\\/g, '/')
    if (!relPath) {
      errors.push({ path: '(empty)', message: 'Thiếu path' })
      continue
    }
    const safeFull = resolveSafeProjectFile(root, relPath)
    if (!safeFull) {
      errors.push({ path: relPath, message: 'UNSAFE_PATH' })
      continue
    }
    if (!fs.existsSync(safeFull) || !fs.statSync(safeFull).isFile()) {
      errors.push({ path: relPath, message: 'FILE_NOT_FOUND' })
      continue
    }
    const edits = Array.isArray(item.edits) ? item.edits : []
    if (!edits.length) {
      errors.push({ path: relPath, message: 'edits[] rỗng' })
      continue
    }
    let original
    try {
      original = fs.readFileSync(safeFull, 'utf8')
    } catch (error) {
      errors.push({ path: relPath, message: error.message || 'read failed' })
      continue
    }
    const result = applyEditsToContent(original, edits)
    if (!result.ok) {
      errors.push({
        path: relPath,
        message: result.error,
        editIndex: result.editIndex,
        matches: result.matches,
      })
      continue
    }
    patches.push({ path: relPath, edits })
    diffs.push({
      path: relPath,
      action: 'modify',
      before: original,
      after: result.content,
      unified: buildUnifiedDiff(relPath, original, result.content),
    })
  }

  return {
    success: errors.length === 0 && diffs.length > 0,
    diffs,
    patches,
    errors,
  }
}

/**
 * Dry-run WRITE_FILES — không ghi disk.
 */
export function previewProjectWrites(projectPath, files) {
  const root = assertProjectRoot(projectPath)
  const diffs = []
  const patches = []
  const errors = []

  for (const item of (files || []).slice(0, MAX_READ_FILES_PER_REQUEST)) {
    const relPath = String(item?.path || item?.file || '')
      .trim()
      .replace(/\\/g, '/')
    if (!relPath) {
      errors.push({ path: '(empty)', message: 'Thiếu path' })
      continue
    }
    if (typeof item.content !== 'string') {
      errors.push({ path: relPath, message: 'content phải là string' })
      continue
    }
    const safeFull = resolveSafeProjectFile(root, relPath)
    if (!safeFull) {
      errors.push({ path: relPath, message: 'UNSAFE_PATH' })
      continue
    }
    let before = ''
    let action = 'create'
    if (fs.existsSync(safeFull) && fs.statSync(safeFull).isFile()) {
      try {
        before = fs.readFileSync(safeFull, 'utf8')
        action = 'modify'
      } catch (error) {
        errors.push({ path: relPath, message: error.message || 'read failed' })
        continue
      }
    }
    patches.push({ path: relPath, content: item.content })
    diffs.push({
      path: relPath,
      action,
      before,
      after: item.content,
      unified: buildUnifiedDiff(relPath, before, item.content),
    })
  }

  return {
    success: errors.length === 0 && diffs.length > 0,
    diffs,
    patches,
    errors,
  }
}
