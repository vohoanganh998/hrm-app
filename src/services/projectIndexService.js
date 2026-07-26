import axios from 'axios'

function getApiBase() {
  const env = typeof import.meta !== 'undefined' ? import.meta.env || {} : {}
  const fromEnv = String(env.VITE_API_BASE || '').replace(/\/$/, '')
  if (fromEnv) return fromEnv
  if (env.DEV) return ''
  return 'http://127.0.0.1:8787'
}

/**
 * @param {string} projectPath
 * @param {string} [reason]
 */
export async function ensureProjectIndex(projectPath, reason = 'manual') {
  const { data } = await axios.post(
    `${getApiBase()}/api/project/index/ensure`,
    { projectPath, reason },
    { timeout: 120000 }
  )
  return data
}

/**
 * @param {string} projectPath
 */
export async function getIndexStatus(projectPath) {
  const { data } = await axios.get(`${getApiBase()}/api/project/index/status`, {
    params: { projectPath },
    timeout: 15000,
  })
  return data
}

/**
 * @param {string} projectPath
 * @param {number} [limit]
 */
export async function getIndexLogs(projectPath, limit = 20) {
  const { data } = await axios.get(`${getApiBase()}/api/project/index/logs`, {
    params: { projectPath, limit },
    timeout: 15000,
  })
  return data
}
