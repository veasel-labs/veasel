export interface WorkspaceFileDragEvent {
  readonly dataTransfer: {
    readonly types: readonly string[];
    readonly files: Iterable<File>;
    readonly items?: Iterable<{
      readonly kind: string;
      readonly type?: string;
      getAsFile(): File | null;
      webkitGetAsEntry?: () => { readonly isDirectory: boolean } | null;
    }>;
    dropEffect: string;
  };
  readonly relatedTarget: EventTarget | null;
  readonly currentTarget: {
    contains(target: Node | null): boolean;
  };
  preventDefault(): void;
}

export interface WorkspaceFileDropHost {
  setDragActive(active: boolean): void;
  addFiles(files: File[]): void;
}

function isFileDrag(event: WorkspaceFileDragEvent): boolean {
  return Array.from(event.dataTransfer.types).includes('Files');
}

function movedWithinDropTarget(event: WorkspaceFileDragEvent): boolean {
  return event.relatedTarget !== null && event.currentTarget.contains(event.relatedTarget as Node);
}

export function splitTransferredFiles(dataTransfer: Pick<WorkspaceFileDragEvent['dataTransfer'], 'files' | 'items'>): {
  files: File[];
  folders: File[];
} {
  if (dataTransfer.items === undefined) {
    return { files: Array.from(dataTransfer.files), folders: [] };
  }
  const files: File[] = [];
  const folders: File[] = [];
  for (const item of dataTransfer.items) {
    if (item.kind !== 'file') continue;
    const file = item.getAsFile();
    if (!file) continue;
    if (item.webkitGetAsEntry?.()?.isDirectory === true) {
      folders.push(file);
    } else {
      files.push(file);
    }
  }
  if (files.length === 0 && folders.length === 0) {
    return { files: Array.from(dataTransfer.files), folders: [] };
  }
  return { files, folders };
}

function normalizePathSlashes(value: string): string {
  return value.replaceAll('\\', '/');
}

export function extractDroppedFileReference(file: File, workspaceCwd?: string): string {
  const withPath = file as File & { path?: string; webkitRelativePath?: string };
  const raw = (withPath.path || withPath.webkitRelativePath || file.name).trim();
  if (!raw) return '';
  if (!workspaceCwd) return raw;
  const normalizedRaw = normalizePathSlashes(raw);
  const normalizedCwd = normalizePathSlashes(workspaceCwd).replace(/\/+$/, '');
  if (normalizedCwd && normalizedRaw.startsWith(`${normalizedCwd}/`)) {
    return normalizedRaw.slice(normalizedCwd.length + 1);
  }
  return raw;
}

export function appendDroppedFilesToDraft(
  currentDraft: string,
  files: readonly File[],
  workspaceCwd?: string,
): { nextDraft: string; attached: string[] } {
  const references: string[] = [];
  for (const file of files) {
    const ref = extractDroppedFileReference(file, workspaceCwd);
    if (!ref) continue;
    const token = /\s/.test(ref) ? `@"${ref}"` : `@${ref}`;
    if (!references.includes(token)) {
      references.push(token);
    }
  }
  if (references.length === 0) {
    return { nextDraft: currentDraft, attached: [] };
  }
  const insertion = references.join(' ');
  const trimmedEnd = currentDraft.replace(/[ \t]+$/, '');
  if (!trimmedEnd) {
    return { nextDraft: `${insertion} `, attached: references };
  }
  const separator = trimmedEnd.endsWith('\n') ? '' : '\n';
  return {
    nextDraft: `${trimmedEnd}${separator}${insertion} `,
    attached: references,
  };
}

export function makeWorkspaceFileDropHandlers(host: WorkspaceFileDropHost) {
  return {
    onDragEnter(event: WorkspaceFileDragEvent) {
      if (!isFileDrag(event)) return;
      event.preventDefault();
      if (movedWithinDropTarget(event)) return;
      host.setDragActive(true);
    },
    onDragOver(event: WorkspaceFileDragEvent) {
      if (!isFileDrag(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      host.setDragActive(true);
    },
    onDragLeave(event: WorkspaceFileDragEvent) {
      if (!isFileDrag(event)) return;
      event.preventDefault();
      if (movedWithinDropTarget(event)) return;
      host.setDragActive(false);
    },
    onDrop(event: WorkspaceFileDragEvent) {
      if (!isFileDrag(event)) return;
      event.preventDefault();
      host.setDragActive(false);
      const { files, folders } = splitTransferredFiles(event.dataTransfer);
      const all = [...files, ...folders];
      if (all.length > 0) host.addFiles(all);
    },
  };
}
