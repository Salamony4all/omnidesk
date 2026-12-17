import { GoogleGenAI } from '@google/genai';
import type { DesktopSnapshot, ProviderId, WorkerSettings } from '../../shared/types.ts';
import { PROVIDER_CATALOG, type ProviderStore } from '../core/provider-store.ts';
import { validateExternalOpenAiUrl, validateOllamaUrl } from '../api/providers.ts';

export interface WorkerPromptInput {
  prompt: string;
  systemInstruction: string;
  settings: WorkerSettings;
  providerStore?: ProviderStore;
  snapshot?: DesktopSnapshot | null;
}

export interface WorkerResponse {
  text: string;
  providerUsed: string;
  modelUsed: string;
  tierUsed?: string;
  fallbackUsed?: boolean;
}

function isRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /\b429\b|rate.?limit|quota|resource.?exhausted/i.test(msg);
}

export class WorkerBrain {
  async generateText(input: WorkerPromptInput): Promise<WorkerResponse> {
    if (input.providerStore) {
      const pub = input.providerStore.getPublicState();
      const activeProvider = pub.activeProvider;
      const entry = pub.providers[activeProvider];
      const activeModel = entry.selectedModel || input.settings.geminiModel || 'gemini-4-hydrogen';

      switch (activeProvider) {
        case 'google':
          return this.callGoogleWithTierFallback(input, activeModel);
        case 'anthropic':
          return this.callAnthropic(input, activeModel);
        case 'openrouter':
        case 'nvidia':
        case 'openai':
          return this.callOpenAiStyleProvider(
            input,
            activeProvider,
            entry.baseUrl,
            activeModel,
          );
        case 'ollama':
          return this.callOllama(input, entry.baseUrl, activeModel);
      }
    }

    // Legacy fallback if called without ProviderStore
    if (input.settings.provider === 'gemini') {
      return this.callGoogleWithTierFallback(
        input,
        input.settings.geminiModel || 'gemini-4-hydrogen',
      );
    }
    if (input.settings.provider === 'openai-compatible') {
      return this.callOpenAiStyleProvider(
        input,
        'openai',
        input.settings.openaiBaseUrl,
        input.settings.openaiModel || 'gpt-4.1-mini',
      );
    }
    return this.callOllama(
      input,
      input.settings.ollamaBaseUrl,
      input.settings.ollamaModel || 'qwen3-vl',
    );
  }

  private async callGoogleWithTierFallback(
    input: WorkerPromptInput,
    model: string,
  ): Promise<WorkerResponse> {
    const candidates = input.providerStore
      ? input.providerStore.resolveExecutionKeys('google')
      : process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
        ? [{ slot: 'free' as const, key: process.env.GEMINI_API_KEY }]
        : [];

    if (candidates.length === 0) {
      throw new Error(
        'No Google AI API key configured. Add a Free or Billed Tier key under Worker & Settings (or set GEMINI_API_KEY in .env), or use slash commands (/compile, /inspect, /server, /cdp) and Direct Host Control which require zero worker API key.',
      );
    }

    let lastErr: unknown = null;
    for (let i = 0; i < candidates.length; i += 1) {
      const candidate = candidates[i];
      try {
        const ai = new GoogleGenAI({
          apiKey: candidate.key,
          httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
        });

        const contentBlocks: Array<Record<string, unknown>> = [];
        if (
          input.snapshot?.screenshotDataUrl &&
          input.snapshot.screenshotDataUrl.startsWith('data:image/jpeg;base64,')
        ) {
          contentBlocks.push({
            type: 'image',
            mime_type: 'image/jpeg',
            data: input.snapshot.screenshotDataUrl.replace('data:image/jpeg;base64,', ''),
          });
        }
        contentBlocks.push({ type: 'text', text: input.prompt });

        const interaction = await ai.interactions.create({
          model: model || 'gemini-4-hydrogen',
          input: contentBlocks as any,
          system_instruction: input.systemInstruction,
          store: false,
        });

        const text =
          interaction.output_text?.trim() ||
          'Completed worker reasoning turn without additional text output.';

        return {
          text,
          providerUsed: 'google',
          modelUsed: model,
          tierUsed: candidate.slot,
          fallbackUsed: i > 0,
        };
      } catch (err) {
        lastErr = err;
        if (i < candidates.length - 1 && isRateLimitError(err)) {
          continue;
        }
        throw err;
      }
    }

    throw lastErr instanceof Error ? lastErr : new Error('Google AI request failed.');
  }

  private async callAnthropic(
    input: WorkerPromptInput,
    model: string,
  ): Promise<WorkerResponse> {
    const candidates = input.providerStore
      ? input.providerStore.resolveExecutionKeys('anthropic')
      : [];

    if (candidates.length === 0) {
      throw new Error(
        'No Anthropic Claude API key configured. Add your key in Worker & Settings -> Anthropic Claude.',
      );
    }

    let lastErr: unknown = null;
    for (let i = 0; i < candidates.length; i += 1) {
      const candidate = candidates[i];
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': candidate.key,
          'anthropic-version': '2026-10-21',
        },
        body: JSON.stringify({
          model: model || 'claude-sonnet-4-6',
          max_tokens: 1024,
          system: input.systemInstruction,
          messages: [{ role: 'user', content: input.prompt }],
        }),
      });

      if (res.ok) {
        const data = (await res.json()) as {
          content?: Array<{ type?: string; text?: string }>;
        };
        const text =
          data.content
            ?.filter((c) => c.type === 'text' && typeof c.text === 'string')
            .map((c) => c.text)
            .join('\n')
            .trim() || 'No response text returned.';
        return {
          text,
          providerUsed: 'anthropic',
          modelUsed: model,
          tierUsed: candidate.slot,
          fallbackUsed: i > 0,
        };
      }

      const body = await res.text().catch(() => '');
      lastErr = new Error(`Anthropic returned ${res.status}: ${body.slice(0, 220)}`);
      if (res.status === 429 && i < candidates.length - 1) continue;
      throw lastErr;
    }

    throw lastErr instanceof Error ? lastErr : new Error('Anthropic request failed.');
  }

  private async callOpenAiStyleProvider(
    input: WorkerPromptInput,
    provider: Extract<ProviderId, 'openrouter' | 'nvidia' | 'openai'>,
    rawBaseUrl: string,
    model: string,
  ): Promise<WorkerResponse> {
    const candidates = input.providerStore
      ? input.providerStore.resolveExecutionKeys(provider)
      : process.env.OPENAI_API_KEY
        ? [{ slot: 'primary' as const, key: process.env.OPENAI_API_KEY }]
        : [];

    if (candidates.length === 0) {
      throw new Error(
        `No API key configured for ${PROVIDER_CATALOG[provider].name}. Add your key under Worker & Settings.`,
      );
    }

    const baseUrl =
      provider === 'openrouter'
        ? 'https://openrouter.ai/api/v1'
        : provider === 'nvidia'
          ? 'https://integrate.api.nvidia.com/v1'
          : validateExternalOpenAiUrl(rawBaseUrl || PROVIDER_CATALOG.openai.defaultBaseUrl);

    let lastErr: unknown = null;
    for (let i = 0; i < candidates.length; i += 1) {
      const candidate = candidates[i];
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${candidate.key}`,
        },
        body: JSON.stringify({
          model: model || 'gpt-4.1-mini',
          messages: [
            { role: 'system', content: input.systemInstruction },
            { role: 'user', content: input.prompt },
          ],
        }),
      });

      if (res.ok) {
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const text = data.choices?.[0]?.message?.content?.trim() || 'No response text returned.';
        return {
          text,
          providerUsed: provider,
          modelUsed: model,
          tierUsed: candidate.slot,
          fallbackUsed: i > 0,
        };
      }

      const body = await res.text().catch(() => '');
      lastErr = new Error(
        `${PROVIDER_CATALOG[provider].name} returned ${res.status}: ${body.slice(0, 220)}`,
      );
      if (res.status === 429 && i < candidates.length - 1) continue;
      throw lastErr;
    }

    throw lastErr instanceof Error ? lastErr : new Error('Provider request failed.');
  }

  private async callOllama(
    input: WorkerPromptInput,
    rawBaseUrl: string,
    model: string,
  ): Promise<WorkerResponse> {
    const baseUrl = validateOllamaUrl(rawBaseUrl || 'http://127.0.0.1:11434');
    const selectedModel = model || 'qwen3-vl:8b';

    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: selectedModel,
        stream: false,
        messages: [
          { role: 'system', content: input.systemInstruction },
          { role: 'user', content: input.prompt },
        ],
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Ollama returned ${res.status}: ${body.slice(0, 240)}`);
    }

    const data = (await res.json()) as { message?: { content?: string } };
    return {
      text: data.message?.content?.trim() || 'Ollama completed with empty output.',
      providerUsed: 'ollama',
      modelUsed: selectedModel,
      tierUsed: 'local',
    };
  }
}
