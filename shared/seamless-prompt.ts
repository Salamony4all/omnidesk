import type { ChatImageAttachment, ChatStreamItem } from './types.ts';

export const OPTIMISTIC_MESSAGE_PREFIX = 'opt_u_';
const OPTIMISTIC_DEDUPE_WINDOW_MS = 60_000;

export function isOptimisticMessageId(id: string | undefined | null): boolean {
  return typeof id === 'string' && id.startsWith(OPTIMISTIC_MESSAGE_PREFIX);
}

export function createOptimisticUserMessage(
  text: string,
  attachments?: ChatImageAttachment[],
  now = Date.now(),
): ChatStreamItem {
  const item: ChatStreamItem = {
    id: `${OPTIMISTIC_MESSAGE_PREFIX}${now}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date(now).toISOString(),
    role: 'user',
    text: text.trim(),
  };
  if (attachments && attachments.length > 0) {
    item.attachments = attachments;
  }
  return item;
}

/**
 * Merges an incoming server message into the chat list while deduplicating any
 * matching optimistic user bubble so prompts render at 0ms without double bubbles.
 */
export function mergeIncomingMessage(
  messages: ChatStreamItem[],
  incoming: ChatStreamItem,
  maxItems?: number,
): ChatStreamItem[] {
  if (messages.some((m) => m.id === incoming.id)) {
    return messages;
  }

  let next: ChatStreamItem[];
  if (incoming.role === 'user') {
    const incomingText = (incoming.text || '').trim();
    const incomingTs = Date.parse(incoming.timestamp) || Date.now();
    const matchIdx = messages.findIndex((m) => {
      if (!isOptimisticMessageId(m.id) || m.role !== 'user') return false;
      if ((m.text || '').trim() !== incomingText) return false;
      const optTs = Date.parse(m.timestamp) || incomingTs;
      return Math.abs(incomingTs - optTs) <= OPTIMISTIC_DEDUPE_WINDOW_MS;
    });
    if (matchIdx >= 0) {
      next = [...messages];
      next[matchIdx] = incoming;
    } else {
      next = [...messages, incoming];
    }
  } else {
    next = [...messages, incoming];
  }

  if (maxItems && maxItems > 0 && next.length > maxItems) {
    return next.slice(-maxItems);
  }
  return next;
}

export function removeOptimisticMessage(
  messages: ChatStreamItem[],
  optimisticId: string,
): ChatStreamItem[] {
  if (!messages.some((m) => m.id === optimisticId)) return messages;
  return messages.filter((m) => m.id !== optimisticId);
}

/**
 * Identifies transient PC/Phone transport errors where one silent session revive +
 * retry can transparently recover the user's prompt without interruption.
 */
export function isRecoverableRemotePromptError(
  status?: number | null,
  message?: string | null,
): boolean {
  if (status === 401 || status === 408 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const normalized = (message || '').toLowerCase();
  return (
    normalized.includes('unauthorized') ||
    normalized.includes('failed to fetch') ||
    normalized.includes('networkerror') ||
    normalized.includes('load failed') ||
    normalized.includes('network request failed') ||
    normalized.includes('session expired') ||
    normalized.includes('econnreset') ||
    normalized.includes('socket')
  );
}

/**
 * Restores a failed prompt back into the composer only if the user has not
 * already started typing something else.
 */
export function resolveRestoredDraft(currentInput: string, failedPrompt: string): string {
  return currentInput.trim().length === 0 ? failedPrompt : currentInput;
}
