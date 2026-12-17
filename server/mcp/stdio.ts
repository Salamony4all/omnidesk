import 'dotenv/config';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { OmniDeskRuntime } from '../core/runtime.ts';
import { createOmniDeskMcpServer } from './register-tools.ts';

async function main() {
  const port = Number(process.env.PORT || 3840);
  const runtime = new OmniDeskRuntime(port);
  const hostName = process.env.OMNIDESK_STDIO_HOST || 'Local Stdio MCP Host';
  const mcpServer = createOmniDeskMcpServer(runtime, hostName);

  const transport = new StdioServerTransport();
  await mcpServer.connect(transport);
}

main().catch((err) => {
  process.stderr.write(`[omnidesk-mcp:stdio] Fatal error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
