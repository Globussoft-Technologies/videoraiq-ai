import React, { useState, useMemo, useEffect, useRef, memo } from 'react';
import {
  Search,
  SearchX,
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  List as ListIcon,
  Loader2,
} from 'lucide-react';
import moment from 'moment';
import { toast } from 'sonner';
import ProfilesTable from './ProfilesTable';
import DateRangePicker from './DateRangePicker';
import PresetDateRangePicker from '@/components/PresetDateRangePicker';
import StatCards from './StatCards';
import { paginateRows } from '@/pages/SolderLine/pagination';

const PAGE_SIZE_OPTIONS = [12, 20, 60, 100];
export const DEFAULT_LOG_PAGE_SIZE = PAGE_SIZE_OPTIONS[0];

/**
 * Reusable table/grid wrapper for the log pages. Theme-aware (dark/light) via
 * CSS vars: search, date-range filter, grid/table toggle, server/client
 * pagination, rows-per-page. The table header row always renders so row/table
 * view always shows the column headings; the "no logs" illustration appears
 * below the table when the result set is empty.
 */
const ReusableTablePage = ({
  data,
  columns,
  searchKeys,
  children,
  searchQuery,
  onSearchChange,
  startDate,
  endDate,
  onDateRangeChange,
  minDate,
  maxDate,
  attendanceLogsCount,
  currentPage,
  setCurrentPage,
  onPageChange,
  loading,
  loadError,
  onRetry,
  from,
  gridCard,
  recentlyViewedId,
  recentlyViewedEventKey,
  highlightRowId,
  autoExpandRowKey,
  autoExpandPulse = 0,
  recentlyViewedIndex,
  recentlyViewedPulse = 0,
  viewMode,
  onViewModeChange,
  limit: limitProp,
  onLimitChange,
  stats,
  statsVariant = 'default',
  secondaryToolbar,
  dateFilterActions,
  datePickerVariant,
  renderExpandedRow,
  onPaginatedDataChange,
  showSearch = true,
  searchPlaceholder = 'Search',
  showDateRange = true,
  tableContainerClassName = '',
  tableHeaderClassName = '',
}) => {
  const [internalSearchInput, setInternalSearchInput] = useState('');
  const [internalViewMode, setInternalViewMode] = useState('table');
  const [internalLimit, setInternalLimit] = useState(DEFAULT_LOG_PAGE_SIZE);
  const [pageInput, setPageInput] = useState('');
  const [rowsMenuOpen, setRowsMenuOpen] = useState(false);
  const pendingScrollId = useRef(null);
  const lastPreviewScroll = useRef(null);
  const [internalDateRange, setInternalDateRange] = useState({ start: null, end: null });

  const currentViewMode = typeof viewMode === 'string' ? viewMode : internalViewMode;
  const setViewMode = typeof onViewModeChange === 'function' ? onViewModeChange : setInternalViewMode;
  const hasGrid = typeof gridCard === 'function';
  const showGrid = hasGrid && currentViewMode === 'grid';

  const searchInput = typeof searchQuery === 'string' ? searchQuery : internalSearchInput;
  const setSearchInput = typeof onSearchChange === 'function' ? onSearchChange : setInternalSearchInput;

  const limit = typeof limitProp === 'number' ? limitProp : internalLimit;
  const setLimit =
    typeof onLimitChange === 'function'
      ? (v) => {
          const anchor = Number.isInteger(recentlyViewedIndex) ? recentlyViewedIndex : (currentPage - 1) * limit;
          const targetPage = Math.min(Math.max(1, Math.ceil((useServerPagination ? attendanceLogsCount : filtered.length) / v)), Math.floor(anchor / v) + 1);
          pendingScrollId.current = recentlyViewedId == null ? null : { id: recentlyViewedId, page: targetPage, limit: v, oldData: data };
          onLimitChange(v);
          setCurrentPage(targetPage);
        }
      : (v) => {
          setInternalLimit(v);
          setCurrentPage(1);
        };

  const propStart = startDate ? moment(startDate).startOf('day').toDate() : null;
  const propEnd = endDate ? moment(endDate).endOf('day').toDate() : null;
  const dateRange = startDate || endDate ? { start: propStart, end: propEnd } : internalDateRange;

  const setDateRange = (range) => {
    if (!range) return;
    const normalized = {
      start: range.start ? moment(range.start).endOf('day').toDate() : null,
      end: range.end ? moment(range.end).endOf('day').toDate() : null,
    };
    if (typeof onDateRangeChange === 'function') onDateRangeChange(normalized);
    else setInternalDateRange(normalized);
  };

  const filtered = useMemo(() => {
    if (!searchInput) return data || [];
    const q = String(searchInput).toLowerCase();
    return (data || []).filter((item) =>
      (searchKeys || []).some((key) => {
        const v = item?.[key];
        if (v === null || v === undefined) return false;
        return String(v).toLowerCase().includes(q);
      })
    );
  }, [data, searchKeys, searchInput]);

  const useServerPagination =
    typeof attendanceLogsCount === 'number' && attendanceLogsCount >= 0;
  const totalPages = useServerPagination
    ? Math.max(1, Math.ceil(attendanceLogsCount / limit))
    : Math.max(1, Math.ceil((filtered || []).length / limit));

  const paginated = useMemo(() => {
    if (useServerPagination) return data || [];
    return paginateRows(filtered || [], currentPage, limit).pageRows;
  }, [filtered, currentPage, limit, data, useServerPagination]);

  useEffect(() => {
    const pending = pendingScrollId.current;
    if (loading || !pending || currentPage !== pending.page || limit !== pending.limit || (useServerPagination && data === pending.oldData)) return;
    const selector = showGrid ? '[data-recent-log-card]' : '[data-recent-log-row]';
    const target = [...document.querySelectorAll(selector)]
      .find((node) => (showGrid ? node.dataset.recentLogCard : node.dataset.recentLogRow) === String(pending.id));
    if (!target) return;
    pendingScrollId.current = null;
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [loading, paginated, currentPage, limit, data, useServerPagination, showGrid]);

  // A page can contain more cards than fit in the viewport (for example, 12
  // rows with only eight cards visible). When the image viewer closes, bring
  // the last card the user reached back into view instead of leaving it below
  // the fold. This is intentionally independent of the selected page size.
  useEffect(() => {
    if (recentlyViewedId == null || !recentlyViewedPulse) return;
    const scrollKey = `${recentlyViewedId}:${recentlyViewedPulse}`;
    if (lastPreviewScroll.current === scrollKey) return;
    let secondFrame;
    const frame = requestAnimationFrame(() => {
      secondFrame = requestAnimationFrame(() => {
        const eventTarget = recentlyViewedEventKey && [...document.querySelectorAll('[data-recent-log-event]')]
          .find((node) => node.dataset.recentLogEvent === recentlyViewedEventKey);
        const selector = showGrid ? '[data-recent-log-card]' : '[data-recent-log-row]';
        const target = eventTarget || [...document.querySelectorAll(selector)]
          .find((node) => (showGrid ? node.dataset.recentLogCard : node.dataset.recentLogRow) === String(recentlyViewedId));
        if (!target) return;
        lastPreviewScroll.current = scrollKey;
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      if (secondFrame) cancelAnimationFrame(secondFrame);
    };
  }, [showGrid, recentlyViewedId, recentlyViewedEventKey, recentlyViewedPulse, paginated]);

  useEffect(() => {
    onPaginatedDataChange?.(paginated);
  }, [onPaginatedDataChange, paginated]);

  useEffect(() => {
    if (!useServerPagination && currentPage > totalPages) setCurrentPage(totalPages);
  }, [useServerPagination, currentPage, totalPages, setCurrentPage]);

  const handlePageChange = (page) => {
    if (page < 1 || page > totalPages) return;
    setCurrentPage(page);
    if (useServerPagination && typeof onPageChange === 'function') onPageChange(page);
  };

  const handleGoToPage = () => {
    const raw = String(pageInput).trim();
    if (!raw) return;
    if (!/^[1-9]\d*$/.test(raw)) {
      toast.error('You can only enter positive numbers');
      setPageInput('');
      return;
    }
    const page = parseInt(raw, 10);
    const clamped = Math.min(Math.max(page, 1), totalPages);
    handlePageChange(clamped);
    setPageInput('');
  };

  useEffect(() => {
    setCurrentPage(1);
    if (useServerPagination && typeof onPageChange === 'function') onPageChange(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput, startDate, endDate]);

  const isEmpty = (paginated || []).length === 0;
  const DateFilter = datePickerVariant === 'preset' ? PresetDateRangePicker : DateRangePicker;

  return (
    <div className="w-full min-w-0 flex flex-1 flex-col">
      {Array.isArray(stats) && stats.length > 0 && (
        <div data-tour="log-stats" className="mb-[18px]">
          <StatCards stats={stats} variant={statsVariant} />
        </div>
      )}
      <div className="w-full min-w-0 flex flex-1 flex-col bg-[var(--bg1)] border border-[var(--bd)] rounded-[16px] p-3 sm:p-5 space-y-4">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center gap-3">
          {showSearch && <div data-tour="log-search" className="relative w-full md:w-[240px] flex items-center h-10 rounded-[10px] bg-[var(--bg2)] border border-[var(--bd)] hover:border-[var(--violet)] focus-within:border-[var(--violet)] focus-within:ring-2 focus-within:ring-[var(--violet)]/15 transition-colors">
            <Search className="absolute left-3 w-4 h-4 text-[var(--tx3)] pointer-events-none" />
            <input type="text" placeholder={searchPlaceholder} aria-label={searchPlaceholder} className="w-full h-full bg-transparent border-0 outline-none pl-9 pr-3 text-sm text-[var(--tx)] placeholder:text-[var(--tx3)]" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
          </div>}

          {showDateRange && from !== 'visibility' && (
            <div data-tour="log-daterange" className="flex items-center">
              <DateFilter
                startDate={dateRange.start}
                endDate={dateRange.end}
                minDate={minDate}
                maxDate={maxDate}
                onRangeChange={(range) => setDateRange(range)}
              />
            </div>
          )}

          {dateFilterActions}

          <div className="w-full md:flex md:items-center md:ml-auto md:w-auto gap-3 flex flex-wrap">
            {hasGrid && (
              <div data-tour="log-viewmode" className="flex items-center gap-[3px] bg-[var(--bg2)] border border-[var(--bd)] rounded-[8px] p-[3px] h-10">
                <button
                  type="button"
                  onClick={() => setViewMode('table')}
                  className={`flex items-center gap-1.5 h-full px-3 rounded-[6px] text-xs font-semibold transition-colors cursor-pointer ${
                    currentViewMode === 'table'
                      ? 'vq-primary-gradient bg-gradient-to-br from-[var(--blue)] to-[var(--violet)] text-white shadow-sm'
                      : 'text-[var(--tx2)] hover:text-[var(--tx)]'
                  }`}
                  title="List view"
                  aria-label="List view"
                >
                  <ListIcon className="w-3.5 h-3.5" />
                  List
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  className={`flex items-center gap-1.5 h-full px-3 rounded-[6px] text-xs font-semibold transition-colors cursor-pointer ${
                    currentViewMode === 'grid'
                      ? 'vq-primary-gradient bg-gradient-to-br from-[var(--blue)] to-[var(--violet)] text-white shadow-sm'
                      : 'text-[var(--tx2)] hover:text-[var(--tx)]'
                  }`}
                  title="Grid view"
                  aria-label="Grid view"
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  Grid
                </button>
              </div>
            )}
            {children ? (
              <div data-tour="log-actions" className="flex flex-wrap items-center gap-3">
                {children}
              </div>
            ) : null}
          </div>
        </div>

        {secondaryToolbar ? <div>{secondaryToolbar}</div> : null}

        {loadError && !loading && (
          <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--bd)] bg-[var(--bg2)] p-4 text-sm text-[var(--tx)]">
            <span>{loadError}</span>
            <button
              type="button"
              onClick={onRetry}
              className="rounded-lg border border-[var(--bd)] px-3 py-1.5 font-semibold hover:border-[var(--brand)]"
            >
              Retry
            </button>
          </div>
        )}

        {/* Content */}
        {loading ? (
          <div className="flex flex-1 items-center justify-center">
            <Loader2 className="w-10 h-10 text-[var(--brand)] animate-spin" />
          </div>
        ) : (
          <>
            {showGrid ? (
              !isEmpty && (
                <div className="grid gap-2.5 sm:gap-6" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, max(300px, calc(25% - 18px))), 1fr))' }}>
                  {(paginated || []).map((item, idx) => (
                    <div key={`${item?.id ?? item?._id ?? item?.email ?? idx}:${recentlyViewedId === (item?.id ?? item?._id) ? recentlyViewedPulse : 0}`} data-recent-log-card={item?.id ?? item?._id} className={`min-w-0${recentlyViewedId != null && recentlyViewedId === (item?.id ?? item?._id) && recentlyViewedPulse ? ' log-card-flash' : ''}`}>
                      {gridCard(item, idx)}
                    </div>
                  ))}
                </div>
              )
            ) : (
              <div data-tour="log-table" className={`w-full shrink-0 overflow-x-auto rounded-xl border border-[var(--bd)] ${tableContainerClassName}`}>
                <ProfilesTable
                  data={paginated}
                  columns={columns}
                  loading={false}
                  recentlyViewedId={highlightRowId === undefined ? recentlyViewedId : highlightRowId}
                  recentlyViewedPulse={recentlyViewedPulse}
                  autoExpandRowKey={autoExpandRowKey}
                  autoExpandPulse={autoExpandPulse}
                  renderExpandedRow={renderExpandedRow}
                  headerClassName={tableHeaderClassName}
                />
              </div>
            )}
            {isEmpty && !loadError && (
              <div className="flex flex-1 flex-col items-center justify-center py-16">
                <div className="w-16 h-16 rounded-full bg-[var(--bg2)] border border-[var(--bd)] flex items-center justify-center mb-4">
                  <SearchX className="w-7 h-7 text-[var(--tx3)]" />
                </div>
                <p
                  className="text-[18px] font-semibold text-[var(--tx)]"
                  style={{ fontFamily: 'var(--disp)' }}
                >
                  No logs found
                </p>
                <p className="text-sm text-[var(--tx3)] mt-1.5 max-w-[320px] text-center">
                  There are no records for the selected date range or filters. Try widening the range
                  or clearing filters.
                </p>
              </div>
            )}
          </>
        )}
      </div>

      {/* Footer */}
      {!loading && !isEmpty && (
        <div className="relative z-10 mt-4 grid grid-cols-1 lg:grid-cols-3 items-center gap-4">
          <div
            data-tour="log-total"
            className={`text-sm text-[var(--tx2)] bg-[var(--bg2)] px-3 py-1.5 font-normal rounded-[8px] w-fit inline-flex items-center gap-2 ${
              from === 'visibility' ? 'invisible' : ''
            }`}
          >
            Total logs -{' '}
            <span className="text-[var(--violet)] font-semibold bg-[var(--violet)]/10 px-2.5 py-1 rounded-md">
              {useServerPagination ? attendanceLogsCount ?? 0 : (filtered || []).length}
            </span>
          </div>

          <div data-tour="log-pagination" className="flex items-center justify-center gap-2">
            <button
              onClick={() => handlePageChange(currentPage - 1)}
              disabled={currentPage === 1}
              className={`flex items-center justify-center w-8 h-8 rounded ${
                currentPage === 1
                  ? 'text-[var(--tx3)] cursor-not-allowed'
                  : 'text-[var(--tx2)] hover:bg-[var(--bg2)] cursor-pointer'
              }`}
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            {(() => {
              const pages = [];
              const maxVisiblePages = 5;
              if (totalPages <= maxVisiblePages) {
                for (let i = 1; i <= totalPages; i++) pages.push(i);
              } else if (currentPage <= 3) {
                for (let i = 1; i <= 4; i++) pages.push(i);
                if (totalPages > 5) pages.push('...');
                pages.push(totalPages);
              } else if (currentPage >= totalPages - 2) {
                pages.push(1);
                if (totalPages > 5) pages.push('...');
                for (let i = totalPages - 3; i <= totalPages; i++) pages.push(i);
              } else {
                pages.push(1, '...');
                for (let i = currentPage - 1; i <= currentPage + 1; i++) pages.push(i);
                pages.push('...', totalPages);
              }
              return pages.map((page, index) =>
                page === '...' ? (
                  <span
                    key={`ellipsis-${index}`}
                    className="flex items-center justify-center w-8 h-8 text-[var(--tx3)]"
                  >
                    ...
                  </span>
                ) : (
                  <button
                    key={page}
                    onClick={() => handlePageChange(page)}
                    className={`flex items-center justify-center w-8 h-8 rounded text-sm font-medium cursor-pointer ${
                      currentPage === page
                        ? 'bg-gradient-to-br from-[var(--blue)] to-[var(--violet)] text-white'
                        : 'text-[var(--tx2)] hover:bg-[var(--bg2)]'
                    }`}
                  >
                    {page}
                  </button>
                )
              );
            })()}

            <button
              onClick={() => handlePageChange(currentPage + 1)}
              disabled={currentPage === totalPages}
              className={`flex items-center justify-center w-8 h-8 rounded ${
                currentPage === totalPages
                  ? 'text-[var(--tx3)] cursor-not-allowed'
                  : 'text-[var(--tx2)] hover:bg-[var(--bg2)] cursor-pointer'
              }`}
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center justify-center lg:justify-end gap-3">
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-[var(--tx2)] whitespace-nowrap">Go to:</span>
              <input
                type="text"
                inputMode="numeric"
                pattern="[1-9][0-9]*"
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleGoToPage()}
                placeholder="Page"
                className="h-9 w-16 border border-[var(--bd)] rounded-lg text-xs text-[var(--tx)] bg-[var(--bg2)] px-2 focus:outline-none focus:border-[var(--brand)]"
              />
              <button
                type="button"
                onClick={handleGoToPage}
                disabled={String(pageInput).trim() === ''}
                className="h-9 px-3 rounded-lg text-xs font-medium bg-gradient-to-br from-[var(--blue)] to-[var(--violet)] text-white cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed hover:opacity-95 transition-opacity"
              >
                Go
              </button>
            </div>

            <div data-tour="log-rows" className="relative z-20 flex items-center gap-1.5">
              <span className="text-xs text-[var(--tx2)] whitespace-nowrap">Rows:</span>
              <button
                type="button"
                aria-label="Rows per page"
                aria-expanded={rowsMenuOpen}
                onClick={() => setRowsMenuOpen((open) => !open)}
                className="h-9 min-w-10 border border-[var(--bd)] rounded-lg text-xs text-[var(--tx)] bg-[var(--bg2)] px-2 cursor-pointer focus:outline-none focus:border-[var(--brand)]"
              >
                {limit}
              </button>
              {rowsMenuOpen && <div role="menu" aria-label="Rows per page" className="absolute bottom-full right-0 z-50 mb-1 min-w-14 overflow-hidden rounded-lg border border-[var(--bd)] bg-[var(--bg1solid)] shadow-lg">
                {[...new Set([...PAGE_SIZE_OPTIONS, limit])].sort((a, b) => a - b).map((size) => (
                  <button key={size} type="button" role="menuitemradio" aria-checked={size === limit}
                    onClick={() => { setRowsMenuOpen(false); if (size !== limit) setLimit(size); }}
                    className={`block w-full px-3 py-1.5 text-left text-xs cursor-pointer ${size === limit ? 'bg-[var(--blue)] text-white' : 'text-[var(--tx)] hover:bg-[var(--bg2)]'}`}
                  >{size}</button>
                ))}
              </div>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default memo(ReusableTablePage);
