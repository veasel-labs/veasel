import { useState } from 'react';
import type { DiscoveredSkill } from '../../data/workspace-capabilities';
import { Button, ButtonRow, EmptyState, Field, Mono, Pagination, Select, TextInput, usePagination } from '../../ui';
import styles from './providers.module.css';

export function WorkspaceSkillList({ skills }: { skills: DiscoveredSkill[] }) {
  const [search, setSearch] = useState('');
  const [source, setSource] = useState('');
  const [scope, setScope] = useState('');
  const [pageSize, setPageSize] = useState(8);
  const [density, setDensity] = useState<'detailed' | 'compact'>('detailed');
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});

  const sources = [...new Set(skills.map((skill) => skill.source).filter(Boolean))].sort();
  const scopes = [...new Set(skills.map((skill) => skill.scope).filter(Boolean))].sort();
  const needle = search.trim().toLocaleLowerCase();
  const filtered = skills.filter((skill) => {
    const text = `${skill.name} ${skill.key} ${skill.description} ${skill.source} ${skill.scope}`;
    return (
      (!source || skill.source === source) &&
      (!scope || skill.scope === scope) &&
      text.toLocaleLowerCase().includes(needle)
    );
  });
  const pagination = usePagination(filtered, pageSize, JSON.stringify([needle, source, scope, pageSize]));

  if (skills.length === 0) return <EmptyState icon="library" title="No skills discovered for this workspace." />;

  const toggleExpanded = (key: string) => {
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className={styles.skillBrowser}>
      <div className={styles.skillFilters}>
        <Field label="Search skills">
          {(control) => (
            <TextInput
              {...control}
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Name, description, or source"
            />
          )}
        </Field>
        <Field label="Source">
          {(control) => (
            <Select {...control} value={source} onChange={(event) => setSource(event.target.value)}>
              <option value="">All sources</option>
              {sources.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Scope">
          {(control) => (
            <Select {...control} value={scope} onChange={(event) => setScope(event.target.value)}>
              <option value="">All scopes</option>
              {scopes.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>

      <div className={styles.skillToolbarRow}>
        {sources.length > 1 ? (
          <div className={styles.skillSourcePills} role="group" aria-label="Quick source filter">
            <Button
              size="sm"
              variant={source === '' ? 'primary' : 'ghost'}
              aria-pressed={source === ''}
              onClick={() => setSource('')}
            >
              All ({skills.length})
            </Button>
            {sources.map((value) => {
              const count = skills.filter((item) => item.source === value).length;
              return (
                <Button
                  key={value}
                  size="sm"
                  variant={source === value ? 'primary' : 'ghost'}
                  aria-pressed={source === value}
                  onClick={() => setSource(source === value ? '' : value)}
                >
                  {value} ({count})
                </Button>
              );
            })}
          </div>
        ) : (
          <span />
        )}
        <ButtonRow>
          <Button
            size="sm"
            variant={density === 'detailed' ? 'secondary' : 'ghost'}
            aria-pressed={density === 'detailed'}
            onClick={() => setDensity('detailed')}
          >
            Detailed
          </Button>
          <Button
            size="sm"
            variant={density === 'compact' ? 'secondary' : 'ghost'}
            aria-pressed={density === 'compact'}
            onClick={() => setDensity('compact')}
          >
            Compact
          </Button>
        </ButtonRow>
      </div>

      {filtered.length === 0 ? (
        <div className={styles.skillEmpty}>
          <p role="status">No skills match these filters.</p>
          <Button
            size="sm"
            onClick={() => {
              setSearch('');
              setSource('');
              setScope('');
            }}
          >
            Clear filters
          </Button>
        </div>
      ) : (
        <ul className={styles.skillList} aria-label="Discovered skills">
          {pagination.pageItems.map((skill) => {
            const expanded = Boolean(expandedKeys[skill.key]);
            return (
              <li key={skill.key} className={styles.skillRow} data-density={density}>
                <div className={styles.skillIdentity}>
                  <strong>
                    <Mono>{skill.name}</Mono>
                  </strong>
                  {skill.description ? (
                    <button
                      type="button"
                      className={styles.skillDescription}
                      aria-expanded={expanded}
                      data-expanded={expanded ? 'true' : undefined}
                      title={expanded ? 'Click to collapse description' : 'Click to expand description'}
                      onClick={() => toggleExpanded(skill.key)}
                    >
                      {skill.description}
                    </button>
                  ) : null}
                </div>
                <div className={styles.skillOrigin}>
                  {[skill.source, skill.scope].filter(Boolean).join(' · ')}
                  {density === 'detailed' ? (
                    <small>
                      {skill.allowed_tools_declared
                        ? `Declared tools: ${skill.allowed_tools.join(', ') || 'empty list'}`
                        : 'No allowlist declared'}
                    </small>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <Pagination
        pagination={pagination}
        label="Workspace skills"
        itemName="skill"
        pageSize={pageSize}
        pageSizeOptions={[8, 16, 32]}
        onPageSizeChange={setPageSize}
      />
    </div>
  );
}
