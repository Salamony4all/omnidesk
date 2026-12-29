import crypto from 'node:crypto';
import type {
  CompiledElement,
  CompiledUiSnapshot,
  DesktopSnapshot,
  ExpectationSpec,
  ObservationTier,
  OcrTextBlock,
  VerificationOutcome,
} from '../../shared/types.ts';
import {
  isVisionDisabled,
  sanitizeUiNodesForPasswords,
  wrapUntrustedScreenData,
} from '../core/safety.ts';

export interface ObservationProvider {
  getDesktopState: (args: {
    window_title?: string;
    include_ui_tree?: boolean;
    include_screenshot?: boolean;
  }) => Promise<DesktopSnapshot>;
  runWinrtOcr: (windowTitle?: string) => Promise<OcrTextBlock[]>;
}

const CHROMIUM_WEBVIEW_PATTERN =
  /(chrome|msedge|edge|electron|webview2|chromium|code|vscode|antigravity|claude|obsidian|slack|discord|chrome_widgetwin)/i;

/**
 * Tier 2 check: detects whether the active/target window is Chromium, Electron,
 * or hosts a WebView2 surface so OmniDesk can route into Chrome CDP instead of
 * relying on raw screen pixels.
 */
export function detectWebViewSurface(snapshot: DesktopSnapshot): {
  webviewDetected: boolean;
  cdpRecommended: boolean;
  matchedReason?: string;
} {
  const active = snapshot.windows.find((w) => w.focused) ?? snapshot.windows[0];
  if (active) {
    if (
      CHROMIUM_WEBVIEW_PATTERN.test(active.processName || '') ||
      CHROMIUM_WEBVIEW_PATTERN.test(active.className || '') ||
      CHROMIUM_WEBVIEW_PATTERN.test(active.title || '')
    ) {
      return {
        webviewDetected: true,
        cdpRecommended: true,
        matchedReason: `Detected Chromium/WebView2/Electron surface (${active.processName || active.title}).`,
      };
    }
  }

  for (const node of snapshot.uiTree) {
    if (
      CHROMIUM_WEBVIEW_PATTERN.test(node.frameworkId || '') ||
      CHROMIUM_WEBVIEW_PATTERN.test(node.className || '')
    ) {
      return {
        webviewDetected: true,
        cdpRecommended: true,
        matchedReason: `Detected WebView2/Chrome UIA node (${node.className || node.frameworkId}).`,
      };
    }
  }

  return { webviewDetected: false, cdpRecommended: false };
}

function formatElementId(index1Based: number): string {
  return `el_${String(index1Based).padStart(2, '0')}`;
}

export class UiCompiler {
  private lastCompiled: CompiledUiSnapshot | null = null;
  private readonly snapshotsById = new Map<string, CompiledUiSnapshot>();

  getLastCompiled(): CompiledUiSnapshot | null {
    return this.lastCompiled;
  }

  getSnapshotById(snapshotId: string): CompiledUiSnapshot | null {
    return this.snapshotsById.get(snapshotId) ?? null;
  }

  /**
   * Executes the Cheapest-First Observation Ladder:
   * 1) read_tree (Windows UI Automation)
   * 2) detect_webview (Chromium / Electron / WebView2 -> CDP routing hint)
   * 3) winrt_ocr (Windows.Media.Ocr when UI tree is sparse/empty or explicitly requested)
   * 4) screenshot strictly as last resort (and refused with VISION_DISABLED when noVision is active)
   */
  async compileUi(
    provider: ObservationProvider,
    options: {
      windowTitle?: string;
      forceOcr?: boolean;
      allowScreenshotFallback?: boolean;
      noVision?: boolean;
    } = {},
  ): Promise<CompiledUiSnapshot> {
    const ladderStepsUsed: ObservationTier[] = ['read_tree'];
    const visionDisabled = isVisionDisabled(Boolean(options.noVision));

    // Tier 1: Windows UI Automation tree (cheapest)
    const snapshot = await provider.getDesktopState({
      window_title: options.windowTitle,
      include_ui_tree: true,
      include_screenshot: false,
    });

    const sanitizedNodes = sanitizeUiNodesForPasswords(snapshot.uiTree);
    const windowNodes = sanitizedNodes.filter((n) => n.className !== 'TaskbarButton');

    // Tier 2: WebView2 / Electron / Chromium detection
    ladderStepsUsed.push('detect_webview');
    const webview = detectWebViewSurface(snapshot);

    // Tier 3: WinRT OCR if foreground window UI tree is sparse (< 3 elements) or explicitly forced
    let ocrBlocks: OcrTextBlock[] = [];
    if (options.forceOcr || windowNodes.length < 3) {
      ladderStepsUsed.push('winrt_ocr');
      ocrBlocks = await provider.runWinrtOcr(options.windowTitle ?? snapshot.activeWindow);
    }

    // Tier 4: Screenshot strictly as last resort if both UIA & OCR yielded nothing
    if (
      options.allowScreenshotFallback &&
      windowNodes.length === 0 &&
      ocrBlocks.length === 0
    ) {
      if (visionDisabled) {
        throw new Error(
          'VISION_DISABLED: Screenshot capture is disabled by NO_VISION setting or OMNIDESK_DISABLE_VISION=1.',
        );
      }
      ladderStepsUsed.push('screenshot');
      await provider.getDesktopState({
        window_title: options.windowTitle,
        include_ui_tree: false,
        include_screenshot: true,
      });
    }

    const snapshot_id = `snap_${crypto.randomUUID().slice(0, 8)}`;
    const elements: CompiledElement[] = [];

    // Add UIA controls first
    for (const node of sanitizedNodes) {
      const element_id = formatElementId(elements.length + 1);
      elements.push({
        element_id,
        snapshot_id,
        source: 'uia',
        rawName: node.name,
        name: wrapUntrustedScreenData(node.name),
        controlType: node.controlType,
        bounds: { ...node.bounds },
        value:
          node.value !== undefined
            ? node.isPassword
              ? node.value
              : wrapUntrustedScreenData(node.value)
            : undefined,
        isPassword: node.isPassword,
        enabled: node.enabled,
        focused: node.focused,
        actions: node.actions,
      });
    }

    // Fuse non-duplicate OCR labels into the same compiled element list
    for (const block of ocrBlocks) {
      const cleanText = block.text.trim();
      if (!cleanText) continue;

      const overlappingUia = elements.find(
        (el) =>
          el.rawName.toLowerCase() === cleanText.toLowerCase() ||
          (Math.abs(el.bounds.x - block.bounds.x) < 24 &&
            Math.abs(el.bounds.y - block.bounds.y) < 20),
      );

      if (overlappingUia) {
        overlappingUia.source = 'fused';
        continue;
      }

      const element_id = formatElementId(elements.length + 1);
      elements.push({
        element_id,
        snapshot_id,
        source: 'ocr',
        rawName: cleanText,
        name: wrapUntrustedScreenData(cleanText),
        controlType: 'OcrText',
        bounds: { ...block.bounds },
        enabled: true,
      });
    }

    const compiled: CompiledUiSnapshot = {
      snapshot_id,
      timestamp: new Date().toISOString(),
      environment: snapshot.environment,
      activeWindow: snapshot.activeWindow,
      activeWindowWrapped: wrapUntrustedScreenData(snapshot.activeWindow),
      ladderStepsUsed,
      webviewDetected: webview.webviewDetected,
      cdpRecommended: webview.cdpRecommended,
      visionDisabled,
      elements,
      ocrLines: ocrBlocks.map((b) => wrapUntrustedScreenData(b.text)),
      resolution: snapshot.resolution,
    };

    this.lastCompiled = compiled;
    this.snapshotsById.set(snapshot_id, compiled);
    if (this.snapshotsById.size > 15) {
      const oldestKey = this.snapshotsById.keys().next().value;
      if (oldestKey) this.snapshotsById.delete(oldestKey);
    }

    return compiled;
  }

  /**
   * Resolves a human-readable query (e.g. "Run Build Task", "Submit", "el_03")
   * against the compiled element table.
   */
  findElement(
    query: string,
    snapshot?: CompiledUiSnapshot | null,
  ): {
    matches: CompiledElement[];
    bestMatch: CompiledElement | null;
    snapshot_id: string | null;
  } {
    const target = snapshot ?? this.lastCompiled;
    if (!target) {
      return { matches: [], bestMatch: null, snapshot_id: null };
    }

    const q = query.trim().toLowerCase();
    if (!q) {
      return { matches: [], bestMatch: null, snapshot_id: target.snapshot_id };
    }

    const scored = target.elements
      .map((el) => {
        const id = el.element_id.toLowerCase();
        const name = el.rawName.toLowerCase();
        const role = el.controlType.toLowerCase();
        let score = 0;

        if (id === q) score = 100;
        else if (name === q) score = 95;
        else if (name.startsWith(q)) score = 80;
        else if (name.includes(q)) score = 65;
        else if (`${name} ${role}`.includes(q)) score = 50;
        else {
          const words = q.split(/\s+/).filter(Boolean);
          const hits = words.filter((w) => name.includes(w) || role.includes(w)).length;
          if (hits > 0) score = Math.round((hits / words.length) * 45);
        }

        return { el, score };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score);

    const matches = scored.map((s) => s.el);
    return {
      matches,
      bestMatch: matches[0] ?? null,
      snapshot_id: target.snapshot_id,
    };
  }

  /**
   * Reactive post-action verification: evaluates `expect` using the cheapest
   * available signal first (tool return -> active window title -> UI tree/DOM ->
   * OCR/screenshot last), returning `{ verified: false, status: 'DEVIATION', observed }`
   * whenever the UI did not obey.
   */
  async verifyExpectation(params: {
    expect: ExpectationSpec;
    provider: ObservationProvider;
    browserContext?: { url?: string; title?: string; domSnippet?: string };
    noVision?: boolean;
  }): Promise<VerificationOutcome> {
    const { expect, provider, browserContext } = params;
    const timestamp = new Date().toISOString();

    // 1. Check URL expectation directly from browser tool return (cheapest)
    if (expect.url_contains) {
      const actualUrl = browserContext?.url ?? '';
      const matched = actualUrl.toLowerCase().includes(expect.url_contains.toLowerCase());
      if (!matched) {
        return {
          verified: false,
          status: 'DEVIATION',
          checkedVia: 'tool_return',
          expected: expect,
          observed: {
            url: actualUrl,
            summary: `Expected URL containing "${expect.url_contains}", observed "${actualUrl || 'none'}".`,
          },
          timestamp,
        };
      }
      if (!expect.title_contains && !expect.element_visible && !expect.text_present) {
        return {
          verified: true,
          status: 'VERIFIED',
          checkedVia: 'tool_return',
          expected: expect,
          observed: {
            url: actualUrl,
            summary: `Verified URL contains "${expect.url_contains}".`,
          },
          timestamp,
        };
      }
    }

    // 2. Check Browser DOM / Title first if browser context provided
    if (browserContext && (expect.title_contains || expect.text_present)) {
      const titleOk =
        !expect.title_contains ||
        (browserContext.title ?? '').toLowerCase().includes(expect.title_contains.toLowerCase());
      const textOk =
        !expect.text_present ||
        (browserContext.domSnippet ?? '').toLowerCase().includes(expect.text_present.toLowerCase());

      if (titleOk && textOk && !expect.element_visible) {
        return {
          verified: true,
          status: 'VERIFIED',
          checkedVia: 'dom',
          expected: expect,
          observed: {
            url: browserContext.url,
            activeWindow: browserContext.title,
            matchedText: true,
            summary: 'Verified against Chrome CDP title and DOM text.',
          },
          timestamp,
        };
      }
      if (!titleOk || !textOk) {
        return {
          verified: false,
          status: 'DEVIATION',
          checkedVia: 'dom',
          expected: expect,
          observed: {
            url: browserContext.url,
            activeWindow: browserContext.title,
            matchedText: textOk,
            summary: !titleOk
              ? `Expected title containing "${expect.title_contains}", observed "${browserContext.title ?? ''}".`
              : `Expected DOM text containing "${expect.text_present}", not present in observed DOM.`,
          },
          timestamp,
        };
      }
    }

    // 3. Desktop cheapest-first verification: UIA tree -> OCR if needed
    const compiled = await this.compileUi(provider, {
      noVision: params.noVision,
      forceOcr: Boolean(expect.text_present),
    });

    if (expect.title_contains) {
      const matched = compiled.activeWindow
        .toLowerCase()
        .includes(expect.title_contains.toLowerCase());
      if (!matched) {
        return {
          verified: false,
          status: 'DEVIATION',
          checkedVia: 'window_title',
          expected: expect,
          observed: {
            activeWindow: compiled.activeWindow,
            summary: `Expected active window containing "${expect.title_contains}", observed "${compiled.activeWindow}".`,
          },
          timestamp,
        };
      }
    }

    if (expect.element_visible) {
      const found = this.findElement(expect.element_visible, compiled);
      if (!found.bestMatch) {
        return {
          verified: false,
          status: 'DEVIATION',
          checkedVia: 'ui_tree',
          expected: expect,
          observed: {
            activeWindow: compiled.activeWindow,
            summary: `Expected visible element "${expect.element_visible}", not found in ${compiled.elements.length} compiled elements.`,
          },
          timestamp,
        };
      }
    }

    if (expect.text_present) {
      const needle = expect.text_present.toLowerCase();
      const inElements = compiled.elements.some(
        (el) =>
          el.rawName.toLowerCase().includes(needle) ||
          (!el.isPassword && (el.value ?? '').toLowerCase().includes(needle)),
      );
      const inOcr = compiled.ocrLines.some((line) => line.toLowerCase().includes(needle));
      if (!inElements && !inOcr) {
        return {
          verified: false,
          status: 'DEVIATION',
          checkedVia: compiled.ladderStepsUsed.includes('winrt_ocr') ? 'ocr' : 'ui_tree',
          expected: expect,
          observed: {
            activeWindow: compiled.activeWindow,
            matchedText: false,
            summary: `Expected screen text "${expect.text_present}" not detected in UIA tree or WinRT OCR.`,
          },
          timestamp,
        };
      }
    }

    return {
      verified: true,
      status: 'VERIFIED',
      checkedVia: expect.text_present ? 'ocr' : expect.element_visible ? 'ui_tree' : 'window_title',
      expected: expect,
      observed: {
        activeWindow: compiled.activeWindow,
        matchedElement: expect.element_visible,
        matchedText: Boolean(expect.text_present) || undefined,
        summary: `Verified expectation on "${compiled.activeWindow}" via ${compiled.ladderStepsUsed.join(' -> ')}.`,
      },
      timestamp,
    };
  }
}
