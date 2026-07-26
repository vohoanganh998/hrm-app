import fs from 'node:fs'
import path from 'node:path'

/**
 * Đếm số lần xuất hiện exact của `search` trong `text` (non-overlapping).
 * @param {string} text
 * @param {string} search
 * @returns {number}
 */
export function countOccurrences(text, search) {
  if (!search) return 0
  let count = 0
  let from = 0
  while (from <= text.length) {
    const idx = text.indexOf(search, from)
    if (idx === -1) break
    count += 1
    from = idx + search.length
  }
  return count
}

/**
 * Apply tuần tự các edit search→replace trên content.
 * Mỗi search phải khớp đúng 1 lần trên content hiện tại.
 *
 * @param {string} original
 * @param {Array<{ search: string, replace: string }>} edits
 * @returns {{ ok: true, content: string, applied: number } | { ok: false, error: string, editIndex: number, matches?: number }}
 */
export function applyEditsToContent(original, edits) {
  let content = String(original ?? '')
  const list = Array.isArray(edits) ? edits : []

  for (let i = 0; i < list.length; i += 1) {
    const edit = list[i]
    const search = edit?.search
    const replace = edit?.replace

    if (typeof search !== 'string' || !search.length) {
      return {
        ok: false,
        error: 'EMPTY_SEARCH — search phải là string không rỗng',
        editIndex: i,
      }
    }
    if (typeof replace !== 'string') {
      return {
        ok: false,
        error: 'INVALID_REPLACE — replace phải là string',
        editIndex: i,
      }
    }

    const matches = countOccurrences(content, search)
    if (matches === 0) {
      return {
        ok: false,
        error: 'NOT_FOUND — search không khớp trong file',
        editIndex: i,
        matches: 0,
      }
    }
    if (matches > 1) {
      return {
        ok: false,
        error: `AMBIGUOUS — search khớp ${matches} lần (cần đúng 1)`,
        editIndex: i,
        matches,
      }
    }

    content = content.replace(search, replace)
  }

  return { ok: true, content, applied: list.length }
}

/**
 * Backup file vào <project>/.hr-orbit-backups/<stamp>/<relPath>
 * @returns {string|null} relative backup path hoặc null nếu file chưa tồn tại
 */
export function backupProjectFile(projectRoot, absFilePath, relPath) {
  if (!fs.existsSync(absFilePath) || !fs.statSync(absFilePath).isFile()) {
    return null
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const bakRel = path
    .join('.hr-orbit-backups', stamp, String(relPath).replace(/\\/g, '/'))
    .replace(/\\/g, '/')
  const bakAbs = path.join(projectRoot, bakRel)
  fs.mkdirSync(path.dirname(bakAbs), { recursive: true })
  fs.copyFileSync(absFilePath, bakAbs)
  return bakRel
}
