import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type {
  LocalAsrModelId,
  LocalAsrModelInfo,
  LocalAsrModelStatus,
  LocalAsrState,
} from '../../shared/types.ts';
import { ensureDataDir, safeResolveInside, sanitizeChildEnv } from '../core/env-sanitizer.ts';

const execFileAsync = promisify(execFile);

export interface LocalAsrCatalogEntry {
  id: LocalAsrModelId;
  name: string;
  language: string;
  sizeMb: number;
  filename: string;
  downloadUrl: string;
  maxBytes: number;
  description: string;
}

/**
 * Curated, allowlisted post-install ASR models (zero bytes bundled in installer).
 * Only URLs in this hardcoded allowlist can ever be fetched.
 */
export const LOCAL_ASR_CATALOG: readonly LocalAsrCatalogEntry[] = [
  {
    id: 'whisper-tiny-en',
    name: 'Whisper Tiny (English)',
    language: 'English',
    sizeMb: 32,
    filename: 'ggml-tiny.en-q5_1.bin',
    downloadUrl:
      'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.en-q5_1.bin',
    maxBytes: 64 * 1024 * 1024,
    description: 'Fastest quantized English voice model (~32 MB). Ideal for short desktop commands.',
  },
  {
    id: 'whisper-base-en',
    name: 'Whisper Base (English)',
    language: 'English',
    sizeMb: 60,
    filename: 'ggml-base.en-q5_1.bin',
    downloadUrl:
      'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en-q5_1.bin',
    maxBytes: 120 * 1024 * 1024,
    description: 'Higher accuracy English model (~60 MB) for longer instructions and technical terms.',
  },
  {
    id: 'whisper-tiny-multi',
    name: 'Whisper Tiny (Multilingual)',
    language: 'Multilingual',
    sizeMb: 32,
    filename: 'ggml-tiny-q5_1.bin',
    downloadUrl:
      'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny-q5_1.bin',
    maxBytes: 64 * 1024 * 1024,
    description: 'Compact multilingual model (~32 MB) supporting English, Arabic, and 90+ languages.',
  },
] as const;

const MAX_AUDIO_BYTES = 5 * 1024 * 1024; // 5 MB cap (~2.5 minutes of 16kHz mono PCM16 WAV)
const MIN_DEFAULT_MODEL_BYTES = 1024;

export interface LocalAsrTranscribeResult {
  ok: boolean;
  text?: string;
  modelId: LocalAsrModelId;
  engine?: string;
  fallbackRecommended?: boolean;
  error?: string;
}

export interface LocalAsrManagerOptions {
  dataDir?: string;
  selectedModelId?: LocalAsrModelId;
  fetcher?: typeof fetch;
  minModelBytes?: number;
  transcribeRunner?: (args: {
    binary: string;
    modelPath: string;
    wavPath: string;
  }) => Promise<string>;
  nativeEngineDetector?: () => Promise<string | null>;
}

function getCatalogEntry(modelId: string): LocalAsrCatalogEntry {
  const found = LOCAL_ASR_CATALOG.find((entry) => entry.id === modelId);
  if (!found) {
    throw new Error(`Unknown Local ASR model "${modelId}".`);
  }
  return found;
}

function isExecutableBinary(candidate: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      candidate,
      ['--help'],
      { timeout: 2500, windowsHide: true, env: sanitizeChildEnv() },
      (err) => {
        if (!err) {
          resolve(candidate);
          return;
        }
        // Many CLI binaries exit non-zero on --help; ENOENT/EACCES means not installed
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'ENOENT' || code === 'EACCES') {
          resolve(null);
          return;
        }
        resolve(candidate);
      },
    );
  });
}

async function detectLocalWhisperBinary(): Promise<string | null> {
  const candidates: string[] = [];
  if (process.env.OMNIDESK_WHISPER_BIN) {
    candidates.push(process.env.OMNIDESK_WHISPER_BIN);
  }
  if (process.platform === 'win32') {
    candidates.push('whisper-cli.exe', 'whisper-cpp.exe', 'whisper.exe');
  } else {
    candidates.push('whisper-cli', 'whisper-cpp', 'whisper');
  }
  for (const candidate of candidates) {
    const ok = await isExecutableBinary(candidate);
    if (ok) return ok;
  }
  return null;
}

export function cleanWhisperOutput(raw: string): string {
  return raw
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^\[[0-9:.]+\s*-->\s*[0-9:.]+\]\s*/g, '')
        .replace(/^\s*\[BLANK_AUDIO\]\s*$/gi, '')
        .trim(),
    )
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function closeWriteStream(writer: fs.WriteStream, abort: boolean): Promise<void> {
  if (writer.closed) return;
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const done = (err?: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err && !abort) reject(err);
      else resolve();
    };
    const timer = setTimeout(() => done(), 2000);
    timer.unref?.();
    writer.once('close', () => done());
    writer.once('error', (err) => done(err));
    try {
      if (abort) {
        writer.destroy();
      } else {
        writer.end();
      }
    } catch (err) {
      done(err);
    }
  });
}

async function unlinkWithRetry(filePath: string, retries = 6): Promise<void> {
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') return;
      if (attempt < retries && (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES')) {
        await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
        continue;
      }
      return;
    }
  }
}

export class LocalAsrManager extends EventEmitter {
  private readonly modelsDir: string;
  private readonly fetcher: typeof fetch;
  private readonly minModelBytes: number;
  private readonly transcribeRunner?: LocalAsrManagerOptions['transcribeRunner'];
  private readonly nativeEngineDetector: () => Promise<string | null>;

  private selectedModelId: LocalAsrModelId;
  private activeDownloadId: LocalAsrModelId | null = null;
  private activeAbort: AbortController | null = null;
  private nativeEngineBinary: string | null = null;
  private nativeEngineChecked = false;
  private modelStates = new Map<LocalAsrModelId, LocalAsrModelInfo>();
  private updatedAt = new Date().toISOString();

  constructor(options: LocalAsrManagerOptions = {}) {
    super();
    const rootDir = ensureDataDir(options.dataDir);
    this.modelsDir = safeResolveInside(rootDir, 'asr-models');
    fs.mkdirSync(this.modelsDir, { recursive: true });
    this.fetcher = options.fetcher ?? fetch;
    this.minModelBytes = options.minModelBytes ?? MIN_DEFAULT_MODEL_BYTES;
    this.transcribeRunner = options.transcribeRunner;
    this.nativeEngineDetector = options.nativeEngineDetector ?? detectLocalWhisperBinary;
    this.selectedModelId = LOCAL_ASR_CATALOG.some((e) => e.id === options.selectedModelId)
      ? (options.selectedModelId as LocalAsrModelId)
      : 'whisper-tiny-en';

    this.refreshFromDisk();
    void this.ensureEngineDetected();
  }

  private resolveModelPath(entry: LocalAsrCatalogEntry): string {
    return safeResolveInside(this.modelsDir, entry.filename);
  }

  private resolvePartPath(entry: LocalAsrCatalogEntry): string {
    return safeResolveInside(this.modelsDir, `${entry.filename}.part`);
  }

  refreshFromDisk(): void {
    for (const entry of LOCAL_ASR_CATALOG) {
      const targetPath = this.resolveModelPath(entry);
      const existing = this.modelStates.get(entry.id);
      if (existing?.status === 'downloading') continue;

      let installed = false;
      let fileSize = 0;
      try {
        if (fs.existsSync(targetPath)) {
          const stat = fs.statSync(targetPath);
          if (stat.isFile() && stat.size >= this.minModelBytes) {
            installed = true;
            fileSize = stat.size;
          }
        }
      } catch {
        installed = false;
      }

      const status: LocalAsrModelStatus = installed ? 'installed' : 'not_installed';
      this.modelStates.set(entry.id, {
        id: entry.id,
        name: entry.name,
        language: entry.language,
        sizeMb: entry.sizeMb,
        description: entry.description,
        status,
        progressPercent: installed ? 100 : 0,
        bytesDownloaded: installed ? fileSize : 0,
        totalBytes: installed ? fileSize : entry.sizeMb * 1024 * 1024,
        ...(installed ? { localPath: targetPath } : {}),
        error: null,
      });
    }
    this.updatedAt = new Date().toISOString();
  }

  async ensureEngineDetected(): Promise<string | null> {
    if (!this.nativeEngineChecked) {
      this.nativeEngineChecked = true;
      try {
        const prev = this.nativeEngineBinary;
        this.nativeEngineBinary = await this.nativeEngineDetector();
        if (prev !== this.nativeEngineBinary) {
          this.emitState();
        }
      } catch {
        this.nativeEngineBinary = null;
      }
    }
    return this.nativeEngineBinary;
  }

  getState(): LocalAsrState {
    return {
      modelsDir: this.modelsDir,
      selectedModelId: this.selectedModelId,
      activeDownloadId: this.activeDownloadId,
      nativeEngineAvailable: Boolean(this.nativeEngineBinary),
      nativeEngineBinary: this.nativeEngineBinary,
      models: LOCAL_ASR_CATALOG.map((entry) => {
        const info = this.modelStates.get(entry.id);
        return info
          ? { ...info }
          : {
              id: entry.id,
              name: entry.name,
              language: entry.language,
              sizeMb: entry.sizeMb,
              description: entry.description,
              status: 'not_installed',
              progressPercent: 0,
              bytesDownloaded: 0,
              totalBytes: entry.sizeMb * 1024 * 1024,
              error: null,
            };
      }),
      updatedAt: this.updatedAt,
    };
  }

  selectModel(modelId: string): LocalAsrState {
    const entry = getCatalogEntry(modelId);
    this.selectedModelId = entry.id;
    this.emitState();
    return this.getState();
  }

  private emitState(): void {
    this.updatedAt = new Date().toISOString();
    this.emit('state', this.getState());
  }

  async downloadModel(modelId: string): Promise<LocalAsrState> {
    const entry = getCatalogEntry(modelId);
    if (this.activeDownloadId) {
      if (this.activeDownloadId === entry.id) {
        return this.getState();
      }
      throw new Error(
        `Another Local ASR model (${this.activeDownloadId}) is already downloading. Cancel it first.`,
      );
    }

    const finalPath = this.resolveModelPath(entry);
    const partPath = this.resolvePartPath(entry);
    const controller = new AbortController();
    this.activeDownloadId = entry.id;
    this.activeAbort = controller;

    this.modelStates.set(entry.id, {
      id: entry.id,
      name: entry.name,
      language: entry.language,
      sizeMb: entry.sizeMb,
      description: entry.description,
      status: 'downloading',
      progressPercent: 0,
      bytesDownloaded: 0,
      totalBytes: entry.sizeMb * 1024 * 1024,
      error: null,
    });
    this.emitState();

    let writer: fs.WriteStream | null = null;
    try {
      const response = await this.fetcher(entry.downloadUrl, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'OmniDesk-MCP-LocalASR',
        },
      });
      if (!response.ok || !response.body) {
        throw new Error(`Model download failed with HTTP ${response.status}.`);
      }

      const headerLen = Number(response.headers.get('content-length') || '0');
      const totalBytes =
        Number.isFinite(headerLen) && headerLen > 0
          ? headerLen
          : entry.sizeMb * 1024 * 1024;
      if (headerLen > entry.maxBytes) {
        throw new Error(`Model archive exceeds allowed size cap (${entry.maxBytes} bytes).`);
      }

      fs.mkdirSync(this.modelsDir, { recursive: true });
      writer = fs.createWriteStream(partPath);
      let reader: ReadableStreamDefaultReader<Uint8Array> | null = response.body.getReader();
      let bytesDownloaded = 0;
      let lastEmitAt = 0;
      let lastEmitPercent = -1;

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;

          bytesDownloaded += value.byteLength;
          if (bytesDownloaded > entry.maxBytes) {
            throw new Error(`Downloaded payload exceeded size cap (${entry.maxBytes} bytes).`);
          }

          if (!writer.write(Buffer.from(value))) {
            await new Promise<void>((resolve) => writer!.once('drain', resolve));
          }

          const now = Date.now();
          const percent = Math.min(99, Math.round((bytesDownloaded / Math.max(totalBytes, 1)) * 100));
          if (now - lastEmitAt >= 150 || percent >= lastEmitPercent + 3) {
            lastEmitAt = now;
            lastEmitPercent = percent;
            this.modelStates.set(entry.id, {
              id: entry.id,
              name: entry.name,
              language: entry.language,
              sizeMb: entry.sizeMb,
              description: entry.description,
              status: 'downloading',
              progressPercent: percent,
              bytesDownloaded,
              totalBytes,
              error: null,
            });
            this.emitState();
          }
        }
      } finally {
        if (reader) {
          await reader.cancel().catch(() => {});
          reader = null;
        }
      }

      await closeWriteStream(writer, false);
      writer = null;

      if (bytesDownloaded < this.minModelBytes) {
        throw new Error('Downloaded model file was incomplete or empty.');
      }

      fs.renameSync(partPath, finalPath);
      this.selectedModelId = entry.id;
      this.modelStates.set(entry.id, {
        id: entry.id,
        name: entry.name,
        language: entry.language,
        sizeMb: entry.sizeMb,
        description: entry.description,
        status: 'installed',
        progressPercent: 100,
        bytesDownloaded,
        totalBytes: bytesDownloaded,
        localPath: finalPath,
        error: null,
      });
      this.activeDownloadId = null;
      this.activeAbort = null;
      this.emitState();
      return this.getState();
    } catch (err) {
      if (writer) {
        await closeWriteStream(writer, true);
        writer = null;
      }
      await unlinkWithRetry(partPath);
      const aborted = controller.signal.aborted;
      const message = aborted
        ? null
        : err instanceof Error
          ? err.message
          : 'Local ASR download failed.';

      this.activeDownloadId = null;
      this.activeAbort = null;
      this.modelStates.set(entry.id, {
        id: entry.id,
        name: entry.name,
        language: entry.language,
        sizeMb: entry.sizeMb,
        description: entry.description,
        status: aborted ? 'not_installed' : 'error',
        progressPercent: 0,
        bytesDownloaded: 0,
        totalBytes: entry.sizeMb * 1024 * 1024,
        error: message,
      });
      this.emitState();
      if (!aborted) {
        throw err instanceof Error ? err : new Error(message || 'Local ASR download failed.');
      }
      return this.getState();
    }
  }

  cancelDownload(): LocalAsrState {
    if (this.activeAbort) {
      this.activeAbort.abort();
    }
    return this.getState();
  }

  deleteModel(modelId: string): LocalAsrState {
    const entry = getCatalogEntry(modelId);
    if (this.activeDownloadId === entry.id) {
      this.cancelDownload();
    }
    const finalPath = this.resolveModelPath(entry);
    const partPath = this.resolvePartPath(entry);
    for (const p of [finalPath, partPath]) {
      try {
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {
        // ignore cleanup errors
      }
    }
    this.modelStates.set(entry.id, {
      id: entry.id,
      name: entry.name,
      language: entry.language,
      sizeMb: entry.sizeMb,
      description: entry.description,
      status: 'not_installed',
      progressPercent: 0,
      bytesDownloaded: 0,
      totalBytes: entry.sizeMb * 1024 * 1024,
      error: null,
    });
    this.emitState();
    return this.getState();
  }

  async transcribeWavBase64(params: {
    audioBase64: string;
    modelId?: string;
  }): Promise<LocalAsrTranscribeResult> {
    const targetId = (params.modelId || this.selectedModelId) as LocalAsrModelId;
    const entry = getCatalogEntry(targetId);

    if (!params.audioBase64 || typeof params.audioBase64 !== 'string') {
      return { ok: false, modelId: entry.id, error: 'Missing audioBase64 payload.' };
    }

    const cleanedBase64 = params.audioBase64.replace(/^data:audio\/[^;]+;base64,/i, '').trim();
    const audioBuffer = Buffer.from(cleanedBase64, 'base64');
    if (audioBuffer.byteLength < 44) {
      return { ok: false, modelId: entry.id, error: 'Audio clip is too short to transcribe.' };
    }
    if (audioBuffer.byteLength > MAX_AUDIO_BYTES) {
      return {
        ok: false,
        modelId: entry.id,
        error: `Audio clip exceeds the ${Math.round(MAX_AUDIO_BYTES / (1024 * 1024))} MB safety limit.`,
      };
    }

    const modelPath = this.resolveModelPath(entry);
    if (!fs.existsSync(modelPath)) {
      return {
        ok: false,
        modelId: entry.id,
        fallbackRecommended: true,
        error: `Local ASR model "${entry.name}" is not downloaded yet. Download it in Settings -> Voice.`,
      };
    }

    const binary = await this.ensureEngineDetected();
    if (!binary && !this.transcribeRunner) {
      return {
        ok: false,
        modelId: entry.id,
        fallbackRecommended: true,
        error:
          'Local whisper-cli binary was not detected on PATH. Using browser speech recognition fallback (install whisper.cpp CLI or set OMNIDESK_WHISPER_BIN for fully offline decoding).',
      };
    }

    const tempWavPath = path.join(os.tmpdir(), `omnidesk-asr-${crypto.randomUUID()}.wav`);
    try {
      fs.writeFileSync(tempWavPath, audioBuffer);
      const rawOutput = this.transcribeRunner
        ? await this.transcribeRunner({
            binary: binary || 'custom-runner',
            modelPath,
            wavPath: tempWavPath,
          })
        : (
            await execFileAsync(
              binary!,
              ['-m', modelPath, '-f', tempWavPath, '-nt', '--no-prints'],
              {
                timeout: 30_000,
                windowsHide: true,
                maxBuffer: 2 * 1024 * 1024,
                env: sanitizeChildEnv(),
              },
            )
          ).stdout;

      const text = cleanWhisperOutput(rawOutput);
      return {
        ok: true,
        text,
        modelId: entry.id,
        engine: binary || 'custom-runner',
      };
    } catch (err) {
      return {
        ok: false,
        modelId: entry.id,
        fallbackRecommended: true,
        error: err instanceof Error ? err.message : 'Local transcription failed.',
      };
    } finally {
      try {
        if (fs.existsSync(tempWavPath)) fs.unlinkSync(tempWavPath);
      } catch {
        // ignore temp cleanup errors
      }
    }
  }
}
