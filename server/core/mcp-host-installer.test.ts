import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  getMcpHostStatuses,
  installMcpHost,
  isAllowedMcpHostId,
  patchCodexTomlConfig,
  patchJsonMcpConfig,
  removeCodexTomlConfig,
  removeJsonMcpConfig,
  uninstallMcpHost,
} from './mcp-host-installer';

test('patchJsonMcpConfig & removeJsonMcpConfig preserve sibling servers and unrelated keys', () => {
  const original = JSON.stringify(
    {
      theme: 'dark',
      mcpServers: {
        filesystem: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem'] },
      },
    },
    null,
    2,
  );

  const patched = patchJsonMcpConfig(original, 'omnidesk', {
    command: 'npx',
    args: ['tsx', '/repo/server/mcp/stdio.ts'],
  });
  assert.equal(patched.changed, true);

  const parsed = JSON.parse(patched.content);
  assert.equal(parsed.theme, 'dark');
  assert.ok(parsed.mcpServers.filesystem);
  assert.equal(parsed.mcpServers.omnidesk.command, 'npx');

  // Re-patching same entry reports changed=false
  const idempotent = patchJsonMcpConfig(patched.content, 'omnidesk', {
    command: 'npx',
    args: ['tsx', '/repo/server/mcp/stdio.ts'],
  });
  assert.equal(idempotent.changed, false);

  // Removing omnidesk leaves filesystem & theme intact
  const removed = removeJsonMcpConfig(patched.content, 'omnidesk');
  assert.equal(removed.changed, true);
  const afterRemove = JSON.parse(removed.content);
  assert.equal(afterRemove.theme, 'dark');
  assert.ok(afterRemove.mcpServers.filesystem);
  assert.equal(afterRemove.mcpServers.omnidesk, undefined);
});

test('patchCodexTomlConfig & removeCodexTomlConfig preserve sibling TOML tables', () => {
  const original = [
    'model = "gpt-5"',
    '',
    '[mcp_servers.github]',
    'command = "npx"',
    'args = ["-y", "@modelcontextprotocol/server-github"]',
    '',
  ].join('\n');

  const patched = patchCodexTomlConfig(original, 'omnidesk', [
    'command = "C:/Users/me/omnidesk-mcp.cmd"',
    'args = []',
  ]);
  assert.equal(patched.changed, true);
  assert.match(patched.content, /\[mcp_servers\.github\]/);
  assert.match(patched.content, /\[mcp_servers\.omnidesk\]/);
  assert.match(patched.content, /model = "gpt-5"/);

  // Updating in-place replaces section cleanly without duplicates
  const updated = patchCodexTomlConfig(patched.content, 'omnidesk', [
    'command = "npx"',
    'args = ["tsx", "C:/dev/stdio.ts"]',
  ]);
  assert.equal(updated.changed, true);
  assert.equal((updated.content.match(/\[mcp_servers\.omnidesk\]/g) || []).length, 1);

  const removed = removeCodexTomlConfig(updated.content, 'omnidesk');
  assert.equal(removed.changed, true);
  assert.doesNotMatch(removed.content, /\[mcp_servers\.omnidesk\]/);
  assert.match(removed.content, /\[mcp_servers\.github\]/);
});

test('installMcpHost and uninstallMcpHost work end-to-end inside isolated temp home with .bak backup', () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'omnidesk-mcp-install-'));
  try {
    const env = {
      platform: 'linux' as NodeJS.Platform,
      homeDir: tmpHome,
      appData: path.join(tmpHome, '.config'),
      repoDir: '/workspace/omnidesk',
    };

    // Seed an existing Claude config with another server
    const claudeDir = path.join(tmpHome, '.config', 'Claude');
    fs.mkdirSync(claudeDir, { recursive: true });
    const claudePath = path.join(claudeDir, 'claude_desktop_config.json');
    fs.writeFileSync(
      claudePath,
      JSON.stringify({ mcpServers: { notes: { command: 'notes-mcp' } } }, null, 2),
      'utf8',
    );

    const before = getMcpHostStatuses({ mode: 'local-dev', httpPort: 3840, env });
    const claudeBefore = before.find((s) => s.host === 'claude')!;
    assert.equal(claudeBefore.installed, false);
    assert.equal(claudeBefore.fileExists, true);

    const installed = installMcpHost('claude', { mode: 'local-dev', httpPort: 3840, env });
    assert.equal(installed.changed, true);
    assert.equal(installed.status.installed, true);
    assert.ok(installed.backupPath && fs.existsSync(installed.backupPath));

    const written = JSON.parse(fs.readFileSync(claudePath, 'utf8'));
    assert.ok(written.mcpServers.notes);
    assert.ok(written.mcpServers.omnidesk);

    const uninstalled = uninstallMcpHost('claude', { mode: 'local-dev', httpPort: 3840, env });
    assert.equal(uninstalled.changed, true);
    assert.equal(uninstalled.status.installed, false);
    const afterRemove = JSON.parse(fs.readFileSync(claudePath, 'utf8'));
    assert.ok(afterRemove.mcpServers.notes);
    assert.equal(afterRemove.mcpServers.omnidesk, undefined);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('isAllowedMcpHostId rejects arbitrary or traversal host strings', () => {
  assert.equal(isAllowedMcpHostId('codex'), true);
  assert.equal(isAllowedMcpHostId('claude'), true);
  assert.equal(isAllowedMcpHostId('antigravity'), true);
  assert.equal(isAllowedMcpHostId('cursor'), true);
  assert.equal(isAllowedMcpHostId('../etc/passwd'), false);
  assert.equal(isAllowedMcpHostId('custom'), false);
});
