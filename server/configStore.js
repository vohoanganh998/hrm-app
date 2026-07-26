import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const CURSOR_LINE_PREFIX = 'Access cursor='
const GITLAB_LINE_PREFIX = 'acces gitlab='

const __dirname = path.dirname(fileURLToPath(import.meta.url))
/** Project root (parent of server/) */
const PROJECT_ROOT = path.resolve(__dirname, '..')

/**
 * Server luôn đọc config.txt ở project root (không phụ thuộc Electron).
 * Có thể override bằng biến môi trường CONFIG_PATH.
 */
export function getConfigFilePath() {
  if (process.env.CONFIG_PATH?.trim()) {
    return path.resolve(process.env.CONFIG_PATH.trim())
  }
  return path.join(PROJECT_ROOT, 'config.txt')
}

export function parseConfigText(raw = '') {
  const result = { cursorKey: '', gitlabToken: '' }
  const lines = String(raw).split(/\r?\n/)

  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue

    if (trimmed.toLowerCase().startsWith('access cursor=')) {
      result.cursorKey = trimmed.slice(trimmed.indexOf('=') + 1).trim()
      continue
    }

    if (
      trimmed.toLowerCase().startsWith('acces gitlab=') ||
      trimmed.toLowerCase().startsWith('access gitlab=')
    ) {
      result.gitlabToken = trimmed.slice(trimmed.indexOf('=') + 1).trim()
    }
  }

  return result
}

export function formatConfigText({ cursorKey = '', gitlabToken = '' } = {}) {
  return [
    `${CURSOR_LINE_PREFIX}${String(cursorKey).trim()}`,
    `${GITLAB_LINE_PREFIX}${String(gitlabToken).trim()}`,
    '',
  ].join('\n')
}

export function readSettingsFromFile() {
  const filePath = getConfigFilePath()
  try {
    if (!fs.existsSync(filePath)) {
      return {
        cursorKey: (process.env.CURSOR_API_KEY || '').trim(),
        gitlabToken: (process.env.GITLAB_TOKEN || '').trim(),
      }
    }
    const raw = fs.readFileSync(filePath, 'utf8')
    const parsed = parseConfigText(raw)
    // Env override nếu file trống key
    if (!parsed.cursorKey && process.env.CURSOR_API_KEY) {
      parsed.cursorKey = process.env.CURSOR_API_KEY.trim()
    }
    if (!parsed.gitlabToken && process.env.GITLAB_TOKEN) {
      parsed.gitlabToken = process.env.GITLAB_TOKEN.trim()
    }
    return parsed
  } catch (error) {
    throw new Error(`Không đọc được config.txt: ${error.message}`)
  }
}

export function writeSettingsToFile({ cursorKey = '', gitlabToken = '' } = {}) {
  const filePath = getConfigFilePath()
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(
      filePath,
      formatConfigText({ cursorKey, gitlabToken }),
      'utf8'
    )
    return {
      cursorKey: String(cursorKey).trim(),
      gitlabToken: String(gitlabToken).trim(),
    }
  } catch (error) {
    throw new Error(`Không ghi được config.txt: ${error.message}`)
  }
}

export function hasValidKeysInFile() {
  const { cursorKey, gitlabToken } = readSettingsFromFile()
  return Boolean(cursorKey && gitlabToken)
}
