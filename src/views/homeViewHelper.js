import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  fetchGitLabIssue,
  getCachedTaskIfExists,
  getSavedTasks,
  getTaskById,
  getGitlabTasksDir,
  deleteSavedTask,
  parseGitLabIssueRef,
  updateTask,
  createLocalTask,
  mergeTaskCommentsIntoDescription,
} from '../services/gitlabService'
import { analyzeWithMultiTurn, generateTestCases, implementTaskChanges, applyPendingPatches, proposeTaskChanges, reviseTaskPlan, runFreeformAgentChat, endChatAgentSession } from '../services/aiAgentService'
import { getSettings, hasValidKeys } from '../services/configService'
import { ensureProjectIndex } from '../services/projectIndexService'

export const THEME_KEY = 'hr-nexus-theme'
/** Chỉ ghi khi user đã drag-drop đổi vị trí cột. */
export const COLUMNS_KEY = 'hr-orbit-column-order'
export const COLUMN_WIDTHS_KEY = 'hr-nexus-column-widths'
export const LOCAL_PROJECT_KEY = 'hr-orbit-local-project-path'
/** Mặc định khi chưa có drag-drop trong localStorage. */
export const DEFAULT_COLUMN_ORDER = ['chat', 'task']
export const DEFAULT_COLUMN_WIDTHS = {
  chat: 1.45,
  task: 1.05,
  cases: 1.2,
  tasks: 1.15,
}
export const MIN_COL_WIDTH = 280
export const COLUMN_LABELS = {
  task: 'Task Info',
  chat: 'Agent Chat',
  cases: 'Test Cases',
  tasks: 'Tasks',
}
export const CASES_PANEL_KEY = 'hr-orbit-cases-panel-open'
export const TASKS_PANEL_KEY = 'hr-orbit-tasks-panel-open'
export const CHAT_LOGS_SPLIT_KEY = 'hr-orbit-chat-logs-split'

export const PIPELINE_STEPS = [
  { title: 'Fetch Issue', description: 'GitLab REST API' },
  { title: 'Parse Spec', description: 'analyzeWithMultiTurn() + codebase' },
  { title: 'Review Plan', description: 'Overview chỉnh sửa · Accept' },
  { title: 'Implement', description: 'AI code + Node write-files' },
  { title: 'Generate', description: 'generateTestCases() · manual' },
]

export function nowTime() {
  return new Date().toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function nowTimeSeconds() {
  return new Date().toTimeString().slice(0, 8)
}

export function formatCachedAt(iso) {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return iso
  }
}

export function formatSteps(caseSteps) {
  if (typeof caseSteps === 'string' && caseSteps.trim()) return caseSteps
  if (!Array.isArray(caseSteps) || !caseSteps.length) return '—'
  return caseSteps.map((s, i) => `${i + 1}. ${s}`).join('\n')
}

export function formatQuestionsMessage(questions) {
  const list = questions.map((q, i) => `${i + 1}. ${q}`).join('\n')
  return (
    `Issue còn điểm **chưa rõ**. Vui lòng trả lời các câu hỏi sau trong Chat:\n\n${list}\n\n` +
    '_Gõ câu trả lời (có thể trả lời tất cả trong một tin nhắn) rồi Enter._'
  )
}

export function readStoredColumnOrder() {
  try {
    const raw = localStorage.getItem(COLUMNS_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return null

    // Bỏ pipeline; cases không nằm trong order kéo thả chính
    const cleaned = parsed.filter((id) => id === 'task' || id === 'chat')
    if (
      cleaned.length === DEFAULT_COLUMN_ORDER.length &&
      DEFAULT_COLUMN_ORDER.every((id) => cleaned.includes(id))
    ) {
      return cleaned
    }
  } catch {
    /* ignore */
  }
  return null
}

export function persistColumnOrder(order) {
  if (
    Array.isArray(order) &&
    order.length === DEFAULT_COLUMN_ORDER.length &&
    DEFAULT_COLUMN_ORDER.every((id) => order.includes(id))
  ) {
    localStorage.setItem(COLUMNS_KEY, JSON.stringify(order))
  }
}

/** Thứ tự cột: localStorage (đã drag-drop) hoặc mặc định. */
export function resolveColumnOrder() {
  return readStoredColumnOrder() || [...DEFAULT_COLUMN_ORDER]
}

export function readStoredColumnWidths() {
  try {
    const raw = localStorage.getItem(COLUMN_WIDTHS_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null

    const next = { ...DEFAULT_COLUMN_WIDTHS }
    let hasAny = false
    for (const id of Object.keys(DEFAULT_COLUMN_WIDTHS)) {
      if (typeof parsed[id] === 'number' && parsed[id] > 0) {
        next[id] = parsed[id]
        hasAny = true
      }
    }
    return hasAny ? next : null
  } catch {
    /* ignore */
  }
  return null
}

export function persistColumnWidths(widths) {
  localStorage.setItem(COLUMN_WIDTHS_KEY, JSON.stringify(widths))
}

export function captureColRects(rootEl) {
  const map = new Map()
  if (!rootEl) return map
  rootEl.querySelectorAll('[data-col-id]').forEach((el) => {
    map.set(el.getAttribute('data-col-id'), el.getBoundingClientRect())
  })
  return map
}

export function playColumnFlip(rootEl, firstRects) {
  if (!rootEl || !firstRects?.size) return
  const reduceMotion = window.matchMedia?.(
    '(prefers-reduced-motion: reduce)'
  )?.matches
  if (reduceMotion) return

  rootEl.querySelectorAll('[data-col-id]').forEach((el) => {
    const id = el.getAttribute('data-col-id')
    const first = firstRects.get(id)
    if (!first) return
    const last = el.getBoundingClientRect()
    const dx = first.left - last.left
    if (Math.abs(dx) < 1) return

    el.style.transition = 'none'
    el.style.transform = `translate3d(${dx}px, 0, 0)`
    void el.offsetWidth
    el.style.transition = 'transform 360ms cubic-bezier(0.22, 1, 0.36, 1)'
    el.style.transform = 'translate3d(0, 0, 0)'

    const cleanup = (e) => {
      if (e.propertyName && e.propertyName !== 'transform') return
      el.style.transition = ''
      el.style.transform = ''
      el.removeEventListener('transitionend', cleanup)
    }
    el.addEventListener('transitionend', cleanup)
  })
}

export function computeNextColumnOrder(currentOrder, fromId, targetId, side = 'before') {
  if (!fromId || !targetId || fromId === targetId) return null
  const next = [...currentOrder]
  const fromIdx = next.indexOf(fromId)
  if (fromIdx < 0 || next.indexOf(targetId) < 0) return null

  next.splice(fromIdx, 1)
  let insertIdx = next.indexOf(targetId)
  if (insertIdx < 0) return null
  if (side === 'after') insertIdx += 1
  next.splice(insertIdx, 0, fromId)

  if (next.every((id, i) => id === currentOrder[i])) return null
  return next
}

/**
 * Composable — toàn bộ state + handlers cho HomeView.
 */
export function useHomeView() {
  const isDark = ref(true)
  const settingsVisible = ref(false)
  const cursorReady = ref(false)
  const gitlabReady = ref(false)

  const columnOrder = ref(resolveColumnOrder())
  const columnWidths = ref({
    ...(readStoredColumnWidths() || DEFAULT_COLUMN_WIDTHS),
  })
  const dragColId = ref(null)
  const dropTargetId = ref(null)
  const dropSide = ref(null)
  const wsBodyRef = ref(null)
  const isColumnDragging = ref(false)
  const isResizing = ref(false)
  let dragGhostEl = null
  let resizeState = null
  let removeResizeListeners = null

  /** Left bar: mở cột Test Cases */
  const casesPanelOpen = ref(
    typeof localStorage !== 'undefined' &&
      localStorage.getItem(CASES_PANEL_KEY) === '1'
  )
  /** Left bar: mở cột Tasks (danh sách cache) */
  const tasksPanelOpen = ref(
    typeof localStorage !== 'undefined' &&
      localStorage.getItem(TASKS_PANEL_KEY) === '1' &&
      localStorage.getItem(CASES_PANEL_KEY) !== '1'
  )
  /** Tỷ lệ chiều cao chat trong stack chat+logs (0.4–0.8) */
  const chatLogsSplit = ref((() => {
    try {
      const n = Number(localStorage.getItem(CHAT_LOGS_SPLIT_KEY))
      if (Number.isFinite(n) && n >= 0.35 && n <= 0.85) return n
    } catch {
      /* ignore */
    }
    return 0.62
  })())
  let chatLogsResizeState = null
  let removeChatLogsResizeListeners = null

  const savedTasks = ref([])
  const tasksLoading = ref(false)
  const taskSearch = ref('')
  const detailVisible = ref(false)
  const detailTaskId = ref(null)
  const activeTask = ref(null)

  const reviewTask = ref(null)
  const reviewSaving = ref(false)
  const fetchLoading = ref(false)
  const changePlan = ref(null)
  const changePlanApplying = ref(false)
  /** Diff preview trước khi ghi file */
  const pendingDiffs = ref([])
  const pendingPatches = ref(null)
  const issueUrl = ref('')
  const localProjectPath = ref('')
  const projectTreeLoading = ref(false)
  const projectDrawerOpen = ref(false)
  /** Tăng để remount el-tree lazy khi Refresh / đổi project */
  const projectTreeKey = ref(0)
  const status = ref('idle')
  /** Tăng mỗi lần bắt đầu / hủy phân tích — bỏ kết quả muộn sau khi Dừng */
  const analysisRunId = ref(0)
  const chatInput = ref('')
  const issueData = ref(null)
  const pendingQuestions = ref([])
  const clarificationAnswers = ref([])

  const CHAT_WELCOME =
    'Xin chào! **Agent Chat** luôn dùng được (hỏi agent tự do).\n**Analysis** trên Task Info cần đủ **title + description** + **Project Local**.\n**Fetch** (header) = lấy task GitLab → Task Info.'

  const messages = ref([
    {
      id: 1,
      role: 'assistant',
      time: nowTime(),
      content: CHAT_WELCOME,
    },
  ])

  const activeStep = ref(-1)
  const steps = PIPELINE_STEPS
  const logs = ref([
    {
      id: 1,
      level: 'info',
      time: nowTimeSeconds(),
      text: 'Agent boot · workspace ready',
    },
  ])
  const testCases = ref([])

  const aiSource = ref(null)
  const aiMockReason = ref('')
  const aiSourceFlags = ref({ analyze: null, generate: null })

  const baseColumnOrder = computed(() => {
    const base = columnOrder.value.filter((id) => id === 'task' || id === 'chat')
    return base.length === 2 ? base : [...DEFAULT_COLUMN_ORDER]
  })

  /** Chỉ Agent + Task — Test Cases nằm rail riêng ngoài grid */
  const visibleColumnOrder = computed(() => baseColumnOrder.value)

  const gridTemplateColumns = computed(() =>
    visibleColumnOrder.value
      .map((id) => `minmax(0, ${columnWidths.value[id] ?? 1}fr)`)
      .join(' ')
  )

  const closedRailStyle = () => ({
    flex: '0 0 0px',
    width: '0px',
    minWidth: '0px',
    marginRight: '0px',
    opacity: '0',
    pointerEvents: 'none',
  })

  const openRailStyle = (fr) => ({
    flex: `${fr} 1 0`,
    minWidth: '0px',
    marginRight: '12px',
    opacity: '1',
    pointerEvents: 'auto',
  })

  const tasksRailStyle = computed(() => {
    if (!tasksPanelOpen.value) return closedRailStyle()
    return openRailStyle(columnWidths.value.tasks ?? 1.15)
  })

  const casesRailStyle = computed(() => {
    if (!casesPanelOpen.value) return closedRailStyle()
    return openRailStyle(columnWidths.value.cases ?? 1.2)
  })

  const mainColsStyle = computed(() => {
    const chatFr = columnWidths.value.chat ?? 1.45
    const taskFr = columnWidths.value.task ?? 1.05
    return {
      flex: `${chatFr + taskFr} 1 0`,
      minWidth: '0px',
    }
  })

  const chatLogsStackStyle = computed(() => ({
    gridTemplateRows: `minmax(0, ${chatLogsSplit.value}fr) 5px minmax(100px, ${
      1 - chatLogsSplit.value
    }fr)`,
  }))

  const persistSidePanels = () => {
    try {
      localStorage.setItem(CASES_PANEL_KEY, casesPanelOpen.value ? '1' : '0')
      localStorage.setItem(TASKS_PANEL_KEY, tasksPanelOpen.value ? '1' : '0')
    } catch {
      /* ignore */
    }
  }

  const closeAllSidePanels = () => {
    casesPanelOpen.value = false
    tasksPanelOpen.value = false
  }

  /** Left bar: chỉ 1 panel mở tại một thời điểm */
  const toggleCasesPanel = () => {
    if (casesPanelOpen.value) {
      casesPanelOpen.value = false
    } else {
      closeAllSidePanels()
      casesPanelOpen.value = true
    }
    persistSidePanels()
  }

  const toggleTasksPanel = () => {
    if (tasksPanelOpen.value) {
      tasksPanelOpen.value = false
    } else {
      closeAllSidePanels()
      tasksPanelOpen.value = true
      void loadSavedTasks()
    }
    persistSidePanels()
  }

  const statusMeta = computed(() => {
    const map = {
      idle: { label: 'Idle', type: 'info' },
      analyzing: { label: 'Analyzing', type: 'warning' },
      awaiting: { label: 'Need Clarification', type: 'warning' },
      ready: { label: 'Ready · Plan', type: 'success' },
      planning: { label: 'Proposing Plan', type: 'warning' },
      plan_review: { label: 'Review Plan', type: 'warning' },
      diff_review: { label: 'Review Diff', type: 'warning' },
      implementing: { label: 'Implementing', type: 'warning' },
      implemented: { label: 'Code Applied', type: 'success' },
      generating: { label: 'Generating TC', type: 'warning' },
      done: { label: 'Done', type: 'success' },
      error: { label: 'Error', type: 'danger' },
    }
    return map[status.value]
  })

  const isBusy = computed(
    () =>
      status.value === 'analyzing' ||
      status.value === 'planning' ||
      status.value === 'implementing' ||
      status.value === 'generating' ||
      fetchLoading.value ||
      changePlanApplying.value
  )

  /** Chỉ true khi đang phân tích AI — dùng hiện nút Dừng */
  const isAnalyzing = computed(() => status.value === 'analyzing')

  const hasActiveTask = computed(() => activeTask.value?.id != null)
  /** Chat khóa khi đang busy — vẫn chat được khi chưa có task */
  const chatDisabled = computed(() => isBusy.value)

  const chatActionButtons = computed(() => {
    if (status.value === 'diff_review') {
      return [
        {
          id: 'confirm-apply',
          label: '✅ Confirm Apply (ghi file)',
          type: 'primary',
        },
        {
          id: 'reject-diff',
          label: 'Hủy diff · về plan',
          type: 'default',
        },
      ]
    }
    if (status.value === 'plan_review') {
      return [
        {
          id: 'accept-plan',
          label: '👁 Preview Diff',
          type: 'primary',
        },
        {
          id: 'reject-plan',
          label: 'Làm lại plan',
          type: 'default',
        },
      ]
    }
    if (status.value === 'implemented') {
      return [
        {
          id: 'generate-tests',
          label: '🧪 Sinh test cases',
          type: 'success',
        },
      ]
    }
    return []
  })

  const quickPrompts = computed(() => {
    if (status.value === 'awaiting' && pendingQuestions.value.length) {
      return ['Skip clarification & soạn plan']
    }
    if (status.value === 'diff_review') {
      return ['Confirm Apply (ghi file)', 'Hủy diff']
    }
    if (status.value === 'plan_review') {
      return ['Preview Diff', 'Làm lại plan']
    }
    if (status.value === 'implemented') {
      return ['Sinh test cases']
    }
    if (!hasActiveTask.value) {
      return []
    }
    return [
      'Tóm tắt issue này',
      'Liệt lại câu hỏi clarification',
    ]
  })

  const chatPlaceholder = computed(() => {
    if (status.value === 'awaiting') {
      return 'Trả lời các câu hỏi clarification ở trên…'
    }
    if (status.value === 'diff_review') {
      return 'Xem diff trên chat — Confirm Apply để ghi file, hoặc Hủy…'
    }
    if (status.value === 'plan_review') {
      return 'Chat để chỉnh plan nếu sai, hoặc Preview Diff…'
    }
    if (status.value === 'implemented') {
      return 'Code đã ghi — bấm Sinh test cases khi bạn sẵn sàng…'
    }
    if (!hasActiveTask.value) {
      return 'Chat với agent… Analysis cần task trên Task Info + Project Local'
    }
    return 'Nhập prompt hoặc trả lời agent…'
  })

  const filteredSavedTasks = computed(() => {
    const q = taskSearch.value.trim().toLowerCase()
    if (!q) return savedTasks.value
    return savedTasks.value.filter(
      (t) =>
        String(t.id).toLowerCase().includes(q) ||
        String(t.title || '').toLowerCase().includes(q)
    )
  })

  const applyTheme = (dark) => {
    document.documentElement.classList.toggle('dark', dark)
  }

  const toggleTheme = () => {
    isDark.value = !isDark.value
  }

  const pushLog = (level, text) => {
    logs.value.push({
      id: Date.now() + Math.random(),
      level,
      time: nowTimeSeconds(),
      text,
    })
  }

  /**
   * @param {object} summary ensureProjectIndex API response
   */
  const pushIndexLog = (summary = {}) => {
    if (!summary || typeof summary !== 'object') return
    const reason = summary.reason || 'manual'
    const n = summary.fileCount ?? summary.filesSeen ?? '?'
    const a = summary.filesAdded ?? 0
    const u = summary.filesUpdated ?? 0
    const r = summary.filesRemoved ?? 0
    const ms = summary.durationMs ?? '?'
    const headRaw = summary.gitHeadAfter || summary.gitHead || ''
    const short = headRaw ? String(headRaw).slice(0, 8) : 'n/a'
    const level = summary.ok === false || summary.status === 'error' ? 'warn' : 'ok'
    pushLog(
      level,
      `Index · ${reason} · files=${n} +${a}/~${u}/-${r} · ${ms}ms · head=${short}`
    )
  }

  /**
   * Log live cho agent · logs — AI đang render + Node thực thi tool.
   * @param {string} scope e.g. Analyze | Plan | Impl | Chat
   * @param {object} info onTurn payload từ aiAgentService
   */
  const logAgentTurn = (scope, info = {}) => {
    const turn = info.turn != null ? `T${info.turn}` : ''
    const max = info.maxTurns != null ? `/${info.maxTurns}` : ''
    const tag = [scope, turn && `${turn}${max}`].filter(Boolean).join(' · ')

    const shortList = (items, lim = 4) => {
      const arr = (items || []).map((x) =>
        typeof x === 'string' ? x : x?.path || x?.file || JSON.stringify(x)
      )
      if (!arr.length) return '(empty)'
      const head = arr.slice(0, lim).join(', ')
      return arr.length > lim ? `${head} …(+${arr.length - lim})` : head
    }

    switch (info.phase) {
      case 'ai_request':
        pushLog('ai', `${tag} · AI rendering… chờ Cursor`)
        break
      case 'ai_response': {
        const action =
          info.parsed?.action ||
          info.parsed?.status ||
          (Array.isArray(info.parsed?.pipeline) ? 'PIPELINE' : null) ||
          'json'
        pushLog('ai', `${tag} · AI replied · ${String(action).toUpperCase()}`)
        break
      }
      case 'get_outline':
        pushLog(
          'node',
          `${tag} · Node GET_OUTLINE · ${shortList(info.files)}`
        )
        break
      case 'node_outline_done':
        pushLog(
          'node',
          `${tag} · Node outline OK · ${shortList(info.files)}`
        )
        break
      case 'read_snippet':
        pushLog(
          'node',
          `${tag} · Node READ_SNIPPET · ${shortList(
            (info.snippets || []).map(
              (s) => `${s.path}#${s.startLine}-${s.endLine}`
            )
          )}`
        )
        break
      case 'node_read_done':
        pushLog(
          'node',
          `${tag} · Node read OK · ${shortList(info.files || info.snippets)}`
        )
        break
      case 'read_files':
        pushLog(
          'node',
          `${tag} · Node READ_FILES · ${shortList(info.files)}`
        )
        break
      case 'write_files':
        pushLog(
          'node',
          `${tag} · Node WRITE_FILES · ${shortList(info.files)}`
        )
        break
      case 'apply_edits':
        pushLog(
          'node',
          `${tag} · Node APPLY_EDITS · ${shortList(info.files)}`
        )
        break
      case 'node_write_done':
        pushLog(
          'ok',
          `${tag} · Node wrote · ${shortList(info.files || info.written)}`
        )
        break
      case 'node_apply_done':
        pushLog(
          info.errors?.length ? 'warn' : 'ok',
          `${tag} · Node S&R · ${shortList(info.files || info.written)}${
            info.errors?.length
              ? ` · ${info.errors.length} error(s)`
              : ''
          }`
        )
        break
      case 'scan_tree':
        pushLog(
          'node',
          `${tag} · Node scan tree · ${info.detail || shortList(info.files)}`
        )
        break
      default:
        if (info.phase) {
          pushLog('info', `${tag} · ${info.phase}`)
        }
    }
  }

  const pushMessage = (role, content, extra = {}) => {
    messages.value.push({
      id: Date.now() + Math.random(),
      role,
      time: nowTime(),
      content,
      ...extra,
    })
  }

  /**
   * Stream JSON từ Cursor → chỉ lấy text người dùng thấy (không flash object).
   * @param {string} raw
   * @returns {{ display: string, streaming: boolean }}
   */
  const extractStreamingChatDisplay = (raw) => {
    const s = String(raw || '').trim()
    if (!s) return { display: '', streaming: true }

    // Tool / action — chưa phải câu trả lời
    try {
      const j = JSON.parse(s)
      if (typeof j?.message === 'string') {
        return { display: j.message, streaming: false }
      }
      if (j?.action) {
        return { display: 'Đang xử lý…', streaming: true }
      }
      if (j?.status === 'ERROR' && j?.message) {
        return { display: String(j.message), streaming: false }
      }
    } catch {
      /* partial JSON */
    }

    // Lấy dần nội dung trong "message": ".... (có thể chưa đóng ngoặc)
    const key = '"message"'
    const keyPos = s.indexOf(key)
    if (keyPos === -1) {
      // Đang build wrapper JSON → giữ typing, không hiện raw
      if (s.startsWith('{') || s.startsWith('[') || s.startsWith('`')) {
        return { display: '', streaming: true }
      }
      // Plain text hiếm
      return { display: s, streaming: true }
    }

    const afterKey = s.slice(keyPos + key.length)
    const open = afterKey.match(/^\s*:\s*"/)
    if (!open) return { display: '', streaming: true }

    let i = keyPos + key.length + open[0].length
    let out = ''
    let closed = false
    while (i < s.length) {
      const ch = s[i]
      if (ch === '\\' && i + 1 < s.length) {
        const n = s[i + 1]
        const map = { n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\', '/': '/' }
        out += map[n] !== undefined ? map[n] : n
        i += 2
        continue
      }
      if (ch === '"') {
        closed = true
        break
      }
      out += ch
      i += 1
    }
    return { display: out, streaming: !closed }
  }

  const markAiSource = (phase, source, reason = '') => {
    aiSourceFlags.value = { ...aiSourceFlags.value, [phase]: source }
    const { analyze, generate } = aiSourceFlags.value
    const sources = [analyze, generate].filter(Boolean)
    if (sources.includes('mock') && sources.includes('live')) {
      aiSource.value = 'mixed'
    } else if (sources.includes('mock')) {
      aiSource.value = 'mock'
    } else if (sources.includes('live')) {
      aiSource.value = 'live'
    } else {
      aiSource.value = null
    }
    if (source === 'mock' && reason) {
      aiMockReason.value = reason
    }
  }

  const resetAiSource = () => {
    aiSource.value = null
    aiMockReason.value = ''
    aiSourceFlags.value = { analyze: null, generate: null }
  }

  const cleanupDragGhost = () => {
    if (dragGhostEl?.parentNode) dragGhostEl.parentNode.removeChild(dragGhostEl)
    dragGhostEl = null
  }

  const stopColumnResize = () => {
    if (removeResizeListeners) {
      removeResizeListeners()
      removeResizeListeners = null
    }
    if (resizeState) {
      persistColumnWidths(columnWidths.value)
      resizeState = null
    }
    isResizing.value = false
  }

  const onColResizeStart = (leftId, event) => {
    if (isColumnDragging.value || event.button !== 0) return
    const order = visibleColumnOrder.value
    const idx = order.indexOf(leftId)
    const rightId = order[idx + 1]
    if (!rightId) return

    event.preventDefault()
    event.stopPropagation()

    const root = wsBodyRef.value
    if (!root) return
    const leftEl = root.querySelector(`[data-col-id="${leftId}"]`)
    const rightEl = root.querySelector(`[data-col-id="${rightId}"]`)
    if (!leftEl || !rightEl) return

    const leftW = leftEl.getBoundingClientRect().width
    const rightW = rightEl.getBoundingClientRect().width
    const leftFr = columnWidths.value[leftId] ?? 1
    const rightFr = columnWidths.value[rightId] ?? 1

    resizeState = {
      leftId,
      rightId,
      startX: event.clientX,
      leftW,
      rightW,
      totalW: leftW + rightW,
      totalFr: leftFr + rightFr,
    }
    isResizing.value = true

    const onMove = (e) => {
      if (!resizeState) return
      const delta = e.clientX - resizeState.startX
      let newLeft = resizeState.leftW + delta
      let newRight = resizeState.rightW - delta

      if (newLeft < MIN_COL_WIDTH) {
        newLeft = MIN_COL_WIDTH
        newRight = resizeState.totalW - MIN_COL_WIDTH
      } else if (newRight < MIN_COL_WIDTH) {
        newRight = MIN_COL_WIDTH
        newLeft = resizeState.totalW - MIN_COL_WIDTH
      }

      const nextLeftFr =
        (newLeft / resizeState.totalW) * resizeState.totalFr
      const nextRightFr = resizeState.totalFr - nextLeftFr

      columnWidths.value = {
        ...columnWidths.value,
        [resizeState.leftId]: Math.round(nextLeftFr * 1000) / 1000,
        [resizeState.rightId]: Math.round(nextRightFr * 1000) / 1000,
      }
    }

    const onUp = () => stopColumnResize()

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    removeResizeListeners = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }

  const onCasesRailResizeStart = (event) => {
    if (!casesPanelOpen.value || isColumnDragging.value || event.button !== 0) {
      return
    }
    event.preventDefault()
    event.stopPropagation()

    const shell = event.currentTarget?.closest?.('.ws-cols-shell')
    const rail = shell?.querySelector?.('.cases-rail')
    const body = wsBodyRef.value
    if (!shell || !rail || !body) return

    const railW = rail.getBoundingClientRect().width
    const bodyW = body.getBoundingClientRect().width
    const casesFr = columnWidths.value.cases ?? 1.2
    const bodyFr =
      (columnWidths.value.chat ?? 1.45) + (columnWidths.value.task ?? 1.05)

    resizeState = {
      leftId: 'cases',
      rightId: '__body__',
      startX: event.clientX,
      leftW: railW,
      rightW: bodyW,
      totalW: railW + bodyW,
      totalFr: casesFr + bodyFr,
      bodyFr,
      chatFr: columnWidths.value.chat ?? 1.45,
      taskFr: columnWidths.value.task ?? 1.05,
    }
    isResizing.value = true

    const onMove = (e) => {
      if (!resizeState) return
      const delta = e.clientX - resizeState.startX
      let newLeft = resizeState.leftW + delta
      let newRight = resizeState.rightW - delta

      if (newLeft < MIN_COL_WIDTH) {
        newLeft = MIN_COL_WIDTH
        newRight = resizeState.totalW - MIN_COL_WIDTH
      } else if (newRight < MIN_COL_WIDTH * 2) {
        newRight = MIN_COL_WIDTH * 2
        newLeft = resizeState.totalW - newRight
      }

      const nextCasesFr =
        (newLeft / resizeState.totalW) * resizeState.totalFr
      const nextBodyFr = resizeState.totalFr - nextCasesFr
      const scale = nextBodyFr / resizeState.bodyFr

      columnWidths.value = {
        ...columnWidths.value,
        cases: Math.round(nextCasesFr * 1000) / 1000,
        chat: Math.round(resizeState.chatFr * scale * 1000) / 1000,
        task: Math.round(resizeState.taskFr * scale * 1000) / 1000,
      }
    }

    const onUp = () => stopColumnResize()
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    removeResizeListeners = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }

  const onTasksRailResizeStart = (event) => {
    if (!tasksPanelOpen.value || isColumnDragging.value || event.button !== 0) {
      return
    }
    event.preventDefault()
    event.stopPropagation()

    const shell = event.currentTarget?.closest?.('.ws-cols-shell')
    const rail = shell?.querySelector?.('.tasks-rail')
    const body = wsBodyRef.value
    if (!shell || !rail || !body) return

    const railW = rail.getBoundingClientRect().width
    const bodyW = body.getBoundingClientRect().width
    const tasksFr = columnWidths.value.tasks ?? 1.15
    const bodyFr =
      (columnWidths.value.chat ?? 1.45) + (columnWidths.value.task ?? 1.05)

    resizeState = {
      startX: event.clientX,
      leftW: railW,
      rightW: bodyW,
      totalW: railW + bodyW,
      totalFr: tasksFr + bodyFr,
      bodyFr,
      chatFr: columnWidths.value.chat ?? 1.45,
      taskFr: columnWidths.value.task ?? 1.05,
    }
    isResizing.value = true

    const onMove = (e) => {
      if (!resizeState) return
      const delta = e.clientX - resizeState.startX
      let newLeft = resizeState.leftW + delta
      let newRight = resizeState.rightW - delta

      if (newLeft < MIN_COL_WIDTH) {
        newLeft = MIN_COL_WIDTH
        newRight = resizeState.totalW - MIN_COL_WIDTH
      } else if (newRight < MIN_COL_WIDTH * 2) {
        newRight = MIN_COL_WIDTH * 2
        newLeft = resizeState.totalW - newRight
      }

      const nextTasksFr =
        (newLeft / resizeState.totalW) * resizeState.totalFr
      const nextBodyFr = resizeState.totalFr - nextTasksFr
      const scale = nextBodyFr / resizeState.bodyFr

      columnWidths.value = {
        ...columnWidths.value,
        tasks: Math.round(nextTasksFr * 1000) / 1000,
        chat: Math.round(resizeState.chatFr * scale * 1000) / 1000,
        task: Math.round(resizeState.taskFr * scale * 1000) / 1000,
      }
    }

    const onUp = () => stopColumnResize()
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    removeResizeListeners = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }

  const stopChatLogsResize = () => {
    if (removeChatLogsResizeListeners) {
      removeChatLogsResizeListeners()
      removeChatLogsResizeListeners = null
    }
    if (chatLogsResizeState) {
      try {
        localStorage.setItem(
          CHAT_LOGS_SPLIT_KEY,
          String(chatLogsSplit.value)
        )
      } catch {
        /* ignore */
      }
      chatLogsResizeState = null
    }
    isResizing.value = false
  }

  const onChatLogsResizeStart = (event) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    const stack = event.currentTarget?.parentElement
    if (!stack) return
    const height = stack.getBoundingClientRect().height
    if (height < 80) return

    chatLogsResizeState = {
      startY: event.clientY,
      startSplit: chatLogsSplit.value,
      height,
    }
    isResizing.value = true

    const onMove = (e) => {
      if (!chatLogsResizeState) return
      const delta = e.clientY - chatLogsResizeState.startY
      let next =
        chatLogsResizeState.startSplit + delta / chatLogsResizeState.height
      next = Math.min(0.82, Math.max(0.38, next))
      chatLogsSplit.value = Math.round(next * 1000) / 1000
    }

    const onUp = () => stopChatLogsResize()
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    removeChatLogsResizeListeners = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }

  const reorderColumns = (fromId, targetId, side = 'before') => {
    const next = computeNextColumnOrder(
      columnOrder.value,
      fromId,
      targetId,
      side
    )
    if (!next) return false
    const firstRects = captureColRects(wsBodyRef.value)
    columnOrder.value = next
    persistColumnOrder(next)
    nextTick(() => playColumnFlip(wsBodyRef.value, firstRects))
    return true
  }

  const onColDragStart = (id, event) => {
    if (id === 'cases') {
      event.preventDefault()
      return
    }
    dragColId.value = id
    isColumnDragging.value = true
    dropTargetId.value = null
    dropSide.value = null
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', id)

    const colEl = event.currentTarget?.closest?.('.ws-col')
    if (colEl && event.dataTransfer.setDragImage) {
      cleanupDragGhost()
      const ghost = colEl.cloneNode(true)
      const w = colEl.offsetWidth
      const h = Math.min(colEl.offsetHeight, 420)
      ghost.classList.add('ws-col-ghost')
      ghost.style.cssText = [
        'position:fixed',
        'top:-1000px',
        'left:0',
        `width:${w}px`,
        `height:${h}px`,
        'opacity:0.92',
        'transform:scale(0.97) rotate(1.2deg)',
        'pointer-events:none',
        'overflow:hidden',
        'border-radius:12px',
        'box-shadow:0 24px 60px rgba(0,0,0,0.45)',
        'z-index:9999',
      ].join(';')
      document.body.appendChild(ghost)
      dragGhostEl = ghost
      event.dataTransfer.setDragImage(ghost, Math.min(56, w / 4), 28)
    }
  }

  const onColDragOver = (id, event) => {
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    if (id === 'cases' || dragColId.value === 'cases') {
      dropTargetId.value = null
      dropSide.value = null
      return
    }
    if (!dragColId.value || dragColId.value === id) {
      dropTargetId.value = null
      dropSide.value = null
      return
    }
    const rect = event.currentTarget.getBoundingClientRect()
    dropTargetId.value = id
    dropSide.value =
      event.clientX < rect.left + rect.width / 2 ? 'before' : 'after'
  }

  const onColDragLeave = (id, event) => {
    const related = event.relatedTarget
    if (related && event.currentTarget.contains(related)) return
    if (dropTargetId.value === id) {
      dropTargetId.value = null
      dropSide.value = null
    }
  }

  const onColDrop = (targetId, event) => {
    event.preventDefault()
    const fromId = dragColId.value || event.dataTransfer.getData('text/plain')
    const side = dropSide.value || 'before'
    dropTargetId.value = null
    dropSide.value = null
    isColumnDragging.value = false
    cleanupDragGhost()
    if (!fromId || fromId === targetId) {
      dragColId.value = null
      return
    }
    reorderColumns(fromId, targetId, side)
    dragColId.value = null
  }

  const onColDragEnd = () => {
    dragColId.value = null
    dropTargetId.value = null
    dropSide.value = null
    isColumnDragging.value = false
    cleanupDragGhost()
  }

  const refreshKeyStatus = async () => {
    const settings = await getSettings()
    cursorReady.value = Boolean(settings.cursorKey)
    gitlabReady.value = Boolean(settings.gitlabToken)
    return settings
  }

  const openSettings = () => {
    settingsVisible.value = true
  }

  /** Phân tích Task bắt buộc: Active Task + Project Local */
  const ensureAnalyzePrerequisites = ({
    requireActiveTask = true,
    openProjectUi = true,
  } = {}) => {
    const missing = []

    if (!localProjectPath.value) {
      missing.push('Project Local')
      if (openProjectUi) {
        ElMessage.warning('Chưa chọn Project Local — bấm 📁 Chọn Project Local')
      }
    }

    if (requireActiveTask && activeTask.value?.id == null) {
      missing.push('Active Task')
      if (openProjectUi) {
        ElMessage.warning('Chưa có Active Task — chọn Task từ folder Tasks hoặc fetch GitLab URL')
      }
    }

    if (!missing.length) return true

    const tip = `Không thể phân tích — thiếu: **${missing.join(' + ')}**.`
    pushMessage(
      'assistant',
      `${tip}\n\nCần đủ:\n1. **Active Task**\n2. **Project Local**`
    )
    pushLog('warn', `Analyze blocked · missing ${missing.join(', ')}`)
    return false
  }

  const scanProjectLevel = async (dirPath) => {
    if (!dirPath) return []
    if (!window.electronAPI?.scanDirectory) {
      throw new Error('Scan thư mục chỉ khả dụng trong Electron app')
    }
    const tree = await window.electronAPI.scanDirectory(dirPath)
    return Array.isArray(tree) ? tree : []
  }

  /** el-tree lazy: chỉ load children khi user expand folder */
  const loadProjectTreeNode = async (node, resolve) => {
    try {
      if (node.level === 0) {
        if (!localProjectPath.value) {
          resolve([])
          return
        }
        projectTreeLoading.value = true
        const roots = await scanProjectLevel(localProjectPath.value)
        resolve(roots)
        return
      }

      if (node.data?.type !== 'folder' || !node.data?.path) {
        resolve([])
        return
      }

      const children = await scanProjectLevel(node.data.path)
      resolve(children)
    } catch (err) {
      ElMessage.error(err?.message || 'Không quét được thư mục')
      resolve([])
    } finally {
      if (node.level === 0) projectTreeLoading.value = false
    }
  }

  const refreshProjectTree = ({ openDrawer = false, skipIndex = false } = {}) => {
    if (!localProjectPath.value) return
    if (openDrawer) projectDrawerOpen.value = true
    projectTreeKey.value += 1
    if (skipIndex) return
    const projectPath = localProjectPath.value
    ensureProjectIndex(projectPath, 'manual')
      .then((summary) => pushIndexLog(summary))
      .catch((err) =>
        pushLog('warn', `Index · manual failed · ${err?.message || err}`)
      )
  }

  const openProjectDrawer = () => {
    if (!localProjectPath.value) {
      ElMessage.warning('Chưa chọn project local')
      return
    }
    projectDrawerOpen.value = true
  }

  const selectLocalProject = async ({ openDrawer = true } = {}) => {
    if (!window.electronAPI?.openDirectory) {
      ElMessage.warning('Chỉ khả dụng trong Electron app')
      return
    }
    try {
      const selectedPath = await window.electronAPI.openDirectory()
      if (!selectedPath) return
      localProjectPath.value = selectedPath
      try {
        localStorage.setItem(LOCAL_PROJECT_KEY, selectedPath)
      } catch {
        /* ignore quota / private mode */
      }
      ElMessage.success('Đã chọn dự án tại PC')
      refreshProjectTree({ openDrawer, skipIndex: true })
      try {
        const summary = await ensureProjectIndex(selectedPath, 'select_project')
        pushIndexLog(summary)
      } catch (idxErr) {
        pushLog(
          'warn',
          `Index · select_project failed · ${idxErr?.message || idxErr}`
        )
      }
    } catch (err) {
      ElMessage.error(err?.message || 'Không mở được hộp thoại chọn thư mục')
    }
  }

  const clearLocalProject = () => {
    localProjectPath.value = ''
    try {
      localStorage.removeItem(LOCAL_PROJECT_KEY)
    } catch {
      /* ignore */
    }
    projectDrawerOpen.value = false
    ElMessage.success('Đã bỏ chọn project local')
  }

  const onSettingsSaved = async () => {
    await refreshKeyStatus()
  }

  const loadSavedTasks = async () => {
    tasksLoading.value = true
    try {
      savedTasks.value = await getSavedTasks()
    } catch (error) {
      console.warn('[HomeView] loadSavedTasks:', error.message)
      savedTasks.value = []
    } finally {
      tasksLoading.value = false
    }
  }

  const openTasksDrawer = async () => {
    if (!tasksPanelOpen.value) {
      toggleTasksPanel()
    } else {
      await loadSavedTasks()
    }
  }

  const viewTaskDetail = (task) => {
    detailTaskId.value = task?.id ?? null
    detailVisible.value = true
  }

  const openTaskInFolder = async (task) => {
    const filePath = task?.filePath
    if (!filePath) {
      ElMessage.warning('Không có đường dẫn file cache của task này')
      return
    }
    if (!window.electronAPI?.showItemInFolder) {
      ElMessage.warning('Chỉ mở được Explorer trong Electron app')
      return
    }
    try {
      await window.electronAPI.showItemInFolder(filePath)
    } catch (error) {
      ElMessage.error(error?.message || 'Không mở được folder')
    }
  }

  const openGitlabTasksFolder = async () => {
    if (!window.electronAPI?.openPath && !window.electronAPI?.showItemInFolder) {
      ElMessage.warning('Chỉ mở được Explorer trong Electron app')
      return
    }
    try {
      const dir = await getGitlabTasksDir()
      if (!dir) {
        ElMessage.warning('Không lấy được đường dẫn gitlab_tasks')
        return
      }
      if (window.electronAPI.openPath) {
        await window.electronAPI.openPath(dir)
      } else {
        await window.electronAPI.showItemInFolder(dir)
      }
    } catch (error) {
      ElMessage.error(error?.message || 'Không mở được folder gitlab_tasks')
    }
  }

  const deleteSavedTaskById = async (task) => {
    const id = task?.id
    if (id == null) return
    if (isBusy.value) {
      ElMessage.warning('AI đang xử lý — không thể xóa task lúc này.')
      return
    }
    try {
      await ElMessageBox.confirm(
        `Xóa cache Task #${id} khỏi folder gitlab_tasks?\nFile issue_${id}.json sẽ bị xóa vĩnh viễn.`,
        'Xóa Task cache',
        {
          type: 'warning',
          confirmButtonText: 'Xóa',
          cancelButtonText: 'Hủy',
          confirmButtonClass: 'el-button--danger',
        }
      )
    } catch {
      return
    }

    try {
      await deleteSavedTask(id)
      savedTasks.value = savedTasks.value.filter(
        (t) => String(t.id) !== String(id)
      )
      if (activeTask.value && String(activeTask.value.id) === String(id)) {
        activeTask.value = null
        issueData.value = null
        issueUrl.value = ''
      }
      if (detailVisible.value && String(detailTaskId.value) === String(id)) {
        detailVisible.value = false
        detailTaskId.value = null
      }
      ElMessage.success(`Đã xóa Task #${id}`)
      pushLog('warn', `Deleted cache · issue_${id}.json`)
    } catch (error) {
      ElMessage.error(error?.message || `Không xóa được Task #${id}`)
    }
  }

  const applyActiveTask = (issue, { resetPipeline = false, syncUrl = false } = {}) => {
    activeTask.value = {
      id: issue.id,
      title: issue.title || '',
      author: issue.author || '',
      labels: issue.labels || [],
      cachedAt: issue.cachedAt,
    }
    issueData.value = {
      id: issue.id,
      title: issue.title || '',
      description: issue.description || '',
      labels: Array.isArray(issue.labels) ? issue.labels : [],
      comments: Array.isArray(issue.comments) ? issue.comments : [],
      author: issue.author || '',
    }
    // Chỉ sync URL khi fetch từ ô GitLab URL — chọn từ folder Tasks thì không tự điền
    if (syncUrl && issue.sourceUrl) {
      issueUrl.value = issue.sourceUrl
    }

    if (resetPipeline) {
      status.value = 'idle'
      activeStep.value = 0
      pendingQuestions.value = []
      clarificationAnswers.value = []
      testCases.value = []
      resetAiSource()
      pushLog('ok', `Active task set · #${issue.id} · awaiting human review`)
    }
  }

  const openTaskReview = (issue, { resetPipeline = false, syncUrl = false } = {}) => {
    // Chưa set activeTask — chỉ set khi bấm Phân tích
    const merged = mergeTaskCommentsIntoDescription(issue || {})
    if (syncUrl && merged.sourceUrl) {
      issueUrl.value = merged.sourceUrl
    }
    if (resetPipeline) {
      status.value = 'idle'
      activeStep.value = 0
      pendingQuestions.value = []
      clarificationAnswers.value = []
      testCases.value = []
      resetAiSource()
      pushLog(
        'ok',
        `Task Info loaded · #${merged.id} · chỉnh sửa rồi bấm Analysis`
      )
    }
    reviewTask.value = {
      id: merged.id,
      title: merged.title || '',
      description: merged.description || '',
      labels: Array.isArray(merged.labels) ? [...merged.labels] : [],
      author: merged.author || '',
      comments: Array.isArray(merged.comments) ? merged.comments : [],
      cachedAt: merged.cachedAt,
      sourceUrl: merged.sourceUrl || '',
      // Đảm bảo TaskInfoPanel sync lại khi reload cùng id/cachedAt
      _syncKey: `${Date.now()}-${String(merged.description || '').length}`,
    }
  }

  const selectSavedTask = async (task) => {
    if (isBusy.value) {
      ElMessage.warning(
        'AI đang xử lý — không thể chọn / đổi Active Task lúc này.'
      )
      return
    }
    try {
      const full = await getTaskById(task.id)
      issueUrl.value = ''
      openTaskReview(full, { resetPipeline: true, syncUrl: false })
      pushMessage(
        'assistant',
        `Đã load **#${full.id} — ${full.title}** vào **Task Info**. Chỉnh sửa nếu cần, rồi bấm **Analysis**.`
      )
      ElMessage.success(`Đã mở Task #${full.id} trên Task Info`)
    } catch (error) {
      ElMessage.error(error.message || 'Không chọn được task')
    }
  }

  const creatingLocalTask = ref(false)

  /** Form trống trên Task Info — chưa ghi disk (chờ bấm Lưu) */
  const startBlankTask = () => {
    if (isBusy.value) {
      ElMessage.warning('AI đang xử lý — thử lại sau.')
      return
    }
    issueUrl.value = ''
    reviewTask.value = {
      id: null,
      title: '',
      description: '',
      labels: ['Local'],
      author: 'Local',
      comments: [],
      cachedAt: '',
      sourceUrl: '',
      _blankKey: Date.now(),
    }
    ElMessage.info('Form task mới — nhập rồi bấm Lưu để tạo')
  }

  /** @deprecated alias — nút header/drawer gọi startBlankTask */
  const createLocalTaskAndOpen = startBlankTask

  const runGenerateTestCases = async (answers) => {
    if (!issueData.value) {
      ElMessage.warning('Chưa có issue data. Hãy Phân tích Task trước.')
      return
    }

    if (status.value !== 'implemented' && status.value !== 'done') {
      ElMessage.warning(
        'Chỉ sinh test cases sau khi đã Accept & Apply (ghi code vào Project Local).'
      )
      pushMessage(
        'assistant',
        'Chưa thể sinh test cases.\nFlow: **plan trên chat → Accept & Apply → Sinh test cases** (thủ công).'
      )
      return
    }

    status.value = 'generating'
    activeStep.value = 2
    pushLog('info', 'Step 3 · generateTestCases()…')
    pushMessage(
      'assistant',
      'Đang sinh test cases từ spec + câu trả lời của bạn…'
    )

    try {
      const result = await generateTestCases(issueData.value, answers, {
        projectPath: localProjectPath.value || undefined,
      })
      const cases = result.testCases || []
      markAiSource('generate', result.source, result.mockReason)

      if (
        result.source === 'mock' ||
        result.source === 'error' ||
        result.status === 'ERROR' ||
        !cases.length
      ) {
        status.value = 'error'
        pushLog('error', result.mockReason || result.summary || 'Generate TC failed')
        pushMessage(
          'assistant',
          `❌ Không sinh được test cases (không dùng mock).\n_Lý do:_ ${result.mockReason || result.summary || 'AI failed'}`
        )
        ElMessage.error(result.mockReason || 'Generate test cases thất bại')
        return
      }

      pushLog('ok', `AI LIVE · Generated ${cases.length} test cases`)

      testCases.value = cases.map((c) => ({
        ...c,
        status: 'Ready',
        stepsText: formatSteps(c.steps),
        steps: c.steps,
      }))

      activeStep.value = 5
      status.value = 'done'
      pendingQuestions.value = []

      pushMessage(
        'assistant',
        `Đã tạo **${cases.length}** test cases từ **AI LIVE**. Xem bảng bên phải.`
      )
      ElMessage.success(`AI LIVE · ${cases.length} test cases`)
    } catch (error) {
      status.value = 'error'
      pushLog('error', `generateTestCases failed: ${error.message}`)
      pushMessage('assistant', `Lỗi khi sinh test cases: ${error.message}`)
      ElMessage.error(error.message || 'Generate test cases failed')
    }
  }

  const persistReviewEdits = async (edited, { setActive = false } = {}) => {
    const id = edited?.id ?? reviewTask.value?.id
    let updated

    if (id == null || id === '') {
      const title = String(edited?.title || '').trim()
      const description = String(edited?.description || '')
      if (!title && !description.trim()) {
        throw new Error('Nhập title hoặc description trước khi lưu')
      }
      updated = await createLocalTask({
        title: title || 'Untitled task',
        description,
        labels: Array.isArray(edited?.labels) ? edited.labels : ['Local'],
        author: edited?.author || 'Local',
      })
    } else {
      updated = await updateTask(id, {
        title: edited.title,
        description: edited.description,
        labels: edited.labels,
      })
    }

    if (setActive) {
      applyActiveTask(updated, { resetPipeline: false, syncUrl: false })
    }
    reviewTask.value = {
      id: updated.id,
      title: updated.title || '',
      description: updated.description || '',
      labels: updated.labels || [],
      author: updated.author || '',
      comments: Array.isArray(updated.comments) ? updated.comments : [],
      cachedAt: updated.cachedAt,
      sourceUrl: updated.sourceUrl || '',
      origin: updated.origin || '',
    }
    await loadSavedTasks()
    return updated
  }

  const onReviewSave = async (edited) => {
    if (reviewSaving.value) return
    if (!String(edited?.title || '').trim()) {
      ElMessage.warning('Nhập title trước khi Save.')
      return
    }
    reviewSaving.value = true
    const isNew = edited?.id == null || edited?.id === ''
    try {
      const saved = await persistReviewEdits(edited, { setActive: false })
      ElMessage.success(
        isNew
          ? `Đã tạo task ${saved.id} vào gitlab_tasks`
          : 'Đã lưu bản sửa Task vào folder gitlab_tasks'
      )
      pushLog(
        'ok',
        isNew
          ? `Task ${saved.id} · created local (no AI)`
          : `Task #${saved.id} · human edits saved (no AI, chưa set active)`
      )
    } catch (error) {
      ElMessage.error(error?.message || 'Lưu bản sửa thất bại')
    } finally {
      reviewSaving.value = false
    }
  }

  /** Clear Task Info + bỏ Active Task đang chọn */
  const clearTaskInfo = () => {
    if (isBusy.value) {
      ElMessage.warning('AI đang xử lý — không thể Clear lúc này.')
      return
    }
    reviewTask.value = null
    activeTask.value = null
    issueData.value = null
    issueUrl.value = ''
    pendingQuestions.value = []
    clarificationAnswers.value = []
    changePlan.value = null
    pendingDiffs.value = []
    pendingPatches.value = null
    ElMessage.success('Đã Clear Task Info và bỏ chọn Active Task')
    pushLog('warn', 'Task Info cleared · active task unset')
  }

  /** Lấy payload task đang hiển thị trên cột Task Info */
  const getDraftTaskPayload = () => {
    const t = reviewTask.value
    if (!t) return null
    return {
      id: t.id ?? null,
      title: t.title || '',
      description: t.description || '',
      labels: Array.isArray(t.labels) ? [...t.labels] : [],
      author: t.author || 'Local',
    }
  }

  const syncDraftFromPanel = (draft) => {
    if (!draft) return
    const empty =
      draft.id == null &&
      !String(draft.title || '').trim() &&
      !String(draft.description || '').trim() &&
      !(Array.isArray(draft.labels) && draft.labels.length)

    // Clear xong form emit draft trống — giữ reviewTask = null
    if (!reviewTask.value && empty) return

    if (!reviewTask.value) {
      reviewTask.value = {
        id: draft.id ?? null,
        title: draft.title || '',
        description: draft.description || '',
        labels: Array.isArray(draft.labels) ? [...draft.labels] : [],
        author: draft.author || 'Local',
        comments: [],
        cachedAt: '',
        sourceUrl: '',
      }
      return
    }
    const curId = reviewTask.value.id
    const nextId = draft.id
    if (
      curId != null &&
      nextId != null &&
      String(curId) !== String(nextId)
    ) {
      return
    }
    reviewTask.value = {
      ...reviewTask.value,
      id: nextId ?? curId ?? null,
      title: draft.title ?? reviewTask.value.title,
      description: draft.description ?? reviewTask.value.description,
      labels: Array.isArray(draft.labels)
        ? [...draft.labels]
        : reviewTask.value.labels,
      author: draft.author || reviewTask.value.author || 'Local',
    }
  }

  const runAiAnalysis = async (issue) => {
    if (!issue) {
      ElMessage.warning('Chưa có issue data.')
      return
    }
    if (!ensureAnalyzePrerequisites({ requireActiveTask: true })) {
      status.value = 'idle'
      return
    }
    if (status.value === 'analyzing' || status.value === 'generating') return

    const runId = ++analysisRunId.value
    status.value = 'analyzing'
    activeStep.value = 1
    pendingQuestions.value = []
    clarificationAnswers.value = []
    testCases.value = []
    changePlan.value = null
    pendingDiffs.value = []
    pendingPatches.value = null
    resetAiSource()

    const isCancelled = () => runId !== analysisRunId.value

    const projectPath = localProjectPath.value
    pushLog(
      'info',
      `Step 2 · analyzeWithMultiTurn() · project=${projectPath}`
    )
    try {
      const idxSummary = await ensureProjectIndex(projectPath, 'before_analyze')
      pushIndexLog(idxSummary)
    } catch (idxErr) {
      pushLog(
        'warn',
        `Index · before_analyze failed · ${idxErr?.message || idxErr}`
      )
    }
    pushMessage(
      'assistant',
      `Đã nhận **#${issue.id} — ${issue.title}**.\n📂 Project: \`${projectPath}\`\nĐang multi-turn phân tích (outline → snippet nếu cần)…`
    )

    try {
      let fileTree = []
      try {
        fileTree = await scanProjectLevel(projectPath)
        if (isCancelled()) return
        logAgentTurn('Analyze', {
          phase: 'scan_tree',
          detail: `project root · ${fileTree.length} entries`,
        })
        pushLog('ok', `File tree root · ${fileTree.length} entries`)
      } catch (scanErr) {
        if (isCancelled()) return
        pushLog(
          'warn',
          `Scan tree thất bại · tiếp tục với tree rỗng: ${scanErr?.message || scanErr}`
        )
      }

      const analysis = await analyzeWithMultiTurn(
        projectPath,
        fileTree,
        issue,
        {
          onTurn: (info) => logAgentTurn('Analyze', info),
        }
      )
      if (isCancelled()) return

      markAiSource('analyze', analysis.source, analysis.mockReason)

      if (analysis.filesRead?.length) {
        pushLog(
          'info',
          `Files/snippets read · ${analysis.filesRead.length} · ${analysis.filesRead.slice(0, 8).join(', ')}${analysis.filesRead.length > 8 ? '…' : ''}`
        )
      }
      if (analysis.outlinesFetched?.length) {
        pushLog(
          'info',
          `Outlines · ${analysis.outlinesFetched.join(', ')}`
        )
      }
      if (analysis.turns) {
        pushLog('info', `Analyze turns · ${analysis.turns}`)
      }

      if (
        analysis.source === 'mock' ||
        analysis.source === 'error' ||
        analysis.status === 'ERROR'
      ) {
        status.value = 'error'
        pushLog(
          'error',
          `Analyze thất bại (không dùng mock) · ${analysis.mockReason || analysis.summary || 'unknown'}`
        )
        pushMessage(
          'assistant',
          `❌ **Phân tích thất bại** — không chạy mock giả lập.\n_Lý do:_ ${analysis.mockReason || analysis.summary || 'AI/Orchestrator error'}\n\nKiểm tra Cursor API Key rồi **Analysis** lại.`
        )
        ElMessage.error({
          message: analysis.mockReason || 'Analyze thất bại',
          duration: 8000,
          showClose: true,
        })
        return
      }

      pushLog('ok', 'AI LIVE · analyzeWithMultiTurn() OK')

      // Không nhận test cases từ bước analyze — phải implement rồi sinh TC thủ công
      if (Array.isArray(analysis.testCases) && analysis.testCases.length && !analysis.status) {
        pushLog(
          'warn',
          'AI trả testCases trong bước analyze — bỏ qua. Tiếp tục soạn plan trên chat.'
        )
        pushMessage(
          'assistant',
          'AI trả test cases sớm — **bỏ qua**. Flow đúng: **plan → Preview Diff → Confirm Apply → Sinh test cases**.\nĐang soạn plan…'
        )
      }

      if (analysis.summary) {
        pushMessage('assistant', `**Summary:** ${analysis.summary}`)
      }

      if (analysis.status === 'NEED_CLARIFICATION') {
        pendingQuestions.value = analysis.questions
        status.value = 'awaiting'
        pushLog(
          'warn',
          `NEED_CLARIFICATION · ${analysis.questions.length} question(s)${
            analysis.source === 'node' ? ' · (Node precheck)' : ''
          }`
        )
        pushMessage('assistant', formatQuestionsMessage(analysis.questions))
        ElMessage.warning('Cần làm rõ requirement — xem Chat')
        return
      }

      // READY → hiện plan trên chat ngay
      pushLog('ok', 'Parse Spec → READY (AI live)')

      if (analysis.changes?.length) {
        applyPlanToChat({
          summary: analysis.summary || 'Plan chỉnh sửa',
          risks: analysis.risks || [],
          changes: analysis.changes,
        })
        return
      }

      pushMessage(
        'assistant',
        analysis.summary
          ? `**Summary:** ${analysis.summary}\n\nĐang soạn plan chỉnh sửa trên chat…`
          : 'Spec **READY**. Đang soạn plan chỉnh sửa trên chat…'
      )
      await runProposeChangePlan({ silentUserBubble: true })
      if (isCancelled()) return
      if (status.value === 'analyzing') {
        status.value = 'error'
        pushLog('error', 'Phân tích xong nhưng không chuyển được sang plan')
        pushMessage(
          'assistant',
          '❌ Phân tích xong nhưng không tạo được plan. Thử **Phân tích Task** lại hoặc kiểm tra kết nối Cursor.'
        )
      }
    } catch (error) {
      if (isCancelled()) return
      status.value = 'error'
      const detail = error?.message || 'Phân tích thất bại'
      pushLog('error', detail)
      pushMessage('assistant', detail)
      ElMessage.error({
        message: detail,
        duration: 8000,
        showClose: true,
      })
    }
  }

  /** Dừng phân tích / mở khóa UI khi AI treo */
  const cancelBusyWork = () => {
    if (!isBusy.value && status.value !== 'error') return
    const prev = status.value
    analysisRunId.value += 1
    status.value = 'idle'
    fetchLoading.value = false
    changePlanApplying.value = false
    reviewSaving.value = false
    pushLog('warn', `Đã dừng · trước đó: ${prev}`)
    pushMessage(
      'assistant',
      prev === 'analyzing'
        ? '⏹️ Đã dừng phân tích. Bạn có thể chat hoặc bấm **Phân tích Task** lại.'
        : '⏹️ Đã mở khóa UI. Bạn có thể chọn lại task hoặc bấm **Phân tích Task**.'
    )
    ElMessage.info(prev === 'analyzing' ? 'Đã dừng phân tích' : 'Đã mở khóa UI')
  }

  const formatPlanMessage = (plan) => {
    const lines = [
      '📋 **Plan chỉnh sửa (chưa ghi file)**',
      plan.summary ? `\n**Tóm tắt:** ${plan.summary}` : '',
    ]
    if (plan.risks?.length) {
      lines.push(
        '\n**Rủi ro:**',
        ...plan.risks.map((r) => `- ${r}`)
      )
    }
    lines.push('\n**Thay đổi:**')
    for (const c of plan.changes || []) {
      lines.push(
        `- \`${c.action}\` **${c.path}**`,
        c.reason ? `  · Lý do: ${c.reason}` : '',
        c.outline ? `  · Sẽ làm: ${c.outline}` : ''
      )
    }
    lines.push(
      '\n➡️ Nếu sai: **chat ngay** để chỉnh plan.\nNếu ổn: bấm **👁 Preview Diff** (xem thay đổi trước khi ghi file).'
    )
    return lines.filter(Boolean).join('\n')
  }

  const formatDiffsMessage = (diffs = [], summary = '') => {
    const lines = [
      '### Diff preview (chưa ghi file)',
      summary ? `**Summary:** ${summary}` : '',
      '',
    ]
    for (const d of diffs) {
      lines.push(
        `#### \`${d.action || 'modify'}\` **${d.path}**`,
        '```diff',
        String(d.unified || '(no diff)').slice(0, 4000),
        '```',
        ''
      )
    }
    lines.push(
      '➡️ Bấm **✅ Confirm Apply** để ghi vào Project Local, hoặc **Hủy diff** để về lại plan.'
    )
    return lines.filter((x, i, arr) => !(x === '' && arr[i - 1] === '')).join('\n')
  }

  const applyPlanToChat = (plan) => {
    changePlan.value = {
      summary: plan.summary || '',
      risks: plan.risks || [],
      changes: plan.changes || [],
    }
    pendingDiffs.value = []
    pendingPatches.value = null
    status.value = 'plan_review'
    activeStep.value = 2
    pushLog('ok', `Plan trên chat · ${changePlan.value.changes.length} change(s)`)
    pushMessage('assistant', formatPlanMessage(changePlan.value))
    ElMessage.success('Plan đã hiện trên chat')
  }

  const runProposeChangePlan = async ({ silentUserBubble = false } = {}) => {
    if (!ensureAnalyzePrerequisites({ requireActiveTask: true })) return
    if (!issueData.value) {
      ElMessage.warning('Chưa có issue data.')
      return
    }
    // Cho phép gọi tiếp từ analyzing (sau analyze READY không có changes).
    // Chỉ chặn khi đang planning/implementing thật sự.
    if (status.value === 'planning' || status.value === 'implementing') {
      return
    }

    status.value = 'planning'
    activeStep.value = 2
    const projectPath = localProjectPath.value

    if (!silentUserBubble) {
      pushMessage('user', 'Làm lại plan chỉnh sửa')
    }
    pushLog('info', `Propose plan · ${projectPath}`)
    pushMessage(
      'assistant',
      `Đang soạn plan chỉnh sửa cho **#${issueData.value.id}** trên chat…`
    )

    try {
      let fileTree = []
      try {
        fileTree = await scanProjectLevel(projectPath)
      } catch {
        fileTree = []
      }

      const plan = await proposeTaskChanges(
        projectPath,
        issueData.value,
        clarificationAnswers.value.length ? clarificationAnswers.value : {},
        {
          fileTree,
          onTurn: (info) => logAgentTurn('Plan', info),
        }
      )

      if (plan.source === 'mock' || plan.source === 'error' || plan.status === 'ERROR' || !plan.changes?.length) {
        status.value = 'error'
        pushLog('error', plan.summary || plan.mockReason || 'Propose plan failed')
        pushMessage(
          'assistant',
          `❌ Không tạo được plan: ${plan.summary || plan.mockReason || 'unknown'}`
        )
        ElMessage.error(plan.summary || 'Propose plan thất bại')
        return
      }

      applyPlanToChat(plan)
    } catch (error) {
      status.value = 'error'
      const detail = error?.message || 'Propose plan thất bại'
      pushLog('error', detail)
      pushMessage('assistant', detail)
      ElMessage.error(detail)
    }
  }

  const revisePlanFromChat = async (feedback) => {
    if (!changePlan.value || !issueData.value || !localProjectPath.value) return
    if (changePlanApplying.value) return

    status.value = 'planning'
    pushLog('info', 'Revise plan từ chat feedback')
    pushMessage('assistant', 'Đang cập nhật plan theo góp ý của bạn…')

    try {
      const revised = await reviseTaskPlan(
        localProjectPath.value,
        changePlan.value,
        feedback,
        issueData.value,
        clarificationAnswers.value.length ? clarificationAnswers.value : {}
      )

      if (revised.source === 'mock' || revised.source === 'error' || revised.status === 'ERROR' || !revised.changes?.length) {
        status.value = 'plan_review'
        pushMessage(
          'assistant',
          `Không cập nhật được plan: ${revised.summary || revised.mockReason || 'unknown'}\nPlan cũ vẫn giữ. Chat lại hoặc Accept.`
        )
        return
      }

      applyPlanToChat(revised)
      pushLog('ok', 'Plan đã cập nhật theo chat')
    } catch (error) {
      status.value = 'plan_review'
      pushMessage('assistant', error?.message || 'Revise plan thất bại')
    }
  }

  const rejectChangePlan = async () => {
    changePlan.value = null
    pendingDiffs.value = []
    pendingPatches.value = null
    pushLog('warn', 'User yêu cầu làm lại plan')
    pushMessage('assistant', 'Ok — đang soạn lại plan trên chat…')
    await runProposeChangePlan({ silentUserBubble: true })
  }

  /** Preview Diff — Worker sinh patch, Node không ghi file */
  const runImplementTask = async () => {
    if (!ensureAnalyzePrerequisites({ requireActiveTask: true })) return
    if (!issueData.value) {
      ElMessage.warning('Chưa có issue data.')
      return
    }
    if (!changePlan.value?.changes?.length) {
      ElMessage.warning('Chưa có plan trên chat. Hãy phân tích Task trước.')
      return
    }
    if (status.value === 'implementing' || status.value === 'analyzing') return

    status.value = 'implementing'
    changePlanApplying.value = true
    activeStep.value = 3
    const projectPath = localProjectPath.value
    const approvedPlan = { ...changePlan.value }

    pushMessage('user', 'Preview Diff — chưa ghi file')
    pushLog('info', `Step Preview · implement dryRun · ${projectPath}`)
    pushMessage(
      'assistant',
      `Đang sinh patch theo plan (Node **chưa** ghi file)…`
    )

    try {
      let fileTree = []
      try {
        fileTree = await scanProjectLevel(projectPath)
      } catch {
        fileTree = []
      }

      const result = await implementTaskChanges(
        projectPath,
        issueData.value,
        clarificationAnswers.value.length
          ? clarificationAnswers.value
          : {},
        {
          fileTree,
          approvedPlan,
          dryRun: true,
          onTurn: (info) => logAgentTurn('Impl', info),
        }
      )

      if (
        result.source === 'mock' ||
        result.source === 'error' ||
        result.status === 'ERROR' ||
        !result.diffs?.length
      ) {
        status.value = 'plan_review'
        pushLog('error', result.summary || result.mockReason || 'Preview failed')
        pushMessage(
          'assistant',
          `❌ Preview Diff thất bại: ${result.summary || result.mockReason || 'không có diff'}\nBạn có thể Preview lại hoặc Làm lại plan.`
        )
        ElMessage.error(result.summary || 'Preview Diff thất bại')
        return
      }

      pendingDiffs.value = result.diffs
      pendingPatches.value = result.pendingPatches || {
        applyEdits: [],
        writeFiles: [],
      }
      status.value = 'diff_review'
      pushLog('ok', `Diff preview · ${result.diffs.length} file(s)`)
      pushMessage(
        'assistant',
        formatDiffsMessage(result.diffs, result.summary)
      )
      ElMessage.success('Diff sẵn sàng — Confirm Apply để ghi file')
    } catch (error) {
      status.value = 'plan_review'
      const detail = error?.message || 'Preview Diff thất bại'
      pushLog('error', detail)
      pushMessage('assistant', detail)
      ElMessage.error(detail)
    } finally {
      changePlanApplying.value = false
    }
  }

  /** Confirm Apply — ghi pendingPatches, không gọi AI */
  const confirmApplyPatches = async () => {
    if (!localProjectPath.value || !pendingPatches.value) {
      ElMessage.warning('Không có diff pending để ghi.')
      return
    }
    if (status.value === 'implementing') return

    status.value = 'implementing'
    changePlanApplying.value = true
    const projectPath = localProjectPath.value

    pushMessage('user', 'Confirm Apply — ghi file')
    pushLog('info', `Apply patches · ${projectPath}`)

    try {
      const result = await applyPendingPatches(
        projectPath,
        pendingPatches.value
      )
      if (result.status === 'ERROR' || result.source === 'error') {
        status.value = 'diff_review'
        pushLog('error', result.summary || 'Apply failed')
        pushMessage(
          'assistant',
          `❌ Ghi file thất bại: ${result.summary || 'unknown'}`
        )
        ElMessage.error(result.summary || 'Apply thất bại')
        return
      }

      const written = result.files || []
      pendingDiffs.value = []
      pendingPatches.value = null
      status.value = 'implemented'
      activeStep.value = 4
      pushLog('ok', `Apply DONE · ${written.length} file(s)`)
      pushMessage(
        'assistant',
        [
          '✅ **Đã ghi file** vào Project Local (theo diff đã duyệt).',
          result.summary ? `\n**Summary:** ${result.summary}` : '',
          written.length
            ? `\n**Files:**\n${written.map((f) => `- \`${f}\``).join('\n')}`
            : '',
          '\n\n➡️ Khi sẵn sàng, bấm **🧪 Sinh test cases**.',
        ].join('')
      )
      ElMessage.success('Code đã ghi — bấm Sinh test cases khi sẵn sàng')
      refreshProjectTree()
    } catch (error) {
      status.value = 'diff_review'
      const detail = error?.message || 'Apply thất bại'
      pushLog('error', detail)
      pushMessage('assistant', detail)
      ElMessage.error(detail)
    } finally {
      changePlanApplying.value = false
    }
  }

  const cancelDiffReview = () => {
    pendingDiffs.value = []
    pendingPatches.value = null
    status.value = 'plan_review'
    pushLog('warn', 'User hủy diff — về plan_review')
    pushMessage(
      'assistant',
      'Đã hủy diff. Plan vẫn giữ — có thể **Preview Diff** lại hoặc **Làm lại plan**.'
    )
  }

  const acceptChangePlan = async () => {
    await runImplementTask()
  }

  const onChatAction = async (actionId) => {
    if (
      actionId === 'accept-plan' ||
      actionId === 'Accept & Apply' ||
      actionId === 'Preview Diff'
    ) {
      await acceptChangePlan()
      return
    }
    if (
      actionId === 'confirm-apply' ||
      actionId === 'Confirm Apply (ghi file)'
    ) {
      await confirmApplyPatches()
      return
    }
    if (
      actionId === 'reject-diff' ||
      actionId === 'Hủy diff' ||
      actionId === 'Hủy diff · về plan'
    ) {
      cancelDiffReview()
      return
    }
    if (
      actionId === 'reject-plan' ||
      actionId === 'Từ chối plan' ||
      actionId === 'Làm lại plan'
    ) {
      await rejectChangePlan()
      return
    }
    if (
      actionId === 'generate-tests' ||
      actionId === 'Sinh test cases' ||
      actionId === 'Sinh test cases ngay'
    ) {
      if (status.value !== 'implemented' && status.value !== 'done') {
        ElMessage.warning('Hãy Confirm Apply (ghi code) trước khi sinh test cases')
        return
      }
      await runGenerateTestCases(
        clarificationAnswers.value.length ? clarificationAnswers.value : {}
      )
    }
  }

  const onReviewAnalyze = async (edited) => {
    if (reviewSaving.value || isBusy.value) return
    if (!localProjectPath.value) {
      ensureAnalyzePrerequisites({ requireActiveTask: false })
      return
    }

    const draft = edited || getDraftTaskPayload()
    if (
      !draft ||
      !String(draft.title || '').trim() ||
      !String(draft.description || '').trim()
    ) {
      ElMessage.warning(
        'Nhập đủ title và description trên Task Info rồi bấm Analysis.'
      )
      return
    }

    reviewSaving.value = true
    try {
      const updated = await persistReviewEdits(draft, { setActive: true })
      ElMessage.success('Đã lưu & chọn Task — đang gửi AI phân tích…')
      pushLog('ok', `Task #${updated.id} · set active → launching AI`)
      await runAiAnalysis(updated)
    } catch (error) {
      ElMessage.error(error?.message || 'Lưu & gửi AI thất bại')
      status.value = 'error'
    } finally {
      reviewSaving.value = false
    }
  }

  const presentIssueForReview = async (issue, { source }) => {
    await loadSavedTasks()
    const cacheLabel =
      source === 'cache'
        ? 'local cache'
        : source === 'refresh'
          ? 'MISS→overwrite'
          : issue.fromCache
            ? 'HIT'
            : 'MISS→saved'
    pushLog(
      'ok',
      `Issue #${issue.id} loaded · "${issue.title}" · source=${cacheLabel} · labels=[${(issue.labels || []).join(', ') || 'none'}] · comments=${(issue.comments || []).length}`
    )
    pushMessage(
      'assistant',
      source === 'cache'
        ? `Đã load **#${issue.id} — ${issue.title}** từ cache vào **Task Info**. Chỉnh sửa rồi bấm **Analysis**.`
        : `Đã fetch **#${issue.id} — ${issue.title}** từ GitLab vào **Task Info**. Chỉnh sửa rồi bấm **Analysis**.`
    )
    openTaskReview(issue, { resetPipeline: false, syncUrl: true })
    status.value = 'idle'
  }

  /**
   * Header Fetch: chỉ lấy task GitLab → Task Info (không chạy AI).
   */
  const fetchGitlabTask = async () => {
    if (isBusy.value) return

    const rawUrl = issueUrl.value.trim()
    if (!rawUrl) {
      ElMessage.warning('Dán GitLab Issue URL rồi bấm Fetch.')
      return
    }

    fetchLoading.value = true
    activeStep.value = 0
    pendingQuestions.value = []
    clarificationAnswers.value = []
    testCases.value = []

    pushMessage('user', `Fetch task: ${rawUrl}`)
    pushLog('info', `Step 1 · Check local cache · ${rawUrl}`)

    try {
      const parsed = parseGitLabIssueRef(rawUrl)
      const issueId = String(parsed.issueIid)
      const cached = await getCachedTaskIfExists(issueId)

      if (cached) {
        fetchLoading.value = false
        pushLog(
          'info',
          `Cache HIT · #${issueId} · cachedAt=${cached.cachedAt || '—'} · hỏi user`
        )

        let useCache = true
        try {
          await ElMessageBox.confirm(
            `Task #${issueId} đã có trong folder gitlab_tasks` +
              (cached.cachedAt
                ? ` (lưu lúc ${formatCachedAt(cached.cachedAt)})`
                : '') +
              `.\n\nBạn muốn dùng bản đã lưu hay fetch lại từ GitLab (ghi đè file)?`,
            'Đã có Task trong cache',
            {
              confirmButtonText: 'Dùng bản đã lưu',
              cancelButtonText: 'Fetch mới & ghi đè',
              distinguishCancelAndClose: true,
              type: 'info',
              closeOnClickModal: false,
            }
          )
          useCache = true
        } catch (action) {
          if (action === 'cancel') {
            useCache = false
          } else {
            pushLog('warn', `User cancelled · #${issueId}`)
            pushMessage('assistant', 'Đã hủy. Không load task.')
            status.value = 'idle'
            return
          }
        }

        if (useCache) {
          await presentIssueForReview(
            {
              ...cached,
              sourceUrl: cached.sourceUrl || rawUrl,
              fromCache: true,
            },
            { source: 'cache' }
          )
          return
        }

        fetchLoading.value = true
        pushLog(
          'info',
          `Step 1 · Force fetch GitLab · #${issueId} (overwrite cache)`
        )
        const issue = await fetchGitLabIssue(rawUrl, { forceRefresh: true })
        await presentIssueForReview(issue, { source: 'refresh' })
        return
      }

      pushLog('info', `Cache MISS · #${issueId} · fetch GitLab API`)
      const issue = await fetchGitLabIssue(rawUrl)
      await presentIssueForReview(issue, { source: 'fetch' })
    } catch (error) {
      status.value = 'error'
      const detail = error?.message || 'Fetch Issue thất bại'
      pushLog('error', detail)
      pushMessage('assistant', detail)
      ElMessage.error({
        message: detail,
        duration: 8000,
        showClose: true,
      })
    } finally {
      fetchLoading.value = false
    }
  }

  /** Clear bubble + dispose Agent Chat session (lần gửi sau mới create lại). */
  const resetChat = async () => {
    if (isBusy.value) {
      ElMessage.warning('AI đang xử lý — không thể Reset chat lúc này.')
      return
    }
    await endChatAgentSession()
    messages.value = [
      {
        id: Date.now(),
        role: 'assistant',
        time: nowTime(),
        content: CHAT_WELCOME,
      },
    ]
    chatInput.value = ''
    pushLog('info', 'Agent chat reset · session disposed')
    ElMessage.success('Đã reset chat — phiên Agent đã đóng')
  }

  /** @deprecated dùng fetchGitlabTask */
  const analyzeTask = fetchGitlabTask

  const sendChat = async () => {
    const text = chatInput.value.trim()
    if (!text || isBusy.value) return

    pushMessage('user', text)
    chatInput.value = ''

    if (status.value === 'awaiting' && issueData.value) {
      const qa = pendingQuestions.value.map((question) => ({
        question,
        answer: text,
      }))
      clarificationAnswers.value = qa
      pendingQuestions.value = []
      pushLog('info', 'User answered clarification → soạn plan trên chat')
      pushMessage(
        'assistant',
        'Đã nhận câu trả lời clarification. Đang soạn **plan chỉnh sửa** trên chat…'
      )
      await runProposeChangePlan({ silentUserBubble: true })
      return
    }

    if (
      (/preview\s*diff|xem diff/i.test(text) || /accept|apply/i.test(text)) &&
      status.value === 'plan_review'
    ) {
      await acceptChangePlan()
      return
    }

    if (
      /confirm\s*apply|ghi file/i.test(text) &&
      status.value === 'diff_review'
    ) {
      await confirmApplyPatches()
      return
    }

    if (
      (/hủy diff|cancel diff/i.test(text) && status.value === 'diff_review')
    ) {
      cancelDiffReview()
      return
    }

    if (
      (/từ chối|reject|làm lại plan/i.test(text) && status.value === 'plan_review')
    ) {
      await rejectChangePlan()
      return
    }

    // Đang review plan: mọi chat khác = chỉnh plan ngay
    if (status.value === 'plan_review') {
      await revisePlanFromChat(text)
      return
    }

    if (status.value === 'diff_review') {
      pushMessage(
        'assistant',
        'Đang ở bước **Review Diff**. Bấm **Confirm Apply** để ghi file, hoặc **Hủy diff** để về plan.'
      )
      return
    }

    if (
      /sinh test|generate/i.test(text) &&
      (status.value === 'implemented' || status.value === 'done')
    ) {
      await runGenerateTestCases(
        clarificationAnswers.value.length ? clarificationAnswers.value : text
      )
      return
    }

    if (/sinh test|generate/i.test(text)) {
      ElMessage.warning(
        'Sinh test cases chỉ sau khi đã Confirm Apply (ghi code).'
      )
      pushMessage(
        'assistant',
        'Chưa đến bước sinh test cases. Hãy **plan → Preview Diff → Confirm Apply → Sinh test cases**.'
      )
      return
    }

    // User muốn phân tích task nhưng chưa có task active / issue
    if (
      /phân tích|analyze|analysis/i.test(text) &&
      !issueData.value &&
      !hasActiveTask.value
    ) {
      pushMessage(
        'assistant',
        'Chưa có **task** để phân tích.\n\nNhập **title + description** trên **Task Info** rồi bấm **Analysis**, hoặc **Fetch** GitLab URL / chọn task từ cột Tasks.'
      )
      return
    }

    // Freeform agent chat — không bắt buộc task
    const runId = ++analysisRunId.value
    status.value = 'analyzing'
    try {
      pushLog('info', 'Agent chat · freeform · stream')
      pushMessage('assistant', '', { streaming: true })
      const streamingMsg = messages.value[messages.value.length - 1]
      const result = await runFreeformAgentChat(text, {
        projectPath: localProjectPath.value || undefined,
        hasTask: Boolean(issueData.value || hasActiveTask.value),
        taskSummary: issueData.value
          ? `#${issueData.value.id} ${issueData.value.title || ''}`
          : reviewTask.value?.title
            ? String(reviewTask.value.title)
            : '',
        onTurn: (info) => logAgentTurn('Chat', info),
        onDelta: (partial) => {
          if (runId !== analysisRunId.value || !streamingMsg) return
          const { display, streaming } = extractStreamingChatDisplay(partial)
          streamingMsg.content = display
          streamingMsg.streaming = streaming
        },
      })
      if (runId !== analysisRunId.value) return
      if (result.status === 'ERROR') {
        if (streamingMsg) {
          streamingMsg.streaming = false
          streamingMsg.content = `❌ ${result.message || 'Chat agent lỗi'}`
        } else {
          pushMessage('assistant', `❌ ${result.message || 'Chat agent lỗi'}`)
        }
        pushLog('error', result.message || 'freeform chat failed')
        status.value = 'error'
        return
      }
      if (streamingMsg) {
        streamingMsg.streaming = false
        streamingMsg.content = result.message || 'Đã xử lý.'
      } else {
        pushMessage('assistant', result.message || 'Đã xử lý.')
      }
      pushLog('ok', `Agent chat REPLY · turns=${result.turns || '?'}`)
      status.value = 'idle'
    } catch (error) {
      if (runId !== analysisRunId.value) return
      const detail = error?.message || 'Chat agent thất bại'
      const isReset =
        /ECONNRESET|socket hang up|Network Error|proxy/i.test(detail) ||
        error?.code === 'ECONNRESET'
      const tip = isReset
        ? `❌ Mất kết nối tới server AI.\nThường do **server restart** giữa chừng.\n\nChạy lại \`npm run dev\`, rồi chat lại.`
        : `❌ ${detail}`
      const last = messages.value[messages.value.length - 1]
      if (last?.role === 'assistant') {
        last.streaming = false
        last.content = tip
      } else pushMessage('assistant', tip)
      pushLog('error', detail)
      status.value = 'error'
    }
  }

  const useQuickPrompt = async (prompt) => {
    if (
      prompt === 'Skip clarification & soạn plan' ||
      prompt === 'Skip clarification & đánh dấu READY' ||
      prompt === 'Skip clarification & generate'
    ) {
      if (!issueData.value) return
      pushMessage('user', prompt)
      clarificationAnswers.value = [
        { question: 'skipped', answer: 'User skipped clarification' },
      ]
      pendingQuestions.value = []
      pushLog('warn', 'User skipped clarification → soạn plan')
      pushMessage('assistant', 'Đã bỏ qua clarification. Đang soạn plan trên chat…')
      await runProposeChangePlan({ silentUserBubble: true })
      return
    }

    if (
      prompt === 'Accept & Apply' ||
      prompt === 'Preview Diff'
    ) {
      await acceptChangePlan()
      return
    }

    if (
      prompt === 'Confirm Apply (ghi file)' ||
      prompt === 'Confirm Apply'
    ) {
      await confirmApplyPatches()
      return
    }

    if (prompt === 'Hủy diff' || prompt === 'Hủy diff · về plan') {
      cancelDiffReview()
      return
    }

    if (prompt === 'Từ chối plan' || prompt === 'Làm lại plan') {
      await rejectChangePlan()
      return
    }

    if (
      prompt === 'Sinh test cases' ||
      prompt === 'Sinh test cases ngay' ||
      prompt === '🧪 Sinh test cases'
    ) {
      await onChatAction('generate-tests')
      return
    }

    if (prompt === 'Liệt lại câu hỏi clarification') {
      if (!pendingQuestions.value.length) {
        pushMessage('assistant', 'Hiện không có câu hỏi clarification nào.')
        return
      }
      pushMessage('assistant', formatQuestionsMessage(pendingQuestions.value))
      return
    }

    if (prompt === 'Tóm tắt issue này') {
      if (!issueData.value) {
        pushMessage('assistant', 'Chưa fetch issue.')
        return
      }
      pushMessage(
        'assistant',
        `**#${issueData.value.id} — ${issueData.value.title}**\n\n${(
          issueData.value.description || ''
        ).slice(0, 800)}`
      )
      return
    }

    chatInput.value = prompt
    await sendChat()
  }

  onMounted(async () => {
    // Bỏ key cũ — tránh giữ order drag-drop từ phiên trước khi chưa cố ý lưu
    try {
      localStorage.removeItem('hr-nexus-column-order')
    } catch {
      /* ignore */
    }

    const saved = localStorage.getItem(THEME_KEY)
    isDark.value = saved ? saved === 'dark' : true
    applyTheme(isDark.value)

    try {
      const savedProject = localStorage.getItem(LOCAL_PROJECT_KEY)
      if (savedProject) localProjectPath.value = savedProject
    } catch {
      /* ignore */
    }

    await refreshKeyStatus()
    await loadSavedTasks()
    const ok = await hasValidKeys()
    if (!ok) settingsVisible.value = true
  })

  onUnmounted(() => {
    stopColumnResize()
    stopChatLogsResize()
    cleanupDragGhost()
  })

  watch(isDark, (dark) => {
    applyTheme(dark)
    localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light')
  })

  return {
    COLUMN_LABELS,
    isDark,
    settingsVisible,
    cursorReady,
    gitlabReady,
    columnOrder,
    visibleColumnOrder,
    casesPanelOpen,
    tasksPanelOpen,
    chatLogsStackStyle,
    casesRailStyle,
    tasksRailStyle,
    mainColsStyle,
    dragColId,
    dropTargetId,
    dropSide,
    wsBodyRef,
    isColumnDragging,
    isResizing,
    gridTemplateColumns,
    savedTasks,
    tasksLoading,
    taskSearch,
    filteredSavedTasks,
    detailVisible,
    detailTaskId,
    activeTask,
    reviewTask,
    reviewSaving,
    changePlan,
    changePlanApplying,
    issueUrl,
    localProjectPath,
    projectTreeLoading,
    projectDrawerOpen,
    projectTreeKey,
    statusMeta,
    isBusy,
    isAnalyzing,
    fetchLoading,
    chatDisabled,
    chatInput,
    chatActionButtons,
    messages,
    quickPrompts,
    chatPlaceholder,
    activeStep,
    steps,
    logs,
    testCases,
    aiSource,
    aiMockReason,
    formatCachedAt,
    toggleTheme,
    openSettings,
    selectLocalProject,
    clearLocalProject,
    openProjectDrawer,
    refreshProjectTree,
    loadProjectTreeNode,
    onSettingsSaved,
    openTasksDrawer,
    loadSavedTasks,
    viewTaskDetail,
    openTaskInFolder,
    openGitlabTasksFolder,
    deleteSavedTaskById,
    selectSavedTask,
    createLocalTaskAndOpen,
    startBlankTask,
    creatingLocalTask,
    fetchGitlabTask,
    analyzeTask,
    cancelBusyWork,
    sendChat,
    resetChat,
    useQuickPrompt,
    onChatAction,
    runImplementTask,
    runProposeChangePlan,
    acceptChangePlan,
    rejectChangePlan,
    onReviewSave,
    onReviewAnalyze,
    clearTaskInfo,
    syncDraftFromPanel,
    onColDragStart,
    onColDragOver,
    onColDragLeave,
    onColDrop,
    onColDragEnd,
    onColResizeStart,
    onCasesRailResizeStart,
    onTasksRailResizeStart,
    onChatLogsResizeStart,
    toggleCasesPanel,
    toggleTasksPanel,
  }
}
