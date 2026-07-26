<script setup>
import { ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { getSettings, saveSettings } from '../services/configService'
import { openExternalLink } from '../utils/openExternalLink'

const props = defineProps({
  visible: {
    type: Boolean,
    default: false,
  },
  localProjectPath: {
    type: String,
    default: '',
  },
})

const emit = defineEmits([
  'update:visible',
  'saved',
  'select-project',
  'clear-project',
  'open-project-tree',
])

const cursorKey = ref('')
const gitlabToken = ref('')
const saving = ref(false)

const CURSOR_SETTINGS_URL = 'https://cursor.com/dashboard/api'
const GITLAB_TOKEN_URL =
  'https://gitlab.com/-/user_settings/personal_access_tokens'

watch(
  () => props.visible,
  async (open) => {
    if (!open) return
    try {
      const settings = await getSettings()
      cursorKey.value = settings.cursorKey || ''
      gitlabToken.value = settings.gitlabToken || ''
    } catch (error) {
      ElMessage.error(error?.message || 'Không đọc được settings')
    }
  },
  { immediate: true }
)

const onClose = () => {
  emit('update:visible', false)
}

const onOpenTree = () => {
  emit('open-project-tree')
  onClose()
}

const onOpenExternal = (event, url) => {
  event.preventDefault()
  openExternalLink(url)
}

const onSave = async () => {
  saving.value = true
  try {
    await saveSettings({
      cursorKey: cursorKey.value,
      gitlabToken: gitlabToken.value,
    })
    ElMessage.success('Đã lưu settings')
    emit('saved')
    emit('update:visible', false)
  } catch (error) {
    ElMessage.error(error?.message || 'Lưu settings thất bại')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <el-dialog
    :model-value="visible"
    title="Settings"
    width="520px"
    destroy-on-close
    class="settings-dialog"
    @update:model-value="(v) => emit('update:visible', v)"
    @close="onClose"
  >
    <el-form label-position="top" @submit.prevent="onSave">
      <el-form-item label="Cursor API Key">
        <el-input
          v-model="cursorKey"
          type="password"
          show-password
          clearable
          placeholder="Access cursor"
          autocomplete="off"
        />
        <span class="field-hint">
          💡 Lấy Key tại: Cursor → API Keys (hoặc
          <a
            :href="CURSOR_SETTINGS_URL"
            target="_blank"
            rel="noopener noreferrer"
            @click="onOpenExternal($event, CURSOR_SETTINGS_URL)"
          >bấm vào đây ↗</a>)
        </span>
      </el-form-item>

      <el-form-item label="GitLab Access Token">
        <el-input
          v-model="gitlabToken"
          type="password"
          show-password
          clearable
          placeholder="Access gitlab"
          autocomplete="off"
        />
        <span class="field-hint">
          💡 Lấy Token tại: GitLab → Profile → Settings → Access Tokens (quyền:
          <code>read_api</code>) (hoặc
          <a
            :href="GITLAB_TOKEN_URL"
            target="_blank"
            rel="noopener noreferrer"
            @click="onOpenExternal($event, GITLAB_TOKEN_URL)"
          >bấm vào đây ↗</a>)
        </span>
      </el-form-item>

      <el-divider content-position="left">Project Local</el-divider>

      <el-form-item label="Chọn dự án tại PC">
        <div class="project-row">
          <el-input
            :model-value="localProjectPath"
            readonly
            clearable
            placeholder="Chưa chọn thư mục project trên máy…"
            @clear="emit('clear-project')"
          />
          <el-button type="primary" plain @click="emit('select-project')">
            📁 Chọn folder
          </el-button>
        </div>
        <span class="field-hint">
          Node đọc / ghi code theo project này (ví dụ repo <code>aihr_v3</code>).
          <template v-if="localProjectPath">
            ·
            <a href="#" @click.prevent="onOpenTree">Xem file tree</a>
          </template>
        </span>
      </el-form-item>
    </el-form>

    <template #footer>
      <el-button @click="onClose">Hủy</el-button>
      <el-button type="primary" :loading="saving" @click="onSave">
        Lưu
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.field-hint {
  display: block;
  margin-top: 4px;
  font-size: 11px;
  line-height: 1.45;
  color: #94a3b8;
}

.field-hint a {
  color: #60a5fa;
  text-decoration: none;
}

.field-hint a:hover {
  text-decoration: underline;
}

.field-hint code {
  font-size: 10px;
  padding: 0 3px;
  border-radius: 3px;
  background: color-mix(in srgb, #94a3b8 18%, transparent);
}

.project-row {
  display: flex;
  gap: 8px;
  width: 100%;
  align-items: center;
}

.project-row .el-input {
  flex: 1;
  min-width: 0;
}

.project-row .el-button {
  flex-shrink: 0;
}
</style>
