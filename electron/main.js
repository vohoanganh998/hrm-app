import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron'
import fsSync from 'node:fs'
import { promises as fs } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import {
  readSettingsFromFile,
  writeSettingsToFile,
  hasValidKeysInFile,
  getConfigFilePath,
} from './configStore.js'
import {
  ensureBackendServer,
  stopBackendServer,
  getApiBaseUrl,
} from './backend.js'

const SCAN_EXCLUDE = new Set([
  'node_modules',
  '.git',
  '.DS_Store',
  'dist',
  'build',
  'package-lock.json',
])

function shouldSkipEntry(name) {
  if (!name) return true
  if (SCAN_EXCLUDE.has(name)) return true
  if (name.startsWith('.')) return true
  return false
}

/**
 * Chỉ quét 1 cấp (lazy tree) — không đệ quy toàn bộ project.
 * @param {string} dirPath
 * @returns {Promise<Array<{ name: string, path: string, type: 'file' | 'folder', isLeaf: boolean }>>}
 */
async function scanDirectoryTree(dirPath) {
  const entries = await fs.readdir(dirPath, { withFileTypes: true })
  const nodes = []

  for (const entry of entries) {
    if (shouldSkipEntry(entry.name)) continue

    const fullPath = path.join(dirPath, entry.name)

    if (entry.isDirectory()) {
      nodes.push({
        name: entry.name,
        path: fullPath,
        type: 'folder',
        isLeaf: false,
      })
      continue
    }

    if (entry.isFile()) {
      nodes.push({
        name: entry.name,
        path: fullPath,
        type: 'file',
        isLeaf: true,
      })
    }
  }

  nodes.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'folder' ? -1 : 1
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  })

  return nodes
}

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// The built directory structure
//
// ├─┬─┬ dist
// │ │ └── index.html
// │ │
// │ ├─┬ dist-electron
// │ │ ├── main.js
// │ │ └── preload.mjs
// │
process.env.APP_ROOT = path.join(__dirname, '..')

// 🚧 Use ['ENV_NAME'] avoid vite:define plugin - Vite@2.x
export const VITE_DEV_SERVER_URL = process.env['VITE_DEV_SERVER_URL']
export const MAIN_DIST = path.join(process.env.APP_ROOT, 'dist-electron')
export const RENDERER_DIST = path.join(process.env.APP_ROOT, 'dist')

process.env.VITE_PUBLIC = VITE_DEV_SERVER_URL
  ? path.join(process.env.APP_ROOT, 'public')
  : RENDERER_DIST

let win = null

function isSafeExternalUrl(url) {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

/** URL thuộc app (dev server / file) — không mở browser ngoài */
function isAppInternalUrl(url) {
  if (!url) return false
  if (VITE_DEV_SERVER_URL && url.startsWith(VITE_DEV_SERVER_URL)) return true
  if (url.startsWith('file:')) return true
  return false
}

function openExternalSafe(url) {
  if (!isSafeExternalUrl(url)) return false
  shell.openExternal(url)
  return true
}

function registerConfigIpc() {
  ipcMain.handle('config:get', () => readSettingsFromFile())

  ipcMain.handle('config:save', (_event, payload = {}) =>
    writeSettingsToFile({
      cursorKey: payload.cursorKey ?? '',
      gitlabToken: payload.gitlabToken ?? '',
    })
  )

  ipcMain.handle('config:hasValidKeys', () => hasValidKeysInFile())

  ipcMain.handle('config:path', () => getConfigFilePath())

  ipcMain.handle('shell:openExternal', (_event, url) => {
    if (!isSafeExternalUrl(url)) return false
    return openExternalSafe(url)
  })

  /** Mở Explorer và highlight file/folder (Windows: Show in folder). */
  ipcMain.handle('shell:showItemInFolder', (_event, targetPath) => {
    if (typeof targetPath !== 'string' || !targetPath.trim()) {
      throw new Error('targetPath không hợp lệ')
    }
    const resolved = path.resolve(targetPath.trim())
    shell.showItemInFolder(resolved)
    return true
  })

  /** Mở thư mục/file bằng app mặc định hệ thống. */
  ipcMain.handle('shell:openPath', async (_event, targetPath) => {
    if (typeof targetPath !== 'string' || !targetPath.trim()) {
      throw new Error('targetPath không hợp lệ')
    }
    const resolved = path.resolve(targetPath.trim())
    const errMsg = await shell.openPath(resolved)
    if (errMsg) throw new Error(errMsg)
    return true
  })

  ipcMain.handle('dialog:openDirectory', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      properties: ['openDirectory'],
    })
    if (canceled) return null
    return filePaths[0] ?? null
  })

  ipcMain.handle('fs:scanDirectory', async (_event, dirPath) => {
    if (typeof dirPath !== 'string' || !dirPath.trim()) {
      throw new Error('dirPath phải là chuỗi đường dẫn hợp lệ')
    }

    const resolved = path.resolve(dirPath.trim())
    let stat
    try {
      stat = await fs.stat(resolved)
    } catch {
      throw new Error(`Không tìm thấy thư mục: ${resolved}`)
    }

    if (!stat.isDirectory()) {
      throw new Error(`Đường dẫn không phải thư mục: ${resolved}`)
    }

    return scanDirectoryTree(resolved)
  })

  ipcMain.handle('backend:getApiBase', () => getApiBaseUrl())
}

function attachExternalLinkHandlers(browserWindow) {
  // target="_blank" / window.open → mở browser hệ thống
  browserWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) {
      openExternalSafe(url)
      return { action: 'deny' }
    }
    return { action: 'allow' }
  })

  // Click <a href> trong cùng cửa sổ → chặn navigate app, mở browser
  browserWindow.webContents.on('will-navigate', (event, url) => {
    if (isAppInternalUrl(url)) return
    if (isSafeExternalUrl(url)) {
      event.preventDefault()
      openExternalSafe(url)
    }
  })
}

function resolveAppIcon() {
  const candidates = [
    path.join(process.env.APP_ROOT || '', 'build', 'icon.ico'),
    path.join(process.env.VITE_PUBLIC || '', 'icon.ico'),
    path.join(process.env.APP_ROOT || '', 'public', 'icon.ico'),
  ]
  for (const p of candidates) {
    if (p && fsSync.existsSync(p)) return p
  }
  return undefined
}

function createWindow() {
  const icon = resolveAppIcon()
  win = new BrowserWindow({
    ...(icon ? { icon } : {}),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.mjs'),
    },
  })

  // Ẩn hẳn menu File / Edit / View… (Windows)
  win.setMenuBarVisibility(false)

  attachExternalLinkHandlers(win)

  // Test active push message to Renderer-process.
  win.webContents.on('did-finish-load', () => {
    win?.webContents.send('main-process-message', new Date().toLocaleString())
  })

  if (VITE_DEV_SERVER_URL) {
    win.loadURL(VITE_DEV_SERVER_URL)
  } else {
    win.loadFile(path.join(RENDERER_DIST, 'index.html'))
  }
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    stopBackendServer()
    app.quit()
    win = null
  }
})

app.on('before-quit', () => {
  stopBackendServer()
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow()
  }
})

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null)
  registerConfigIpc()

  try {
    await ensureBackendServer()
  } catch (error) {
    console.error('[electron] Backend start failed:', error)
    dialog.showErrorBox(
      'Backend lỗi',
      error?.message ||
        'Không start được API server. App vẫn mở nhưng GitLab/AI có thể không hoạt động.'
    )
  }

  createWindow()
})
