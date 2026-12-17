import type { ChatImageAttachment } from './types.ts';

export interface ComposerEditResult {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

const ALLOWED_IMAGE_DATA_URL_RE =
  /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/i;

export const MAX_CHAT_ATTACHMENTS = 4;
export const MAX_ATTACHMENT_DATA_URL_CHARS = 8_500_000; // ~6MB binary image

/**
 * Handles Shift+Enter newline insertion in the multi-line chat composer with
 * automatic continuation of bullet (`- `, `* `, `• `) and numbered (`1. `) lists.
 * Pressing Shift+Enter on an empty bullet exits the list cleanly.
 */
export function applyComposerNewline(
  value: string,
  selectionStart: number,
  selectionEnd: number,
): ComposerEditResult {
  const start = Math.max(0, Math.min(selectionStart, value.length));
  const end = Math.max(start, Math.min(selectionEnd, value.length));
  const before = value.slice(0, start);
  const after = value.slice(end);

  const lineStart = before.lastIndexOf('\n') + 1;
  const currentLine = before.slice(lineStart);

  // Empty bullet or numbered prefix -> exit list cleanly
  const emptyListMatch = currentLine.match(/^(\s*)(?:[-*•]|\d+\.)\s*$/);
  if (emptyListMatch && currentLine.trim().length > 0) {
    const nextBefore = before.slice(0, lineStart);
    const nextValue = `${nextBefore}${after}`;
    return {
      value: nextValue,
      selectionStart: nextBefore.length,
      selectionEnd: nextBefore.length,
    };
  }

  // Numbered list continuation (1. -> 2. )
  const numMatch = currentLine.match(/^(\s*)(\d+)\.\s+/);
  if (numMatch) {
    const indent = numMatch[1];
    const nextNum = Number(numMatch[2]) + 1;
    const insertion = `\n${indent}${nextNum}. `;
    const nextValue = `${before}${insertion}${after}`;
    const caret = before.length + insertion.length;
    return { value: nextValue, selectionStart: caret, selectionEnd: caret };
  }

  // Bullet list continuation (- , * , • )
  const bulletMatch = currentLine.match(/^(\s*)([-*•])\s+/);
  if (bulletMatch) {
    const indent = bulletMatch[1];
    const marker = bulletMatch[2];
    const insertion = `\n${indent}${marker} `;
    const nextValue = `${before}${insertion}${after}`;
    const caret = before.length + insertion.length;
    return { value: nextValue, selectionStart: caret, selectionEnd: caret };
  }

  const nextValue = `${before}\n${after}`;
  const caret = before.length + 1;
  return { value: nextValue, selectionStart: caret, selectionEnd: caret };
}

/**
 * Toggles `- ` bullet prefixes across the currently active or selected line(s).
 * If the composer is empty, inserts `- ` ready for typing.
 */
export function toggleBulletListAtSelection(
  value: string,
  selectionStart: number,
  selectionEnd: number,
): ComposerEditResult {
  const start = Math.max(0, Math.min(selectionStart, value.length));
  const end = Math.max(start, Math.min(selectionEnd, value.length));

  if (!value) {
    return { value: '- ', selectionStart: 2, selectionEnd: 2 };
  }

  const blockStart = value.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
  const nextNewline = value.indexOf('\n', end);
  const blockEnd = nextNewline === -1 ? value.length : nextNewline;

  const selectedBlock = value.slice(blockStart, blockEnd);
  const lines = selectedBlock.split('\n');
  const allBulleted = lines.every((line) => /^\s*[-*•]\s/.test(line));

  const updatedLines = lines.map((line) => {
    if (allBulleted) {
      return line.replace(/^(\s*)[-*•]\s+/, '$1');
    }
    if (/^\s*[-*•]\s/.test(line)) return line;
    return `- ${line}`;
  });

  const replacement = updatedLines.join('\n');
  const nextValue = `${value.slice(0, blockStart)}${replacement}${value.slice(blockEnd)}`;
  const caret = blockStart + replacement.length;
  return {
    value: nextValue,
    selectionStart: caret,
    selectionEnd: caret,
  };
}

/**
 * Validates and normalizes user-uploaded screenshot/image attachments from the chat composer.
 */
export function sanitizeChatAttachments(raw: unknown): ChatImageAttachment[] {
  if (!Array.isArray(raw)) return [];
  const valid: ChatImageAttachment[] = [];

  for (let i = 0; i < raw.length && valid.length < MAX_CHAT_ATTACHMENTS; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const dataUrl = typeof obj.dataUrl === 'string' ? obj.dataUrl.trim() : '';
    if (!dataUrl || dataUrl.length > MAX_ATTACHMENT_DATA_URL_CHARS) continue;
    const match = dataUrl.match(ALLOWED_IMAGE_DATA_URL_RE);
    if (!match) continue;

    const rawMime = match[1].toLowerCase();
    const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
    const rawName = typeof obj.name === 'string' ? obj.name.trim() : '';
    const safeName = (rawName || `screenshot-${valid.length + 1}.png`)
      .replace(/[\r\n<>:"/\\|?*]+/g, '_')
      .slice(0, 80);
    const id =
      typeof obj.id === 'string' && obj.id.trim()
        ? obj.id.trim().slice(0, 48)
        : `att_${Date.now()}_${valid.length + 1}`;

    valid.push({
      id,
      name: safeName,
      mimeType,
      dataUrl: `data:${mimeType};base64,${match[2]}`,
    });
  }

  return valid;
}
