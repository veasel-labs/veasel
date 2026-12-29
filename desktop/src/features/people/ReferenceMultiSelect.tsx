import { useMemo, useState, type KeyboardEvent } from 'react';
import { Button, Pagination, TextInput, usePagination, type FieldControlProps } from '../../ui';
import styles from './people.module.css';

export interface ReferenceOption {
  value: string;
  label: string;
  detail?: string;
  searchText?: string;
}

export function ReferenceMultiSelect({
  control,
  values,
  options,
  loading = false,
  error,
  allowCustom = false,
  emptyLabel = 'No catalog options are available.',
  groupLabel = 'Available options',
  searchPlaceholder = 'Search available options',
  itemName = 'option',
  onChange,
}: {
  control: FieldControlProps;
  values: string[];
  options: ReferenceOption[];
  loading?: boolean;
  error?: string;
  allowCustom?: boolean;
  emptyLabel?: string;
  groupLabel?: string;
  searchPlaceholder?: string;
  itemName?: string;
  onChange: (values: string[]) => void;
}) {
  const [search, setSearch] = useState('');
  const [showSelected, setShowSelected] = useState(false);
  const [custom, setCustom] = useState('');
  const selected = useMemo(() => new Set(values), [values]);
  const optionLabelByValue = useMemo(() => {
    const map = new Map<string, string>();
    for (const option of options) map.set(option.value, option.label);
    return map;
  }, [options]);
  const needle = search.trim().toLocaleLowerCase();
  const filtered = options.filter((option) => {
    const text = `${option.label} ${option.value} ${option.detail ?? ''} ${option.searchText ?? ''}`;
    return (!showSelected || selected.has(option.value)) && text.toLocaleLowerCase().includes(needle);
  });
  const knownValues = new Set(options.map((option) => option.value));
  const unknown = values.filter((value) => !knownValues.has(value));
  const available = usePagination(filtered, 5, `${showSelected}:${needle}`);
  const saved = usePagination(unknown, 3);

  const toggle = (value: string) => {
    if (selected.has(value)) {
      onChange(values.filter((item) => item !== value));
      return;
    }
    if (values.length < 32) onChange([...values, value]);
  };

  const addCustom = () => {
    const value = custom.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(value) || selected.has(value) || values.length >= 32) return;
    onChange([...values, value]);
    setCustom('');
  };

  return (
    <div className={styles.referencePicker}>
      <TextInput
        {...control}
        type="search"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.preventDefault();
        }}
        placeholder={searchPlaceholder}
      />
      <div className={styles.referenceToolbar}>
        <div className={styles.referenceMeta} role="status">
          {values.length} of 32 selected
        </div>
        <div className={styles.referenceToolbarActions}>
          {values.length > 0 ? (
            <Button type="button" size="sm" variant="ghost" onClick={() => onChange([])}>
              Clear all
            </Button>
          ) : null}
          <label className={styles.referenceFilter}>
            <input type="checkbox" checked={showSelected} onChange={(event) => setShowSelected(event.target.checked)} />
            Selected only
          </label>
        </div>
      </div>
      {values.length > 0 ? (
        <div className={styles.chipList} aria-label={`Selected ${groupLabel.toLocaleLowerCase()}`}>
          {values.map((value) => {
            const label = optionLabelByValue.get(value) ?? value;
            return (
              <span key={value} className={styles.chip}>
                <span>{label}</span>
                <button
                  type="button"
                  className={styles.chipRemove}
                  aria-label={`Remove ${label}`}
                  onClick={() => toggle(value)}
                >
                  ×
                </button>
              </span>
            );
          })}
        </div>
      ) : null}
      {error ? (
        <p className={styles.referenceNotice} role="status">
          {error} Existing selections are preserved.
        </p>
      ) : null}
      {unknown.length > 0 ? (
        <fieldset className={styles.referenceGroup}>
          <legend className={styles.referenceGroupLabel}>Saved references outside the current catalog</legend>
          <ul className={styles.referenceOptions}>
            {saved.pageItems.map((value) => (
              <li key={value}>
                <label className={styles.referenceOption} aria-label={`${value}, not in the current catalog`}>
                  <input type="checkbox" checked onChange={() => toggle(value)} />
                  <span>
                    <strong>{value}</strong>
                    <small>Not in the current catalog · preserved until removed</small>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <Pagination
            pagination={saved}
            label={`Saved ${groupLabel.toLocaleLowerCase()}`}
            itemName={itemName}
            compact
          />
        </fieldset>
      ) : null}
      <fieldset className={styles.referenceGroup}>
        <legend className={styles.referenceGroupLabel}>{loading ? 'Loading catalog…' : groupLabel}</legend>
        {filtered.length > 0 ? (
          <ul className={styles.referenceOptions}>
            {available.pageItems.map((option) => (
              <li key={option.value}>
                <label className={styles.referenceOption} aria-label={option.label}>
                  <input
                    type="checkbox"
                    checked={selected.has(option.value)}
                    disabled={!selected.has(option.value) && values.length >= 32}
                    onChange={() => toggle(option.value)}
                  />
                  <span>
                    <strong>{option.label}</strong>
                    <small>{option.detail ?? option.value}</small>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        ) : !loading && !error ? (
          <p className={styles.referenceEmpty} role="status">
            {needle
              ? `No ${itemName}s match this search.`
              : showSelected
                ? `No catalog ${itemName}s selected.`
                : emptyLabel}
          </p>
        ) : null}
        <Pagination pagination={available} label={groupLabel} itemName={itemName} compact />
      </fieldset>
      {allowCustom ? (
        <div className={styles.referenceCustom}>
          <TextInput
            value={custom}
            onChange={(event) => setCustom(event.target.value)}
            maxLength={128}
            pattern="[A-Za-z0-9][A-Za-z0-9._:/-]*"
            placeholder="Add one reference ID"
            aria-label="Custom capability reference"
            disabled={values.length >= 32}
            onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                addCustom();
              }
            }}
          />
          <Button type="button" size="sm" disabled={!custom.trim() || values.length >= 32} onClick={addCustom}>
            Add reference
          </Button>
        </div>
      ) : null}
    </div>
  );
}
