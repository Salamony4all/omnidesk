export interface ModelHistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

const PURE_CONVERSATION_EXACT_RE =
  /^(?:hi|hello|hey|yo|sup|hiya|good\s+(?:morning|afternoon|evening|night)|good\s+job|nice\s+job|great\s+job|well\s+done|awesome|nice|cool|great|thanks|thank\s+you|thx|ty|ok|okay|got\s+it|sure|bye|goodbye|see\s+ya|cheers|welcome|how\s+are\s+you|what'?s\s+up|مرحبا|مرحباً|اهلا|أهلا|أهلاً|السلام\s+عليكم|شكرا|شكراً|ممتاز|تمام|حسنا|حسناً|طيب|يعطيك\s+العافية)[!?.…؟\s]*$/i;

const PURE_META_QUESTION_RE =
  /^(?:can\s+you\s+(?:talk|speak|hear\s+me)|talk\s+with\s+voice|speak\s+to\s+me|which\s+model\s+(?:is\s+that|are\s+you(?:\s+using)?)|what\s+model\s+(?:is\s+that|are\s+you(?:\s+using)?)|who\s+are\s+you)[!?.…؟\s]*$/i;

const ACTION_OR_SCREEN_HINT_RE =
  /\b(?:open|launch|click|tap|press|type|write|draw|paint|play|pause|stop|skip|next|prev|previous|mute|volume|scroll|swipe|search|find|check|see|look|inspect|screen|desktop|window|windows|browser|chrome|brave|edge|firefox|taskbar|shortcut|app|file|folder|terminal|command|url|http|youtube|music|spotify|phone|pc|computer|laptop|run|close|minimize|maximize|screenshot|capture|copy|paste|retry|continue)\b/i;

const FOLLOW_UP_START_RE =
  /^(?:retry|try\s+again|continue(?:\s+differently)?|do\s+it|do\s+that|play\s+it|open\s+it|close\s+it|fix\s+it|fix\s+that|that'?s\s+|no[,!.\s]+|not\s+that|instead[,:\s]+|wrong\s+|why\s+did\s+(?:you|it|that)|actually[,:\s]+|same\s+(?:thing|song|music|one)|and\s+(?:then\s+)?(?:play|open|click|tap|send|type)|what\s+about\s+|how\s+about\s+|make\s+it\s+|change\s+it\s+|which\s+one\b|the\s+(?:first|second|third|last)\s+one\b|tell\s+me\s+more\b|explain\s+that\b|summarize\s+that\b|recheck\b|check\s+(?:again|now)\b|now\s+|حاول\s+(?:مجددا|مجدداً|ثانية)|كمل|أكمل|اكمل|لا[،,\s]+|ليس\s+هذا|نفس\s+(?:الشيء|الشي|الأغنية|المقطع))/i;

const FOLLOW_UP_PRONOUN_RE =
  /\b(?:play\s+it|open\s+it|run\s+it|try\s+it|do\s+it|send\s+it|make\s+it|change\s+it|that\s+one|same\s+song|same\s+track|instead\s+of\s+(?:chrome|brave|edge|firefox)|not\s+(?:chrome|brave|edge|firefox))\b/i;

const SHORT_CONFIRMATION_RE =
  /^(?:yes|yeah|yep|yup|no|nope|nah|ok|okay|sure|go\s+ahead|proceed|do\s+it|please(?:\s+do)?|sounds\s+good|alright|fine|continue|نعم|ايوه|أيوة|موافق|تفضل|استمر|لا)[!?.…؟\s]*$/i;

const ASSISTANT_QUESTION_RE =
  /(?:would\s+you\s+like|do\s+you\s+want|should\s+i|want\s+me\s+to|shall\s+i|let\s+me\s+know\s+if|which\s+one|confirm\s+if|go\s+ahead\?|هل\s+تريد|أكمل؟|هل\s+أقوم)/i;

const POISONED_ERROR_RE =
  /(?:^\s*400\s+request\s+blocked\s+due\s+to\s+safety|safety\s+violations?\s*\(harmful\s+content\)|^live\s+session\s+(?:opened|closed|failed\s+to\s+connect|disconnected)|you\s+exceeded\s+your\s+current\s+quota|gemini\s+live\s+(?:setup\s+closed|quota\s+exhausted|text\s+turn\s+(?:timed\s+out|failed))|no\s+active\s+gemini\s+live\s+session|stopped\s+automatically\s+to\s+prevent\s+an\s+infinite\s+loop|detected\s+repeating\s+\d+-step\s+oscillation|blocked\s+by\s+gemini\s+(?:computer\s+use\s+)?safety\s+system|request\s+blocked\s+by\s+safety|BROWSER_MISMATCH|DEFAULT_BROWSER_CDP_UNAVAILABLE|Request\s+failed\s*\(|\bHTTP\s+(?:400|429|500|502|503)\b|Unable\s+to\s+reach\s+(?:PC|your\s+PC)|\btimed?\s+out\b|model\s+not\s+found|not\s+supported\s+for\s+this\s+model|session\s+disconnected\s+or\s+revoked|automation\s+is\s+hard-stopped|waiting\s+for\s+your\s+response\s+on\s+the\s+active\s+prompt\s+card|^(?:stopped|aborted)\.?$)/i;

const SAFETY_BLOCK_ERROR_RE =
  /(?:request\s+blocked\s+due\s+to\s+safety|safety\s+violations?|harmful\s+content|prohibited_content|blocked\s+by\s+.*safety|finish_reason.*safety|\bsafety\b.*\bblocked\b)/i;

export function assistantAskedQuestion(text: string | undefined | null): boolean {
  if (!text || typeof text !== 'string') return false;
  const trimmed = text.trim();
  if (!trimmed) return false;
  return trimmed.endsWith('?') || trimmed.endsWith('؟') || ASSISTANT_QUESTION_RE.test(trimmed);
}

/**
 * Returns true when a prompt is a short greeting, acknowledgment, or assistant meta-question
 * that should NEVER trigger unsolicited desktop inspection, auto-minimize, or re-execution of
 * a stale prior task. Short confirmations answering an assistant question ("yes", "ok", "sure")
 * return false so interactive confirmations keep working seamlessly.
 */
export function isPureConversationalPrompt(
  rawPrompt: string,
  lastAssistantText?: string,
): boolean {
  const trimmed = (rawPrompt || '').trim();
  if (!trimmed || trimmed.length > 90) return false;
  if (SHORT_CONFIRMATION_RE.test(trimmed) && assistantAskedQuestion(lastAssistantText)) {
    return false;
  }
  if (PURE_CONVERSATION_EXACT_RE.test(trimmed)) return true;
  if (PURE_META_QUESTION_RE.test(trimmed)) return true;
  if (ACTION_OR_SCREEN_HINT_RE.test(trimmed)) return false;
  // Very short 1–3 word casual chat without any action/screen/device words
  const words = trimmed.replace(/[^\p{L}\p{N}\s']/gu, ' ').trim().split(/\s+/).filter(Boolean);
  return words.length <= 3 && /^(?:hi|hey|hello|thanks|thank|good|great|nice|ok|okay|yes|no|cool|awesome|lol|haha|sup|yo|مرحبا|أهلا|اهلا|شكرا|تمام)$/i.test(words[0] || '');
}

/**
 * Returns true when the user prompt explicitly refers to, corrects, or retries the
 * immediately preceding turn (e.g. "That's chrome browser not brave", "Play it on my phone",
 * "Retry", "Continue differently"), or confirms an assistant question.
 */
export function isFollowUpPrompt(
  rawPrompt: string,
  lastAssistantText?: string,
): boolean {
  const trimmed = (rawPrompt || '').trim();
  if (!trimmed) return false;
  if (SHORT_CONFIRMATION_RE.test(trimmed) && assistantAskedQuestion(lastAssistantText)) {
    return true;
  }
  if (isPureConversationalPrompt(trimmed, lastAssistantText)) return false;
  if (FOLLOW_UP_START_RE.test(trimmed)) return true;
  if (FOLLOW_UP_PRONOUN_RE.test(trimmed)) return true;
  return false;
}

/**
 * Detects assistant/system error bubbles and Live connection noise that must NEVER be
 * replayed into future LLM turns (preventing safety-block loops and stale-task resurrection).
 */
export function isPoisonedErrorMessage(text: string | undefined | null): boolean {
  if (!text || typeof text !== 'string') return false;
  const trimmed = text.trim();
  if (!trimmed) return true;
  return POISONED_ERROR_RE.test(trimmed);
}

/**
 * Detects Google/Gemini 400 safety-filter blocks so the agent can retry cleanly on fresh
 * context or fall back to another model instead of poisoning the session.
 */
export function isSafetyBlockError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return SAFETY_BLOCK_ERROR_RE.test(msg);
}

/**
 * Removes poisoned error responses (e.g., 400 safety blocks, quota failures, loop-guard stops)
 * AND the orphaned failed user turn immediately preceding each poisoned response so failed
 * turns never corrupt future prompts.
 */
export function sanitizeHistoryForModel(
  history: readonly ModelHistoryTurn[],
): ModelHistoryTurn[] {
  const out: ModelHistoryTurn[] = [];
  for (let i = 0; i < history.length; i += 1) {
    const turn = history[i];
    if (!turn || !turn.text?.trim()) continue;

    if (turn.role === 'assistant' && isPoisonedErrorMessage(turn.text)) {
      // Also drop the immediately preceding user message that produced this error
      if (out.length > 0 && out[out.length - 1].role === 'user') {
        out.pop();
      }
      continue;
    }

    // Drop duplicate live status/error text if it somehow entered as a user turn
    if (isPoisonedErrorMessage(turn.text)) {
      continue;
    }

    out.push({ role: turn.role, text: turn.text.trim() });
  }
  return out;
}

/**
 * Only seed prior chat turns into a new Live Voice session when history seeding is enabled
 * AND `freshSessionPerTask` is explicitly disabled (`false`). Because `freshSessionPerTask`
 * defaults to `true` (undefined => true), legacy/default configs stay cleanly isolated.
 */
export function shouldSeedLiveHistory(settings?: {
  liveHistorySeeding?: boolean;
  freshSessionPerTask?: boolean;
} | null): boolean {
  if (!settings) return false;
  if (settings.liveHistorySeeding === false) return false;
  if (settings.freshSessionPerTask === true) return false;
  if (settings.freshSessionPerTask === false) return true;
  return settings.liveHistorySeeding === true;
}

/**
 * Wraps a brand-new independent typed prompt sent into an already-open Live session so
 * earlier spoken/typed turns in that socket cannot override or conflict with the new task.
 */
export function formatFreshLiveTurnPrompt(prompt: string, freshTaskBoundary: boolean): string {
  const trimmed = (prompt || '').trim();
  if (!trimmed || !freshTaskBoundary) return trimmed;
  return `[NEW INDEPENDENT REQUEST — ignore any prior unrelated tasks or errors in this session and fulfill only the following request]\n${trimmed}`;
}

/**
 * Selects the model conversation context for a single turn:
 * - Always strips poisoned error turns first.
 * - When `freshSessionPerTask` is true (default):
 *   - Independent tasks and pure greetings start with a completely fresh context (`[]`, `""`)
 *     so prior failed tasks, screenshots, or unrelated actions never bleed across tasks.
 *   - Explicit follow-ups/corrections ("That's chrome not brave", "Play it on my phone",
 *     "Retry") carry only the last 2 sanitized turns (4 messages max).
 * - When `freshSessionPerTask` is false:
 *   - Returns the sanitized rolling history and memory block.
 */
export function selectTaskHistory(options: {
  history: readonly ModelHistoryTurn[];
  memoryBlock: string;
  prompt: string;
  freshSessionPerTask: boolean;
}): {
  history: ModelHistoryTurn[];
  memoryBlock: string;
  isolated: boolean;
} {
  const cleaned = sanitizeHistoryForModel(options.history);
  const lastTurn = cleaned.length > 0 ? cleaned[cleaned.length - 1] : undefined;
  const lastAssistantText = lastTurn?.role === 'assistant' ? lastTurn.text : undefined;
  if (isPureConversationalPrompt(options.prompt, lastAssistantText)) {
    return { history: [], memoryBlock: '', isolated: true };
  }
  if (!options.freshSessionPerTask) {
    return {
      history: cleaned,
      memoryBlock: isPoisonedErrorMessage(options.memoryBlock) ? '' : options.memoryBlock,
      isolated: false,
    };
  }
  if (isFollowUpPrompt(options.prompt, lastAssistantText)) {
    return {
      history: cleaned.slice(-4),
      memoryBlock: '',
      isolated: false,
    };
  }
  return {
    history: [],
    memoryBlock: '',
    isolated: true,
  };
}

export interface RequestedBrowserCheck {
  browser: 'brave' | 'edge' | 'firefox' | 'opera' | 'vivaldi' | 'arc';
  label: string;
  wantsTaskbarOrShortcut: boolean;
}

/**
 * Detects when a user prompt explicitly asks for a specific non-Chrome browser
 * (e.g., Brave, Edge, Firefox) so OmniDesk never silently hijacks the task into Chrome CDP.
 */
export function detectRequestedNonChromeBrowser(
  rawPrompt: string | undefined | null,
): RequestedBrowserCheck | null {
  if (!rawPrompt || typeof rawPrompt !== 'string') return null;
  const text = rawPrompt.trim();
  if (!text) return null;

  const mentionsChrome = /\b(?:google\s+chrome|chrome)\b/i.test(text);
  const explicitlyRejectsChrome =
    /\bnot\s+(?:google\s+)?chrome\b|instead\s+of\s+(?:google\s+)?chrome\b|\b(?:that'?s|this\s+is|it'?s|opened)\s+(?:google\s+)?chrome\b.*\bnot\s+(?:brave|edge|firefox|opera|vivaldi|arc)\b/i.test(
      text,
    );
  if (mentionsChrome && !explicitlyRejectsChrome) {
    // If both Chrome and another browser are mentioned without rejecting Chrome, don't block CDP.
    return null;
  }

  const wantsTaskbarOrShortcut = /\b(?:taskbar|shortcut|pinned|pin|icon)\b/i.test(text);

  if (/\bbrave(?:\s+beta|\s+nightly)?\b/i.test(text)) {
    return { browser: 'brave', label: 'Brave', wantsTaskbarOrShortcut };
  }
  if (/\b(?:microsoft\s+edge|msedge|edge\s+browser|in\s+edge|using\s+edge|on\s+edge)\b/i.test(text)) {
    return { browser: 'edge', label: 'Microsoft Edge', wantsTaskbarOrShortcut };
  }
  if (/\bfirefox\b/i.test(text)) {
    return { browser: 'firefox', label: 'Firefox', wantsTaskbarOrShortcut };
  }
  if (/\bopera(?:\s+gx)?\b/i.test(text)) {
    return { browser: 'opera', label: 'Opera', wantsTaskbarOrShortcut };
  }
  if (/\bvivaldi\b/i.test(text)) {
    return { browser: 'vivaldi', label: 'Vivaldi', wantsTaskbarOrShortcut };
  }
  if (/\barc\s+browser\b/i.test(text)) {
    return { browser: 'arc', label: 'Arc', wantsTaskbarOrShortcut };
  }
  return null;
}
