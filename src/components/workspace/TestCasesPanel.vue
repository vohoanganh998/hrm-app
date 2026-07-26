<script setup>
import { computed, ref } from 'vue'
import { ElMessage } from 'element-plus'
import * as XLSX from 'xlsx'

const props = defineProps({
  testCases: {
    type: Array,
    default: () => [],
  },
  /** Mã task/issue đang xử lý — dùng đặt tên file export */
  taskId: {
    type: [String, Number],
    default: null,
  },
})

const search = ref('')
const priorityFilter = ref('all')
const isDetailModalVisible = ref(false)
const selectedCase = ref(null)

const COLUMN_HEADERS = {
  id: {
    label: 'ID',
    tip: 'Mã định danh duy nhất của từng kịch bản kiểm thử (Ví dụ: TC-001, TC-002).',
  },
  title: {
    label: 'Title',
    tip: 'Tên kịch bản test. Phân loại theo: Happy Path (luồng chuẩn), Negative (luồng lỗi), hoặc Edge Case (trường hợp biên).',
  },
  module: {
    label: 'Module',
    tip: 'Phân hệ hoặc chức năng/màn hình tương ứng của ứng dụng (Ví dụ: Báo cáo, Đăng ký nghỉ phép...).',
  },
  priority: {
    label: 'Priority',
    tip: 'Mức độ ưu tiên kiểm thử: P1 (Cao - Quan trọng nhất), P2 (Trung bình), P3 (Thấp).',
  },
  steps: {
    label: 'Steps',
    tip: 'Các bước thao tác từng bước mà tester cần thực hiện trên giao diện.',
  },
  expected: {
    label: 'Expected Result',
    tip: 'Phản hồi/kết quả đúng mong đợi của hệ thống sau khi thực hiện các bước test.',
  },
}

const filteredCases = computed(() => {
  const q = search.value.trim().toLowerCase()
  return props.testCases.filter((row) => {
    const matchPriority =
      priorityFilter.value === 'all' || row.priority === priorityFilter.value
    const matchSearch =
      !q ||
      String(row.id || '').toLowerCase().includes(q) ||
      String(row.title || '').toLowerCase().includes(q) ||
      String(row.module || '').toLowerCase().includes(q) ||
      String(row.expectedResult || '').toLowerCase().includes(q)
    return matchPriority && matchSearch
  })
})

const canExport = computed(() => filteredCases.value.length > 0)

const detailTitle = computed(() => {
  const row = selectedCase.value
  if (!row) return 'Test Case Detail'
  return `[${row.id || 'TC'}] ${row.title || 'Untitled'}`
})

const detailStatus = computed(() => {
  const raw = String(selectedCase.value?.status || '').trim()
  if (!raw) return 'Draft'
  if (/^ready$/i.test(raw)) return 'Approved'
  if (/^mock$/i.test(raw)) return 'Draft'
  return raw
})

const detailSteps = computed(() => parseSteps(selectedCase.value))

const priorityTagType = (priority) => {
  if (priority === 'P1' || priority === 'High') return 'danger'
  if (priority === 'P2' || priority === 'Medium') return 'warning'
  return 'info'
}

const statusTagType = (status) => {
  if (/approved|ready/i.test(status)) return 'success'
  if (/draft|mock/i.test(status)) return 'info'
  return 'warning'
}

function parseSteps(row) {
  if (!row) return []
  if (Array.isArray(row.steps) && row.steps.length) {
    return row.steps.map((s) => String(s).replace(/^\d+[\.\)]\s*/, '').trim()).filter(Boolean)
  }
  const raw = String(row.stepsText || row.steps || '').trim()
  if (!raw || raw === '—') return []

  const byNumber = raw
    .split(/(?=\n?\s*\d+[\.\)]\s+)/)
    .map((s) => s.replace(/^\s*\d+[\.\)]\s*/, '').trim())
    .filter(Boolean)
  if (byNumber.length > 1) return byNumber

  return raw
    .split(/\n+/)
    .map((s) => s.replace(/^\s*\d+[\.\)]\s*/, '').trim())
    .filter(Boolean)
}

const openDetail = (row) => {
  if (!row) return
  selectedCase.value = row
  isDetailModalVisible.value = true
}

const handleRowClick = (row) => {
  openDetail(row)
}

const closeDetail = () => {
  isDetailModalVisible.value = false
}

const buildMarkdown = (row) => {
  const steps = parseSteps(row)
  const stepsMd = steps.length
    ? steps.map((s, i) => `${i + 1}. ${s}`).join('\n')
    : '_No steps_'
  return [
    `## [${row.id || 'TC'}] ${row.title || 'Untitled'}`,
    '',
    `- **Module:** ${row.module || '—'}`,
    `- **Priority:** ${row.priority || '—'}`,
    `- **Status:** ${detailStatus.value}`,
    '',
    '### Steps',
    stepsMd,
    '',
    '### Expected Result',
    row.expectedResult || '—',
    '',
  ].join('\n')
}

const copyMarkdown = async () => {
  const row = selectedCase.value
  if (!row) return
  const md = buildMarkdown(row)
  try {
    await navigator.clipboard.writeText(md)
    ElMessage.success('Copied to clipboard!')
  } catch {
    ElMessage.error('Không copy được vào clipboard')
  }
}

/** Escape cell CSV + làm phẳng xuống dòng (Excel đọc ổn hơn). */
const csvEscape = (value) => {
  const text = String(value ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\n+/g, ' | ')
    .replace(/"/g, '""')
  return `"${text}"`
}

/** test_case_[mã task]_ngày_tháng_năm */
const buildExportBasename = () => {
  const taskCode =
    props.taskId != null && String(props.taskId).trim() !== ''
      ? String(props.taskId).trim().replace(/[^\w.-]+/g, '_')
      : 'unknown'
  const now = new Date()
  const dd = String(now.getDate()).padStart(2, '0')
  const mm = String(now.getMonth() + 1).padStart(2, '0')
  const yyyy = String(now.getFullYear())
  return `${taskCode}_test_case_${dd}_${mm}_${yyyy}`
}

const legacyDownload = (filename, blob) => {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

/**
 * Lưu file: ưu tiên Save dialog (Chrome/Edge).
 * Chỉ báo thành công sau khi user chọn chỗ lưu & ghi xong.
 * Hủy dialog → không báo success.
 */
const saveBlobFile = async (filename, blob, types) => {
  if (typeof window.showSaveFilePicker === 'function') {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: filename,
        types,
      })
      const writable = await handle.createWritable()
      await writable.write(blob)
      await writable.close()
      ElMessage.success(`Download thành công: ${handle.name || filename}`)
      return
    } catch (err) {
      // User bấm Cancel / Esc
      if (err?.name === 'AbortError') return
      // API lỗi → fallback
      console.warn('showSaveFilePicker failed, fallback:', err)
    }
  }

  // Browser không hỗ trợ / fallback: không thể biết lúc nào user chọn xong
  legacyDownload(filename, blob)
  ElMessage.info(`Đã bắt đầu tải xuống: ${filename}`)
}

const exportJson = async () => {
  if (!canExport.value) {
    ElMessage.warning('Chưa có test case để tải xuống')
    return
  }
  const filename = `${buildExportBasename()}.json`
  const blob = new Blob([JSON.stringify(filteredCases.value, null, 2)], {
    type: 'application/json',
  })
  await saveBlobFile(filename, blob, [
    {
      description: 'JSON',
      accept: { 'application/json': ['.json'] },
    },
  ])
}

const exportCsv = async () => {
  if (!canExport.value) {
    ElMessage.warning('Chưa có test case để tải xuống')
    return
  }
  const header = ['ID', 'Title', 'Module', 'Priority', 'ExpectedResult', 'Steps']
    .map(csvEscape)
    .join(',')

  const rows = filteredCases.value.map((r) => {
    const caseSteps = Array.isArray(r.steps)
      ? r.steps.join(' | ')
      : r.stepsText || r.steps || ''

    return [
      r.id,
      r.title,
      r.module,
      r.priority,
      r.expectedResult,
      caseSteps,
    ]
      .map(csvEscape)
      .join(',')
  })

  const filename = `${buildExportBasename()}.csv`
  // BOM \uFEFF giúp Excel (Windows) nhận UTF-8 / tiếng Việt
  const blob = new Blob([`\uFEFF${[header, ...rows].join('\r\n')}`], {
    type: 'text/csv;charset=utf-8;',
  })
  await saveBlobFile(filename, blob, [
    {
      description: 'CSV',
      accept: { 'text/csv': ['.csv'] },
    },
  ])
}

const exportXlsx = async () => {
  if (!canExport.value) {
    ElMessage.warning('Chưa có test case để tải xuống')
    return
  }

  const rows = filteredCases.value.map((r) => {
    const caseSteps = Array.isArray(r.steps)
      ? r.steps.join('\n')
      : String(r.stepsText || r.steps || '')
    return {
      ID: r.id ?? '',
      Title: r.title ?? '',
      Module: r.module ?? '',
      Priority: r.priority ?? '',
      ExpectedResult: r.expectedResult ?? '',
      Steps: caseSteps,
    }
  })

  const sheet = XLSX.utils.json_to_sheet(rows)
  sheet['!cols'] = [
    { wch: 12 },
    { wch: 40 },
    { wch: 18 },
    { wch: 10 },
    { wch: 40 },
    { wch: 50 },
  ]

  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, 'Test Cases')

  const buffer = XLSX.write(book, { bookType: 'xlsx', type: 'array' })
  const filename = `${buildExportBasename()}.xlsx`
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })

  await saveBlobFile(filename, blob, [
    {
      description: 'Excel',
      accept: {
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': [
          '.xlsx',
        ],
      },
    },
  ])
}
</script>

<template>
  <section class="panel cases-panel">
    <div class="panel-head">
      <span>Test Cases</span>
      <span class="muted">{{ filteredCases.length }} items</span>
    </div>

    <div class="cases-toolbar">
      <el-input
        v-model="search"
        clearable
        placeholder="Search…"
        class="search"
      >
        <template #prefix>
          <el-icon><Search /></el-icon>
        </template>
      </el-input>
      <el-select
        v-model="priorityFilter"
        placeholder="Priority"
        class="priority"
      >
        <el-option label="All" value="all" />
        <el-option label="P1" value="P1" />
        <el-option label="P2" value="P2" />
        <el-option label="P3" value="P3" />
      </el-select>
      <el-button
        :disabled="!canExport"
        title="Export CSV"
        @click="exportCsv"
      >
        <el-icon><Download /></el-icon>
        CSV
      </el-button>
      <el-button
        :disabled="!canExport"
        title="Export Excel (.xlsx)"
        @click="exportXlsx"
      >
        <el-icon><Download /></el-icon>
        XLSX
      </el-button>
      <el-button
        :disabled="!canExport"
        title="Export JSON"
        @click="exportJson"
      >
        <el-icon><Document /></el-icon>
        JSON
      </el-button>
    </div>

    <div class="table-wrap">
      <el-table
        :data="filteredCases"
        height="100%"
        class="cases-table"
        empty-text="Chưa có test case — chạy Phân tích Task"
        @row-click="handleRowClick"
      >
        <el-table-column prop="id" width="88" fixed>
          <template #header>
            <el-tooltip
              effect="dark"
              placement="top"
              :show-after="200"
              popper-class="tc-col-tip"
              :content="COLUMN_HEADERS.id.tip"
            >
              <span class="col-header">
                {{ COLUMN_HEADERS.id.label }}
              </span>
            </el-tooltip>
          </template>
        </el-table-column>

        <el-table-column prop="title" min-width="180" class-name="is-truncate">
          <template #header>
            <el-tooltip
              effect="dark"
              placement="top"
              :show-after="200"
              popper-class="tc-col-tip"
              :content="COLUMN_HEADERS.title.tip"
            >
              <span class="col-header">
                {{ COLUMN_HEADERS.title.label }}
              </span>
            </el-tooltip>
          </template>
          <template #default="{ row }">
            <span class="cell-truncate">{{ row.title }}</span>
          </template>
        </el-table-column>

        <el-table-column prop="module" width="110">
          <template #header>
            <el-tooltip
              effect="dark"
              placement="top"
              :show-after="200"
              popper-class="tc-col-tip"
              :content="COLUMN_HEADERS.module.tip"
            >
              <span class="col-header">
                {{ COLUMN_HEADERS.module.label }}
              </span>
            </el-tooltip>
          </template>
        </el-table-column>

        <el-table-column prop="priority" width="110">
          <template #header>
            <el-tooltip
              effect="dark"
              placement="top"
              :show-after="200"
              popper-class="tc-col-tip"
              :content="COLUMN_HEADERS.priority.tip"
            >
              <span class="col-header">
                {{ COLUMN_HEADERS.priority.label }}
              </span>
            </el-tooltip>
          </template>
          <template #default="{ row }">
            <el-tag size="small" :type="priorityTagType(row.priority)" effect="dark">
              {{ row.priority }}
            </el-tag>
          </template>
        </el-table-column>

        <el-table-column prop="stepsText" min-width="200" class-name="is-truncate">
          <template #header>
            <el-tooltip
              effect="dark"
              placement="top"
              :show-after="200"
              popper-class="tc-col-tip"
              :content="COLUMN_HEADERS.steps.tip"
            >
              <span class="col-header">
                {{ COLUMN_HEADERS.steps.label }}
              </span>
            </el-tooltip>
          </template>
          <template #default="{ row }">
            <span class="cell-truncate">{{ row.stepsText }}</span>
          </template>
        </el-table-column>

        <el-table-column prop="expectedResult" min-width="190" class-name="is-truncate">
          <template #header>
            <el-tooltip
              effect="dark"
              placement="top"
              :show-after="200"
              popper-class="tc-col-tip"
              :content="COLUMN_HEADERS.expected.tip"
            >
              <span class="col-header">
                {{ COLUMN_HEADERS.expected.label }}
              </span>
            </el-tooltip>
          </template>
          <template #default="{ row }">
            <span class="cell-truncate">{{ row.expectedResult }}</span>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <el-dialog
      v-model="isDetailModalVisible"
      class="tc-detail-dialog"
      width="700px"
      align-center
      destroy-on-close
      :title="detailTitle"
      @closed="selectedCase = null"
    >
      <template v-if="selectedCase">
        <div class="tc-detail-meta">
          <el-tag
            size="small"
            effect="dark"
            :type="priorityTagType(selectedCase.priority)"
          >
            {{ selectedCase.priority || 'P2' }}
          </el-tag>
          <el-tag size="small" effect="plain" type="info">
            {{ selectedCase.module || 'General' }}
          </el-tag>
          <el-tag size="small" effect="dark" :type="statusTagType(detailStatus)">
            {{ detailStatus }}
          </el-tag>
        </div>

        <div class="tc-detail-body">
          <section class="tc-section">
            <h4 class="tc-section-title">📝 Test Steps (Các bước thực hiện)</h4>
            <ol v-if="detailSteps.length" class="tc-steps">
              <li v-for="(step, idx) in detailSteps" :key="idx" class="tc-step-card">
                <span class="tc-step-badge">Step {{ idx + 1 }}</span>
                <p class="tc-step-text">{{ step }}</p>
              </li>
            </ol>
            <p v-else class="tc-empty">Chưa có steps.</p>
          </section>

          <section class="tc-section">
            <h4 class="tc-section-title">🎯 Expected Result (Kết quả mong đợi)</h4>
            <div class="tc-expected">
              {{ selectedCase.expectedResult || '—' }}
            </div>
          </section>
        </div>
      </template>

      <template #footer>
        <div class="tc-detail-footer">
          <el-button @click="copyMarkdown">📋 Copy Markdown</el-button>
          <el-button type="primary" @click="closeDetail">Close</el-button>
        </div>
      </template>
    </el-dialog>
  </section>
</template>

<style scoped>
.panel {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--ws-panel);
  border: 1px solid var(--ws-border);
  border-radius: 12px;
  overflow: hidden;
}

.cases-panel {
  --tc-row-hover: color-mix(in srgb, var(--ws-accent) 28%, var(--ws-panel));
  width: 100%;
  height: 100%;
  min-width: 0;
}

.panel-head {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 14px;
  border-bottom: 1px solid var(--ws-border);
  font-weight: 600;
  font-size: 13px;
}

.muted {
  color: var(--ws-muted);
  font-weight: 500;
  font-size: 12px;
}

.cases-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--ws-border);
}

/* Element Plus mặc định margin giữa button — phá flex gap */
.cases-toolbar :deep(.el-button) {
  margin: 0;
}

.cases-toolbar :deep(.el-button + .el-button) {
  margin-left: 0;
}

.search {
  flex: 1 1 160px;
  min-width: 140px;
}

.priority {
  width: 120px;
  flex: 0 0 auto;
}

.table-wrap {
  flex: 1;
  min-height: 0;
  min-width: 0;
  overflow: auto;
  padding: 0 0 8px;
}

.cases-panel :deep(.el-table) {
  background: transparent;
  --el-table-bg-color: transparent;
  --el-table-tr-bg-color: transparent;
  --el-table-header-bg-color: var(--ws-panel-2);
  --el-table-row-hover-bg-color: var(--tc-row-hover);
}

.cases-panel :deep(.el-table .el-table__body tr) {
  cursor: pointer;
}

.cases-panel :deep(.el-table .el-table__body td.el-table__cell) {
  background-color: var(--ws-panel) !important;
  transition: background-color 0.15s ease;
}

.cases-panel :deep(.el-table .el-table__body tr:hover > td.el-table__cell),
.cases-panel :deep(.el-table .el-table__body tr:hover > td.el-table-fixed-column--left),
.cases-panel :deep(.el-table .el-table__body tr.hover-row > td.el-table__cell) {
  background-color: var(--tc-row-hover) !important;
}

.cases-panel :deep(.el-table .el-table__header th.el-table__cell) {
  background-color: var(--ws-panel-2) !important;
}

.cases-panel :deep(.el-table__inner-wrapper::before) {
  display: none;
}

.cell-truncate {
  display: block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cases-panel :deep(td.is-truncate .cell) {
  overflow: hidden;
}

.col-header {
  display: inline-flex;
  align-items: center;
  max-width: 100%;
  cursor: help;
  font-weight: 600;
  line-height: 1.25;
  white-space: normal;
}

.tc-detail-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 16px;
}

.tc-detail-body {
  max-height: calc(85vh - 180px);
  overflow: auto;
  padding-right: 4px;
}

.tc-section + .tc-section {
  margin-top: 18px;
}

.tc-section-title {
  margin: 0 0 10px;
  font-size: 13px;
  font-weight: 650;
  color: var(--ws-text, #e2e8f0);
}

.tc-steps {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.tc-step-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border: 1px solid var(--ws-border, #1e293b);
  border-radius: 10px;
  background: var(--ws-panel-2, #0e1522);
}

.tc-step-badge {
  display: inline-flex;
  width: fit-content;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 650;
  letter-spacing: 0.02em;
  color: #93c5fd;
  background: color-mix(in srgb, var(--ws-accent, #3b82f6) 22%, transparent);
}

.tc-step-text {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: var(--ws-text, #e2e8f0);
  white-space: pre-wrap;
  word-break: break-word;
}

.tc-expected {
  padding: 12px 14px;
  border-radius: 10px;
  border: 1px solid color-mix(in srgb, #34d399 35%, #1e293b);
  background:
    linear-gradient(
      135deg,
      color-mix(in srgb, #3b82f6 12%, #020617),
      color-mix(in srgb, #34d399 10%, #020617)
    );
  color: var(--ws-text, #e2e8f0);
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}

.tc-empty {
  margin: 0;
  color: var(--ws-muted, #94a3b8);
  font-size: 13px;
}

.tc-detail-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  flex-wrap: wrap;
}
</style>

<style>
.tc-col-tip.el-popper {
  max-width: 280px;
  padding: 8px 10px;
  font-size: 12px;
  line-height: 1.45;
  border: 1px solid #1e293b;
  background: #0b1220 !important;
  color: #e2e8f0 !important;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45);
}

.tc-col-tip.el-popper .el-popper__arrow::before {
  background: #0b1220 !important;
  border: 1px solid #1e293b;
}

.tc-detail-dialog.el-dialog {
  max-width: calc(100vw - 32px);
  background: var(--ws-panel, #121826);
  border: 1px solid var(--ws-border, #1e293b);
  border-radius: 14px;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
}

.tc-detail-dialog .el-dialog__header {
  padding: 16px 18px 8px;
  margin-right: 0;
}

.tc-detail-dialog .el-dialog__title {
  font-size: 15px;
  font-weight: 700;
  line-height: 1.35;
  color: var(--ws-text, #e2e8f0);
}

.tc-detail-dialog .el-dialog__body {
  padding: 8px 18px 12px;
  color: var(--ws-text, #e2e8f0);
}

.tc-detail-dialog .el-dialog__footer {
  padding: 10px 18px 16px;
  border-top: 1px solid var(--ws-border, #1e293b);
}
</style>
