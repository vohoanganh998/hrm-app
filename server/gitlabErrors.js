/**
 * Human-readable Vietnamese GitLab error messages.
 */

export const MSG_INVALID_URL =
  '❌ URL GitLab không đúng định dạng. Hệ thống hỗ trợ dạng: .../-/issues/123 hoặc .../-/work_items/123'

export function msgMissingToken() {
  return "⚠️ Chưa cấu hình GitLab Access Token. Vui lòng bấm vào '⚙️ Key Settings' để nhập Token."
}

export function msgUnauthorized(projectPath = '') {
  const project = projectPath || 'unknown'
  return `🔒 Lỗi xác thực GitLab (401/403): Token không hợp lệ, đã hết hạn hoặc không có quyền truy cập vào project '${project}'. Vui lòng kiểm tra 'acces gitlab' trong Cài đặt.`
}

export function msgNotFound(issueIid, projectPath = '') {
  const project = projectPath || 'unknown'
  return `🔍 Không tìm thấy Task #${issueIid} trong project '${project}'. Vui lòng kiểm tra lại ID hoặc đường dẫn URL.`
}

export function msgNetwork(errorMessage = 'Unknown error') {
  return `🌐 Không thể kết nối tới GitLab Server: ${errorMessage}`
}
