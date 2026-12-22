import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { McpHostId, McpHostInstallStatus } from '../../shared/types.ts';
import { toForwardSlashes, type InstallTargetMode } from './config-generator.ts';

export const ALLOWED_MCP_HOSTS: readonly McpHostId[] = [
  'codex',
  'claude',
  'antigravity',
  'cursor',
] as const;

export function isAllowedMcpHostId(value: unknown): value is McpHostId {
  return typeof value === 'string' && (ALLOWED_MCP_HOSTS as readonly string[]).includes(value);
}

export interface JsonMcpServerEntry {
  command?: string;
  args?: string[];
  url?: string;
  serverUrl?: string;
  timeoutSeconds?: number;
}

export interface PatchResult {
  content: string;
  changed: boolean;
}

/**
 * Pure non-destructive JSON config patcher for Claude Desktop, Antigravity, and Cursor.
 * Preserves all existing top-level keys and sibling `mcpServers` entries.
 */
export function patchJsonMcpConfig(
  rawContent: string,
  serverName: string,
  entry: JsonMcpServerEntry,
): PatchResult {
  const trimmed = rawContent.trim();
  let parsed: Record<string, unknown> = {};
  if (trimmed.length > 0) {
    let loaded: unknown;
    try {
      loaded = JSON.parse(trimmed);
    } catch (err) {
      throw new Error(
        `Existing JSON config is malformed (${err instanceof Error ? err.message : String(err)}). Fix syntax before auto-installing.`,
      );
    }
    if (!loaded || typeof loaded !== 'object' || Array.isArray(loaded)) {
      throw new Error('Existing JSON config root must be a JSON object.');
    }
    parsed = { ...(loaded as Record<string, unknown>) };
  }

  const existingServers =
    parsed.mcpServers && typeof parsed.mcpServers === 'object' && !Array.isArray(parsed.mcpServers)
      ? { ...(parsed.mcpServers as Record<string, unknown>) }
      : {};

  const prevSerialized = JSON.stringify(existingServers[serverName] ?? null);
  const nextSerialized = JSON.stringify(entry);
  existingServers[serverName] = entry;
  parsed.mcpServers = existingServers;

  const content = `${JSON.stringify(parsed, null, 2)}\n`;
  return {
    content,
    changed: prevSerialized !== nextSerialized || trimmed.length === 0,
  };
}

/**
 * Pure non-destructive JSON config remover. Leaves every other key and MCP server untouched.
 */
export function removeJsonMcpConfig(rawContent: string, serverName: string): PatchResult {
  const trimmed = rawContent.trim();
  if (!trimmed) {
    return { content: rawContent, changed: false };
  }
  const loaded = JSON.parse(trimmed);
  if (!loaded || typeof loaded !== 'object' || Array.isArray(loaded)) {
    return { content: rawContent, changed: false };
  }
  const parsed = { ...(loaded as Record<string, unknown>) };
  const servers =
    parsed.mcpServers && typeof parsed.mcpServers === 'object' && !Array.isArray(parsed.mcpServers)
      ? { ...(parsed.mcpServers as Record<string, unknown>) }
      : null;

  if (!servers || !(serverName in servers)) {
    return { content: rawContent, changed: false };
  }

  delete servers[serverName];
  parsed.mcpServers = servers;
  return {
    content: `${JSON.stringify(parsed, null, 2)}\n`,
    changed: true,
  };
}

/**
 * Pure non-destructive TOML section patcher for Codex (`~/.codex/config.toml`).
 * Replaces `[mcp_servers.<name>]` in-place if present, or appends cleanly while
 * preserving all unrelated tables and comments.
 */
export function patchCodexTomlConfig(
  rawContent: string,
  sectionName: string,
  lines: string[],
): PatchResult {
  const header = `[mcp_servers.${sectionName}]`;
  const block = [header, ...lines].join('\n');
  const normalized = rawContent.replace(/\r\n/g, '\n');

  if (!normalized.trim()) {
    return { content: `${block}\n`, changed: true };
  }

  const allLines = normalized.split('\n');
  const startIdx = allLines.findIndex((line) => line.trim() === header);

  if (startIdx === -1) {
    const trimmedEnd = normalized.replace(/\s+$/, '');
    return {
      content: `${trimmedEnd}\n\n${block}\n`,
      changed: true,
    };
  }

  let endIdx = allLines.length;
  for (let i = startIdx + 1; i < allLines.length; i++) {
    const t = allLines[i].trim();
    if (/^\[[^\]]+\]$/.test(t)) {
      endIdx = i;
      break;
    }
  }

  const before = allLines.slice(0, startIdx);
  const after = allLines.slice(endIdx);
  const existingBlock = allLines.slice(startIdx, endIdx).join('\n').trim();
  const replacementLines = block.split('\n');
  if (after.length > 0 && after[0].trim() !== '') {
    replacementLines.push('');
  }

  const next = [...before, ...replacementLines, ...after].join('\n').replace(/\n{3,}/g, '\n\n');
  const finalContent = next.endsWith('\n') ? next : `${next}\n`;
  return {
    content: finalContent,
    changed: existingBlock !== block.trim(),
  };
}

/**
 * Pure non-destructive TOML section remover for Codex (`~/.codex/config.toml`).
 */
export function removeCodexTomlConfig(rawContent: string, sectionName: string): PatchResult {
  const header = `[mcp_servers.${sectionName}]`;
  const normalized = rawContent.replace(/\r\n/g, '\n');
  const allLines = normalized.split('\n');
  const startIdx = allLines.findIndex((line) => line.trim() === header);
  if (startIdx === -1) {
    return { content: rawContent, changed: false };
  }

  let endIdx = allLines.length;
  for (let i = startIdx + 1; i < allLines.length; i++) {
    if (/^\[[^\]]+\]$/.test(allLines[i].trim())) {
      endIdx = i;
      break;
    }
  }

  const nextLines = [...allLines.slice(0, startIdx), ...allLines.slice(endIdx)];
  const collapsed = nextLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return {
    content: collapsed ? `${collapsed}\n` : '',
    changed: true,
  };
}

interface HostDescriptor {
  host: McpHostId;
  label: string;
  format: 'toml' | 'json';
  configPath: string;
  allowedBaseDir: string;
}

export interface HostPathEnv {
  platform?: NodeJS.Platform;
  homeDir?: string;
  appData?: string;
  localAppData?: string;
  repoDir?: string;
}

/**
 * Strictly resolves the allowed config path for a fixed allowlisted host ID.
 * Never accepts arbitrary user-supplied filesystem paths.
 */
export function resolveHostDescriptor(
  host: McpHostId,
  env: HostPathEnv = {},
): HostDescriptor {
  const platform = env.platform ?? process.platform;
  const homeDir = path.resolve(env.homeDir ?? os.homedir());
  const appData = path.resolve(
    env.appData ?? process.env.APPDATA ?? path.join(homeDir, 'AppData', 'Roaming'),
  );

  let target: HostDescriptor;
  switch (host) {
    case 'codex':
      target = {
        host: 'codex',
        label: 'Codex / ChatGPT Desktop',
        format: 'toml',
        configPath: path.resolve(homeDir, '.codex', 'config.toml'),
        allowedBaseDir: homeDir,
      };
      break;
    case 'claude': {
      const claudeBase =
        platform === 'win32'
          ? appData
          : platform === 'darwin'
            ? path.resolve(homeDir, 'Library', 'Application Support')
            : path.resolve(homeDir, '.config');
      target = {
        host: 'claude',
        label: 'Claude Desktop',
        format: 'json',
        configPath: path.resolve(claudeBase, 'Claude', 'claude_desktop_config.json'),
        allowedBaseDir: claudeBase,
      };
      break;
    }
    case 'antigravity':
      target = {
        host: 'antigravity',
        label: 'Antigravity',
        format: 'json',
        configPath: path.resolve(homeDir, '.gemini', 'config', 'mcp_config.json'),
        allowedBaseDir: homeDir,
      };
      break;
    case 'cursor':
      target = {
        host: 'cursor',
        label: 'Cursor',
        format: 'json',
        configPath: path.resolve(homeDir, '.cursor', 'mcp.json'),
        allowedBaseDir: homeDir,
      };
      break;
  }

  // Enforce strict path confinement within the resolved user home / AppData base directory
  const normalizedBase = path.resolve(target.allowedBaseDir);
  const normalizedPath = path.resolve(target.configPath);
  if (!normalizedPath.startsWith(normalizedBase + path.sep)) {
    throw new Error(`Refused to access path outside allowed host directory for ${host}.`);
  }

  return target;
}

export interface InstallMcpHostOptions {
  mode: InstallTargetMode;
  transport?: 'stdio' | 'http';
  httpPort?: number;
  env?: HostPathEnv;
}

function buildEntryForHost(
  host: McpHostId,
  options: InstallMcpHostOptions,
): { jsonEntry?: JsonMcpServerEntry; tomlLines?: string[]; sectionName: string; preview: string } {
  const port = options.httpPort ?? 3840;
  const transport = options.transport ?? 'stdio';
  const platform = options.env?.platform ?? process.platform;
  const homeDir = path.resolve(options.env?.homeDir ?? os.homedir());
  const localAppData =
    options.env?.localAppData ??
    process.env.LOCALAPPDATA ??
    path.join(homeDir, 'AppData', 'Local');
  const repoDir = path.resolve(options.env?.repoDir ?? process.cwd());
  const httpEndpoint = `http://127.0.0.1:${port}/mcp`;

  const installedCmd =
    platform === 'win32'
      ? path.join(localAppData, 'Programs', 'OmniDesk MCP', 'resources', 'bin', 'omnidesk-mcp.cmd')
      : path.join(repoDir, 'server', 'mcp', 'stdio.ts');
  const devEntry = path.join(repoDir, 'server', 'mcp', 'stdio.ts');

  if (host === 'codex') {
    if (transport === 'http') {
      const tomlLines = [`url = "${httpEndpoint}"`, 'tool_timeout_sec = 300'];
      return {
        sectionName: 'omnidesk_http',
        tomlLines,
        preview: ['[mcp_servers.omnidesk_http]', ...tomlLines].join('\n'),
      };
    }
    const tomlLines =
      options.mode === 'installed-exe' && platform === 'win32'
        ? [
            `command = "${toForwardSlashes(installedCmd)}"`,
            'args = []',
            'startup_timeout_sec = 30',
            'tool_timeout_sec = 300',
          ]
        : [
            'command = "npx"',
            `args = ["tsx", "${toForwardSlashes(devEntry)}"]`,
            'startup_timeout_sec = 30',
            'tool_timeout_sec = 300',
          ];
    return {
      sectionName: 'omnidesk',
      tomlLines,
      preview: ['[mcp_servers.omnidesk]', ...tomlLines].join('\n'),
    };
  }

  let jsonEntry: JsonMcpServerEntry;
  if (transport === 'http' && (host === 'antigravity' || host === 'cursor')) {
    jsonEntry =
      host === 'antigravity'
        ? { url: httpEndpoint, serverUrl: httpEndpoint, timeoutSeconds: 300 }
        : { url: httpEndpoint };
  } else if (options.mode === 'installed-exe' && platform === 'win32') {
    jsonEntry = {
      command: installedCmd,
      args: [],
      ...(host === 'antigravity' ? { timeoutSeconds: 300 } : {}),
    };
  } else {
    jsonEntry = {
      command: 'npx',
      args: ['tsx', devEntry],
      ...(host === 'antigravity' ? { timeoutSeconds: 300 } : {}),
    };
  }

  return {
    sectionName: 'omnidesk',
    jsonEntry,
    preview: JSON.stringify({ mcpServers: { omnidesk: jsonEntry } }, null, 2),
  };
}

function detectInstalledState(descriptor: HostDescriptor, content: string): {
  installed: boolean;
  parseError?: string;
} {
  if (!content.trim()) return { installed: false };
  if (descriptor.format === 'toml') {
    const installed =
      /^\s*\[mcp_servers\.omnidesk(?:_http)?\]\s*$/m.test(content);
    return { installed };
  }
  try {
    const parsed = JSON.parse(content) as Record<string, unknown>;
    const servers =
      parsed && typeof parsed === 'object' && parsed.mcpServers && typeof parsed.mcpServers === 'object'
        ? (parsed.mcpServers as Record<string, unknown>)
        : null;
    return { installed: Boolean(servers && ('omnidesk' in servers || 'OmniDesk' in servers)) };
  } catch (err) {
    return {
      installed: false,
      parseError: err instanceof Error ? err.message : 'Invalid JSON config',
    };
  }
}

export function getMcpHostStatuses(options: InstallMcpHostOptions): McpHostInstallStatus[] {
  return ALLOWED_MCP_HOSTS.map((host) => {
    const descriptor = resolveHostDescriptor(host, options.env);
    const exists = fs.existsSync(descriptor.configPath);
    const parentExists = fs.existsSync(path.dirname(descriptor.configPath));
    let installed = false;
    let parseError: string | undefined;
    if (exists) {
      try {
        const raw = fs.readFileSync(descriptor.configPath, 'utf8');
        const detected = detectInstalledState(descriptor, raw);
        installed = detected.installed;
        parseError = detected.parseError;
      } catch (err) {
        parseError = err instanceof Error ? err.message : 'Unable to read config file';
      }
    }
    const built = buildEntryForHost(host, options);
    return {
      host,
      label: descriptor.label,
      format: descriptor.format,
      configPath: descriptor.configPath,
      fileExists: exists,
      directoryExists: parentExists,
      installed,
      backupExists: fs.existsSync(`${descriptor.configPath}.bak`),
      previewSnippet: built.preview,
      ...(parseError ? { error: parseError } : {}),
    };
  });
}

export function installMcpHost(
  host: McpHostId,
  options: InstallMcpHostOptions,
): { status: McpHostInstallStatus; backupPath: string | null; changed: boolean } {
  const descriptor = resolveHostDescriptor(host, options.env);
  const dir = path.dirname(descriptor.configPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  let existing = '';
  let backupPath: string | null = null;
  if (fs.existsSync(descriptor.configPath)) {
    existing = fs.readFileSync(descriptor.configPath, 'utf8');
    backupPath = `${descriptor.configPath}.bak`;
    fs.writeFileSync(backupPath, existing, 'utf8');
  }

  const built = buildEntryForHost(host, options);
  const patched =
    descriptor.format === 'toml'
      ? patchCodexTomlConfig(existing, built.sectionName, built.tomlLines ?? [])
      : patchJsonMcpConfig(existing, built.sectionName, built.jsonEntry ?? {});

  fs.writeFileSync(descriptor.configPath, patched.content, 'utf8');

  const updatedStatus = getMcpHostStatuses(options).find((s) => s.host === host)!;
  return {
    status: updatedStatus,
    backupPath,
    changed: patched.changed,
  };
}

export function uninstallMcpHost(
  host: McpHostId,
  options: InstallMcpHostOptions,
): { status: McpHostInstallStatus; backupPath: string | null; changed: boolean } {
  const descriptor = resolveHostDescriptor(host, options.env);
  let backupPath: string | null = null;
  let changed = false;

  if (fs.existsSync(descriptor.configPath)) {
    const existing = fs.readFileSync(descriptor.configPath, 'utf8');
    let nextContent = existing;
    if (descriptor.format === 'toml') {
      const r1 = removeCodexTomlConfig(nextContent, 'omnidesk');
      const r2 = removeCodexTomlConfig(r1.content, 'omnidesk_http');
      nextContent = r2.content;
      changed = r1.changed || r2.changed;
    } else {
      const r1 = removeJsonMcpConfig(nextContent, 'omnidesk');
      const r2 = removeJsonMcpConfig(r1.content, 'OmniDesk');
      nextContent = r2.content;
      changed = r1.changed || r2.changed;
    }

    if (changed) {
      backupPath = `${descriptor.configPath}.bak`;
      fs.writeFileSync(backupPath, existing, 'utf8');
      fs.writeFileSync(descriptor.configPath, nextContent, 'utf8');
    }
  }

  const updatedStatus = getMcpHostStatuses(options).find((s) => s.host === host)!;
  return {
    status: updatedStatus,
    backupPath,
    changed,
  };
}
