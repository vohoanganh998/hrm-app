/**
 * Mở URL bằng trình duyệt hệ thống (Electron) hoặc tab mới (web).
 */
export function openExternalLink(url) {
  if (!url || typeof url !== 'string') return

  if (window.electronAPI?.openExternal) {
    window.electronAPI.openExternal(url)
    return
  }

  window.open(url, '_blank', 'noopener,noreferrer')
}
