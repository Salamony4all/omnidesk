import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectRequestedNonChromeBrowser,
  formatFreshLiveTurnPrompt,
  isFollowUpPrompt,
  isPoisonedErrorMessage,
  isPureConversationalPrompt,
  isSafetyBlockError,
  sanitizeHistoryForModel,
  selectTaskHistory,
  shouldSeedLiveHistory,
} from './task-context-utils.ts';

test('isPureConversationalPrompt matches greetings and meta-questions without triggering on PC/Phone actions', () => {
  assert.equal(isPureConversationalPrompt('Hi'), true);
  assert.equal(isPureConversationalPrompt('hello!'), true);
  assert.equal(isPureConversationalPrompt('Good job'), true);
  assert.equal(isPureConversationalPrompt('Can you talk'), true);
  assert.equal(isPureConversationalPrompt('Which model is that'), true);

  assert.equal(isPureConversationalPrompt('Can you see my pc ?'), false);
  assert.equal(isPureConversationalPrompt('Play music on my pc using brave yt shortcut on my taskbar'), false);
  assert.equal(isPureConversationalPrompt('Draw smiley face on paint'), false);
  assert.equal(isPureConversationalPrompt('Retry'), false);
  assert.equal(isPureConversationalPrompt('Play it on my phone'), false);
});

test('isFollowUpPrompt recognizes explicit corrections and retries but not fresh unrelated tasks', () => {
  assert.equal(isFollowUpPrompt("That's chrome browser not brave"), true);
  assert.equal(isFollowUpPrompt('Play it on my phone'), true);
  assert.equal(isFollowUpPrompt('Retry'), true);
  assert.equal(isFollowUpPrompt('Continue differently'), true);

  assert.equal(isFollowUpPrompt('Hi'), false);
  assert.equal(isFollowUpPrompt('Draw smiley face on paint'), false);
  assert.equal(isFollowUpPrompt('Play music on my pc using brave yt shortcut on my taskbar'), false);
});

test('sanitizeHistoryForModel removes 400 safety blocks, quota spam, loop-guard errors, and their failed user prompts', () => {
  const cleaned = sanitizeHistoryForModel([
    { role: 'user', text: 'Play music on my pc' },
    { role: 'assistant', text: 'OK. Started playing music.' },
    { role: 'user', text: 'Draw smiley face on paint' },
    {
      role: 'assistant',
      text: '400 Request blocked due to safety violations (harmful content). Please modify your input and retry.',
    },
    { role: 'user', text: 'Retry' },
    {
      role: 'assistant',
      text: 'Stopped automatically to prevent an infinite loop: Detected repeating 2-step oscillation.',
    },
    {
      role: 'assistant',
      text: 'Live session failed to connect: Gemini Live setup closed (1011): You exceeded your current quota',
    },
  ]);

  assert.deepEqual(cleaned, [
    { role: 'user', text: 'Play music on my pc' },
    { role: 'assistant', text: 'OK. Started playing music.' },
  ]);
  assert.equal(
    isPoisonedErrorMessage('400 Request blocked due to safety violations (harmful content).'),
    true,
  );
  assert.equal(
    isSafetyBlockError(new Error('400 Request blocked due to safety violations (harmful content).')),
    true,
  );
});

test('selectTaskHistory isolates fresh tasks while preserving concise context for explicit follow-ups', () => {
  const history = [
    { role: 'user' as const, text: 'Play music on my pc using brave' },
    { role: 'assistant' as const, text: 'Started playing Soaal by Mohamed Monir.' },
    { role: 'user' as const, text: 'Draw smiley face on paint' },
    {
      role: 'assistant' as const,
      text: '400 Request blocked due to safety violations (harmful content). Please modify your input and retry.',
    },
  ];

  // Greeting after failed task -> completely fresh context (never clicks Paint or Brave!)
  const hiCtx = selectTaskHistory({
    history,
    memoryBlock: 'Objective: Draw smiley face on paint',
    prompt: 'Hi',
    freshSessionPerTask: true,
  });
  assert.deepEqual(hiCtx.history, []);
  assert.equal(hiCtx.memoryBlock, '');
  assert.equal(hiCtx.isolated, true);

  // Brand new task -> fresh isolated context
  const newTaskCtx = selectTaskHistory({
    history,
    memoryBlock: 'Objective: Play music',
    prompt: 'Open Notepad and write hello',
    freshSessionPerTask: true,
  });
  assert.deepEqual(newTaskCtx.history, []);
  assert.equal(newTaskCtx.isolated, true);

  // Explicit follow-up -> keeps only sanitized prior turns (safety error already scrubbed!)
  const followUpCtx = selectTaskHistory({
    history,
    memoryBlock: '',
    prompt: 'Play it on my phone',
    freshSessionPerTask: true,
  });
  assert.equal(followUpCtx.isolated, false);
  assert.deepEqual(followUpCtx.history, [
    { role: 'user', text: 'Play music on my pc using brave' },
    { role: 'assistant', text: 'Started playing Soaal by Mohamed Monir.' },
  ]);
});

test('detectRequestedNonChromeBrowser catches Brave/Edge/Firefox requests and respects Chrome rejections', () => {
  const braveTaskbar = detectRequestedNonChromeBrowser(
    'Play music on my pc using brave yt shortcut on my taskbar',
  );
  assert.equal(braveTaskbar?.browser, 'brave');
  assert.equal(braveTaskbar?.wantsTaskbarOrShortcut, true);

  const rejectChrome = detectRequestedNonChromeBrowser("That's chrome browser not brave");
  assert.equal(rejectChrome?.browser, 'brave');

  assert.equal(detectRequestedNonChromeBrowser('Open music.youtube.com in Chrome'), null);
  assert.equal(detectRequestedNonChromeBrowser('Open notepad'), null);
});

test('short confirmations after an assistant question stay in context while greetings stay isolated', () => {
  const historyWithQuestion = [
    { role: 'user' as const, text: 'Can you open Spotify?' },
    { role: 'assistant' as const, text: 'Spotify is not installed. Would you like me to open the web player?' },
  ];

  // Confirmation answering assistant question keeps context and is NOT treated as pure greeting
  assert.equal(isPureConversationalPrompt('Yes', historyWithQuestion[1].text), false);
  assert.equal(isPureConversationalPrompt('ok', historyWithQuestion[1].text), false);
  assert.equal(isPureConversationalPrompt('sure', historyWithQuestion[1].text), false);
  const confirmCtx = selectTaskHistory({
    history: historyWithQuestion,
    memoryBlock: '',
    prompt: 'Yes',
    freshSessionPerTask: true,
  });
  assert.equal(confirmCtx.isolated, false);
  assert.equal(confirmCtx.history.length, 2);

  // Without a prior question, "ok" stays pure conversational
  assert.equal(isPureConversationalPrompt('ok'), true);
  const standaloneOk = selectTaskHistory({
    history: [{ role: 'assistant', text: 'Done opening Notepad.' }],
    memoryBlock: '',
    prompt: 'ok',
    freshSessionPerTask: true,
  });
  assert.equal(standaloneOk.isolated, true);
  assert.deepEqual(standaloneOk.history, []);

  // Natural follow-ups keep recent context
  assert.equal(isFollowUpPrompt('What about Claude?'), true);
  assert.equal(isFollowUpPrompt('Make it shorter'), true);
  assert.equal(isFollowUpPrompt('recheck'), true);
});

test('sanitizeHistoryForModel scrubs BROWSER_MISMATCH, HTTP 429, and timeout errors', () => {
  const cleaned = sanitizeHistoryForModel([
    { role: 'user', text: 'Open Brave' },
    { role: 'assistant', text: 'Opened Brave.' },
    { role: 'user', text: 'Use brave shortcut' },
    { role: 'assistant', text: 'BROWSER_MISMATCH: User explicitly requested Brave' },
    { role: 'user', text: 'Check quota' },
    { role: 'assistant', text: 'Request failed (HTTP 429).' },
    { role: 'user', text: 'Navigate page' },
    { role: 'assistant', text: 'CDP command timed out: Page.navigate' },
  ]);
  assert.deepEqual(cleaned, [
    { role: 'user', text: 'Open Brave' },
    { role: 'assistant', text: 'Opened Brave.' },
  ]);
});

test('shouldSeedLiveHistory isolates by default and when freshSessionPerTask is true', () => {
  assert.equal(shouldSeedLiveHistory({}), false);
  assert.equal(shouldSeedLiveHistory({ liveHistorySeeding: true, freshSessionPerTask: true }), false);
  assert.equal(shouldSeedLiveHistory({ liveHistorySeeding: false, freshSessionPerTask: false }), false);
  assert.equal(shouldSeedLiveHistory({ liveHistorySeeding: true, freshSessionPerTask: false }), true);
  assert.equal(shouldSeedLiveHistory({ freshSessionPerTask: false }), true);
  assert.equal(shouldSeedLiveHistory({ liveHistorySeeding: true }), true);
});

test('formatFreshLiveTurnPrompt isolates fresh independent turns while preserving follow-ups verbatim', () => {
  const fresh = formatFreshLiveTurnPrompt('Open Calculator', true);
  assert.match(fresh, /NEW INDEPENDENT REQUEST/i);
  assert.match(fresh, /Open Calculator$/);
  assert.equal(formatFreshLiveTurnPrompt('Play it on my phone', false), 'Play it on my phone');
});

test('Arabic greetings stay isolated and Arabic follow-ups keep concise context', () => {
  const history = [
    { role: 'user' as const, text: 'افتح يوتيوب' },
    { role: 'assistant' as const, text: 'تم فتح يوتيوب.' },
    { role: 'user' as const, text: 'شغل موسيقى' },
    { role: 'assistant' as const, text: 'Stopped' },
  ];

  const greeting = selectTaskHistory({
    history,
    memoryBlock: '',
    prompt: 'مرحبا',
    freshSessionPerTask: true,
  });
  assert.equal(greeting.isolated, true);
  assert.deepEqual(greeting.history, []);

  const followUp = selectTaskHistory({
    history,
    memoryBlock: '',
    prompt: 'حاول مجددا',
    freshSessionPerTask: true,
  });
  assert.equal(followUp.isolated, false);
  assert.deepEqual(followUp.history, [
    { role: 'user', text: 'افتح يوتيوب' },
    { role: 'assistant', text: 'تم فتح يوتيوب.' },
  ]);
});
