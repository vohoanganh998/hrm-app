<script setup>
import { computed, nextTick, ref, watch } from 'vue'

const props = defineProps({
  logs: {
    type: Array,
    default: () => [],
  },
  /** 'live' | 'mock' | 'mixed' | null */
  aiSource: {
    type: String,
    default: null,
  },
  aiMockReason: {
    type: String,
    default: '',
  },
})

const logScrollRef = ref(null)

const levelBadge = (level) => {
  if (level === 'ok') return { type: 'success', label: 'OK' }
  if (level === 'warn') return { type: 'warning', label: 'WARN' }
  if (level === 'error') return { type: 'danger', label: 'ERR' }
  if (level === 'mock') return { type: 'warning', label: 'MOCK' }
  if (level === 'ai') return { type: 'primary', label: 'AI' }
  if (level === 'node') return { type: 'success', label: 'NODE' }
  return { type: 'info', label: 'INFO' }
}

const sourceTag = computed(() => {
  if (props.aiSource === 'mock') {
    return { type: 'warning', label: '⚠ MOCK DATA' }
  }
  if (props.aiSource === 'mixed') {
    return { type: 'warning', label: '⚠ MIXED (có mock)' }
  }
  if (props.aiSource === 'live') {
    return { type: 'success', label: '● AI LIVE' }
  }
  return { type: 'info', label: 'Idle' }
})

const showMockBanner = computed(
  () => props.aiSource === 'mock' || props.aiSource === 'mixed'
)

const scrollToBottom = async () => {
  await nextTick()
  const wrap = logScrollRef.value?.wrapRef
  if (wrap) wrap.scrollTop = wrap.scrollHeight
}

watch(
  () => props.logs.length,
  () => {
    scrollToBottom()
  }
)

defineExpose({ scrollToBottom })
</script>

<template>
  <section class="logs-panel">
    <div class="terminal-bar">
      <span class="dot red" />
      <span class="dot yellow" />
      <span class="dot green" />
      <span class="terminal-title">agent · logs</span>
      <el-tag size="small" effect="dark" :type="sourceTag.type" class="source-tag">
        {{ sourceTag.label }}
      </el-tag>
    </div>

    <div v-if="showMockBanner" class="mock-banner">
      <strong>AI không thành công → đang dùng MOCK DATA</strong>
      <p v-if="aiMockReason" class="mock-reason">{{ aiMockReason }}</p>
    </div>

    <el-scrollbar ref="logScrollRef" class="terminal-scroll">
      <div v-for="log in logs" :key="log.id" class="log-line">
        <span class="log-time">{{ log.time }}</span>
        <el-tag
          size="small"
          effect="dark"
          :type="levelBadge(log.level).type"
          class="log-badge"
        >
          {{ levelBadge(log.level).label }}
        </el-tag>
        <span
          class="log-text"
          :class="{
            'is-mock': log.level === 'mock',
            'is-ai': log.level === 'ai',
            'is-node': log.level === 'node',
          }"
        >{{ log.text }}</span>
      </div>
    </el-scrollbar>
  </section>
</template>

<style scoped>
.logs-panel {
  min-width: 0;
  min-height: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--ws-terminal, #070b12);
  border: 1px solid var(--ws-border, #1e293b);
  border-radius: 10px;
  overflow: hidden;
  color: #cbd5e1;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

.terminal-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  background: #111827;
  border-bottom: 1px solid #1f2937;
  flex-shrink: 0;
}

.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.dot.red {
  background: #ef4444;
}
.dot.yellow {
  background: #f59e0b;
}
.dot.green {
  background: #22c55e;
}

.terminal-title {
  margin-left: 6px;
  font-size: 11px;
  color: #94a3b8;
}

.source-tag {
  margin-left: auto;
}

.terminal-scroll {
  flex: 1;
  min-height: 0;
  padding: 8px 10px 12px;
}

.log-line {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-bottom: 8px;
  font-size: 12px;
  line-height: 1.4;
}

.log-time {
  color: #64748b;
  flex: 0 0 auto;
}

.log-badge {
  flex: 0 0 auto;
}

.log-text {
  color: #e2e8f0;
  word-break: break-word;
}

.log-text.is-mock {
  color: #fbbf24;
}

.log-text.is-ai {
  color: #93c5fd;
}

.log-text.is-node {
  color: #86efac;
}

.mock-banner {
  flex: 0 0 auto;
  margin: 8px 10px 0;
  padding: 8px 10px;
  border-radius: 6px;
  border: 1px solid color-mix(in srgb, #f59e0b 55%, transparent);
  background: color-mix(in srgb, #f59e0b 14%, transparent);
  font-size: 11px;
  line-height: 1.4;
}

.mock-banner strong {
  display: block;
  margin-bottom: 2px;
  color: #fbbf24;
}

.mock-reason {
  margin: 0;
  color: #fcd34d;
  word-break: break-word;
}
</style>
