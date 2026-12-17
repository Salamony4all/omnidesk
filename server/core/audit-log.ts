import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { AuditLogEntry } from '../../shared/types.ts';
import { ensureDataDir, safeResolveInside } from './env-sanitizer.ts';

const MAX_IN_MEMORY_LOGS = 200;

export class AuditLogger {
  private readonly logFilePath: string;
  private readonly entries: AuditLogEntry[] = [];

  constructor(dataDir?: string) {
    const dir = ensureDataDir(dataDir);
    this.logFilePath = safeResolveInside(dir, 'audit.jsonl');
    this.loadTail();
  }

  getFilePath(): string {
    return this.logFilePath;
  }

  list(limit = 100): AuditLogEntry[] {
    return this.entries.slice(-limit).reverse();
  }

  record(entry: Omit<AuditLogEntry, 'id' | 'timestamp'>): AuditLogEntry {
    const fullEntry: AuditLogEntry = {
      id: `log_${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      ...entry,
      argsSummary: redactSecrets(entry.argsSummary),
      resultSummary: redactSecrets(entry.resultSummary),
    };

    this.entries.push(fullEntry);
    if (this.entries.length > MAX_IN_MEMORY_LOGS) {
      this.entries.shift();
    }

    try {
      fs.appendFileSync(this.logFilePath, JSON.stringify(fullEntry) + '\n', 'utf8');
    } catch {
      // Non-fatal in read-only sandboxes; keep in-memory buffer intact.
    }

    return fullEntry;
  }

  private loadTail(): void {
    try {
      if (!fs.existsSync(this.logFilePath)) return;
      const raw = fs.readFileSync(this.logFilePath, 'utf8');
      const lines = raw.trim().split('\n').filter(Boolean);
      const recent = lines.slice(-MAX_IN_MEMORY_LOGS);
      for (const line of recent) {
        try {
          const parsed = JSON.parse(line) as AuditLogEntry;
          if (parsed && parsed.id && parsed.toolName) {
            this.entries.push(parsed);
          }
        } catch {
          // Skip malformed lines
        }
      }
    } catch {
      // Ignore initial load errors
    }
  }
}

export function redactSecrets(input: string): string {
  return input
    .replace(/(AIza[0-9A-Za-z\-_]{20,})/g, '[REDACTED_GEMINI_KEY]')
    .replace(/(sk-[0-9A-Za-z\-_]{16,})/g, '[REDACTED_API_KEY]')
    .replace(/(ghp_[0-9A-Za-z]{20,})/g, '[REDACTED_GH_TOKEN]')
    .replace(/(Bearer\s+[0-9A-Za-z\-_.~+/]+=*)/gi, 'Bearer [REDACTED]');
}
