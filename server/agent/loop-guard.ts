import path from 'node:path';

export interface LoopGuardRecordInput {
  toolName: string;
  args: Record<string, unknown>;
  ok: boolean;
  error?: string;
  exitCode?: number;
}

export interface LoopGuardVerdict {
  action: 'allow' | 'warn' | 'break';
  reason?: string;
  hint?: string;
}

export const DEFAULT_MAX_AUTONOMOUS_STEPS = 50;
export const MAX_AUTONOMOUS_STEPS_CEILING = 200;

/**
 * Resolves the effective autonomous step budget.
 * Passing `0` enables unlimited (loop-guarded) execution up to the safety ceiling (200).
 */
export function resolveEffectiveMaxSteps(
  requested?: number,
  settingsMax?: number,
  fallback = DEFAULT_MAX_AUTONOMOUS_STEPS,
): { limit: number; unlimited: boolean } {
  const raw =
    typeof requested === 'number' && Number.isFinite(requested)
      ? Math.round(requested)
      : typeof settingsMax === 'number' && Number.isFinite(settingsMax)
        ? Math.round(settingsMax)
        : fallback;

  if (raw === 0) {
    return { limit: MAX_AUTONOMOUS_STEPS_CEILING, unlimited: true };
  }
  return {
    limit: Math.min(Math.max(raw || fallback, 1), MAX_AUTONOMOUS_STEPS_CEILING),
    unlimited: false,
  };
}

function quantizeCoord(val: unknown, bucket = 24): unknown {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return Math.round(val / bucket) * bucket;
  }
  return val;
}

/**
 * Produces a deterministic action signature where nearby click/pointer coordinates
 * (within ~24px) normalize to the same bucket so jittery repeat clicks are caught.
 */
export function buildToolCallSignature(
  toolName: string,
  args: Record<string, unknown>,
): string {
  const normalized: Record<string, unknown> = {};
  const keys = Object.keys(args || {}).sort();
  for (const key of keys) {
    if (key === 'restore_cursor' || key === 'no_vision' || key === 'expect') continue;
    const raw = args[key];
    if (key === 'x' || key === 'y' || key === 'to_x' || key === 'to_y') {
      normalized[key] = quantizeCoord(raw, 24);
    } else if (typeof raw === 'string') {
      normalized[key] = raw.trim().toLowerCase().slice(0, 140);
    } else {
      normalized[key] = raw;
    }
  }
  return `${toolName}:${JSON.stringify(normalized)}`;
}

/**
 * Normalizes a file path to a canonical stem + extension key so duplicate files
 * like `expenses.xlsx`, `expenses_1.xlsx`, `expenses_v2.xlsx`, `expenses (2).xlsx`,
 * or `expenses_copy.xlsx` all map to the same canonical key (`expenses.xlsx`).
 */
export function normalizeGeneratedFileKey(rawPath: string): {
  canonicalKey: string;
  extension: string;
  rawNormalized: string;
} | null {
  const cleaned = rawPath.trim().replace(/^["'`]+|["'`]+$/g, '');
  if (!cleaned) return null;
  const normalizedSlashes = cleaned.replace(/\\/g, '/').toLowerCase();
  const base = path.posix.basename(normalizedSlashes);
  if (!base || base === '.' || base === '..') return null;

  const ext = path.posix.extname(base);
  const rawStem = ext ? base.slice(0, -ext.length) : base;
  // Strip repeated version/copy/numeric/timestamp suffixes from stems
  const canonicalStem = rawStem
    .replace(/[\s_-]*(?:copy|final|new|fixed|updated|draft|temp|tmp)\d*$/gi, '')
    .replace(/[\s_-]*v\d+$/gi, '')
    .replace(/\s*\(\d+\)$/g, '')
    .replace(/[\s_-]*\d{6,}$/g, '')
    .replace(/[\s_-]*\d+$/g, '')
    .trim();

  const finalStem = canonicalStem || rawStem;
  const dir = path.posix.dirname(normalizedSlashes);
  const dirPrefix = dir && dir !== '.' ? `${dir}/` : '';
  return {
    canonicalKey: `${dirPrefix}${finalStem}${ext}`,
    extension: ext || '(noext)',
    rawNormalized: normalizedSlashes,
  };
}

/**
 * Extracts a target generated/written file descriptor from `file_system(write|append)`
 * or shell `run_command` file-writing patterns (SaveAs, Out-File, Set-Content, Export-Csv, redirection).
 */
export function extractGeneratedFileTarget(
  toolName: string,
  args: Record<string, unknown>,
): { canonicalKey: string; extension: string; rawNormalized: string } | null {
  if (toolName === 'file_system') {
    const action = String(args.action || '').toLowerCase();
    if (action !== 'write' && action !== 'append') return null;
    const filePath = typeof args.path === 'string' ? args.path : '';
    return normalizeGeneratedFileKey(filePath);
  }

  if (toolName === 'run_command') {
    const cmd = typeof args.command === 'string' ? args.command : '';
    if (!cmd.trim()) return null;

    // Detect explicit file output patterns in PowerShell / Python / shell commands
    const patterns = [
      /\.SaveAs\(\s*["']([^"']+\.[a-z0-9]{1,6})["']/i,
      /\.save\(\s*["']([^"']+\.[a-z0-9]{1,6})["']/i,
      /\.to_excel\(\s*["']([^"']+\.[a-z0-9]{1,6})["']/i,
      /\.to_csv\(\s*["']([^"']+\.[a-z0-9]{1,6})["']/i,
      /(?:Out-File|Set-Content|Add-Content|Export-Csv|New-Item)\b[^\n;]*?(?:-FilePath|-Path)?\s*["']?([^"'\s;]+\.[a-z0-9]{1,6})["']?/i,
      /(?:^|[^>])>\s*["']?([^"'\s;]+\.(?:xlsx|xls|csv|docx|doc|pptx|pdf|ps1|py|txt|html|json|md))["']?/i,
    ];
    for (const pattern of patterns) {
      const match = cmd.match(pattern);
      if (match?.[1]) {
        return normalizeGeneratedFileKey(match[1]);
      }
    }

    // Also catch variable-assigned save targets (e.g. `$out = "...\Budget.xlsx"; $wb.SaveAs($out)`)
    const looksLikeFileCreation =
      /\.(?:SaveAs|save|to_excel|to_csv|WriteAllText)\s*\(|Out-File|Set-Content|Export-Csv|openpyxl|xlsxwriter|python-docx|python-pptx/i.test(
        cmd,
      );
    if (looksLikeFileCreation) {
      const literalDocMatch = cmd.match(
        /["']([^"'\r\n]+?\.(?:xlsx|xls|csv|docx|doc|pptx|pdf|ps1|py))["']/i,
      );
      if (literalDocMatch?.[1]) {
        return normalizeGeneratedFileKey(literalDocMatch[1]);
      }
    }
  }

  return null;
}

/**
 * Enforces strict step-by-step execution when a model tries to batch multiple
 * speculative tool calls in a single turn. After executing any state-changing
 * GUI, browser, shell, or file-write action (or any failed call), remaining calls
 * in the same turn are cleanly deferred so the model sees the updated desktop
 * state before choosing its next single action.
 */
export function shouldDeferRemainingCallsInTurn(
  toolName: string,
  args: Record<string, unknown>,
  ok: boolean,
): boolean {
  if (!ok) return true;
  if (
    toolName === 'desktop_action' ||
    toolName === 'smart_click' ||
    toolName === 'browser_cdp_control' ||
    toolName === 'run_command' ||
    toolName === 'run_steps' ||
    toolName === 'pause_for_user'
  ) {
    return true;
  }
  if (toolName === 'file_system') {
    const act = String(args.action || '').toLowerCase();
    return act === 'write' || act === 'append' || act === 'delete' || act === 'mkdir';
  }
  // Native Gemini Computer Use GUI actions
  if (
    /^(click_at|hover_at|type_text_at|key_combination|scroll_at|scroll_document|drag_and_drop|navigate|open_web_browser|search|go_back|go_forward|wait)/i.test(
      toolName,
    )
  ) {
    return true;
  }
  return false;
}

function isScrollAction(toolName: string, args: Record<string, unknown>): boolean {
  return (
    (toolName === 'desktop_action' && args.action === 'scroll') ||
    toolName === 'scroll_document' ||
    toolName === 'scroll_at'
  );
}

function suggestAlternativeHint(toolName: string, args: Record<string, unknown>): string {
  if (toolName === 'desktop_action') {
    const act = String(args.action || '');
    if (act === 'click' || act === 'double_click') {
      return 'Do not keep clicking the same spot or taskbar icon. Use desktop_action(action="focus_window", window_title=...) or desktop_action(action="launch_app", text=...) to switch/open apps, or use smart_click with visible text.';
    }
    if (act === 'focus_window') {
      return 'If the window is not open yet, use desktop_action(action="launch_app", text=...) or inspect open windows with observe_screen.';
    }
  }
  if (toolName === 'file_system') {
    return 'Do NOT create or regenerate duplicate files. Work directly inside the desktop application via Computer Use (desktop_action / smart_click) or open the single file you already created.';
  }
  if (toolName === 'run_command') {
    return 'Read stderr before retrying and do not regenerate duplicate scripts or files. Switch to Computer Use directly in the desktop app (desktop_action(launch_app / focus_window / click / type), smart_click) or report the blocker clearly.';
  }
  if (toolName === 'observe_screen' || toolName === 'get_desktop_state') {
    return 'Stop polling the screen repeatedly without taking a different concrete action or answering the user.';
  }
  return 'Stop repeating the same action; try a different tool or strategy, or explain the blocker to the user.';
}

interface RecordedStep {
  toolName: string;
  signature: string;
  failed: boolean;
  isScroll: boolean;
}

/**
 * Monitors autonomous tool calls for infinite loops, 2-step oscillations
 * (e.g., click -> observe -> click -> observe), duplicate file regeneration,
 * and consecutive tool failures.
 */
export class StepLoopGuard {
  private readonly history: RecordedStep[] = [];
  private readonly generatedStemCounts = new Map<string, number>();
  private readonly generatedStemRawNames = new Map<string, Set<string>>();
  private readonly generatedExtCounts = new Map<string, number>();
  private readonly createdFiles = new Set<string>();
  private consecutiveFailures = 0;
  private sameToolFailureStreak = 0;
  private lastFailedTool: string | null = null;

  getCreatedFiles(): string[] {
    return Array.from(this.createdFiles);
  }

  /**
   * Pre-execution gate that blocks duplicate file generation BEFORE a variant copy
   * (`_v2`, `_copy`, `_2`) or 3rd write of the same file stem is ever written to disk.
   */
  checkBeforeExecute(toolName: string, args: Record<string, unknown>): LoopGuardVerdict {
    const fileTarget = extractGeneratedFileTarget(toolName, args);
    if (!fileTarget) return { action: 'allow' };

    const priorStemCount = this.generatedStemCounts.get(fileTarget.canonicalKey) ?? 0;
    const priorRawNames = this.generatedStemRawNames.get(fileTarget.canonicalKey);
    if (
      priorStemCount >= 1 &&
      priorRawNames &&
      priorRawNames.size > 0 &&
      !priorRawNames.has(fileTarget.rawNormalized)
    ) {
      return {
        action: 'break',
        reason: `Blocked duplicate variant filename "${fileTarget.rawNormalized}" because "${Array.from(priorRawNames)[0]}" was already generated in this task.`,
        hint: 'Do NOT create numbered or suffixed copies (_v2, _copy, _fixed). Open or verify the existing file directly.',
      };
    }

    if (priorStemCount >= 2) {
      return {
        action: 'break',
        reason: `Blocked duplicate file generation for "${fileTarget.canonicalKey}" (already generated ${priorStemCount} times in this task).`,
        hint: 'Do NOT write or regenerate another copy of this file. Open and edit the existing file directly inside the desktop application using Computer Use.',
      };
    }

    const isGeneratedDocOrScript = /^\.(xlsx|xls|csv|docx|doc|pptx|pdf|ps1|py)$/i.test(
      fileTarget.extension,
    );
    const priorExtCount = this.generatedExtCounts.get(fileTarget.extension) ?? 0;
    if (isGeneratedDocOrScript && priorExtCount >= 3) {
      return {
        action: 'break',
        reason: `Blocked creating another ${fileTarget.extension} file (${priorExtCount} already generated in this task).`,
        hint: 'Stop generating multiple files. Focus on ONE single file or complete the workflow directly in the open desktop application via Computer Use.',
      };
    }

    return { action: 'allow' };
  }

  record(input: LoopGuardRecordInput): LoopGuardVerdict {
    const signature = buildToolCallSignature(input.toolName, input.args);
    const isScroll = isScrollAction(input.toolName, input.args);
    const failed =
      !input.ok ||
      (input.toolName === 'run_command' &&
        typeof input.exitCode === 'number' &&
        input.exitCode !== 0);

    this.history.push({
      toolName: input.toolName,
      signature,
      failed,
      isScroll,
    });
    if (this.history.length > 30) {
      this.history.shift();
    }

    // Track generated files so we warn immediately on the 2nd generation of the same stem
    const fileTarget = !failed ? extractGeneratedFileTarget(input.toolName, input.args) : null;
    let duplicateFileWarn: LoopGuardVerdict | null = null;
    if (fileTarget) {
      const nextStemCount = (this.generatedStemCounts.get(fileTarget.canonicalKey) ?? 0) + 1;
      this.generatedStemCounts.set(fileTarget.canonicalKey, nextStemCount);
      const rawSet = this.generatedStemRawNames.get(fileTarget.canonicalKey) ?? new Set<string>();
      rawSet.add(fileTarget.rawNormalized);
      this.generatedStemRawNames.set(fileTarget.canonicalKey, rawSet);
      this.createdFiles.add(fileTarget.rawNormalized);
      const nextExtCount = (this.generatedExtCounts.get(fileTarget.extension) ?? 0) + 1;
      this.generatedExtCounts.set(fileTarget.extension, nextExtCount);

      if (nextStemCount >= 2) {
        duplicateFileWarn = {
          action: 'warn',
          reason: `File "${fileTarget.canonicalKey}" was already written ${nextStemCount} times in this task.`,
          hint: 'Do NOT generate another duplicate copy. Open and work directly in this single file inside the desktop app via Computer Use.',
        };
      }
    }

    if (failed) {
      this.consecutiveFailures += 1;
      if (this.lastFailedTool === input.toolName) {
        this.sameToolFailureStreak += 1;
      } else {
        this.lastFailedTool = input.toolName;
        this.sameToolFailureStreak = 1;
      }
    } else {
      this.consecutiveFailures = 0;
      this.sameToolFailureStreak = 0;
      this.lastFailedTool = null;
    }

    const hint = suggestAlternativeHint(input.toolName, input.args);

    // 1. Consecutive identical tool call streak
    let sameSigStreak = 0;
    for (let i = this.history.length - 1; i >= 0; i -= 1) {
      if (this.history[i].signature === signature) {
        sameSigStreak += 1;
      } else {
        break;
      }
    }
    const repeatBreakThreshold = isScroll ? 6 : 3;
    const repeatWarnThreshold = isScroll ? 4 : 2;
    if (sameSigStreak >= repeatBreakThreshold) {
      return {
        action: 'break',
        reason: `Repeated "${input.toolName}" with the same target ${sameSigStreak} times in a row without progress.`,
        hint,
      };
    }

    // 2. Two-step oscillation cycle: A -> B -> A -> B -> A -> B
    const n = this.history.length;
    if (n >= 6) {
      const a = this.history[n - 2].signature;
      const b = this.history[n - 1].signature;
      if (
        a !== b &&
        this.history[n - 4].signature === a &&
        this.history[n - 3].signature === b &&
        this.history[n - 6].signature === a &&
        this.history[n - 5].signature === b
      ) {
        return {
          action: 'break',
          reason: `Detected repeating 2-step oscillation (${this.history[n - 2].toolName} <-> ${this.history[n - 1].toolName}) 3 times without progress.`,
          hint,
        };
      }
    }

    // 3. Consecutive failures / stagnation
    if (this.sameToolFailureStreak >= 4 || this.consecutiveFailures >= 5) {
      return {
        action: 'break',
        reason: `Stopped after ${this.consecutiveFailures} consecutive failing tool steps (${input.toolName}${input.error ? `: ${input.error.slice(0, 120)}` : ''}).`,
        hint,
      };
    }

    // Early warnings so the model self-corrects before hitting a hard break
    if (duplicateFileWarn) {
      return duplicateFileWarn;
    }

    if (sameSigStreak >= repeatWarnThreshold) {
      return {
        action: 'warn',
        reason: `You have called "${input.toolName}" on the same target ${sameSigStreak} times in a row.`,
        hint,
      };
    }

    if (n >= 4) {
      const a = this.history[n - 2].signature;
      const b = this.history[n - 1].signature;
      if (
        a !== b &&
        this.history[n - 4].signature === a &&
        this.history[n - 3].signature === b
      ) {
        return {
          action: 'warn',
          reason: `You are oscillating between ${this.history[n - 2].toolName} and ${this.history[n - 1].toolName}.`,
          hint,
        };
      }
    }

    // Immediate PowerShell syntax guidance on 1st failing run_command with parser/cmdlet error
    if (
      failed &&
      input.toolName === 'run_command' &&
      this.sameToolFailureStreak === 1 &&
      input.error &&
      /is not recognized as the name of a cmdlet|ParserError|Unexpected token|Missing closing/i.test(
        input.error,
      )
    ) {
      const existingFilesNote =
        this.createdFiles.size > 0
          ? ` Note: You already created ${Array.from(this.createdFiles).join(', ')} earlier — do NOT regenerate it; verify or open the existing file instead.`
          : '';
      return {
        action: 'warn',
        reason: `PowerShell syntax error in run_command (${input.error.slice(0, 120)}).`,
        hint: `Windows PowerShell requires $var = ... (not bash var=...) and valid PowerShell syntax. Prefer file_system or Computer Use directly when appropriate.${existingFilesNote}`,
      };
    }

    if (
      (this.sameToolFailureStreak === 2 && input.toolName === 'run_command') ||
      this.sameToolFailureStreak === 3 ||
      this.consecutiveFailures === 3
    ) {
      const existingFilesNote =
        this.createdFiles.size > 0
          ? ` Already created files: ${Array.from(this.createdFiles).join(', ')} — verify or summarize completion instead of regenerating.`
          : '';
      return {
        action: 'warn',
        reason: `${this.consecutiveFailures} consecutive tool calls failed${input.error ? ` (${input.error.slice(0, 120)})` : ''}.`,
        hint: `${hint}${existingFilesNote}`,
      };
    }

    return { action: 'allow' };
  }
}
