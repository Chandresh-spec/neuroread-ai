import React, { useState, useEffect, useCallback } from 'react';
import { adminUsersApi } from '../utils/apiClient';

function formatDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString();
}

function formatDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'numeric',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatEventLabel(eventType) {
  if (!eventType) return 'Event';
  return eventType
    .replace(/_/g, ' ')
    .replace(/^\w/, (c) => c.toUpperCase());
}

export default function AdminUserDashboard({ currentAdminId }) {
  const [view, setView] = useState('users'); // users | detail | activity
  const [stats, setStats] = useState({
    total_users: 0,
    active_users: 0,
    disabled_users: 0,
    verified_users: 0,
    unverified_users: 0,
    admin_users: 0,
    active_sessions: 0,
  });

  const [users, setUsers] = useState([]);
  const [totalUsers, setTotalUsers] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 50;

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [verifiedFilter, setVerifiedFilter] = useState('');
  const [sort, setSort] = useState('newest');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [busyId, setBusyId] = useState(null);

  // User detail (Django-admin-style change page)
  const [detailData, setDetailData] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [editForm, setEditForm] = useState({
    first_name: '',
    last_name: '',
    role: 'user',
    is_active: true,
    is_verified: false,
  });
  const [savingDetail, setSavingDetail] = useState(false);

  // Global audit logs
  const [auditLogs, setAuditLogs] = useState([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditPage, setAuditPage] = useState(1);
  const [auditSearch, setAuditSearch] = useState('');
  const [auditEventFilter, setAuditEventFilter] = useState('');
  const [auditLoading, setAuditLoading] = useState(false);

  const loadStats = useCallback(async () => {
    try {
      const data = await adminUsersApi.getStats();
      setStats(data);
    } catch {
      // ignore stats error
    }
  }, []);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await adminUsersApi.listUsers({
        search: search.trim(),
        role: roleFilter,
        status: statusFilter,
        verified: verifiedFilter,
        sort,
        page,
        page_size: pageSize,
      });
      setUsers(data?.results || []);
      setTotalUsers(data?.total || 0);
    } catch (err) {
      setError(err?.message || 'Failed to load users.');
    } finally {
      setLoading(false);
    }
  }, [search, roleFilter, statusFilter, verifiedFilter, sort, page]);

  const loadAuditLogs = useCallback(async () => {
    setAuditLoading(true);
    setError('');
    try {
      const data = await adminUsersApi.listAuditLogs({
        search: auditSearch.trim(),
        event_type: auditEventFilter,
        page: auditPage,
        page_size: 50,
      });
      setAuditLogs(data?.results || []);
      setAuditTotal(data?.total || 0);
    } catch (err) {
      setError(err?.message || 'Failed to load activity logs.');
    } finally {
      setAuditLoading(false);
    }
  }, [auditSearch, auditEventFilter, auditPage]);

  useEffect(() => {
    loadStats();
  }, [loadStats]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadUsers();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadUsers]);

  useEffect(() => {
    if (view !== 'activity') return;
    const timer = setTimeout(() => {
      loadAuditLogs();
    }, 150);
    return () => clearTimeout(timer);
  }, [view, loadAuditLogs]);

  const openUserDetail = async (userId) => {
    setView('detail');
    setDetailLoading(true);
    setError('');
    setNotice('');
    setConfirmDeleteId(null);
    try {
      const data = await adminUsersApi.getUserDetail(userId);
      setDetailData(data);
      setEditForm({
        first_name: data.user.first_name || '',
        last_name: data.user.last_name || '',
        role: data.user.role || 'user',
        is_active: Boolean(data.user.is_active),
        is_verified: Boolean(data.user.is_verified),
      });
    } catch (err) {
      setError(err?.message || 'Failed to load user details.');
      setView('users');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleToggleActive = async (u) => {
    setBusyId(u.id);
    setError('');
    setNotice('');
    try {
      await adminUsersApi.updateUser(u.id, { is_active: !u.is_active });
      setNotice(
        `${u.email} has been ${u.is_active ? 'disabled' : 'enabled'}.`
      );
      await Promise.all([loadUsers(), loadStats()]);
      if (view === 'detail' && detailData?.user?.id === u.id) {
        await openUserDetail(u.id);
      }
    } catch (err) {
      setError(err?.message || 'Could not update user status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRevokeAllSessions = async (u) => {
    setBusyId(u.id);
    setError('');
    setNotice('');
    try {
      const res = await adminUsersApi.revokeAllSessions(u.id);
      setNotice(res?.message || `Sessions revoked for ${u.email}.`);
      await Promise.all([loadUsers(), loadStats()]);
      if (view === 'detail' && detailData?.user?.id === u.id) {
        await openUserDetail(u.id);
      }
    } catch (err) {
      setError(err?.message || 'Could not revoke sessions.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRevokeSingleSession = async (userId, sessionId) => {
    setBusyId(sessionId);
    setError('');
    setNotice('');
    try {
      await adminUsersApi.revokeSession(userId, sessionId);
      setNotice('Session revoked.');
      await Promise.all([openUserDetail(userId), loadStats(), loadUsers()]);
    } catch (err) {
      setError(err?.message || 'Could not revoke session.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteUser = async (u) => {
    if (confirmDeleteId !== u.id) {
      setConfirmDeleteId(u.id);
      return;
    }
    setBusyId(u.id);
    setError('');
    setNotice('');
    try {
      const res = await adminUsersApi.deleteUser(u.id);
      setNotice(res?.message || `Deleted ${u.email}.`);
      setConfirmDeleteId(null);
      if (view === 'detail') {
        setView('users');
        setDetailData(null);
      }
      await Promise.all([loadUsers(), loadStats()]);
    } catch (err) {
      setError(err?.message || 'Could not delete user.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveDetail = async (e) => {
    e.preventDefault();
    if (!detailData?.user?.id) return;
    setSavingDetail(true);
    setError('');
    setNotice('');
    try {
      await adminUsersApi.updateUser(detailData.user.id, editForm);
      setNotice(`Saved changes for ${detailData.user.email}.`);
      await Promise.all([
        openUserDetail(detailData.user.id),
        loadUsers(),
        loadStats(),
      ]);
    } catch (err) {
      setError(err?.message || 'Failed to save changes.');
    } finally {
      setSavingDetail(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(totalUsers / pageSize));
  const auditTotalPages = Math.max(1, Math.ceil(auditTotal / 50));

  return (
    <div>
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
        <div className="flex items-center gap-3">
          {view === 'detail' && (
            <button
              type="button"
              onClick={() => {
                setView('users');
                setDetailData(null);
                setConfirmDeleteId(null);
              }}
              className="px-3 py-[7px] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#0A0A0A] text-[13px] font-medium text-[#0A0A0A] transition-colors"
            >
              Back
            </button>
          )}
          <div>
            <h1 className="text-[34px] font-semibold tracking-[-0.03em] leading-[1.15] text-[#0A0A0A]">
              {view === 'detail'
                ? detailData?.user?.email || 'User details'
                : view === 'activity'
                ? 'User activity'
                : 'User management'}
            </h1>
          </div>
        </div>
      </div>

      {/* Section Tabs */}
      {view !== 'detail' && (
        <div className="flex items-center gap-7 border-b border-[#DEDEDE] mb-6">
          <button
            type="button"
            onClick={() => {
              setConfirmDeleteId(null);
              setView('users');
            }}
            className={`py-2.5 text-[15px] border-b-2 -mb-px transition-colors ${
              view === 'users'
                ? 'border-[#0A0A0A] text-[#0A0A0A] font-semibold'
                : 'border-transparent text-[#5C5C5C] hover:text-[#0A0A0A] font-medium'
            }`}
          >
            All users
            <span className="ml-2 text-[13px] font-normal text-[#5C5C5C] tabular-nums">
              {stats.total_users}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setConfirmDeleteId(null);
              setView('activity');
            }}
            className={`py-2.5 text-[15px] border-b-2 -mb-px transition-colors ${
              view === 'activity'
                ? 'border-[#0A0A0A] text-[#0A0A0A] font-semibold'
                : 'border-transparent text-[#5C5C5C] hover:text-[#0A0A0A] font-medium'
            }`}
          >
            Activity log
          </button>
        </div>
      )}

      {/* Alerts */}
      {error && (
        <div className="mb-5 px-4 py-3 rounded-[6px] border border-[#0A0A0A] bg-white text-[#0A0A0A] text-[14px] flex items-center justify-between gap-4">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError('')}
            className="text-[13px] underline underline-offset-[3px]"
          >
            Dismiss
          </button>
        </div>
      )}

      {notice && (
        <div className="mb-5 px-4 py-3 rounded-[6px] border border-[#DEDEDE] bg-white text-[#0A0A0A] text-[14px] flex items-center justify-between gap-4">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice('')}
            className="text-[13px] underline underline-offset-[3px]"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* ── VIEW 1: ALL USERS ──────────────────────────────────────────────── */}
      {view === 'users' && (
        <div className="space-y-5">
          {/* 5-column Stats Panel */}
          <div className="bg-white border border-[#DEDEDE] rounded-[10px] grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[#DEDEDE]">
            <div className="px-5 py-4">
              <p className="text-[13px] text-[#5C5C5C]">Total users</p>
              <p className="text-[30px] font-semibold tracking-[-0.02em] text-[#0A0A0A] tabular-nums mt-1">
                {stats.total_users}
              </p>
            </div>
            <div className="px-5 py-4">
              <p className="text-[13px] text-[#5C5C5C]">Active</p>
              <p className="text-[30px] font-semibold tracking-[-0.02em] text-[#0A0A0A] tabular-nums mt-1">
                {stats.active_users}
              </p>
            </div>
            <div className="px-5 py-4">
              <p className="text-[13px] text-[#5C5C5C]">Verified</p>
              <p className="text-[30px] font-semibold tracking-[-0.02em] text-[#0A0A0A] tabular-nums mt-1">
                {stats.verified_users}
              </p>
            </div>
            <div className="px-5 py-4">
              <p className="text-[13px] text-[#5C5C5C]">Admins</p>
              <p className="text-[30px] font-semibold tracking-[-0.02em] text-[#0A0A0A] tabular-nums mt-1">
                {stats.admin_users}
              </p>
            </div>
            <div className="px-5 py-4 col-span-2 sm:col-span-1">
              <p className="text-[13px] text-[#5C5C5C]">Active sessions</p>
              <p className="text-[30px] font-semibold tracking-[-0.02em] text-[#0A0A0A] tabular-nums mt-1">
                {stats.active_sessions}
              </p>
            </div>
          </div>

          {/* Filter Row */}
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search by email or name"
              className="flex-1 min-w-[220px] px-3 py-2 rounded-[6px] bg-white border border-[#DEDEDE] text-[14px] text-[#0A0A0A] placeholder:text-[#5C5C5C] focus:outline-2 focus:outline-[#0A0A0A]"
            />

            <select
              value={roleFilter}
              onChange={(e) => {
                setRoleFilter(e.target.value);
                setPage(1);
              }}
              className="px-3 py-2 rounded-[6px] bg-white border border-[#DEDEDE] text-[14px] text-[#0A0A0A] focus:outline-2 focus:outline-[#0A0A0A]"
            >
              <option value="">All roles</option>
              <option value="admin">Admin</option>
              <option value="user">User</option>
            </select>

            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="px-3 py-2 rounded-[6px] bg-white border border-[#DEDEDE] text-[14px] text-[#0A0A0A] focus:outline-2 focus:outline-[#0A0A0A]"
            >
              <option value="">All statuses</option>
              <option value="active">Active</option>
              <option value="disabled">Disabled</option>
            </select>

            <select
              value={verifiedFilter}
              onChange={(e) => {
                setVerifiedFilter(e.target.value);
                setPage(1);
              }}
              className="px-3 py-2 rounded-[6px] bg-white border border-[#DEDEDE] text-[14px] text-[#0A0A0A] focus:outline-2 focus:outline-[#0A0A0A]"
            >
              <option value="">All verification</option>
              <option value="verified">Verified</option>
              <option value="unverified">Unverified</option>
            </select>

            <select
              value={sort}
              onChange={(e) => {
                setSort(e.target.value);
                setPage(1);
              }}
              className="px-3 py-2 rounded-[6px] bg-white border border-[#DEDEDE] text-[14px] text-[#0A0A0A] focus:outline-2 focus:outline-[#0A0A0A]"
            >
              <option value="newest">Newest</option>
              <option value="oldest">Oldest</option>
              <option value="email">Email A–Z</option>
            </select>
          </div>

          {/* Users Table */}
          <div className="bg-white border border-[#DEDEDE] rounded-[10px] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#DEDEDE] text-[13px] font-medium text-[#5C5C5C]">
                    <th className="py-3 px-4 font-medium">User</th>
                    <th className="py-3 px-4 font-medium">Role</th>
                    <th className="py-3 px-4 font-medium">Status</th>
                    <th className="py-3 px-4 font-medium">Auth</th>
                    <th className="py-3 px-4 font-medium">Sessions</th>
                    <th className="py-3 px-4 font-medium">Last active</th>
                    <th className="py-3 px-4 font-medium">Joined</th>
                    <th className="py-3 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DEDEDE] text-[14px]">
                  {loading ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-[#5C5C5C]">
                        Loading users...
                      </td>
                    </tr>
                  ) : users.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-[#5C5C5C]">
                        No users match your search.
                      </td>
                    </tr>
                  ) : (
                    users.map((u) => {
                      const isSelf = currentAdminId && u.id === currentAdminId;
                      const authMethod =
                        u.oauth_providers && u.oauth_providers.length > 0
                          ? u.oauth_providers.join(', ')
                          : 'Password';

                      return (
                        <tr key={u.id} className="hover:bg-[#FAFAFA] transition-colors">
                          <td className="py-3 px-4">
                            <button
                              type="button"
                              onClick={() => openUserDetail(u.id)}
                              className="text-left group"
                            >
                              <div className="font-semibold text-[#0A0A0A] group-hover:underline underline-offset-[3px]">
                                {u.full_name}
                                {isSelf && (
                                  <span className="ml-2 text-[12px] font-normal text-[#5C5C5C]">
                                    (you)
                                  </span>
                                )}
                              </div>
                              <div className="text-[13px] text-[#5C5C5C]">{u.email}</div>
                            </button>
                          </td>

                          <td className="py-3 px-4">
                            <span
                              className={
                                u.role === 'admin'
                                  ? 'font-semibold text-[#0A0A0A]'
                                  : 'text-[#5C5C5C]'
                              }
                            >
                              {u.role === 'admin' ? 'Admin' : 'User'}
                            </span>
                          </td>

                          <td className="py-3 px-4">
                            {!u.is_active ? (
                              <span className="text-[#5C5C5C] line-through">Disabled</span>
                            ) : !u.is_verified ? (
                              <span className="italic text-[#0A0A0A]">Unverified</span>
                            ) : (
                              <span className="font-semibold text-[#0A0A0A]">Active</span>
                            )}
                          </td>

                          <td className="py-3 px-4 text-[#5C5C5C] capitalize">
                            {authMethod}
                          </td>

                          <td className="py-3 px-4 tabular-nums text-[#0A0A0A]">
                            {u.active_sessions_count} active
                          </td>

                          <td className="py-3 px-4 tabular-nums text-[#5C5C5C]">
                            {formatDateTime(u.last_active_at)}
                          </td>

                          <td className="py-3 px-4 tabular-nums text-[#5C5C5C]">
                            {formatDate(u.created_at)}
                          </td>

                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-3 text-[13px]">
                              <button
                                type="button"
                                onClick={() => openUserDetail(u.id)}
                                className="text-[#0A0A0A] underline underline-offset-[3px] hover:opacity-70"
                              >
                                Inspect
                              </button>

                              {!isSelf && (
                                <>
                                  <button
                                    type="button"
                                    disabled={busyId === u.id}
                                    onClick={() => handleToggleActive(u)}
                                    className="text-[#0A0A0A] underline underline-offset-[3px] hover:opacity-70 disabled:opacity-40"
                                  >
                                    {u.is_active ? 'Disable' : 'Enable'}
                                  </button>

                                  {u.active_sessions_count > 0 && (
                                    <button
                                      type="button"
                                      disabled={busyId === u.id}
                                      onClick={() => handleRevokeAllSessions(u)}
                                      className="text-[#0A0A0A] underline underline-offset-[3px] hover:opacity-70 disabled:opacity-40"
                                    >
                                      Force logout
                                    </button>
                                  )}

                                  <button
                                    type="button"
                                    disabled={busyId === u.id}
                                    onClick={() => handleDeleteUser(u)}
                                    className={`underline underline-offset-[3px] hover:opacity-70 disabled:opacity-40 ${
                                      confirmDeleteId === u.id
                                        ? 'font-semibold text-[#0A0A0A]'
                                        : 'text-[#5C5C5C]'
                                    }`}
                                  >
                                    {confirmDeleteId === u.id ? 'Confirm delete' : 'Delete'}
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            {totalUsers > pageSize && (
              <div className="px-4 py-3 border-t border-[#DEDEDE] flex items-center justify-between text-[13px] text-[#5C5C5C]">
                <span>
                  Page {page} of {totalPages} ({totalUsers} users)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="px-3 py-1 rounded-[6px] border border-[#DEDEDE] bg-white text-[#0A0A0A] disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="px-3 py-1 rounded-[6px] border border-[#DEDEDE] bg-white text-[#0A0A0A] disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── VIEW 2: USER DETAIL & CONTROL (DJANGO ADMIN STYLE) ─────────────── */}
      {view === 'detail' && (
        <div className="space-y-6">
          {detailLoading || !detailData ? (
            <div className="bg-white border border-[#DEDEDE] rounded-[10px] p-8 text-center text-[14px] text-[#5C5C5C]">
              Loading user details...
            </div>
          ) : (
            <>
              {/* Edit User Panel */}
              <form
                onSubmit={handleSaveDetail}
                className="bg-white border border-[#DEDEDE] rounded-[10px] p-6 space-y-5"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#DEDEDE] pb-4">
                  <div>
                    <h2 className="text-[18px] font-semibold text-[#0A0A0A]">
                      Account &amp; permissions
                    </h2>
                    <p className="text-[13px] text-[#5C5C5C] mt-0.5">
                      ID: {detailData.user.id} · Joined {formatDateTime(detailData.user.created_at)}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={busyId === detailData.user.id}
                      onClick={() => handleRevokeAllSessions(detailData.user)}
                      className="px-3.5 py-[8px] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#0A0A0A] text-[13px] font-medium text-[#0A0A0A] disabled:opacity-40"
                    >
                      Revoke all sessions
                    </button>

                    {currentAdminId !== detailData.user.id && (
                      <button
                        type="button"
                        disabled={busyId === detailData.user.id}
                        onClick={() => handleDeleteUser(detailData.user)}
                        className="px-3.5 py-[8px] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#0A0A0A] text-[13px] font-medium text-[#0A0A0A] disabled:opacity-40"
                      >
                        {confirmDeleteId === detailData.user.id
                          ? 'Confirm delete user'
                          : 'Delete user'}
                      </button>
                    )}

                    <button
                      type="submit"
                      disabled={savingDetail}
                      className="px-4 py-[8px] rounded-[6px] bg-[#0A0A0A] hover:opacity-85 text-white text-[13px] font-medium disabled:opacity-50"
                    >
                      {savingDetail ? 'Saving...' : 'Save changes'}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-[13px] text-[#5C5C5C] mb-1.5">
                      First name
                    </label>
                    <input
                      type="text"
                      value={editForm.first_name}
                      onChange={(e) =>
                        setEditForm((prev) => ({ ...prev, first_name: e.target.value }))
                      }
                      className="w-full px-3 py-2 rounded-[6px] bg-white border border-[#DEDEDE] text-[14px] text-[#0A0A0A] focus:outline-2 focus:outline-[#0A0A0A]"
                    />
                  </div>

                  <div>
                    <label className="block text-[13px] text-[#5C5C5C] mb-1.5">
                      Last name
                    </label>
                    <input
                      type="text"
                      value={editForm.last_name}
                      onChange={(e) =>
                        setEditForm((prev) => ({ ...prev, last_name: e.target.value }))
                      }
                      className="w-full px-3 py-2 rounded-[6px] bg-white border border-[#DEDEDE] text-[14px] text-[#0A0A0A] focus:outline-2 focus:outline-[#0A0A0A]"
                    />
                  </div>

                  <div>
                    <label className="block text-[13px] text-[#5C5C5C] mb-1.5">
                      Role
                    </label>
                    <select
                      value={editForm.role}
                      disabled={currentAdminId === detailData.user.id}
                      onChange={(e) =>
                        setEditForm((prev) => ({ ...prev, role: e.target.value }))
                      }
                      className="w-full px-3 py-2 rounded-[6px] bg-white border border-[#DEDEDE] text-[14px] text-[#0A0A0A] disabled:opacity-50 focus:outline-2 focus:outline-[#0A0A0A]"
                    >
                      <option value="user">User</option>
                      <option value="admin">Admin</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-6 pt-1">
                  <label className="inline-flex items-center gap-2 text-[14px] text-[#0A0A0A] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editForm.is_active}
                      disabled={currentAdminId === detailData.user.id}
                      onChange={(e) =>
                        setEditForm((prev) => ({ ...prev, is_active: e.target.checked }))
                      }
                      className="w-4 h-4 accent-[#0A0A0A]"
                    />
                    <span>Active (user can sign in)</span>
                  </label>

                  <label className="inline-flex items-center gap-2 text-[14px] text-[#0A0A0A] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editForm.is_verified}
                      onChange={(e) =>
                        setEditForm((prev) => ({ ...prev, is_verified: e.target.checked }))
                      }
                      className="w-4 h-4 accent-[#0A0A0A]"
                    />
                    <span>Email verified</span>
                  </label>
                </div>
              </form>

              {/* Sessions Panel */}
              <div className="bg-white border border-[#DEDEDE] rounded-[10px] overflow-hidden">
                <div className="px-5 py-4 border-b border-[#DEDEDE]">
                  <h2 className="text-[16px] font-semibold text-[#0A0A0A]">
                    Sessions ({detailData.sessions.length})
                  </h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#DEDEDE] text-[13px] font-medium text-[#5C5C5C]">
                        <th className="py-3 px-4 font-medium">Device</th>
                        <th className="py-3 px-4 font-medium">IP address</th>
                        <th className="py-3 px-4 font-medium">Status</th>
                        <th className="py-3 px-4 font-medium">Last used</th>
                        <th className="py-3 px-4 font-medium">Expires</th>
                        <th className="py-3 px-4 font-medium text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DEDEDE] text-[14px]">
                      {detailData.sessions.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-[#5C5C5C]">
                            No sessions recorded for this user.
                          </td>
                        </tr>
                      ) : (
                        detailData.sessions.map((s) => (
                          <tr key={s.id}>
                            <td className="py-3 px-4">
                              <div className="font-medium text-[#0A0A0A]">{s.device_name}</div>
                              <div className="text-[12px] text-[#5C5C5C] truncate max-w-[280px]">
                                {s.user_agent || '—'}
                              </div>
                            </td>
                            <td className="py-3 px-4 tabular-nums text-[#5C5C5C]">
                              {s.ip_address || '—'}
                            </td>
                            <td className="py-3 px-4">
                              {s.is_active ? (
                                <span className="font-semibold text-[#0A0A0A]">Active</span>
                              ) : (
                                <span className="text-[#5C5C5C]">
                                  Revoked{s.revoke_reason ? ` (${s.revoke_reason})` : ''}
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-4 tabular-nums text-[#5C5C5C]">
                              {formatDateTime(s.last_used_at)}
                            </td>
                            <td className="py-3 px-4 tabular-nums text-[#5C5C5C]">
                              {formatDateTime(s.expires_at)}
                            </td>
                            <td className="py-3 px-4 text-right">
                              {s.is_active ? (
                                <button
                                  type="button"
                                  disabled={busyId === s.id}
                                  onClick={() =>
                                    handleRevokeSingleSession(detailData.user.id, s.id)
                                  }
                                  className="text-[13px] text-[#0A0A0A] underline underline-offset-[3px] hover:opacity-70"
                                >
                                  Revoke
                                </button>
                              ) : (
                                <span className="text-[13px] text-[#5C5C5C]">—</span>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* User Audit Log Panel */}
              <div className="bg-white border border-[#DEDEDE] rounded-[10px] overflow-hidden">
                <div className="px-5 py-4 border-b border-[#DEDEDE]">
                  <h2 className="text-[16px] font-semibold text-[#0A0A0A]">
                    Recent user activity ({detailData.audit_logs.length})
                  </h2>
                </div>
                <div className="divide-y divide-[#DEDEDE]">
                  {detailData.audit_logs.length === 0 ? (
                    <p className="py-8 text-center text-[14px] text-[#5C5C5C]">
                      No activity logged for this user yet.
                    </p>
                  ) : (
                    detailData.audit_logs.map((log) => (
                      <div
                        key={log.id}
                        className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[14px]"
                      >
                        <div>
                          <span className="font-semibold text-[#0A0A0A]">
                            {formatEventLabel(log.event_type)}
                          </span>
                          {log.ip_address && (
                            <span className="ml-2 text-[13px] text-[#5C5C5C] tabular-nums">
                              · {log.ip_address}
                            </span>
                          )}
                          {log.metadata && (
                            <div className="text-[12px] text-[#5C5C5C] mt-0.5 break-all">
                              {JSON.stringify(log.metadata)}
                            </div>
                          )}
                        </div>
                        <span className="text-[13px] text-[#5C5C5C] tabular-nums whitespace-nowrap">
                          {formatDateTime(log.created_at)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* ── VIEW 3: GLOBAL ACTIVITY LOG ────────────────────────────────────── */}
      {view === 'activity' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="text"
              value={auditSearch}
              onChange={(e) => {
                setAuditSearch(e.target.value);
                setAuditPage(1);
              }}
              placeholder="Search by user email, event or IP address"
              className="flex-1 min-w-[240px] px-3 py-2 rounded-[6px] bg-white border border-[#DEDEDE] text-[14px] text-[#0A0A0A] placeholder:text-[#5C5C5C] focus:outline-2 focus:outline-[#0A0A0A]"
            />

            <select
              value={auditEventFilter}
              onChange={(e) => {
                setAuditEventFilter(e.target.value);
                setAuditPage(1);
              }}
              className="px-3 py-2 rounded-[6px] bg-white border border-[#DEDEDE] text-[14px] text-[#0A0A0A] focus:outline-2 focus:outline-[#0A0A0A]"
            >
              <option value="">All events</option>
              <option value="login_success">Login success</option>
              <option value="login_failed">Login failed</option>
              <option value="register_success">Register success</option>
              <option value="logout">Logout</option>
              <option value="session_revoked">Session revoked</option>
              <option value="admin_user_updated">Admin user updated</option>
              <option value="admin_sessions_revoked">Admin sessions revoked</option>
              <option value="admin_user_deleted">Admin user deleted</option>
            </select>
          </div>

          <div className="bg-white border border-[#DEDEDE] rounded-[10px] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#DEDEDE] text-[13px] font-medium text-[#5C5C5C]">
                    <th className="py-3 px-4 font-medium">Event</th>
                    <th className="py-3 px-4 font-medium">User</th>
                    <th className="py-3 px-4 font-medium">IP address</th>
                    <th className="py-3 px-4 font-medium">Details</th>
                    <th className="py-3 px-4 font-medium text-right">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DEDEDE] text-[14px]">
                  {auditLoading ? (
                    <tr>
                      <td colSpan={5} className="py-10 text-center text-[#5C5C5C]">
                        Loading activity log...
                      </td>
                    </tr>
                  ) : auditLogs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-10 text-center text-[#5C5C5C]">
                        No activity logs found.
                      </td>
                    </tr>
                  ) : (
                    auditLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-[#FAFAFA]">
                        <td className="py-3 px-4 font-semibold text-[#0A0A0A] whitespace-nowrap">
                          {formatEventLabel(log.event_type)}
                        </td>
                        <td className="py-3 px-4 text-[#0A0A0A]">
                          {log.user_id ? (
                            <button
                              type="button"
                              onClick={() => openUserDetail(log.user_id)}
                              className="underline underline-offset-[3px] hover:opacity-70"
                            >
                              {log.user_email || log.user_id}
                            </button>
                          ) : (
                            <span className="text-[#5C5C5C]">
                              {log.metadata?.deleted_email || 'System'}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 tabular-nums text-[#5C5C5C]">
                          {log.ip_address || '—'}
                        </td>
                        <td className="py-3 px-4 text-[12px] text-[#5C5C5C] max-w-[280px] truncate">
                          {log.metadata ? JSON.stringify(log.metadata) : '—'}
                        </td>
                        <td className="py-3 px-4 text-right tabular-nums text-[#5C5C5C] whitespace-nowrap">
                          {formatDateTime(log.created_at)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {auditTotal > 50 && (
              <div className="px-4 py-3 border-t border-[#DEDEDE] flex items-center justify-between text-[13px] text-[#5C5C5C]">
                <span>
                  Page {auditPage} of {auditTotalPages} ({auditTotal} events)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={auditPage <= 1}
                    onClick={() => setAuditPage((p) => Math.max(1, p - 1))}
                    className="px-3 py-1 rounded-[6px] border border-[#DEDEDE] bg-white text-[#0A0A0A] disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={auditPage >= auditTotalPages}
                    onClick={() => setAuditPage((p) => Math.min(auditTotalPages, p + 1))}
                    className="px-3 py-1 rounded-[6px] border border-[#DEDEDE] bg-white text-[#0A0A0A] disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
