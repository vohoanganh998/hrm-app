/**
 * Orchestrator brain — Node decides workflow; Worker (Cursor SDK) only executes AI turns.
 *
 * @param {'analyze'|'propose'|'revise'|'implement'|'generateTests'|'chat'|'chatEnd'} command
 * @param {object} payload
 * @param {{ onDelta?: (text: string) => void }} [io]
 */
import { runAnalyze } from './workflows/analyze.js'
import { runPropose } from './workflows/propose.js'
import { runRevise } from './workflows/revise.js'
import { runImplement } from './workflows/implement.js'
import { runApplyPatches } from './workflows/applyPatches.js'
import { runGenerateTests } from './workflows/generateTests.js'
import { runChat, runChatEnd } from './workflows/chat.js'
import { OrchestratorError } from './json.js'

export { OrchestratorError }

export async function runOrchestrator(command, payload = {}, io = {}) {
  const cmd = String(command || '').trim()

  switch (cmd) {
    case 'analyze':
      return runAnalyze(payload)
    case 'propose':
      return runPropose(payload)
    case 'revise':
      return runRevise(payload)
    case 'implement':
      return runImplement(payload)
    case 'applyPatches':
      return runApplyPatches(payload)
    case 'generateTests':
      return runGenerateTests(payload)
    case 'chat':
      return runChat(payload, io)
    case 'chatEnd':
      return runChatEnd(payload)
    default:
      throw new OrchestratorError(
        `Unknown orchestrator command: ${cmd || '(empty)'}`,
        'CONFIG'
      )
  }
}
