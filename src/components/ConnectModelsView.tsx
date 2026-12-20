import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import type { GeneratedMcpConfigs, InstallTargetMode } from '../../server/core/config-generator.ts';
import type { RuntimeMode } from '../../shared/types.ts';

interface ConnectModelsViewProps {
  environment: RuntimeMode;
  httpPort: number;
}

type ClientTab = 'codex' | 'claude' | 'antigravity' | 'hermes' | 'verify';

const CLIENT_TABS: Array<{ id: ClientTab; label: string }> = [
  { id: 'codex', label: 'Codex / ChatGPT' },
  { id: 'claude', label: 'Claude Desktop' },
  { id: 'antigravity', label: 'Antigravity' },
  { id: 'hermes', label: 'Hermes Agent' },
  { id: 'verify', label: 'CLI Verify' },
];

export function ConnectModelsView({ environment, httpPort }: ConnectModelsViewProps) {
  const [clientTab, setClientTab] = useState<ClientTab>('codex');
  const [targetMode, setTargetMode] = useState<InstallTargetMode>(
    environment === 'packaged-exe' ? 'installed-exe' : 'installed-exe',
  );
  const [configs, setConfigs] = useState<GeneratedMcpConfigs | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/mcp-configs?mode=${targetMode}&port=3840`)
      .then((r) => r.json())
      .then((data: GeneratedMcpConfigs) => {
        if (!cancelled) setConfigs(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [targetMode]);

  const copyText = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      // Fallback for restricted clipboard contexts
    }
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
  };

  const stdioDisplay =
    configs?.stdioCommandDisplay ??
    '%LOCALAPPDATA%\\Programs\\OmniDesk MCP\\resources\\bin\\omnidesk-mcp.cmd';
  const httpDisplay = configs?.httpEndpoint ?? 'http://127.0.0.1:3840/mcp';

  return (
    <div className="flex-1 overflow-y-auto bg-white dark:bg-[#09090B]">
      <div className="max-w-4xl mx-auto px-5 sm:px-8 py-8 space-y-6">
        {/* Clean Header + Mode Switch */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-zinc-200/80 dark:border-white/[0.07]">
          <div className="space-y-1">
            <h1 className="font-display text-lg font-semibold text-zinc-900 dark:text-zinc-100">
              Connect External MCP Hosts
            </h1>
            <p className="text-xs text-zinc-500">
              Connected hosts via stdio or Streamable HTTP hold Priority 1 desktop and browser control.
            </p>
          </div>

          <div
            role="group"
            aria-label="Installation path mode"
            className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-zinc-100 dark:bg-white/[0.04] self-start"
          >
            <button
              type="button"
              onClick={() => setTargetMode('installed-exe')}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                targetMode === 'installed-exe'
                  ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-100 dark:text-zinc-950'
                  : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100'
              }`}
            >
              Installed .exe
            </button>
            <button
              type="button"
              onClick={() => setTargetMode('local-dev')}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                targetMode === 'local-dev'
                  ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-100 dark:text-zinc-950'
                  : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100'
              }`}
            >
              Local Dev
            </button>
          </div>
        </div>

        {/* Compact Copyable Transport Endpoints */}
        <div className="divide-y divide-zinc-200/70 dark:divide-white/[0.06] border-b border-zinc-200/80 dark:border-white/[0.07] pb-2 text-xs">
          <div className="py-2.5 flex items-center justify-between gap-4">
            <div className="min-w-0 flex items-center gap-3">
              <span className="text-zinc-500 w-16 shrink-0">Stdio</span>
              <code className="font-mono text-zinc-800 dark:text-zinc-200 truncate">
                {stdioDisplay}
              </code>
            </div>
            <button
              type="button"
              onClick={() => copyText('endpoint-stdio', stdioDisplay)}
              className="inline-flex items-center gap-1 text-zinc-500 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white shrink-0 transition-colors"
            >
              {copiedId === 'endpoint-stdio' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy
                </>
              )}
            </button>
          </div>

          <div className="py-2.5 flex items-center justify-between gap-4">
            <div className="min-w-0 flex items-center gap-3">
              <span className="text-zinc-500 w-16 shrink-0">HTTP</span>
              <code className="font-mono text-zinc-800 dark:text-zinc-200 truncate">
                {httpDisplay}
                {httpPort !== 3840 && (
                  <span className="text-zinc-400 dark:text-zinc-500"> (preview :{httpPort})</span>
                )}
              </code>
            </div>
            <button
              type="button"
              onClick={() => copyText('endpoint-http', httpDisplay)}
              className="inline-flex items-center gap-1 text-zinc-500 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white shrink-0 transition-colors"
            >
              {copiedId === 'endpoint-http' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy
                </>
              )}
            </button>
          </div>
        </div>

        {/* Clean Underline Client Switcher */}
        <div className="flex items-center gap-6 border-b border-zinc-200/80 dark:border-white/[0.07] overflow-x-auto">
          {CLIENT_TABS.map((tab) => {
            const active = clientTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setClientTab(tab.id)}
                className={`relative pb-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'text-zinc-950 dark:text-zinc-100'
                    : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-300'
                }`}
              >
                {tab.label}
                {active && (
                  <span
                    className="absolute bottom-0 inset-x-0 h-[1.5px] bg-zinc-900 dark:bg-zinc-100 rounded-full"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Focused Client Configuration */}
        {configs && (
          <div className="space-y-5">
            {clientTab === 'codex' && (
              <>
                <p className="text-xs text-zinc-500">
                  Target:{' '}
                  <span className="font-mono text-zinc-700 dark:text-zinc-300">
                    %USERPROFILE%\.codex\config.toml
                  </span>
                </p>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <CodeBlock
                    title="Stdio (config.toml)"
                    code={configs.codexToml}
                    copied={copiedId === 'codex-stdio'}
                    onCopy={() => copyText('codex-stdio', configs.codexToml)}
                  />
                  <CodeBlock
                    title="Streamable HTTP"
                    code={configs.codexHttpToml}
                    copied={copiedId === 'codex-http'}
                    onCopy={() => copyText('codex-http', configs.codexHttpToml)}
                  />
                </div>
                <CodeBlock
                  title="Recommended SKILL.md"
                  code={configs.codexSkillMd}
                  copied={copiedId === 'codex-skill'}
                  onCopy={() => copyText('codex-skill', configs.codexSkillMd)}
                />
              </>
            )}

            {clientTab === 'claude' && (
              <>
                <p className="text-xs text-zinc-500">
                  Target:{' '}
                  <span className="font-mono text-zinc-700 dark:text-zinc-300">
                    %APPDATA%\Claude\claude_desktop_config.json
                  </span>
                </p>
                <CodeBlock
                  title="claude_desktop_config.json"
                  code={configs.claudeDesktopJson}
                  copied={copiedId === 'claude-json'}
                  onCopy={() => copyText('claude-json', configs.claudeDesktopJson)}
                />
              </>
            )}

            {clientTab === 'antigravity' && (
              <>
                <p className="text-xs text-zinc-500">
                  Global:{' '}
                  <span className="font-mono text-zinc-700 dark:text-zinc-300">
                    %USERPROFILE%\.gemini\config\mcp_config.json
                  </span>{' '}
                  · Workspace:{' '}
                  <span className="font-mono text-zinc-700 dark:text-zinc-300">
                    .agents\mcp_config.json
                  </span>
                </p>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <CodeBlock
                    title="Stdio Transport"
                    code={configs.antigravityStdioJson}
                    copied={copiedId === 'ag-stdio'}
                    onCopy={() => copyText('ag-stdio', configs.antigravityStdioJson)}
                  />
                  <CodeBlock
                    title="Streamable HTTP"
                    code={configs.antigravityHttpJson}
                    copied={copiedId === 'ag-http'}
                    onCopy={() => copyText('ag-http', configs.antigravityHttpJson)}
                  />
                </div>
              </>
            )}

            {clientTab === 'hermes' && (
              <>
                <p className="text-xs text-zinc-500">
                  In Hermes Agent open{' '}
                  <span className="font-mono text-zinc-700 dark:text-zinc-300">
                    Connections → Add MCP server
                  </span>
                  , choose{' '}
                  <span className="font-mono text-zinc-700 dark:text-zinc-300">
                    Streamable HTTP
                  </span>
                  , and set URL to{' '}
                  <span className="font-mono text-zinc-700 dark:text-zinc-300">
                    {configs.httpEndpoint}
                  </span>
                  .
                </p>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <CodeBlock
                    title="Hermes Form Values"
                    code={`Name: OmniDesk\nType: Streamable HTTP\nURL: ${configs.httpEndpoint}\nAuth: None (or Bearer token if OMNIDESK_MCP_TOKEN is set)`}
                    copied={copiedId === 'hermes-form'}
                    onCopy={() =>
                      copyText(
                        'hermes-form',
                        `Name: OmniDesk\nType: Streamable HTTP\nURL: ${configs.httpEndpoint}`,
                      )
                    }
                  />
                  <CodeBlock
                    title="mcp.json (Streamable HTTP)"
                    code={configs.hermesHttpJson}
                    copied={copiedId === 'hermes-json'}
                    onCopy={() => copyText('hermes-json', configs.hermesHttpJson)}
                  />
                </div>
              </>
            )}

            {clientTab === 'verify' && (
              <div className="divide-y divide-zinc-200/70 dark:divide-white/[0.06] border-y border-zinc-200/80 dark:border-white/[0.07]">
                {configs.verifyCommands.map((cmd, idx) => (
                  <div key={cmd} className="py-3 flex items-center justify-between gap-4">
                    <code className="text-xs font-mono text-zinc-800 dark:text-zinc-200 overflow-x-auto">
                      {cmd}
                    </code>
                    <button
                      type="button"
                      onClick={() => copyText(`verify-${idx}`, cmd)}
                      className="inline-flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white shrink-0 transition-colors"
                    >
                      {copiedId === `verify-${idx}` ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copy
                        </>
                      )}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function CodeBlock({
  title,
  code,
  copied,
  onCopy,
}: {
  title: string;
  code: string;
  copied: boolean;
  onCopy: () => void;
}) {
  return (
    <div className="rounded-xl border border-zinc-200/90 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-white/[0.02] overflow-hidden flex flex-col">
      <div className="flex items-center justify-between px-3.5 py-2 border-b border-zinc-200/70 dark:border-white/[0.06]">
        <span className="text-xs font-medium text-zinc-600 dark:text-zinc-400">{title}</span>
        <button
          type="button"
          onClick={onCopy}
          aria-label={`Copy ${title}`}
          className="inline-flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white transition-colors"
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              Copied
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" />
              Copy
            </>
          )}
        </button>
      </div>
      <pre className="p-3.5 text-xs font-mono text-zinc-800 dark:text-zinc-200 whitespace-pre-wrap break-words overflow-x-auto leading-relaxed flex-1">
        {code}
      </pre>
    </div>
  );
}
