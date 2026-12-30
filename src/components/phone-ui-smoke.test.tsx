import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { PhonePairingCard } from './phone/PhonePairingCard.tsx';
import { PhoneControlsDrawer } from './phone/PhoneControlsDrawer.tsx';
import { ChatCompletedStepsCard, ChatWorkingCard } from './ChatWorkingCard.tsx';
import { RemoteScreenStage } from './RemoteScreenStage.tsx';

test('PhonePairingCard renders saved session recovery, refresh throbber, and standalone option', () => {
  const html = renderToStaticMarkup(
    <PhonePairingCard
      theme="dark"
      onToggleTheme={() => {}}
      remoteEnabledOnHost={true}
      pairingError="Temporary network timeout."
      lastSessionCode="ABCD-EFGH"
      pairingCodeInput=""
      onPairingCodeChange={() => {}}
      deviceLabelInput="My Phone"
      onDeviceLabelChange={() => {}}
      reviving={false}
      pairingBusy={false}
      refreshingConnection={false}
      isNativePhoneApp={true}
      onRefreshConnection={() => {}}
      onForgetSavedSession={() => {}}
      onOpenNativePairing={() => {}}
      onUseStandalone={() => {}}
      onSubmitCode={() => {}}
    />,
  );

  assert.match(html, /unpaired-refresh-btn/);
  assert.match(html, /ABCD-EFGH/);
  assert.match(html, /Revoke Saved Session/);
  assert.match(html, /Scan QR \/ Switch PC/);
  assert.match(html, /Use Phone Only \(No PC\)/);
  assert.doesNotMatch(html, /Install on Phone/);
});

test('PhoneControlsDrawer renders standalone AI key input and optional Connect PC button', () => {
  const html = renderToStaticMarkup(
    <PhoneControlsDrawer
      controlsTab="session"
      onSelectTab={() => {}}
      activeControlTarget="phone"
      activeModel="gemini-2.5-flash"
      hasBoot={true}
      activeLiveModel="gemini-4-live"
      liveOnly={false}
      onToggleLiveOnly={() => {}}
      mediaBusy={false}
      hardStopped={false}
      mediaFeedback={null}
      onSendMediaAction={() => {}}
      onQuickPhoneKey={() => {}}
      savedAutomations={[]}
      enabledAutomations={[]}
      onSaveAutomations={async () => {}}
      onRunAutomation={async () => ({ ok: true, message: 'ok' })}
      onFetchBrowsers={async () => ({ phoneBrowsers: [], pcBrowsers: [] })}
      modelMenuOpen={false}
      onToggleModelMenu={() => {}}
      onOpenModelsFromQuick={() => {}}
      remoteModels={[]}
      remoteLiveModels={[{ id: 'gemini-4-live', label: 'Gemini 4 Live', tags: ['Live'] }]}
      modelLoading={false}
      modelBusy={false}
      modelError={null}
      onSelectRemoteModel={() => {}}
      onSelectRemoteLiveModel={() => {}}
      activeSessionCode={null}
      copiedSessionCode={false}
      onCopySessionCode={() => {}}
      transportLabel="Standalone"
      isNativePhoneApp={true}
      reviving={false}
      reviveFeedback={null}
      onRevive={() => {}}
      theme="dark"
      onToggleTheme={() => {}}
      onDisconnect={() => {}}
      standaloneMode={true}
      standaloneApiKey="AIzaSyTestKey12345"
      standaloneKeyBusy={false}
      standaloneKeyFeedback="Saved"
      onSaveStandaloneApiKey={async () => {}}
      onConnectPc={() => {}}
    />,
  );

  assert.match(html, /standalone-api-key-input/);
  assert.match(html, /standalone-connect-pc-btn/);
  assert.match(html, /Connect PC/);
  assert.match(html, /gemini-4-live/);
  assert.match(html, /AIza…2345/);
  assert.match(html, /Gemini Live Only/);
});

test('PhoneControlsDrawer renders paired Quick tab with Live Only switch and media controls', () => {
  const html = renderToStaticMarkup(
    <PhoneControlsDrawer
      controlsTab="quick"
      onSelectTab={() => {}}
      activeControlTarget="phone"
      activeModel="gemini-2.5-flash"
      hasBoot={true}
      activeLiveModel="gemini-4-live"
      liveOnly={true}
      onToggleLiveOnly={() => {}}
      mediaBusy={false}
      hardStopped={false}
      mediaFeedback={null}
      onSendMediaAction={() => {}}
      onQuickPhoneKey={() => {}}
      savedAutomations={[]}
      enabledAutomations={[]}
      onSaveAutomations={async () => {}}
      onRunAutomation={async () => ({ ok: true, message: 'ok' })}
      onFetchBrowsers={async () => ({ phoneBrowsers: [], pcBrowsers: [] })}
      modelMenuOpen={false}
      onToggleModelMenu={() => {}}
      onOpenModelsFromQuick={() => {}}
      remoteModels={[]}
      remoteLiveModels={[]}
      modelLoading={false}
      modelBusy={false}
      modelError={null}
      onSelectRemoteModel={() => {}}
      onSelectRemoteLiveModel={() => {}}
      activeSessionCode="ABCD-EFGH"
      copiedSessionCode={false}
      onCopySessionCode={() => {}}
      transportLabel="WS Live"
      isNativePhoneApp={false}
      reviving={false}
      reviveFeedback={null}
      onRevive={() => {}}
      theme="light"
      onToggleTheme={() => {}}
      onDisconnect={() => {}}
      freshSessionPerTask={true}
      onToggleFreshSessionPerTask={() => {}}
      canClearChat={true}
      onClearChat={() => {}}
      liveQuota={{
        dateKey: '2026-12-29',
        tier: 'free',
        activeModel: 'gemini-4-live',
        dailyMinuteLimit: 15,
        dailySessionLimit: 20,
        usedMinutes: 2.5,
        remainingMinutes: 12.5,
        sessionsToday: 2,
        usedPercent: 17,
        remainingPercent: 83,
        modelExhausted: false,
        cooldownRemainingSec: 0,
        status: 'ok',
        statusLabel: 'Live 4 Free · 12.5/15m left',
        lastError: null,
        updatedAt: '2026-12-29T00:00:00.000Z',
      }}
      onResetLiveQuota={() => {}}
      activeProvider="google"
      activeTier="free"
      remoteProviders={[
        {
          id: 'google',
          name: 'Google AI',
          badge: 'G',
          verified: true,
          configured: true,
          selectedModel: 'gemini-2.5-flash',
        },
      ]}
      onSelectProvider={() => {}}
      onSelectGoogleTier={() => {}}
      safetyPolicy="confirm_risky"
      onChangeSafetyPolicy={() => {}}
      hostPaused={false}
      onTogglePauseHost={() => {}}
      onHardStop={() => {}}
      onResumeHardStop={() => {}}
      sessions={[
        {
          id: 'sess_1',
          title: 'Main session',
          createdAt: '2026-12-29T00:00:00.000Z',
          updatedAt: '2026-12-29T00:00:00.000Z',
          messageCount: 2,
          preview: 'Hello',
          rollingSummary: '',
          contextStats: {
            estimatedTokens: 120,
            budgetTokens: 4000,
            utilizationPercent: 3,
            activeTurns: 1,
            compactedTurns: 0,
            savedTokens: 0,
            hasSummary: false,
            lastAutoCompactedAt: null,
          },
        },
      ]}
      activeSessionId="sess_1"
      onCreateSession={() => {}}
      onSwitchSession={() => {}}
    />,
  );

  assert.match(html, /phone-quick-live-only-toggle/);
  assert.match(html, /phone-quick-clear-chat-btn/);
  assert.match(html, /phone-live-quota-meter/);
  assert.match(html, /phone-provider-switcher/);
  assert.match(html, /phone-google-tier-toggle/);
  assert.match(html, /phone-sessions-section/);
  assert.match(html, /phone-safety-section/);
  assert.match(html, /phone-safety-policy-select/);
  assert.match(html, /Live Only/);
  assert.match(html, /Play media/);
  assert.match(html, /Phone Keys/);
});

test('PhoneControlsDrawer renders standalone Quick tab with Live Only toggle and AI tab Clear Chat', () => {
  const quickHtml = renderToStaticMarkup(
    <PhoneControlsDrawer
      controlsTab="quick"
      onSelectTab={() => {}}
      activeControlTarget="phone"
      activeModel="gemini-2.5-flash"
      hasBoot={true}
      activeLiveModel="gemini-4-live"
      liveOnly={false}
      onToggleLiveOnly={() => {}}
      mediaBusy={false}
      hardStopped={false}
      mediaFeedback={null}
      onSendMediaAction={() => {}}
      onQuickPhoneKey={() => {}}
      savedAutomations={[]}
      enabledAutomations={[]}
      onSaveAutomations={async () => {}}
      onRunAutomation={async () => ({ ok: true, message: 'ok' })}
      onFetchBrowsers={async () => ({ phoneBrowsers: [], pcBrowsers: [] })}
      modelMenuOpen={false}
      onToggleModelMenu={() => {}}
      onOpenModelsFromQuick={() => {}}
      remoteModels={[]}
      remoteLiveModels={[]}
      modelLoading={false}
      modelBusy={false}
      modelError={null}
      onSelectRemoteModel={() => {}}
      onSelectRemoteLiveModel={() => {}}
      activeSessionCode={null}
      copiedSessionCode={false}
      onCopySessionCode={() => {}}
      transportLabel="Standalone"
      isNativePhoneApp={true}
      reviving={false}
      reviveFeedback={null}
      onRevive={() => {}}
      theme="dark"
      onToggleTheme={() => {}}
      onDisconnect={() => {}}
      standaloneMode={true}
    />,
  );
  assert.match(quickHtml, /phone-quick-live-only-toggle/);
  assert.match(quickHtml, /Hybrid/);

  const aiHtml = renderToStaticMarkup(
    <PhoneControlsDrawer
      controlsTab="session"
      onSelectTab={() => {}}
      activeControlTarget="phone"
      activeModel="gemini-2.5-flash"
      hasBoot={true}
      activeLiveModel="gemini-4-live"
      liveOnly={false}
      onToggleLiveOnly={() => {}}
      mediaBusy={false}
      hardStopped={false}
      mediaFeedback={null}
      onSendMediaAction={() => {}}
      onQuickPhoneKey={() => {}}
      savedAutomations={[]}
      enabledAutomations={[]}
      onSaveAutomations={async () => {}}
      onRunAutomation={async () => ({ ok: true, message: 'ok' })}
      onFetchBrowsers={async () => ({ phoneBrowsers: [], pcBrowsers: [] })}
      modelMenuOpen={false}
      onToggleModelMenu={() => {}}
      onOpenModelsFromQuick={() => {}}
      remoteModels={[]}
      remoteLiveModels={[]}
      modelLoading={false}
      modelBusy={false}
      modelError={null}
      onSelectRemoteModel={() => {}}
      onSelectRemoteLiveModel={() => {}}
      activeSessionCode={null}
      copiedSessionCode={false}
      onCopySessionCode={() => {}}
      transportLabel="Standalone"
      isNativePhoneApp={true}
      reviving={false}
      reviveFeedback={null}
      onRevive={() => {}}
      theme="dark"
      onToggleTheme={() => {}}
      onDisconnect={() => {}}
      standaloneMode={true}
      canClearChat={true}
      onClearChat={() => {}}
    />,
  );
  assert.match(aiHtml, /standalone-clear-chat-btn/);
  assert.match(aiHtml, /Clear Chat/);
  assert.match(aiHtml, /Gemini Live Only/);
});

test('ChatWorkingCard and ChatCompletedStepsCard render active Live model, collapsible steps, and Stop action', () => {
  const collapsedHtml = renderToStaticMarkup(
    <ChatWorkingCard
      label="Checking installed apps…"
      model="gemini-4-live"
      isLiveModel={true}
      elapsedSec={5}
      steps={[
        {
          id: 's1',
          label: 'List apps',
          toolName: 'desktop_action',
          status: 'completed',
          durationMs: 420,
        },
        {
          id: 's2',
          label: 'Checking Spotify…',
          toolName: 'smart_click',
          status: 'running',
        },
      ]}
      onStop={() => {}}
    />,
  );
  assert.match(collapsedHtml, /chat-thinking-indicator/);
  assert.match(collapsedHtml, /working-card-toggle/);
  assert.match(collapsedHtml, /gemini-4-live/);
  assert.match(collapsedHtml, /2 steps/);
  assert.match(collapsedHtml, /5s/);
  assert.match(collapsedHtml, /Stop/);
  assert.doesNotMatch(collapsedHtml, /working-card-steps/);

  const expandedHtml = renderToStaticMarkup(
    <ChatWorkingCard
      compact
      dataTestId="remote-task-throbber"
      label="Working…"
      model="gemini-4-live"
      isLiveModel={true}
      defaultExpanded={true}
      steps={[
        {
          id: 's1',
          label: 'Reading phone screen',
          toolName: 'android_phone_screen',
          status: 'completed',
          durationMs: 310,
        },
      ]}
      onStop={() => {}}
    />,
  );
  assert.match(expandedHtml, /remote-task-throbber/);
  assert.match(expandedHtml, /working-card-steps/);
  assert.match(expandedHtml, /Reading phone screen/);
  assert.match(expandedHtml, /android_phone_screen/);

  const completedHtml = renderToStaticMarkup(
    <ChatCompletedStepsCard
      steps={[
        { id: 'c1', label: 'Opened Spotify', toolName: 'launch_app', status: 'completed', durationMs: 600 },
        { id: 'c2', label: 'Pressed Play', toolName: 'key', status: 'completed', durationMs: 200 },
      ]}
      durationMs={800}
      latestSummary="Pressed Play"
    />,
  );
  assert.match(completedHtml, /collapsed-step-group/);
  assert.match(completedHtml, /Completed 2 steps/);
  assert.match(completedHtml, /Pressed Play/);
});

test('RemoteScreenStage shows a signal-lost overlay instead of leaving a black frame', () => {
  const html = renderToStaticMarkup(
    <RemoteScreenStage
      screenFrame={null}
      screenNotice="PC screen is off or locked — chat and 1-click revive stay active until unlocked."
      screenStreaming={false}
      streamMode="fluid"
      streamTransport="ws"
      annotations={[]}
      touchBusy={false}
      touchFeedback={null}
      fullscreen={false}
      onToggleFullscreen={() => {}}
      onToggleStreaming={() => {}}
      onChangeStreamMode={() => {}}
      onRefreshFrame={() => {}}
      onReconnect={() => {}}
      onSendTouchAction={async () => {}}
    />,
  );
  assert.match(html, /PC screen is off or locked/);
  assert.match(html, /Reconnect/);
});

test('PhoneControlsDrawer toggles Play/Pause icon with embedded automation, hides Watch, and shows Disconnect when paired', () => {
  const pausedHtml = renderToStaticMarkup(
    <PhoneControlsDrawer
      controlsTab="quick"
      onSelectTab={() => {}}
      activeControlTarget="phone"
      activeModel="gemini-2.5-flash"
      hasBoot={true}
      activeLiveModel="gemini-4-live"
      liveOnly={true}
      onToggleLiveOnly={() => {}}
      mediaBusy={false}
      mediaPlaying={false}
      embeddedPlayAutomationName="Play YT Music"
      hardStopped={false}
      mediaFeedback={null}
      onSendMediaAction={() => {}}
      onQuickPhoneKey={() => {}}
      savedAutomations={[]}
      enabledAutomations={[]}
      onSaveAutomations={async () => {}}
      onRunAutomation={async () => ({ ok: true, message: 'ok' })}
      onFetchBrowsers={async () => ({ phoneBrowsers: [], pcBrowsers: [] })}
      modelMenuOpen={false}
      onToggleModelMenu={() => {}}
      onOpenModelsFromQuick={() => {}}
      remoteModels={[]}
      remoteLiveModels={[]}
      modelLoading={false}
      modelBusy={false}
      modelError={null}
      onSelectRemoteModel={() => {}}
      onSelectRemoteLiveModel={() => {}}
      activeSessionCode="ABCD-EFGH"
      copiedSessionCode={false}
      onCopySessionCode={() => {}}
      transportLabel="WS"
      isNativePhoneApp={true}
      reviving={false}
      reviveFeedback={null}
      onRevive={() => {}}
      theme="light"
      onToggleTheme={() => {}}
      onDisconnect={() => {}}
      standaloneProactiveVideo={false}
      onToggleStandaloneProactiveVideo={() => {}}
    />,
  );
  assert.match(pausedHtml, /data-testid="phone-media-play-pause-btn"/);
  assert.match(pausedHtml, /data-playing="false"/);
  assert.match(pausedHtml, /aria-label="Play: Play YT Music"/);
  assert.doesNotMatch(pausedHtml, /data-testid="phone-drawer-standalone-btn"/);
  assert.doesNotMatch(pausedHtml, /id="standalone-live-watch"/);
  assert.match(pausedHtml, /data-testid="phone-disconnect-btn"/);
  assert.match(pausedHtml, /Disconnect/);

  const playingHtml = renderToStaticMarkup(
    <PhoneControlsDrawer
      controlsTab="quick"
      onSelectTab={() => {}}
      activeControlTarget="phone"
      activeModel="gemini-2.5-flash"
      hasBoot={true}
      activeLiveModel="gemini-4-live"
      liveOnly={true}
      onToggleLiveOnly={() => {}}
      mediaBusy={false}
      mediaPlaying={true}
      embeddedPlayAutomationName="Play YT Music"
      hardStopped={false}
      mediaFeedback={null}
      onSendMediaAction={() => {}}
      onQuickPhoneKey={() => {}}
      savedAutomations={[]}
      enabledAutomations={[]}
      onSaveAutomations={async () => {}}
      onRunAutomation={async () => ({ ok: true, message: 'ok' })}
      onFetchBrowsers={async () => ({ phoneBrowsers: [], pcBrowsers: [] })}
      modelMenuOpen={false}
      onToggleModelMenu={() => {}}
      onOpenModelsFromQuick={() => {}}
      remoteModels={[]}
      remoteLiveModels={[]}
      modelLoading={false}
      modelBusy={false}
      modelError={null}
      onSelectRemoteModel={() => {}}
      onSelectRemoteLiveModel={() => {}}
      activeSessionCode="ABCD-EFGH"
      copiedSessionCode={false}
      onCopySessionCode={() => {}}
      transportLabel="WS"
      isNativePhoneApp={true}
      reviving={false}
      reviveFeedback={null}
      onRevive={() => {}}
      theme="light"
      onToggleTheme={() => {}}
      onDisconnect={() => {}}
    />,
  );
  assert.match(playingHtml, /data-playing="true"/);
  assert.match(playingHtml, /aria-label="Pause media"/);
});

test('PhonePairingCard displays Use Phone Only (No PC) fallback button', () => {
  const html = renderToStaticMarkup(
    <PhonePairingCard
      theme="light"
      onToggleTheme={() => {}}
      remoteEnabledOnHost={true}
      pairingError="Connection failed"
      lastSessionCode="ABCD-EFGH"
      pairingCodeInput=""
      onPairingCodeChange={() => {}}
      deviceLabelInput="My Phone"
      onDeviceLabelChange={() => {}}
      reviving={false}
      pairingBusy={false}
      refreshingConnection={false}
      isNativePhoneApp={true}
      onRefreshConnection={() => {}}
      onForgetSavedSession={() => {}}
      onUseStandalone={() => {}}
      onSubmitCode={() => {}}
    />,
  );
  assert.match(html, /data-testid="unpaired-use-standalone-btn"/);
  assert.match(html, /Use Phone Only \(No PC\)/);
  assert.match(html, /data-testid="unpaired-recovery-standalone-btn"/);
});
