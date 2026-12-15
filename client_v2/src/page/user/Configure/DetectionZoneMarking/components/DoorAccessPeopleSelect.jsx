import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, Plus, Search, X } from 'lucide-react';
import RegisterForm from '@/pages/RegisterUser/RegisterForm';
import { authorizedUsers } from '@/pages/RegisterUser/Api';

const PAGE_SIZE = 25;
const BULK_PAGE_SIZE = 100;
const SELECTED_PREVIEW_COUNT = 6;
const EMPTY_IDS = [];
const activeUsers = { status: 'active' };
const personName = person => [person.firstName, person.lastName].filter(Boolean).join(' ') || person.userName || person.emp_id || person._id;
const normalizeSearch = search => search.trim().replace(/\s+/g, ' ');

async function fetchPeople(skip, limit, search, filters) {
  const result = await authorizedUsers(skip, limit, search, filters);
  if (result?.body?.status !== 'success') throw new Error('Could not load authorized users.');
  return result.body.data;
}

export default function DoorAccessPeopleSelect({ value = EMPTY_IDS, onChange, disabled, error }) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [selectedExpanded, setSelectedExpanded] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [search, setSearch] = useState('');
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [page, setPage] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [people, setPeople] = useState([]);
  const [selectedNames, setSelectedNames] = useState({});
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [selectingAll, setSelectingAll] = useState(false);
  const [bulkMessage, setBulkMessage] = useState('');
  const bulkRequest = useRef(null);
  const query = normalizeSearch(search);
  const hasMore = people.length < total;
  const hiddenSelectedCount = value.length - SELECTED_PREVIEW_COUNT;
  const visibleSelected = selectedExpanded ? value : value.slice(0, SELECTED_PREVIEW_COUNT);
  const selectionDisabled = disabled || selectingAll;

  useEffect(() => {
    setSelectingAll(false);
    return () => { bulkRequest.current = null; };
  }, [disabled, value]);

  useEffect(() => {
    if (!value.length) return undefined;
    let current = true;
    fetchPeople(0, value.length, '', { personIds: value }).then(({ users }) => {
      if (current) setSelectedNames(Object.fromEntries(users.map(person => [person._id, personName(person)])));
    }).catch(() => {});
    return () => { current = false; };
  }, [value]);

  useEffect(() => {
    if (!open) return undefined;
    let current = true;
    setLoading(true);
    setLoadError(false);
    const timer = setTimeout(async () => {
      try {
        const result = await fetchPeople(page * PAGE_SIZE, PAGE_SIZE, query, {
          ...activeUsers,
          ...(verifiedOnly ? { verified: true } : {}),
        });
        if (!current) return;
        setPeople(previous => page ? [...previous, ...result.users] : result.users);
        setTotal(result.totalCount);
      } catch {
        if (current) setLoadError(true);
      } finally {
        if (current) setLoading(false);
      }
    }, page ? 0 : 200);
    return () => { current = false; clearTimeout(timer); };
  }, [open, page, refresh, query, verifiedOnly]);

  function resetResults() {
    setPage(0);
    setPeople([]);
    setTotal(0);
    setLoadError(false);
    setBulkMessage('');
    setLoading(true);
  }

  function loadMore() {
    if (loading || loadError || !hasMore) return;
    setLoading(true);
    setPage(page + 1);
  }

  function setPerson(person, checked) {
    setSelectedNames(previous => ({ ...previous, [person._id]: personName(person) }));
    onChange(checked ? [...new Set([...value, person._id])] : value.filter(id => id !== person._id));
  }

  function cancelSelectAll() {
    bulkRequest.current = null;
    setSelectingAll(false);
    setBulkMessage('');
  }

  function closeDropdown() {
    cancelSelectAll();
    setOpen(false);
  }

  async function selectAll() {
    if (bulkRequest.current) return;
    const request = {};
    bulkRequest.current = request;
    setSelectingAll(true);
    setBulkMessage('');
    const matches = [];
    let matchCount;

    try {
      do {
        const { users, totalCount } = await fetchPeople(matches.length, BULK_PAGE_SIZE, query, {
          ...activeUsers,
          verified: true,
        });
        if (bulkRequest.current !== request) return;
        if (!users.length) break;
        matches.push(...users);
        matchCount = totalCount;
      } while (matches.length < matchCount);

      if (!matches.length) {
        setBulkMessage('No verified users to select.');
        return;
      }
      setSelectedNames(previous => ({
        ...previous,
        ...Object.fromEntries(matches.map(person => [person._id, personName(person)])),
      }));
      onChange([...new Set([...value, ...matches.map(person => person._id)])]);
    } catch {
      if (bulkRequest.current === request) setBulkMessage('Could not select all users. Try again.');
    } finally {
      if (bulkRequest.current === request) {
        bulkRequest.current = null;
        setSelectingAll(false);
      }
    }
  }

  return (
    <div className="grid gap-2 text-xs text-[var(--tx)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold">Authorized users *</span>
        <button type="button" disabled={selectionDisabled} onClick={() => { closeDropdown(); setRegistering(true); }}
          className="inline-flex items-center gap-1 font-semibold text-[var(--blue)] disabled:opacity-50">
          <Plus size={14} /> Create user
        </button>
      </div>
      <button type="button" aria-expanded={open} aria-controls={open ? listId : undefined} aria-invalid={!!error}
        disabled={disabled} onClick={() => {
          if (open) closeDropdown();
          else { resetResults(); setOpen(true); }
        }}
        className="flex min-h-9 items-center justify-between rounded-lg border border-[var(--bd)] bg-[var(--bg2)] px-3">
        {value.length ? `${value.length} selected` : 'Select authorized users'}
        <ChevronDown size={14} />
      </button>
      {!!value.length && <div className="flex flex-wrap gap-1">
        {visibleSelected.map(id => (
          <button key={id} type="button" disabled={selectionDisabled}
            aria-label={`Remove ${selectedNames[id] || id}`}
            className="inline-flex items-center gap-1 rounded bg-[var(--bg2)] px-2 py-1 text-[var(--blue)]"
            onClick={() => onChange(value.filter(selected => selected !== id))}>
            {selectedNames[id] || id}<X size={12} />
          </button>
        ))}
        {hiddenSelectedCount > 0 && (
          <button type="button" aria-expanded={selectedExpanded}
            className="cursor-pointer rounded border border-[var(--bd)] bg-[var(--bg2)] px-2 py-1 font-semibold text-[var(--blue)] hover:underline"
            onClick={() => setSelectedExpanded(expanded => !expanded)}>
            {selectedExpanded ? 'Show less' : `+${hiddenSelectedCount} more`}
          </button>
        )}
      </div>}
      {error && <p role="alert" className="text-red-500">{error}</p>}
      {open && (
        <div id={listId} className="overflow-hidden rounded-lg border border-[var(--bd)] bg-[var(--bg1solid)]"
          onKeyDown={event => { if (event.key === 'Escape') closeDropdown(); }}>
          <label className="flex items-center gap-2 border-b border-[var(--bd)] px-3">
            <Search size={14} aria-hidden="true" />
            <input autoFocus aria-label="Search authorized users" placeholder="Search by name or employee ID"
              className="h-9 w-full bg-transparent outline-none" value={search} disabled={selectionDisabled}
              onChange={event => {
                const nextSearch = event.target.value;
                if (normalizeSearch(nextSearch) !== query) resetResults();
                setSearch(nextSearch);
              }} />
          </label>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--bd)] px-3 py-2">
            <span role="status" className="text-[var(--tx3)]">
              {(!loading || people.length > 0) && !loadError &&
                `Showing ${people.length} of ${total} ${query ? 'matching ' : ''}${verifiedOnly ? 'verified ' : 'active '}users`}
            </span>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={verifiedOnly} disabled={selectionDisabled} onChange={event => {
                resetResults();
                setVerifiedOnly(event.target.checked);
              }} />
              Verified only
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-[var(--bd)] px-3 py-2">
            <button type="button" disabled={selectionDisabled || loading || loadError || !total}
              className="font-semibold text-[var(--blue)] enabled:cursor-pointer enabled:hover:underline disabled:opacity-50"
              onClick={selectAll}>
              {query ? 'Select all matches' : 'Select all'}
            </button>
            <button type="button" disabled={disabled || (!value.length && !selectingAll)}
              className="font-semibold text-[var(--blue)] enabled:cursor-pointer enabled:hover:underline disabled:opacity-50"
              onClick={() => {
                cancelSelectAll();
                setSelectedExpanded(false);
                if (value.length) onChange([]);
              }}>
              Remove all
            </button>
            {(selectingAll || bulkMessage) && (
              <span role="status" className="text-[var(--tx3)]">
                {selectingAll ? 'Selecting verified users…' : bulkMessage}
              </span>
            )}
          </div>
          <div className="max-h-[180px] overflow-y-auto" onScroll={event => {
            const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
            if (scrollHeight - scrollTop - clientHeight < 36) loadMore();
          }}>
            {people.map(person => (
              <label key={person._id} className="flex h-9 items-center gap-2 px-3 hover:bg-[var(--bg2)]">
                <input type="checkbox" checked={value.includes(person._id)} disabled={selectionDisabled || person.verified !== true}
                  onChange={event => setPerson(person, event.target.checked)} />
                <span className="truncate">{personName(person)}</span>
                {person.emp_id && <span className="text-[var(--tx3)]">{person.emp_id}</span>}
                {person.verified !== true && <span className="ml-auto shrink-0 text-[var(--tx3)]">Face verification required</span>}
              </label>
            ))}
            {loading && <p role="status" className="px-3 py-2">Loading users…</p>}
            {!loading && !loadError && !people.length && <p className="px-3 py-2">No registered users found.</p>}
            {!loading && loadError && <button type="button" className="px-3 py-2 text-[var(--blue)]"
              onClick={() => setRefresh(count => count + 1)}>Could not load users. Retry</button>}
            {!loading && !loadError && hasMore && <button type="button"
              className="px-3 py-2 text-[var(--blue)]" onClick={loadMore}>Load more</button>}
          </div>
        </div>
      )}
      {registering && <RegisterForm defaultOpen onClose={() => setRegistering(false)}
        onCreated={person => {
          setPerson(person, true);
          resetResults();
          setSearch('');
          setRegistering(false);
          setOpen(true);
        }} />}
    </div>
  );
}
