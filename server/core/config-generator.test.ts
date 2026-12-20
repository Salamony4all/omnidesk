import test from 'node:test';
import assert from 'node:assert/strict';
import { generateMcpConfigs, toForwardSlashes } from './config-generator.ts';
import { sanitizeChildEnv } from './env-sanitizer.ts';

test('Codex Desktop TOML uses forward slashes so Windows backslashes never break TOML parsing', () => {
  const installed = generateMcpConfigs({
    mode: 'installed-exe',
    httpPort: 3840,
    localAppDataPath: 'C:\\Users\\Alice\\AppData\\Local',
  });

  assert.equal(
    toForwardSlashes('C:\\Users\\Alice\\AppData\\Local\\Programs\\OmniDesk MCP\\resources\\bin\\omnidesk-mcp.cmd'),
    'C:/Users/Alice/AppData/Local/Programs/OmniDesk MCP/resources/bin/omnidesk-mcp.cmd',
  );

  const commandLine = installed.codexToml
    .split('\n')
    .find((line) => line.startsWith('command ='));
  assert.ok(commandLine);
  assert.equal(commandLine!.includes('\\'), false);
  assert.ok(
    commandLine!.includes(
      'C:/Users/Alice/AppData/Local/Programs/OmniDesk MCP/resources/bin/omnidesk-mcp.cmd',
    ),
  );
  assert.ok(installed.codexHttpToml.includes('http://127.0.0.1:3840/mcp'));
});

test('Claude Desktop and Antigravity configs emit valid JSON with escaped paths and timeoutSeconds: 300', () => {
  const dev = generateMcpConfigs({
    mode: 'local-dev',
    httpPort: 3840,
    repoPathWindows: 'C:\\Projects\\omnidesk-mcp',
  });

  const claude = JSON.parse(dev.claudeDesktopJson);
  assert.equal(claude.mcpServers.omnidesk.command, 'npx');
  assert.deepEqual(claude.mcpServers.omnidesk.args, ['tsx', 'C:\\Projects\\omnidesk-mcp\\server\\mcp\\stdio.ts']);

  const agStdio = JSON.parse(dev.antigravityStdioJson);
  assert.equal(agStdio.mcpServers.omnidesk.timeoutSeconds, 300);

  const agHttp = JSON.parse(dev.antigravityHttpJson);
  assert.equal(agHttp.mcpServers.omnidesk.url, 'http://127.0.0.1:3840/mcp');
  assert.equal(agHttp.mcpServers.omnidesk.serverUrl, 'http://127.0.0.1:3840/mcp');
  assert.equal(agHttp.mcpServers.omnidesk.timeoutSeconds, 300);

  const hermesHttp = JSON.parse(dev.hermesHttpJson);
  assert.equal(hermesHttp.mcpServers.OmniDesk.transport, 'streamable_http');
  assert.equal(hermesHttp.mcpServers.OmniDesk.url, 'http://127.0.0.1:3840/mcp');
});

test('sanitizeChildEnv strips all Electron environment variables before spawning child apps', () => {
  const dirty: NodeJS.ProcessEnv = {
    PATH: '/usr/bin',
    ELECTRON_RUN_AS_NODE: '1',
    ELECTRON_NO_ATTACH_CONSOLE: '1',
    ELECTRON_FORCE_IS_PACKAGED: '1',
    CUSTOM_VAR: 'keep',
  };
  const clean = sanitizeChildEnv(dirty);
  assert.equal('ELECTRON_RUN_AS_NODE' in clean, false);
  assert.equal('ELECTRON_NO_ATTACH_CONSOLE' in clean, false);
  assert.equal('ELECTRON_FORCE_IS_PACKAGED' in clean, false);
  assert.equal(clean.CUSTOM_VAR, 'keep');
});
