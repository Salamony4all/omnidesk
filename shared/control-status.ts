import type { ArbiterState, ProvidersPublicState } from './types.ts';

export function controlLabel(state: ArbiterState) {
  if (state.hardStopped) return 'Hard stop';
  if (state.pendingConfirmation) return 'Approval needed';
  if (state.pauseForUser) return 'Your turn';
  if (state.humanIdleYielding) return 'Waiting for you';
  if (state.activeController === 'mcp_host') return state.activeHostName || 'MCP host';
  if (state.activeController === 'text_chat') return 'Omni';
  if (state.activeController === 'live_voice') return 'Live Voice';
  return state.hostPausedByUser ? 'Host paused' : 'You';
}

export function modelSetup(state: ProvidersPublicState) {
  const provider = state.providers[state.activeProvider];
  if (
    provider.id !== 'ollama' &&
    !provider.verified &&
    !Object.values(provider.slots).some((s) => s?.configured)
  )
    return 'Connect ' + provider.name;
  if (!provider.selectedModel) return 'Choose a model';
  if (!provider.verified) return 'Check connection';
  return null;
}
