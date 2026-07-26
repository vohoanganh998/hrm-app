/**
 * Đọc/ghi API keys vào `config.txt` (qua Electron IPC).
 *
 * Format file:
 *   Access cursor={CURSOR_KEY}
 *   acces gitlab={GITLAB_TOKEN}
 */

/** @typedef {{ cursorKey: string, gitlabToken: string }} AppSettings */

/** @type {AppSettings} */
let cache = { cursorKey: '', gitlabToken: '' }

const FALLBACK_STORAGE_KEY = 'hr-orbit-config-txt'

function emptySettings() {
  return { cursorKey: '', gitlabToken: '' }
}

function normalizeSettings(input = {}) {
  return {
    cursorKey: String(input.cursorKey ?? input.cursorApiKey ?? '').trim(),
    gitlabToken: String(input.gitlabToken ?? '').trim(),
  }
}

function parseConfigText(raw = '') {
  const result = emptySettings()
  for (const line of String(raw).split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue

    const lower = trimmed.toLowerCase()
    const value = trimmed.slice(trimmed.indexOf('=') + 1).trim()

    if (lower.startsWith('access cursor=')) {
      result.cursorKey = value
    } else if (
      lower.startsWith('acces gitlab=') ||
      lower.startsWith('access gitlab=')
    ) {
      result.gitlabToken = value
    }
  }
  return result
}

function formatConfigText({ cursorKey = '', gitlabToken = '' } = {}) {
  return [
    `Access cursor=${String(cursorKey).trim()}`,
    `acces gitlab=${String(gitlabToken).trim()}`,
    '',
  ].join('\n')
}

function hasConfigApi() {
  return typeof window !== 'undefined' && window.configApi
}

function readFallback() {
  try {
    const raw = localStorage.getItem(FALLBACK_STORAGE_KEY)
    if (!raw) return emptySettings()
    return parseConfigText(raw)
  } catch {
    return emptySettings()
  }
}

function writeFallback(settings) {
  const next = normalizeSettings(settings)
  localStorage.setItem(FALLBACK_STORAGE_KEY, formatConfigText(next))
  return next
}

/**
 * Đọc config.txt → `{ cursorKey, gitlabToken }`
 * @returns {Promise<AppSettings>}
 */
export async function getSettings() {
  try {
    const settings = hasConfigApi()
      ? normalizeSettings(await window.configApi.getSettings())
      : readFallback()
    cache = settings
    return { ...settings }
  } catch (error) {
    console.error('[configService] getSettings failed:', error)
    return { ...cache }
  }
}

/**
 * Ghi config.txt theo format key-value.
 * @param {{ cursorKey?: string, gitlabToken?: string, cursorApiKey?: string }} settings
 * @returns {Promise<AppSettings>}
 */
export async function saveSettings(settings = {}) {
  const next = normalizeSettings(settings)

  try {
    const saved = hasConfigApi()
      ? normalizeSettings(await window.configApi.saveSettings(next))
      : writeFallback(next)
    cache = saved
    return { ...saved }
  } catch (error) {
    console.error('[configService] saveSettings failed:', error)
    throw error
  }
}

/**
 * `true` chỉ khi cả Cursor key và GitLab token đều có và non-empty.
 * @returns {Promise<boolean>}
 */
export async function hasValidKeys() {
  try {
    if (hasConfigApi()) {
      const ok = await window.configApi.hasValidKeys()
      if (ok) {
        // đồng bộ cache
        await getSettings()
      }
      return Boolean(ok)
    }

    const settings = await getSettings()
    return Boolean(settings.cursorKey && settings.gitlabToken)
  } catch {
    return false
  }
}

/** Đọc cache sync (sau khi đã getSettings/saveSettings). */
export function peekSettings() {
  return { ...cache }
}

export default {
  getSettings,
  saveSettings,
  hasValidKeys,
  peekSettings,
}
