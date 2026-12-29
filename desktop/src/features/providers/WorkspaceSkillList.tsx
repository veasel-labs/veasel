import { useState } from 'react';
import type { DiscoveredSkill } from '../../data/workspace-capabilities';
import { Button, EmptyState, Field, Mono, Pagination, Select, TextInput, usePagination } from '../../ui';
import styles from './providers.module.css';

export function WorkspaceSkillList({ skills }: { skills: DiscoveredSkill[] }) {
  const [search, setSearch] = useState('');
  const [source, setSource] = useState('');
  const [scope, setScope] = useState('');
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
  const pagination = usePagination(filtered, 8, JSON.stringify([needle, source, scope]));

  if (skills.length === 0) return <EmptyState icon="library" title="No skills discovered for this workspace." />;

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
          {pagination.pageItems.map((skill) => (
            <li key={skill.key} className={styles.skillRow}>
              <div className={styles.skillIdentity}>
                <strong>
                  <Mono>{skill.name}</Mono>
                </strong>
                {skill.description ? <p>{skill.description}</p> : null}
              </div>
              <div className={styles.skillOrigin}>
                {[skill.source, skill.scope].filter(Boolean).join(' · ')}
                <small>
                  {skill.allowed_tools_declared
                    ? `Declared tools: ${skill.allowed_tools.join(', ') || 'empty list'}`
                    : 'No allowlist declared'}
                </small>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Pagination pagination={pagination} label="Workspace skills" itemName="skill" />
    </div>
  );
}
