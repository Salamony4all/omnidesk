export interface DisplayRectInput {
  id: number;
  bounds: { x: number; y: number; width: number; height: number };
  scaleFactor?: number;
}

export interface PhysicalDisplayRect {
  id: number;
  x: number;
  y: number;
  width: number;
  height: number;
  scaleFactor: number;
}

export interface VirtualDesktopLayout {
  virtualBounds: { x: number; y: number; width: number; height: number };
  displays: PhysicalDisplayRect[];
}

export interface BgraBitmapTile {
  bitmap: Uint8Array;
  width: number;
  height: number;
  offsetX: number;
  offsetY: number;
}

export type ParsedLaunchTarget =
  | { kind: 'uri'; uri: string; scheme: string }
  | { kind: 'path'; targetPath: string }
  | { kind: 'spawn'; executable: string; args: string[] };

const ALLOWED_EXTERNAL_URI_SCHEMES = new Set([
  'http:',
  'https:',
  'mailto:',
  'ms-settings:',
  'ms-windows-store:',
  'ms-clock:',
  'ms-screenclip:',
  'calculator:',
  'ms-photos:',
  'ms-paint:',
]);

/**
 * Safely splits a command line into argv tokens respecting double and single
 * quotes, without ever invoking a shell interpreter.
 */
export function tokenizeLaunchCommand(input: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let tokenStarted = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else if (ch === '\\' && quote === '"' && i + 1 < input.length && input[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      tokenStarted = true;
      continue;
    }

    if (/\s/.test(ch)) {
      if (tokenStarted) {
        tokens.push(current);
        current = '';
        tokenStarted = false;
      }
      continue;
    }

    current += ch;
    tokenStarted = true;
  }

  if (tokenStarted) {
    tokens.push(current);
  }
  return tokens;
}

/**
 * Parses a `launch_app` target into a safe execution plan:
 * - Allowlisted external URI (HTTP/HTTPS or safe Windows Settings/Store URI schemes)
 * - Existing local file/shortcut/executable path (for `shell.openPath`)
 * - Executable + argv array (for `spawn(..., { shell: false })`)
 */
export function parseLaunchTarget(
  rawTarget: string,
  pathExists: (candidate: string) => boolean,
): ParsedLaunchTarget {
  const target = rawTarget.trim();
  if (!target || target.includes('\0') || /[\r\n]/.test(target)) {
    throw new Error('Application target cannot be empty or contain control characters.');
  }

  // Match Windows drive paths (C:\... or C:/...) before URI scheme detection
  const isDrivePath = /^[A-Za-z]:[\\/]/.test(target);
  const isUncPath = target.startsWith('\\\\');

  if (!isDrivePath && !isUncPath && /^[A-Za-z][A-Za-z0-9+.-]*:/.test(target)) {
    const scheme = target.slice(0, target.indexOf(':') + 1).toLowerCase();
    if (!ALLOWED_EXTERNAL_URI_SCHEMES.has(scheme)) {
      throw new Error(`Blocked unsupported or unsafe URI scheme for launch_app: ${scheme}`);
    }
    if (scheme === 'http:' || scheme === 'https:') {
      const parsed = new URL(target);
      return { kind: 'uri', uri: parsed.toString(), scheme };
    }
    return { kind: 'uri', uri: target, scheme };
  }

  if (pathExists(target)) {
    return { kind: 'path', targetPath: target };
  }

  const tokens = tokenizeLaunchCommand(target);
  if (tokens.length === 0) {
    throw new Error('Application target cannot be empty.');
  }

  const [executable, ...args] = tokens;
  if (args.length === 0 && pathExists(executable)) {
    return { kind: 'path', targetPath: executable };
  }

  return { kind: 'spawn', executable, args };
}

/**
 * Computes physical pixel bounding boxes for each connected display and the
 * combined multi-monitor virtual desktop rectangle (supporting negative origins).
 */
export function computeVirtualDesktopLayout(displays: DisplayRectInput[]): VirtualDesktopLayout {
  if (!displays.length) {
    return {
      virtualBounds: { x: 0, y: 0, width: 1920, height: 1080 },
      displays: [{ id: 0, x: 0, y: 0, width: 1920, height: 1080, scaleFactor: 1 }],
    };
  }

  const physical: PhysicalDisplayRect[] = displays.map((d) => {
    const sf = Number.isFinite(d.scaleFactor) && (d.scaleFactor ?? 1) > 0 ? d.scaleFactor! : 1;
    return {
      id: d.id,
      x: Math.round(d.bounds.x * sf),
      y: Math.round(d.bounds.y * sf),
      width: Math.max(1, Math.round(d.bounds.width * sf)),
      height: Math.max(1, Math.round(d.bounds.height * sf)),
      scaleFactor: sf,
    };
  });

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const d of physical) {
    minX = Math.min(minX, d.x);
    minY = Math.min(minY, d.y);
    maxX = Math.max(maxX, d.x + d.width);
    maxY = Math.max(maxY, d.y + d.height);
  }

  return {
    virtualBounds: {
      x: minX,
      y: minY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
    },
    displays: physical,
  };
}

/**
 * Composites multiple BGRA (4 bytes/pixel) display thumbnails onto a single
 * dark-filled virtual desktop canvas buffer for zero-dependency multi-monitor capture.
 */
export function compositeBgraBitmaps(
  tiles: BgraBitmapTile[],
  canvasWidth: number,
  canvasHeight: number,
): Uint8Array {
  const safeW = Math.max(1, Math.round(canvasWidth));
  const safeH = Math.max(1, Math.round(canvasHeight));
  const out = new Uint8Array(safeW * safeH * 4);

  // Fill alpha channel to opaque black (BGRA: 0, 0, 0, 255)
  for (let i = 3; i < out.length; i += 4) {
    out[i] = 255;
  }

  for (const tile of tiles) {
    const tw = Math.max(0, Math.round(tile.width));
    const th = Math.max(0, Math.round(tile.height));
    if (tw === 0 || th === 0 || tile.bitmap.length < tw * th * 4) continue;

    const dstX0 = Math.round(tile.offsetX);
    const dstY0 = Math.round(tile.offsetY);

    for (let row = 0; row < th; row++) {
      const dstY = dstY0 + row;
      if (dstY < 0 || dstY >= safeH) continue;

      const srcRowStart = row * tw * 4;
      const startCol = Math.max(0, -dstX0);
      const endCol = Math.min(tw, safeW - dstX0);
      if (startCol >= endCol) continue;

      const srcSliceStart = srcRowStart + startCol * 4;
      const srcSliceEnd = srcRowStart + endCol * 4;
      const dstOffset = (dstY * safeW + (dstX0 + startCol)) * 4;
      out.set(tile.bitmap.subarray(srcSliceStart, srcSliceEnd), dstOffset);
    }
  }

  return out;
}
