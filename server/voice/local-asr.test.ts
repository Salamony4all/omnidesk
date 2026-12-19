import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalAsrManager, LOCAL_ASR_CATALOG, cleanWhisperOutput } from './local-asr.ts';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'omnidesk-local-asr-test-'));
}

function makeStreamingFetch(chunks: Uint8Array[], delayMs = 0): typeof fetch {
  const totalBytes = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  return (async (_input, init) => {
    const signal = init?.signal;
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        for (const chunk of chunks) {
          if (signal?.aborted) {
            controller.error(new DOMException('Aborted', 'AbortError'));
            return;
          }
          if (delayMs > 0) {
            await new Promise((r) => setTimeout(r, delayMs));
          }
          if (signal?.aborted) {
            controller.error(new DOMException('Aborted', 'AbortError'));
            return;
          }
          controller.enqueue(chunk);
        }
        controller.close();
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { 'content-length': String(totalBytes) },
    });
  }) as typeof fetch;
}

test('LocalAsrManager exposes curated catalog and rejects non-allowlisted model IDs', () => {
  const dir = makeTempDir();
  try {
    const mgr = new LocalAsrManager({
      dataDir: dir,
      nativeEngineDetector: async () => null,
    });
    const state = mgr.getState();
    assert.equal(state.models.length, LOCAL_ASR_CATALOG.length);
    assert.ok(state.models.every((m) => m.status === 'not_installed'));
    assert.throws(() => mgr.selectModel('../evil'), /Unknown Local ASR model/);
    assert.throws(() => mgr.deleteModel('https://evil.example/model.bin'), /Unknown Local ASR model/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('LocalAsrManager downloads model with progress, persists on disk, transcribes, and deletes cleanly', async () => {
  const dir = makeTempDir();
  try {
    const progressEvents: number[] = [];
    const chunkA = new Uint8Array(1024).fill(1);
    const chunkB = new Uint8Array(1024).fill(2);

    const mgr = new LocalAsrManager({
      dataDir: dir,
      minModelBytes: 1024,
      fetcher: makeStreamingFetch([chunkA, chunkB]),
      nativeEngineDetector: async () => '/usr/bin/whisper-cli',
      transcribeRunner: async ({ modelPath, wavPath }) => {
        assert.ok(fs.existsSync(modelPath));
        assert.ok(fs.existsSync(wavPath));
        return '[00:00.000 --> 00:02.100] Open Notepad and type hello\n[BLANK_AUDIO]\n';
      },
    });

    mgr.on('state', (s) => {
      const m = s.models.find((x: { id: string }) => x.id === 'whisper-tiny-en');
      if (m) progressEvents.push(m.progressPercent);
    });

    const afterDownload = await mgr.downloadModel('whisper-tiny-en');
    const tiny = afterDownload.models.find((m) => m.id === 'whisper-tiny-en');
    assert.equal(tiny?.status, 'installed');
    assert.equal(tiny?.progressPercent, 100);
    assert.equal(tiny?.bytesDownloaded, 2048);
    assert.ok(tiny?.localPath && fs.existsSync(tiny.localPath));
    assert.ok(progressEvents.includes(100));

    // Fresh instance detects the installed file from disk
    const reloaded = new LocalAsrManager({
      dataDir: dir,
      minModelBytes: 1024,
      nativeEngineDetector: async () => '/usr/bin/whisper-cli',
    });
    assert.equal(
      reloaded.getState().models.find((m) => m.id === 'whisper-tiny-en')?.status,
      'installed',
    );

    // Transcribe valid WAV payload
    const fakeWav = Buffer.alloc(128, 0);
    fakeWav.write('RIFF', 0);
    const transcribed = await mgr.transcribeWavBase64({
      audioBase64: fakeWav.toString('base64'),
      modelId: 'whisper-tiny-en',
    });
    assert.equal(transcribed.ok, true);
    assert.equal(transcribed.text, 'Open Notepad and type hello');

    // Delete removes file and resets status
    const afterDelete = mgr.deleteModel('whisper-tiny-en');
    const tinyAfter = afterDelete.models.find((m) => m.id === 'whisper-tiny-en');
    assert.equal(tinyAfter?.status, 'not_installed');
    assert.equal(fs.existsSync(tiny!.localPath!), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('LocalAsrManager cancels in-flight download and removes partial file', async () => {
  const dir = makeTempDir();
  try {
    const chunks = Array.from({ length: 10 }, () => new Uint8Array(512).fill(7));
    const mgr = new LocalAsrManager({
      dataDir: dir,
      minModelBytes: 256,
      fetcher: makeStreamingFetch(chunks, 15),
      nativeEngineDetector: async () => null,
    });

    const downloadPromise = mgr.downloadModel('whisper-base-en');
    await new Promise((r) => setTimeout(r, 25));
    mgr.cancelDownload();
    const afterCancel = await downloadPromise;
    const base = afterCancel.models.find((m) => m.id === 'whisper-base-en');
    assert.equal(base?.status, 'not_installed');
    assert.equal(afterCancel.activeDownloadId, null);

    const files = fs.readdirSync(afterCancel.modelsDir);
    assert.equal(files.length, 0, 'Partial .part file must be cleaned up on cancel');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('cleanWhisperOutput strips timestamps and BLANK_AUDIO markers cleanly', () => {
  const cleaned = cleanWhisperOutput(
    '[00:00.000 --> 00:01.500] Click the submit button\n[BLANK_AUDIO]\n[00:01.500 --> 00:03.000]   then wait  ',
  );
  assert.equal(cleaned, 'Click the submit button then wait');
});
