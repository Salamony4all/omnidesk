import fs from 'node:fs';
import path from 'node:path';
import { ensureDataDir } from './env-sanitizer.ts';

export interface InterruptedActionRecord {
  toolName: string;
  summary: string;
  startedAt: string;
  status: 'in_flight' | 'unknown';
}

export class InterruptedActionStore {
  private record: InterruptedActionRecord | null = null;
  private readonly filePath: string;

  constructor(dataDir = ensureDataDir()) {
    this.filePath = path.join(dataDir, 'interrupted-action.json');
    this.load();
  }

  current(): InterruptedActionRecord | null {
    return this.record;
  }

  begin(toolName: string, summary: string): void {
    this.record = {
      toolName,
      summary,
      startedAt: new Date().toISOString(),
      status: 'in_flight',
    };
    this.save();
  }

  markUnknown(summary?: string): void {
    if (!this.record) return;
    this.record = {
      ...this.record,
      summary: summary ?? this.record.summary,
      status: 'unknown',
    };
    this.save();
  }

  clear(): void {
    this.record = null;
    try {
      if (fs.existsSync(this.filePath)) fs.unlinkSync(this.filePath);
    } catch {
      // A leftover marker is safer than crashing the control path.
    }
  }

  assertClearForMutation(): void {
    if (!this.record) return;
    throw new Error(
      `Previous ${this.record.toolName} may have taken effect (${this.record.status}). Inspect the screen, then call confirm_interrupted_action before repeating a mutation.`,
    );
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as InterruptedActionRecord;
      if (!parsed || typeof parsed.toolName !== 'string') return;
      this.record = {
        toolName: parsed.toolName,
        summary: typeof parsed.summary === 'string' ? parsed.summary : parsed.toolName,
        startedAt: typeof parsed.startedAt === 'string' ? parsed.startedAt : new Date().toISOString(),
        status: 'unknown',
      };
      this.save();
    } catch {
      this.record = null;
    }
  }

  private save(): void {
    if (!this.record) return;
    fs.writeFileSync(this.filePath, JSON.stringify(this.record), 'utf8');
  }
}
