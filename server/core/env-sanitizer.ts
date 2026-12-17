import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import type { RuntimeMode } from '../../shared/types.ts';

const ELECTRON_ENV_KEYS_TO_STRIP = [
  'ELECTRON_RUN_AS_NODE',
  'ELECTRON_NO_ATTACH_CONSOLE',
  'ELECTRON_FORCE_IS_PACKAGED',
] as const;

/**
 * Strips Electron internal environment variables before spawning external apps
 * or shells (VS Code, Antigravity, Claude, PowerShell) so packaged binaries
 * never crash child Electron applications.
 */
export function sanitizeChildEnv(
  baseEnv: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = { ...baseEnv };
  for (const key of ELECTRON_ENV_KEYS_TO_STRIP) {
    delete clean[key];
  }
  return clean;
}

export function detectRuntimeMode(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): RuntimeMode {
  if (platform !== 'win32') {
    return 'unix-host';
  }
  if (env.OMNIDESK_PACKAGED === '1' || env.OMNIDESK_DESKTOP === '1') {
    return 'packaged-exe';
  }
  return 'windows-native';
}

export function resolveDataDir(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (env.OMNIDESK_DATA_DIR) {
    return path.resolve(env.OMNIDESK_DATA_DIR);
  }
  if (platform === 'win32' && env.APPDATA) {
    return path.join(env.APPDATA, 'OmniDesk MCP');
  }
  return path.join(os.tmpdir(), 'omnidesk-mcp-data');
}

export function ensureDataDir(dirPath?: string): string {
  const target = dirPath ?? resolveDataDir();
  if (!fs.existsSync(target)) {
    fs.mkdirSync(target, { recursive: true });
  }
  return target;
}

/**
 * Ensures any user-supplied relative file path resolves strictly inside baseDir.
 */
export function safeResolveInside(baseDir: string, relativeTarget: string): string {
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, relativeTarget);
  if (resolved !== normalizedBase && !resolved.startsWith(normalizedBase + path.sep)) {
    throw new Error(`Path traversal blocked: "${relativeTarget}" escapes base directory.`);
  }
  return resolved;
}
