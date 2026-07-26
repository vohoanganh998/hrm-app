/**
 * Context Builder — Node chọn file + đọc code TRƯỚC, soạn brief cho Worker.
 * Cải thiện: extract path tường minh, tách CamelCase/snake, boost theo outline symbol.
 * Ưu tiên SQLite project index khi có; fallback fileTree flatten.
 */
import {
  buildIssueContext,
  formatClarifications,
  formatFileTreeForPrompt,
  formatOutlinesForPrompt,
  formatFetchedContentsForPrompt,
} from './context.js'
import { fetchFileOutlines, readProjectFiles } from './fsTools.js'
import {
  ensureProjectIndex,
  getIndexStatus,
  searchRelevantPaths,
} from '../projectIndex/index.js'

const CODE_EXTS = new Set([
  '.js',
  '.jsx',
  '.ts',
  '.tsx',
  '.vue',
  '.php',
  '.py',
  '.java',
  '.go',
  '.rb',
  '.cs',
  '.json',
  '.yml',
  '.yaml',
])

const SKIP_DIR = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'vendor',
  'coverage',
  '.next',
  'release',
  '.hr-orbit-backups',
])

const STOP = new Set([
  'the',
  'and',
  'for',
  'with',
  'this',
  'that',
  'from',
  'into',
  'when',
  'then',
  'have',
  'will',
  'should',
  'please',
  'file',
  'files',
  'code',
  'task',
  'issue',
  'need',
  'want',
  'make',
  'cần',
  'làm',
  'cho',
  'của',
  'với',
  'không',
  'được',
  'những',
  'một',
  'thêm',
  'sửa',
  'theo',
  'trong',
  'này',
  'các',
])

/**
 * Flatten file tree → relative file paths.
 * @param {unknown} fileTree
 * @returns {string[]}
 */
export function flattenFilePaths(fileTree) {
  const out = []
  const walk = (nodes, prefix = '') => {
    if (!Array.isArray(nodes)) return
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue
      const name = String(node.name || node.path || '').replace(/\\/g, '/')
      if (!name || SKIP_DIR.has(name.split('/').pop())) continue
      const rel = prefix ? `${prefix}/${name}` : name
      const isDir =
        node.type === 'folder' ||
        node.type === 'directory' ||
        Array.isArray(node.children)
      if (isDir && Array.isArray(node.children)) {
        walk(node.children, rel)
      } else if (!isDir) {
        out.push(rel.replace(/\\/g, '/'))
      }
    }
  }
  if (typeof fileTree === 'string') {
    for (const line of fileTree.split('\n')) {
      const m =
        line.match(/(?:📄|file:?)\s*(.+)$/i) ||
        line.match(/^\s*([^\s].+\.\w+)\s*$/)
      if (m) out.push(m[1].trim().replace(/\\/g, '/'))
    }
    return [...new Set(out)]
  }
  if (Array.isArray(fileTree)) walk(fileTree)
  return [...new Set(out)]
}

/** Tách token: chữ thường + CamelCase + snake_case */
function expandToken(raw) {
  const t = String(raw || '').toLowerCase()
  if (!t || t.length < 2) return []
  const parts = new Set([t])
  for (const p of t.split(/[_\-./]+/)) {
    if (p.length >= 3) parts.add(p)
  }
  // leaveController → leave, controller
  const camelBits = String(raw || '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/\s+/)
  for (const p of camelBits) {
    if (p.length >= 3) parts.add(p)
  }
  return [...parts].filter((p) => !STOP.has(p) && p.length >= 3)
}

/**
 * Path tường minh trong mô tả task: `src/a.js`, src/foo/Bar.vue, path/to/file.php
 */
export function extractExplicitPaths(text = '') {
  const raw = String(text || '')
  const found = new Set()
  const patterns = [
    /`([^`\n]+\.\w{1,8})`/g,
    /\b((?:src|app|lib|server|api|components?|views?|controllers?|services?|models?|hooks?|pages?|routes?)[\/\\][A-Za-z0-9_./\\-]+\.\w{1,8})\b/gi,
    /\b([A-Za-z0-9_-]+(?:[\/\\][A-Za-z0-9_-]+)+\.\w{1,8})\b/g,
  ]
  for (const re of patterns) {
    let m
    while ((m = re.exec(raw)) !== null) {
      const p = String(m[1] || '')
        .replace(/\\/g, '/')
        .replace(/^\.\//, '')
      if (p.includes('/') || /\.\w+$/.test(p)) found.add(p)
    }
  }
  return [...found]
}

function tokenizeTask(taskData = {}, extraText = '') {
  const blob = [
    taskData.title || '',
    taskData.description || '',
    ...(Array.isArray(taskData.labels) ? taskData.labels : []),
    extraText,
  ].join(' ')

  const tokens = new Set()
  const words = blob.match(/[A-Za-z0-9_\u00C0-\u024F-]{3,}/g) || []
  for (const w of words) {
    for (const t of expandToken(w)) tokens.add(t)
  }
  return [...tokens]
}

function scorePath(relPath, tokens, explicitSet) {
  const lower = relPath.toLowerCase()
  const base = lower.split('/').pop() || ''
  const stem = base.replace(/\.\w+$/, '')
  const ext = base.includes('.') ? `.${base.split('.').pop()}` : ''
  if (ext && !CODE_EXTS.has(ext)) return 0

  let score = 0
  if (explicitSet.has(relPath) || explicitSet.has(lower)) score += 40

  for (const t of tokens) {
    if (lower.includes(t)) score += 3
    if (base.includes(t)) score += 6
    if (stem === t || stem.includes(t)) score += 4
  }

  // Nhiều token khớp → bonus
  const hitCount = tokens.filter(
    (t) => lower.includes(t) || base.includes(t)
  ).length
  if (hitCount >= 2) score += hitCount * 2

  if (
    /controllers?|services?|models?|components?|views?|api|routes?|hooks?|pages?/i.test(
      lower
    )
  ) {
    score += 2
  }

  // Ưu tiên file nông hơn một chút (dễ đúng feature)
  const depth = lower.split('/').length
  if (depth <= 4) score += 1

  return score
}

function boostByOutline(pathScoreMap, outlines, tokens) {
  for (const [filePath, info] of Object.entries(outlines || {})) {
    if (!info?.outline?.length) continue
    let bonus = 0
    for (const sym of info.outline) {
      const name = String(sym.name || '').toLowerCase()
      if (!name) continue
      for (const t of tokens) {
        if (name.includes(t) || name === t) bonus += 4
      }
    }
    if (bonus) {
      pathScoreMap.set(
        filePath,
        (pathScoreMap.get(filePath) || 0) + Math.min(bonus, 24)
      )
    }
  }
}

/**
 * Node chọn file liên quan task (không hỏi AI).
 * @param {unknown} fileTree
 * @param {object} taskData
 * @param {{
 *   limit?: number,
 *   forcePaths?: string[],
 *   extraText?: string,
 *   projectPath?: string,
 *   indexCandidatePaths?: string[],
 * }} [opts]
 */
export function selectRelevantFiles(fileTree, taskData = {}, opts = {}) {
  const limit = Math.min(Math.max(Number(opts.limit) || 12, 4), 20)
  const forcePaths = (opts.forcePaths || [])
    .map((p) => String(p || '').replace(/\\/g, '/'))
    .filter(Boolean)
  const indexCandidates = (opts.indexCandidatePaths || [])
    .map((p) => String(p || '').replace(/\\/g, '/'))
    .filter(Boolean)
  const treePaths = flattenFilePaths(fileTree)
  // Prefer index paths as the universe when available; merge tree for explicit resolution
  const all =
    indexCandidates.length > 0
      ? [...new Set([...indexCandidates, ...treePaths, ...forcePaths])]
      : treePaths.length
        ? treePaths
        : [...forcePaths]
  const allSet = new Set(all.map((p) => p.toLowerCase()))
  const tokens = tokenizeTask(taskData, opts.extraText || '')
  const explicitRaw = extractExplicitPaths(
    `${taskData.title || ''}\n${taskData.description || ''}\n${opts.extraText || ''}`
  )
  // Map explicit paths to real tree/index paths (case-insensitive / suffix match)
  const explicitResolved = []
  for (const ep of explicitRaw) {
    const low = ep.toLowerCase()
    if (allSet.has(low)) {
      explicitResolved.push(all.find((p) => p.toLowerCase() === low) || ep)
      continue
    }
    const hit = all.find(
      (p) => p.toLowerCase().endsWith('/' + low) || p.toLowerCase().endsWith(low)
    )
    if (hit) explicitResolved.push(hit)
    else explicitResolved.push(ep)
  }
  const explicitSet = new Set([
    ...explicitResolved,
    ...explicitResolved.map((p) => p.toLowerCase()),
  ])

  const pathScoreMap = new Map()

  // Seed from SQLite index ranking (higher base when earlier)
  if (indexCandidates.length) {
    indexCandidates.forEach((p, i) => {
      const base = Math.max(30 - i, 8)
      pathScoreMap.set(p, Math.max(pathScoreMap.get(p) || 0, base))
    })
  }

  for (const p of all) {
    const s = scorePath(p, tokens, explicitSet)
    if (s > 0) pathScoreMap.set(p, Math.max(pathScoreMap.get(p) || 0, s))
  }
  for (const p of forcePaths) {
    pathScoreMap.set(p, Math.max(pathScoreMap.get(p) || 0, 100))
  }
  for (const p of explicitResolved) {
    pathScoreMap.set(p, Math.max(pathScoreMap.get(p) || 0, 50))
  }

  // Pass 1: lấy ứng viên theo path score
  let ranked = [...pathScoreMap.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([path]) => path)

  // Pass 2: outline boost trên top ứng viên (tránh scan cả repo)
  const outlineCandidates = ranked.slice(0, Math.min(24, Math.max(limit * 2, 12)))
  if (opts.projectPath && outlineCandidates.length) {
    try {
      const outlines = fetchFileOutlines(opts.projectPath, outlineCandidates)
      boostByOutline(pathScoreMap, outlines, tokens)
      ranked = [...pathScoreMap.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([path]) => path)
    } catch {
      /* ignore outline boost failures */
    }
  }

  const picked = []
  const seen = new Set()
  const push = (p) => {
    const key = String(p || '').replace(/\\/g, '/')
    if (!key || seen.has(key)) return
    seen.add(key)
    picked.push(key)
  }

  for (const p of forcePaths) push(p)
  for (const p of explicitResolved) push(p)
  for (const p of ranked) {
    if (picked.length >= limit) break
    push(p)
  }

  if (picked.length < 4) {
    const codeFiles = all.filter((p) => {
      const ext = `.${(p.split('.').pop() || '').toLowerCase()}`
      return CODE_EXTS.has(ext)
    })
    for (const p of codeFiles) {
      if (picked.length >= limit) break
      push(p)
    }
  }

  return picked.slice(0, limit)
}

/**
 * Node đọc outline + nội dung rồi soạn context pack cho Worker.
 * Auto-ensure SQLite project index trước khi chọn file.
 * @param {string} projectPath
 * @param {object} [opts]
 */
export async function buildWorkerBrief(projectPath, opts = {}) {
  const taskData = opts.taskData || {}
  const tokens = tokenizeTask(taskData, opts.extraText || '')
  const forcePaths = opts.forcePaths || []
  let indexSummary = null
  /** @type {string[]} */
  let indexCandidatePaths = []

  if (projectPath) {
    try {
      indexSummary = await ensureProjectIndex(projectPath, {
        reason: opts.indexReason || 'before_analyze',
      })
    } catch (err) {
      console.warn(
        `[contextBuilder] ensureProjectIndex failed · ${err?.message || err}`
      )
      indexSummary = {
        ok: false,
        status: 'error',
        message: err?.message || String(err),
      }
    }

    try {
      const status = getIndexStatus(projectPath)
      if (status.fileCount > 0) {
        indexCandidatePaths = searchRelevantPaths(projectPath, {
          tokens,
          forcePaths,
          limit: Math.max((opts.readLimit || 12) * 3, 24),
        })
      }
    } catch (err) {
      console.warn(
        `[contextBuilder] searchRelevantPaths failed · ${err?.message || err}`
      )
    }
  }

  const selected = selectRelevantFiles(opts.fileTree, taskData, {
    limit: opts.readLimit || 12,
    forcePaths,
    extraText: opts.extraText,
    projectPath,
    indexCandidatePaths,
  })

  const outlines = selected.length
    ? fetchFileOutlines(projectPath, selected)
    : {}

  // File điểm cao (đầu list): đọc full (capped). File sau: chỉ ~120 dòng đầu nếu quá dài — vẫn dùng readProjectFiles thống nhất.
  const { contents, meta } = selected.length
    ? readProjectFiles(
        projectPath,
        selected.map((p, i) =>
          i < 6
            ? { path: p }
            : { path: p, startLine: 1, endLine: 160 }
        )
      )
    : { contents: {}, meta: {} }

  const sections = {
    issue: buildIssueContext(taskData),
    clarifications: formatClarifications(opts.userClarifications),
    projectRoot: projectPath || '(unknown)',
    fileTree: formatFileTreeForPrompt(opts.fileTree, 24000),
    selectedFiles: selected,
    outlinesText: formatOutlinesForPrompt(outlines),
    contentsText: formatFetchedContentsForPrompt(contents, meta),
  }

  return {
    selectedFiles: selected,
    outlinesFetched: selected,
    filesRead: selected,
    indexSummary,
    sections,
    userBrief: [
      '=== GITLAB TASK ===',
      sections.issue,
      '',
      '=== USER CLARIFICATIONS ===',
      sections.clarifications,
      '',
      `=== PROJECT ROOT ===\n${sections.projectRoot}`,
      '',
      '=== FILE TREE (overview) ===',
      sections.fileTree,
      '',
      '=== NODE-SELECTED FILES (ranked) ===',
      selected.length
        ? selected.map((p, i) => `${i + 1}. ${p}`).join('\n')
        : '(none)',
      '',
      '=== SYMBOL OUTLINES (prepared by Node) ===',
      sections.outlinesText,
      '',
      '=== FILE CONTENTS (prepared by Node, may be truncated) ===',
      sections.contentsText,
    ].join('\n'),
  }
}
