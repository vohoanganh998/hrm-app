<script setup>
import { ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { getTaskById } from '../../services/gitlabService'

const props = defineProps({
  visible: {
    type: Boolean,
    default: false,
  },
  /** Issue id để load full detail */
  taskId: {
    type: [String, Number],
    default: null,
  },
  /** Khóa nút chọn khi AI đang xử lý */
  selectDisabled: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits(['update:visible', 'select'])

const loading = ref(false)
const task = ref(null)

const formatCachedAt = (iso) => {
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

const dialogTitle = () => {
  if (!task.value) return 'Chi tiết Task'
  return `#${task.value.id} — ${task.value.title}`
}

const loadDetail = async (id) => {
  if (id == null || id === '') {
    task.value = null
    return
  }
  loading.value = true
  task.value = null
  try {
    task.value = await getTaskById(id)
  } catch (error) {
    ElMessage.error(error?.message || 'Không tải chi tiết task')
    emit('update:visible', false)
  } finally {
    loading.value = false
  }
}

watch(
  () => [props.visible, props.taskId],
  ([open, id]) => {
    if (open && id != null && id !== '') {
      loadDetail(id)
    }
    if (!open) {
      task.value = null
    }
  },
  { immediate: true }
)

const onClose = () => {
  emit('update:visible', false)
}

const onSelect = () => {
  if (!task.value || props.selectDisabled) return
  emit('select', task.value)
  emit('update:visible', false)
}
</script>

<template>
  <el-dialog
    :model-value="visible"
    :title="dialogTitle()"
    width="640px"
    class="task-detail-dialog"
    destroy-on-close
    append-to-body
    @update:model-value="(v) => emit('update:visible', v)"
    @close="onClose"
  >
    <div v-loading="loading" class="detail-body">
      <template v-if="task">
        <el-descriptions :column="1" border size="small">
          <el-descriptions-item label="Author">
            {{ task.author || '—' }}
          </el-descriptions-item>
          <el-descriptions-item label="Cached at">
            {{ formatCachedAt(task.cachedAt) }}
          </el-descriptions-item>
          <el-descriptions-item label="Labels">
            <el-tag
              v-for="label in task.labels || []"
              :key="label"
              size="small"
              class="detail-label"
            >
              {{ label }}
            </el-tag>
            <span v-if="!(task.labels || []).length">—</span>
          </el-descriptions-item>
        </el-descriptions>

        <div class="detail-desc-label">Description (đã lọc ảnh/video · gồm comments)</div>
        <div class="detail-desc-scroll">
          <pre class="detail-desc">{{ task.description || '(empty)' }}</pre>
        </div>
      </template>
    </div>

    <template #footer>
      <el-button @click="onClose">Đóng</el-button>
      <el-button
        type="primary"
        :disabled="!task || selectDisabled"
        :title="selectDisabled ? 'AI đang xử lý — không thể đổi Active Task' : ''"
        @click="onSelect"
      >
        🚀 Chọn Task này
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.detail-body {
  min-height: 160px;
}

.detail-label {
  margin-right: 4px;
  margin-bottom: 4px;
}

.detail-desc-label {
  margin: 14px 0 8px;
  font-weight: 600;
  font-size: 13px;
}

.detail-desc-scroll {
  max-height: 360px;
  overflow-y: auto;
  border: 1px solid var(--el-border-color, #1e293b);
  border-radius: 8px;
  padding: 10px 12px;
  background: var(--el-fill-color-blank, #0e1522);
}

.detail-desc {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.45;
}
</style>
