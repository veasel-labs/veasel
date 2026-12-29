import { useId, useState } from 'react';
import { Button, Select, TextInput } from './primitives';
import styles from './ui.module.css';

interface PageControls {
  page: number;
  pageCount: number;
  firstItem: number;
  lastItem: number;
  totalItems: number;
  setPage: (page: number) => void;
}

/** Page numbers are one-based. A changed reset key starts a new result set. */
export function usePagination<T>(items: readonly T[], pageSize: number, resetKey?: string) {
  const [selection, setSelection] = useState({ resetKey, page: 1 });
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const page = selection.resetKey === resetKey ? Math.min(selection.page, pageCount) : 1;
  if (selection.resetKey !== resetKey || selection.page !== page) {
    setSelection({ resetKey, page });
  }
  const start = (page - 1) * pageSize;
  const end = Math.min(start + pageSize, items.length);
  return {
    page,
    pageCount,
    pageItems: items.slice(start, end),
    firstItem: items.length === 0 ? 0 : start + 1,
    lastItem: end,
    totalItems: items.length,
    setPage: (next: number) => setSelection({ resetKey, page: Math.max(1, Math.min(next, pageCount)) }),
  };
}

export function Pagination({
  pagination,
  label,
  itemName = 'result',
  itemNamePlural = `${itemName}s`,
  compact = false,
  pageSize,
  pageSizeOptions,
  onPageSizeChange,
}: {
  pagination: PageControls;
  label: string;
  itemName?: string;
  itemNamePlural?: string;
  compact?: boolean;
  pageSize?: number;
  pageSizeOptions?: readonly number[];
  onPageSizeChange?: (size: number) => void;
}) {
  const { page, pageCount, firstItem, lastItem, totalItems, setPage } = pagination;
  const pageId = useId();
  const pageSizeId = useId();
  const [pageEntry, setPageEntry] = useState<{ page: number; count: number; value: string } | null>(null);
  if (totalItems === 0) return null;
  const atStart = page === 1;
  const atEnd = page === pageCount;
  const entry = pageEntry?.page === page && pageEntry.count === pageCount ? pageEntry.value : '';
  const jump = () => {
    if (/^\d+$/.test(entry)) setPage(Number(entry));
    setPageEntry(null);
  };
  const showPageSize =
    !compact &&
    typeof pageSize === 'number' &&
    Array.isArray(pageSizeOptions) &&
    pageSizeOptions.length > 1 &&
    typeof onPageSizeChange === 'function' &&
    totalItems > Math.min(...pageSizeOptions);

  return (
    <div className={styles.pagination} data-compact={compact ? 'true' : undefined}>
      <p role="status" aria-atomic="true" className={styles.paginationRange}>
        {pageCount > 1
          ? `${firstItem}-${lastItem} of ${totalItems} ${itemNamePlural}`
          : `${totalItems} ${totalItems === 1 ? itemName : itemNamePlural}`}
      </p>
      {pageCount > 1 || showPageSize ? (
        <nav aria-label={`${label} pagination`} className={styles.paginationControls}>
          {showPageSize ? (
            <div className={styles.paginationJump}>
              <label htmlFor={pageSizeId}>Per page</label>
              <Select
                id={pageSizeId}
                value={pageSize}
                onChange={(event) => onPageSizeChange(Number(event.target.value))}
              >
                {pageSizeOptions.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </Select>
            </div>
          ) : null}
          {pageCount > 1 ? (
            <>
              <Button size="sm" aria-disabled={atStart} onClick={() => !atStart && setPage(page - 1)}>
                {compact ? 'Prev' : 'Previous'}
              </Button>
              {compact ? (
                <span className={styles.paginationJump} aria-live="polite">
                  {page} / {pageCount}
                </span>
              ) : pageCount <= 50 ? (
                <div className={styles.paginationJump}>
                  <label htmlFor={pageId}>Page</label>
                  <Select
                    id={pageId}
                    aria-describedby={`${pageId}-total`}
                    value={page}
                    onChange={(event) => setPage(Number(event.target.value))}
                  >
                    {Array.from({ length: pageCount }, (_, index) => (
                      <option key={index + 1} value={index + 1}>
                        {index + 1}
                      </option>
                    ))}
                  </Select>
                  <span id={`${pageId}-total`}>of {pageCount}</span>
                </div>
              ) : (
                <div className={styles.paginationJump}>
                  <label htmlFor={pageId}>Page</label>
                  <TextInput
                    className={styles.paginationInput}
                    id={pageId}
                    inputMode="numeric"
                    aria-describedby={`${pageId}-total`}
                    value={pageEntry?.page === page && pageEntry.count === pageCount ? entry : String(page)}
                    onFocus={(event) => event.target.select()}
                    onChange={(event) => setPageEntry({ page, count: pageCount, value: event.target.value })}
                    onBlur={jump}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        jump();
                      }
                    }}
                  />
                  <span id={`${pageId}-total`}>of {pageCount}</span>
                  <Button size="sm" onClick={jump}>
                    Go
                  </Button>
                </div>
              )}
              <Button size="sm" aria-disabled={atEnd} onClick={() => !atEnd && setPage(page + 1)}>
                Next
              </Button>
            </>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}
