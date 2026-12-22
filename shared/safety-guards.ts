export interface ScreenRect {
  x: number;
  y: number;
  width: number;
  height: number;
  label?: string;
}

export interface ScreenPoint {
  x: number;
  y: number;
}

/**
 * Tracks rapid double-taps of the Escape key (default 450ms window)
 * so users always have a zero-latency, muscle-memory emergency Hard Stop.
 */
export class DoubleEscapeDetector {
  private lastEscapeAtMs = 0;
  private readonly windowMs: number;

  constructor(windowMs = 450) {
    this.windowMs = Math.max(150, Math.min(2000, windowMs));
  }

  /**
   * Records a key press. Returns `true` when two Escape presses occur
   * within `windowMs`, then resets the latch so a 3rd tap starts fresh.
   */
  recordKey(key: string, nowMs = Date.now()): boolean {
    if (key !== 'Escape' && key !== 'Esc') {
      return false;
    }
    if (this.lastEscapeAtMs > 0 && nowMs - this.lastEscapeAtMs <= this.windowMs) {
      this.lastEscapeAtMs = 0;
      return true;
    }
    this.lastEscapeAtMs = nowMs;
    return false;
  }

  reset(): void {
    this.lastEscapeAtMs = 0;
  }
}

/**
 * Returns the first protected UI rectangle (e.g. OmniDesk Confirm card,
 * floating capsule, or Console window while waiting for approval) that
 * contains `point` (including optional safety padding).
 * Prevents synthetic automation clicks from ever approving their own Confirm cards.
 */
export function findProtectedRectHit(
  point: ScreenPoint,
  rects: readonly ScreenRect[],
  paddingPx = 6,
): ScreenRect | null {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
  const pad = Math.max(0, paddingPx);
  for (const rect of rects) {
    if (
      !Number.isFinite(rect.x) ||
      !Number.isFinite(rect.y) ||
      !Number.isFinite(rect.width) ||
      !Number.isFinite(rect.height) ||
      rect.width <= 0 ||
      rect.height <= 0
    ) {
      continue;
    }
    if (
      point.x >= rect.x - pad &&
      point.x <= rect.x + rect.width + pad &&
      point.y >= rect.y - pad &&
      point.y <= rect.y + rect.height + pad
    ) {
      return rect;
    }
  }
  return null;
}

export function isPointInsideProtectedRect(
  point: ScreenPoint,
  rects: readonly ScreenRect[],
  paddingPx = 6,
): boolean {
  return findProtectedRectHit(point, rects, paddingPx) !== null;
}

/**
 * Detects whether a human physically moved the mouse away from the expected
 * position beyond a deadband threshold during the Calm Pre-Click window.
 */
export function didPhysicalMouseTakeover(
  expected: ScreenPoint,
  actual: ScreenPoint,
  deadbandPx = 24,
): boolean {
  if (
    !Number.isFinite(expected.x) ||
    !Number.isFinite(expected.y) ||
    !Number.isFinite(actual.x) ||
    !Number.isFinite(actual.y)
  ) {
    return false;
  }
  const dx = actual.x - expected.x;
  const dy = actual.y - expected.y;
  const threshold = Math.max(4, deadbandPx);
  return dx * dx + dy * dy > threshold * threshold;
}

/**
 * Converts physical screen pixel coordinates into normalized 0..1000 coordinates
 * used by OmniDesk's on-screen annotation overlay (for Guide Mode & Dry Run previews).
 */
export function normalizePointToOverlaySpace(
  point: ScreenPoint,
  resolution?: { width: number; height: number },
  virtualBounds?: { x: number; y: number; width: number; height: number },
): ScreenPoint {
  const originX = virtualBounds?.x ?? 0;
  const originY = virtualBounds?.y ?? 0;
  const width = Math.max(1, virtualBounds?.width ?? resolution?.width ?? 1920);
  const height = Math.max(1, virtualBounds?.height ?? resolution?.height ?? 1080);
  const nx = Math.round(Math.max(0, Math.min(1000, ((point.x - originX) / width) * 1000)));
  const ny = Math.round(Math.max(0, Math.min(1000, ((point.y - originY) / height) * 1000)));
  return { x: nx, y: ny };
}

const SECRET_PATTERNS: Array<{ regex: RegExp; replacement: string }> = [
  // PEM private key blocks
  {
    regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: '[REDACTED_PRIVATE_KEY]',
  },
  // Google / Gemini API keys
  {
    regex: /\bAIza[0-9A-Za-z_-]{20,60}\b/g,
    replacement: '[REDACTED_API_KEY]',
  },
  // Anthropic keys
  {
    regex: /\bsk-ant-[0-9A-Za-z_-]{16,120}\b/g,
    replacement: '[REDACTED_API_KEY]',
  },
  // OpenRouter keys
  {
    regex: /\bsk-or-v1-[0-9A-Za-z_-]{16,120}\b/g,
    replacement: '[REDACTED_API_KEY]',
  },
  // OpenAI / generic sk- keys (proj or standard)
  {
    regex: /\bsk-(?:proj-)?[0-9A-Za-z_-]{20,120}\b/g,
    replacement: '[REDACTED_API_KEY]',
  },
  // NVIDIA NIM keys
  {
    regex: /\bnvapi-[0-9A-Za-z_-]{16,120}\b/g,
    replacement: '[REDACTED_API_KEY]',
  },
  // GitHub personal/OAuth/fine-grained tokens
  {
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[0-9A-Za-z]{20,80}\b/g,
    replacement: '[REDACTED_TOKEN]',
  },
  {
    regex: /\bgithub_pat_[0-9A-Za-z_]{20,100}\b/g,
    replacement: '[REDACTED_TOKEN]',
  },
  // Slack tokens
  {
    regex: /\bxox[baprs]-[0-9A-Za-z-]{16,80}\b/g,
    replacement: '[REDACTED_TOKEN]',
  },
  // AWS access key IDs
  {
    regex: /\bAKIA[0-9A-Z]{16}\b/g,
    replacement: '[REDACTED_AWS_KEY]',
  },
  // Authorization: Bearer <token>
  {
    regex: /(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/gi,
    replacement: '$1[REDACTED_TOKEN]',
  },
  // Explicit key/password/token assignments (password=..., api_key: ..., token=...)
  {
    regex: /(\b(?:password|passwd|pwd|api[_-]?key|secret|access[_-]?token|refresh[_-]?token|auth[_-]?token)\b\s*[:=]\s*["']?)([^\s"',;}{]{6,})(["']?)/gi,
    replacement: '$1[REDACTED]$3',
  },
];

/**
 * Redacts API keys, Bearer tokens, private keys, and inline credential assignments
 * before text is persisted into rolling session summaries or diagnostic reports.
 */
export function redactSecretsFromSummary(input: string): string {
  if (!input) return input;
  let out = input;
  for (const { regex, replacement } of SECRET_PATTERNS) {
    out = out.replace(regex, replacement);
  }
  return out;
}
