import { useEffect, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import type { GeneratedImageMeta } from '../lib/generatedImageFormat';
import { cacheGeneratedImage, getCachedGeneratedImage } from '../lib/imageCache';
import { applyCayraWatermark } from '../lib/imageWatermark';
import { detectTextDirection } from './MarkdownMessage';

interface GeneratedImageCardProps {
  meta: GeneratedImageMeta;
  initialDataUrl?: string;
  disabled?: boolean;
  onRegenerate: (prompt: string) => void;
}

function getLabels(lang: GeneratedImageMeta['language']) {
  if (lang === 'Arabic') {
    return {
      download: 'تحميل',
      regenerate: 'إعادة توليد',
      unavailable: 'انتهت صلاحية النسخة المؤقتة لهذه الصورة. يمكنك إعادة توليدها بنقرة واحدة.',
    };
  }
  if (lang === 'French') {
    return {
      download: 'Télécharger',
      regenerate: 'Régénérer',
      unavailable: "L'image en cache a expiré. Vous pouvez la régénérer en un clic.",
    };
  }
  return {
    download: 'Download',
    regenerate: 'Regenerate',
    unavailable: 'This cached image expired. Click Regenerate to create a fresh image.',
  };
}

export function GeneratedImageCard({
  meta,
  initialDataUrl,
  disabled = false,
  onRegenerate,
}: GeneratedImageCardProps) {
  const [imgSrc, setImgSrc] = useState<string | null>(initialDataUrl ?? null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [downloading, setDownloading] = useState(false);

  const labels = getLabels(meta.language);
  const promptDir = detectTextDirection(meta.prompt);

  useEffect(() => {
    if (initialDataUrl) {
      setImgSrc(initialDataUrl);
      setLoadFailed(false);
      return;
    }

    let cancelled = false;
    void (async () => {
      const cached = await getCachedGeneratedImage(meta.id);
      if (cancelled) return;
      if (cached) {
        setImgSrc(cached);
        setLoadFailed(false);
        return;
      }

      const remoteUrl = `/api/images/${encodeURIComponent(meta.id)}`;
      try {
        const res = await fetch(remoteUrl);
        if (!res.ok) {
          if (!cancelled) setLoadFailed(true);
          return;
        }
        const blob = await res.blob();
        const objectUrl = URL.createObjectURL(blob);
        const watermarked = await applyCayraWatermark(objectUrl, meta.mimeType);
        URL.revokeObjectURL(objectUrl);

        if (cancelled) return;
        if (watermarked.startsWith('data:')) {
          void cacheGeneratedImage(meta.id, watermarked);
          setImgSrc(watermarked);
          setLoadFailed(false);
        } else {
          setLoadFailed(true);
        }
      } catch {
        if (!cancelled) setLoadFailed(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [meta.id, meta.mimeType, initialDataUrl]);

  const handleDownload = async () => {
    if (!imgSrc || downloading) return;
    setDownloading(true);
    try {
      const ext = meta.mimeType === 'image/png' ? 'png' : meta.mimeType === 'image/webp' ? 'webp' : 'jpg';
      const filename = `cayra-${meta.id.slice(0, 8)}.${ext}`;

      const res = await fetch(imgSrc);
      if (!res.ok) throw new Error('Download failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      // Ignore download failure
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="space-y-2.5 max-w-md">
      <div className="rounded-2xl overflow-hidden border border-blue-100 bg-blue-50/40 shadow-xs">
        {loadFailed ? (
          <div className="p-5 text-center space-y-2">
            <p dir={promptDir} className="text-xs text-slate-600 leading-relaxed">
              {labels.unavailable}
            </p>
          </div>
        ) : imgSrc ? (
          <img
            src={imgSrc}
            alt={meta.prompt}
            onError={() => setLoadFailed(true)}
            className="w-full h-auto block object-cover max-h-[460px] bg-blue-50/30"
          />
        ) : (
          <div className="aspect-square w-full bg-blue-50/60 animate-pulse" />
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {!loadFailed && imgSrc && (
          <button
            type="button"
            disabled={downloading}
            onClick={() => void handleDownload()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-950 text-white text-xs font-medium hover:bg-neutral-800 disabled:opacity-60 transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{labels.download}</span>
          </button>
        )}

        <button
          type="button"
          disabled={disabled}
          onClick={() => onRegenerate(meta.prompt)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:text-slate-950 hover:border-slate-300 disabled:opacity-50 transition-colors cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>{labels.regenerate}</span>
        </button>
      </div>
    </div>
  );
}
