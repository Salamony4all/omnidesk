import {
  CURATED_GOOGLE_LIVE_MODELS,
  partitionGoogleModels,
} from '../../shared/google-models.ts';
import type {
  ChatImageAttachment,
  ChatStreamItem,
  CustomAutomation,
  DiscoveredModel,
} from '../../shared/types.ts';
import { detectExplicitUtteranceDevice } from '../../shared/custom-automations.ts';
import { isSafetyBlockError, selectTaskHistory } from '../../shared/task-context-utils.ts';
import {
  executeStandalonePhoneTool,
  tryInstantLocalPhoneCommand,
  type StandaloneBridgeCaller,
} from './standalone-phone-bridge.ts';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

export interface StandaloneToolEvent {
  name: string;
  status: 'running' | 'completed' | 'error';
  summary: string;
}

export interface StandaloneGeminiChatResult {
  ok: boolean;
  reply: string;
  toolSteps: StandaloneToolEvent[];
  error?: string;
}

export function formatStandaloneToolRunningLabel(
  toolName: string,
  args?: Record<string, unknown>,
): string {
  switch (toolName) {
    case 'android_phone_screen':
      return 'Reading phone screen…';
    case 'android_phone_action': {
      const action = String(args?.action ?? '').trim();
      switch (action) {
        case 'tap':
          return args?.label ? `Tapping "${String(args.label).slice(0, 28)}"…` : 'Tapping screen…';
        case 'long_press':
          return 'Long-pressing…';
        case 'swipe':
          return 'Swiping…';
        case 'scroll':
          return args?.direction ? `Scrolling ${String(args.direction)}…` : 'Scrolling…';
        case 'type':
          return 'Typing…';
        case 'launch_app': {
          const target = String(args?.package_name || args?.text || '').trim();
          return target ? `Opening ${target.slice(0, 28)}…` : 'Opening app…';
        }
        case 'open_url':
          return 'Opening link…';
        case 'key':
          return args?.key ? `Pressing ${String(args.key)}…` : 'Pressing key…';
        case 'wake':
          return 'Waking screen…';
        case 'list_apps':
          return 'Checking apps…';
        case 'clipboard_read':
        case 'clipboard_write':
          return 'Accessing clipboard…';
        default:
          return 'Controlling phone…';
      }
    }
    case 'run_steps':
      return 'Running phone steps…';
    case 'run_custom_automation':
      return args?.name ? `Running ${String(args.name).slice(0, 28)}…` : 'Running action…';
    case 'delegate_phone_task':
      return 'Completing phone task…';
    default:
      return `Running ${toolName.replace(/_/g, ' ')}…`;
  }
}

export function buildStandalonePhoneToolDeclarations(options?: {
  nonBlocking?: boolean;
  includeDelegation?: boolean;
}): Array<Record<string, unknown>> {
  const maybeNonBlocking = options?.nonBlocking ? { behavior: 'NON_BLOCKING' } : {};
  const tools: Array<Record<string, unknown>> = [
    {
      name: 'android_phone_screen',
      ...maybeNonBlocking,
      description:
        'Read the current Android phone screen (active app, UI elements with element_id and normalized 0..1000 coordinates, and optional screenshot). Call this before tapping unlabeled elements.',
      parameters: {
        type: 'OBJECT',
        properties: {
          query: {
            type: 'STRING',
            description: 'Optional text filter for visible UI elements.',
          },
          include_screenshot: {
            type: 'BOOLEAN',
            description: 'Include a JPEG screenshot (default true).',
          },
        },
      },
    },
    {
      name: 'android_phone_action',
      ...maybeNonBlocking,
      description:
        'Control this Android phone directly: tap, long_press, swipe, scroll, type, key (HOME/BACK/RECENTS/NOTIFICATIONS/QUICK_SETTINGS/ENTER/DEL/VOLUME_UP/VOLUME_DOWN/VOLUME_MUTE/MEDIA_PLAY_PAUSE/MEDIA_PLAY/MEDIA_PAUSE/MEDIA_NEXT/MEDIA_PREVIOUS/MEDIA_STOP/WAKEUP), launch_app, open_url (with optional browser name or package ID such as "Brave - Beta" / com.brave.browser_beta), wake, list_apps, clipboard_read, clipboard_write.',
      parameters: {
        type: 'OBJECT',
        properties: {
          action: {
            type: 'STRING',
            description:
              'One of: tap, long_press, swipe, scroll, type, key, launch_app, open_url, wake, list_apps, clipboard_read, clipboard_write.',
          },
          element_id: { type: 'STRING', description: 'Element ID from android_phone_screen.' },
          label: { type: 'STRING', description: 'Visible element label to tap.' },
          snapshot_id: { type: 'STRING', description: 'Snapshot ID from android_phone_screen.' },
          x: { type: 'NUMBER', description: 'Normalized 0..1000 X coordinate.' },
          y: { type: 'NUMBER', description: 'Normalized 0..1000 Y coordinate.' },
          to_x: { type: 'NUMBER', description: 'Normalized 0..1000 end X coordinate.' },
          to_y: { type: 'NUMBER', description: 'Normalized 0..1000 end Y coordinate.' },
          direction: { type: 'STRING', description: 'Scroll direction: up, down, left, or right.' },
          text: { type: 'STRING', description: 'Text to type, clipboard text, or app name.' },
          url: { type: 'STRING', description: 'URL or settings:* link for open_url.' },
          browser: {
            type: 'STRING',
            description: 'Browser label or package (e.g. "brave", "Brave - Beta", "chrome").',
          },
          press_enter: { type: 'BOOLEAN', description: 'Press Enter/Search after typing.' },
          append: { type: 'BOOLEAN', description: 'Append instead of replacing field text.' },
          key: { type: 'STRING', description: 'Android key or media key name.' },
          package_name: { type: 'STRING', description: 'App name or package ID for launch_app.' },
        },
        required: ['action'],
      },
    },
    {
      name: 'run_steps',
      ...maybeNonBlocking,
      description:
        'Execute 1 to 32 sequential local phone steps (android_phone_action, android_phone_screen, run_custom_automation, wait) in one fast batch.',
      parameters: {
        type: 'OBJECT',
        properties: {
          steps: {
            type: 'ARRAY',
            description: 'Ordered local steps to run sequentially.',
            items: {
              type: 'OBJECT',
              properties: {
                tool: {
                  type: 'STRING',
                  description: 'android_phone_action, android_phone_screen, run_custom_automation, or wait.',
                },
                args: {
                  type: 'OBJECT',
                  properties: {
                    action: { type: 'STRING' },
                    element_id: { type: 'STRING' },
                    label: { type: 'STRING' },
                    snapshot_id: { type: 'STRING' },
                    x: { type: 'NUMBER' },
                    y: { type: 'NUMBER' },
                    to_x: { type: 'NUMBER' },
                    to_y: { type: 'NUMBER' },
                    direction: { type: 'STRING' },
                    text: { type: 'STRING' },
                    url: { type: 'STRING' },
                    browser: { type: 'STRING' },
                    press_enter: { type: 'BOOLEAN' },
                    append: { type: 'BOOLEAN' },
                    key: { type: 'STRING' },
                    package_name: { type: 'STRING' },
                    name: { type: 'STRING' },
                    wait_ms: { type: 'NUMBER' },
                  },
                },
                delay_ms: { type: 'NUMBER' },
              },
              required: ['tool'],
            },
          },
          stop_on_error: { type: 'BOOLEAN' },
        },
        required: ['steps'],
      },
    },
    {
      name: 'run_custom_automation',
      ...maybeNonBlocking,
      description:
        'Run a saved user custom action by name or trigger phrase (e.g. opening a Home-screen shortcut like YT Music in Brave).',
      parameters: {
        type: 'OBJECT',
        properties: {
          name: {
            type: 'STRING',
            description: 'Name or trigger phrase of the saved custom action.',
          },
        },
        required: ['name'],
      },
    },
  ];

  if (options?.includeDelegation) {
    tools.push({
      name: 'delegate_phone_task',
      ...maybeNonBlocking,
      description:
        'Delegate a complex multi-step Android workflow (or a direct action that failed) to the selected reasoning model directly on-device and return a concise completion report.',
      parameters: {
        type: 'OBJECT',
        properties: {
          goal: {
            type: 'STRING',
            description: 'Clear description of the full multi-step phone goal to complete.',
          },
          max_steps: {
            type: 'NUMBER',
            description: 'Optional maximum reasoning/action steps.',
          },
        },
        required: ['goal'],
      },
    });
  }

  return tools;
}

export function buildStandaloneSystemInstruction(
  customAutomations: readonly CustomAutomation[],
  options?: {
    liveVoice?: boolean;
    liveOnly?: boolean;
    workerModel?: string;
    googleSearch?: boolean;
    proactiveVideo?: boolean;
    recentSessionSummary?: string;
    customVocabulary?: readonly string[];
  },
): string {
  const enabledPhoneActions = customAutomations.filter(
    (a) => a.enabled && a.steps.some((s) => s.kind.startsWith('phone_')),
  );
  const automationList =
    enabledPhoneActions.length > 0
      ? `\nSaved phone custom actions (call run_custom_automation first when matching):\n${enabledPhoneActions
          .map((a) => `- "${a.name}" (triggers: ${a.triggers.join(', ')})`)
          .join('\n')}`
      : '';
  const delegationLine =
    options?.liveVoice && options.liveOnly === false
      ? `DIRECT vs DELEGATION GUIDE: Execute direct phone actions yourself in <1s (launch_app, open_url with browser, list_apps, media/navigation keys, saved run_custom_automation, and deterministic multi-step batches via run_steps). Call delegate_phone_task only for open-ended multi-screen visual workflows where each tap depends on reading new app screens (or if a direct action fails) so ${options.workerModel || 'your picked reasoning model'} completes the loop cleanly.`
      : options?.liveVoice && options.liveOnly === true
        ? 'You are in Direct Live Only mode — execute every phone step directly using android_phone_screen, android_phone_action, run_steps, and run_custom_automation.'
        : '';
  const searchLine = options?.googleSearch
    ? 'Native Google Search grounding is enabled — answer live web facts, weather, news, and docs directly in <1s without opening a browser unless asked.'
    : '';
  const watchLine = options?.proactiveVideo
    ? 'Proactive Watch Mode is ON — silently monitor screen frames and speak up concisely only when a meaningful change, error, or requested condition occurs.'
    : '';
  const contextLine = options?.recentSessionSummary?.trim()
    ? `Recent chat context: ${options.recentSessionSummary.trim()}`
    : '';
  const vocabList = (options?.customVocabulary ?? [])
    .map((v) => v.trim())
    .filter((v) => v.length >= 2 && v.length <= 40)
    .slice(0, 40);
  const vocabLine =
    vocabList.length > 0 ? `Known apps & custom phrases: ${vocabList.join(', ')}.` : '';
  const pacingLine = options?.liveVoice
    ? 'Speak with calm, natural pacing and complete each spoken sentence cleanly — do not rush, trail off, or repeat partial filler phrases while waiting for tool results.'
    : '';
  return [
    'You are OmniDesk running standalone directly on the user’s Android phone (no PC connected).',
    'Act directly and concisely using android_phone_screen, android_phone_action, run_steps, and run_custom_automation.',
    'Prefer run_custom_automation for saved shortcuts, launch_app for known apps, open_url (with browser when asked) for links, and media keys for play/pause/next/volume.',
    'If the user asks what is on their phone Home screen (or to tap a Home-screen shortcut) while com.omnidesk.phone or another app is open, call android_phone_action(action="key", key="HOME") first and then android_phone_screen — never ask the user to press Home manually.',
    searchLine,
    watchLine,
    contextLine,
    vocabLine,
    delegationLine,
    pacingLine,
    'After executing actions, reply in 1-2 short, natural sentences. If PC control is requested, explain briefly that pairing with a PC is optional under Settings → AI → Connect PC.',
    automationList,
  ]
    .filter(Boolean)
    .join('\n');
}

export async function fetchStandaloneGoogleModels(
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{
  ok: boolean;
  agentModels: DiscoveredModel[];
  liveModels: DiscoveredModel[];
  error?: string;
}> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    return {
      ok: true,
      agentModels: [
        { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', provider: 'google', tags: ['Fast', 'Vision'] },
        { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', provider: 'google', tags: ['Reasoning', 'Vision'] },
      ],
      liveModels: [...CURATED_GOOGLE_LIVE_MODELS],
    };
  }
  try {
    const res = await fetchImpl(
      `${GEMINI_API_BASE}/models?key=${encodeURIComponent(cleanKey)}&pageSize=100`,
    );
    const data = (await res.json()) as {
      models?: Array<{
        name?: string;
        displayName?: string;
        supportedGenerationMethods?: string[];
      }>;
      error?: { message?: string };
    };
    if (!res.ok) {
      return {
        ok: false,
        agentModels: [],
        liveModels: [...CURATED_GOOGLE_LIVE_MODELS],
        error: data?.error?.message || `Gemini API error (HTTP ${res.status})`,
      };
    }
    const discovered: DiscoveredModel[] = [];
    for (const m of data.models ?? []) {
      const id = String(m.name ?? '').replace(/^models\//, '').trim();
      if (!id) continue;
      const methods = Array.isArray(m.supportedGenerationMethods)
        ? m.supportedGenerationMethods
        : [];
      const supportsChat = methods.includes('generateContent');
      const supportsLive = methods.includes('bidiGenerateContent');
      if (!supportsChat && !supportsLive) continue;
      discovered.push({
        id,
        label: String(m.displayName ?? id).trim(),
        provider: 'google',
        tags: supportsLive ? ['Live'] : ['Vision'],
      });
    }
    const partitioned = partitionGoogleModels(discovered, {
      includeSpecializedDefaults: true,
    });
    return {
      ok: true,
      agentModels: partitioned.agentModels,
      liveModels: partitioned.liveModels,
    };
  } catch (err) {
    return {
      ok: false,
      agentModels: [],
      liveModels: [...CURATED_GOOGLE_LIVE_MODELS],
      error: err instanceof Error ? err.message : 'Unable to reach Gemini API.',
    };
  }
}

export async function runStandaloneGeminiChat(options: {
  prompt: string;
  attachments?: readonly ChatImageAttachment[];
  apiKey: string;
  model: string;
  history: readonly ChatStreamItem[];
  customAutomations: readonly CustomAutomation[];
  freshSessionPerTask?: boolean;
  includeScreenshot?: boolean;
  onToolEvent?: (event: StandaloneToolEvent) => void;
  caller?: StandaloneBridgeCaller;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<StandaloneGeminiChatResult> {
  const prompt = options.prompt.trim();
  const attachments = options.attachments ?? [];
  if (!prompt && attachments.length === 0) {
    return { ok: false, reply: '', toolSteps: [], error: 'Message is empty.' };
  }

  if (detectExplicitUtteranceDevice(prompt) === 'pc') {
    return {
      ok: true,
      reply:
        'Your PC is not connected right now (Standalone Phone mode is active). Tap Connect PC to pair and run tasks on your Windows PC.',
      toolSteps: [],
    };
  }

  // 1. Instant 0ms local dispatch (works even with no API key configured)
  const instant = await tryInstantLocalPhoneCommand(prompt, options.customAutomations, {
    caller: options.caller,
    signal: options.signal,
  });
  if (instant.matched) {
    const step: StandaloneToolEvent = {
      name: instant.kind === 'automation' ? 'run_custom_automation' : 'android_phone_action',
      status: instant.ok ? 'completed' : 'error',
      summary: instant.summary,
    };
    options.onToolEvent?.(step);
    return {
      ok: instant.ok,
      reply: instant.summary,
      toolSteps: [step],
      ...(instant.ok ? {} : { error: instant.summary }),
    };
  }

  // 2. If no Gemini API key yet, guide the user clearly
  const cleanKey = options.apiKey.trim();
  if (!cleanKey) {
    return {
      ok: true,
      reply:
        'Add your Gemini API key under Settings (⚙) → AI to chat and use Live Voice directly on this phone. Instant Actions, media controls, and basic "open <app>" commands already work without a key.',
      toolSteps: [],
    };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const model = (options.model || 'gemini-2.5-flash').replace(/^models\//, '').trim();
  const toolSteps: StandaloneToolEvent[] = [];

  const rawHistory: Array<{ role: 'user' | 'assistant'; text: string }> = [];
  for (const item of options.history.slice(-12)) {
    if (item.toolCall || !item.text?.trim()) continue;
    if (item.role === 'user' || item.role === 'assistant') {
      rawHistory.push({ role: item.role, text: item.text.trim() });
    }
  }
  const isolated = selectTaskHistory({
    history: rawHistory,
    memoryBlock: '',
    prompt,
    freshSessionPerTask: options.freshSessionPerTask !== false,
  });

  let contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = [];
  for (const item of isolated.history) {
    contents.push({
      role: item.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: item.text }],
    });
  }
  const currentParts: Array<Record<string, unknown>> = [];
  if (prompt) currentParts.push({ text: prompt });
  for (const att of attachments) {
    const match = /^data:([^;,]+);base64,(.+)$/i.exec(att.dataUrl || '');
    if (match) {
      currentParts.push({
        inlineData: {
          mimeType: match[1] || att.mimeType || 'image/jpeg',
          data: match[2],
        },
      });
    }
  }
  contents.push({ role: 'user', parts: currentParts });

  const tools = [{ functionDeclarations: buildStandalonePhoneToolDeclarations() }];
  const systemInstruction = {
    parts: [{ text: buildStandaloneSystemInstruction(options.customAutomations) }],
  };

  let retriedCleanSafety = false;
  const maxTurns = 10;
  try {
    for (let turn = 0; turn < maxTurns; turn += 1) {
      options.signal?.throwIfAborted();
      const res = await fetchImpl(
        `${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cleanKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: options.signal,
          body: JSON.stringify({
            systemInstruction,
            contents,
            tools,
            generationConfig: {
              temperature: 0.4,
            },
          }),
        },
      );
      const data = (await res.json()) as {
        candidates?: Array<{
          content?: {
            role?: string;
            parts?: Array<{
              text?: string;
              functionCall?: { name?: string; args?: Record<string, unknown> };
            }>;
          };
        }>;
        error?: { message?: string };
      };
      if (!res.ok) {
        const errMsg = data?.error?.message || `Gemini API returned HTTP ${res.status}.`;
        if (!retriedCleanSafety && turn === 0 && contents.length > 1 && isSafetyBlockError(errMsg)) {
          retriedCleanSafety = true;
          contents = [{ role: 'user', parts: [{ text: prompt }] }];
          turn -= 1;
          continue;
        }
        return { ok: false, reply: '', toolSteps, error: errMsg };
      }

      const parts = data.candidates?.[0]?.content?.parts ?? [];
      const calls = parts
        .filter((p) => p.functionCall && typeof p.functionCall.name === 'string')
        .map((p) => p.functionCall!);

      if (calls.length === 0) {
        const text = parts
          .map((p) => (typeof p.text === 'string' ? p.text : ''))
          .join('')
          .trim();
        return {
          ok: true,
          reply: text || (toolSteps.length > 0 ? toolSteps[toolSteps.length - 1].summary : 'Done.'),
          toolSteps,
        };
      }

      contents.push({
        role: 'model',
        parts: parts.map((p) => ({ ...p })),
      });

      const responseParts: Array<Record<string, unknown>> = [];
      for (const call of calls) {
        const toolName = String(call.name);
        const toolArgs = call.args && typeof call.args === 'object' ? call.args : {};
        if (toolName === 'android_phone_screen' && options.includeScreenshot === false) {
          toolArgs.include_screenshot = false;
        }
        options.onToolEvent?.({
          name: toolName,
          status: 'running',
          summary: formatStandaloneToolRunningLabel(toolName, toolArgs),
        });
        const result = await executeStandalonePhoneTool(
          toolName,
          toolArgs,
          options.customAutomations,
          { caller: options.caller, signal: options.signal },
        );
        const step: StandaloneToolEvent = {
          name: toolName,
          status: result.ok ? 'completed' : 'error',
          summary: result.summary,
        };
        toolSteps.push(step);
        options.onToolEvent?.(step);

        responseParts.push({
          functionResponse: {
            name: toolName,
            response: result.response,
          },
        });
        if (result.screenshotBase64 && options.includeScreenshot !== false) {
          responseParts.push({
            inlineData: {
              mimeType: result.screenshotMimeType || 'image/jpeg',
              data: result.screenshotBase64,
            },
          });
        }
      }

      contents.push({
        role: 'user',
        parts: responseParts,
      });
    }

    return {
      ok: true,
      reply:
        toolSteps.length > 0
          ? `Completed ${toolSteps.length} steps: ${toolSteps[toolSteps.length - 1].summary}`
          : 'Stopped after maximum steps.',
      toolSteps,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { ok: false, reply: 'Stopped.', toolSteps, error: 'Stopped' };
    }
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, reply: '', toolSteps, error: msg };
  }
}
