import { useMemo, useState } from 'react';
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
  const isSvg = /\.svg$/i.test(path);

  const imgSrc = useMemo(() => {
    if (!sessionId) return '';
    return `/v1/sessions/${encodeURIComponent(sessionId)}/workspace/fs/raw?path=${encodeURIComponent(path)}`;
  }, [path, sessionId]);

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
