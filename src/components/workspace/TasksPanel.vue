<script setup>
import { Search } from '@element-plus/icons-vue'

defineProps({
  tasks: {
    type: Array,
    default: () => [],
  },
  loading: {
    type: Boolean,
    default: false,
  },
  search: {
    type: String,
    default: '',
  },
  activeTaskId: {
    type: [String, Number],
    default: null,
  },
  locked: {
    type: Boolean,
    default: false,
  },
  formatCachedAt: {
    type: Function,
    required: true,
  },
})

const emit = defineEmits([
  'update:search',
  'refresh',
  'open-folder',
  'select',
  'open-in-folder',
  'view-detail',
  'delete',
])
</script>

<template>
  <section class="panel tasks-panel">
    <div class="panel-toolbar">
      <el-input
        :model-value="search"
        clearable
        placeholder="Tìm theo ID hoặc title…"
        @update:model-value="emit('update:search', $event)"
      >
        <template #prefix>
          <el-icon><Search /></el-icon>
        </template>
      </el-input>
      <el-button :loading="loading" @click="emit('refresh')">Refresh</el-button>
      <el-button title="Mở folder gitlab_tasks trên PC" @click="emit('open-folder')">
        📂
      </el-button>
    </div>

    <el-scrollbar v-loading="loading" class="tasks-scroll">
      <div v-if="!tasks.length" class="tasks-empty">
        Chưa có task cache. Fetch issue để lưu vào gitlab_tasks/.
      </div>

      <div
        v-for="task in tasks"
        :key="task.id"
        class="task-card"
        :class="{
          active: activeTaskId != null && String(activeTaskId) === String(task.id),
          'task-card--locked': locked,
        }"
      >
        <div class="task-card-head">
          <div class="task-id-row">
            <strong
              class="task-id"
              :class="{ 'is-disabled': locked }"
              :title="locked ? 'AI đang xử lý — không thể đổi task' : ''"
              @click="!locked && emit('select', task)"
            >#{{ task.id }}</strong>
            <el-tag
              v-if="task.origin === 'local' || String(task.id).startsWith('local_')"
              size="small"
              type="warning"
              effect="plain"
              class="task-origin-tag"
            >
              Local
            </el-tag>
            <el-button
              size="small"
              class="task-open-btn"
              title="Mở file JSON trong Explorer"
              @click.stop="emit('open-in-folder', task)"
            >
              📂
            </el-button>
          </div>
          <span
            class="task-title"
            :class="{ 'is-disabled': locked }"
            :title="locked ? 'AI đang xử lý — không thể đổi task' : ''"
            @click="!locked && emit('select', task)"
          >{{ task.title }}</span>
        </div>
        <div class="task-meta">
          <span>{{ task.author || 'Unknown' }}</span>
          <span>{{ formatCachedAt(task.cachedAt) }}</span>
        </div>
        <div class="task-labels">
          <el-tag
            v-for="label in (task.labels || []).slice(0, 4)"
            :key="label"
            size="small"
            effect="plain"
          >
            {{ label }}
          </el-tag>
        </div>
        <div class="task-actions">
          <el-button
            size="small"
            type="danger"
            plain
            :disabled="locked"
            :title="locked ? 'AI đang xử lý — không thể xóa task' : ''"
            @click.stop="emit('delete', task)"
          >
            Xóa
          </el-button>
          <el-button
            size="small"
            type="primary"
            :disabled="locked"
            :title="locked ? 'AI đang xử lý — không thể đổi Active Task' : ''"
            @click.stop="emit('select', task)"
          >
            Chọn
          </el-button>
        </div>
      </div>
    </el-scrollbar>
  </section>
</template>

<style scoped>
.tasks-panel {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--ws-panel);
  border: 1px solid var(--ws-border);
  border-radius: 12px;
  overflow: hidden;
}

.panel-toolbar {
  display: flex;
  gap: 6px;
  padding: 10px 10px 8px;
  flex-shrink: 0;
  align-items: center;
  border-bottom: 1px solid var(--ws-border);
}

.panel-toolbar :deep(.el-input) {
  flex: 1;
  min-width: 0;
}

.tasks-scroll {
  flex: 1;
  min-height: 0;
  padding: 10px;
}

.tasks-empty {
  color: var(--ws-muted);
  font-size: 13px;
  padding: 24px 8px;
  text-align: center;
}

.task-card {
  border: 1px solid var(--ws-border);
  border-radius: 10px;
  padding: 12px;
  margin-bottom: 10px;
  background: var(--ws-panel-2, #0e1522);
}

.task-card.active {
  border-color: var(--ws-accent);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--ws-accent) 40%, transparent);
}

.task-card-head {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 8px;
}

.task-id-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.task-origin-tag {
  flex-shrink: 0;
  margin-right: auto;
}

.task-id {
  cursor: pointer;
  min-width: 0;
}

.task-id.is-disabled,
.task-title.is-disabled {
  cursor: not-allowed;
  opacity: 0.55;
  pointer-events: none;
}

.task-open-btn {
  flex-shrink: 0;
  margin: 0 !important;
}

.task-title {
  font-size: 13px;
  line-height: 1.35;
  cursor: pointer;
}

.task-meta {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  color: var(--ws-muted);
  margin-bottom: 8px;
}

.task-labels {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-bottom: 10px;
}

.task-actions {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  width: 100%;
}

.task-actions :deep(.el-button) {
  margin: 0 !important;
  height: 28px;
  min-height: 28px;
  padding: 0 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.task-actions :deep(.el-button + .el-button) {
  margin-left: 0 !important;
}
</style>
