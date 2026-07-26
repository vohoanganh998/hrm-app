/**
 * Prompt context helpers for Orchestrator workflows.
 */

export function buildIssueContext(issueData = {}) {
  const comments = Array.isArray(issueData.comments)
    ? issueData.comments
        .map((c, i) => `#${i + 1} ${c.author || 'Unknown'}: ${c.body || ''}`)
        .join('\n')
    : ''

  return [
    `Issue ID: ${issueData.id ?? 'N/A'}`,
    `Title: ${issueData.title || ''}`,
    `Labels: ${(issueData.labels || []).join(', ') || 'none'}`,
    `Description:\n${issueData.description || '(empty)'}`,
    comments ? `Comments:\n${comments}` : 'Comments: none',
  ].join('\n\n')
}

export function formatClarifications(userClarifications) {
  if (!userClarifications) return '(none)'
  if (typeof userClarifications === 'string') return userClarifications
  if (Array.isArray(userClarifications)) {
    return userClarifications
      .map((a) => `Q: ${a.question || ''}\nA: ${a.answer || ''}`)
      .join('\n\n')
  }
  return Object.entries(userClarifications)
    .map(([q, a]) => `Q: ${q}\nA: ${a}`)
    .join('\n\n')
}

/**
 * @param {unknown} fileTree
 * @param {number} [maxChars]
 */
export function formatFileTreeForPrompt(fileTree, maxChars = 40000) {
  if (fileTree == null) return '(empty file tree)'
  if (typeof fileTree === 'string') {
    return fileTree.length > maxChars
      ? `${fileTree.slice(0, maxChars)}\n…(truncated)`
      : fileTree
  }

  const lines = []
  const walk = (nodes, indent = '') => {
    if (!Array.isArray(nodes)) return
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue
      const name = node.name || node.path || '?'
      const type = node.type === 'folder' ? 'dir' : 'file'
      lines.push(`${indent}${type === 'dir' ? '📁' : '📄'} ${name}`)
      if (Array.isArray(node.children) && node.children.length) {
        walk(node.children, `${indent}  `)
      }
      if (lines.join('\n').length > maxChars) return
    }
  }

  if (Array.isArray(fileTree)) walk(fileTree)
  else {
    try {
      const raw = JSON.stringify(fileTree, null, 2)
      return raw.length > maxChars ? `${raw.slice(0, maxChars)}\n…(truncated)` : raw
    } catch {
      return String(fileTree)
    }
  }

  const text = lines.join('\n') || '(empty file tree)'
  return text.length > maxChars ? `${text.slice(0, maxChars)}\n…(truncated)` : text
}

export function formatOutlinesForPrompt(outlinesByFile = {}) {
  const parts = Object.entries(outlinesByFile).map(([filePath, info]) => {
    if (info?.error) {
      return `===== OUTLINE: ${filePath} =====\n[ERROR] ${info.error}\n===== END OUTLINE =====`
    }
    const rows = (info.outline || [])
      .map((s) => `- ${s.type}: ${s.name}  (L${s.startLine}-L${s.endLine})`)
      .join('\n')
    return [
      `===== OUTLINE: ${filePath} (totalLines=${info.totalLines || '?'}) =====`,
      rows || '(no symbols detected)',
      '===== END OUTLINE =====',
    ].join('\n')
  })
  return parts.join('\n\n') || '(no outlines)'
}

/** Alias used in architecture doc. */
export function formatFileContentsForPrompt(contents = {}, meta = {}) {
  return formatFetchedContentsForPrompt(contents, meta)
}

export function formatFetchedContentsForPrompt(contents = {}, meta = {}) {
  const parts = Object.entries(contents).map(([filePath, body]) => {
    const text = String(body ?? '')
    const info = meta[filePath]
    const rangeNote = info
      ? ` (lines ${info.startLine}-${info.endLine}/${info.totalLines}${info.truncated ? ', truncated' : ''})`
      : ''
    const clipped =
      text.length > 30000 ? `${text.slice(0, 30000)}\n…(truncated)` : text
    return [
      `===== FILE: ${filePath}${rangeNote} =====`,
      clipped,
      '===== END FILE =====',
    ].join('\n')
  })
  return parts.join('\n\n') || '(no file contents)'
}
