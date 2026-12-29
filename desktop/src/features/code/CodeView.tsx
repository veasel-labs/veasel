import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useBackend } from '../../data/backend';
import { useFocusThreads } from '../../data/focus';
import { useTerminalSessions } from '../../data/terminal';
import { useSessionContext } from '../../shell/useSessionContext';
import { resolveScopedProject, threadMatchesProject } from '../../data/projectScope';
import type { ProjectListEntry } from '../../lib/api';
import { consumePendingOpenCodeQuickOpen, OPEN_CODE_QUICK_OPEN_EVENT } from '../../shell/events';
import { Button, Pagination, PixelIcon, StatusBadge, usePagination, useReceipts } from '../../ui';
import { Skeleton, Stack } from '../../ui/primitives';
import { NewSessionDialog } from '../terminal/NewSessionDialog';
import { TerminalHost, TerminalTabs } from '../terminal/TerminalHost';
import {
  activateExtensionHost,
  createWorkspaceEntry,
  deleteWorkspaceEntry,
  discardSessionGitHunk,
  executeExtensionCommand,
  fetchExtensionHostStatus,
  fetchExtensionsCatalog,
  fetchLspDiagnostics,
  fetchSessionGitChanges,
  fetchSessionGitDiff,
  listSessionWorkspaceFiles,
  probeEditorCapabilities,
  readSessionWorkspaceFile,
  renameWorkspaceEntry,
  restartExtensionHost,
  saveSessionWorkspaceFile,
  searchSessionWorkspaceFiles,
  stageSessionGitHunk,
  stopExtensionHost,
  type EditorCapabilities,
  type ExtensionCatalogEntry,
  type ExtensionHostStatus,
  type GitChangeEntry,
  type LspDiagnosticItem,
  type WorkspaceSearchMatch,
} from './codeApi';
import { BrowserPreviewPane } from './BrowserPreviewPane';
import { CodeEditorSurface, GitDiffSurface } from './CodeEditorSurface';
import { ImagePreview, isImageFilePath } from './ImagePreview';
import { MarkdownPreviewCard } from '../focus/MarkdownPreviewCard';
import { applyReverseHunkToText, HunkStagingPanel, type UnifiedDiffHunk } from './HunkStagingPanel';
import { buildFileTree, detectLanguage, filterQuickOpenFiles, gitStatusBadge, type FileTreeNode } from './fileTree';
import styles from './code.module.css';

interface OpenBufferTab {
  path: string;
  content: string;
  savedContent: string;
  bufferId?: string;
  byteLen?: number;
  version?: number;
  loading: boolean;
  error: string | null;
}

type DrawerTab = 'terminal' | 'diagnostics' | 'extensions';

interface DiffState {
  path: string;
  staged: boolean;
  diff: string;
  truncated: boolean;
  loading: boolean;
  error: string | null;
}

function TreeBranch({
  nodes,
  depth,
  expandedDirs,
  activePath,
  onToggleDir,
  onOpenFile,
}: {
  nodes: readonly FileTreeNode[];
  depth: number;
  expandedDirs: ReadonlySet<string>;
  activePath: string | null;
  onToggleDir: (dirPath: string) => void;
  onOpenFile: (filePath: string) => void;
}) {
  return (
    <>
      {nodes.map((node) => {
        if (node.kind === 'dir') {
          const expanded = expandedDirs.has(node.path);
          return (
            <div key={node.path}>
              <button
                type="button"
                role="treeitem"
                className={styles.treeRow}
                style={{ paddingInlineStart: `${0.5 + depth * 0.75}rem` }}
                aria-expanded={expanded}
                aria-selected={false}
                onClick={() => onToggleDir(node.path)}
              >
                <span className={styles.treeChevron} aria-hidden="true">
                  {expanded ? '▾' : '▸'}
                </span>
                <span className={styles.treeName}>{node.name}</span>
                {node.hasDirtyChild ? <span className={styles.dirDot} title="Contains modified files" /> : null}
              </button>
              {expanded ? (
                <div role="group">
                  <TreeBranch
                    nodes={node.children}
                    depth={depth + 1}
                    expandedDirs={expandedDirs}
                    activePath={activePath}
                    onToggleDir={onToggleDir}
                    onOpenFile={onOpenFile}
                  />
                </div>
              ) : null}
            </div>
          );
        }

        return (
          <button
            key={node.path}
            type="button"
            role="treeitem"
            aria-selected={activePath === node.path}
            className={styles.treeRow}
            data-active={activePath === node.path}
            style={{ paddingInlineStart: `${1.375 + depth * 0.75}rem` }}
            title={node.path}
            onClick={() => onOpenFile(node.path)}
          >
            <span className={styles.treeName}>{node.name}</span>
            {node.gitStatus ? (
              <span className={styles.gitBadge} data-status={node.gitStatus}>
                {node.gitStatus}
              </span>
            ) : null}
          </button>
        );
      })}
    </>
  );
}

export default function CodeView() {
  const { threads, loaded: threadsLoaded } = useFocusThreads();
  const { client } = useBackend();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { context, href } = useSessionContext();
  const { push: pushReceipt } = useReceipts();
  const terminal = useTerminalSessions();

  const requestedSession = searchParams.get('session') ?? searchParams.get('thread');
  const requestedFile = searchParams.get('file');
  const requestedLine = searchParams.get('line');
  const requestedCol = searchParams.get('col');
  const requestedProject = (searchParams.get('project') ?? context.project ?? '').trim();
  const requestedPreviewPng = searchParams.get('preview');
  const autoOpenedFileRef = useRef<string | null>(null);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(requestedSession);

  const [workspaceProjects, setWorkspaceProjects] = useState<readonly ProjectListEntry[]>([]);
  useEffect(() => {
    if (!requestedProject || !client || typeof client.projects !== 'function') return;
    let active = true;
    void client
      .projects(context.workspace)
      .then((res) => {
        if (active && Array.isArray(res?.projects)) {
          setWorkspaceProjects(res.projects);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [client, context.workspace, requestedProject]);

  const scopedProject = useMemo(
    () => resolveScopedProject(workspaceProjects, requestedProject),
    [requestedProject, workspaceProjects],
  );

  useEffect(() => {
    if (requestedSession && threads.some((t) => t.id === requestedSession)) {
      setSelectedSessionId(requestedSession);
      return;
    }
    if (requestedProject) {
      const matching = threads.find((t) => threadMatchesProject(t, requestedProject, scopedProject));
      if (matching) {
        setSelectedSessionId(matching.id);
        return;
      }
    }
    if (!selectedSessionId || !threads.some((t) => t.id === selectedSessionId)) {
      setSelectedSessionId(threads[0]?.id ?? null);
    }
  }, [requestedProject, requestedSession, scopedProject, selectedSessionId, threads]);

  const activeThread = useMemo(
    () => threads.find((t) => t.id === selectedSessionId) ?? null,
    [selectedSessionId, threads],
  );

  const [capabilities, setCapabilities] = useState<EditorCapabilities>({
    editor: false,
    lsp: false,
    checked: false,
  });

  useEffect(() => {
    let active = true;
    void probeEditorCapabilities().then((caps) => {
      if (active) setCapabilities(caps);
    });
    return () => {
      active = false;
    };
  }, []);

  // Workspace file list & git changes
  const [files, setFiles] = useState<string[]>([]);
  const [filesTruncated, setFilesTruncated] = useState(false);
  const [filesLoading, setFilesLoading] = useState(false);
  const [filesError, setFilesError] = useState<string | null>(null);
  const [gitBranch, setGitBranch] = useState('');
  const [gitChanges, setGitChanges] = useState<GitChangeEntry[]>([]);

  // Explorer UI state
  const [explorerQuery, setExplorerQuery] = useState('');
  const [explorerMode, setExplorerMode] = useState<'all' | 'changed' | 'search'>('all');
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set());
  const [crudAction, setCrudAction] = useState<{
    kind: 'create-file' | 'create-dir' | 'rename' | 'delete';
    targetPath: string;
  } | null>(null);
  const [crudInput, setCrudInput] = useState('');
  const [crudBusy, setCrudBusy] = useState(false);

  // Full-repo search state
  const [searchCaseSensitive, setSearchCaseSensitive] = useState(false);
  const [searchWholeWord, setSearchWholeWord] = useState(false);
  const [searchRegex, setSearchRegex] = useState(false);
  const [repoSearchResults, setRepoSearchResults] = useState<WorkspaceSearchMatch[]>([]);
  const [repoSearchLoading, setRepoSearchLoading] = useState(false);

  // Multi-tab editor state
  const [tabs, setTabs] = useState<OpenBufferTab[]>([]);
  const [activeTabPath, setActiveTabPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [cursor, setCursor] = useState<{ line: number; col: number }>({ line: 1, col: 1 });
  const jumpSeqRef = useRef(0);
  const [jumpTarget, setJumpTarget] = useState<{ path: string; line: number; col?: number; seq: number } | null>(null);

  // Diff viewer & hunk staging state
  const [diffMode, setDiffMode] = useState(false);
  const [diffStaged, setDiffStaged] = useState(false);
  const [diffViewMode, setDiffViewMode] = useState<'hunks' | 'raw'>('hunks');
  const [diffRefreshTick, setDiffRefreshTick] = useState(0);
  const [diffState, setDiffState] = useState<DiffState | null>(null);

  // Split browser preview & Chat/Editor-to-PTY quick toggle
  const [previewOpen, setPreviewOpen] = useState(false);
  const [ptyMode, setPtyMode] = useState(false);

  // Quick-open (Ctrl+P)
  const [quickOpenVisible, setQuickOpenVisible] = useState(false);
  const [quickOpenTab, setQuickOpenTab] = useState<'files' | 'search' | 'commands'>('files');
  const [quickOpenQuery, setQuickOpenQuery] = useState('');
  const [quickOpenIndex, setQuickOpenIndex] = useState(0);
  const quickOpenInputRef = useRef<HTMLInputElement | null>(null);
  const [mdViewMode, setMdViewMode] = useState<'code' | 'split' | 'preview'>('preview');

  // Bottom drawer (Terminal / Diagnostics / Extensions)
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('diagnostics');
  const [lspDiagnostics, setLspDiagnostics] = useState<LspDiagnosticItem[]>([]);
  const [diagSeverityFilter, setDiagSeverityFilter] = useState<'all' | 'error' | 'warning' | 'info'>('all');
  const [workbenchNotices, setWorkbenchNotices] = useState<string[]>([]);
  const [extHostStatus, setExtHostStatus] = useState<ExtensionHostStatus | null>(null);
  const [extCatalog, setExtCatalog] = useState<ExtensionCatalogEntry[]>([]);
  const [extBusy, setExtBusy] = useState(false);
  const [extCommandInput, setExtCommandInput] = useState('');
  const [extLastOutput, setExtLastOutput] = useState<string | null>(null);

  const changesByPath = useMemo(() => {
    const map = new Map<string, GitChangeEntry>();
    for (const change of gitChanges) {
      map.set(change.path.replace(/\\/g, '/'), change);
    }
    return map;
  }, [gitChanges]);

  const loadWorkspace = useCallback(
    async (sessionId: string) => {
      setFilesLoading(true);
      setFilesError(null);
      try {
        const [fileList, changes] = await Promise.all([
          listSessionWorkspaceFiles(sessionId, capabilities),
          fetchSessionGitChanges(sessionId).catch(() => ({ branch: '', changes: [], truncated: false })),
        ]);
        setFiles(fileList.files);
        setFilesTruncated(fileList.truncated);
        setGitBranch(changes.branch);
        setGitChanges(changes.changes);
        // Auto-expand top-level directories for immediate orientation.
        const topDirs = new Set<string>();
        for (const f of fileList.files) {
          const slash = f.indexOf('/');
          if (slash > 0 && topDirs.size < 6) topDirs.add(f.slice(0, slash));
        }
        setExpandedDirs(topDirs);
      } catch (err) {
        setFiles([]);
        setFilesError(err instanceof Error ? err.message : 'Unable to load workspace files.');
      } finally {
        setFilesLoading(false);
      }
    },
    [capabilities],
  );

  const refreshExtensions = useCallback(async () => {
    if (!capabilities.extensionsHost) return;
    try {
      const [hostStatus, catalog] = await Promise.all([
        fetchExtensionHostStatus(capabilities),
        fetchExtensionsCatalog().catch(() => null),
      ]);
      if (catalog?.extensions) {
        setExtCatalog(catalog.extensions);
        setExtHostStatus(hostStatus ?? catalog.host_status ?? null);
      } else {
        setExtHostStatus(hostStatus);
      }
    } catch {
      // Keep previous state on transient poll errors.
    }
  }, [capabilities]);

  useEffect(() => {
    void refreshExtensions();
  }, [refreshExtensions]);

  // Reload workspace when active session changes.
  useEffect(() => {
    setTabs([]);
    setActiveTabPath(null);
    setDiffMode(false);
    setDiffState(null);
    setLspDiagnostics([]);
    setWorkbenchNotices([]);
    if (!selectedSessionId) return;
    void loadWorkspace(selectedSessionId);
  }, [loadWorkspace, selectedSessionId]);

  const openFile = useCallback(
    async (filePath: string) => {
      if (!selectedSessionId) return;
      setActiveTabPath(filePath);
      setCursor({ line: 1, col: 1 });
      if (/\.(?:md|mdx)$/i.test(filePath)) {
        setMdViewMode('preview');
      }
      const existing = tabs.find((t) => t.path === filePath);
      if (existing && !existing.error) {
        if (!changesByPath.has(filePath)) setDiffMode(false);
        return;
      }

      setTabs((prev) => {
        const without = prev.filter((t) => t.path !== filePath);
        return [...without, { path: filePath, content: '', savedContent: '', loading: true, error: null }];
      });

      if (isImageFilePath(filePath) && !/\.svg$/i.test(filePath)) {
        setTabs((prev) =>
          prev.map((tab) =>
            tab.path === filePath
              ? {
                  path: filePath,
                  content: '',
                  savedContent: '',
                  loading: false,
                  error: null,
                }
              : tab,
          ),
        );
        return;
      }

      try {
        const result = await readSessionWorkspaceFile(selectedSessionId, filePath, capabilities);
        setTabs((prev) =>
          prev.map((tab) =>
            tab.path === filePath
              ? {
                  path: filePath,
                  content: result.content,
                  savedContent: result.content,
                  bufferId: result.bufferId,
                  byteLen: result.byteLen,
                  version: result.version,
                  loading: false,
                  error: null,
                }
              : tab,
          ),
        );
        if (capabilities.extensionsHost) {
          void refreshExtensions();
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to read file.';
        setTabs((prev) => prev.map((tab) => (tab.path === filePath ? { ...tab, loading: false, error: msg } : tab)));
      }
    },
    [capabilities, changesByPath, refreshExtensions, selectedSessionId, tabs],
  );

  const activeTab = useMemo(() => tabs.find((tab) => tab.path === activeTabPath) ?? null, [activeTabPath, tabs]);

  const jumpToLocation = useCallback(
    (filePath: string, line: number, col?: number) => {
      const targetLine = Math.max(1, line);
      const targetCol = Math.max(1, col ?? 1);
      setDiffMode(false);
      setPtyMode(false);
      void openFile(filePath).then(() => {
        if (/\.(?:md|mdx)$/i.test(filePath)) {
          setMdViewMode('code');
        }
        jumpSeqRef.current += 1;
        setCursor({ line: targetLine, col: targetCol });
        setJumpTarget({ path: filePath, line: targetLine, col: targetCol, seq: jumpSeqRef.current });
      });
    },
    [openFile],
  );

  useEffect(() => {
    if (!requestedFile || !selectedSessionId) return;
    const key = `${selectedSessionId}:${requestedFile}:${requestedLine ?? ''}:${requestedCol ?? ''}`;
    if (autoOpenedFileRef.current === key) return;
    autoOpenedFileRef.current = key;
    if (requestedLine) {
      const lineNum = Math.max(1, Number.parseInt(requestedLine, 10) || 1);
      const colNum = Math.max(1, Number.parseInt(requestedCol ?? '1', 10) || 1);
      jumpToLocation(requestedFile, lineNum, colNum);
    } else {
      void openFile(requestedFile);
    }
  }, [jumpToLocation, openFile, requestedCol, requestedFile, requestedLine, selectedSessionId]);

  const activeTabDirty = Boolean(activeTab && !activeTab.loading && activeTab.content !== activeTab.savedContent);
  const activeTabGitChange = activeTab ? changesByPath.get(activeTab.path) : undefined;
  const activeLanguage = activeTab ? detectLanguage(activeTab.path) : 'Plain Text';
  const isActiveMarkdown = Boolean(activeTab && /\.(?:md|mdx)$/i.test(activeTab.path));
  const isActiveImage = Boolean(activeTab && isImageFilePath(activeTab.path));
  const isPxlScript = Boolean((activeTab?.path ?? requestedFile ?? '').toLowerCase().endsWith('.px.js'));
  const pxlPreviewSrc = useMemo(() => {
    if (!isPxlScript || !client || !requestedProject || !requestedPreviewPng) return null;
    return client.creativeMediaUrl(requestedProject, requestedPreviewPng);
  }, [client, isPxlScript, requestedPreviewPng, requestedProject]);

  // Fetch Git diff when diff mode is enabled on a modified file.
  useEffect(() => {
    if (!diffMode || !selectedSessionId || !activeTabPath) {
      setDiffState(null);
      return;
    }
    let cancelled = false;
    setDiffState({ path: activeTabPath, staged: diffStaged, diff: '', truncated: false, loading: true, error: null });
    void fetchSessionGitDiff(selectedSessionId, activeTabPath, diffStaged)
      .then((res) => {
        if (!cancelled) {
          setDiffState({
            path: res.path,
            staged: res.staged,
            diff: res.diff,
            truncated: res.truncated,
            loading: false,
            error: null,
          });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setDiffState({
            path: activeTabPath,
            staged: diffStaged,
            diff: '',
            truncated: false,
            loading: false,
            error: err instanceof Error ? err.message : 'Unable to load diff.',
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeTabPath, diffMode, diffRefreshTick, diffStaged, selectedSessionId]);

  // Fetch LSP diagnostics when backend advertises `/v1/lsp/*`.
  useEffect(() => {
    if (!selectedSessionId || !capabilities.lsp) return;
    let cancelled = false;
    void fetchLspDiagnostics(selectedSessionId, activeTabPath, capabilities).then((res) => {
      if (!cancelled) setLspDiagnostics(res.items);
    });
    return () => {
      cancelled = true;
    };
  }, [activeTabPath, capabilities, selectedSessionId]);

  const handleActivateExtension = useCallback(
    async (extensionId: string) => {
      setExtBusy(true);
      try {
        const res = await activateExtensionHost({ extensionId, sessionId: selectedSessionId });
        pushReceipt({
          tone: 'ok',
          title: `Activated ${extensionId}`,
          detail: `Runtime: ${res.runtime} (${res.state})`,
        });
        await refreshExtensions();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to activate extension.';
        setWorkbenchNotices((prev) => [`Extension activation failed (${extensionId}): ${msg}`, ...prev].slice(0, 12));
        pushReceipt({ tone: 'err', title: `Activation failed: ${extensionId}`, detail: msg });
      } finally {
        setExtBusy(false);
      }
    },
    [pushReceipt, refreshExtensions, selectedSessionId],
  );

  const handleRunExtensionCommand = useCallback(
    async (commandId: string) => {
      const cmd = commandId.trim();
      if (!cmd) return;
      setExtBusy(true);
      try {
        const res = await executeExtensionCommand(cmd, [], selectedSessionId);
        setExtLastOutput(`${res.command} -> ${res.result_json ?? 'ok'}`);
        pushReceipt({
          tone: 'ok',
          title: `Executed ${res.command}`,
          detail: res.result_json ?? `Runtime: ${res.runtime}`,
        });
        await refreshExtensions();
        if (selectedSessionId && capabilities.lsp) {
          const diagRes = await fetchLspDiagnostics(selectedSessionId, activeTabPath, capabilities);
          setLspDiagnostics(diagRes.items);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Command execution failed.';
        setExtLastOutput(`${cmd} -> error: ${msg}`);
        pushReceipt({ tone: 'err', title: `Command failed: ${cmd}`, detail: msg });
      } finally {
        setExtBusy(false);
      }
    },
    [activeTabPath, capabilities, pushReceipt, refreshExtensions, selectedSessionId],
  );

  const handleRestartExthost = useCallback(async () => {
    setExtBusy(true);
    try {
      const status = await restartExtensionHost(selectedSessionId);
      setExtHostStatus(status);
      pushReceipt({ tone: 'ok', title: 'Extension host restarted', detail: `${status.runtime} (PID ${status.pid})` });
      await refreshExtensions();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to restart extension host.';
      pushReceipt({ tone: 'err', title: 'Extension host restart failed', detail: msg });
    } finally {
      setExtBusy(false);
    }
  }, [pushReceipt, refreshExtensions, selectedSessionId]);

  const handleStopExthost = useCallback(async () => {
    setExtBusy(true);
    try {
      const status = await stopExtensionHost();
      setExtHostStatus(status);
      pushReceipt({ tone: 'ok', title: 'Extension host stopped', detail: status.state });
      await refreshExtensions();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to stop extension host.';
      pushReceipt({ tone: 'err', title: 'Extension host stop failed', detail: msg });
    } finally {
      setExtBusy(false);
    }
  }, [pushReceipt, refreshExtensions]);

  const handleSave = useCallback(async () => {
    if (!selectedSessionId || !activeTab || activeTab.loading || !activeTabDirty || saving) return;
    setSaving(true);
    try {
      const saved = await saveSessionWorkspaceFile(
        selectedSessionId,
        activeTab.path,
        activeTab.content,
        capabilities,
        fetch,
        { bufferId: activeTab.bufferId, byteLen: activeTab.byteLen, version: activeTab.version },
      );
      setTabs((prev) =>
        prev.map((tab) =>
          tab.path === activeTab.path
            ? {
                ...tab,
                savedContent: tab.content,
                bufferId: saved.bufferId ?? tab.bufferId,
                byteLen: saved.byteLen ?? tab.byteLen,
                version: saved.version ?? tab.version,
              }
            : tab,
        ),
      );
      pushReceipt({
        tone: 'ok',
        title: `Saved ${activeTab.path}`,
        detail: saved.mode === 'editor' ? 'Written via /v1/editor/save' : 'Applied atomically via workspace edit',
      });
      // Refresh git changes after save.
      const updatedChanges = await fetchSessionGitChanges(selectedSessionId).catch(() => null);
      if (updatedChanges) {
        setGitBranch(updatedChanges.branch);
        setGitChanges(updatedChanges.changes);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save file.';
      setWorkbenchNotices((prev) => [`Save failed (${activeTab.path}): ${msg}`, ...prev].slice(0, 12));
      pushReceipt({ tone: 'err', title: `Could not save ${activeTab.path}`, detail: msg });
    } finally {
      setSaving(false);
    }
  }, [activeTab, activeTabDirty, capabilities, pushReceipt, saving, selectedSessionId]);

  const closeTab = useCallback(
    (filePath: string) => {
      setTabs((prev) => {
        const idx = prev.findIndex((t) => t.path === filePath);
        const next = prev.filter((t) => t.path !== filePath);
        if (activeTabPath === filePath) {
          const fallback = next[Math.min(idx, next.length - 1)] ?? null;
          setActiveTabPath(fallback?.path ?? null);
          if (!fallback) setDiffMode(false);
        }
        return next;
      });
    },
    [activeTabPath],
  );

  // Global keyboard shortcuts for Code Workbench: Ctrl+P (Quick Open), Ctrl+S (Save), Ctrl+` (Drawer), Ctrl+Shift+T (PTY)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.shiftKey && !event.altKey && event.key.toLowerCase() === 't') {
        event.preventDefault();
        setPtyMode((current) => !current);
        return;
      }
      if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'p') {
        event.preventDefault();
        setQuickOpenVisible((open) => !open);
        setQuickOpenQuery('');
        setQuickOpenIndex(0);
        return;
      }
      if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void handleSave();
        return;
      }
      if (mod && event.key === '`') {
        event.preventDefault();
        setDrawerOpen((open) => !open);
        return;
      }
      if (event.key === 'Escape' && quickOpenVisible) {
        event.preventDefault();
        setQuickOpenVisible(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSave, quickOpenVisible]);

  useEffect(() => {
    const onOpenQuickOpen = () => {
      consumePendingOpenCodeQuickOpen();
      setQuickOpenVisible(true);
      setQuickOpenQuery('');
      setQuickOpenIndex(0);
    };
    if (consumePendingOpenCodeQuickOpen()) {
      onOpenQuickOpen();
    }
    window.addEventListener(OPEN_CODE_QUICK_OPEN_EVENT, onOpenQuickOpen);
    return () => window.removeEventListener(OPEN_CODE_QUICK_OPEN_EVENT, onOpenQuickOpen);
  }, []);

  useEffect(() => {
    if (quickOpenVisible) {
      requestAnimationFrame(() => quickOpenInputRef.current?.focus());
    }
  }, [quickOpenVisible]);

  useEffect(() => {
    if (!quickOpenVisible) return;
    const el = document.getElementById(`quick-open-item-${quickOpenIndex}`);
    el?.scrollIntoView?.({ block: 'nearest' });
  }, [quickOpenIndex, quickOpenTab, quickOpenVisible]);

  const handleStageHunk = useCallback(
    async (hunk: UnifiedDiffHunk, nextStaged: boolean) => {
      if (!selectedSessionId || !activeTab) return;
      const result = await stageSessionGitHunk(selectedSessionId, {
        path: activeTab.path,
        staged: nextStaged,
        hunkIndex: hunk.index,
        patch: hunk.patchText,
      });
      if (result.mode === 'git-index') {
        pushReceipt({
          tone: 'ok',
          title: `${nextStaged ? 'Staged' : 'Unstaged'} hunk #${hunk.index + 1}`,
          detail: activeTab.path,
        });
        const updated = await fetchSessionGitChanges(selectedSessionId).catch(() => null);
        if (updated) {
          setGitBranch(updated.branch);
          setGitChanges(updated.changes);
        }
        setDiffRefreshTick((tick) => tick + 1);
      } else {
        pushReceipt({
          tone: 'ok',
          title: nextStaged ? `Selected hunk #${hunk.index + 1}` : `Deselected hunk #${hunk.index + 1}`,
          detail: `${activeTab.path} (patch buffer)`,
        });
      }
    },
    [activeTab, pushReceipt, selectedSessionId],
  );

  const handleDiscardHunk = useCallback(
    async (hunk: UnifiedDiffHunk) => {
      if (!selectedSessionId || !activeTab) return;
      const backendResult = await discardSessionGitHunk(selectedSessionId, {
        path: activeTab.path,
        hunkIndex: hunk.index,
        patch: hunk.patchText,
      });
      if (backendResult.mode === 'unsupported') {
        const latest = await readSessionWorkspaceFile(selectedSessionId, activeTab.path, capabilities);
        const reverted = applyReverseHunkToText(latest.content, hunk);
        if (reverted === null) {
          throw new Error('Working file has diverged from this hunk; revert manually in the editor.');
        }
        const saved = await saveSessionWorkspaceFile(selectedSessionId, activeTab.path, reverted, capabilities, fetch, {
          bufferId: latest.bufferId,
          byteLen: latest.byteLen,
          version: latest.version,
        });
        setTabs((prev) =>
          prev.map((tab) =>
            tab.path === activeTab.path
              ? {
                  ...tab,
                  content: reverted,
                  savedContent: reverted,
                  bufferId: saved.bufferId ?? tab.bufferId,
                  byteLen: saved.byteLen ?? tab.byteLen,
                  version: saved.version ?? tab.version,
                }
              : tab,
          ),
        );
      }
      pushReceipt({
        tone: 'ok',
        title: `Discarded hunk #${hunk.index + 1}`,
        detail: activeTab.path,
      });
      const updated = await fetchSessionGitChanges(selectedSessionId).catch(() => null);
      if (updated) {
        setGitBranch(updated.branch);
        setGitChanges(updated.changes);
      }
      setDiffRefreshTick((tick) => tick + 1);
    },
    [activeTab, capabilities, pushReceipt, selectedSessionId],
  );

  const activeSearchQuery =
    quickOpenVisible && quickOpenTab === 'search' ? quickOpenQuery : explorerMode === 'search' ? explorerQuery : '';

  useEffect(() => {
    const q = activeSearchQuery.trim();
    if (!selectedSessionId || !q) {
      setRepoSearchResults([]);
      setRepoSearchLoading(false);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setRepoSearchLoading(true);
      void searchSessionWorkspaceFiles(selectedSessionId, q, {
        caseSensitive: searchCaseSensitive,
        wholeWord: searchWholeWord,
        regex: searchRegex,
        limit: 80,
      })
        .then((res) => {
          if (!cancelled) setRepoSearchResults(res.matches);
        })
        .catch(() => {
          if (!cancelled) setRepoSearchResults([]);
        })
        .finally(() => {
          if (!cancelled) setRepoSearchLoading(false);
        });
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeSearchQuery, searchCaseSensitive, searchRegex, searchWholeWord, selectedSessionId]);

  const handleCrudSubmit = async () => {
    if (!selectedSessionId || !crudAction || crudBusy) return;
    const target = crudInput.trim();
    setCrudBusy(true);
    try {
      if (crudAction.kind === 'create-file' || crudAction.kind === 'create-dir') {
        if (!target) return;
        await createWorkspaceEntry(selectedSessionId, target, crudAction.kind === 'create-file' ? 'file' : 'dir');
        await loadWorkspace(selectedSessionId);
        if (crudAction.kind === 'create-file') {
          await openFile(target);
        }
        pushReceipt({ tone: 'ok', title: `Created ${target}` });
      } else if (crudAction.kind === 'rename') {
        if (!target || target === crudAction.targetPath) return;
        await renameWorkspaceEntry(selectedSessionId, crudAction.targetPath, target);
        setTabs((prev) => prev.map((tab) => (tab.path === crudAction.targetPath ? { ...tab, path: target } : tab)));
        if (activeTabPath === crudAction.targetPath) {
          setActiveTabPath(target);
        }
        await loadWorkspace(selectedSessionId);
        pushReceipt({ tone: 'ok', title: `Renamed to ${target}` });
      } else if (crudAction.kind === 'delete') {
        await deleteWorkspaceEntry(selectedSessionId, crudAction.targetPath);
        closeTab(crudAction.targetPath);
        await loadWorkspace(selectedSessionId);
        pushReceipt({ tone: 'warn', title: `Deleted ${crudAction.targetPath}` });
      }
      setCrudAction(null);
      setCrudInput('');
    } catch (err) {
      pushReceipt({
        tone: 'err',
        title: `Explorer operation failed`,
        detail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setCrudBusy(false);
    }
  };

  const visibleFiles = useMemo(() => {
    const base = explorerMode === 'changed' ? gitChanges.map((c) => c.path) : files;
    const q = explorerQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter((p) => p.toLowerCase().includes(q));
  }, [explorerMode, explorerQuery, files, gitChanges]);

  const effectiveExpandedDirs = useMemo(() => {
    if (!explorerQuery.trim() && explorerMode !== 'changed') return expandedDirs;
    const merged = new Set(expandedDirs);
    for (const filePath of visibleFiles) {
      const parts = filePath.split('/');
      let prefix = '';
      for (let i = 0; i < parts.length - 1; i += 1) {
        prefix = prefix ? `${prefix}/${parts[i]}` : (parts[i] ?? '');
        if (prefix) merged.add(prefix);
      }
    }
    return merged;
  }, [expandedDirs, explorerMode, explorerQuery, visibleFiles]);

  const treeNodes = useMemo(() => buildFileTree(visibleFiles, changesByPath), [changesByPath, visibleFiles]);

  const repoSearchPagination = usePagination(
    repoSearchResults,
    20,
    `${explorerQuery}:${searchCaseSensitive}:${searchWholeWord}:${searchRegex}`,
  );
  const extCatalogPagination = usePagination(extCatalog, 10, `${extCatalog.length}`);

  const diagCounts = useMemo(() => {
    let error = 0;
    let warning = 0;
    let info = 0;
    for (const item of lspDiagnostics) {
      if (item.severity === 'error') error += 1;
      else if (item.severity === 'warning') warning += 1;
      else info += 1;
    }
    return { all: lspDiagnostics.length, error, warning, info };
  }, [lspDiagnostics]);

  const filteredDiagnostics = useMemo(() => {
    if (diagSeverityFilter === 'all') return lspDiagnostics;
    if (diagSeverityFilter === 'info') {
      return lspDiagnostics.filter((item) => item.severity !== 'error' && item.severity !== 'warning');
    }
    return lspDiagnostics.filter((item) => item.severity === diagSeverityFilter);
  }, [diagSeverityFilter, lspDiagnostics]);

  const quickOpenMatches = useMemo(() => filterQuickOpenFiles(files, quickOpenQuery, 50), [files, quickOpenQuery]);

  const quickOpenSearchMatches = useMemo(() => {
    if (repoSearchResults.length > 0) {
      return repoSearchResults;
    }
    const q = quickOpenQuery.trim().toLowerCase();
    const results: Array<{ path: string; line: number; preview: string }> = [];
    for (const tab of tabs) {
      if (tab.loading || tab.error) continue;
      const lines = tab.content.split('\n');
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i] ?? '';
        if (!q || line.toLowerCase().includes(q)) {
          results.push({ path: tab.path, line: i + 1, preview: line.trim() || '(blank line)' });
          if (results.length >= 40) return results;
        }
      }
    }
    if (results.length === 0) {
      for (const f of filterQuickOpenFiles(files, quickOpenQuery, 20)) {
        results.push({ path: f.path, line: 1, preview: `Open ${f.path}` });
      }
    }
    return results;
  }, [files, quickOpenQuery, repoSearchResults, tabs]);

  const quickOpenCommands = useMemo(() => {
    const all = [
      { id: 'save', label: 'Save active buffer', hint: 'Ctrl+S', run: () => void handleSave() },
      { id: 'diff', label: 'Toggle Git Diff view', hint: 'Diff / Editor', run: () => setDiffMode((m) => !m) },
      { id: 'pty', label: 'Toggle Integrated PTY', hint: 'Ctrl+Shift+T', run: () => setPtyMode((m) => !m) },
      { id: 'preview', label: 'Toggle Browser Preview', hint: 'Split preview', run: () => setPreviewOpen((m) => !m) },
      {
        id: 'drawer',
        label: 'Toggle Diagnostics / Terminal Drawer',
        hint: 'Ctrl+`',
        run: () => setDrawerOpen((m) => !m),
      },
      {
        id: 'refresh',
        label: 'Refresh workspace files & git status',
        hint: 'Explorer',
        run: () => selectedSessionId && void loadWorkspace(selectedSessionId),
      },
    ];
    const q = quickOpenQuery.trim().toLowerCase();
    return q ? all.filter((c) => `${c.label} ${c.hint}`.toLowerCase().includes(q)) : all;
  }, [handleSave, loadWorkspace, quickOpenQuery, selectedSessionId]);

  const toggleDir = useCallback((dirPath: string) => {
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  }, []);

  const handleSessionChange = (nextId: string) => {
    setSelectedSessionId(nextId);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('session', nextId);
    setSearchParams(nextParams, { replace: true });
  };

  if (threadsLoaded && threads.length === 0) {
    return (
      <section className={styles.workbench} aria-label="Code Workbench">
        <div className={styles.editorPlaceholder}>
          <h1>Code Workbench</h1>
          <p>
            No active Veasel sessions found. Create a session in Focus to bind a workspace directory for file browsing,
            editing, and Git diff inspection.
          </p>
          <Button variant="primary" onClick={() => navigate(href('/focus'))}>
            Open Focus
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section className={styles.workbench} aria-label="Code Workbench">
      {/* Top workbench bar */}
      <header className={styles.topBar}>
        <div className={styles.topBarGroup}>
          <h1 className={styles.explorerTitle}>Code</h1>
          <select
            aria-label="Active workspace session"
            className={styles.sessionSelect}
            value={selectedSessionId ?? ''}
            onChange={(e) => handleSessionChange(e.target.value)}
          >
            {threads.map((thread) => (
              <option key={thread.id} value={thread.id}>
                {thread.title || thread.cwd || thread.id}
              </option>
            ))}
          </select>
          {activeThread?.cwd ? (
            <span className={styles.workspacePath} title={activeThread.cwd}>
              {activeThread.cwd}
            </span>
          ) : null}
          {gitBranch ? (
            <span className={styles.branchChip} title={`Git branch ${gitBranch}`}>
              <PixelIcon name="branch" size={12} />
              <span>{gitBranch}</span>
              {gitChanges.length > 0 ? <span>({gitChanges.length})</span> : null}
            </span>
          ) : null}
        </div>
        <div className={styles.topBarGroup}>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setQuickOpenVisible(true);
              setQuickOpenQuery('');
              setQuickOpenIndex(0);
            }}
            title="Go to file (Ctrl+P)"
          >
            <span>Go to File</span>
            <kbd className={styles.kbdHint}>Ctrl+P</kbd>
          </Button>
          <Button
            size="sm"
            variant={ptyMode ? 'primary' : 'ghost'}
            aria-pressed={ptyMode}
            onClick={() => setPtyMode((current) => !current)}
            title="Toggle Editor/Diff and integrated PTY terminal (Ctrl+Shift+T)"
          >
            <span>{ptyMode ? 'Editor / Diff' : 'PTY'}</span>
            <kbd className={styles.kbdHint}>Ctrl+Shift+T</kbd>
          </Button>
          <Button
            size="sm"
            variant={previewOpen ? 'primary' : 'ghost'}
            aria-pressed={previewOpen}
            onClick={() => setPreviewOpen((open) => !open)}
            title="Toggle port-aware split browser preview"
          >
            Preview
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setDrawerOpen((open) => !open)}
            title="Toggle bottom drawer (Ctrl+`)"
          >
            {drawerOpen ? 'Hide Drawer' : 'Terminal / Diagnostics'}
          </Button>
          {selectedSessionId ? (
            <Button size="sm" variant="ghost" onClick={() => navigate(href('/focus', { thread: selectedSessionId }))}>
              Open in Focus
            </Button>
          ) : null}
        </div>
      </header>

      {/* Main split: Explorer + Editor */}
      <div className={styles.bodySplit}>
        <aside className={styles.explorer} aria-label="Workspace file explorer">
          <div className={styles.explorerHeader}>
            <span className={styles.explorerTitle}>
              Explorer {files.length > 0 ? `(${files.length}${filesTruncated ? '+' : ''})` : ''}
            </span>
            <div className={styles.explorerCrudRow}>
              <Button
                size="sm"
                variant="ghost"
                disabled={!selectedSessionId}
                onClick={() => {
                  const dirPrefix =
                    activeTabPath && activeTabPath.includes('/')
                      ? activeTabPath.slice(0, activeTabPath.lastIndexOf('/') + 1)
                      : '';
                  setCrudAction({ kind: 'create-file', targetPath: dirPrefix });
                  setCrudInput(dirPrefix);
                }}
                title="New file"
              >
                + File
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={!selectedSessionId}
                onClick={() => {
                  setCrudAction({ kind: 'create-dir', targetPath: '' });
                  setCrudInput('');
                }}
                title="New folder"
              >
                + Folder
              </Button>
              {activeTabPath ? (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setCrudAction({ kind: 'rename', targetPath: activeTabPath });
                      setCrudInput(activeTabPath);
                    }}
                    title="Rename active file"
                  >
                    Rename
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setCrudAction({ kind: 'delete', targetPath: activeTabPath });
                      setCrudInput(activeTabPath);
                    }}
                    title="Delete active file"
                  >
                    Delete
                  </Button>
                </>
              ) : null}
              <Button
                size="sm"
                variant="ghost"
                disabled={!selectedSessionId || filesLoading}
                onClick={() => selectedSessionId && void loadWorkspace(selectedSessionId)}
                title="Refresh workspace files and git status"
              >
                Refresh
              </Button>
            </div>
          </div>
          {crudAction ? (
            <form
              className={styles.explorerInlineForm}
              aria-label="Explorer file operation"
              onSubmit={(e) => {
                e.preventDefault();
                void handleCrudSubmit();
              }}
            >
              {crudAction.kind === 'delete' ? (
                <span className={styles.explorerTitle}>Delete {crudAction.targetPath}?</span>
              ) : (
                <input
                  type="text"
                  aria-label="Target workspace path"
                  value={crudInput}
                  placeholder="src/newFile.ts"
                  onChange={(e) => setCrudInput(e.target.value)}
                />
              )}
              <Button size="sm" variant="primary" type="submit" busy={crudBusy}>
                {crudAction.kind === 'delete' ? 'Confirm' : 'Apply'}
              </Button>
              <Button size="sm" variant="ghost" type="button" onClick={() => setCrudAction(null)}>
                Cancel
              </Button>
            </form>
          ) : null}
          <div className={styles.explorerFilterBar}>
            <input
              type="search"
              className={styles.explorerSearch}
              aria-label={explorerMode === 'search' ? 'Search workspace text' : 'Filter workspace files'}
              placeholder={explorerMode === 'search' ? 'Search across repository…' : 'Filter files…'}
              value={explorerQuery}
              onChange={(e) => setExplorerQuery(e.target.value)}
            />
            {explorerMode === 'search' ? (
              <div className={styles.searchFlagsRow} role="group" aria-label="Search options">
                <button
                  type="button"
                  className={styles.searchFlagBtn}
                  aria-pressed={searchCaseSensitive}
                  title="Match case (Aa)"
                  onClick={() => setSearchCaseSensitive((v) => !v)}
                >
                  Aa
                </button>
                <button
                  type="button"
                  className={styles.searchFlagBtn}
                  aria-pressed={searchWholeWord}
                  title="Whole word (ab)"
                  onClick={() => setSearchWholeWord((v) => !v)}
                >
                  ab
                </button>
                <button
                  type="button"
                  className={styles.searchFlagBtn}
                  aria-pressed={searchRegex}
                  title="Regular expression (.*)"
                  onClick={() => setSearchRegex((v) => !v)}
                >
                  .*
                </button>
              </div>
            ) : null}
            <div className={styles.explorerModes} role="group" aria-label="Explorer filter mode">
              <button
                type="button"
                className={styles.modeBtn}
                data-active={explorerMode === 'all'}
                onClick={() => setExplorerMode('all')}
              >
                All ({files.length})
              </button>
              <button
                type="button"
                className={styles.modeBtn}
                data-active={explorerMode === 'changed'}
                onClick={() => setExplorerMode('changed')}
              >
                Changed ({gitChanges.length})
              </button>
              <button
                type="button"
                className={styles.modeBtn}
                data-active={explorerMode === 'search'}
                onClick={() => setExplorerMode('search')}
              >
                Search
              </button>
            </div>
          </div>

          <div className={styles.treeScroll} role={treeNodes.length > 0 ? 'tree' : 'region'} aria-label="Files">
            {explorerMode === 'search' ? (
              repoSearchLoading ? (
                <p className={styles.explorerEmpty}>Searching repository...</p>
              ) : !explorerQuery.trim() ? (
                <p className={styles.explorerEmpty}>Type a query to search across repository files.</p>
              ) : repoSearchResults.length === 0 ? (
                <p className={styles.explorerEmpty}>No matches found.</p>
              ) : (
                <>
                  <div role="list" aria-label="Repository search results">
                    {repoSearchPagination.pageItems.map((hit, idx) => (
                      <button
                        key={`${hit.path}:${hit.line}:${idx}`}
                        type="button"
                        className={styles.quickOpenItem}
                        onClick={() => jumpToLocation(hit.path, hit.line, hit.col ?? 1)}
                      >
                        <span>{hit.preview}</span>
                        <span className={styles.quickOpenDir}>
                          {hit.path}:{hit.line}
                        </span>
                      </button>
                    ))}
                  </div>
                  <Pagination
                    pagination={repoSearchPagination}
                    label="Repository search"
                    itemName="match"
                    itemNamePlural="matches"
                    compact
                  />
                </>
              )
            ) : filesLoading ? (
              <div className={styles.explorerEmpty}>
                <Stack>
                  <Skeleton variant="row" label="Loading workspace files…" />
                  <Skeleton variant="row" />
                  <Skeleton variant="row" />
                  <Skeleton variant="row" />
                </Stack>
              </div>
            ) : filesError ? (
              <p className={styles.explorerEmpty}>Unable to load files: {filesError}</p>
            ) : treeNodes.length === 0 ? (
              <p className={styles.explorerEmpty}>
                {explorerMode === 'changed'
                  ? 'Working tree is clean - no modified Git files.'
                  : 'No matching files in this workspace.'}
              </p>
            ) : (
              <TreeBranch
                nodes={treeNodes}
                depth={0}
                expandedDirs={effectiveExpandedDirs}
                activePath={activeTabPath}
                onToggleDir={toggleDir}
                onOpenFile={(filePath) => void openFile(filePath)}
              />
            )}
          </div>
        </aside>

        {/* Editor & Bottom Drawer Column */}
        <div className={styles.editorColumn}>
          {/* Multi-tab bar */}
          <div className={styles.tabBar} role="tablist" aria-label="Open files">
            {tabs.map((tab) => {
              const name = tab.path.includes('/') ? tab.path.slice(tab.path.lastIndexOf('/') + 1) : tab.path;
              const isDirty = !tab.loading && tab.content !== tab.savedContent;
              const badge = gitStatusBadge(changesByPath.get(tab.path));
              return (
                <div
                  key={tab.path}
                  role="tab"
                  aria-selected={tab.path === activeTabPath}
                  tabIndex={0}
                  className={styles.tabItem}
                  data-active={tab.path === activeTabPath}
                  title={tab.path}
                  onClick={() => setActiveTabPath(tab.path)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setActiveTabPath(tab.path);
                    }
                  }}
                >
                  {isDirty ? <span className={styles.dirtyDot} aria-label="Unsaved changes" /> : null}
                  <span>{name}</span>
                  {badge ? (
                    <span className={styles.gitBadge} data-status={badge}>
                      {badge}
                    </span>
                  ) : null}
                  <button
                    type="button"
                    className={styles.tabClose}
                    aria-label={`Close ${name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTab(tab.path);
                    }}
                  >
                    ×
                  </button>
                </div>
              );
            })}
          </div>

          {/* Active buffer toolbar */}
          {activeTab ? (
            <div className={styles.editorToolbar}>
              <nav className={styles.breadcrumbNav} aria-label="File path breadcrumb" title={activeTab.path}>
                {activeTab.path.split('/').map((seg, idx, parts) => {
                  const isLast = idx === parts.length - 1;
                  const dirPrefix = parts.slice(0, idx + 1).join('/');
                  if (isLast) {
                    return (
                      <span key={dirPrefix} className={styles.breadcrumb}>
                        {seg}
                      </span>
                    );
                  }
                  return (
                    <span key={dirPrefix} className={styles.breadcrumbNav}>
                      <button
                        type="button"
                        className={styles.breadcrumbSegBtn}
                        title={`Create file inside ${dirPrefix}/`}
                        onClick={() => {
                          setCrudAction({ kind: 'create-file', targetPath: `${dirPrefix}/` });
                          setCrudInput(`${dirPrefix}/`);
                        }}
                      >
                        {seg}
                      </button>
                      <span aria-hidden="true">/</span>
                    </span>
                  );
                })}
              </nav>
              <div className={styles.toolbarActions}>
                <StatusBadge tone="idle" label={activeLanguage} />
                {isActiveMarkdown && !diffMode ? (
                  <div className={styles.explorerModes} role="group" aria-label="Markdown view mode">
                    <button
                      type="button"
                      className={styles.modeBtn}
                      data-active={mdViewMode === 'code'}
                      aria-pressed={mdViewMode === 'code'}
                      onClick={() => setMdViewMode('code')}
                    >
                      Code
                    </button>
                    <button
                      type="button"
                      className={styles.modeBtn}
                      data-active={mdViewMode === 'split'}
                      aria-pressed={mdViewMode === 'split'}
                      onClick={() => setMdViewMode('split')}
                    >
                      Split
                    </button>
                    <button
                      type="button"
                      className={styles.modeBtn}
                      data-active={mdViewMode === 'preview'}
                      aria-pressed={mdViewMode === 'preview'}
                      onClick={() => setMdViewMode('preview')}
                    >
                      Preview
                    </button>
                  </div>
                ) : null}
                {activeTabGitChange ? (
                  <>
                    <Button
                      size="sm"
                      variant={diffMode ? 'primary' : 'secondary'}
                      onClick={() => setDiffMode((m) => !m)}
                    >
                      {diffMode ? 'Show Editor' : 'Git Diff'}
                    </Button>
                    {diffMode ? (
                      <>
                        <Button size="sm" variant="ghost" onClick={() => setDiffStaged((s) => !s)}>
                          {diffStaged ? 'Staged' : 'Working Tree'}
                        </Button>
                        <Button
                          size="sm"
                          variant={diffViewMode === 'hunks' ? 'primary' : 'ghost'}
                          aria-pressed={diffViewMode === 'hunks'}
                          onClick={() => setDiffViewMode('hunks')}
                        >
                          Hunks
                        </Button>
                        <Button
                          size="sm"
                          variant={diffViewMode === 'raw' ? 'primary' : 'ghost'}
                          aria-pressed={diffViewMode === 'raw'}
                          onClick={() => setDiffViewMode('raw')}
                        >
                          Raw
                        </Button>
                      </>
                    ) : null}
                  </>
                ) : null}
                {activeTabDirty ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      setTabs((prev) =>
                        prev.map((t) => (t.path === activeTab.path ? { ...t, content: t.savedContent } : t)),
                      )
                    }
                  >
                    Revert
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="primary"
                  disabled={!activeTabDirty || activeTab.loading}
                  busy={saving}
                  busyLabel="Saving…"
                  onClick={() => void handleSave()}
                  title="Save file (Ctrl+S)"
                >
                  Save
                </Button>
              </div>
            </div>
          ) : null}

          {/* Editor / Diff Host (kept mounted when PTY mode is active to preserve buffer & scroll state) */}
          <div className={styles.editorHost} hidden={ptyMode}>
            {isPxlScript ? (
              <div role="status" aria-label="PXL Pixel-Art Script Mode" className={styles.pxlBanner}>
                <div>
                  <strong>PXL Pixel-Art Script</strong> - opened safely in Code (never auto-executed). Edit sprites and
                  inspect companion PNG renders without launching `.px.js` directly.
                </div>
                {pxlPreviewSrc ? (
                  <img src={pxlPreviewSrc} alt="PXL rendered PNG preview" className={styles.pxlPreviewThumb} />
                ) : null}
              </div>
            ) : null}
            {!activeTab ? (
              <div className={styles.editorPlaceholder}>
                <p>Select a file from the Explorer or press Ctrl+P to jump straight to any file.</p>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setQuickOpenVisible(true);
                    setQuickOpenQuery('');
                    setQuickOpenIndex(0);
                  }}
                >
                  Go to File (Ctrl+P)
                </Button>
              </div>
            ) : activeTab.loading ? (
              <div className={styles.editorPlaceholder}>
                <Skeleton variant="line" lines={6} width="65%" label={`Reading ${activeTab.path}…`} />
              </div>
            ) : activeTab.error ? (
              <div className={styles.editorPlaceholder}>Unable to open file: {activeTab.error}</div>
            ) : diffMode ? (
              diffViewMode === 'hunks' ? (
                <HunkStagingPanel
                  path={activeTab.path}
                  diff={diffState?.diff ?? ''}
                  staged={diffStaged}
                  truncated={diffState?.truncated}
                  loading={diffState?.loading}
                  error={diffState?.error}
                  onStageHunk={handleStageHunk}
                  onDiscardHunk={handleDiscardHunk}
                  onCopyPatch={(patchText, label) => {
                    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                      void navigator.clipboard.writeText(patchText).then(() => {
                        pushReceipt({ tone: 'ok', title: `Copied ${label}`, detail: activeTab.path });
                      });
                    }
                  }}
                />
              ) : (
                <GitDiffSurface
                  path={activeTab.path}
                  diff={diffState?.diff ?? ''}
                  staged={diffStaged}
                  truncated={diffState?.truncated}
                  loading={diffState?.loading}
                  error={diffState?.error}
                />
              )
            ) : isActiveImage ? (
              <ImagePreview
                path={activeTab.path}
                content={activeTab.content}
                byteLen={activeTab.byteLen}
                sessionId={selectedSessionId}
              />
            ) : isActiveMarkdown && mdViewMode === 'preview' ? (
              <div className={styles.mdPreviewHost}>
                <MarkdownPreviewCard path={activeTab.path} source={activeTab.content} />
              </div>
            ) : isActiveMarkdown && mdViewMode === 'split' ? (
              <div className={styles.mdSplitWrap}>
                <CodeEditorSurface
                  path={activeTab.path}
                  content={activeTab.content}
                  language={activeLanguage}
                  jumpTarget={jumpTarget && jumpTarget.path === activeTab.path ? jumpTarget : null}
                  onChange={(nextContent) =>
                    setTabs((prev) => prev.map((t) => (t.path === activeTab.path ? { ...t, content: nextContent } : t)))
                  }
                  onCursorChange={(line, col) => setCursor({ line, col })}
                  onSave={() => void handleSave()}
                />
                <div className={styles.mdSplitPreviewPane}>
                  <MarkdownPreviewCard path={activeTab.path} source={activeTab.content} />
                </div>
              </div>
            ) : (
              <CodeEditorSurface
                path={activeTab.path}
                content={activeTab.content}
                language={activeLanguage}
                jumpTarget={jumpTarget && jumpTarget.path === activeTab.path ? jumpTarget : null}
                onChange={(nextContent) =>
                  setTabs((prev) => prev.map((t) => (t.path === activeTab.path ? { ...t, content: nextContent } : t)))
                }
                onCursorChange={(line, col) => setCursor({ line, col })}
                onSave={() => void handleSave()}
              />
            )}
          </div>

          {ptyMode ? (
            <section className={styles.ptyMainPane} aria-label="Integrated terminal">
              <div className={styles.terminalSubBar}>
                <div className={styles.topBarGroup}>
                  <span className={styles.explorerTitle}>Integrated PTY (Witty VT)</span>
                  <TerminalTabs />
                </div>
                <div className={styles.topBarGroup}>
                  {terminal.available ? (
                    <Button size="sm" variant="secondary" onClick={() => terminal.setCreating(true)}>
                      New terminal
                    </Button>
                  ) : null}
                  <Button size="sm" variant="ghost" onClick={() => setPtyMode(false)}>
                    Back to Editor (Ctrl+Shift+T)
                  </Button>
                </div>
              </div>
              <div className={styles.terminalHostBox}>
                {!terminal.available ? (
                  <div className={styles.editorPlaceholder}>
                    Local PTY terminals require the native Vulpi desktop bridge.
                  </div>
                ) : terminal.sessions.length > 0 ? (
                  <TerminalHost />
                ) : (
                  <div className={styles.editorPlaceholder}>
                    <p>No active PTY terminal session.</p>
                    <Button size="sm" variant="secondary" onClick={() => terminal.setCreating(true)}>
                      Start terminal
                    </Button>
                  </div>
                )}
              </div>
            </section>
          ) : null}

          {/* Collapsible Bottom Drawer: Terminal + Diagnostics */}
          <aside className={styles.drawer} data-open={drawerOpen} aria-label="Workbench drawer">
            <div className={styles.drawerBar}>
              <div className={styles.drawerTabs} role="tablist" aria-label="Drawer panels">
                <button
                  type="button"
                  role="tab"
                  aria-selected={drawerTab === 'diagnostics'}
                  className={styles.drawerTab}
                  data-active={drawerOpen && drawerTab === 'diagnostics'}
                  onClick={() => {
                    setDrawerTab('diagnostics');
                    setDrawerOpen(true);
                  }}
                >
                  Diagnostics ({lspDiagnostics.length + workbenchNotices.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={drawerTab === 'terminal'}
                  className={styles.drawerTab}
                  data-active={drawerOpen && drawerTab === 'terminal'}
                  onClick={() => {
                    setDrawerTab('terminal');
                    setDrawerOpen(true);
                  }}
                >
                  Terminal ({terminal.sessions.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={drawerTab === 'extensions'}
                  className={styles.drawerTab}
                  data-active={drawerOpen && drawerTab === 'extensions'}
                  onClick={() => {
                    setDrawerTab('extensions');
                    setDrawerOpen(true);
                  }}
                >
                  Extensions ({extHostStatus?.activated_ids.length ?? 0}/{extCatalog.length})
                </button>
              </div>
              <Button size="sm" variant="ghost" onClick={() => setDrawerOpen((o) => !o)}>
                {drawerOpen ? 'Collapse' : 'Expand'}
              </Button>
            </div>

            {drawerOpen ? (
              <div className={styles.drawerBody}>
                {drawerTab === 'terminal' ? (
                  terminal.available ? (
                    <div className={styles.terminalWrap}>
                      <div className={styles.terminalSubBar}>
                        <TerminalTabs />
                        <Button size="sm" variant="ghost" onClick={() => terminal.setCreating(true)}>
                          New terminal
                        </Button>
                      </div>
                      <div className={styles.terminalHostBox}>
                        {ptyMode ? (
                          <div className={styles.editorPlaceholder}>
                            <p>Terminal is active in the main PTY view (press Ctrl+Shift+T to switch back).</p>
                          </div>
                        ) : terminal.sessions.length > 0 ? (
                          <TerminalHost />
                        ) : (
                          <div className={styles.editorPlaceholder}>
                            <p>No active PTY terminal session.</p>
                            <Button size="sm" variant="secondary" onClick={() => terminal.setCreating(true)}>
                              Start terminal
                            </Button>
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className={styles.editorPlaceholder}>
                      Local PTY terminals require the native Vulpi desktop bridge.
                    </div>
                  )
                ) : drawerTab === 'extensions' ? (
                  <div className={styles.extensionsPanel}>
                    <div className={styles.extensionsHeader}>
                      <div className={styles.extensionsMeta}>
                        <StatusBadge
                          tone={
                            extHostStatus?.state === 'running'
                              ? 'ok'
                              : extHostStatus?.state === 'error'
                                ? 'err'
                                : 'idle'
                          }
                          label={
                            extHostStatus
                              ? `${extHostStatus.runtime} · ${extHostStatus.state}${extHostStatus.pid > 0 ? ` (${extHostStatus.pid})` : ''}`
                              : capabilities.extensionsHost
                                ? 'standby'
                                : 'unavailable'
                          }
                        />
                        {extHostStatus?.last_error ? (
                          <span className={styles.extensionsError}>{extHostStatus.last_error}</span>
                        ) : null}
                      </div>
                      <div className={styles.toolbarActions}>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={!capabilities.extensionsHost || extBusy}
                          onClick={() => void handleRestartExthost()}
                        >
                          Restart Host
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={!capabilities.extensionsHost || extBusy || extHostStatus?.state !== 'running'}
                          onClick={() => void handleStopExthost()}
                        >
                          Stop Host
                        </Button>
                      </div>
                    </div>

                    <div className={styles.extensionsCommandBar}>
                      <input
                        type="text"
                        className={styles.explorerSearch}
                        aria-label="Extension command ID"
                        placeholder="Execute extension command ID…"
                        value={extCommandInput}
                        onChange={(e) => setExtCommandInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleRunExtensionCommand(extCommandInput);
                          }
                        }}
                      />
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={!capabilities.extensionsHost || extBusy || !extCommandInput.trim()}
                        onClick={() => void handleRunExtensionCommand(extCommandInput)}
                      >
                        Run Command
                      </Button>
                    </div>

                    {extLastOutput ? <div className={styles.extensionsOutput}>{extLastOutput}</div> : null}

                    {extHostStatus && extHostStatus.commands.length > 0 ? (
                      <div className={styles.extensionsCommandChips}>
                        {extHostStatus.commands.slice(0, 12).map((cmd) => (
                          <Button
                            key={cmd.command}
                            size="sm"
                            variant="ghost"
                            disabled={extBusy}
                            onClick={() => void handleRunExtensionCommand(cmd.command)}
                            title={cmd.extension_id ? `${cmd.command} (${cmd.extension_id})` : cmd.command}
                          >
                            {cmd.title || cmd.command}
                          </Button>
                        ))}
                      </div>
                    ) : null}

                    {extCatalog.length === 0 ? (
                      <p className={styles.explorerEmpty}>
                        No VS Code extensions discovered in configured extension directories.
                      </p>
                    ) : (
                      <>
                        <div className={styles.diagnosticsList}>
                          {extCatalogPagination.pageItems.map((ext) => {
                            const isActivated = extHostStatus?.activated_ids.includes(ext.id) ?? false;
                            return (
                              <div key={ext.id} className={styles.diagnosticRow}>
                                <StatusBadge
                                  tone={
                                    isActivated
                                      ? 'ok'
                                      : ext.compatibility === 'incompatible' ||
                                          ext.compatibility === 'unsupported_webview'
                                        ? 'warn'
                                        : 'idle'
                                  }
                                  label={isActivated ? 'active' : ext.compatibility}
                                />
                                <span>
                                  {ext.display_name || ext.id} ({ext.version})
                                </span>
                                {ext.compatibility === 'requires_exthost' && !isActivated ? (
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    disabled={extBusy}
                                    onClick={() => void handleActivateExtension(ext.id)}
                                  >
                                    Activate
                                  </Button>
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                        <Pagination
                          pagination={extCatalogPagination}
                          label="Extensions"
                          itemName="extension"
                          itemNamePlural="extensions"
                          compact
                        />
                      </>
                    )}
                  </div>
                ) : (
                  <div className={styles.diagnosticsList}>
                    {lspDiagnostics.length > 0 ? (
                      <div className={styles.diagFilterBar} role="group" aria-label="Filter diagnostics by severity">
                        {(
                          [
                            { id: 'all', label: `All (${diagCounts.all})` },
                            { id: 'error', label: `Errors (${diagCounts.error})` },
                            { id: 'warning', label: `Warnings (${diagCounts.warning})` },
                            { id: 'info', label: `Info (${diagCounts.info})` },
                          ] as const
                        ).map((pill) => (
                          <button
                            key={pill.id}
                            type="button"
                            className={styles.diagFilterPill}
                            aria-pressed={diagSeverityFilter === pill.id}
                            onClick={() => setDiagSeverityFilter(pill.id)}
                          >
                            {pill.label}
                          </button>
                        ))}
                      </div>
                    ) : null}
                    {filteredDiagnostics.map((item, idx) => (
                      <button
                        key={`${item.path}-${item.line}-${idx}`}
                        type="button"
                        className={styles.diagnosticRowBtn}
                        onClick={() => jumpToLocation(item.path, item.line, item.col)}
                        title={`Jump to ${item.path}:${item.line}:${item.col}`}
                      >
                        <StatusBadge
                          tone={item.severity === 'error' ? 'err' : item.severity === 'warning' ? 'warn' : 'info'}
                          label={item.severity}
                        />
                        <span className={styles.diagnosticLoc}>
                          {item.path}:{item.line}:{item.col}
                        </span>
                        <span className={styles.diagnosticMsg}>{item.message}</span>
                      </button>
                    ))}
                    {workbenchNotices.map((notice, idx) => (
                      <div key={`notice-${idx}`} className={styles.diagnosticRow}>
                        <StatusBadge tone="warn" label="workbench" />
                        <span>{notice}</span>
                      </div>
                    ))}
                    {filteredDiagnostics.length === 0 && workbenchNotices.length === 0 ? (
                      <p className={styles.explorerEmpty}>
                        {lspDiagnostics.length > 0
                          ? `No ${diagSeverityFilter} diagnostics.`
                          : capabilities.lsp
                            ? 'No diagnostics reported by /v1/lsp/diagnostics.'
                            : 'No workbench errors. Backend LSP (/v1/lsp/*) is not active on this server yet - diagnostics will populate automatically when enabled.'}
                      </p>
                    ) : null}
                  </div>
                )}
              </div>
            ) : null}
          </aside>

          {/* Status Bar */}
          <footer className={styles.statusBar}>
            <div className={styles.statusGroup}>
              <span>{capabilities.editor ? 'API: /v1/editor' : 'API: /v1/sessions/workspace'}</span>
              <span>{capabilities.lsp ? 'LSP: connected' : 'LSP: standby'}</span>
              <span>
                {extHostStatus
                  ? `ExtHost: ${extHostStatus.runtime} (${extHostStatus.state})`
                  : capabilities.extensionsHost
                    ? 'ExtHost: standby'
                    : 'ExtHost: off'}
              </span>
              {activeTabDirty ? <span>Unsaved</span> : null}
            </div>
            <div className={styles.statusGroup}>
              {activeTab ? (
                <>
                  <span>
                    Ln {cursor.line}, Col {cursor.col}
                  </span>
                  <span>{activeTab.content.split('\n').length} lines</span>
                  <span>{activeLanguage}</span>
                  <span>UTF-8</span>
                </>
              ) : (
                <span>Ready</span>
              )}
            </div>
          </footer>
        </div>

        {previewOpen ? (
          <aside className={styles.previewSplitColumn} aria-label="Split browser preview">
            <BrowserPreviewPane
              threadId={selectedSessionId}
              onSendToPrompt={(_prompt, element) => {
                pushReceipt({
                  tone: 'ok',
                  title: 'Sent element to Focus composer',
                  detail: element.selector,
                });
              }}
              onClose={() => setPreviewOpen(false)}
            />
          </aside>
        ) : null}
      </div>

      {/* Ctrl+P Go-to-File Quick Switcher */}
      {quickOpenVisible ? (
        <div className={styles.quickOpenBackdrop} role="dialog" aria-modal="true" aria-label="Go to file">
          <button
            type="button"
            className={styles.quickOpenDismiss}
            aria-label="Close file switcher"
            onClick={() => setQuickOpenVisible(false)}
          />
          <div className={styles.quickOpenDialog}>
            <div className={styles.quickOpenTabs} role="tablist" aria-label="Quick Open mode">
              {(['files', 'search', 'commands'] as const).map((tabKey) => (
                <button
                  key={tabKey}
                  type="button"
                  role="tab"
                  aria-selected={quickOpenTab === tabKey}
                  className={styles.quickOpenTab}
                  data-active={quickOpenTab === tabKey}
                  onClick={() => {
                    setQuickOpenTab(tabKey);
                    setQuickOpenIndex(0);
                    quickOpenInputRef.current?.focus();
                  }}
                >
                  {tabKey === 'files' ? 'Files' : tabKey === 'search' ? 'Search' : 'Commands'}
                </button>
              ))}
              <span className={styles.quickOpenMatchCount} role="status" aria-live="polite">
                {quickOpenTab === 'files'
                  ? `${quickOpenMatches.length} of ${files.length} files`
                  : quickOpenTab === 'search'
                    ? `${quickOpenSearchMatches.length} matches`
                    : `${quickOpenCommands.length} commands`}
              </span>
            </div>
            <input
              ref={quickOpenInputRef}
              type="text"
              className={styles.quickOpenInput}
              aria-label="Search workspace files by name or path"
              placeholder={
                quickOpenTab === 'files'
                  ? 'Type a file name or path to open…'
                  : quickOpenTab === 'search'
                    ? 'Search across full repository…'
                    : 'Filter workbench commands…'
              }
              value={quickOpenQuery}
              onChange={(e) => {
                setQuickOpenQuery(e.target.value);
                setQuickOpenIndex(0);
              }}
              onKeyDown={(e) => {
                const listLen =
                  quickOpenTab === 'files'
                    ? quickOpenMatches.length
                    : quickOpenTab === 'search'
                      ? quickOpenSearchMatches.length
                      : quickOpenCommands.length;
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setQuickOpenIndex((i) => Math.min(i + 1, Math.max(0, listLen - 1)));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setQuickOpenIndex((i) => Math.max(0, i - 1));
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  if (quickOpenTab === 'files' && quickOpenMatches[quickOpenIndex]) {
                    const chosen = quickOpenMatches[quickOpenIndex];
                    setQuickOpenVisible(false);
                    void openFile(chosen.path);
                  } else if (quickOpenTab === 'search' && quickOpenSearchMatches[quickOpenIndex]) {
                    const chosen = quickOpenSearchMatches[quickOpenIndex];
                    setQuickOpenVisible(false);
                    jumpToLocation(chosen.path, chosen.line, 1);
                  } else if (quickOpenTab === 'commands' && quickOpenCommands[quickOpenIndex]) {
                    setQuickOpenVisible(false);
                    quickOpenCommands[quickOpenIndex].run();
                  }
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setQuickOpenVisible(false);
                }
              }}
            />
            {quickOpenTab === 'search' ? (
              <div className={styles.searchFlagsRow} role="group" aria-label="Quick open search options">
                <button
                  type="button"
                  className={styles.searchFlagBtn}
                  aria-pressed={searchCaseSensitive}
                  onClick={() => setSearchCaseSensitive((v) => !v)}
                >
                  Aa
                </button>
                <button
                  type="button"
                  className={styles.searchFlagBtn}
                  aria-pressed={searchWholeWord}
                  onClick={() => setSearchWholeWord((v) => !v)}
                >
                  ab
                </button>
                <button
                  type="button"
                  className={styles.searchFlagBtn}
                  aria-pressed={searchRegex}
                  onClick={() => setSearchRegex((v) => !v)}
                >
                  .*
                </button>
              </div>
            ) : null}
            <div className={styles.quickOpenList} role="listbox" aria-label="Matching workspace files">
              {quickOpenTab === 'files' ? (
                quickOpenMatches.length === 0 ? (
                  <p className={styles.explorerEmpty}>No files match &ldquo;{quickOpenQuery}&rdquo;.</p>
                ) : (
                  quickOpenMatches.map((match, idx) => {
                    const badge = gitStatusBadge(changesByPath.get(match.path));
                    return (
                      <button
                        key={match.path}
                        id={`quick-open-item-${idx}`}
                        type="button"
                        role="option"
                        aria-selected={idx === quickOpenIndex}
                        className={styles.quickOpenItem}
                        data-selected={idx === quickOpenIndex}
                        onMouseEnter={() => setQuickOpenIndex(idx)}
                        onClick={() => {
                          setQuickOpenVisible(false);
                          void openFile(match.path);
                        }}
                      >
                        <span>{match.name}</span>
                        <span className={styles.quickOpenDir}>
                          {match.dir || '.'}{' '}
                          {badge ? (
                            <span className={styles.gitBadge} data-status={badge}>
                              {badge}
                            </span>
                          ) : null}
                        </span>
                      </button>
                    );
                  })
                )
              ) : quickOpenTab === 'search' ? (
                quickOpenSearchMatches.length === 0 ? (
                  <p className={styles.explorerEmpty}>No matching lines or files.</p>
                ) : (
                  quickOpenSearchMatches.map((hit, idx) => (
                    <button
                      key={`${hit.path}:${hit.line}:${idx}`}
                      id={`quick-open-item-${idx}`}
                      type="button"
                      role="option"
                      aria-selected={idx === quickOpenIndex}
                      className={styles.quickOpenItem}
                      data-selected={idx === quickOpenIndex}
                      onMouseEnter={() => setQuickOpenIndex(idx)}
                      onClick={() => {
                        setQuickOpenVisible(false);
                        jumpToLocation(hit.path, hit.line, 1);
                      }}
                    >
                      <span>{hit.preview}</span>
                      <span className={styles.quickOpenDir}>
                        {hit.path}:{hit.line}
                      </span>
                    </button>
                  ))
                )
              ) : quickOpenCommands.length === 0 ? (
                <p className={styles.explorerEmpty}>No commands match.</p>
              ) : (
                quickOpenCommands.map((cmd, idx) => (
                  <button
                    key={cmd.id}
                    id={`quick-open-item-${idx}`}
                    type="button"
                    role="option"
                    aria-selected={idx === quickOpenIndex}
                    className={styles.quickOpenItem}
                    data-selected={idx === quickOpenIndex}
                    onMouseEnter={() => setQuickOpenIndex(idx)}
                    onClick={() => {
                      setQuickOpenVisible(false);
                      cmd.run();
                    }}
                  >
                    <span>{cmd.label}</span>
                    <span className={styles.quickOpenDir}>{cmd.hint}</span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      ) : null}

      <NewSessionDialog />
    </section>
  );
}
