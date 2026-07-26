/**
 * Start / stop Express API for Electron (production + optional prod-like local).
 * Dev (`npm run dev`) vẫn dùng concurrently + `npm run server` riêng.
 */
import { spawn } from 'node:child_process'
import http from 'node:http'
import path from 'node:path'
import { app } from 'electron'
import { getConfigFilePath } from './configStore.js'

export const DEFAULT_API_PORT = Number(process.env.PORT || 8787)

let serverChild = null
let apiBaseUrl = `http://127.0.0.1:${DEFAULT_API_PORT}`

export function getApiBaseUrl() {
  return apiBaseUrl
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function checkHealth(baseUrl = apiBaseUrl, timeoutMs = 1200) {
  return new Promise((resolve) => {
    const url = `${baseUrl.replace(/\/$/, '')}/api/health`
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      res.resume()
      resolve(res.statusCode >= 200 && res.statusCode < 500)
    })
    req.on('error', () => resolve(false))
    req.on('timeout', () => {
      req.destroy()
      resolve(false)
    })
  })
}

async function waitForHealth(baseUrl, attempts = 40, delayMs = 250) {
  for (let i = 0; i < attempts; i += 1) {
    if (await checkHealth(baseUrl)) return true
    await sleep(delayMs)
  }
  return false
}

function resolveServerEntry() {
  if (app.isPackaged) {
    // asarUnpack → resources/app.asar.unpacked/server/index.js
    return path.join(
      process.resourcesPath,
      'app.asar.unpacked',
      'server',
      'index.js'
    )
  }
  const appRoot = process.env.APP_ROOT || path.join(app.getAppPath(), '..')
  return path.join(appRoot, 'server', 'index.js')
}

function resolveUnpackRoot() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'app.asar.unpacked')
  }
  return process.env.APP_ROOT || path.join(app.getAppPath(), '..')
}

/**
 * @param {{ port?: number, forceSpawn?: boolean }} [opts]
 */
export async function ensureBackendServer(opts = {}) {
  const port = Number(opts.port || DEFAULT_API_PORT)
  apiBaseUrl = `http://127.0.0.1:${port}`

  // Đã có server (dev concurrently / lần chạy trước còn sống)
  if (await checkHealth(apiBaseUrl)) {
    console.log(`[electron] Backend already up · ${apiBaseUrl}`)
    return { baseUrl: apiBaseUrl, spawned: false }
  }

  const isDev = Boolean(process.env.VITE_DEV_SERVER_URL)
  if (isDev && !opts.forceSpawn) {
    // Chờ concurrently start `npm run server`
    const ok = await waitForHealth(apiBaseUrl, 30, 300)
    if (ok) {
      console.log(`[electron] Backend ready (dev) · ${apiBaseUrl}`)
      return { baseUrl: apiBaseUrl, spawned: false }
    }
    console.warn(
      `[electron] Backend chưa sẵn sàng ở ${apiBaseUrl} — kiểm tra npm run server`
    )
    return { baseUrl: apiBaseUrl, spawned: false }
  }

  const serverEntry = resolveServerEntry()
  const unpackRoot = resolveUnpackRoot()
  const tasksDir = path.join(app.getPath('userData'), 'gitlab_tasks')
  const indexesDir = path.join(app.getPath('userData'), 'project_indexes')
  const configPath = getConfigFilePath()

  console.log(`[electron] Spawning backend · ${serverEntry}`)

  serverChild = spawn(process.execPath, [serverEntry], {
    cwd: unpackRoot,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      HR_ORBIT_EMBEDDED: '0', // chạy như CLI listen
      PORT: String(port),
      CONFIG_PATH: configPath,
      TASKS_DIR: tasksDir,
      INDEXES_DIR: indexesDir,
      NODE_PATH: path.join(unpackRoot, 'node_modules'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })

  serverChild.stdout?.on('data', (buf) => {
    console.log(`[server] ${String(buf).trimEnd()}`)
  })
  serverChild.stderr?.on('data', (buf) => {
    console.error(`[server] ${String(buf).trimEnd()}`)
  })
  serverChild.on('exit', (code, signal) => {
    console.warn(`[electron] Backend exited · code=${code} signal=${signal}`)
    serverChild = null
  })

  const ok = await waitForHealth(apiBaseUrl, 50, 200)
  if (!ok) {
    throw new Error(
      `Backend không start được tại ${apiBaseUrl}. Kiểm tra log [server].`
    )
  }

  console.log(`[electron] Backend spawned · ${apiBaseUrl}`)
  return { baseUrl: apiBaseUrl, spawned: true }
}

export function stopBackendServer() {
  if (!serverChild || serverChild.killed) {
    serverChild = null
    return
  }
  try {
    serverChild.kill()
  } catch {
    /* ignore */
  }
  serverChild = null
}
