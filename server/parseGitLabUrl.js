/**
 * Parse GitLab issue / work_item URLs.
 * Hỗ trợ:
 * - https://gitlab.com/{project}/-/issues/{iid}
 * - https://gitlab.com/{project}/-/work_items/{iid}
 * - group/project#123
 * - numeric iid (cần defaultProjectPath)
 */

export const MSG_INVALID_URL =
  '❌ URL GitLab không đúng định dạng. Hệ thống hỗ trợ dạng: .../-/issues/123 hoặc .../-/work_items/123'

/**
 * Robust extractor: tìm đoạn `/-/issues|work_items/{id}` rồi lấy project path phía trước.
 */
export function parseGitLabUrl(issueUrlOrId, options = {}) {
  const fallbackHost = (options.fallbackHost || 'https://gitlab.com').replace(/\/$/, '')
  const defaultProject = (options.projectPath || '').replace(/^\/|\/$/g, '')
  const raw = String(issueUrlOrId || '').trim()

  if (!raw) {
    const err = new Error(MSG_INVALID_URL)
    err.code = 'INVALID_URL'
    err.status = 400
    throw err
  }

  // 1) Full / relative URL with issues | work_items
  // Dùng greedy project path tới trước "/-/" để tránh miss work_items
  const itemRe =
    /^(?:(https?):\/\/([^/]+)\/)?(.+?)\/-\/(issues|work_items)\/(\d+)\/?(?:[?#].*)?$/i
  const itemMatch = raw.match(itemRe)
  if (itemMatch) {
    const [, protocol, host, projectPath, kind, issueIid] = itemMatch
    const resolvedHost = host
      ? `${protocol || 'https'}://${host}`
      : fallbackHost
    return {
      host: resolvedHost,
      projectPath: decodeURIComponent(projectPath.replace(/^\/+/, '')),
      issueIid: Number(issueIid),
      kind: kind.toLowerCase(),
      sourceUrl: raw.startsWith('http')
        ? raw
        : `${resolvedHost}/${projectPath}/-/${kind}/${issueIid}`,
    }
  }

  // 2) Shorthand group/project#123
  const shortMatch = raw.match(/^([^#\s]+)#(\d+)$/)
  if (shortMatch) {
    return {
      host: fallbackHost,
      projectPath: shortMatch[1].replace(/^\/+|\/+$/g, ''),
      issueIid: Number(shortMatch[2]),
      kind: 'issues',
      sourceUrl: `${fallbackHost}/${shortMatch[1]}/-/issues/${shortMatch[2]}`,
    }
  }

  // 3) Numeric only
  if (/^\d+$/.test(raw)) {
    if (!defaultProject) {
      const err = new Error(MSG_INVALID_URL)
      err.code = 'INVALID_URL'
      err.status = 400
      throw err
    }
    return {
      host: fallbackHost,
      projectPath: defaultProject,
      issueIid: Number(raw),
      kind: 'issues',
      sourceUrl: `${fallbackHost}/${defaultProject}/-/issues/${raw}`,
    }
  }

  const err = new Error(MSG_INVALID_URL)
  err.code = 'INVALID_URL'
  err.status = 400
  throw err
}
