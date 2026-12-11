import { PixelIcon } from '../../ui';
import styles from './focus.module.css';

export function WorkspaceFileDropOverlay({ active }: { active: boolean }) {
  if (!active) return null;
  return (
    <div className={styles.fileDropOverlay} role="status" aria-live="polite" data-file-drop-overlay="true">
      <div className={styles.fileDropCard}>
        <PixelIcon name="file" size={16} />
        <span>Drop files to attach paths to this message</span>
      </div>
    </div>
  );
}
