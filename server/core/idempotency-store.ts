import crypto from 'node:crypto';

export interface IdempotencyRecord {
  key: string;
  bodyHash: string;
  status: 'completed' | 'unknown';
  result?: unknown;
  error?: string;
  storedAt: number;
}

const DEFAULT_TTL_MS = 10 * 60_000;

export function hashIdempotencyBody(toolName: string, args: Record<string, unknown>): string {
  const copy = { ...args };
  delete copy.idempotency_key;
  delete copy.host_name;
  return crypto.createHash('sha256').update(JSON.stringify({ toolName, args: copy })).digest('hex');
}

export class IdempotencyStore {
  private readonly records = new Map<string, IdempotencyRecord>();

  constructor(private readonly ttlMs = DEFAULT_TTL_MS) {}

  lookup(scope: string, key: string, bodyHash: string, now = Date.now()): IdempotencyRecord | null {
    this.prune(now);
    const record = this.records.get(this.slot(scope, key));
    if (!record) return null;
    if (record.bodyHash !== bodyHash) {
      throw new Error(
        `idempotency_conflict: key "${key}" was already used with a different request body.`,
      );
    }
    return record;
  }

  rememberCompleted(scope: string, key: string, bodyHash: string, result: unknown, now = Date.now()): void {
    this.records.set(this.slot(scope, key), {
      key,
      bodyHash,
      status: 'completed',
      result,
      storedAt: now,
    });
  }

  rememberUnknown(scope: string, key: string, bodyHash: string, error: string, now = Date.now()): void {
    this.records.set(this.slot(scope, key), {
      key,
      bodyHash,
      status: 'unknown',
      error,
      storedAt: now,
    });
  }

  private slot(scope: string, key: string): string {
    return `${scope}::${key}`;
  }

  private prune(now: number): void {
    for (const [slot, record] of this.records) {
      if (now - record.storedAt > this.ttlMs) this.records.delete(slot);
    }
  }
}
