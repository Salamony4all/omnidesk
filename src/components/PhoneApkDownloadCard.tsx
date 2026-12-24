import { useEffect, useState } from 'react';
import { Check, Copy, Download, QrCode, Smartphone } from 'lucide-react';
import QRCode from 'qrcode';
import {
  PHONE_APK_RELEASE_FILENAME,
  PHONE_APK_RELEASE_URL,
} from '../../shared/phone-apk.ts';

const PHONE_APK_VERSION =
  PHONE_APK_RELEASE_FILENAME.match(/OmniDeskPhone-(.+)-omni-release\.apk/)?.[1] ?? '';

export function PhoneApkDownloadCard() {
  const [qrSvg, setQrSvg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void QRCode.toString(PHONE_APK_RELEASE_URL, {
      type: 'svg',
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 220,
      color: {
        dark: '#09090B',
        light: '#FFFFFF',
      },
    })
      .then((svg) => {
        if (!cancelled) setQrSvg(svg);
      })
      .catch(() => {
        if (!cancelled) setQrSvg(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(PHONE_APK_RELEASE_URL);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div
      data-testid="phone-apk-download-card"
      className="p-4 rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111114] space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-zinc-100 text-zinc-600 dark:bg-white/[0.06] dark:text-zinc-300 flex items-center justify-center shrink-0 mt-0.5">
            <Smartphone className="w-4 h-4" />
          </div>
          <div className="min-w-0 space-y-0.5">
            <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              Android Phone App
            </div>
            <p className="text-xs text-zinc-500 leading-relaxed">
              1. Install OmniDesk Phone {PHONE_APK_VERSION}. Scan the QR with the phone camera
              to download the same release APK.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
          <a
            data-testid="phone-apk-download-link"
            href={PHONE_APK_RELEASE_URL}
            download={PHONE_APK_RELEASE_FILENAME}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 text-xs font-medium hover:bg-zinc-800 dark:hover:bg-white transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            Download APK
          </a>
          <button
            type="button"
            data-testid="phone-apk-copy-link"
            onClick={() => void copyUrl()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-white/[0.1] text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-white/[0.05] transition-colors"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                Copied URL
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                Copy Link
              </>
            )}
          </button>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center gap-4">
        <div className="p-3 rounded-xl bg-white border border-zinc-200 shadow-xs self-start">
          {qrSvg ? (
            <img
              data-testid="phone-apk-qr"
              data-apk-url={PHONE_APK_RELEASE_URL}
              src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvg)}`}
              alt="Scan QR code with your phone camera to download the OmniDesk Phone APK"
              className="w-40 h-40 block"
            />
          ) : (
            <div
              data-testid="phone-apk-qr-pending"
              className="w-40 h-40 rounded-lg border border-dashed border-zinc-200 flex flex-col items-center justify-center gap-2 text-[11px] text-zinc-500"
            >
              <QrCode className="w-5 h-5" />
              Preparing QR
            </div>
          )}
        </div>
        <div className="min-w-0 space-y-1.5">
          <div className="text-[11px] text-zinc-500">Scan to download the release APK</div>
          <a
            href={PHONE_APK_RELEASE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="block font-mono text-[11px] text-zinc-800 dark:text-zinc-200 break-all hover:underline"
          >
            {PHONE_APK_RELEASE_URL}
          </a>
          <p className="text-[11px] text-zinc-500 leading-relaxed">
            File: <span className="font-mono">{PHONE_APK_RELEASE_FILENAME}</span>. If Android
            asks, allow installs from the browser that opened the APK.
          </p>
        </div>
      </div>
    </div>
  );
}
