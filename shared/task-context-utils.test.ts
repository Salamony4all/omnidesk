import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectRequestedNonChromeBrowser,
  isFollowUpPrompt,
  isPoisonedErrorMessage,
  isPureConversationalPrompt,
  isSafetyBlockError,
  sanitizeHistoryForModel,
  selectTaskHistory,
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
