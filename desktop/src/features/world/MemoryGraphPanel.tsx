import { useMemo, useState } from 'react';
import { useMemoryList } from '../../data/memory';
import type { MemoryEntry } from '../../lib/api';
import { Button, Panel, StatusBadge } from '../../ui';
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

export function buildMemoryBipartiteGraph(entries: readonly MemoryEntry[]) {
  const limited = entries.slice(0, 12);
  const entityMap = new Map<string, GraphNode>();
  const memoryNodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];

  limited.forEach((entry, idx) => {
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
      ...(entry.tags ?? []).slice(0, 2).map((t) => `tag:${t}`),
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

export function MemoryGraphPanel({
  initialEntries,
  onClose,
}: {
  workspace?: string;
  initialEntries?: MemoryEntry[];
  onClose?: () => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);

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
  const graph = useMemo(() => buildMemoryBipartiteGraph(entries), [entries]);
  const nodeById = useMemo(() => {
    const map = new Map<string, GraphNode>();
    for (const n of [...graph.memoryNodes, ...graph.entityNodes]) map.set(n.id, n);
    return map;
  }, [graph]);
  const selectedNode = selectedId ? (nodeById.get(selectedId) ?? null) : null;

  return (
    <Panel
      title="Memory Knowledge Graph"
      meta={`${graph.memoryNodes.length} memories / ${graph.entityNodes.length} tags & projects`}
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
              return (
                <g key={node.id} style={{ cursor: 'pointer' }} onClick={() => setSelectedId(node.id)}>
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
          {selectedNode?.entry ? (
            <div className={styles.memoryGraphDetail} role="status">
              <strong>{selectedNode.entry.title}</strong>
              <StatusBadge tone="info" label={selectedNode.entry.kind} />
              <p>{selectedNode.entry.snippet}</p>
              <span>{selectedNode.entry.provenance?.file}</span>
            </div>
          ) : null}
        </div>
      )}
    </Panel>
  );
}
