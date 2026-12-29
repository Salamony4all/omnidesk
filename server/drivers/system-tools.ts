import { execFile } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { sanitizeChildEnv } from '../core/env-sanitizer.ts';

const execFileAsync = promisify(execFile);

const MAX_OUTPUT_CHARS = 32_000;
const MAX_READ_BYTES = 128 * 1024;
const MAX_LIST_ENTRIES = 200;

export interface RunCommandArgs {
  command: string;
  cwd?: string;
  shell?: 'powershell' | 'cmd' | 'sh';
  timeout_sec?: number;
}

export interface RunCommandResult {
  ok: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  error?: string;
  truncated: boolean;
  timedOut: boolean;
  durationMs: number;
  cwd: string;
  shell: string;
}

export interface FileSystemArgs {
  action: 'read' | 'write' | 'list' | 'mkdir' | 'exists' | 'delete';
  path: string;
  content?: string;
  append?: boolean;
  max_entries?: number;
}

export interface FileSystemResult {
  ok: boolean;
  action: FileSystemArgs['action'];
  path: string;
  exists?: boolean;
  isDirectory?: boolean;
  sizeBytes?: number;
  content?: string;
  truncated?: boolean;
  entries?: Array<{
    name: string;
    type: 'file' | 'directory' | 'other';
    sizeBytes?: number;
  }>;
  summary: string;
}

const MAX_ENCODED_PS_CHARS = 24_000;
const PS_UTF8_PREAMBLE =
  '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); $OutputEncoding = [Console]::OutputEncoding;\n';

function truncateText(raw: string, maxChars = MAX_OUTPUT_CHARS): { text: string; truncated: boolean } {
  if (raw.length <= maxChars) return { text: raw, truncated: false };
  return {
    text: `${raw.slice(0, maxChars)}\n... [truncated ${raw.length - maxChars} chars]`,
    truncated: true,
  };
}

/**
 * Strips Windows PowerShell `-EncodedCommand` CLIXML stderr wrappers (`#< CLIXML<Objs...>`)
 * into clean, readable plain-text error messages for both LLMs and the Console UI.
 */
export function cleanPowershellStderr(raw: string): string {
  const text = String(raw ?? '');
  if (!text.includes('#< CLIXML') && !text.includes('<Objs ')) {
    return text;
  }
  const extracted: string[] = [];
  const tagRe = /<S(?:\s+S="[^"]*")?>([\s\S]*?)<\/S>/g;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(text)) !== null) {
    const decoded = match[1]
      .replace(/_x000D__x000A_/g, '\n')
      .replace(/_x000A_/g, '\n')
      .replace(/_x000D_/g, '')
      .replace(/_x0009_/g, '\t')
      .replace(/&apos;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
    if (decoded.trim()) {
      extracted.push(decoded.trimEnd());
    }
  }
  if (extracted.length > 0) {
    return extracted.join('\n').trim();
  }
  return text.replace(/#< CLIXML\s*/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function extractCommandErrorSnippet(stderr: string, stdout: string, fallback: string): string {
  const source = cleanPowershellStderr(stderr).trim() || stdout.trim() || fallback.trim();
  if (!source) return '';
  const lines = source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !/^At line:\d+ char:\d+$/i.test(line) && !/^\+\s+~+$/.test(line));
  return (lines[0] ?? source).slice(0, 220);
}

/**
 * Encodes a PowerShell command string as UTF-16LE Base64 for `-EncodedCommand`
 * so multi-line scripts, nested quotes, `$` variables, and Unicode/Arabic text
 * bypass Windows CreateProcess / PowerShell CLI argument mangling.
 */
export function encodePowerShellCommand(command: string): string {
  const fullScript = `${PS_UTF8_PREAMBLE}${command}`;
  return Buffer.from(fullScript, 'utf16le').toString('base64');
}

export function buildWindowsPowerShellInvocation(command: string): {
  mode: 'encoded' | 'file';
  args: string[];
  scriptContent: string;
} {
  const scriptContent = `${PS_UTF8_PREAMBLE}${command}`;
  const encoded = Buffer.from(scriptContent, 'utf16le').toString('base64');
  if (encoded.length <= MAX_ENCODED_PS_CHARS) {
    return {
      mode: 'encoded',
      args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      scriptContent,
    };
  }
  return {
    mode: 'file',
    args: [],
    scriptContent,
  };
}

function resolveUserDesktopDir(subPath = ''): string {
  const home = os.homedir();
  const standardDesktop = path.join(home, 'Desktop');
  if (process.platform === 'win32') {
    const candidates = [
      process.env.OneDrive ? path.join(process.env.OneDrive, 'Desktop') : '',
      process.env.OneDriveConsumer ? path.join(process.env.OneDriveConsumer, 'Desktop') : '',
    ].filter(Boolean);
    const stdTarget = subPath ? path.resolve(standardDesktop, subPath) : standardDesktop;
    if (fsSync.existsSync(stdTarget)) {
      return stdTarget;
    }
    for (const odDesktop of candidates) {
      const odTarget = subPath ? path.resolve(odDesktop, subPath) : odDesktop;
      if (fsSync.existsSync(odTarget)) {
        return odTarget;
      }
    }
    if (!fsSync.existsSync(standardDesktop)) {
      for (const odDesktop of candidates) {
        if (fsSync.existsSync(odDesktop)) {
          return subPath ? path.resolve(odDesktop, subPath) : odDesktop;
        }
      }
    }
  }
  return subPath ? path.resolve(standardDesktop, subPath) : standardDesktop;
}

export function resolveLocalPath(rawPath: string): string {
  const cleaned = String(rawPath ?? '').trim();
  if (!cleaned) {
    throw new Error('Path is required.');
  }
  if (cleaned.includes('\0')) {
    throw new Error('Path contains invalid null byte.');
  }
  if (cleaned === '~') {
    return os.homedir();
  }
  const desktopMatch = /^(?:~[\\/])?desktop(?:[\\/](.*))?$/i.exec(cleaned);
  if (desktopMatch) {
    return resolveUserDesktopDir(desktopMatch[1] ?? '');
  }
  if (cleaned.startsWith('~/') || cleaned.startsWith('~\\')) {
    return path.resolve(os.homedir(), cleaned.slice(2));
  }
  return path.resolve(cleaned);
}

/**
 * Executes a shell command with sanitized Electron environment variables,
 * strict timeout bounds, and captured stdout/stderr for full local control.
 */
export async function runShellCommand(args: RunCommandArgs): Promise<RunCommandResult> {
  const command = typeof args.command === 'string' ? args.command.trim() : '';
  if (!command) {
    throw new Error('Command is required.');
  }

  const resolvedCwd = args.cwd ? resolveLocalPath(args.cwd) : process.cwd();
  const timeoutSec = Math.min(Math.max(Number(args.timeout_sec) || 30, 1), 120);
  const timeoutMs = Math.round(timeoutSec * 1000);
  const isWin = process.platform === 'win32';
  const chosenShell = args.shell ?? (isWin ? 'powershell' : 'sh');

  let binary: string;
  let execArgs: string[];
  let tempScriptPath: string | null = null;

  if (isWin && chosenShell === 'cmd') {
    binary = process.env.ComSpec || 'cmd.exe';
    execArgs = ['/d', '/s', '/c', command];
  } else if (isWin) {
    binary = 'powershell.exe';
    const ps = buildWindowsPowerShellInvocation(command);
    if (ps.mode === 'encoded') {
      execArgs = ps.args;
    } else {
      tempScriptPath = path.join(
        os.tmpdir(),
        `omnidesk-cmd-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.ps1`,
      );
      // UTF-8 BOM ensures Windows PowerShell 5.1 parses Unicode/Arabic strings accurately
      await fs.writeFile(tempScriptPath, `\uFEFF${ps.scriptContent}`, 'utf8');
      execArgs = [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        tempScriptPath,
      ];
    }
  } else {
    binary = 'sh';
    execArgs = ['-c', command];
  }

  const startedAt = Date.now();
  try {
    const { stdout, stderr } = await execFileAsync(binary, execArgs, {
      cwd: resolvedCwd,
      env: sanitizeChildEnv(),
      timeout: timeoutMs,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true,
    });
    const out = truncateText(String(stdout ?? ''));
    const err = truncateText(cleanPowershellStderr(String(stderr ?? '')));
    return {
      ok: true,
      exitCode: 0,
      stdout: out.text,
      stderr: err.text,
      truncated: out.truncated || err.truncated,
      timedOut: false,
      durationMs: Date.now() - startedAt,
      cwd: resolvedCwd,
      shell: chosenShell,
    };
  } catch (error) {
    const errObj = error as NodeJS.ErrnoException & {
      code?: number | string;
      killed?: boolean;
      signal?: string;
      stdout?: string;
      stderr?: string;
    };
    const out = truncateText(String(errObj.stdout ?? ''));
    const err = truncateText(cleanPowershellStderr(String(errObj.stderr ?? errObj.message ?? '')));
    const exitCode = typeof errObj.code === 'number' ? errObj.code : 1;
    const timedOut = Boolean(errObj.killed && errObj.signal === 'SIGTERM');
    const errorSnippet = extractCommandErrorSnippet(
      err.text,
      out.text,
      timedOut ? `Timed out after ${timeoutSec}s` : String(errObj.message ?? ''),
    );
    return {
      ok: false,
      exitCode,
      stdout: out.text,
      stderr: err.text,
      ...(errorSnippet ? { error: errorSnippet } : {}),
      truncated: out.truncated || err.truncated,
      timedOut,
      durationMs: Date.now() - startedAt,
      cwd: resolvedCwd,
      shell: chosenShell,
    };
  } finally {
    if (tempScriptPath) {
      await fs.unlink(tempScriptPath).catch(() => {});
    }
  }
}

/**
 * Performs bounded local filesystem operations (read, write, list, mkdir, exists, delete)
 * through OmniDesk's safety arbiter and audit log.
 */
export async function executeFileSystemTool(args: FileSystemArgs): Promise<FileSystemResult> {
  const targetPath = resolveLocalPath(args.path);

  switch (args.action) {
    case 'exists': {
      try {
        const stat = await fs.stat(targetPath);
        return {
          ok: true,
          action: 'exists',
          path: targetPath,
          exists: true,
          isDirectory: stat.isDirectory(),
          sizeBytes: stat.size,
          summary: `${stat.isDirectory() ? 'Directory' : 'File'} exists at ${targetPath}`,
        };
      } catch {
        return {
          ok: true,
          action: 'exists',
          path: targetPath,
          exists: false,
          summary: `Path does not exist: ${targetPath}`,
        };
      }
    }

    case 'read': {
      const stat = await fs.stat(targetPath);
      if (stat.isDirectory()) {
        throw new Error(`Cannot read directory as file: ${targetPath}. Use action "list" instead.`);
      }
      const fh = await fs.open(targetPath, 'r');
      try {
        const toRead = Math.min(stat.size, MAX_READ_BYTES);
        const buf = Buffer.alloc(toRead);
        const { bytesRead } = await fh.read(buf, 0, toRead, 0);
        const content = buf.subarray(0, bytesRead).toString('utf8');
        const truncated = stat.size > MAX_READ_BYTES;
        return {
          ok: true,
          action: 'read',
          path: targetPath,
          sizeBytes: stat.size,
          content,
          truncated,
          summary: `Read ${bytesRead} bytes from ${targetPath}${truncated ? ' (truncated)' : ''}`,
        };
      } finally {
        await fh.close();
      }
    }

    case 'write': {
      const content = typeof args.content === 'string' ? args.content : '';
      await fs.mkdir(path.dirname(targetPath), { recursive: true });
      if (args.append) {
        await fs.appendFile(targetPath, content, 'utf8');
      } else {
        await fs.writeFile(targetPath, content, 'utf8');
      }
      const byteLen = Buffer.byteLength(content, 'utf8');
      return {
        ok: true,
        action: 'write',
        path: targetPath,
        sizeBytes: byteLen,
        summary: `${args.append ? 'Appended' : 'Wrote'} ${byteLen} bytes to ${targetPath}`,
      };
    }

    case 'list': {
      const limit = Math.min(Math.max(Number(args.max_entries) || 100, 1), MAX_LIST_ENTRIES);
      const dirents = await fs.readdir(targetPath, { withFileTypes: true });
      const entries: NonNullable<FileSystemResult['entries']> = [];
      for (const d of dirents.slice(0, limit)) {
        const type = d.isDirectory() ? 'directory' : d.isFile() ? 'file' : 'other';
        let sizeBytes: number | undefined;
        if (type === 'file') {
          try {
            const st = await fs.stat(path.join(targetPath, d.name));
            sizeBytes = st.size;
          } catch {
            // ignore inaccessible stat
          }
        }
        entries.push({ name: d.name, type, sizeBytes });
      }
      return {
        ok: true,
        action: 'list',
        path: targetPath,
        entries,
        truncated: dirents.length > limit,
        summary: `Listed ${entries.length} entries in ${targetPath}`,
      };
    }

    case 'mkdir': {
      await fs.mkdir(targetPath, { recursive: true });
      return {
        ok: true,
        action: 'mkdir',
        path: targetPath,
        summary: `Created directory ${targetPath}`,
      };
    }

    case 'delete': {
      const stat = await fs.stat(targetPath);
      if (stat.isDirectory()) {
        await fs.rm(targetPath, { recursive: true, force: false });
      } else {
        await fs.unlink(targetPath);
      }
      return {
        ok: true,
        action: 'delete',
        path: targetPath,
        summary: `Deleted ${stat.isDirectory() ? 'directory' : 'file'} ${targetPath}`,
      };
    }

    default:
      throw new Error(`Unsupported file_system action: ${String(args.action)}`);
  }
}
