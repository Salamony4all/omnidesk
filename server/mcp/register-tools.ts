import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { OmniDeskRuntime } from '../core/runtime.ts';
import { OMNIDESK_VERSION } from '../core/runtime.ts';

const expectSchema = z
  .object({
    title_contains: z.string().optional().describe('Expected substring in active window or page title'),
    element_visible: z.string().optional().describe('Expected element ID or label visible after action'),
    text_present: z.string().optional().describe('Expected text visible in UI tree, DOM, or OCR'),
    url_contains: z.string().optional().describe('Expected substring in Chrome CDP URL'),
  })
  .optional()
  .describe('Reactive post-action verification condition; returns DEVIATION if unmet');

export function createOmniDeskMcpServer(
  runtime: OmniDeskRuntime,
  defaultHostName = 'Connected MCP Host',
): McpServer {
  const server = new McpServer({
    name: 'omnidesk-mcp',
    version: OMNIDESK_VERSION,
  });

  const getHostName = (explicit?: string) => explicit || defaultHostName;

  // 1. Cheapest-First UI Compiler (UIA -> WebView2/CDP -> WinRT OCR -> Vision last resort)
  server.tool(
    'compile_ui',
    'Cheapest-first UI compiler: fuses Windows UI Automation tree, WebView2/Chromium detection, and WinRT OCR into a compact snapshot with stable el_01..el_NN element IDs and snapshot_id.',
    {
      window_title: z.string().optional().describe('Optional partial title of window to compile'),
      force_ocr: z.boolean().optional().default(false).describe('Force WinRT OCR fusion even when UIA tree is populated'),
      allow_screenshot_fallback: z.boolean().optional().default(false),
      query: z.string().optional().describe('Optional filter applied before paging'),
      offset: z.number().int().min(0).optional(),
      limit: z.number().int().min(1).max(200).optional().describe('Page size. Omit to return the full compiled snapshot.'),
      host_name: z.string().optional(),
    },
    async (args) => {
      const result = await runtime.executeTool('compile_ui', args, {
        source: 'mcp_host',
        hostName: getHostName(args.host_name),
        mode: 'direct',
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    },
  );

  // 2. Semantic Element Finder
  server.tool(
    'find_element',
    'Find interactive UI controls by label, role, or element_id in the latest compiled snapshot (compiles automatically if needed).',
    {
      query: z.string().describe('Element label, role, or el_NN ID to locate'),
      window_title: z.string().optional(),
      snapshot_id: z.string().optional().describe('Retained snapshot_id. Stale or missing snapshots are refused.'),
      host_name: z.string().optional(),
    },
    async (args) => {
      const result = await runtime.executeTool('find_element', args, {
        source: 'mcp_host',
        hostName: getHostName(args.host_name),
        mode: 'direct',
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    },
  );

  // 3. Semantic Smart Click (by label or el_NN with optional reactive verification)
  server.tool(
    'smart_click',
    'Click an element by human-readable label or el_NN ID instead of raw coordinates. Waits for 1s human idle before foreground input and verifies optional expect condition.',
    {
      label: z.string().describe('Visible control label or compiled element_id (e.g. "Run Build Task" or "el_03")'),
      window_title: z.string().optional(),
      snapshot_id: z.string().optional().describe('Snapshot that produced the element. Stale snapshots are refused.'),
      idempotency_key: z.string().optional().describe('Retry key. The same key and body returns the first result.'),
      expect: expectSchema,
      host_name: z.string().optional(),
    },
    async (args) => {
      const result = await runtime.executeTool('smart_click', args, {
        source: 'mcp_host',
        hostName: getHostName(args.host_name),
        mode: 'direct',
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    },
  );

  // 4. Direct Computer Control — Inspect Desktop
  server.tool(
    'get_desktop_state',
    'Inspect active Windows 11 windows, password-redacted UI Automation tree, and optional last-resort compressed screenshot (returns VISION_DISABLED when NO_VISION is active).',
    {
      window_title: z.string().optional().describe('Optional partial title of window to inspect'),
      include_ui_tree: z.boolean().optional().default(true),
      include_screenshot: z.boolean().optional().default(false),
      host_name: z.string().optional().describe('Optional identifier of the calling MCP host'),
    },
    async (args) => {
      const result = await runtime.executeTool('get_desktop_state', args, {
        source: 'mcp_host',
        hostName: getHostName(args.host_name),
        mode: 'direct',
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    },
  );

  // 5. Direct Computer Control — Act on Desktop (with expect -> DEVIATION verification)
  server.tool(
    'desktop_action',
    'Execute mouse, keyboard, or window control on Windows 11. Waits >=1s for human idle on foreground input, enforces hard-coded OS safety guards, and verifies optional expect condition.',
    {
      action: z.enum([
        'move',
        'hover',
        'click',
        'double_click',
        'right_click',
        'middle_click',
        'drag',
        'scroll',
        'type',
        'hotkey',
        'focus_window',
        'minimize_window',
        'maximize_window',
        'launch_app',
        'list_apps',
        'open_url',
        'set_value',
        'wait',
      ]),
      x: z.number().optional(),
      y: z.number().optional(),
      to_x: z.number().optional(),
      to_y: z.number().optional(),
      coord_space: z.enum(['norm_1000', 'screen_px', 'image_px']).optional(),
      delta: z.number().optional(),
      delta_x: z.number().optional().describe('Horizontal scroll delta (positive right, negative left)'),
      wait_ms: z.number().optional(),
      element_id: z.string().optional().describe('Stable compiled element_id from compile_ui (e.g. el_03)'),
      element_ref: z.string().optional().describe('Legacy element ref from get_desktop_state'),
      snapshot_id: z.string().optional().describe('Snapshot that produced element_id. Stale snapshots are refused.'),
      idempotency_key: z.string().optional().describe('Retry key. The same key and body returns the first result.'),
      text: z.string().optional(),
      url: z.string().optional().describe('Target http/https URL when action is open_url'),
      browser: z.string().optional().describe('Optional browser for open_url (brave, chrome, edge, firefox, default)'),
      query: z.string().optional().describe('Optional search filter when action is list_apps'),
      keys: z.string().optional().describe('Hotkey combo e.g. Ctrl+S, Alt+Left, Win+D (Win+L and Ctrl+Alt+Del are hard-blocked)'),
      window_title: z.string().optional(),
      expect: expectSchema,
      host_name: z.string().optional(),
    },
    async (args) => {
      const result = await runtime.executeTool('desktop_action', args, {
        source: 'mcp_host',
        hostName: getHostName(args.host_name),
        mode: 'direct',
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    },
  );

  // 6. Roadblock Handoff — pause_for_user
  server.tool(
    'pause_for_user',
    'Pause automation for logins, 2FA, CAPTCHAs, or human decisions. Blocks all other automation calls until the human clicks Resume, picks a choice/reply, or done_when becomes true.',
    {
      message: z.string().describe('Clear instructions explaining what the human needs to do'),
      choices: z.array(z.string()).optional().describe('Optional quick-select buttons for the user'),
      input_placeholder: z.string().optional().describe('Optional text reply placeholder'),
      done_when: expectSchema.describe('Optional screen condition that auto-resumes when satisfied'),
      host_name: z.string().optional(),
    },
    async (args) => {
      const result = await runtime.executeTool('pause_for_user', args, {
        source: 'mcp_host',
        hostName: getHostName(args.host_name),
        mode: 'direct',
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    },
  );

  // 6b. Live Screen Annotations & Guide Mode — annotate_screen
  server.tool(
    'annotate_screen',
    'Draw click-through visual highlights (circles, bounding boxes, arrows, callout labels) directly on the user desktop and Phone Remote canvas without moving the mouse. Safe even in Read-Only mode for teaching or guiding the user.',
    {
      clear: z.boolean().optional().describe('Set true to clear active screen highlights immediately'),
      annotations: z
        .array(
          z.object({
            kind: z.enum(['circle', 'box', 'arrow', 'callout']).describe('Annotation shape'),
            x: z.number().min(0).max(1000).describe('Normalized 0..1000 X anchor'),
            y: z.number().min(0).max(1000).describe('Normalized 0..1000 Y anchor'),
            width: z.number().min(16).max(1000).optional().describe('Normalized 0..1000 width for box or circle diameter'),
            height: z.number().min(16).max(1000).optional().describe('Normalized 0..1000 height for box'),
            to_x: z.number().min(0).max(1000).optional().describe('Normalized 0..1000 arrow target X'),
            to_y: z.number().min(0).max(1000).optional().describe('Normalized 0..1000 arrow target Y'),
            label: z.string().max(80).optional().describe('Short callout label shown beside the highlight'),
            color: z.enum(['indigo', 'emerald', 'amber', 'rose', 'sky']).optional(),
            duration_ms: z.number().min(600).max(15000).optional(),
          }),
        )
        .max(8)
        .optional(),
      host_name: z.string().optional(),
    },
    async (args) => {
      const result = await runtime.executeTool('annotate_screen', args, {
        source: 'mcp_host',
        hostName: getHostName(args.host_name),
        mode: 'direct',
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    },
  );

  // 7. Local Dev Server Lifecycle — Start
  server.tool(
    'start_background_server',
    'Launch a detached, non-blocking background process with sanitized Electron env and poll check_url until listening.',
    {
      cwd: z.string().optional().describe('Working directory path (defaults to current working directory)'),
      command: z.string().describe('Shell command to run in background'),
      check_url: z.string().optional().describe('Localhost HTTP URL to poll for readiness'),
      timeout_sec: z.number().optional().default(20),
      host_name: z.string().optional(),
    },
    async (args) => {
      const result = await runtime.executeTool('start_background_server', args, {
        source: 'mcp_host',
        hostName: getHostName(args.host_name),
        mode: 'direct',
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    },
  );

  // 8. Local Dev Server Lifecycle — Stop
  server.tool(
    'stop_background_server',
    'Cleanly terminate a tracked background dev server process by PID.',
    {
      pid: z.number().int().describe('PID returned by start_background_server'),
      host_name: z.string().optional(),
    },
    async (args) => {
      const result = await runtime.executeTool('stop_background_server', args, {
        source: 'mcp_host',
        hostName: getHostName(args.host_name),
        mode: 'direct',
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    },
  );

  // 9. Chrome DevTools Protocol Control (background — does not wait for human idle; supports expect)
  server.tool(
    'browser_cdp_control',
    'Attach to or launch Chrome with CDP to navigate, click, fill forms, read DOM, evaluate scripts, and capture console/network errors. Supports reactive expect verification.',
    {
      action: z.enum([
        'navigate',
        'click',
        'fill',
        'read_dom',
        'evaluate',
        'get_console',
        'get_network',
        'screenshot',
        'list_tabs',
      ]),
      url: z.string().optional(),
      selector: z.string().optional(),
      text: z.string().optional(),
      script: z.string().optional(),
      capture_console: z.boolean().optional().default(false),
      capture_network: z.boolean().optional().default(false),
      expect: expectSchema,
      host_name: z.string().optional(),
    },
    async (args) => {
      const result = await runtime.executeTool('browser_cdp_control', args, {
        source: 'mcp_host',
        hostName: getHostName(args.host_name),
        mode: 'direct',
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    },
  );

  // 10. Delegated Quota-Saver — Desktop Task
  server.tool(
    'delegate_desktop_task',
    'Quota-Saver: Delegate a high-level multi-step Windows desktop goal using the Cheapest-First Observation Ladder on the local worker model and return a concise report.',
    {
      goal: z.string().describe('High-level desktop automation goal'),
      target_app: z.string().optional(),
      max_steps: z.number().int().optional(),
      policy: z.enum(['full', 'confirm_risky', 'guide', 'dry_run', 'read_only']).optional(),
      host_name: z.string().optional(),
    },
    async (args) => {
      const result = await runtime.executeTool('delegate_desktop_task', args, {
        source: 'mcp_host',
        hostName: getHostName(args.host_name),
        mode: 'delegate',
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    },
  );

  // 11. Delegated Quota-Saver — Browser Task
  server.tool(
    'delegate_browser_task',
    'Quota-Saver: Delegate a browser CDP/vision verification goal to the local OmniDesk worker model and return DOM/console findings.',
    {
      url: z.string().describe('Target URL to open and verify'),
      goal: z.string().describe('Verification or interaction goal'),
      max_steps: z.number().int().optional(),
      host_name: z.string().optional(),
    },
    async (args) => {
      const result = await runtime.executeTool('delegate_browser_task', args, {
        source: 'mcp_host',
        hostName: getHostName(args.host_name),
        mode: 'delegate',
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    },
  );

  // 11b. Delegated Quota-Saver — Phone Task
  server.tool(
    'delegate_phone_task',
    'Quota-Saver: Delegate a multi-step Android phone workflow to the local OmniDesk worker model and return a concise completion report.',
    {
      goal: z.string().describe('High-level Android phone automation goal'),
      max_steps: z.number().int().optional(),
      policy: z.enum(['full', 'confirm_risky', 'guide', 'dry_run', 'read_only']).optional(),
      host_name: z.string().optional(),
    },
    async (args) => {
      const result = await runtime.executeTool('delegate_phone_task', args, {
        source: 'mcp_host',
        hostName: getHostName(args.host_name),
        mode: 'delegate',
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    },
  );

  // 12. Safety & Session Control — Abort
  server.tool(
    'abort_active_task',
    'Immediately cancel any running host, local text chat, or voice automation loop and release the execution control lock.',
    {
      host_name: z.string().optional(),
    },
    async (args) => {
      const result = await runtime.executeTool('abort_active_task', {}, {
        source: 'mcp_host',
        hostName: getHostName(args.host_name),
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    },
  );

  // 13. Full PC Shell Command Execution (captured stdout/stderr)
  server.tool(
    'run_command',
    'Execute a local shell command (PowerShell/CMD on Windows, sh on Unix) with sanitized environment and captured stdout/stderr.',
    {
      command: z.string().describe('Command to execute'),
      cwd: z.string().optional().describe('Working directory'),
      shell: z.enum(['powershell', 'cmd', 'sh']).optional(),
      timeout_sec: z.number().min(1).max(120).optional().default(30),
      host_name: z.string().optional(),
    },
    async (args) => {
      const result = await runtime.executeTool('run_command', args, {
        source: 'mcp_host',
        hostName: getHostName(args.host_name),
        mode: 'direct',
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    },
  );

  // 14. System Clipboard Read/Write
  server.tool(
    'clipboard_control',
    'Read or write text on the system clipboard (read output is wrapped in <untrusted_screen_data>).',
    {
      action: z.enum(['read', 'write']),
      text: z.string().optional().describe('Text to place on clipboard when action is write'),
      host_name: z.string().optional(),
    },
    async (args) => {
      const result = await runtime.executeTool('clipboard_control', args, {
        source: 'mcp_host',
        hostName: getHostName(args.host_name),
        mode: 'direct',
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    },
  );

  // 15. Local File System Control
  server.tool(
    'file_system',
    'Read, write, list, create directories, check existence, or delete local files directly.',
    {
      action: z.enum(['read', 'write', 'list', 'mkdir', 'exists', 'delete']),
      path: z.string().describe('Target file or directory path'),
      content: z.string().optional().describe('UTF-8 text content when action is write'),
      append: z.boolean().optional().default(false),
      max_entries: z.number().int().min(1).max(200).optional().default(100),
      host_name: z.string().optional(),
    },
    async (args) => {
      const result = await runtime.executeTool('file_system', args, {
        source: 'mcp_host',
        hostName: getHostName(args.host_name),
        mode: 'direct',
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    },
  );

  // 16. Batched Local Step Execution (up to 64 actions in 1 round-trip, stops on first error/DEVIATION)
  server.tool(
    'run_steps',
    'Execute up to 64 sequential local desktop/browser/clipboard/wait actions in one round-trip at native speed without intermediate screenshots. Immediately halts on safety block, error, or reactive DEVIATION.',
    {
      steps: z
        .array(
          z.object({
            tool: z.enum([
              'desktop_action',
              'smart_click',
              'browser_cdp_control',
              'clipboard_control',
              'compile_ui',
              'find_element',
              'observe_screen',
              'get_desktop_state',
              'file_system',
              'run_command',
              'switch_control_target',
              'android_phone_action',
              'android_phone_screen',
              'run_custom_automation',
              'wait',
            ]),
            args: z.record(z.string(), z.unknown()).optional(),
            expect: expectSchema,
            label: z.string().optional(),
          }),
        )
        .min(1)
        .max(64)
        .describe('Ordered list of 1 to 64 local steps to execute sequentially'),
      stop_on_error: z.boolean().optional().default(true),
      stop_on_deviation: z.boolean().optional().default(true),
      delay_between_ms: z.number().min(0).max(2000).optional().default(40),
      final_expect: expectSchema,
      host_name: z.string().optional(),
    },
    async (args) => {
      const result = await runtime.executeTool('run_steps', args, {
        source: 'mcp_host',
        hostName: getHostName(args.host_name),
        mode: 'direct',
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    },
  );

  // 17. Typed Plan Execution (dependency-ordered ledger + deterministic assessment)
    server.tool(
      'run_plan',
      'Execute a validated, dependency-ordered plan of up to 32 steps in one round-trip and return a ledger plus a deterministic assessment. Each step has id, tool, args, optional depends_on/label/expect/facts. Steps run through the same safety/arbiter gate as normal tools; a failed step stops unless stop_on_error is false. Requirements are satisfied only with a matching verified expectation; unknown evidence is never success.',
      {
        goal: z.string().optional().describe('Short goal label for the ledger.'),
        steps: z
          .array(
            z.object({
              id: z.string().min(1).max(64).describe('Stable step id used by depends_on/requirements.'),
              tool: z.enum([
                'observe_screen',
                'get_desktop_state',
                'compile_ui',
                'find_element',
                'smart_click',
                'desktop_action',
                'browser_cdp_control',
                'clipboard_control',
                'file_system',
                'run_command',
                'switch_control_target',
                'android_phone_screen',
                'android_phone_action',
                'run_custom_automation',
                'wait',
              ]),
              args: z.record(z.string(), z.unknown()).optional().describe('Arguments for the tool.'),
              depends_on: z.array(z.string()).optional().describe('Step ids that must complete first.'),
              label: z.string().optional().describe('Optional human-readable step label.'),
              expect: expectSchema,
              facts: z.array(z.string().max(500)).max(20).optional().describe('Facts to carry into the ledger.'),
            }),
          )
          .min(1)
          .max(32)
          .describe('Plan steps (1 to 32).'),
        requirements: z
          .array(
            z.object({
              id: z.string().min(1),
              text: z.string().min(1),
              step_ids: z.array(z.string()).optional(),
              expect: expectSchema,
              required: z.boolean().optional().default(true),
            }),
          )
          .optional()
          .describe('Optional requirements to assess against the ledger.'),
        final_expect: expectSchema,
        stop_on_error: z.boolean().optional().default(true),
        reuse_verified: z.boolean().optional().describe('Reuse a previous plan step when the same id, tool, and args already verified.'),
        host_name: z.string().optional(),
      },
      async (args) => {
        const result = await runtime.executeTool('run_plan', args, {
          source: 'mcp_host',
          hostName: getHostName(args.host_name),
          mode: 'direct',
        });
        return {
          content: [{ type: 'text', text: JSON.stringify(result) }],
        };
      },
    );

    // 18. Android Phone Screen Capture (for AI phone self-control via USB / Wireless Debugging)
  server.tool(
    'android_phone_screen',
    'Read the paired Android phone screen as a snapshot with stable ph_NN element IDs. Use query, offset, and limit to page a large control list. Actions should use that snapshot while it is still fresh.',
    {
      query: z.string().optional().describe('Optional filter applied before paging'),
      offset: z.number().int().min(0).optional(),
      limit: z.number().int().min(1).max(200).optional(),
      host_name: z.string().optional(),
    },
    async (args) => {
      const result = (await runtime.executeTool('android_phone_screen', args, {
        source: 'mcp_host',
        hostName: getHostName(args.host_name),
        mode: 'direct',
      })) as Record<string, unknown>;
      const dataUrl = typeof result.screenshotDataUrl === 'string' ? result.screenshotDataUrl : null;
      const base64 = dataUrl ? dataUrl.replace(/^data:image\/png;base64,/, '') : null;
      const meta = { ...result };
      delete meta.screenshotDataUrl;
      return {
        content: [
          { type: 'text', text: JSON.stringify(meta) },
          ...(base64 ? [{ type: 'image' as const, data: base64, mimeType: 'image/png' }] : []),
        ],
      };
    },
  );

  // 18. Android Phone Action (tap, long_press, swipe, key, type, launch_app on 0..1000 phone grid)
  server.tool(
    'android_phone_action',
    'Execute a control action on the paired Android phone (tap, long_press, swipe, key, type, or launch_app by app name or package ID). Coordinates use 0..1000 normalized phone screen space.',
    {
      action: z.enum([
        'tap',
        'long_press',
        'swipe',
        'scroll',
        'key',
        'type',
        'launch_app',
        'open_url',
        'wake',
        'clipboard_read',
        'clipboard_write',
        'list_apps',
        'set_value',
      ]),
      element_id: z.string().optional().describe('Compiled phone element_id from the latest phone snapshot, e.g. ph_01'),
      label: z.string().optional().describe('Visible phone control label when element_id is omitted'),
      snapshot_id: z.string().optional().describe('Phone snapshot that produced element_id. Stale snapshots are refused.'),
      x: z.number().min(0).max(1000).optional(),
      y: z.number().min(0).max(1000).optional(),
      to_x: z.number().min(0).max(1000).optional(),
      to_y: z.number().min(0).max(1000).optional(),
      direction: z.enum(['up', 'down', 'left', 'right']).optional(),
      url: z.string().optional(),
      browser: z.string().optional(),
      press_enter: z.boolean().optional(),
      append: z.boolean().optional(),
      duration_ms: z.number().int().min(50).max(5000).optional(),
      text: z.string().max(300).optional(),
      key: z
        .enum([
          'HOME',
          'BACK',
          'RECENTS',
          'APP_SWITCH',
          'NOTIFICATIONS',
          'QUICK_SETTINGS',
          'POWER_DIALOG',
          'LOCK_SCREEN',
          'TAKE_SCREENSHOT',
          'ENTER',
          'DEL',
          'VOLUME_UP',
          'VOLUME_DOWN',
          'VOLUME_MUTE',
          'MEDIA_PLAY_PAUSE',
          'MEDIA_PLAY',
          'MEDIA_PAUSE',
          'MEDIA_NEXT',
          'MEDIA_PREVIOUS',
          'MEDIA_STOP',
          'WAKEUP',
        ])
        .optional(),
        package_name: z.string().max(128).optional(),
      idempotency_key: z.string().optional().describe('Retry key. The same key and body returns the first result.'),
      host_name: z.string().optional(),
    },
    async (args) => {
      const result = await runtime.executeTool('android_phone_action', args, {
        source: 'mcp_host',
        hostName: getHostName(args.host_name),
        mode: 'direct',
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    },
  );

  server.tool(
    'inspect_element',
    'Read one compiled element from a retained snapshot, including advertised UI Automation actions.',
    {
      snapshot_id: z.string(),
      element_id: z.string(),
      host_name: z.string().optional(),
    },
    async (args) => {
      const result = await runtime.executeTool('inspect_element', args, {
        source: 'mcp_host',
        hostName: getHostName(args.host_name),
        mode: 'direct',
      });
      return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    },
  );

  server.tool(
    'recall_context',
    'Read archived turns from the compacted session history. This is history, not a new observation.',
    {
      offset: z.number().int().min(0).optional().default(0),
      limit: z.number().int().min(1).max(20).optional().default(6),
      host_name: z.string().optional(),
    },
    async (args) => {
      const result = await runtime.executeTool('recall_context', args, {
        source: 'mcp_host',
        hostName: getHostName(args.host_name),
        mode: 'direct',
      });
      return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    },
  );

  server.tool(
    'confirm_interrupted_action',
    'Clear an interrupted mutation after inspecting the screen. Required before repeating a click, type, or phone action whose outcome was unknown.',
    {
      host_name: z.string().optional(),
    },
    async (args) => {
      const result = await runtime.executeTool('confirm_interrupted_action', args, {
        source: 'mcp_host',
        hostName: getHostName(args.host_name),
        mode: 'direct',
      });
      return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    },
  );

  return server;
}
