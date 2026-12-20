export type InstallTargetMode = 'installed-exe' | 'local-dev';

export interface McpConfigGeneratorOptions {
  mode: InstallTargetMode;
  httpPort?: number;
  repoPathWindows?: string;
  localAppDataPath?: string;
  includeBearerHeader?: boolean;
}

export interface GeneratedMcpConfigs {
  mode: InstallTargetMode;
  stdioCommandDisplay: string;
  httpEndpoint: string;
  codexToml: string;
  codexHttpToml: string;
  codexSkillMd: string;
  claudeDesktopJson: string;
  antigravityStdioJson: string;
  antigravityHttpJson: string;
  hermesHttpJson: string;
  verifyCommands: string[];
}

export function toForwardSlashes(winPath: string): string {
  return winPath.replace(/\\/g, '/');
}

export function generateMcpConfigs(options: McpConfigGeneratorOptions): GeneratedMcpConfigs {
  const port = options.httpPort ?? 3840;
  const httpEndpoint = `http://127.0.0.1:${port}/mcp`;
  const localAppData = options.localAppDataPath ?? 'C:\\Users\\<YOUR_USER>\\AppData\\Local';
  const repoWin = options.repoPathWindows ?? 'C:\\Users\\<YOUR_USER>\\Projects\\omnidesk-mcp';

  const installedCmdWin = `${localAppData}\\Programs\\OmniDesk MCP\\resources\\bin\\omnidesk-mcp.cmd`;
  const devEntryWin = `${repoWin}\\server\\mcp\\stdio.ts`;

  // Codex Desktop TOML requires forward slashes or literal single-quoted strings
  // so Windows backslashes never break TOML escape parsing.
  const installedCmdToml = toForwardSlashes(installedCmdWin);
  const devEntryToml = toForwardSlashes(devEntryWin);

  const stdioCommandDisplay =
    options.mode === 'installed-exe' ? installedCmdWin : `npx tsx ${devEntryWin}`;

  const codexToml =
    options.mode === 'installed-exe'
      ? [
          '# %USERPROFILE%\\.codex\\config.toml',
          '# Forward slashes prevent Windows backslash escape errors in TOML.',
          '[mcp_servers.omnidesk]',
          `command = "${installedCmdToml}"`,
          'args = []',
          'startup_timeout_sec = 30',
          'tool_timeout_sec = 300',
        ].join('\n')
      : [
          '# %USERPROFILE%\\.codex\\config.toml (Local Dev Mode)',
          '[mcp_servers.omnidesk]',
          'command = "npx"',
          `args = ["tsx", "${devEntryToml}"]`,
          'startup_timeout_sec = 30',
          'tool_timeout_sec = 300',
        ].join('\n');

  const authHeaderLine = options.includeBearerHeader
    ? `\nhttp_headers = { Authorization = "Bearer YOUR_OMNIDESK_MCP_TOKEN" }`
    : '';

  const codexHttpToml = [
    '# Streamable HTTP connector (ChatGPT / Codex / HTTPS Tunnel)',
    '[mcp_servers.omnidesk_http]',
    `url = "${httpEndpoint}"`,
    `tool_timeout_sec = 300${authHeaderLine}`,
  ].join('\n');

  const codexSkillMd = [
    '---',
    'name: omnidesk-windows-control',
    'description: Control Windows desktop apps, local dev servers, and Chrome CDP via OmniDesk MCP.',
    '---',
    '',
    '# OmniDesk MCP Operator Skill',
    '',
    '1. Inspect before acting: call `get_desktop_state` with `include_ui_tree: true` first (request `include_screenshot: true` only when visual layout matters).',
    '2. Prefer `desktop_action` with `element_ref` over raw coordinates when UI Automation elements are present.',
    '3. Launch local dev servers via `start_background_server` with `check_url` so commands never block.',
    '4. For multi-step UI flows where you want to conserve host context tokens, call `delegate_desktop_task` or `delegate_browser_task`.',
    '5. Call `abort_active_task` immediately if anything unexpected happens.',
  ].join('\n');

  const claudeServerEntry =
    options.mode === 'installed-exe'
      ? {
          command: installedCmdWin,
          args: [] as string[],
        }
      : {
          command: 'npx',
          args: ['tsx', devEntryWin],
        };

  const claudeDesktopJson = JSON.stringify(
    {
      mcpServers: {
        omnidesk: claudeServerEntry,
      },
    },
    null,
    2,
  );

  const antigravityStdioJson = JSON.stringify(
    {
      mcpServers: {
        omnidesk: {
          ...(options.mode === 'installed-exe'
            ? {
                command: installedCmdWin,
                args: [] as string[],
              }
            : {
                command: 'npx',
                args: ['tsx', devEntryWin],
              }),
          timeoutSeconds: 300,
        },
      },
    },
    null,
    2,
  );

  const antigravityHttpJson = JSON.stringify(
    {
      mcpServers: {
        omnidesk: {
          url: httpEndpoint,
          serverUrl: httpEndpoint,
          timeoutSeconds: 300,
          ...(options.includeBearerHeader
            ? { headers: { Authorization: 'Bearer YOUR_OMNIDESK_MCP_TOKEN' } }
            : {}),
        },
      },
    },
    null,
    2,
  );

  const hermesHttpJson = JSON.stringify(
    {
      mcpServers: {
        OmniDesk: {
          transport: 'streamable_http',
          url: httpEndpoint,
          ...(options.includeBearerHeader
            ? { headers: { Authorization: 'Bearer YOUR_OMNIDESK_MCP_TOKEN' } }
            : {}),
        },
      },
    },
    null,
    2,
  );

  const verifyCommands = [
    options.mode === 'installed-exe'
      ? `npx @modelcontextprotocol/inspector "${installedCmdWin}"`
      : 'npx @modelcontextprotocol/inspector npm run mcp:stdio',
    'agy mcp list',
    `curl -s http://127.0.0.1:${port}/api/health`,
  ];

  return {
    mode: options.mode,
    stdioCommandDisplay,
    httpEndpoint,
    codexToml,
    codexHttpToml,
    codexSkillMd,
    claudeDesktopJson,
    antigravityStdioJson,
    antigravityHttpJson,
    hermesHttpJson,
    verifyCommands,
  };
}
