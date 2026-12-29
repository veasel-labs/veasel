import { useMemo, useState } from 'react';
import { useMemoryList } from '../../data/memory';
import type { MemoryEntry } from '../../lib/api';
import { Button, Pagination, Panel, Select, StatusBadge, TextInput, usePagination } from '../../ui';
import styles from './world.module.css';

interface GraphNode {
  id: string;
  label: string;
  kind: 'memory' | 'entity';
  x: number;
  y: number;
  entry?: MemoryEntry;
}

interface GraphEdge {
  from: string;
  to: string;
}

function entityKeysForEntry(entry: MemoryEntry): string[] {
  return [
    ...(entry.provenance?.project ? [`project:${entry.provenance.project}`] : []),
    ...(entry.tags ?? []).map((t) => `tag:${t}`),
  ];
}

export function buildMemoryBipartiteGraph(entries: readonly MemoryEntry[]) {
  const entityMap = new Map<string, GraphNode>();
  const memoryNodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];

  entries.forEach((entry, idx) => {
    const memId = `mem:${entry.id}`;
    memoryNodes.push({
      id: memId,
      label: entry.title,
      kind: 'memory',
      x: 72,
      y: 28 + idx * 32,
      entry,
    });
    const entities = [
      ...(entry.provenance?.project ? [`project:${entry.provenance.project}`] : []),
      ...(entry.tags ?? []).slice(0, 4).map((t) => `tag:${t}`),
    ];
    for (const entKey of entities) {
      if (!entityMap.has(entKey)) {
        const entIdx = entityMap.size;
        entityMap.set(entKey, {
          id: entKey,
          label: entKey.replace(/^(project|tag):/, ''),
          kind: 'entity',
          x: 268,
          y: 28 + entIdx * 32,
        });
      }
      edges.push({ from: memId, to: entKey });
    }
  });

  const entityNodes = [...entityMap.values()];
  const height = Math.max(140, Math.max(memoryNodes.length, entityNodes.length) * 32 + 28);
  return { memoryNodes, entityNodes, edges, height };
}

const MEMORY_GRAPH_PAGE_SIZE = 10;

export function MemoryGraphPanel({
  initialEntries,
  onClose,
}: {
  workspace?: string;
  initialEntries?: MemoryEntry[];
  onClose?: () => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [entityFilter, setEntityFilter] = useState('all');

  const memoryQuery = useMemoryList({
    enabled: initialEntries === undefined,
  });

  const entries = useMemo(
    () =>
      Array.isArray(initialEntries)
        ? initialEntries
        : Array.isArray(memoryQuery.data?.entries)
          ? memoryQuery.data.entries
          : [],
    [initialEntries, memoryQuery.data?.entries],
  );

  const entityOptions = useMemo(() => {
    const keys = new Set<string>();
    for (const entry of entries) {
      for (const key of entityKeysForEntry(entry)) {
        keys.add(key);
      }
    }
    return [...keys].sort((a, b) => a.localeCompare(b));
  }, [entries]);

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((entry) => {
      if (entityFilter !== 'all' && !entityKeysForEntry(entry).includes(entityFilter)) {
        return false;
      }
      if (!q) return true;
      const haystack =
        `${entry.title} ${entry.snippet} ${entry.kind} ${entry.provenance?.project ?? ''} ${(entry.tags ?? []).join(' ')}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [entries, entityFilter, search]);

  const pagination = usePagination(filteredEntries, MEMORY_GRAPH_PAGE_SIZE, `${search}|${entityFilter}`);
  const graph = useMemo(() => buildMemoryBipartiteGraph(pagination.pageItems), [pagination.pageItems]);

  const nodeById = useMemo(() => {
    const map = new Map<string, GraphNode>();
    for (const n of [...graph.memoryNodes, ...graph.entityNodes]) map.set(n.id, n);
    return map;
  }, [graph]);

  const selectedNode = selectedId ? (nodeById.get(selectedId) ?? null) : null;
  const selectedMemoryEntry = useMemo(() => {
    if (selectedNode?.entry) return selectedNode.entry;
    if (selectedId?.startsWith('mem:')) {
      const entryId = selectedId.slice(4);
      return filteredEntries.find((e) => e.id === entryId) ?? entries.find((e) => e.id === entryId) ?? null;
    }
    return null;
  }, [entries, filteredEntries, selectedId, selectedNode]);

  const linkedMemoriesForEntity = useMemo(() => {
    if (!selectedNode || selectedNode.kind !== 'entity') return [];
    return filteredEntries.filter((entry) => entityKeysForEntry(entry).includes(selectedNode.id));
  }, [filteredEntries, selectedNode]);

  return (
    <Panel
      title="Memory Knowledge Graph"
      meta={`${filteredEntries.length} memories / ${graph.entityNodes.length} tags & projects`}
      actions={
        onClose ? (
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
        ) : undefined
      }
    >
      {entries.length === 0 ? (
        <p className={styles.emptyNotice}>No workspace memories recorded yet.</p>
      ) : (
        <div className={styles.memoryGraphLayout}>
          <div className={styles.memoryGraphControls}>
            <TextInput
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search memories..."
              aria-label="Search memories"
            />
            <Select
              value={entityFilter}
              onChange={(e) => setEntityFilter(e.target.value)}
              aria-label="Filter by tag or project"
            >
              <option value="all">All tags &amp; projects</option>
              {entityOptions.map((key) => (
                <option key={key} value={key}>
                  {key.startsWith('project:') ? `Project: ${key.slice(8)}` : `Tag: ${key.slice(4)}`}
                </option>
              ))}
            </Select>
          </div>

          {filteredEntries.length === 0 ? (
            <p className={styles.emptyNotice}>No memories match the current search or tag filter.</p>
          ) : (
            <>
              <svg
                width="100%"
                height={graph.height}
                viewBox={`0 0 360 ${graph.height}`}
                role="img"
                aria-label="Memory bipartite knowledge graph"
              >
                {graph.edges.map((edge, idx) => {
                  const from = nodeById.get(edge.from);
                  const to = nodeById.get(edge.to);
                  if (!from || !to) return null;
                  const active = selectedId === edge.from || selectedId === edge.to;
                  return (
                    <line
                      key={idx}
                      x1={from.x}
                      y1={from.y}
                      x2={to.x}
                      y2={to.y}
                      stroke={active ? 'var(--accent-amber)' : 'var(--border-strong)'}
                      strokeWidth={active ? 2 : 1}
                      strokeOpacity={active ? 0.95 : 0.45}
                    />
                  );
                })}
                {[...graph.memoryNodes, ...graph.entityNodes].map((node) => {
                  const active = selectedId === node.id;
                  const nodeKindLabel =
                    node.kind === 'memory'
                      ? `Memory: ${node.label}`
                      : node.id.startsWith('project:')
                        ? `Project: ${node.label}`
                        : `Tag: ${node.label}`;
                  return (
                    <g
                      key={node.id}
                      style={{ cursor: 'pointer' }}
                      tabIndex={0}
                      role="button"
                      aria-label={nodeKindLabel}
                      aria-pressed={active}
                      onClick={() => setSelectedId(node.id)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          setSelectedId(node.id);
                        }
                      }}
                    >
                      <title>{nodeKindLabel}</title>
                      <circle
                        cx={node.x}
                        cy={node.y}
                        r={active ? 7 : 5.5}
                        fill={node.kind === 'memory' ? 'var(--accent-amber)' : 'var(--accent-cyan)'}
                      />
                      <text
                        x={node.kind === 'memory' ? node.x - 10 : node.x + 10}
                        y={node.y + 3}
                        textAnchor={node.kind === 'memory' ? 'end' : 'start'}
                        fontSize="10"
                        fill="var(--text-primary)"
                      >
                        {node.label.slice(0, 16)}
                      </text>
                    </g>
                  );
                })}
              </svg>

              <Pagination
                pagination={pagination}
                label="Memory graph"
                itemName="memory"
                itemNamePlural="memories"
                compact
              />

              {selectedMemoryEntry ? (
                <div className={styles.memoryGraphDetail} role="status">
                  <strong>{selectedMemoryEntry.title}</strong>
                  <StatusBadge tone="info" label={selectedMemoryEntry.kind} />
                  <p>{selectedMemoryEntry.snippet}</p>
                  <span>{selectedMemoryEntry.provenance?.file}</span>
                </div>
              ) : selectedNode && selectedNode.kind === 'entity' ? (
                <div className={styles.memoryGraphDetail} role="status">
                  <strong>{selectedNode.label}</strong>
                  <StatusBadge tone="info" label={selectedNode.id.startsWith('project:') ? 'project' : 'tag'} />
                  <span>
                    {linkedMemoriesForEntity.length}{' '}
                    {linkedMemoriesForEntity.length === 1 ? 'linked memory' : 'linked memories'}
                  </span>
                  <ul className={styles.memoryGraphLinkedList}>
                    {linkedMemoriesForEntity.map((entry) => (
                      <li key={entry.id}>
                        <button
                          type="button"
                          className={styles.memoryGraphLinkedBtn}
                          onClick={() => setSelectedId(`mem:${entry.id}`)}
                        >
                          {entry.title}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </>
          )}
        </div>
      )}
    </Panel>
  );
}
