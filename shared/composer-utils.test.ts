import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyComposerNewline,
  detectTextDirection,
  isComposerNewlineKey,
  MAX_CHAT_ATTACHMENTS,
  sanitizeChatAttachments,
  toggleBulletListAtSelection,
} from './composer-utils.ts';

test('applyComposerNewline inserts newline and auto-continues bullet & numbered lists', () => {
  const plain = applyComposerNewline('Hello world', 11, 11);
  assert.equal(plain.value, 'Hello world\n');
  assert.equal(plain.selectionStart, 12);

  const dashBullet = applyComposerNewline('- First item', 12, 12);
  assert.equal(dashBullet.value, '- First item\n- ');
  assert.equal(dashBullet.selectionStart, 15);

  const dotBullet = applyComposerNewline('• Point A', 9, 9);
  assert.equal(dotBullet.value, '• Point A\n• ');

  const numbered = applyComposerNewline('1. Open Chrome', 14, 14);
  assert.equal(numbered.value, '1. Open Chrome\n2. ');
  assert.equal(numbered.selectionStart, 18);

  // Pressing Alt+Enter / Shift+Enter on an empty bullet exits the list cleanly
  const exited = applyComposerNewline('- First item\n- ', 15, 15);
  assert.equal(exited.value, '- First item\n');
  assert.equal(exited.selectionStart, 13);
});

test('isComposerNewlineKey activates for Alt+Enter and Shift+Enter only', () => {
  assert.equal(isComposerNewlineKey({ key: 'Enter', altKey: true }), true);
  assert.equal(isComposerNewlineKey({ key: 'Enter', shiftKey: true }), true);
  assert.equal(isComposerNewlineKey({ key: 'Enter', altKey: true, shiftKey: true }), true);
  assert.equal(isComposerNewlineKey({ key: 'Enter' }), false);
  assert.equal(isComposerNewlineKey({ key: 'Enter', altKey: true, isComposing: true }), false);
  assert.equal(isComposerNewlineKey({ key: 'a', altKey: true }), false);
});

test('detectTextDirection identifies RTL scripts, LTR scripts, and neutral fallback', () => {
  assert.equal(detectTextDirection('مرحبا بك في أومني ديسك'), 'rtl');
  assert.equal(detectTextDirection('- 1. افتح المتصفح Chrome'), 'rtl');
  assert.equal(detectTextDirection('سلام دنیا'), 'rtl');
  assert.equal(detectTextDirection('שלום עולם'), 'rtl');
  assert.equal(detectTextDirection('Open Chrome and check مرحبا'), 'ltr');
  assert.equal(detectTextDirection('123456 !@#'), 'auto');
  assert.equal(detectTextDirection(''), 'auto');
});

test('toggleBulletListAtSelection inserts and removes bullet markers cleanly', () => {
  const empty = toggleBulletListAtSelection('', 0, 0);
  assert.equal(empty.value, '- ');
  assert.equal(empty.selectionStart, 2);

  const added = toggleBulletListAtSelection('Open Chrome\nCheck quota', 0, 23);
  assert.equal(added.value, '- Open Chrome\n- Check quota');

  const removed = toggleBulletListAtSelection('- Open Chrome\n- Check quota', 0, 27);
  assert.equal(removed.value, 'Open Chrome\nCheck quota');
});

test('sanitizeChatAttachments keeps valid image data URLs and enforces max count & safety', () => {
  const validPng = 'data:image/png;base64,iVBORw0KGgo=';
  const validJpg = 'data:image/jpg;base64,/9j/4AAQ=';
  const result = sanitizeChatAttachments([
    { id: 'a1', name: 'screen<1>.png', mimeType: 'image/png', dataUrl: validPng },
    { id: 'a2', name: 'photo.jpg', mimeType: 'image/jpg', dataUrl: validJpg },
    { id: 'bad1', name: 'xss.svg', mimeType: 'image/svg+xml', dataUrl: 'data:image/svg+xml;base64,PHN2Zz4=' },
    { id: 'bad2', name: 'text.txt', mimeType: 'text/plain', dataUrl: 'data:text/plain;base64,aGk=' },
    { id: 'a3', name: '3.webp', mimeType: 'image/webp', dataUrl: validPng.replace('image/png', 'image/webp') },
    { id: 'a4', name: '4.gif', mimeType: 'image/gif', dataUrl: validPng.replace('image/png', 'image/gif') },
    { id: 'a5', name: '5.png', mimeType: 'image/png', dataUrl: validPng },
  ]);

  assert.equal(result.length, MAX_CHAT_ATTACHMENTS);
  assert.equal(result[0].name, 'screen_1_.png');
  assert.equal(result[1].mimeType, 'image/jpeg');
  assert.ok(result[1].dataUrl.startsWith('data:image/jpeg;base64,'));
});
