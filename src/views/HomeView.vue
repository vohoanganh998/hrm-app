<script setup>
import SettingsModal from '../components/SettingsModal.vue'
import TaskDetailDialog from '../components/dialogs/TaskDetailDialog.vue'
import AgentChatPanel from '../components/workspace/AgentChatPanel.vue'
import AgentLogsPanel from '../components/workspace/AgentLogsPanel.vue'
import TaskInfoPanel from '../components/workspace/TaskInfoPanel.vue'
import TasksPanel from '../components/workspace/TasksPanel.vue'
import TestCasesPanel from '../components/workspace/TestCasesPanel.vue'
import { useHomeView } from './homeViewHelper'

const {
  COLUMN_LABELS,
  isDark,
  settingsVisible,
  cursorReady,
  gitlabReady,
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
  logs,
  testCases,
  aiSource,
  aiMockReason,
  formatCachedAt,
  toggleTheme,
  openSettings,
  selectLocalProject,
  openProjectDrawer,
  refreshProjectTree,
  loadProjectTreeNode,
  onSettingsSaved,
  loadSavedTasks,
  viewTaskDetail,
  openTaskInFolder,
  openGitlabTasksFolder,
  deleteSavedTaskById,
  selectSavedTask,
  clearLocalProject,
  fetchGitlabTask,
  cancelBusyWork,
  sendChat,
  resetChat,
  useQuickPrompt,
  onChatAction,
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
} = useHomeView()
</script>

<template>
  <div class="workspace" :class="{ 'is-light': !isDark }">
    <header class="ws-header">
      <div class="header-left">
        <div class="logo">
          <span class="logo-mark">◇</span>
          <span class="logo-text">HR Orbit</span>
        </div>
      </div>

      <div class="issue-bar">
        <el-tag
          v-if="activeTask"
          class="active-task-tag"
          size="small"
          effect="dark"
          type="success"
          round
        >
          📌 Đang xử lý: Issue #{{ activeTask.id }} - {{ activeTask.title }}
        </el-tag>
        <el-input
          v-model="issueUrl"
          clearable
          placeholder="GitLab Issue URL"
          class="issue-input"
          :disabled="isBusy"
        >
          <template #prefix>
            <el-icon><Link /></el-icon>
          </template>
        </el-input>
        <div class="analyze-actions">
          <el-button
            type="primary"
            :loading="fetchLoading"
            :disabled="isBusy && !fetchLoading"
            @click="fetchGitlabTask"
          >
            Fetch
          </el-button>
          <el-button
            v-if="isAnalyzing"
            type="warning"
            plain
            title="Mở khóa UI khi Cursor treo / lỗi kết nối"
            @click="cancelBusyWork"
          >
            ⏹️ Dừng
          </el-button>
        </div>
      </div>

      <div class="header-right">
        <el-tag
          v-if="localProjectPath"
          class="local-project-path"
          size="small"
          effect="plain"
          type="info"
          :title="`${localProjectPath} — click để xem file tree`"
          round
          @click="openProjectDrawer"
        >
          📁 {{ localProjectPath }}
        </el-tag>
        <el-tag
          size="small"
          effect="dark"
          :type="cursorReady ? 'success' : 'danger'"
          round
        >
          {{ cursorReady ? 'Cursor: Ready' : 'Cursor: Missing' }}
        </el-tag>
        <el-tag
          size="small"
          effect="dark"
          :type="gitlabReady ? 'success' : 'danger'"
          round
        >
          {{ gitlabReady ? 'GitLab: Ready' : 'GitLab: Missing' }}
        </el-tag>
        <el-button @click="openSettings">
          ⚙️ Settings
        </el-button>
        <el-tag :type="statusMeta.type" effect="dark" round>
          {{ statusMeta.label }}
        </el-tag>
        <el-button
          circle
          class="theme-btn"
          :title="isDark ? 'Light mode' : 'Dark mode'"
          @click="toggleTheme"
        >
          <el-icon :size="16">
            <Sunny v-if="isDark" />
            <Moon v-else />
          </el-icon>
        </el-button>
      </div>
    </header>

    <div class="ws-main">
      <aside class="activity-bar" aria-label="Activity bar">
        <button
          type="button"
          class="activity-btn"
          :class="{ 'is-active': tasksPanelOpen }"
          title="Tasks"
          @click="toggleTasksPanel"
        >
          <span class="activity-icon" aria-hidden="true">📁</span>
          <span v-if="savedTasks.length" class="activity-badge">{{
            savedTasks.length
          }}</span>
        </button>
        <button
          type="button"
          class="activity-btn"
          :class="{ 'is-active': casesPanelOpen }"
          title="Test Case"
          @click="toggleCasesPanel"
        >
          <span class="activity-icon" aria-hidden="true">🧪</span>
          <span v-if="testCases.length" class="activity-badge">{{
            testCases.length
          }}</span>
        </button>
      </aside>

      <div
        class="ws-cols-shell"
        :class="{
          'is-reordering': isColumnDragging,
          'is-resizing': isResizing,
          'cases-open': casesPanelOpen,
          'tasks-open': tasksPanelOpen,
        }"
      >
        <div
          class="tasks-rail"
          :class="{ 'is-open': tasksPanelOpen }"
          :style="tasksRailStyle"
        >
          <div class="ws-col is-tasks" data-col-id="tasks">
            <TasksPanel
              v-model:search="taskSearch"
              :tasks="filteredSavedTasks"
              :loading="tasksLoading"
              :active-task-id="activeTask?.id ?? reviewTask?.id"
              :locked="isBusy"
              :format-cached-at="formatCachedAt"
              @refresh="loadSavedTasks"
              @open-folder="openGitlabTasksFolder"
              @select="selectSavedTask"
              @open-in-folder="openTaskInFolder"
              @view-detail="viewTaskDetail"
              @delete="deleteSavedTaskById"
            />
            <div
              v-if="tasksPanelOpen"
              class="col-resizer"
              role="separator"
              aria-orientation="vertical"
              title="Kéo để chỉnh độ rộng"
              @pointerdown="onTasksRailResizeStart"
            />
          </div>
        </div>

        <div
          class="cases-rail"
          :class="{ 'is-open': casesPanelOpen }"
          :style="casesRailStyle"
        >
          <div class="ws-col is-cases" data-col-id="cases">
            <TestCasesPanel
              :test-cases="testCases"
              :task-id="activeTask?.id"
            />
            <div
              v-if="casesPanelOpen"
              class="col-resizer"
              role="separator"
              aria-orientation="vertical"
              title="Kéo để chỉnh độ rộng"
              @pointerdown="onCasesRailResizeStart"
            />
          </div>
        </div>

        <div
          ref="wsBodyRef"
          class="ws-body"
          :style="{ ...mainColsStyle, gridTemplateColumns }"
        >
          <div
            v-for="(colId, index) in visibleColumnOrder"
            :key="colId"
            class="ws-col"
            :data-col-id="colId"
            :class="{
              'is-dragging': dragColId === colId,
              'is-drop-target': dropTargetId === colId && dragColId !== colId,
              'drop-before':
                dropTargetId === colId &&
                dragColId !== colId &&
                dropSide === 'before',
              'drop-after':
                dropTargetId === colId &&
                dragColId !== colId &&
                dropSide === 'after',
            }"
            @dragover="onColDragOver(colId, $event)"
            @dragleave="onColDragLeave(colId, $event)"
            @drop="onColDrop(colId, $event)"
          >
            <div
              class="col-drag-handle"
              draggable="true"
              :title="`Kéo để đổi vị trí · ${COLUMN_LABELS[colId]}`"
              @dragstart="onColDragStart(colId, $event)"
              @dragend="onColDragEnd"
            >
              <span class="col-drag-grip" aria-hidden="true">
                <i /><i /><i />
                <i /><i /><i />
              </span>
              <span class="col-drag-label">{{ COLUMN_LABELS[colId] }}</span>
            </div>

          <TaskInfoPanel
            v-if="colId === 'task'"
            :task="reviewTask"
            :saving="reviewSaving"
            :disabled="isBusy"
            @save="onReviewSave"
            @analyze="onReviewAnalyze"
            @clear="clearTaskInfo"
            @update:draft="syncDraftFromPanel"
          />

            <div
              v-else-if="colId === 'chat'"
              class="chat-logs-stack"
              :style="chatLogsStackStyle"
            >
              <div class="chat-pane">
                <AgentChatPanel
                  v-model:chat-input="chatInput"
                  :messages="messages"
                  :quick-prompts="quickPrompts"
                  :action-buttons="chatActionButtons"
                  :placeholder="chatPlaceholder"
                  :disabled="chatDisabled"
                  :loading="isBusy"
                  :analyzing="isAnalyzing"
                  @send="sendChat"
                  @reset="resetChat"
                  @prompt="useQuickPrompt"
                  @action="onChatAction"
                  @cancel="cancelBusyWork"
                />
              </div>
              <div
                class="stack-resizer"
                role="separator"
                aria-orientation="horizontal"
                title="Kéo để chỉnh chiều cao Logs"
                @pointerdown="onChatLogsResizeStart"
              />
              <div class="logs-pane">
                <AgentLogsPanel
                  :logs="logs"
                  :ai-source="aiSource"
                  :ai-mock-reason="aiMockReason"
                />
              </div>
            </div>

            <div
              v-if="index < visibleColumnOrder.length - 1"
              class="col-resizer"
              role="separator"
              aria-orientation="vertical"
              title="Kéo để chỉnh độ rộng"
              @pointerdown="onColResizeStart(colId, $event)"
            />
          </div>
        </div>
      </div>
    </div>
  </div>

  <el-drawer
    v-model="projectDrawerOpen"
    title="Project Local"
    direction="ltr"
    size="420px"
    class="project-drawer"
  >
    <div class="project-drawer-body">
      <div class="drawer-toolbar">
        <div class="project-drawer-path" :title="localProjectPath">
          {{ localProjectPath || 'Chưa chọn thư mục' }}
        </div>
        <el-button
          :loading="projectTreeLoading"
          :disabled="!localProjectPath"
          @click="refreshProjectTree"
        >
          Refresh
        </el-button>
      </div>
      <el-scrollbar v-loading="projectTreeLoading" class="project-tree-scroll">
        <el-tree
          v-if="localProjectPath"
          :key="projectTreeKey"
          lazy
          :load="loadProjectTreeNode"
          :props="{ label: 'name', children: 'children', isLeaf: 'isLeaf' }"
          class="project-tree"
        >
          <template #default="{ data }">
            <span class="project-tree-node">
              <span class="project-tree-icon" aria-hidden="true">
                {{ data.type === 'folder' ? '📁' : '📄' }}
              </span>
              <span class="project-tree-label" :title="data.path">{{ data.name }}</span>
            </span>
          </template>
        </el-tree>
      </el-scrollbar>
    </div>
  </el-drawer>

  <TaskDetailDialog
    v-model:visible="detailVisible"
    :task-id="detailTaskId"
    :select-disabled="isBusy"
    @select="selectSavedTask"
  />

  <SettingsModal
    v-model:visible="settingsVisible"
    :local-project-path="localProjectPath"
    @saved="onSettingsSaved"
    @select-project="() => selectLocalProject({ openDrawer: false })"
    @clear-project="clearLocalProject"
    @open-project-tree="openProjectDrawer"
  />
</template>

<style scoped src="./HomeView.css"></style>
