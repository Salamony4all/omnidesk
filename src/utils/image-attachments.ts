import type { ChatImageAttachment } from '../../shared/types.ts';
import {
  MAX_ATTACHMENT_DATA_URL_CHARS,
  MAX_CHAT_ATTACHMENTS,
} from '../../shared/composer-utils.ts';

const ALLOWED_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read image file.'));
      }
    };
    reader.onerror = () => reject(new Error('Unable to read image file.'));
    reader.readAsDataURL(file);
  });
}

export async function readImageFilesToAttachments(
  files: File[],
  existingCount: number,
): Promise<{ added: ChatImageAttachment[]; warning: string | null }> {
  const remaining = Math.max(0, MAX_CHAT_ATTACHMENTS - existingCount);
  if (remaining === 0) {
    return {
      added: [],
      warning: `You can attach up to ${MAX_CHAT_ATTACHMENTS} screenshots per message.`,
    };
  }

  const imageFiles = files.filter((f) => ALLOWED_MIME.has((f.type || '').toLowerCase()));
  if (imageFiles.length === 0) {
    return {
      added: [],
      warning: 'Only PNG, JPEG, WebP, or GIF screenshots are supported.',
    };
  }

  const added: ChatImageAttachment[] = [];
  let skippedLarge = false;

  for (let i = 0; i < imageFiles.length && added.length < remaining; i += 1) {
    const file = imageFiles[i];
    try {
      const dataUrl = await readFileAsDataUrl(file);
      if (dataUrl.length > MAX_ATTACHMENT_DATA_URL_CHARS) {
        skippedLarge = true;
        continue;
      }
      const rawMime = (file.type || 'image/png').toLowerCase();
      const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
      const ext = mimeType.split('/')[1] || 'png';
      const name = (file.name && file.name.trim()) || `screenshot-${existingCount + added.length + 1}.${ext}`;
      added.push({
        id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        name: name.slice(0, 80),
        mimeType,
        dataUrl,
      });
    } catch {
      // Skip unreadable files
    }
  }

  let warning: string | null = null;
  if (skippedLarge) {
    warning = 'One or more screenshots exceeded the 6 MB limit and were skipped.';
  } else if (imageFiles.length > remaining) {
    warning = `Attached ${added.length} screenshot(s) (max ${MAX_CHAT_ATTACHMENTS} per message).`;
  }

  return { added, warning };
}

export function extractClipboardImageFiles(clipboardData: DataTransfer | null): File[] {
  if (!clipboardData) return [];
  const files: File[] = [];
  const items = clipboardData.items;
  if (items && items.length > 0) {
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
  }
  if (files.length === 0 && clipboardData.files && clipboardData.files.length > 0) {
    for (let i = 0; i < clipboardData.files.length; i += 1) {
      const file = clipboardData.files[i];
      if (file.type.startsWith('image/')) files.push(file);
    }
  }
  return files;
}
