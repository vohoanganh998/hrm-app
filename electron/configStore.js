import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'

const CURSOR_LINE_PREFIX = 'Access cursor='
const GITLAB_LINE_PREFIX = 'acces gitlab='

/**
 * Dev → project root/config.txt
 * Prod → userData/config.txt
 */
export function getConfigFilePath() {
  const appRoot = process.env.APP_ROOT
  const isDev = Boolean(process.env.VITE_DEV_SERVER_URL)

  if (isDev && appRoot) {
    return path.join(appRoot, 'config.txt')
  }

  return path.join(app.getPath('userData'), 'config.txt')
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

    // đúng format yêu cầu: "acces gitlab=" (thiếu 's')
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
      return { cursorKey: '', gitlabToken: '' }
    }
    const raw = fs.readFileSync(filePath, 'utf8')
    return parseConfigText(raw)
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
    return { cursorKey: String(cursorKey).trim(), gitlabToken: String(gitlabToken).trim() }
  } catch (error) {
    throw new Error(`Không ghi được config.txt: ${error.message}`)
  }
}

export function hasValidKeysInFile() {
  const { cursorKey, gitlabToken } = readSettingsFromFile()
  return Boolean(cursorKey && gitlabToken)
}
