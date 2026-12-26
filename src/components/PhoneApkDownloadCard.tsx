import { useEffect, useState } from 'react';
import { Check, ChevronDown, Copy, Download, QrCode, Smartphone } from 'lucide-react';
import QRCode from 'qrcode';
import {
  PHONE_APK_RELEASE_FILENAME,
  PHONE_APK_RELEASE_URL,
} from '../../shared/phone-apk.ts';

const PHONE_APK_VERSION =
  PHONE_APK_RELEASE_FILENAME.match(/OmniDeskPhone-(.+)-omni-release\.apk/)?.[1] ?? '';

interface PhoneApkDownloadCardProps {
  compact?: boolean;
}

export function PhoneApkDownloadCard({ compact = false }: PhoneApkDownloadCardProps) {
  const [qrSvg, setQrSvg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [showQr, setShowQr] = useState(!compact);

  useEffect(() => {
    if (!showQr) return;
    let cancelled = false;
    void QRCode.toString(PHONE_APK_RELEASE_URL, {
      type: 'svg',
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 200,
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
  }, [showQr]);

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
      className="p-3.5 rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111114] space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-zinc-100 text-zinc-600 dark:bg-white/[0.06] dark:text-zinc-300 flex items-center justify-center shrink-0">
            <Smartphone className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
              Android App {PHONE_APK_VERSION ? `· ${PHONE_APK_VERSION}` : ''}
            </div>
            <p className="text-[11px] text-zinc-500 truncate">
              Optional native APK for background phone control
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
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 text-xs font-medium hover:bg-zinc-800 dark:hover:bg-white transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Download APK
          </a>
          <button
            type="button"
            data-testid="phone-apk-copy-link"
            onClick={() => void copyUrl()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-white/[0.1] text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-white/[0.05] transition-colors whitespace-nowrap"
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
          <button
            type="button"
            onClick={() => setShowQr((v) => !v)}
            aria-expanded={showQr}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-white/[0.1] text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-white/[0.05] transition-colors whitespace-nowrap"
          >
            <QrCode className="w-3.5 h-3.5" />
            <span>QR</span>
            <ChevronDown className={`w-3 h-3 transition-transform ${showQr ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>

      {showQr && (
        <div className="pt-2 border-t border-zinc-100 dark:border-white/[0.06] flex flex-col sm:flex-row sm:items-center gap-3.5">
          <div className="p-2.5 rounded-xl bg-white border border-zinc-200 shadow-xs self-start">
            {qrSvg ? (
              <img
                data-testid="phone-apk-qr"
                data-apk-url={PHONE_APK_RELEASE_URL}
                src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvg)}`}
                alt="Scan QR code to download OmniDesk Phone APK"
                className="w-36 h-36 block"
              />
            ) : (
              <div
                data-testid="phone-apk-qr-pending"
                className="w-36 h-36 rounded-lg border border-dashed border-zinc-200 flex flex-col items-center justify-center gap-1.5 text-[11px] text-zinc-500"
              >
                <QrCode className="w-4 h-4" />
                Preparing QR
              </div>
            )}
          </div>
          <div className="min-w-0 space-y-1">
            <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
              Scan to install on Android
            </div>
            <a
              href={PHONE_APK_RELEASE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="block font-mono text-[11px] text-zinc-600 dark:text-zinc-400 break-all hover:underline"
            >
              {PHONE_APK_RELEASE_FILENAME}
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
