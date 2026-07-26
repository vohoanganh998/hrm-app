/**
 * Strip images + videos from GitLab markdown/HTML.
 * Giữ nguyên text, link, còn lại — chỉ bỏ media.
 */

const MD_IMAGE_RE = /!\[.*?\]\(.*?\)/g
const HTML_IMG_RE = /<img[^>]*>/gi
const HTML_IMG_PAIR_RE = /<img[^>]*>[\s\S]*?<\/img>/gi
const BASE64_DATA_URI_RE =
  /data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+/g
const BASE64_LONG_BLOB_RE = /(?:^|\s)(?:[A-Za-z0-9+/]{80,}={0,2})(?:\s|$)/g

const HTML_VIDEO_RE = /<video\b[^>]*>[\s\S]*?<\/video>/gi
const HTML_VIDEO_SELF_RE = /<video\b[^>]*\/?>/gi
const HTML_SOURCE_RE = /<source\b[^>]*\/?>/gi
/** iframe thường dùng embed video (YouTube/Vimeo/GitLab player) */
const HTML_IFRAME_RE = /<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi
const MD_VIDEO_RE =
  /!\[[^\]]*\]\([^)]*\.(?:mp4|webm|mov|avi|mkv|m4v)(?:\?[^)]*)?\)/gi
const DATA_VIDEO_URI_RE =
  /data:video\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+/g

/**
 * @param {string} text
 * @returns {string}
 */
export function stripImages(text) {
  if (!text) return ''

  let cleaned = String(text)

  cleaned = cleaned.replace(MD_IMAGE_RE, '[Hình ảnh đã lọc]')
  cleaned = cleaned.replace(HTML_IMG_PAIR_RE, '')
  cleaned = cleaned.replace(HTML_IMG_RE, '')
  cleaned = cleaned.replace(BASE64_DATA_URI_RE, '[Hình ảnh đã lọc]')
  cleaned = cleaned.replace(BASE64_LONG_BLOB_RE, ' ')

  cleaned = cleaned.replace(/[ \t]+\n/g, '\n')
  cleaned = cleaned.replace(/\n{3,}/g, '\n\n')

  return cleaned.trim()
}

/**
 * Strip video tags / embeds / video file markdown.
 * @param {string} text
 * @returns {string}
 */
export function stripVideos(text) {
  if (!text) return ''

  let cleaned = String(text)

  cleaned = cleaned.replace(HTML_VIDEO_RE, '[Video đã lọc]')
  cleaned = cleaned.replace(HTML_VIDEO_SELF_RE, '[Video đã lọc]')
  cleaned = cleaned.replace(HTML_SOURCE_RE, '')
  cleaned = cleaned.replace(HTML_IFRAME_RE, '[Video đã lọc]')
  cleaned = cleaned.replace(MD_VIDEO_RE, '[Video đã lọc]')
  cleaned = cleaned.replace(DATA_VIDEO_URI_RE, '[Video đã lọc]')

  cleaned = cleaned.replace(/[ \t]+\n/g, '\n')
  cleaned = cleaned.replace(/\n{3,}/g, '\n\n')

  return cleaned.trim()
}

/**
 * Chỉ lọc ảnh + video — giữ link và text khác.
 * @param {string} text
 * @returns {string}
 */
export function sanitizeTaskText(text) {
  return stripVideos(stripImages(text))
}

/**
 * Gỡ block ## Comments đã gộp trước đó (tránh nhân đôi khi sanitize lại).
 * @param {string} description
 * @returns {string}
 */
export function stripMergedCommentsSection(description) {
  return String(description || '')
    .replace(/\n*---\s*\n+## Comments\n[\s\S]*$/i, '')
    .replace(/\n*## Comments\n[\s\S]*$/i, '')
    .trim()
}

/**
 * Gộp comments vào description (sau khi đã lọc media từng phần).
 * @param {string} description
 * @param {Array<{ author?: string, body?: string, createdAt?: string }>} comments
 * @returns {string}
 */
export function appendCommentsToDescription(description, comments) {
  const desc = stripMergedCommentsSection(description)
  const list = Array.isArray(comments) ? comments : []
  if (!list.length) return desc

  const blocks = []
  if (desc) blocks.push(desc)

  blocks.push('---')
  blocks.push('## Comments')

  for (const c of list) {
    const author = String(c?.author || 'Unknown').trim() || 'Unknown'
    const body = String(c?.body || '').trim()
    const when = c?.createdAt ? ` · ${c.createdAt}` : ''
    blocks.push(`### ${author}${when}`)
    blocks.push(body || '(empty)')
  }

  return blocks.join('\n\n').trim()
}

/**
 * Sanitize a cached/fetched task object (description + comment bodies).
 * Mặc định gộp comments vào description (kể cả khi đọc cache cũ).
 * @param {object} task
 * @param {{ mergeComments?: boolean }} [opts] mergeComments=false để tắt
 */
export function sanitizeTaskImages(task = {}, opts = {}) {
  return sanitizeTaskContent(task, opts)
}

/**
 * @param {object} task
 * @param {{ mergeComments?: boolean }} [opts]
 */
export function sanitizeTaskContent(task = {}, opts = {}) {
  const comments = Array.isArray(task.comments)
    ? task.comments.map((c) => ({
        ...c,
        body: sanitizeTaskText(c.body || ''),
      }))
    : []

  let description = sanitizeTaskText(task.description || '')
  // Mặc định true — cache cũ chỉ có comments[] vẫn được gộp khi đọc/ghi
  const shouldMerge = opts.mergeComments !== false
  if (shouldMerge) {
    description = appendCommentsToDescription(description, comments)
  }

  return {
    ...task,
    description,
    comments,
  }
}

/** @deprecated links không còn bị strip — giữ export để tương thích cũ */
export function stripLinks(text) {
  return text ? String(text) : ''
}
