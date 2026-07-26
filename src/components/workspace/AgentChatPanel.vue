<script setup>
import { nextTick, ref, watch } from 'vue'

const props = defineProps({
  messages: {
    type: Array,
    default: () => [],
  },
  quickPrompts: {
    type: Array,
    default: () => [],
  },
  placeholder: {
    type: String,
    default: 'Nhập prompt…',
  },
  disabled: {
    type: Boolean,
    default: false,
  },
  loading: {
    type: Boolean,
    default: false,
  },
  /** Đang phân tích AI — nút Send thành Dừng */
  analyzing: {
    type: Boolean,
    default: false,
  },
  actionButtons: {
    type: Array,
    default: () => [],
  },
})

const emit = defineEmits(['send', 'prompt', 'action', 'cancel', 'reset'])

const chatInput = defineModel('chatInput', { type: String, default: '' })
const chatScrollRef = ref(null)

const formatHtml = (content) =>
  String(content || '')
    .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
    .replace(/\n/g, '<br>')

const scrollToBottom = async () => {
  await nextTick()
  const wrap = chatScrollRef.value?.wrapRef
  if (wrap) wrap.scrollTop = wrap.scrollHeight
}

watch(
  () => props.messages.length,
  () => {
    scrollToBottom()
  }
)

watch(
  () =>
    props.messages.map((m) => `${m.content}|${m.streaming ? 1 : 0}`).join('\n'),
  () => {
    scrollToBottom()
  }
)

const onSend = () => {
  if (props.analyzing) {
    emit('cancel')
    return
  }
  if (props.disabled || props.loading) return
  emit('send')
}

const onPrompt = (prompt) => {
  if (props.disabled || props.loading) return
  emit('prompt', prompt)
}

const onAction = (actionId) => {
  if (props.disabled || props.loading) return
  emit('action', actionId)
}

const onReset = () => {
  if (props.analyzing || props.loading) return
  emit('reset')
}

defineExpose({ scrollToBottom })
</script>

<template>
  <section class="panel chat-panel">
    <div class="panel-head">
      <div class="panel-head-left">
        <span>Agent Chat</span>
        <el-tag size="small" type="info" effect="plain">Interactive</el-tag>
      </div>
      <div class="panel-head-right">
        <el-button
          size="small"
          plain
          :disabled="disabled || loading || analyzing"
          title="Xóa hội thoại và tạo lại Agent session"
          @click="onReset"
        >
          Reset
        </el-button>
      </div>
    </div>

    <el-scrollbar ref="chatScrollRef" class="chat-scroll">
      <div class="chat-list">
        <div
          v-for="msg in messages"
          :key="msg.id"
          class="bubble-row"
          :class="msg.role"
        >
          <div class="bubble">
            <div class="bubble-meta">
              <strong>{{ msg.role === 'user' ? 'You' : 'Orbit Agent' }}</strong>
              <span>{{ msg.time }}</span>
            </div>
            <div class="bubble-text">
              <template v-if="msg.streaming && !msg.content">
                <span class="typing-dots" aria-label="Đang gõ">
                  <i /><i /><i />
                </span>
              </template>
              <template v-else>
                <span v-html="formatHtml(msg.content)" />
                <span
                  v-if="msg.streaming && msg.content"
                  class="typing-caret"
                  aria-hidden="true"
                />
              </template>
            </div>
          </div>
        </div>
      </div>
    </el-scrollbar>

    <div
      v-if="actionButtons.length"
      class="action-bar"
      :class="{ 'is-disabled': disabled }"
    >
      <el-button
        v-for="btn in actionButtons"
        :key="btn.id"
        :type="btn.type || 'primary'"
        :disabled="disabled"
        :loading="loading"
        @click="onAction(btn.id)"
      >
        {{ btn.label }}
      </el-button>
    </div>

    <div
      class="chips"
      :class="{ 'is-disabled': disabled }"
      :aria-disabled="disabled ? 'true' : undefined"
    >
      <el-tag
        v-for="prompt in quickPrompts"
        :key="prompt"
        class="chip"
        effect="plain"
        round
        :disable-transitions="true"
        @click="onPrompt(prompt)"
      >
        {{ prompt }}
      </el-tag>
    </div>

    <div class="chat-input-row">
      <el-input
        v-model="chatInput"
        type="textarea"
        :rows="1"
        resize="none"
        class="chat-textarea"
        :placeholder="analyzing ? 'Đang phân tích… bấm Dừng để hủy' : placeholder"
        :disabled="disabled"
        @keydown.enter.exact.prevent="onSend"
      />
      <el-button
        :type="analyzing ? 'warning' : 'primary'"
        class="chat-send-btn"
        :class="{ 'is-stop': analyzing }"
        :disabled="analyzing ? false : disabled"
        :loading="analyzing ? false : loading"
        :title="analyzing ? 'Dừng phân tích' : 'Gửi'"
        @click="onSend"
      >
        <template v-if="analyzing">⏹</template>
        <el-icon v-else-if="!loading"><Promotion /></el-icon>
      </el-button>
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

.chat-panel {
  width: 100%;
  height: 100%;
  min-width: 0;
}

.panel-head {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--ws-border);
  font-weight: 600;
  font-size: 13px;
}

.panel-head-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.panel-head-right {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

.chat-scroll {
  flex: 1;
  min-height: 0;
  padding: 12px 14px;
}

.chat-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.bubble-row {
  display: flex;
}

.bubble-row.user {
  justify-content: flex-end;
}

.bubble {
  max-width: 88%;
  padding: 10px 12px;
  border-radius: 12px;
  background: var(--ws-panel-2);
  border: 1px solid var(--ws-border);
}

.bubble-row.user .bubble {
  background: color-mix(in srgb, var(--ws-accent) 22%, var(--ws-panel-2));
  border-color: color-mix(in srgb, var(--ws-accent) 40%, var(--ws-border));
}

.bubble-meta {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 4px;
  font-size: 11px;
  color: var(--ws-muted);
}

.bubble-text {
  font-size: 13px;
  line-height: 1.45;
  white-space: pre-wrap;
}

.typing-caret {
  display: inline-block;
  width: 2px;
  height: 1em;
  margin-left: 2px;
  vertical-align: text-bottom;
  background: var(--ws-accent, #3b82f6);
  animation: caret-blink 1s step-end infinite;
}

.typing-dots {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 1.2em;
}

.typing-dots i {
  display: block;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--ws-muted, #94a3b8);
  animation: typing-bounce 1.2s ease-in-out infinite;
}

.typing-dots i:nth-child(2) {
  animation-delay: 0.15s;
}

.typing-dots i:nth-child(3) {
  animation-delay: 0.3s;
}

@keyframes caret-blink {
  50% {
    opacity: 0;
  }
}

@keyframes typing-bounce {
  0%,
  60%,
  100% {
    transform: translateY(0);
    opacity: 0.45;
  }
  30% {
    transform: translateY(-3px);
    opacity: 1;
  }
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 0 14px 10px;
}

.action-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 0 14px 10px;
}

.action-bar.is-disabled {
  opacity: 0.55;
  pointer-events: none;
}

.chip {
  font-size: 12px;
  cursor: pointer;
}

.chips.is-disabled {
  opacity: 0.45;
  pointer-events: none;
  cursor: not-allowed;
  user-select: none;
}

.chips.is-disabled .chip {
  cursor: not-allowed;
}

.chat-input-row {
  --chat-send-h: 32px;
  display: flex;
  gap: 8px;
  padding: 0 14px 14px;
  align-items: flex-end;
}

.chat-textarea {
  flex: 1;
  min-width: 0;
  height: auto;
}

/* Default cao đúng bằng nút Send; gõ dài thì tự nở tới 200px rồi scroll */
.chat-input-row :deep(.el-textarea__inner) {
  field-sizing: content;
  min-height: var(--chat-send-h) !important;
  max-height: 200px !important;
  resize: none;
  overflow-y: auto !important;
  box-sizing: border-box;
  font-size: 13px;
  line-height: 20px;
  padding: 5px 11px !important;
}

.chat-send-btn {
  flex: 0 0 auto;
  width: var(--chat-send-h);
  height: var(--chat-send-h);
  min-height: var(--chat-send-h);
  padding: 0;
  margin: 0;
}

.chat-send-btn.is-stop {
  font-size: 14px;
  line-height: 1;
}
</style>
