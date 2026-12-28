import { useCallback, useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  Zap,
} from 'lucide-react';
import type {
  CustomAutomation,
  CustomAutomationStep,
  CustomAutomationStepKind,
  InstalledBrowserOption,
} from '../../shared/types.ts';
import {
  BROWSER_PRESET_OPTIONS,
  CUSTOM_AUTOMATION_PRESETS,
  MEDIA_CONTROL_OPTIONS,
  describeCustomAutomationStep,
} from '../../shared/custom-automations.ts';

interface CustomAutomationsPanelProps {
  automations: CustomAutomation[];
  onChange: (next: CustomAutomation[]) => Promise<void>;
  onRunAutomation?: (id: string) => Promise<{ ok: boolean; message: string }>;
  onFetchBrowsers?: () => Promise<{
    phoneBrowsers: InstalledBrowserOption[];
    pcBrowsers: InstalledBrowserOption[];
  }>;
  compact?: boolean;
  phoneOnly?: boolean;
}

const STEP_KIND_OPTIONS: Array<{ value: CustomAutomationStepKind; label: string }> = [
  { value: 'phone_tap_shortcut', label: 'Phone: Tap Home-screen shortcut' },
  { value: 'phone_launch_app', label: 'Phone: Open app' },
  { value: 'phone_open_url', label: 'Phone: Open URL in browser' },
  { value: 'phone_tap', label: 'Phone: Tap label or coordinates' },
  { value: 'phone_type', label: 'Phone: Type text' },
  { value: 'phone_key', label: 'Phone: Press key' },
  { value: 'phone_scroll', label: 'Phone: Scroll' },
  { value: 'phone_media', label: 'Phone: Media control (Play / Pause / Next…)' },
  { value: 'pc_open_url', label: 'PC: Open URL in browser' },
  { value: 'pc_launch_app', label: 'PC: Open app' },
  { value: 'pc_hotkey', label: 'PC: Send hotkey' },
  { value: 'pc_command', label: 'PC: Run command' },
  { value: 'pc_media', label: 'PC: Media control (Play / Pause / Next…)' },
  { value: 'wait', label: 'Wait (ms)' },
];

const COMPACT_STEP_KIND_LABELS: Record<CustomAutomationStepKind, string> = {
  phone_tap_shortcut: 'Phone: Home shortcut',
  phone_launch_app: 'Phone: Open app',
  phone_open_url: 'Phone: Open URL',
  phone_tap: 'Phone: Tap',
  phone_type: 'Phone: Type',
  phone_key: 'Phone: Key',
  phone_scroll: 'Phone: Scroll',
  phone_media: 'Phone: Media',
  pc_open_url: 'PC: Open URL',
  pc_launch_app: 'PC: Open app',
  pc_hotkey: 'PC: Hotkey',
  pc_command: 'PC: Command',
  pc_media: 'PC: Media',
  wait: 'Wait (ms)',
};

const PHONE_KEY_OPTIONS = [
  { value: 'HOME', label: 'HOME' },
  { value: 'BACK', label: 'BACK' },
  { value: 'RECENTS', label: 'RECENTS' },
  { value: 'APP_SWITCH', label: 'APP_SWITCH' },
  { value: 'NOTIFICATIONS', label: 'NOTIFICATIONS' },
  { value: 'QUICK_SETTINGS', label: 'QUICK_SETTINGS' },
  { value: 'ENTER', label: 'ENTER' },
  { value: 'DEL', label: 'DEL' },
  { value: 'VOLUME_UP', label: 'VOLUME_UP' },
  { value: 'VOLUME_DOWN', label: 'VOLUME_DOWN' },
  { value: 'VOLUME_MUTE', label: 'VOLUME_MUTE (Mute)' },
  { value: 'MEDIA_PLAY_PAUSE', label: 'MEDIA_PLAY_PAUSE (Play / Pause)' },
  { value: 'MEDIA_PLAY', label: 'MEDIA_PLAY (Play)' },
  { value: 'MEDIA_PAUSE', label: 'MEDIA_PAUSE (Pause)' },
  { value: 'MEDIA_NEXT', label: 'MEDIA_NEXT (Next Track)' },
  { value: 'MEDIA_PREVIOUS', label: 'MEDIA_PREVIOUS (Previous Track)' },
  { value: 'MEDIA_STOP', label: 'MEDIA_STOP (Stop)' },
  { value: 'WAKEUP', label: 'WAKEUP' },
];

function createId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function makeEmptyStep(kind: CustomAutomationStepKind = 'phone_tap_shortcut'): CustomAutomationStep {
  if (kind === 'wait') return { id: createId('step'), kind, waitMs: 500 };
  if (kind === 'phone_scroll') return { id: createId('step'), kind, direction: 'down' };
  if (kind === 'phone_key') return { id: createId('step'), kind, value: 'HOME' };
  if (kind === 'phone_media' || kind === 'pc_media') {
    return { id: createId('step'), kind, value: 'play_pause' };
  }
  if (kind === 'phone_open_url' || kind === 'pc_open_url') {
    return { id: createId('step'), kind, url: 'https://', browser: 'brave' };
  }
  return { id: createId('step'), kind, value: '' };
}

export function CustomAutomationsPanel({
  automations,
  onChange,
  onRunAutomation,
  onFetchBrowsers,
  compact = false,
  phoneOnly = false,
}: CustomAutomationsPanelProps) {
  const stepKindOptions = phoneOnly
    ? STEP_KIND_OPTIONS.filter((opt) => opt.value.startsWith('phone_') || opt.value === 'wait')
    : STEP_KIND_OPTIONS;
  const visiblePresets = phoneOnly
    ? CUSTOM_AUTOMATION_PRESETS.filter((preset) =>
        preset.steps.every((s) => s.kind.startsWith('phone_') || s.kind === 'wait'),
      )
    : CUSTOM_AUTOMATION_PRESETS;
  const fieldSizeClass = compact ? 'min-h-[38px] text-base sm:text-xs py-1.5' : 'text-xs py-1';
  const stepFieldsIndent = compact ? '' : 'pl-7';
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftTriggers, setDraftTriggers] = useState('');
  const [draftEnabled, setDraftEnabled] = useState(true);
  const [draftSteps, setDraftSteps] = useState<CustomAutomationStep[]>([]);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [runStatus, setRunStatus] = useState<Record<string, { state: 'running' | 'ok' | 'error'; message: string }>>({});
  const [phoneBrowsers, setPhoneBrowsers] = useState<InstalledBrowserOption[]>([]);
  const [pcBrowsers, setPcBrowsers] = useState<InstalledBrowserOption[]>([]);
  const [loadingBrowsers, setLoadingBrowsers] = useState(false);

  const loadBrowsers = useCallback(async () => {
    setLoadingBrowsers(true);
    try {
      if (onFetchBrowsers) {
        const res = await onFetchBrowsers();
        setPhoneBrowsers(Array.isArray(res.phoneBrowsers) ? res.phoneBrowsers : []);
        setPcBrowsers(Array.isArray(res.pcBrowsers) ? res.pcBrowsers : []);
        return;
      }
      const res = await fetch('/api/automations/browsers');
      const data = await res.json();
      if (data?.ok) {
        setPhoneBrowsers(Array.isArray(data.phoneBrowsers) ? data.phoneBrowsers : []);
        setPcBrowsers(Array.isArray(data.pcBrowsers) ? data.pcBrowsers : []);
      }
    } catch {
      // Keep presets selectable even if bridge/network is offline.
    } finally {
      setLoadingBrowsers(false);
    }
  }, [onFetchBrowsers]);

  useEffect(() => {
    void loadBrowsers();
  }, [loadBrowsers]);

  const renderBrowserSelect = (
    step: CustomAutomationStep,
    idx: number,
    target: 'phone' | 'pc',
  ) => {
    const installed = target === 'phone' ? phoneBrowsers : pcBrowsers;
    const currentValue = (step.browser ?? 'default').trim() || 'default';
    const norm = (s: string) => s.toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
    const installedIds = new Set(installed.map((b) => b.id.toLowerCase()));
    const installedLabels = new Set(installed.map((b) => norm(b.label)));
    const presets = BROWSER_PRESET_OPTIONS.filter(
      (b) =>
        b.id !== 'default' &&
        !installedIds.has(b.id.toLowerCase()) &&
        !installedLabels.has(norm(b.label)),
    );
    const hasCurrent =
      currentValue === 'default' ||
      installed.some((b) => b.id === currentValue) ||
      presets.some((b) => b.id === currentValue);

    return (
      <div className="flex items-center gap-1 min-w-0">
        <select
          value={currentValue}
          onChange={(e) => updateStep(idx, { browser: e.target.value })}
          className={`flex-1 min-w-0 bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.09] rounded-md px-2.5 ${fieldSizeClass}`}
        >
          <option value="default" className="bg-white dark:bg-[#111114]">
            Default Browser
          </option>
          {installed.length > 0 && (
            <optgroup label={target === 'phone' ? 'Installed on Phone' : 'Installed on PC'}>
              {installed.map((b) => (
                <option key={b.id} value={b.id} className="bg-white dark:bg-[#111114]">
                  {b.label}
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label="Presets">
            {presets.map((b) => (
              <option key={b.id} value={b.id} className="bg-white dark:bg-[#111114]">
                {b.label}
              </option>
            ))}
          </optgroup>
          {!hasCurrent && (
            <option value={currentValue} className="bg-white dark:bg-[#111114]">
              {currentValue}
            </option>
          )}
        </select>
        <button
          type="button"
          onClick={() => void loadBrowsers()}
          disabled={loadingBrowsers}
          title={target === 'phone' ? 'Refresh installed phone browsers' : 'Refresh installed PC browsers'}
          aria-label={target === 'phone' ? 'Refresh installed phone browsers' : 'Refresh installed PC browsers'}
          className={`${compact ? 'min-h-[38px] min-w-[38px] inline-flex items-center justify-center' : 'p-1.5'} rounded-md border border-zinc-200 dark:border-white/[0.09] bg-zinc-50 dark:bg-white/[0.04] hover:bg-zinc-100 dark:hover:bg-white/[0.08] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 disabled:opacity-50 shrink-0`}
        >
          <RefreshCw className={`w-3 h-3 ${loadingBrowsers ? 'animate-spin' : ''}`} />
        </button>
      </div>
    );
  };

  const openNew = () => {
    setEditingId('__new__');
    setDraftName('');
    setDraftTriggers('');
    setDraftEnabled(true);
    setDraftSteps([makeEmptyStep('phone_tap_shortcut')]);
    setFormError(null);
  };

  const openEdit = (auto: CustomAutomation) => {
    setEditingId(auto.id);
    setDraftName(auto.name);
    setDraftTriggers(auto.triggers.join(', '));
    setDraftEnabled(auto.enabled);
    setDraftSteps(auto.steps.map((s) => ({ ...s })));
    setFormError(null);
  };

  const closeEditor = () => {
    setEditingId(null);
    setFormError(null);
  };

  const handleAddPreset = async (preset: (typeof CUSTOM_AUTOMATION_PRESETS)[number]) => {
    const exists = automations.some((a) => a.name.toLowerCase() === preset.name.toLowerCase());
    if (exists) {
      setRunStatus((prev) => ({
        ...prev,
        preset_notice: { state: 'ok', message: `"${preset.name}" is already in your list.` },
      }));
      return;
    }
    const created: CustomAutomation = {
      id: createId('auto'),
      name: preset.name,
      enabled: preset.enabled,
      triggers: [...preset.triggers],
      steps: preset.steps.map((s) => ({ ...s, id: createId('step') })),
    };
    setSaving(true);
    try {
      await onChange([...automations, created]);
      setRunStatus((prev) => ({
        ...prev,
        [created.id]: { state: 'ok', message: 'Preset added.' },
      }));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEnabled = async (auto: CustomAutomation) => {
    const next = automations.map((item) =>
      item.id === auto.id ? { ...item, enabled: !item.enabled } : item,
    );
    await onChange(next);
  };

  const handleDelete = async (id: string) => {
    const next = automations.filter((item) => item.id !== id);
    await onChange(next);
    if (editingId === id) closeEditor();
  };

  const handleRun = async (id: string) => {
    setRunStatus((prev) => ({
      ...prev,
      [id]: { state: 'running', message: 'Running…' },
    }));
    try {
      if (onRunAutomation) {
        const res = await onRunAutomation(id);
        setRunStatus((prev) => ({
          ...prev,
          [id]: { state: res.ok ? 'ok' : 'error', message: res.message },
        }));
        return;
      }
      const res = await fetch(`/api/automations/${encodeURIComponent(id)}/run`, {
        method: 'POST',
      });
      const data = await res.json();
      const summary = data?.result?.summary || data?.error || (data?.ok ? 'Done.' : 'Failed.');
      setRunStatus((prev) => ({
        ...prev,
        [id]: { state: data?.ok ? 'ok' : 'error', message: String(summary) },
      }));
    } catch {
      setRunStatus((prev) => ({
        ...prev,
        [id]: { state: 'error', message: 'Unable to reach OmniDesk server.' },
      }));
    }
  };

  const handleSaveDraft = async () => {
    const name = draftName.trim();
    const triggers = draftTriggers
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    if (!name) {
      setFormError('Give this custom action a name.');
      return;
    }
    if (triggers.length === 0) {
      setFormError('Add at least one spoken or typed trigger phrase (comma-separated).');
      return;
    }
    if (draftSteps.length === 0) {
      setFormError('Add at least one step to execute.');
      return;
    }

    const record: CustomAutomation = {
      id: editingId === '__new__' || !editingId ? createId('auto') : editingId,
      name,
      enabled: draftEnabled,
      triggers,
      steps: draftSteps,
    };
    const next =
      editingId === '__new__'
        ? [...automations, record]
        : automations.map((a) => (a.id === editingId ? record : a));

    setSaving(true);
    setFormError(null);
    try {
      await onChange(next);
      closeEditor();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save custom action.');
    } finally {
      setSaving(false);
    }
  };

  const updateStep = (idx: number, patch: Partial<CustomAutomationStep>) => {
    setDraftSteps((prev) =>
      prev.map((step, i) => (i === idx ? { ...step, ...patch } : step)),
    );
  };

  const moveStep = (idx: number, delta: -1 | 1) => {
    setDraftSteps((prev) => {
      const target = idx + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const removeStep = (idx: number) => {
    setDraftSteps((prev) => prev.filter((_, i) => i !== idx));
  };

  return (
    <div className={compact ? 'space-y-3' : 'space-y-6'}>
      {compact ? (
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <h2 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Actions
            </h2>
            {automations.length > 0 && (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-zinc-200/80 dark:bg-white/[0.08] text-zinc-600 dark:text-zinc-300">
                {automations.length}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setPresetsOpen((prev) => !prev)}
              aria-expanded={presetsOpen || automations.length === 0}
              className={`min-h-[32px] inline-flex items-center gap-1 px-2.5 text-xs font-medium rounded-lg border transition-colors ${
                presetsOpen
                  ? 'border-amber-400/70 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                  : 'border-zinc-200 dark:border-white/[0.1] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06]'
              }`}
            >
              <Zap className="w-3 h-3 text-amber-500" />
              Presets
            </button>
            <button
              type="button"
              onClick={openNew}
              className="min-h-[32px] inline-flex items-center gap-1 px-2.5 text-xs font-medium rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              New
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
          <div>
            <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
              Custom Actions
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Instant voice &amp; chat routines that run directly on your Phone or PC without waiting for a planning model — e.g. say &ldquo;play music&rdquo; to tap your Brave YT Music shortcut or open a link in a specific browser.
            </p>
          </div>
          <button
            type="button"
            onClick={openNew}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white transition-colors shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            New Action
          </button>
        </div>
      )}

      {/* 1-click presets */}
      {(!compact || presetsOpen || automations.length === 0) && (
        <div className="space-y-1.5">
          {!compact && (
            <div className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">
              Quick Presets
            </div>
          )}
          <div className="flex flex-wrap gap-1.5">
            {visiblePresets.map((preset) => (
              <button
                key={preset.name}
                type="button"
                disabled={saving}
                onClick={() => void handleAddPreset(preset)}
                className={`inline-flex items-center gap-1.5 px-2.5 ${compact ? 'min-h-[34px]' : 'py-1.5'} rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.03] hover:bg-zinc-100 dark:hover:bg-white/[0.07] text-xs text-zinc-700 dark:text-zinc-200 transition-colors disabled:opacity-50`}
              >
                <Zap className="w-3 h-3 text-amber-500 shrink-0" />
                {preset.name}
              </button>
            ))}
          </div>
          {runStatus.preset_notice && (
            <div className="text-[11px] text-zinc-500">{runStatus.preset_notice.message}</div>
          )}
        </div>
      )}

      {/* Inline Editor */}
      {editingId && (
        <div className={`rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-zinc-50/70 dark:bg-white/[0.03] ${compact ? 'p-3 space-y-3' : 'p-4 space-y-4'}`}>
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              {editingId === '__new__' ? (compact ? 'New Action' : 'Create Custom Action') : (compact ? 'Edit Action' : 'Edit Custom Action')}
            </h3>
            <label className="inline-flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={draftEnabled}
                onChange={(e) => setDraftEnabled(e.target.checked)}
                className="w-3.5 h-3.5 accent-zinc-900 dark:accent-zinc-100"
              />
              Enabled
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
              {!compact && (
                <label className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                  Action Name
                </label>
              )}
              <input
                type="text"
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                placeholder={compact ? 'Action name (e.g. Play Music)' : 'Play YT Music'}
                className={`w-full bg-white dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.1] rounded-lg px-3 ${fieldSizeClass} text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-zinc-400 dark:focus:border-white/30`}
              />
            </div>
            <div className="space-y-1">
              {!compact && (
                <label className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                  Trigger Phrases (comma-separated)
                </label>
              )}
              <input
                type="text"
                value={draftTriggers}
                onChange={(e) => setDraftTriggers(e.target.value)}
                placeholder={compact ? 'Triggers: play music, yt music' : 'play music, play yt music, open yt music'}
                className={`w-full bg-white dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.1] rounded-lg px-3 ${fieldSizeClass} text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-zinc-400 dark:focus:border-white/30`}
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                Steps ({draftSteps.length})
              </span>
              <button
                type="button"
                onClick={() => setDraftSteps((prev) => [...prev, makeEmptyStep('phone_tap_shortcut')])}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-700 dark:text-zinc-200 hover:underline"
              >
                <Plus className="w-3 h-3" />
                Add step
              </button>
            </div>

            <div className="space-y-2">
              {draftSteps.map((step, idx) => (
                <div
                  key={step.id}
                  className={`rounded-lg border border-zinc-200/90 dark:border-white/[0.08] bg-white dark:bg-[#0C0C0F] ${compact ? 'p-2.5 space-y-2' : 'p-3 space-y-2.5'}`}
                >
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-mono text-zinc-400 w-4 shrink-0">{idx + 1}.</span>
                    <select
                      value={step.kind}
                      onChange={(e) => {
                        const nextKind = e.target.value as CustomAutomationStepKind;
                        setDraftSteps((prev) =>
                          prev.map((s, i) => (i === idx ? { ...makeEmptyStep(nextKind), id: s.id } : s)),
                        );
                      }}
                      className={`flex-1 min-w-0 bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.09] rounded-md px-2 ${fieldSizeClass} text-zinc-900 dark:text-zinc-100`}
                    >
                      {stepKindOptions.map((opt) => (
                        <option key={opt.value} value={opt.value} className="bg-white dark:bg-[#111114]">
                          {compact ? COMPACT_STEP_KIND_LABELS[opt.value] : opt.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => moveStep(idx, -1)}
                      disabled={idx === 0}
                      title="Move up"
                      className="p-1 rounded hover:bg-zinc-100 dark:hover:bg-white/[0.08] disabled:opacity-30 shrink-0"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveStep(idx, 1)}
                      disabled={idx === draftSteps.length - 1}
                      title="Move down"
                      className="p-1 rounded hover:bg-zinc-100 dark:hover:bg-white/[0.08] disabled:opacity-30 shrink-0"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeStep(idx)}
                      title="Remove step"
                      className="p-1 rounded text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Step-specific fields */}
                  {step.kind === 'phone_tap_shortcut' && (
                    <div className={`grid grid-cols-1 sm:grid-cols-3 gap-2 ${stepFieldsIndent}`}>
                      <input
                        type="text"
                        value={step.value ?? ''}
                        onChange={(e) => updateStep(idx, { value: e.target.value })}
                        placeholder="Shortcut label (e.g. YT Music)"
                        className={`bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.09] rounded-md px-2.5 ${fieldSizeClass}`}
                      />
                      <input
                        type="text"
                        value={step.fallbackUrl ?? ''}
                        onChange={(e) => updateStep(idx, { fallbackUrl: e.target.value })}
                        placeholder="Fallback URL (optional)"
                        className={`bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.09] rounded-md px-2.5 ${fieldSizeClass}`}
                      />
                      {renderBrowserSelect(step, idx, 'phone')}
                    </div>
                  )}

                  {(step.kind === 'phone_open_url' || step.kind === 'pc_open_url') && (
                    <div className={`grid grid-cols-1 sm:grid-cols-3 gap-2 ${stepFieldsIndent}`}>
                      <input
                        type="text"
                        value={step.url ?? ''}
                        onChange={(e) => updateStep(idx, { url: e.target.value })}
                        placeholder="https://music.youtube.com"
                        className={`sm:col-span-2 bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.09] rounded-md px-2.5 ${fieldSizeClass}`}
                      />
                      {renderBrowserSelect(step, idx, step.kind === 'phone_open_url' ? 'phone' : 'pc')}
                    </div>
                  )}

                  {(step.kind === 'phone_launch_app' ||
                    step.kind === 'pc_launch_app' ||
                    step.kind === 'pc_hotkey' ||
                    step.kind === 'pc_command') && (
                    <div className={stepFieldsIndent}>
                      <input
                        type="text"
                        value={step.value ?? ''}
                        onChange={(e) => updateStep(idx, { value: e.target.value })}
                        placeholder={
                          step.kind === 'pc_hotkey'
                            ? 'Ctrl+Shift+M'
                            : step.kind === 'pc_command'
                              ? 'Command to execute'
                              : 'App name or package'
                        }
                        className={`w-full bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.09] rounded-md px-2.5 ${fieldSizeClass}`}
                      />
                    </div>
                  )}

                  {step.kind === 'phone_tap' && (
                    <div className={`grid grid-cols-1 sm:grid-cols-3 gap-2 ${stepFieldsIndent}`}>
                      <input
                        type="text"
                        value={step.value ?? ''}
                        onChange={(e) => updateStep(idx, { value: e.target.value })}
                        placeholder="Button label (optional)"
                        className={`bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.09] rounded-md px-2.5 ${fieldSizeClass}`}
                      />
                      <input
                        type="number"
                        min={0}
                        max={1000}
                        value={step.x ?? ''}
                        onChange={(e) =>
                          updateStep(idx, {
                            x: e.target.value === '' ? undefined : Number(e.target.value),
                          })
                        }
                        placeholder="X (0-1000)"
                        className={`bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.09] rounded-md px-2.5 ${fieldSizeClass} font-mono`}
                      />
                      <input
                        type="number"
                        min={0}
                        max={1000}
                        value={step.y ?? ''}
                        onChange={(e) =>
                          updateStep(idx, {
                            y: e.target.value === '' ? undefined : Number(e.target.value),
                          })
                        }
                        placeholder="Y (0-1000)"
                        className={`bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.09] rounded-md px-2.5 ${fieldSizeClass} font-mono`}
                      />
                    </div>
                  )}

                  {step.kind === 'phone_type' && (
                    <div className={`flex flex-col sm:flex-row sm:items-center gap-2 ${stepFieldsIndent}`}>
                      <input
                        type="text"
                        value={step.value ?? ''}
                        onChange={(e) => updateStep(idx, { value: e.target.value })}
                        placeholder="Text to type"
                        className={`flex-1 bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.09] rounded-md px-2.5 ${fieldSizeClass}`}
                      />
                      <label className="inline-flex items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-300 cursor-pointer shrink-0">
                        <input
                          type="checkbox"
                          checked={Boolean(step.pressEnter)}
                          onChange={(e) => updateStep(idx, { pressEnter: e.target.checked })}
                          className="w-3.5 h-3.5 accent-zinc-900 dark:accent-zinc-100"
                        />
                        Press Enter
                      </label>
                    </div>
                  )}

                  {step.kind === 'phone_key' && (
                    <div className={stepFieldsIndent}>
                      <select
                        value={step.value ?? 'HOME'}
                        onChange={(e) => updateStep(idx, { value: e.target.value })}
                        className={`w-full sm:w-auto bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.09] rounded-md px-2.5 ${fieldSizeClass}`}
                      >
                        {PHONE_KEY_OPTIONS.map((k) => (
                          <option key={k.value} value={k.value} className="bg-white dark:bg-[#111114]">
                            {k.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {(step.kind === 'phone_media' || step.kind === 'pc_media') && (
                    <div className={stepFieldsIndent}>
                      <select
                        value={step.value ?? 'play_pause'}
                        onChange={(e) => updateStep(idx, { value: e.target.value })}
                        className={`w-full sm:w-auto bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.09] rounded-md px-2.5 ${fieldSizeClass}`}
                      >
                        {MEDIA_CONTROL_OPTIONS.map((opt) => (
                          <option key={opt.id} value={opt.id} className="bg-white dark:bg-[#111114]">
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {step.kind === 'phone_scroll' && (
                    <div className={stepFieldsIndent}>
                      <select
                        value={step.direction ?? 'down'}
                        onChange={(e) =>
                          updateStep(idx, {
                            direction: e.target.value as 'up' | 'down' | 'left' | 'right',
                          })
                        }
                        className={`w-full sm:w-auto bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.09] rounded-md px-2.5 ${fieldSizeClass}`}
                      >
                        <option value="down" className="bg-white dark:bg-[#111114]">Down</option>
                        <option value="up" className="bg-white dark:bg-[#111114]">Up</option>
                        <option value="left" className="bg-white dark:bg-[#111114]">Left</option>
                        <option value="right" className="bg-white dark:bg-[#111114]">Right</option>
                      </select>
                    </div>
                  )}

                  {step.kind === 'wait' && (
                    <div className={`${stepFieldsIndent} flex items-center gap-2`}>
                      <input
                        type="number"
                        min={50}
                        max={30000}
                        step={100}
                        value={step.waitMs ?? 500}
                        onChange={(e) => updateStep(idx, { waitMs: Number(e.target.value) || 500 })}
                        className={`w-28 bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.09] rounded-md px-2.5 ${fieldSizeClass} font-mono`}
                      />
                      <span className="text-[11px] text-zinc-500">milliseconds</span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          {formError && (
            <div className="text-xs text-red-600 dark:text-red-400">{formError}</div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={closeEditor}
              className="min-h-[34px] px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-white/[0.1] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.05]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveDraft()}
              className="min-h-[34px] px-3.5 py-1.5 text-xs font-medium rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      )}

      {/* Saved Actions List */}
      <div className="divide-y divide-zinc-200/80 dark:divide-white/[0.07] border-y border-zinc-200/80 dark:border-white/[0.07]">
        {automations.length === 0 ? (
          <div className={`${compact ? 'py-5' : 'py-8'} text-center text-xs text-zinc-500`}>
            {compact ? 'No actions yet.' : 'No custom actions yet. Pick a quick preset above or click \u201cNew Action\u201d to create one.'}
          </div>
        ) : compact ? (
          automations.map((auto) => {
            const status = runStatus[auto.id];
            const stepSummary =
              auto.steps.length === 1
                ? describeCustomAutomationStep(auto.steps[0])
                : `${auto.steps.length} steps`;
            return (
              <div key={auto.id} className="py-2.5 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <input
                      type="checkbox"
                      checked={auto.enabled}
                      onChange={() => void handleToggleEnabled(auto)}
                      aria-label={`Enable ${auto.name}`}
                      className="w-3.5 h-3.5 accent-zinc-900 dark:accent-zinc-100 shrink-0"
                    />
                    <span
                      className={`text-xs font-semibold truncate ${
                        auto.enabled
                          ? 'text-zinc-900 dark:text-zinc-100'
                          : 'text-zinc-400 line-through'
                      }`}
                    >
                      {auto.name}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleRun(auto.id)}
                      disabled={status?.state === 'running'}
                      className="min-h-[32px] inline-flex items-center gap-1 px-2.5 text-[11px] font-medium rounded-md border border-zinc-200 dark:border-white/[0.1] hover:bg-zinc-100 dark:hover:bg-white/[0.07] disabled:opacity-50"
                      title="Run action"
                    >
                      <Play className="w-3 h-3" />
                      Run
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(auto)}
                      className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-md hover:bg-zinc-100 dark:hover:bg-white/[0.07] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
                      title="Edit action"
                      aria-label={`Edit ${auto.name}`}
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(auto.id)}
                      className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-md hover:bg-red-50 dark:hover:bg-red-950/40 text-zinc-500 hover:text-red-600"
                      title="Delete action"
                      aria-label={`Delete ${auto.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="pl-5 text-[11px] text-zinc-500 truncate">
                  {auto.triggers.join(' · ')}
                  <span className="opacity-60"> — {stepSummary}</span>
                </div>
                {status && (
                  <div
                    className={`pl-5 text-[11px] ${
                      status.state === 'error'
                        ? 'text-red-600 dark:text-red-400'
                        : status.state === 'ok'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-zinc-500'
                    }`}
                  >
                    {status.message}
                  </div>
                )}
              </div>
            );
          })
        ) : (
          automations.map((auto) => {
            const status = runStatus[auto.id];
            return (
              <div key={auto.id} className="py-4 space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={auto.enabled}
                        onChange={() => void handleToggleEnabled(auto)}
                        aria-label={`Enable ${auto.name}`}
                        className="w-3.5 h-3.5 accent-zinc-900 dark:accent-zinc-100"
                      />
                      <span
                        className={`text-xs font-semibold ${
                          auto.enabled
                            ? 'text-zinc-900 dark:text-zinc-100'
                            : 'text-zinc-400 line-through'
                        }`}
                      >
                        {auto.name}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5 pl-5">
                      {auto.triggers.map((trig) => (
                        <span
                          key={trig}
                          className="px-2 py-0.5 rounded-full text-[11px] bg-zinc-100 dark:bg-white/[0.06] text-zinc-600 dark:text-zinc-300"
                        >
                          &ldquo;{trig}&rdquo;
                        </span>
                      ))}
                    </div>
                    <ul className="pl-5 space-y-0.5 text-[11px] text-zinc-500 font-mono">
                      {auto.steps.map((s) => (
                        <li key={s.id}>{describeCustomAutomationStep(s)}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleRun(auto.id)}
                      disabled={status?.state === 'running'}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md border border-zinc-200 dark:border-white/[0.1] hover:bg-zinc-100 dark:hover:bg-white/[0.07] disabled:opacity-50"
                      title="Test run now"
                    >
                      <Play className="w-3 h-3" />
                      Run
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(auto)}
                      className="p-1.5 rounded-md hover:bg-zinc-100 dark:hover:bg-white/[0.07] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
                      title="Edit action"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(auto.id)}
                      className="p-1.5 rounded-md hover:bg-red-50 dark:hover:bg-red-950/40 text-zinc-500 hover:text-red-600"
                      title="Delete action"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                {status && (
                  <div
                    className={`pl-5 text-[11px] ${
                      status.state === 'error'
                        ? 'text-red-600 dark:text-red-400'
                        : status.state === 'ok'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-zinc-500'
                    }`}
                  >
                    {status.message}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
