import crypto from 'node:crypto';
import type {
  AndroidPhoneActionInput,
  AndroidPhoneActionResult,
  ControlTarget,
  CustomAutomation,
  LiveActionStep,
  SafetyPolicy,
} from '../../shared/types.ts';
import {
  isPhoneOnlyAutomation,
  mapMediaActionToAndroidKey,
  mapMediaActionToWindowsHotkey,
  normalizeMediaControlAction,
} from '../../shared/custom-automations.ts';
import type { PhoneShortcutTapResult } from './phone-shortcut-runner.ts';

export interface CustomAutomationStepResult {
  stepId: string;
  kind: string;
  ok: boolean;
  summary: string;
  error?: string;
}

export interface CustomAutomationRunResult {
  ok: boolean;
  automationId: string;
  name: string;
  summary: string;
  error?: string;
  stepResults: CustomAutomationStepResult[];
}

export interface RunCustomAutomationOptions {
  source: 'live_voice' | 'text_chat' | 'mcp_host';
  actorLabel?: string;
  parentTaskId?: string;
  policyOverride?: SafetyPolicy;
}

export interface CustomAutomationRunnerDeps {
  acquireLock: (req: {
    source: 'live_voice' | 'text_chat' | 'mcp_host';
    hostName: string;
    taskGoal: string;
    requiresForeground: boolean;
    device: 'pc' | 'phone';
  }) => { taskId: string; signal: AbortSignal; release: () => void };
  recordLiveAction: (step: LiveActionStep) => void;
  recordAudit: (entry: {
    source: 'live_voice' | 'text_chat' | 'mcp_host';
    hostName: string;
    toolName: string;
    status: 'completed' | 'error';
    durationMs: number;
    argsSummary: string;
    resultSummary: string;
  }) => void;
  setControlTarget: (target: ControlTarget, by: 'pc' | 'phone' | 'system') => void;
  tapPhoneHomeShortcut: (
    label: string,
    actorLabel: string,
    signal?: AbortSignal,
    policyOverride?: SafetyPolicy,
  ) => Promise<PhoneShortcutTapResult>;
  executeAndroidPhoneAction: (
    input: AndroidPhoneActionInput,
    actorLabel: string,
    signal?: AbortSignal,
    policyOverride?: SafetyPolicy,
  ) => Promise<AndroidPhoneActionResult>;
  openPcUrl: (
    url: string,
    browser?: string,
  ) => Promise<{ ok: boolean; summary: string; error?: string }>;
  executeTool: (
    toolName: string,
    args: Record<string, unknown>,
    ctx: {
      source: 'live_voice' | 'text_chat' | 'mcp_host';
      hostName: string;
      parentTaskId: string;
      policyOverride?: SafetyPolicy;
    },
  ) => Promise<Record<string, unknown>>;
  sleepMs?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

function defaultSleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  const clamped = Math.min(Math.max(Math.round(ms) || 500, 50), 30_000);
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason || new Error('Aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, clamped);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason || new Error('Aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Executes a user-defined custom automation directly across Phone and/or PC
 * without invoking an LLM planning loop.
 */
export async function executeCustomAutomation(
  automation: CustomAutomation,
  options: RunCustomAutomationOptions,
  deps: CustomAutomationRunnerDeps,
): Promise<CustomAutomationRunResult> {
  const phoneOnly = isPhoneOnlyAutomation(automation);
  const actorLabel = options.actorLabel || 'Custom Action';
  const ownLock = options.parentTaskId
    ? null
    : deps.acquireLock({
        source: options.source,
        hostName: actorLabel,
        taskGoal: `Custom action: ${automation.name}`,
        requiresForeground: false,
        device: phoneOnly ? 'phone' : 'pc',
      });
  const taskId = options.parentTaskId ?? ownLock!.taskId;
  const signal = ownLock?.signal;

  const liveActionId = `auto_${crypto.randomUUID().slice(0, 8)}`;
  const startedAt = new Date().toISOString();
  const startMs = Date.now();
  deps.recordLiveAction({
    id: liveActionId,
    toolName: 'run_custom_automation',
    label: `Running "${automation.name}"`,
    status: 'running',
    device: phoneOnly ? 'phone' : 'pc',
    startedAt,
  });

  const stepResults: CustomAutomationStepResult[] = [];
  let failedError: string | undefined;
  const sleep = deps.sleepMs ?? defaultSleepAbortable;

  try {
    for (const step of automation.steps) {
      signal?.throwIfAborted();
      if (step.kind === 'wait') {
        const waitMs = Math.min(Math.max(Math.round(step.waitMs ?? 500), 50), 30_000);
        await sleep(waitMs, signal);
        stepResults.push({ stepId: step.id, kind: step.kind, ok: true, summary: `Waited ${waitMs}ms` });
        continue;
      }

      if (step.kind === 'phone_tap_shortcut') {
        deps.setControlTarget('phone', 'system');
        const label = step.value?.trim() || '';
        const hit = await deps.tapPhoneHomeShortcut(label, actorLabel, signal, options.policyOverride);
        if (hit.ok) {
          stepResults.push({ stepId: step.id, kind: step.kind, ok: true, summary: hit.summary });
          continue;
        }
        if (step.fallbackUrl?.trim()) {
          const fbRes = await deps.executeAndroidPhoneAction(
            {
              action: 'open_url',
              url: step.fallbackUrl.trim(),
              browser: step.browser?.trim() || undefined,
            },
            actorLabel,
            signal,
            options.policyOverride,
          );
          stepResults.push({
            stepId: step.id,
            kind: step.kind,
            ok: fbRes.ok,
            summary: fbRes.ok
              ? `Shortcut "${label}" not visible; ${fbRes.summary}`
              : fbRes.summary,
            ...(fbRes.error ? { error: fbRes.error } : {}),
          });
          if (!fbRes.ok) {
            failedError = fbRes.error || fbRes.summary;
            break;
          }
          continue;
        }
        stepResults.push({
          stepId: step.id,
          kind: step.kind,
          ok: false,
          summary: hit.summary,
          error: hit.error,
        });
        failedError = hit.error || hit.summary;
        break;
      }

      if (step.kind === 'pc_open_url') {
        deps.setControlTarget('pc', 'system');
        const url = (step.url || step.value || '').trim();
        const opened = await deps.openPcUrl(url, step.browser);
        stepResults.push({
          stepId: step.id,
          kind: step.kind,
          ok: opened.ok,
          summary: opened.summary,
          ...(opened.error ? { error: opened.error } : {}),
        });
        if (!opened.ok) {
          failedError = opened.error || opened.summary;
          break;
        }
        continue;
      }

      const childCtx = {
        source: options.source,
        hostName: actorLabel,
        parentTaskId: taskId,
        policyOverride: options.policyOverride,
      };

      let toolRes: Record<string, unknown> | undefined;
      switch (step.kind) {
        case 'phone_launch_app':
          toolRes = await deps.executeTool(
            'android_phone_action',
            { action: 'launch_app', package_name: step.value || '', text: step.value || '' },
            childCtx,
          );
          break;
        case 'phone_open_url':
          toolRes = await deps.executeTool(
            'android_phone_action',
            {
              action: 'open_url',
              url: (step.url || step.value || '').trim(),
              ...(step.browser ? { browser: step.browser } : {}),
            },
            childCtx,
          );
          break;
        case 'phone_tap':
          toolRes = await deps.executeTool(
            'android_phone_action',
            {
              action: 'tap',
              ...(step.value ? { label: step.value } : {}),
              ...(typeof step.x === 'number' ? { x: step.x } : {}),
              ...(typeof step.y === 'number' ? { y: step.y } : {}),
            },
            childCtx,
          );
          break;
        case 'phone_type':
          toolRes = await deps.executeTool(
            'android_phone_action',
            {
              action: 'type',
              text: step.value || '',
              press_enter: step.pressEnter === true,
            },
            childCtx,
          );
          break;
        case 'phone_key':
          toolRes = await deps.executeTool(
            'android_phone_action',
            { action: 'key', key: step.value || 'HOME' },
            childCtx,
          );
          break;
        case 'phone_scroll':
          toolRes = await deps.executeTool(
            'android_phone_action',
            { action: 'scroll', direction: step.direction || 'down' },
            childCtx,
          );
          break;
        case 'phone_media': {
          const mediaAct = normalizeMediaControlAction(step.value) ?? 'play_pause';
          toolRes = await deps.executeTool(
            'android_phone_action',
            { action: 'key', key: mapMediaActionToAndroidKey(mediaAct) },
            childCtx,
          );
          break;
        }
        case 'pc_launch_app':
          toolRes = await deps.executeTool(
            'desktop_action',
            { action: 'launch_app', text: step.value || '' },
            childCtx,
          );
          break;
        case 'pc_hotkey':
          toolRes = await deps.executeTool(
            'desktop_action',
            { action: 'hotkey', keys: step.value || '' },
            childCtx,
          );
          break;
        case 'pc_command':
          toolRes = await deps.executeTool(
            'run_command',
            { command: step.value || '' },
            childCtx,
          );
          break;
        case 'pc_media': {
          const mediaAct = normalizeMediaControlAction(step.value) ?? 'play_pause';
          toolRes = await deps.executeTool(
            'desktop_action',
            { action: 'hotkey', keys: mapMediaActionToWindowsHotkey(mediaAct) },
            childCtx,
          );
          break;
        }
        default:
          toolRes = { ok: false, error: `Unsupported automation step kind: ${String(step.kind)}` };
      }

      const stepOk = toolRes?.ok !== false;
      const stepSummary =
        typeof toolRes?.summary === 'string' && toolRes.summary.trim()
          ? toolRes.summary.trim()
          : stepOk
            ? `Completed ${step.kind}`
            : `Failed ${step.kind}`;
      const stepError = typeof toolRes?.error === 'string' ? toolRes.error : undefined;
      stepResults.push({
        stepId: step.id,
        kind: step.kind,
        ok: stepOk,
        summary: stepSummary,
        ...(stepError ? { error: stepError } : {}),
      });
      if (!stepOk) {
        failedError = stepError || stepSummary;
        break;
      }
    }

    const ok = !failedError;
    const summary = ok
      ? stepResults.length === 1
        ? `${automation.name}: ${stepResults[0].summary}`
        : `${automation.name}: ${stepResults.map((s) => s.summary).join(' → ')}`
      : `${automation.name} failed: ${failedError}`;
    deps.recordLiveAction({
      id: liveActionId,
      toolName: 'run_custom_automation',
      label: summary.slice(0, 72),
      status: ok ? 'completed' : 'error',
      device: phoneOnly ? 'phone' : 'pc',
      startedAt,
      durationMs: Date.now() - startMs,
    });
    deps.recordAudit({
      source: options.source,
      hostName: actorLabel,
      toolName: 'run_custom_automation',
      status: ok ? 'completed' : 'error',
      durationMs: Date.now() - startMs,
      argsSummary: automation.name,
      resultSummary: summary,
    });
    return {
      ok,
      automationId: automation.id,
      name: automation.name,
      summary,
      ...(failedError ? { error: failedError } : {}),
      stepResults,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    deps.recordLiveAction({
      id: liveActionId,
      toolName: 'run_custom_automation',
      label: `${automation.name} failed`.slice(0, 72),
      status: 'error',
      device: phoneOnly ? 'phone' : 'pc',
      startedAt,
      durationMs: Date.now() - startMs,
    });
    return {
      ok: false,
      automationId: automation.id,
      name: automation.name,
      summary: `${automation.name} failed: ${msg}`,
      error: msg,
      stepResults,
    };
  } finally {
    ownLock?.release();
  }
}
