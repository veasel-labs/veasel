import { useEffect, useMemo, useState } from 'react';
import { resolveVeaselBackendUrl } from '../../data/veasel-focus';
import { Button } from '../../ui';
import styles from './code.module.css';

export function isImageFilePath(filePath: string): boolean {
  return /\.(?:png|jpe?g|gif|webp|svg|bmp|ico)$/i.test(filePath);
}

export function formatByteSize(bytes: number | undefined): string {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return 'Unknown size';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

export function sanitizeSafeDataImageUrl(raw: string): string {
  const trimmed = raw.trim();
  const m = trimmed.match(/^data:image\/(png|jpeg|jpg|gif|webp|bmp|ico);base64,([A-Za-z0-9+/=]+)$/i);
  if (!m) return '';
  return `data:image/${m[1]!.toLowerCase()};base64,${m[2]!}`;
}

export function parseSafeBackendOrigin(url: string | null | undefined): string {
  if (!url) return '';
  const originMatch = url.trim().match(/^(https?):\/\/([A-Za-z0-9.-]+)(?::(\d{1,5}))?\/?$/i);
  if (!originMatch) return '';
  return `${originMatch[1]!.toLowerCase()}://${originMatch[2]!}${originMatch[3] ? `:${originMatch[3]}` : ''}`;
}

export function sanitizeInlineSvg(raw: string): string {
  return raw
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<script\b[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(?:javascript|vbscript):/gi, 'blocked:');
}

export function ImagePreview({
  path,
  content,
  byteLen,
  sessionId = null,
}: {
  path: string;
  content: string;
  byteLen?: number;
  sessionId?: string | null;
}) {
  const [zoom, setZoom] = useState<'fit' | 'actual'>('fit');
  const [viewSource, setViewSource] = useState(false);
  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null);
  const [backendBase, setBackendBase] = useState('');
  const [svgBlobState, setSvgBlobState] = useState<{ source: string; url: string } | null>(null);
  const isSvg = /\.svg$/i.test(path);

  useEffect(() => {
    let cancelled = false;
    if (!sessionId) return;
    void resolveVeaselBackendUrl().then((url) => {
      if (!cancelled) setBackendBase(parseSafeBackendOrigin(url));
    });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  const trimmedContent = content.trim();
  const shouldUseInlineSvgBlob = isSvg && trimmedContent.startsWith('<') && !sessionId;

  useEffect(() => {
    if (!shouldUseInlineSvgBlob || typeof URL.createObjectURL !== 'function') return;
    let cancelled = false;
    const sanitized = sanitizeInlineSvg(content);
    const objectUrl = URL.createObjectURL(new Blob([sanitized], { type: 'image/svg+xml' }));
    void Promise.resolve().then(() => {
      if (!cancelled) {
        setSvgBlobState({ source: content, url: objectUrl });
      }
    });
    return () => {
      cancelled = true;
      URL.revokeObjectURL(objectUrl);
    };
  }, [content, shouldUseInlineSvgBlob]);

  const imgSrc = useMemo(() => {
    const safeDataUrl = sanitizeSafeDataImageUrl(content);
    if (safeDataUrl) {
      return safeDataUrl;
    }
    if (sessionId) {
      const rel = `/v1/sessions/${encodeURIComponent(sessionId)}/workspace/fs/raw?path=${encodeURIComponent(path)}`;
      return backendBase ? `${backendBase}${rel}` : rel;
    }
    if (shouldUseInlineSvgBlob && svgBlobState?.source === content) {
      return svgBlobState.url;
    }
    return '';
  }, [backendBase, content, path, sessionId, shouldUseInlineSvgBlob, svgBlobState]);

  const effectiveBytes = byteLen ?? (content ? new TextEncoder().encode(content).byteLength : undefined);

  return (
    <div className={styles.imagePreviewWrap} aria-label={`Image preview for ${path}`}>
      <div className={styles.imagePreviewBar}>
        <div className={styles.imagePreviewMeta}>
          <span>{dimensions ? `${dimensions.width} x ${dimensions.height} px` : 'Image'}</span>
          <span>{formatByteSize(effectiveBytes)}</span>
        </div>
        <div className={styles.imagePreviewActions}>
          <Button
            size="sm"
            variant={zoom === 'fit' ? 'primary' : 'ghost'}
            aria-pressed={zoom === 'fit'}
            onClick={() => setZoom('fit')}
          >
            Fit
          </Button>
          <Button
            size="sm"
            variant={zoom === 'actual' ? 'primary' : 'ghost'}
            aria-pressed={zoom === 'actual'}
            onClick={() => setZoom('actual')}
          >
            1:1
          </Button>
          {isSvg ? (
            <Button
              size="sm"
              variant={viewSource ? 'primary' : 'secondary'}
              aria-pressed={viewSource}
              onClick={() => setViewSource((v) => !v)}
            >
              {viewSource ? 'View Image' : 'View Source'}
            </Button>
          ) : null}
        </div>
      </div>

      {isSvg && viewSource ? (
        <pre className={styles.svgSourcePre} aria-label={`SVG source for ${path}`}>
          {content}
        </pre>
      ) : (
        <div className={styles.imageCheckerboard} data-zoom={zoom}>
          {imgSrc ? (
            <img
              src={imgSrc}
              alt={path}
              className={styles.imageAsset}
              data-zoom={zoom}
              onLoad={(e) => {
                const img = e.currentTarget;
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  setDimensions({ width: img.naturalWidth, height: img.naturalHeight });
                }
              }}
            />
          ) : (
            <p className={styles.explorerEmpty}>No preview source available.</p>
          )}
        </div>
      )}
    </div>
  );
}
