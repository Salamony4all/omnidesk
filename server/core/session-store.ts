import crypto from 'node:crypto';
import fs from 'node:fs';
import type {
  ChatSessionSummary,
  ChatStreamItem,
  SessionContextStats,
} from '../../shared/types.ts';
import { ensureDataDir, safeResolveInside } from './env-sanitizer.ts';
import { redactSecretsFromSummary } from '../../shared/safety-guards.ts';
import { sanitizeHistoryForModel } from '../../shared/task-context-utils.ts';

export interface StoredChatSession {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatStreamItem[];
  rollingSummary: string;
  compactedUntilIndex: number;
  contextBoundaryIndex?: number;
  savedTokens: number;
  lastAutoCompactedAt?: string | null;
}

interface PersistedSessionsFile {
  version: 1;
  activeSessionId: string;
  sessions: StoredChatSession[];
}

export interface SessionModelContext {
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  memoryBlock: string;
  stats: SessionContextStats;
  autoCompacted: boolean;
}

export const SESSION_CONTEXT_BUDGET_TOKENS = 4000;
export const AUTO_COMPACT_TRIGGER_TURNS = 8;
export const AUTO_COMPACT_TRIGGER_TOKENS = 2800;
const KEEP_RECENT_TURNS = 4;
const MAX_STORED_MESSAGES_PER_SESSION = 240;
const MAX_SESSIONS = 40;
const MAX_SUMMARY_CHARS = 1500;

/**
 * Fast token estimator (~4 chars/token for English/code, denser for CJK/Arabic).
 */
export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return Math.max(1, Math.ceil(trimmed.length / 3.8));
}

export function deriveSessionTitle(prompt: string): string {
  const cleaned = prompt
    .replace(/\s+/g, ' ')
    .replace(/[`*_#]/g, '')
    .trim();
  if (!cleaned) return 'New session';
  if (cleaned.length <= 46) return cleaned;
  return `${cleaned.slice(0, 43).trimEnd()}...`;
}

function isConversationalTurn(
  m: ChatStreamItem,
): m is ChatStreamItem & { role: 'user' | 'assistant' } {
  return (m.role === 'user' || m.role === 'assistant') && !m.toolCall && Boolean(m.text.trim());
}

function condenseLine(raw: string, maxLen: number): string {
  const single = raw.replace(/\s+/g, ' ').trim();
  if (single.length <= maxLen) return single;
  return `${single.slice(0, maxLen - 3).trimEnd()}...`;
}

/**
 * Deterministically distills older session turns + tool outcomes into a compact
 * factual rolling memory block without spending extra LLM tokens.
 */
export function buildRollingMemorySummary(
  existingSummary: string,
  messagesToCompact: ChatStreamItem[],
): string {
  const objectives: string[] = [];
  const verified: string[] = [];
  const failed: string[] = [];
  const unresolved: string[] = [];

  if (existingSummary.trim()) {
    unresolved.push(existingSummary.trim());
  }

  for (const m of messagesToCompact) {
    if (m.toolCall) {
      const line = condenseLine(m.text || m.toolCall.name, 110);
      if (m.toolCall.status === 'completed' && m.toolCall.verification?.verified !== false) {
        if (verified.length < 8) verified.push(line);
      } else if (m.toolCall.status === 'error' || m.toolCall.status === 'deviation' || m.toolCall.verification?.verified === false) {
        if (failed.length < 6) failed.push(line);
      } else if (unresolved.length < 6) {
        unresolved.push(line);
      }
      continue;
    }
    if (m.role === 'user' && m.text.trim() && objectives.length < 4) {
      objectives.push(condenseLine(m.text, 140));
    } else if (m.role === 'assistant' && m.text.trim() && verified.length < 8) {
      verified.push(condenseLine(m.text, 140));
    }
  }

  const sections = [
    objectives.length ? `Objective: ${objectives.join(' | ')}` : '',
    verified.length ? `Verified progress: ${verified.join(' | ')}` : '',
    unresolved.length ? `Unresolved: ${unresolved.join(' | ')}` : '',
    failed.length ? `Failed approaches: ${failed.join(' | ')}` : '',
  ].filter(Boolean);
  const bullets = sections.length > 0 ? sections : ['Objective: earlier turns were compacted.'];

  // Keep the handoff sections in order, starting with the objective.
  const kept: string[] = [];
  let charTotal = 0;
  for (const line of bullets) {
    if (charTotal + line.length + 1 > MAX_SUMMARY_CHARS && kept.length > 0) {
      break;
    }
    kept.push(line);
    charTotal += line.length + 1;
  }

  return redactSecretsFromSummary(kept.join('\n').trim());
}

export function computeSessionContextStats(session: StoredChatSession): SessionContextStats {
  const safeCutoff = Math.min(Math.max(session.compactedUntilIndex || 0, 0), session.messages.length);
  const compactedSlice = session.messages.slice(0, safeCutoff);
  const activeSlice = session.messages.slice(safeCutoff);

  const compactedTurns = compactedSlice.filter(isConversationalTurn).length;
  const activeConv = activeSlice.filter(isConversationalTurn);

  const summaryTokens = estimateTextTokens(session.rollingSummary);
  const activeTokens = activeConv.reduce((sum, m) => sum + estimateTextTokens(m.text) + 6, 0);
  const estimatedTokens = summaryTokens + activeTokens;
  const utilizationPercent = Math.min(
    100,
    Math.round((estimatedTokens / SESSION_CONTEXT_BUDGET_TOKENS) * 100),
  );

  return {
    estimatedTokens,
    budgetTokens: SESSION_CONTEXT_BUDGET_TOKENS,
    utilizationPercent,
    compactedTurns,
    activeTurns: activeConv.length,
    savedTokens: session.savedTokens || 0,
    hasSummary: Boolean(session.rollingSummary.trim()),
    lastAutoCompactedAt: session.lastAutoCompactedAt ?? null,
  };
}

function summarizeSession(session: StoredChatSession): ChatSessionSummary {
  const lastConv = [...session.messages].reverse().find(isConversationalTurn);
  const lastAny = session.messages[session.messages.length - 1];
  const previewRaw = lastConv?.text || lastAny?.text || '';
  return {
    id: session.id,
    title: session.title,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    messageCount: session.messages.length,
    preview: condenseLine(previewRaw, 78),
    rollingSummary: session.rollingSummary,
    contextStats: computeSessionContextStats(session),
  };
}

function createEmptySession(title = 'New session'): StoredChatSession {
  const now = new Date().toISOString();
  return {
    id: `sess_${crypto.randomUUID().slice(0, 8)}`,
    title,
    createdAt: now,
    updatedAt: now,
    messages: [],
    rollingSummary: '',
    compactedUntilIndex: 0,
    savedTokens: 0,
    lastAutoCompactedAt: null,
  };
}

export class SessionStore {
  private readonly filePath: string;
  private sessions: StoredChatSession[] = [];
  private activeSessionId: string;

  constructor(dataDir?: string) {
    const dir = ensureDataDir(dataDir);
    this.filePath = safeResolveInside(dir, 'sessions.json');
    const loaded = this.load();
    this.sessions = loaded.sessions;
    this.activeSessionId = loaded.activeSessionId;
  }

  getActiveSessionId(): string {
    return this.activeSessionId;
  }

  getActiveSession(): StoredChatSession {
    let found = this.sessions.find((s) => s.id === this.activeSessionId);
    if (!found) {
      if (this.sessions.length === 0) {
        found = createEmptySession();
        this.sessions.push(found);
      } else {
        found = this.sessions[0];
      }
      this.activeSessionId = found.id;
      this.save();
    }
    return found;
  }

  listSummaries(): ChatSessionSummary[] {
    return [...this.sessions]
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
      .map(summarizeSession);
  }

  getActiveMessages(limit = 160): ChatStreamItem[] {
    const active = this.getActiveSession();
    return active.messages.slice(-limit);
  }

  createSession(title?: string): ChatSessionSummary {
    const cleanTitle = title?.trim() ? condenseLine(title.trim(), 60) : 'New session';
    const session = createEmptySession(cleanTitle);
    this.sessions.unshift(session);
    if (this.sessions.length > MAX_SESSIONS) {
      this.sessions.splice(MAX_SESSIONS);
    }
    this.activeSessionId = session.id;
    this.save();
    return summarizeSession(session);
  }

  switchSession(sessionId: string): StoredChatSession | null {
    const target = this.sessions.find((s) => s.id === sessionId);
    if (!target) return null;
    this.activeSessionId = target.id;
    this.save();
    return target;
  }

  renameSession(sessionId: string, newTitle: string): ChatSessionSummary | null {
    const target = this.sessions.find((s) => s.id === sessionId);
    if (!target) return null;
    const cleaned = condenseLine(newTitle, 64);
    if (!cleaned) return null;
    target.title = cleaned;
    target.updatedAt = new Date().toISOString();
    this.save();
    return summarizeSession(target);
  }

  deleteSession(sessionId: string): { deleted: boolean; activeSession: StoredChatSession } {
    const idx = this.sessions.findIndex((s) => s.id === sessionId);
    if (idx === -1) {
      return { deleted: false, activeSession: this.getActiveSession() };
    }
    this.sessions.splice(idx, 1);
    if (this.sessions.length === 0) {
      const fresh = createEmptySession();
      this.sessions.push(fresh);
      this.activeSessionId = fresh.id;
    } else if (this.activeSessionId === sessionId) {
      this.activeSessionId = this.sessions[0].id;
    }
    this.save();
    return { deleted: true, activeSession: this.getActiveSession() };
  }

  clearActiveSession(): { session: StoredChatSession; summary: ChatSessionSummary } {
    const active = this.getActiveSession();
    active.messages = [];
    active.rollingSummary = '';
    active.compactedUntilIndex = 0;
    active.contextBoundaryIndex = 0;
    active.savedTokens = 0;
    active.lastAutoCompactedAt = null;
    active.title = 'New session';
    active.updatedAt = new Date().toISOString();
    this.save();
    return { session: active, summary: summarizeSession(active) };
  }

  appendMessage(item: ChatStreamItem): ChatStreamItem {
    const session = this.getActiveSession();
    session.messages.push(item);
    session.updatedAt = item.timestamp || new Date().toISOString();

    if (
      item.role === 'user' &&
      !item.toolCall &&
      (session.title === 'New session' || !session.title.trim())
    ) {
      session.title = deriveSessionTitle(item.text);
    }

    if (session.messages.length > MAX_STORED_MESSAGES_PER_SESSION) {
      const overflow = session.messages.length - MAX_STORED_MESSAGES_PER_SESSION;
      const dropped = session.messages.splice(0, overflow);
      const alreadyCompactedDropped = Math.min(overflow, session.compactedUntilIndex);
      const uncompactedDropped = dropped.slice(alreadyCompactedDropped);
      if (uncompactedDropped.length > 0) {
        session.rollingSummary = buildRollingMemorySummary(
          session.rollingSummary,
          uncompactedDropped,
        );
      }
      session.compactedUntilIndex = Math.max(0, session.compactedUntilIndex - overflow);
    }

    this.save();
    return item;
  }

  /**
   * Compacts older turns into a tight rolling memory summary while keeping
   * the latest `keepRecentTurns` conversational messages verbatim.
   */
  compactSession(
    sessionId?: string,
    options?: { keepRecentTurns?: number; force?: boolean },
  ): { compacted: boolean; savedNow: number; summary: ChatSessionSummary } {
    const target = sessionId
      ? this.sessions.find((s) => s.id === sessionId)
      : this.getActiveSession();
    if (!target) {
      const active = this.getActiveSession();
      return { compacted: false, savedNow: 0, summary: summarizeSession(active) };
    }

    const keepRecent = Math.max(0, options?.keepRecentTurns ?? KEEP_RECENT_TURNS);
    const safeCutoff = Math.min(Math.max(target.compactedUntilIndex || 0, 0), target.messages.length);

    // Find the indices of uncompacted conversational turns
    const uncompactedConvIndices: number[] = [];
    for (let i = safeCutoff; i < target.messages.length; i += 1) {
      if (isConversationalTurn(target.messages[i])) {
        uncompactedConvIndices.push(i);
      }
    }

    const minTurnsRequired = options?.force ? 1 : KEEP_RECENT_TURNS + 2;
    if (uncompactedConvIndices.length < minTurnsRequired) {
      return { compacted: false, savedNow: 0, summary: summarizeSession(target) };
    }

    const nextCutoff =
      keepRecent === 0 || uncompactedConvIndices.length <= keepRecent
        ? target.messages.length
        : uncompactedConvIndices[uncompactedConvIndices.length - keepRecent];

    if (nextCutoff <= safeCutoff) {
      return { compacted: false, savedNow: 0, summary: summarizeSession(target) };
    }

    const sliceToCompact = target.messages.slice(safeCutoff, nextCutoff);
    const rawTokensBefore =
      estimateTextTokens(target.rollingSummary) +
      sliceToCompact.reduce((sum, m) => sum + estimateTextTokens(m.text), 0);

    const nextSummary = buildRollingMemorySummary(target.rollingSummary, sliceToCompact);
    const tokensAfter = estimateTextTokens(nextSummary);
    const savedNow = Math.max(0, rawTokensBefore - tokensAfter);

    target.rollingSummary = nextSummary;
    target.compactedUntilIndex = nextCutoff;
    target.savedTokens = (target.savedTokens || 0) + savedNow;
    target.updatedAt = new Date().toISOString();
    this.save();

    return {
      compacted: true,
      savedNow,
      summary: summarizeSession(target),
    };
  }

  /**
   * Automatically compacts a session whenever it crosses the token budget
   * (70% / 2,800 tok) or active turn limit (8 turns), keeping the latest 4
   * turns verbatim so context stays fast and cost-effective without manual clicks.
   */
  autoCompactIfNeeded(
    sessionId?: string,
    enabled = true,
  ): { compacted: boolean; savedNow: number; summary: ChatSessionSummary } {
    const target = sessionId
      ? this.sessions.find((s) => s.id === sessionId)
      : this.getActiveSession();
    if (!target) {
      const active = this.getActiveSession();
      return { compacted: false, savedNow: 0, summary: summarizeSession(active) };
    }
    if (!enabled) {
      return { compacted: false, savedNow: 0, summary: summarizeSession(target) };
    }

    const stats = computeSessionContextStats(target);
    if (
      stats.activeTurns < AUTO_COMPACT_TRIGGER_TURNS &&
      stats.estimatedTokens < AUTO_COMPACT_TRIGGER_TOKENS
    ) {
      return { compacted: false, savedNow: 0, summary: summarizeSession(target) };
    }

    const res = this.compactSession(target.id, {
      keepRecentTurns: KEEP_RECENT_TURNS,
      force: true,
    });
    if (res.compacted) {
      target.lastAutoCompactedAt = new Date().toISOString();
      this.save();
      return {
        compacted: true,
        savedNow: res.savedNow,
        summary: summarizeSession(target),
      };
    }
    return res;
  }

  /**
   * Builds a token-budgeted conversation history + rolling memory block for the
   * active session, automatically compacting older turns when thresholds are crossed.
   */
  recallCompactedContext(
    sessionId?: string,
    options?: { offset?: number; limit?: number },
  ): {
    sessionId: string;
    offset: number;
    limit: number;
    total: number;
    complete: boolean;
    messages: Array<{ role: string; text: string; toolName?: string; status?: string }>;
  } {
    const session = sessionId
      ? this.sessions.find((item) => item.id === sessionId) ?? this.getActiveSession()
      : this.getActiveSession();
    const cutoff = Math.min(Math.max(session.compactedUntilIndex || 0, 0), session.messages.length);
    const archived = session.messages.slice(0, cutoff);
    const offset = Math.max(0, Math.floor(options?.offset ?? 0));
    const limit = Math.max(1, Math.min(20, Math.floor(options?.limit ?? 6)));
    const slice = archived.slice(offset, offset + limit);
    return {
      sessionId: session.id,
      offset,
      limit,
      total: archived.length,
      complete: offset + slice.length >= archived.length,
      messages: slice.map((message) => ({
        role: message.role,
        text: message.text.slice(0, 1500),
        toolName: message.toolCall?.name,
        status: message.toolCall?.status,
      })),
    };
  }

  markModelContextBoundary(): void {
    const active = this.getActiveSession();
    const nextBoundary = active.messages.length;
    if (active.contextBoundaryIndex === nextBoundary) return;
    active.contextBoundaryIndex = nextBoundary;
    this.save();
  }

  prepareModelContext(options?: {
    autoCompact?: boolean;
    respectModelBoundary?: boolean;
  }): SessionModelContext {
    const session = this.getActiveSession();
    const autoRes = this.autoCompactIfNeeded(session.id, options?.autoCompact !== false);
    const autoCompacted = autoRes.compacted;
    const stats = autoRes.summary.contextStats;

    const safeCutoff = Math.min(Math.max(session.compactedUntilIndex || 0, 0), session.messages.length);
    const safeBoundary = Math.min(Math.max(session.contextBoundaryIndex || 0, 0), session.messages.length);
    const crossedBoundary = Boolean(options?.respectModelBoundary && safeBoundary > safeCutoff);
    const effectiveCutoff = crossedBoundary ? safeBoundary : safeCutoff;
    const recentConv = session.messages.slice(effectiveCutoff).filter(isConversationalTurn);

    // Respect token budget by trimming oldest turns from the window if a single message is huge
    const history: Array<{ role: 'user' | 'assistant'; text: string }> = [];
    let runningTokens = crossedBoundary ? 0 : estimateTextTokens(session.rollingSummary);
    for (let i = recentConv.length - 1; i >= 0; i -= 1) {
      const turn = recentConv[i];
      const cost = estimateTextTokens(turn.text) + 6;
      if (runningTokens + cost > SESSION_CONTEXT_BUDGET_TOKENS && history.length >= 2) {
        break;
      }
      history.unshift({ role: turn.role, text: turn.text });
      runningTokens += cost;
    }

    const memoryBlock =
      !crossedBoundary && session.rollingSummary.trim()
        ? `Earlier session memory (compacted handoff; read recall_context for the archived turns):\n${session.rollingSummary.trim()}`
        : '';

    return {
      history: sanitizeHistoryForModel(history),
      memoryBlock,
      stats,
      autoCompacted,
    };
  }

  private load(): PersistedSessionsFile {
    try {
      if (!fs.existsSync(this.filePath)) {
        const initial = createEmptySession();
        return { version: 1, activeSessionId: initial.id, sessions: [initial] };
      }
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<PersistedSessionsFile>;
      const validSessions = Array.isArray(raw.sessions)
        ? raw.sessions
            .filter((s): s is StoredChatSession => Boolean(s && typeof s.id === 'string'))
            .map((s) => ({
              id: s.id,
              title: typeof s.title === 'string' && s.title.trim() ? s.title : 'Session',
              createdAt: typeof s.createdAt === 'string' ? s.createdAt : new Date().toISOString(),
              updatedAt: typeof s.updatedAt === 'string' ? s.updatedAt : new Date().toISOString(),
              messages: Array.isArray(s.messages) ? s.messages.slice(-MAX_STORED_MESSAGES_PER_SESSION) : [],
              rollingSummary: typeof s.rollingSummary === 'string' ? s.rollingSummary : '',
              compactedUntilIndex:
                typeof s.compactedUntilIndex === 'number' && Number.isFinite(s.compactedUntilIndex)
                  ? Math.max(0, s.compactedUntilIndex)
                  : 0,
              contextBoundaryIndex:
                typeof s.contextBoundaryIndex === 'number' && Number.isFinite(s.contextBoundaryIndex)
                  ? Math.max(0, s.contextBoundaryIndex)
                  : 0,
              savedTokens:
                typeof s.savedTokens === 'number' && Number.isFinite(s.savedTokens)
                  ? Math.max(0, s.savedTokens)
                  : 0,
              lastAutoCompactedAt:
                typeof s.lastAutoCompactedAt === 'string' ? s.lastAutoCompactedAt : null,
            }))
        : [];

      if (validSessions.length === 0) {
        const initial = createEmptySession();
        return { version: 1, activeSessionId: initial.id, sessions: [initial] };
      }

      const activeId =
        typeof raw.activeSessionId === 'string' &&
        validSessions.some((s) => s.id === raw.activeSessionId)
          ? raw.activeSessionId
          : validSessions[0].id;

      return { version: 1, activeSessionId: activeId, sessions: validSessions };
    } catch {
      const initial = createEmptySession();
      return { version: 1, activeSessionId: initial.id, sessions: [initial] };
    }
  }

  private save(): void {
    try {
      const payload: PersistedSessionsFile = {
        version: 1,
        activeSessionId: this.activeSessionId,
        sessions: this.sessions,
      };
      fs.writeFileSync(this.filePath, JSON.stringify(payload, null, 2), 'utf8');
    } catch {
      // Ignore write failures in read-only environments
    }
  }
}
