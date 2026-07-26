/**
 * Lightweight symbol outline + line-range helpers for large source files.
 */

export const DEFAULT_MAX_FULL_FILE_LINES = 500

/**
 * @param {string} content
 * @returns {string[]}
 */
export function splitLines(content) {
  return String(content ?? '').split(/\r?\n/)
}

/**
 * 1-based inclusive line slice. Clamps to file bounds.
 * @param {string} content
 * @param {number} [startLine]
 * @param {number} [endLine]
 * @param {{ maxLines?: number, label?: string }} [opts]
 * @returns {{ text: string, startLine: number, endLine: number, totalLines: number, truncated: boolean }}
 */
export function sliceFileLines(content, startLine, endLine, opts = {}) {
  const lines = splitLines(content)
  const totalLines = lines.length
  const maxLines = Number(opts.maxLines) > 0 ? Number(opts.maxLines) : DEFAULT_MAX_FULL_FILE_LINES
  const label = opts.label || 'file'

  let start = Number(startLine)
  let end = Number(endLine)
  const hasRange =
    Number.isFinite(start) &&
    Number.isFinite(end) &&
    start > 0 &&
    end > 0

  if (!hasRange) {
    const sliced = lines.slice(0, maxLines)
    const truncated = totalLines > maxLines
    let text = sliced.join('\n')
    if (truncated) {
      text += `\n\n/* [TRUNCATED] Showing lines 1-${maxLines} of ${totalLines} in ${label}. Use GET_OUTLINE + READ_SNIPPET for specific ranges. */`
    }
    return {
      text,
      startLine: 1,
      endLine: Math.min(maxLines, totalLines) || 0,
      totalLines,
      truncated,
    }
  }

  start = Math.max(1, Math.floor(start))
  end = Math.max(start, Math.floor(end))
  start = Math.min(start, Math.max(totalLines, 1))
  end = Math.min(end, totalLines)

  const text = lines.slice(start - 1, end).join('\n')
  return {
    text,
    startLine: start,
    endLine: end,
    totalLines,
    truncated: false,
  }
}

/**
 * Find closing brace line (1-based) starting from openBraceIndex in full content,
 * given the line where search starts (1-based).
 */
function findBlockEndLine(lines, startLineIndex0) {
  let depth = 0
  let started = false

  for (let i = startLineIndex0; i < lines.length; i++) {
    const line = lines[i]
    // skip obvious comment-only lines for brace count (best-effort)
    const code = line.replace(/\/\/.*$/, '').replace(/\/\*[\s\S]*?\*\//g, '')

    for (let c = 0; c < code.length; c++) {
      const ch = code[c]
      if (ch === '{') {
        depth += 1
        started = true
      } else if (ch === '}') {
        if (!started) continue
        depth -= 1
        if (depth === 0) return i + 1
      }
    }
  }

  // no block — single-line / expression
  return startLineIndex0 + 1
}

/**
 * Extract class / function / method outline with approximate line ranges.
 * @param {string} content
 * @param {string} [filePath]
 * @returns {Array<{ type: string, name: string, startLine: number, endLine: number }>}
 */
export function extractFileOutline(content, filePath = '') {
  const lines = splitLines(content)
  const outline = []
  const seen = new Set()

  const patterns = [
    {
      type: 'class',
      re: /^\s*(?:export\s+(?:default\s+)?)?class\s+([A-Za-z_$][\w$]*)/,
    },
    {
      type: 'function',
      re: /^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/,
    },
    {
      type: 'function',
      re: /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/,
    },
    {
      type: 'method',
      re: /^\s*(?:public|private|protected|static|async|readonly|override|\s)*([A-Za-z_$][\w$]*)\s*\([^;]*\)\s*\{/,
    },
    {
      type: 'method',
      re: /^\s*(?:async\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/,
    },
  ]

  // Vue/TS script: also catch define methods in options API
  if (/\.vue$/i.test(filePath) || !filePath) {
    patterns.push({
      type: 'function',
      re: /^\s*(?:async\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/,
    })
  }

  const skipNames = new Set([
    'if',
    'for',
    'while',
    'switch',
    'catch',
    'with',
    'return',
    'else',
    'do',
    'try',
    'finally',
    'function',
    'class',
    'get',
    'set',
  ])

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line || /^\s*\/\//.test(line) || /^\s*\*/.test(line)) continue

    for (const { type, re } of patterns) {
      const m = line.match(re)
      if (!m) continue

      const name = m[1]
      if (!name || skipNames.has(name)) continue

      // Avoid matching object keys that are clearly control-flow false positives
      if (type === 'method' && /^(if|for|while|switch)$/.test(name)) continue

      const key = `${type}:${name}:${i + 1}`
      if (seen.has(key)) continue
      seen.add(key)

      // Prefer symbols that open a block on this or next few lines
      let endLine = i + 1
      const window = lines.slice(i, Math.min(i + 4, lines.length)).join('\n')
      if (window.includes('{')) {
        endLine = findBlockEndLine(lines, i)
      }

      outline.push({
        type,
        name,
        startLine: i + 1,
        endLine: Math.max(endLine, i + 1),
      })
      break
    }
  }

  // Deduplicate overlapping same-name entries keeping widest span
  const byName = new Map()
  for (const item of outline) {
    const prev = byName.get(`${item.type}:${item.name}`)
    if (!prev) {
      byName.set(`${item.type}:${item.name}`, item)
      continue
    }
    // keep earlier start; extend end if larger
    if (item.startLine < prev.startLine) {
      byName.set(`${item.type}:${item.name}`, {
        ...item,
        endLine: Math.max(item.endLine, prev.endLine),
      })
    } else if (item.endLine > prev.endLine) {
      prev.endLine = item.endLine
    }
  }

  return [...byName.values()].sort((a, b) => a.startLine - b.startLine)
}

/**
 * Normalize read-files request items into { path, startLine?, endLine? }.
 * Accepts string paths or objects.
 * @param {unknown[]} items
 * @returns {Array<{ path: string, startLine?: number, endLine?: number }>}
 */
export function normalizeReadFileRequests(items) {
  if (!Array.isArray(items)) return []

  const out = []
  for (const item of items) {
    if (typeof item === 'string') {
      const p = item.trim().replace(/\\/g, '/')
      if (p) out.push({ path: p })
      continue
    }
    if (!item || typeof item !== 'object') continue

    const p = String(item.path || item.file || item.filePath || '')
      .trim()
      .replace(/\\/g, '/')
    if (!p) continue

    const startLine = Number(item.startLine ?? item.start ?? item.from)
    const endLine = Number(item.endLine ?? item.end ?? item.to)
    const entry = { path: p }
    if (Number.isFinite(startLine) && startLine > 0) entry.startLine = Math.floor(startLine)
    if (Number.isFinite(endLine) && endLine > 0) entry.endLine = Math.floor(endLine)
    out.push(entry)
  }

  return out.slice(0, 20)
}
