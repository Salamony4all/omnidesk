import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { resolvePowershellScriptPath } from './windows-driver';

test('resolvePowershellScriptPath prefers OMNIDESK_RESOURCES_DIR when set', () => {
  const resolved = resolvePowershellScriptPath('desktop-inspect.ps1', {
    env: { OMNIDESK_RESOURCES_DIR: '/opt/OmniDesk/resources' },
    cwd: '/workspace',
  });
  assert.equal(
    resolved,
    path.join('/opt/OmniDesk/resources', 'server', 'drivers', 'powershell', 'desktop-inspect.ps1'),
  );
});

test('resolvePowershellScriptPath uses Electron resourcesPath when OMNIDESK_PACKAGED=1', () => {
  const resolved = resolvePowershellScriptPath('idle-time.ps1', {
    env: { OMNIDESK_PACKAGED: '1' },
    resourcesPath: '/app/OmniDesk MCP/resources',
    cwd: '/different/cwd',
  });
  assert.equal(
    resolved,
    path.join('/app/OmniDesk MCP/resources', 'server', 'drivers', 'powershell', 'idle-time.ps1'),
  );
});

test('resolvePowershellScriptPath falls back to cwd in local dev mode', () => {
  const resolved = resolvePowershellScriptPath('winrt-ocr.ps1', {
    env: {},
    cwd: '/dev/omnidesk-mcp',
  });
  assert.equal(
    resolved,
    path.resolve('/dev/omnidesk-mcp', 'server', 'drivers', 'powershell', 'winrt-ocr.ps1'),
  );
});
