/**
 * Standalone test: reuse một Agent.create() qua 3 lần send().
 *
 * Không đụng production code. Chạy:
 *   npm run test:agent
 *
 * Env (optional):
 *   PROJECT_PATH / CWD  — cwd cho local agent (mặc định process.cwd())
 *   CURSOR_MODEL        — mặc định composer-2.5
 *   CONFIG_PATH         — giống server (config.txt)
 *   CURSOR_AGENT_STORE  — giống cursorChat.js
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Agent, Cursor, JsonlLocalAgentStore } from '@cursor/sdk'
import { readSettingsFromFile } from '../configStore.js'

const DEFAULT_MODEL = process.env.CURSOR_MODEL || 'composer-2.5'

function getLocalAgentStore() {
  const root =
    process.env.CURSOR_AGENT_STORE?.trim() ||
    path.join(os.homedir(), '.hr-orbit', 'cursor-agent-store')
  fs.mkdirSync(root, { recursive: true })
  return new JsonlLocalAgentStore(root)
}

function resolveCwd() {
  const fromEnv = (
    process.env.PROJECT_PATH ||
    process.env.CWD ||
    ''
  ).trim()
  if (fromEnv) return path.resolve(fromEnv)
  const arg = process.argv[2]
  if (arg && !arg.startsWith('-')) return path.resolve(arg)
  return process.cwd()
}

function logRun(label, run, result) {
  console.log(`\n--- ${label} ---`)
  console.log('run.id:', run?.id)
  console.log('run.agentId:', run?.agentId)
  console.log('result.status:', result?.status)
  console.log('result.durationMs:', result?.durationMs)
  console.log('result.model:', result?.model)
  console.log('result.usage:', result?.usage ?? '(none)')
  console.log('result.result:', result?.result)
  if (result?.error) console.log('result.error:', result.error)
}

async function main() {
  const { cursorKey } = readSettingsFromFile()
  if (!cursorKey?.trim()) {
    console.error(
      'Thiếu Cursor API Key. Điền config.txt (Access cursor=...) hoặc CONFIG_PATH.'
    )
    process.exit(1)
  }

  const cwd = resolveCwd()
  const store = getLocalAgentStore()
  Cursor.configure({
    local: { store },
  })

  console.log('[test-agent-create] cwd:', cwd)
  console.log('[test-agent-create] model:', DEFAULT_MODEL)
  console.log(
    '[test-agent-create] store:',
    process.env.CURSOR_AGENT_STORE?.trim() ||
      path.join(os.homedir(), '.hr-orbit', 'cursor-agent-store')
  )

  console.time('Agent Create Time')
  const agent = await Agent.create({
    apiKey: String(cursorKey).trim(),
    model: { id: DEFAULT_MODEL },
    name: 'hr-orbit-test-agent-create',
    local: {
      cwd,
      store,
    },
  })
  console.timeEnd('Agent Create Time')

  const agentId0 = agent.agentId
  console.log('agent.agentId (after create):', agentId0)

  // --- send 1 ---
  console.time('Send #1 Time')
  const run1 = await agent.send('Chỉ trả lời đúng chữ OK.')
  const result1 = await run1.wait()
  console.timeEnd('Send #1 Time')
  logRun('send-1', run1, result1)

  // --- send 2 ---
  console.time('Send #2 Time')
  const run2 = await agent.send('2 + 2 = ? Chỉ trả lời đúng kết quả.')
  const result2 = await run2.wait()
  console.timeEnd('Send #2 Time')
  logRun('send-2', run2, result2)

  // --- send 3 (context check) ---
  console.time('Send #3 Time')
  const run3 = await agent.send('Lúc nãy câu đầu tiên tôi bảo trả lời gì?')
  const result3 = await run3.wait()
  console.timeEnd('Send #3 Time')
  logRun('send-3', run3, result3)

  const ids = [run1.agentId, run2.agentId, run3.agentId, agent.agentId]
  const sameAgentId = ids.every((id) => id === agentId0)

  console.log('\n========== CHECK ==========')
  console.log('agentId ổn định qua 3 send?', sameAgentId, {
    create: agentId0,
    send1: run1.agentId,
    send2: run2.agentId,
    send3: run3.agentId,
    after: agent.agentId,
  })
  console.log(
    'Context (send #3 nhớ "OK")?',
    /OK/i.test(String(result3?.result || ''))
      ? 'CÓ vẻ giữ context (có chữ OK trong answer)'
      : 'KHÔNG rõ / không thấy OK — đọc result.result ở trên'
  )
  console.log(
    'durationMs: #1=',
    result1?.durationMs,
    '#2=',
    result2?.durationMs,
    '#3=',
    result3?.durationMs
  )
  console.log(
    '(So sánh nhanh hơn: xem console.time Send #1/#2/#3 và durationMs.)'
  )
  console.log('============================\n')

  await agent[Symbol.asyncDispose]()
  console.log('[test-agent-create] disposed OK')
}

main().catch((err) => {
  console.error('[test-agent-create] FAILED:', err?.message || err)
  if (err?.stack) console.error(err.stack)
  process.exit(1)
})
