import { IS_NWTECHS, defaultBrandName } from '@/lib/branding';
import { useEffect, useRef, useState } from 'react';
import {
  Search,
  CirclePlus,
  Trash,
  Trash2,
  User,
  FilePlus,
  LayoutGrid,
  List,
  Link as LinkIcon,
  CircleAlert,
  CircleCheck,
  Copy,
  Check,
  Ban,
  RefreshCw,
} from 'lucide-react';
import { toast } from 'sonner';
import * as XLSX from 'xlsx';
import { Input } from '@/components/ui/input';
import ConfirmationModal from '@/components/DeleteConfirmation';
import getAccessToken from '@/utils/getAccessToken';
import { useTheme } from '@/theme/ThemeContext';
import { usePermissions } from '@/context/PermissionContext';
import { useSocket } from '@/context/SocketContext';
import RegisterForm from './RegisterForm';
import RegisterUserCard from './RegisterUserCard';
import VerifyUserDialog from './VerifyUserDialog';
import ImportEmpUsersModal from './ImportEmpUsers';
import { UserDetailModal } from './UserDetailModal';
import MultiSelect from '@/components/MultiSelect';
import UsersListView from './UsersListView';
import BulkUploadModal from './BulkUploadModal';
import GenerateRegLinkModal, { buildRegistrationLink } from './GenerateRegLinkModal';
import UsersPagination from './UsersPagination';
import {
  authorizedUsers,
  getFilterDepartments,
  fetchDepartments,
  getEmployeeLocations,
  delete_user,
  delete_all_users,
  bulkUploadUsers,
  updateAuthorizedUserStatus,
  getRegistrationLink,
  terminateRegistrationLink,
} from './Api';
import { stripPlaceholderEmail, displayEmail } from './displayEmail';
import { getUserStatus } from './UserListItems';

const nasUrl = import.meta.env.VITE_BACKEND;
/* Decode a JWT payload without a dependency. */
const decodeJwt = (token) => {
  try {
    return JSON.parse(atob(token.split('.')[1]));
  } catch {
    return null;
  }
};

const deleteErrorMessage = (error, fallback) => {
  const data = error?.response?.data;
  const message = data?.body?.message
    || data?.message
    || data?.detail
    || data?.body?.error
    || (!error?.response && error?.message);

  if (typeof message === 'string' && message.trim()) return message;
  if (message && typeof message === 'object') return JSON.stringify(message);
  return fallback;
};

const normalizeEmployeeSearch = (value) => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();

const matchesEmployeeSearch = (user, query) => {
  const terms = normalizeEmployeeSearch(query).split(' ').filter(Boolean);
  const fields = [
    normalizeEmployeeSearch(`${user.firstName || ''} ${user.lastName || ''}`),
    normalizeEmployeeSearch(user.userName),
    normalizeEmployeeSearch(user.email),
  ];
  return terms.every((term) => fields.some((field) => field.includes(term)));
};

const AddProfile = () => {
  const { theme } = useTheme();
  const token = getAccessToken();
  const decodedtoken = token ? decodeJwt(token) : null;
  const { permissions } = usePermissions();
  const { socket } = useSocket() || {};
  const canCreateUsers = permissions?.Users?.create;
  const canEditUsers = permissions?.Users?.edit;
  const canDeleteUsers = permissions?.Users?.delete;

  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [showSearchSuggestions, setShowSearchSuggestions] = useState(false);
  const usersRequestId = useRef(0);
  const searchInputRef = useRef(null);
  const suggestionListRef = useRef(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [usersRefreshKey, setUsersRefreshKey] = useState(0);
  const [limit, setLimit] = useState(12);
  const [editUser, setEditUser] = useState(null);
  const [viewMode, setViewMode] = useState('grid');

  const [locations, setLocations] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [formDepartments, setFormDepartments] = useState([]);
  const [selectedLocations, setSelectedLocations] = useState([]);
  const [selectedDepartments, setSelectedDepartments] = useState([]);
  const [statusFilter, setStatusFilter] = useState('active');
  const [verificationFilter, setVerificationFilter] = useState(null);

  const [selectedUserIds, setSelectedUserIds] = useState([]);
  const [openDeleteConfirm, setOpenDeleteConfirm] = useState(false);
  const [deleteTargetIds, setDeleteTargetIds] = useState([]);
  const [deleting, setDeleting] = useState(false);
  const [openDeleteAllConfirm, setOpenDeleteAllConfirm] = useState(false);
  const [deletingAll, setDeletingAll] = useState(false);

  const [statusConfirm, setStatusConfirm] = useState(null); // { userId, name, email, currentStatus }
  const [statusActionLoading, setStatusActionLoading] = useState(false);

  const [showImportModal, setShowImportModal] = useState(false);
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [showRegLinkModal, setShowRegLinkModal] = useState(false);
  const [registrationLink, setRegistrationLink] = useState(null);
  const [registrationLinkTerminated, setRegistrationLinkTerminated] = useState(false);
  const [regLinkCopied, setRegLinkCopied] = useState(false);
  const [terminatingRegLink, setTerminatingRegLink] = useState(false);
  const [bulkLoading, setBulkLoading] = useState(false);
  const [selectedFileName, setSelectedFileName] = useState('');
  const [uploadErrors, setUploadErrors] = useState([]);

  const [selectedUser, setSelectedUser] = useState(null);
  const [isUserModalOpen, setIsUserModalOpen] = useState(false);

  // debounce search
  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search);
      setCurrentPage(1);
    }, 500);
    return () => clearTimeout(t);
  }, [search]);

  const loadLocations = async () => {
    try {
      const resp = await getEmployeeLocations();
      const locs = resp?.data?.body?.data?.locations || [];
      setLocations(locs.map((loc) => ({ id: loc.locationName, label: loc.locationName })).filter((l) => l.id));
    } catch (error) {
      console.error('Error fetching locations:', error);
    }
  };

  const loadDepartments = async () => {
    try {
      const data = {};
      if (selectedLocations.length > 0) data.selectedLocations = selectedLocations;
      const resp = await getFilterDepartments(data);
      if (resp?.status === 'success') {
        const dept = resp?.data || [];
        setDepartments(dept.map((d) => ({ id: d._id, label: d.departmentName })));
      }
    } catch (error) {
      console.error('Error fetching departments:', error);
    }
  };

  // Raw departments ({ _id, departmentName }) for the inline Register New User form dropdown.
  const loadFormDepartments = async () => {
    try {
      const res = await fetchDepartments(0, 100, '');
      if (res?.data?.body?.status === 'success') {
        setFormDepartments(res.data.body.data.data || []);
      }
    } catch (error) {
      console.error('Error fetching departments:', error);
    }
  };

  const fetchUsers = async () => {
    const requestId = ++usersRequestId.current;
    setLoading(true);
    try {
      const skip = (currentPage - 1) * limit;
      const data = {};
      if (selectedLocations.length > 0) data.locations = selectedLocations;
      if (selectedDepartments.length > 0) data.departmentIds = selectedDepartments;
      if (statusFilter) data.status = statusFilter;
      if (verificationFilter === 'verified') data.verified = true;
      if (verificationFilter === 'not_verified') data.verified = false;
      const normalizedQuery = normalizeEmployeeSearch(debouncedSearch);
      if (normalizedQuery.includes(' ')) {
        // The API searches userName/email, while cards show firstName + lastName.
        // Read the filtered roster so names absent from userName are not missed.
        const batchSize = 100;
        const firstResult = await authorizedUsers(0, batchSize, '', data);
        if (requestId !== usersRequestId.current) return;
        if (firstResult?.body?.status !== 'success') throw new Error('Employee search failed');
        const candidates = [...(firstResult.body.data.users || [])];
        const candidateCount = firstResult.body.data.totalCount || 0;
        for (let offset = batchSize; offset < candidateCount; offset += batchSize) {
          const nextResult = await authorizedUsers(offset, batchSize, '', data);
          if (requestId !== usersRequestId.current) return;
          if (nextResult?.body?.status !== 'success') throw new Error('Employee search failed');
          candidates.push(...(nextResult.body.data.users || []));
        }
        const seen = new Set();
        const matches = candidates.filter((user) => {
          const id = String(user._id || user.id || '');
          if (id && seen.has(id)) return false;
          if (id) seen.add(id);
          return matchesEmployeeSearch(user, normalizedQuery);
        });
        setUsers(matches.slice(skip, skip + limit).map(stripPlaceholderEmail));
        setTotalCount(matches.length);
        setTotalPages(Math.max(1, Math.ceil(matches.length / limit)));
        return;
      }
      const result = await authorizedUsers(skip, limit, debouncedSearch, data);
      if (requestId !== usersRequestId.current) return;
      if (result?.body?.status === 'success') {
        const count = result.body.data.totalCount || 0;
        setUsers((result.body.data.users || []).map(stripPlaceholderEmail));
        setTotalCount(count);
        setTotalPages(Math.max(1, Math.ceil(count / limit)));
      }
    } catch (error) {
      if (requestId !== usersRequestId.current) return;
      console.error('Error fetching users:', error);
      toast.error('Failed to fetch users');
    } finally {
      if (requestId === usersRequestId.current) setLoading(false);
    }
  };

  useEffect(() => {
    loadLocations();
    loadFormDepartments();
  }, []);

  useEffect(() => {
    loadDepartments();
  }, [selectedLocations]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    fetchUsers();
  }, [currentPage, debouncedSearch, selectedLocations, selectedDepartments, statusFilter, verificationFilter, limit, usersRefreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const adminId = decodedtoken?.adminId;
    if (!socket || !adminId) return undefined;
    const channel = `authorizedUsers_${adminId}`;
    const refresh = () => setUsersRefreshKey((key) => key + 1);
    socket.on(channel, refresh);
    return () => socket.off(channel, refresh);
  }, [socket, decodedtoken?.adminId]);

  useEffect(() => {
    if (!canCreateUsers) return;
    getRegistrationLink()
      .then((res) => {
        const stored = res?.link;
        setRegistrationLink(stored?.token
          ? { url: buildRegistrationLink(stored.token), expiresAt: stored.expiresAt, cameraAssignments: stored.cameraAssignments }
          : null);
      })
      .catch((error) => console.error('Failed to fetch registration link', error));
  }, [canCreateUsers]);

  useEffect(() => {
    if (!registrationLink?.expiresAt) return undefined;
    const remaining = new Date(registrationLink.expiresAt).getTime() - Date.now();
    if (remaining <= 0) {
      setRegistrationLink(null);
      return undefined;
    }
    const timer = setTimeout(() => setRegistrationLink(null), remaining);
    return () => clearTimeout(timer);
  }, [registrationLink]);

  const copyRegistrationLink = async () => {
    try {
      await navigator.clipboard.writeText(registrationLink.url);
      setRegLinkCopied(true);
      toast.success('Registration link copied');
    } catch {
      toast.error('Could not copy the registration link');
    }
  };

  const terminateActiveRegistrationLink = async () => {
    setTerminatingRegLink(true);
    try {
      await terminateRegistrationLink();
      setRegistrationLink(null);
      setRegistrationLinkTerminated(true);
      setRegLinkCopied(false);
      toast.success('Registration link terminated');
    } catch (error) {
      toast.error(error?.response?.data?.msg || 'Failed to terminate registration link');
    } finally {
      setTerminatingRegLink(false);
    }
  };

  const allUsersSelected = users.length > 0 && users.every((u) => selectedUserIds.includes(u._id));

  const toggleUserSelection = (userId) =>
    setSelectedUserIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]
    );

  const handleSelectAll = () =>
    setSelectedUserIds(allUsersSelected ? [] : users.map((u) => u._id));

  const handleEdit = (user) => {
    if (!canEditUsers) {
      toast.error("You don't have permission to edit Users.");
      return;
    }
    setEditUser(user);
  };

  const handleDelete = (userId) => {
    if (!canDeleteUsers) {
      toast.error("You don't have permission to delete Users.");
      return;
    }
    setDeleteTargetIds([userId]);
    setOpenDeleteConfirm(true);
  };

  const handleRequestStatusChange = (user) => {
    if (!canEditUsers) {
      toast.error("You don't have permission to edit Users.");
      return;
    }
    setStatusConfirm({
      userId: user._id,
      name: `${user.firstName || ''} ${user.lastName || ''}`.trim() || 'this user',
      email: displayEmail(user.email),
      currentStatus: getUserStatus(user),
    });
  };

  const handleConfirmStatusChange = async () => {
    if (!statusConfirm) return;
    setStatusActionLoading(true);
    const nextStatus = statusConfirm.currentStatus === 'active' ? 'suspended' : 'active';
    try {
      await updateAuthorizedUserStatus(statusConfirm.userId, nextStatus);
      toast.success(
        nextStatus === 'suspended'
          ? `${statusConfirm.name} has been suspended`
          : `${statusConfirm.name} has been reactivated`
      );
      setStatusConfirm(null);
      fetchUsers();
    } catch (error) {
      console.error('Failed to update user status', error);
      toast.error(error?.response?.data?.body?.message || 'Failed to update user status');
    } finally {
      setStatusActionLoading(false);
    }
  };

  const handleBulkDelete = () => {
    if (selectedUserIds.length === 0) return;
    if (!canDeleteUsers) {
      toast.error("You don't have permission to delete Users.");
      return;
    }
    setDeleteTargetIds(selectedUserIds);
    setOpenDeleteConfirm(true);
  };

  const confirmDelete = async () => {
    if (!deleteTargetIds.length) return;
    setDeleting(true);
    const deletedIds = [];
    const failedIds = [];
    const cleanupWarnings = [];
    let firstFailureMessage = '';
    for (const id of deleteTargetIds) {
      try {
        const response = await delete_user(id);
        deletedIds.push(id);
        const cleanupWarning = response?.data?.body?.data?.cleanupWarning;
        if (cleanupWarning) cleanupWarnings.push(cleanupWarning);
      } catch (error) {
        console.error('Failed to delete user', id, error);
        failedIds.push(id);
        if (!firstFailureMessage) {
          firstFailureMessage = deleteErrorMessage(error, 'The user could not be deleted');
        }
      }
    }
    if (deletedIds.length > 0) {
      toast.success(
        `Deleted ${deletedIds.length} user${deletedIds.length > 1 ? 's' : ''} successfully`
      );
    }
    if (failedIds.length > 0) {
      toast.error(
        firstFailureMessage
          || `Failed to delete ${failedIds.length} user${failedIds.length > 1 ? 's' : ''}`
      );
    }
    if (cleanupWarnings.length > 0) {
      toast.warning(
        cleanupWarnings.length === 1
          ? cleanupWarnings[0]
          : `${cleanupWarnings.length} users were deleted, but media cleanup failed: ${cleanupWarnings[0]}`
      );
    }
    setOpenDeleteConfirm(false);
    setDeleteTargetIds([]);
    setSelectedUserIds((prev) => prev.filter((id) => !deletedIds.includes(id)));
    if (deletedIds.length > 0) {
      if (users.length === deletedIds.length && currentPage > 1) {
        setCurrentPage((p) => p - 1);
      } else {
        fetchUsers();
      }
    }
    setDeleting(false);
  };

  const handleDeleteAllClick = () => {
    if (!canDeleteUsers) {
      toast.error("You don't have permission to delete Users.");
      return;
    }
    setOpenDeleteAllConfirm(true);
  };

  const confirmDeleteAll = async () => {
    setDeletingAll(true);
    try {
      const response = await delete_all_users();
      toast.success('All authorized users deleted successfully');
      const cleanupErrors = response?.data?.body?.data?.errors || [];
      if (cleanupErrors.length > 0) {
        const firstError = cleanupErrors[0];
        const source = firstError.type === 'media'
          ? `${IS_NWTECHS ? defaultBrandName : "VideoRaiQ"} media cleanup`
          : `${IS_NWTECHS ? defaultBrandName : "VideoRaiQ"} ${firstError.type || 'cleanup'}`;
        toast.warning(
          `${source} failed: ${firstError.error}`
          + (cleanupErrors.length > 1 ? ` (${cleanupErrors.length} cleanup errors)` : '')
        );
      }
      setOpenDeleteAllConfirm(false);
      setSelectedUserIds([]);
      setCurrentPage(1);
      fetchUsers();
    } catch (error) {
      console.error('Failed to delete all users', error);
      toast.error(deleteErrorMessage(error, 'Failed to delete all users'));
    } finally {
      setDeletingAll(false);
    }
  };

  const handleBulkUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setBulkLoading(true);
    setSelectedFileName(file.name);
    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const data = new Uint8Array(event.target.result);
        const workbook = XLSX.read(data, { type: 'array' });
        const worksheet = workbook.Sheets[workbook.SheetNames[0]];
        const jsonData = XLSX.utils.sheet_to_json(worksheet);
        if (!jsonData.length) {
          toast.error('Excel file is empty');
          setUploadErrors([]);
          return;
        }
        const response = await bulkUploadUsers({ users: jsonData });
        if (response?.statusCode === 200) {
          toast.success(response?.body?.message || 'Employees uploaded successfully');
          setShowBulkModal(false);
          fetchUsers();
          setSelectedFileName('');
          setUploadErrors([]);
        } else {
          toast.error(response?.body?.message || 'Failed to upload employees');
          if (response?.errors) setUploadErrors(response.errors);
        }
      } catch (error) {
        console.error(error);
        toast.error(error?.response?.data?.body?.message || 'Failed to upload employees');
      } finally {
        setBulkLoading(false);
        e.target.value = '';
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const actionBtn =
    'vq-primary-gradient flex grow shrink-0 items-center justify-center focus:outline-none gap-1.5 h-10 px-3 whitespace-nowrap bg-[var(--blue)] hover:opacity-95 active:scale-95 text-white rounded-lg text-xs font-medium transition-all cursor-pointer shadow-sm shadow-[var(--blue)]/20';

  const normalizedSearch = normalizeEmployeeSearch(search);
  const suggestionsReady = normalizedSearch && normalizedSearch === normalizeEmployeeSearch(debouncedSearch) && !loading;
  const suggestions = suggestionsReady ? users.filter((user) => matchesEmployeeSearch(user, normalizedSearch)).slice(0, 5) : [];

  return (
    <div className="flex min-h-full min-w-0 flex-col gap-4 p-3 sm:gap-[18px] sm:p-[22px]">
      {/* Register New User (inline, two-step) */}
      <RegisterUserCard
        departments={formDepartments}
        locations={locations.map((loc) => loc.label)}
        onCreated={fetchUsers}
      />

      <div data-tour="reg-directory" className="w-full min-w-0 flex-1 flex flex-col p-3 sm:p-6 bg-[var(--bg1)] border border-[var(--bd)] rounded-[16px]">
        {/* Top bar */}
        <div className="flex min-w-0 flex-col gap-3">
          <div data-tour="reg-search" className="relative w-full md:w-56" onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setShowSearchSuggestions(false);
          }}>
            <Input
              ref={searchInputRef}
              type="text"
              placeholder="Search employees..."
              className="pl-4 pr-10 shadow-none border border-[var(--bd)] bg-[var(--bg2)] text-[var(--tx)] h-10 text-sm focus:border-[var(--blue)]"
              value={search}
              aria-controls="employee-search-suggestions"
              aria-expanded={Boolean(showSearchSuggestions && suggestionsReady)}
              onFocus={() => setShowSearchSuggestions(true)}
              onChange={(event) => {
                setSearch(event.target.value);
                setCurrentPage(1);
                setShowSearchSuggestions(true);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape') setShowSearchSuggestions(false);
                if (event.key === 'ArrowDown' && suggestions.length) {
                  event.preventDefault();
                  suggestionListRef.current?.querySelector('button')?.focus();
                }
              }}
            />
            <Search className="pointer-events-none absolute right-3 top-3 w-4 h-4 text-[var(--tx3)]" />
            {showSearchSuggestions && suggestionsReady && suggestions.length > 0 && (
              <div id="employee-search-suggestions" ref={suggestionListRef} aria-label="Employee suggestions" className="absolute left-0 top-full z-30 mt-1 w-full md:min-w-[280px] overflow-hidden rounded-lg border border-[var(--bd)] bg-[var(--bg1solid)] shadow-lg">
                {suggestions.map((user) => {
                  const name = `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.userName || user.email;
                  return <button key={user._id || user.id} type="button" onClick={() => {
                    setSearch(name);
                    setCurrentPage(1);
                    setShowSearchSuggestions(false);
                  }} onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      setShowSearchSuggestions(false);
                      searchInputRef.current?.focus();
                    }
                  }} className="block w-full px-3 py-2 text-left hover:bg-[var(--bg2)] focus:bg-[var(--bg2)] focus:outline-none">
                    <span className="block truncate text-xs font-semibold text-[var(--tx)]">{name}</span>
                    {user.email && <span className="block truncate text-[11px] text-[var(--tx3)]">{user.email}</span>}
                  </button>;
                })}
              </div>
            )}
          </div>

          {/* Share spare width between controls; scroll within the card on narrow screens. */}
          <div data-tour="reg-actions" className="flex w-full min-w-0 flex-nowrap items-center gap-2 overflow-x-auto whitespace-nowrap pb-1 [&>*]:shrink-0">
            <div className="flex grow items-center rounded-lg border border-[var(--bd)] bg-[var(--bg2)] p-1 h-10 shadow-sm">
              {[
                { value: 'active', label: 'Active' },
                { value: 'suspended', label: 'Suspended' },
              ].map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => {
                    setStatusFilter(option.value);
                    setCurrentPage(1);
                  }}
                  className={`grow h-full rounded-md px-3 text-xs font-semibold transition-colors cursor-pointer ${
                    statusFilter === option.value
                      ? option.value === 'active'
                        ? 'bg-[var(--ok)] text-white'
                        : 'bg-[var(--crit)] text-white'
                      : 'text-[var(--tx2)] hover:bg-[var(--bg3)]'
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>

            <div className="flex grow items-center rounded-lg border border-[var(--bd)] bg-[var(--bg2)] p-1 h-10 shadow-sm">
              {[
                { value: 'verified', label: 'Verified' },
                { value: 'not_verified', label: 'Not Verified' },
              ].map((option) => {
                const isActive = verificationFilter === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => {
                      setVerificationFilter((prev) => (prev === option.value ? null : option.value));
                      setCurrentPage(1);
                    }}
                    className={`grow h-full rounded-md px-3 text-xs font-semibold transition-colors cursor-pointer ${
                      isActive
                        ? option.value === 'verified'
                          ? 'bg-[var(--blue)] text-white'
                          : 'bg-[var(--warn)] text-white'
                        : 'text-[var(--tx2)] hover:bg-[var(--bg3)]'
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>

            <div className="grow basis-40 min-w-40">
              <MultiSelect
                className="[&>button]:px-3 [&>button]:text-xs"
                options={locations}
                value={selectedLocations}
                onChange={(val) => {
                  setSelectedLocations(val);
                  setCurrentPage(1);
                }}
                placeholder="Select location"
              />
            </div>
            <div className="grow basis-40 min-w-40">
              <MultiSelect
                className="[&>button]:px-3 [&>button]:text-xs"
                options={departments}
                value={selectedDepartments}
                onChange={(val) => {
                  setSelectedDepartments(val);
                  setCurrentPage(1);
                }}
                placeholder="Select department"
              />
            </div>

            {/* view toggle */}
            <div className="flex items-center rounded-lg border border-[var(--bd)] overflow-hidden h-10">
              <button
                title="Grid View"
                onClick={() => setViewMode('grid')}
                className={`flex items-center justify-center w-8 h-full transition-colors cursor-pointer ${
                  viewMode === 'grid' ? 'bg-[var(--blue)] text-white' : 'bg-[var(--bg2)] text-[var(--tx2)] hover:bg-[var(--bg3)]'
                }`}
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
              <div className="w-px h-full bg-[var(--bd)]" />
              <button
                title="Table View"
                onClick={() => setViewMode('table')}
                className={`flex items-center justify-center w-8 h-full transition-colors cursor-pointer ${
                  viewMode === 'table' ? 'bg-[var(--blue)] text-white' : 'bg-[var(--bg2)] text-[var(--tx2)] hover:bg-[var(--bg3)]'
                }`}
              >
                <List className="w-4 h-4" />
              </button>
            </div>

            {!decodedtoken?.memberId && (
              <button data-tour="reg-import" onClick={() => setShowImportModal(true)} className={actionBtn}>
                <CirclePlus className="w-4 h-4" />
                <span>Import Emp Users</span>
              </button>
            )}

            <div className="grow">
              <VerifyUserDialog
                trigger={
                  <button data-tour="reg-verify" className={`${actionBtn} w-full`}>
                    <User className="w-4 h-4" />
                    <span>Verify User</span>
                  </button>
                }
              />
            </div>

            <button data-tour="reg-bulk" onClick={() => setShowBulkModal(true)} className={actionBtn}>
              <FilePlus className="w-4 h-4" />
              <span>Register Bulk Employee</span>
            </button>

            {canCreateUsers && !registrationLink && (
              <button data-tour="reg-link" onClick={() => setShowRegLinkModal(true)} className={actionBtn}>
                <LinkIcon className="w-4 h-4" />
                <span>{registrationLinkTerminated ? 'Regenerate Link' : 'Generate Registration Link'}</span>
              </button>
            )}

            {canCreateUsers && registrationLink && (
              <div className="flex grow items-stretch gap-2 h-10 p-1 rounded-lg border border-[var(--ok)]/20 bg-[var(--ok)]/5 shadow-sm">
                <div className="flex grow items-center gap-3 min-w-0 w-64 px-2" title={registrationLink.url}>
                  <span className="shrink-0 w-3 h-3 rounded-full bg-[var(--ok)] ring-4 ring-[var(--ok)]/10" />
                  <div className="min-w-0 leading-tight">
                    <p className="text-sm font-semibold text-[var(--ok)]">Active Link</p>
                    <p className="truncate text-xs text-[var(--tx2)]">{registrationLink.url}</p>
                  </div>
                </div>
                <button
                  type="button"
                  data-tour="reg-link"
                  onClick={() => setShowRegLinkModal(true)}
                  title="Regenerate registration link"
                  aria-label="Regenerate registration link"
                  className="vq-primary-gradient flex items-center justify-center gap-2 h-full px-5 rounded-lg bg-[var(--blue)] text-xs font-semibold text-white hover:opacity-90 cursor-pointer transition-all shadow-sm"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>Regenerate</span>
                </button>
                <button
                  type="button"
                  onClick={copyRegistrationLink}
                  title="Copy registration link"
                  aria-label="Copy registration link"
                  className="flex items-center justify-center gap-2 h-full px-5 rounded-lg border border-[var(--blue)] bg-[var(--bg1)] text-xs font-semibold text-[var(--blue)] hover:bg-[var(--blue)]/5 cursor-pointer transition-colors"
                >
                  {regLinkCopied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  <span>{regLinkCopied ? 'Copied' : 'Copy'}</span>
                </button>
                <button
                  type="button"
                  onClick={terminateActiveRegistrationLink}
                  disabled={terminatingRegLink}
                  title="Terminate registration link"
                  aria-label="Terminate registration link"
                  className="flex items-center justify-center gap-2 h-full px-5 rounded-lg bg-[var(--crit)] text-xs font-semibold text-white hover:opacity-90 cursor-pointer transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Ban className={`w-4 h-4 ${terminatingRegLink ? 'animate-pulse' : ''}`} />
                  <span>{terminatingRegLink ? 'Terminating...' : 'Terminate'}</span>
                </button>
              </div>
            )}

            {/* Edit uses the existing modal register form (opens when editUser is set). */}
            <div className="hidden">
              <RegisterForm
                fetchUsers={fetchUsers}
                editUser={editUser}
                setEditUser={setEditUser}
                locations={locations.map((loc) => loc.label)}
                trigger={<span className="hidden" />}
              />
            </div>

            {canDeleteUsers && selectedUserIds.length > 0 && (
              <button
                type="button"
                onClick={handleBulkDelete}
                className="cursor-pointer flex grow items-center justify-center gap-1.5 h-10 px-3 whitespace-nowrap bg-[var(--crit)] hover:opacity-90 text-white rounded-lg text-xs font-medium"
              >
                <Trash className="w-4 h-4" />
                <span>Delete selected ({selectedUserIds.length})</span>
              </button>
            )}

            {canDeleteUsers && (
              <button
                type="button"
                onClick={handleDeleteAllClick}
                className="cursor-pointer flex grow items-center justify-center gap-1.5 h-10 px-3 whitespace-nowrap bg-[var(--crit)] hover:opacity-90 text-white rounded-lg text-xs font-medium"
              >
                <Trash2 className="w-4 h-4" />
                <span>Delete All</span>
              </button>
            )}
          </div>
        </div>

         
        <UsersListView
          viewMode={viewMode}
          loading={loading}
          users={users}
          theme={theme}
          currentPage={currentPage}
          limit={limit}
          selectedUserIds={selectedUserIds}
          allUsersSelected={allUsersSelected}
          handleSelectAll={handleSelectAll}
          toggleUserSelection={toggleUserSelection}
          handleEdit={handleEdit}
          handleDelete={handleDelete}
          onRequestStatusChange={handleRequestStatusChange}
          setSelectedUser={setSelectedUser}
          setIsUserModalOpen={setIsUserModalOpen}
          canEdit={canEditUsers}
          canDelete={canDeleteUsers}
        />

        <BulkUploadModal
          open={showBulkModal}
          onClose={() => setShowBulkModal(false)}
          selectedFileName={selectedFileName}
          bulkLoading={bulkLoading}
          uploadErrors={uploadErrors}
          onUpload={handleBulkUpload}
        />

        <GenerateRegLinkModal
          open={showRegLinkModal}
          onClose={() => setShowRegLinkModal(false)}
          adminId={decodedtoken?.adminId}
          activeLink={registrationLink}
          onLinkChange={(link) => {
            setRegistrationLink(link);
            setRegistrationLinkTerminated(!link);
            setRegLinkCopied(false);
          }}
        />

        <ImportEmpUsersModal
          open={showImportModal}
          fetchUsers={fetchUsers}
          onClose={() => setShowImportModal(false)}
          refreshLocations={loadLocations}
          refreshDepartments={loadDepartments}
        />

        {/* Pagination */}
        <UsersPagination
          show={users.length > 0}
          currentPage={currentPage}
          totalPages={totalPages}
          totalCount={totalCount}
          limit={limit}
          onPageChange={setCurrentPage}
          onLimitChange={(val) => {
            setLimit(val);
            setCurrentPage(1);
          }}
        />
      </div>

      <ConfirmationModal
        open={openDeleteConfirm}
        title="Delete User"
        icon={<Trash2 className="w-7 h-7 text-[var(--crit)]" />}
        message={
          deleteTargetIds.length > 1
            ? `Are you sure you want to delete ${deleteTargetIds.length} users?`
            : 'Are you sure you want to delete this user?'
        }
        confirmLabel="Delete"
        cancelLabel="Cancel"
        onConfirm={confirmDelete}
        onClose={() => {
          setOpenDeleteConfirm(false);
          setDeleteTargetIds([]);
        }}
        loading={deleting}
      />

      <ConfirmationModal
        open={openDeleteAllConfirm}
        title="Delete All Users"
        icon={<Trash2 className="w-7 h-7 text-[var(--crit)]" />}
        message="Are you sure you want to delete all authorized users?"
        confirmLabel="Delete All"
        cancelLabel="Cancel"
        onConfirm={confirmDeleteAll}
        onClose={() => setOpenDeleteAllConfirm(false)}
        loading={deletingAll}
      />

      <ConfirmationModal
        open={!!statusConfirm}
        title={statusConfirm?.currentStatus === 'active' ? 'Suspend User' : 'Reactivate User'}
        icon={
          statusConfirm?.currentStatus === 'active'
            ? <CircleAlert className="w-7 h-7 text-[var(--crit)]" />
            : <CircleCheck className="w-7 h-7 text-[var(--ok)]" />
        }
        message={
          statusConfirm && (
            statusConfirm.currentStatus === 'active'
              ? <>Suspending will prevent <strong>{statusConfirm.name}</strong> ({statusConfirm.email}) from being treated as an active user. They will remain in your records but lose active-user privileges until reactivated.</>
              : <>Reactivating will restore <strong>{statusConfirm.name}</strong> ({statusConfirm.email}) as an active user.</>
          )
        }
        confirmLabel={
          statusActionLoading
            ? (statusConfirm?.currentStatus === 'active' ? 'Suspending...' : 'Reactivating...')
            : (statusConfirm?.currentStatus === 'active' ? 'Suspend' : 'Reactivate')
        }
        cancelLabel="Cancel"
        onConfirm={handleConfirmStatusChange}
        onClose={() => {
          if (!statusActionLoading) setStatusConfirm(null);
        }}
        loading={statusActionLoading}
        confirmClass={
          statusConfirm?.currentStatus === 'active'
            ? 'bg-[var(--crit)] text-white hover:opacity-90 shadow-sm shadow-[var(--crit)]/20'
            : 'vq-primary-gradient bg-[var(--blue)] text-white hover:opacity-90 shadow-sm shadow-[var(--blue)]/20'
        }
      />

      {isUserModalOpen && selectedUser && (
        <UserDetailModal
          user={selectedUser}
          isOpen={isUserModalOpen}
          onClose={() => setIsUserModalOpen(false)}
          nasUrl={nasUrl}
        />
      )}
    </div>
  );
};

export default AddProfile;

