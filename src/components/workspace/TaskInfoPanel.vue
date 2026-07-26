<script setup>
import { computed, reactive, watch } from 'vue'

const props = defineProps({
  task: {
    type: Object,
    default: null,
  },
  saving: {
    type: Boolean,
    default: false,
  },
  disabled: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits(['save', 'analyze', 'update:draft', 'clear'])

const form = reactive({
  title: '',
  description: '',
  labels: [],
  author: '',
  id: null,
})

const hasContent = computed(
  () =>
    form.id != null ||
    Boolean(String(form.title || '').trim()) ||
    Boolean(String(form.description || '').trim()) ||
    (Array.isArray(form.labels) && form.labels.length > 0)
)

const hasTitle = computed(() => Boolean(String(form.title || '').trim()))
const hasDescription = computed(() =>
  Boolean(String(form.description || '').trim())
)

const syncFromTask = (task) => {
  if (!task) {
    form.id = null
    form.title = ''
    form.description = ''
    form.labels = []
    form.author = ''
    return
  }
  form.id = task.id ?? null
  form.title = task.title || ''
  form.description = task.description || ''
  form.labels = Array.isArray(task.labels) ? [...task.labels] : []
  form.author = task.author || ''
}

watch(
  () =>
    props.task
      ? `${props.task.id ?? 'new'}|${props.task.cachedAt || ''}|${props.task.sourceUrl || ''}|${props.task._blankKey || ''}|${props.task._syncKey || ''}|${String(props.task.description || '').length}|${(props.task.comments || []).length}`
      : '',
  () => {
    syncFromTask(props.task)
  },
  { immediate: true }
)

const payload = () => ({
  id: form.id,
  title: form.title,
  description: form.description,
  labels: [...form.labels],
  author: form.author || 'Local',
})

watch(
  form,
  () => {
    emit('update:draft', payload())
  },
  { deep: true }
)

/** Save: cần title */
const canSave = computed(() => hasTitle.value)

/** Analysis: cần đủ title + description */
const canAnalyze = computed(() => hasTitle.value && hasDescription.value)

/** Chỉ hiện Author/Labels khi có data thật (task GitLab) — task local / form trống thì ẩn */
const showMetaRow = computed(() => {
  const author = String(form.author || '').trim()
  const hasAuthor =
    Boolean(author) && author !== 'Local' && author !== '—'
  const labels = (form.labels || []).filter(
    (l) => String(l || '').trim() && String(l) !== 'Local'
  )
  return hasAuthor || labels.length > 0
})

const onSave = () => {
  if (!canSave.value || props.saving || props.disabled) return
  emit('save', payload())
}

const onAnalyze = () => {
  if (!canAnalyze.value || props.saving || props.disabled) return
  emit('analyze', payload())
}

const onClear = () => {
  if (props.saving || props.disabled) return
  emit('clear')
}

defineExpose({ payload, syncFromTask })
</script>

<template>
  <section class="panel task-info-panel">
    <div class="panel-head">
      <div class="panel-head-left">
        <span>Task Info</span>
        <el-tag
          v-if="form.id != null"
          size="small"
          type="success"
          effect="plain"
        >
          #{{ form.id }}
        </el-tag>
        <el-tag v-else size="small" type="info" effect="plain">
          Chưa lưu
        </el-tag>
      </div>
      <div class="panel-head-actions">
        <el-button
          size="small"
          :disabled="!hasContent || disabled || saving"
          title="Xóa hết form + bỏ chọn task đang chọn"
          @click="onClear"
        >
          Clear
        </el-button>
        <el-button
          size="small"
          :plain="!canSave"
          :loading="saving"
          :disabled="!canSave || disabled || saving"
          :title="
            !hasTitle
              ? 'Nhập title để Save'
              : form.id != null
                ? 'Lưu vào task đang chọn'
                : 'Lưu thành task mới'
          "
          @click="onSave"
        >
          Save
        </el-button>
        <el-button
          v-if="canAnalyze"
          size="small"
          type="primary"
          :loading="saving"
          :disabled="disabled || saving"
          title="Lưu task rồi chạy phân tích AI"
          @click="onAnalyze"
        >
          Analysis
        </el-button>
      </div>
    </div>

    <div class="task-body">
      <p class="task-tip">
        <strong>Save</strong> cần title.
        <strong>Analysis</strong> hiện khi có đủ title + description (lưu rồi phân tích AI).
        <template v-if="form.id != null"> Save = cập nhật task đang chọn.</template>
        <template v-else> Save = tạo task mới.</template>
      </p>

      <div class="field">
        <label class="field-label">Title</label>
        <el-input
          v-model="form.title"
          clearable
          placeholder="Tiêu đề task…"
          :disabled="disabled || saving"
        />
      </div>

      <div v-if="showMetaRow" class="field meta-row">
        <div v-if="form.author && form.author !== 'Local'" class="meta-block">
          <label class="field-label">Author</label>
          <el-tag effect="plain" type="info" round size="small">
            {{ form.author }}
          </el-tag>
        </div>
        <div
          v-if="form.labels?.filter((l) => l && l !== 'Local').length"
          class="meta-block meta-labels"
        >
          <label class="field-label">Labels</label>
          <div class="labels-wrap">
            <el-tag
              v-for="label in form.labels.filter((l) => l && l !== 'Local')"
              :key="label"
              size="small"
              effect="plain"
            >
              {{ label }}
            </el-tag>
          </div>
        </div>
      </div>

      <div class="field desc-field">
        <label class="field-label">Description</label>
        <el-input
          v-model="form.description"
          type="textarea"
          resize="none"
          placeholder="Mô tả task…"
          :disabled="disabled || saving"
          class="desc-textarea"
        />
      </div>
    </div>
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

.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--ws-border);
  flex-shrink: 0;
}

.panel-head-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-weight: 600;
  font-size: 13px;
}

.panel-head-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.panel-head-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}

.task-tip {
  margin: 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--ws-muted, #94a3b8);
  flex-shrink: 0;
}

.task-body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 12px 14px 14px;
  gap: 12px;
  overflow: hidden;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex-shrink: 0;
}

.field-label {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  color: var(--ws-muted, #94a3b8);
}

.meta-row {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 18px;
}

.meta-labels {
  flex: 1;
  min-width: 120px;
}

.labels-wrap {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.muted {
  color: var(--ws-muted, #64748b);
  font-size: 13px;
}

.desc-field {
  flex: 1;
  min-height: 0;
}

.desc-field :deep(.el-textarea) {
  height: 100%;
}

.desc-field :deep(.el-textarea__inner) {
  height: 100% !important;
  min-height: 120px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12.5px;
  line-height: 1.5;
  resize: none;
  /* Firefox */
  scrollbar-width: thin;
  scrollbar-color: rgba(148, 163, 184, 0.55) transparent;
}

/* Scrollbar Description — thumb nhỏ, bo tròn rõ */
.desc-field :deep(.el-textarea__inner::-webkit-scrollbar) {
  width: 10px;
}

.desc-field :deep(.el-textarea__inner::-webkit-scrollbar-track) {
  background: transparent;
  margin: 4px 0;
}

.desc-field :deep(.el-textarea__inner::-webkit-scrollbar-thumb) {
  background: rgba(148, 163, 184, 0.5);
  border-radius: 999px;
  border: 2px solid transparent;
  background-clip: padding-box;
  min-height: 28px;
}

.desc-field :deep(.el-textarea__inner::-webkit-scrollbar-thumb:hover) {
  background: rgba(148, 163, 184, 0.78);
  border: 2px solid transparent;
  background-clip: padding-box;
}

.workspace.is-light .desc-field :deep(.el-textarea__inner) {
  scrollbar-color: rgba(100, 116, 139, 0.55) transparent;
}

.workspace.is-light .desc-field :deep(.el-textarea__inner::-webkit-scrollbar-thumb) {
  background: rgba(100, 116, 139, 0.5);
  border: 2px solid transparent;
  background-clip: padding-box;
}

.workspace.is-light .desc-field :deep(.el-textarea__inner::-webkit-scrollbar-thumb:hover) {
  background: rgba(100, 116, 139, 0.75);
  border: 2px solid transparent;
  background-clip: padding-box;
}
</style>
