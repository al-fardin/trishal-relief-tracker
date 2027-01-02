import React, { useCallback, useEffect, useState } from 'react';
import {
  Building2,
  Check,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  History,
  KeyRound,
  List,
  Map as MapIcon,
  MapPin,
  Navigation,
  Plus,
  RefreshCw,
  Search,
  Shield,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X
} from 'lucide-react';
import { api, createRealtimeSocket, getActiveWorkspaceOverride, setActiveWorkspaceOverride } from '../lib/api';
import { useI18n } from '../lib/i18n';
import type {
  ActivePasswordReset,
  Area,
  AuditLog,
  AuthUser,
  Beneficiary,
  DashboardStats,
  EmailGrant,
  FieldSession,
  LocationPoint,
  PublicReportResponse,
  Worker,
  WorkspaceSummary
} from '../types';
import { AdminMap } from './AdminMap';

type Tab = 'map' | 'list' | 'report' | 'team' | 'super' | 'audit';

interface Props {
  user: AuthUser;
  onRefreshUser?: () => void;
}

export function AdminDashboard({ user }: Props) {
  const { t, areaName, wardLabel, formatDist } = useI18n();

  const isSuper = user.role === 'super_admin';
  const canManageSubAdmins = user.role === 'super_admin' || user.role === 'admin';

  const [tab, setTab] = useState<Tab>('map');
  const [activeWsId, setActiveWsId] = useState<string>(getActiveWorkspaceOverride() || user.workspace_id || 'ws-master');

  const [areas, setAreas] = useState<Area[]>([]);
  const [workers, setWorkers] = useState<Worker[]>([]);
  const [beneficiaries, setBeneficiaries] = useState<Beneficiary[]>([]);
  const [sessions, setSessions] = useState<FieldSession[]>([]);
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [publicReport, setPublicReport] = useState<PublicReportResponse | null>(null);

  // Team & RBAC state
  const [workspaceInfo, setWorkspaceInfo] = useState<WorkspaceSummary | null>(null);
  const [subAdmins, setSubAdmins] = useState<EmailGrant[]>([]);
  const [workerGrants, setWorkerGrants] = useState<EmailGrant[]>([]);
  const [wsResets, setWsResets] = useState<ActivePasswordReset[]>([]);

  // Super Admin ONLY state
  const [allWorkspaces, setAllWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [adminGrants, setAdminGrants] = useState<EmailGrant[]>([]);
  const [superResets, setSuperResets] = useState<ActivePasswordReset[]>([]);

  // Filters
  const [areaFilter, setAreaFilter] = useState('all');
  const [wardFilter, setWardFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');

  // Map + Popup + Visit Navigation
  const [selectedBeneficiary, setSelectedBeneficiary] = useState<Beneficiary | null>(null);
  const [popupOpen, setPopupOpen] = useState(false);
  const [visitTarget, setVisitTarget] = useState<Beneficiary | null>(null);
  const [focusTarget, setFocusTarget] = useState<{ lat: number; lng: number; zoom: number; ts: number } | null>(null);
  const [pathwaySession, setPathwaySession] = useState<FieldSession | null>(null);
  const [pathwayPoints, setPathwayPoints] = useState<LocationPoint[]>([]);
  const [adminNote, setAdminNote] = useState('');
  const [wsLive, setWsLive] = useState(false);

  // Forms: Super Admin Grant Admin
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminWsName, setNewAdminWsName] = useState('');
  const [newAdminNote, setNewAdminNote] = useState('');

  // Forms: Workspace Sub-Admin & Worker Grants
  const [newSubEmail, setNewSubEmail] = useState('');
  const [newSubNote, setNewSubNote] = useState('');
  const [newWorkerEmail, setNewWorkerEmail] = useState('');
  const [newWorkerArea, setNewWorkerArea] = useState('trishal-pourashava');
  const [newWorkerWard, setNewWorkerWard] = useState(1);
  const [newWorkerNote, setNewWorkerNote] = useState('');

  const [busyAction, setBusyAction] = useState(false);
  const [actionToast, setActionToast] = useState<{ ok: boolean; text: string } | null>(null);

  const selectedFilterArea = areas.find((a) => a.id === areaFilter);
  const newWorkerAreaObj = areas.find((a) => a.id === newWorkerArea);

  const showToast = (ok: boolean, text: string) => {
    setActionToast({ ok, text });
    window.setTimeout(() => setActionToast(null), 4500);
  };

  const loadAll = useCallback(async () => {
    try {
      const qs: Record<string, string> = {};
      if (areaFilter !== 'all') qs.area_id = areaFilter;
      if (wardFilter !== 'all') qs.ward_no = wardFilter;
      if (statusFilter !== 'all') qs.status = statusFilter;
      if (search.trim()) qs.search = search.trim();

      const tasks: Promise<any>[] = [
        api.getAreas(),
        api.getWorkers(),
        api.getBeneficiaries(qs),
        api.getSessions(),
        api.getStats(),
        api.getWorkspaceMembers()
      ];
      if (isSuper) tasks.push(api.getSuperOverview());

      const results = await Promise.all(tasks);
      setAreas(results[0].areas);
      setWorkers(results[1].workers);
      setBeneficiaries(results[2].beneficiaries);
      setSessions(results[3].sessions);
      setStats(results[4]);
      setWorkspaceInfo(results[5].workspace);
      setSubAdmins(results[5].sub_admins || []);
      setWorkerGrants(results[5].workers || []);
      setWsResets(results[5].active_resets || []);

      if (isSuper && results[6]) {
        setAllWorkspaces(results[6].workspaces || []);
        setAdminGrants(results[6].admin_grants || []);
        setSuperResets(results[6].active_resets || []);
      }
    } catch (err: any) {
      showToast(false, err.message);
    }
  }, [areaFilter, wardFilter, statusFilter, search, isSuper, activeWsId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (tab === 'audit') {
      api.getAuditLogs().then((r) => setAuditLogs(r.logs)).catch(() => {});
    }
    if (tab === 'report') {
      const qs: Record<string, string> = {};
      if (areaFilter !== 'all') qs.area_id = areaFilter;
      if (wardFilter !== 'all') qs.ward_no = wardFilter;
      api.getPublicReport(qs).then(setPublicReport).catch(() => {});
    }
  }, [tab, areaFilter, wardFilter, activeWsId]);

  useEffect(() => {
    const close = createRealtimeSocket((ev) => {
      if (ev.type === 'CONNECTED') setWsLive(true);
      if (
        [
          'WORKER_LOCATION',
          'NEW_SUBMISSION',
          'SUBMISSION_VERIFIED',
          'SESSION_STARTED',
          'SESSION_ENDED',
          'WORKSPACE_UPDATED',
          'AREA_UPDATED'
        ].includes(ev.type)
      ) {
        loadAll();
      }
    });
    return close;
  }, [loadAll, activeWsId]);

  async function openPathway(sessionId: string) {
    try {
      const res = await api.getSessionPathway(sessionId);
      setPathwaySession(res.session);
      setPathwayPoints(res.points);
    } catch {
      // ignore
    }
  }

  function handlePinClick(b: Beneficiary) {
    setSelectedBeneficiary(b);
    setAdminNote(b.admin_note || '');
    setPopupOpen(true);
    if (b.session_id && pathwaySession?.id !== b.session_id) {
      openPathway(b.session_id);
    }
  }

  function handleStartVisit(b: Beneficiary) {
    setPopupOpen(false);
    setTab('map');
    setSelectedBeneficiary(b);
    setVisitTarget(b);
  }

  async function handleVerify(status: 'approved' | 'flagged' | 'rejected') {
    if (!selectedBeneficiary) return;
    await api.verifyBeneficiary(selectedBeneficiary.id, status, adminNote);
    setPopupOpen(false);
    loadAll();
  }

  async function handlePeerVerify() {
    if (!selectedBeneficiary) return;
    await api.peerVerifyBeneficiary(selectedBeneficiary.id, !selectedBeneficiary.peer_verified, user.name, '');
    setPopupOpen(false);
    loadAll();
  }

  function handleSwitchWorkspace(wsId: string) {
    setActiveWorkspaceOverride(wsId);
    setActiveWsId(wsId);
    setSelectedBeneficiary(null);
    setVisitTarget(null);
    setPathwaySession(null);
    setPathwayPoints([]);
  }

  async function handleGrantAdmin(e: React.FormEvent) {
    e.preventDefault();
    setBusyAction(true);
    try {
      const res = await api.grantAdminAccess({
        email: newAdminEmail.trim(),
        workspace_name: newAdminWsName.trim() || undefined,
        note: newAdminNote.trim() || undefined
      });
      setNewAdminEmail('');
      setNewAdminWsName('');
      setNewAdminNote('');
      showToast(
        true,
        res.account_exists
          ? t('অ্যাডমিন এক্সেস সক্রিয় হয়েছে — আলাদা ওয়ার্কস্পেস যুক্ত হয়েছে।', 'Admin access active with dedicated workspace.')
          : t('অ্যাডমিন এক্সেস প্রি-অনুমোদিত হয়েছে — অ্যাকাউন্ট খুললেই প্যানেল চালু হবে।', 'Admin email pre-authorized with dedicated workspace.')
      );
      loadAll();
    } catch (err: any) {
      showToast(false, err.message);
    } finally {
      setBusyAction(false);
    }
  }

  async function handleGrantMember(e: React.FormEvent, role: 'sub_admin' | 'worker') {
    e.preventDefault();
    setBusyAction(true);
    try {
      const payload =
        role === 'sub_admin'
          ? { email: newSubEmail.trim(), role: 'sub_admin' as const, note: newSubNote.trim() }
          : {
              email: newWorkerEmail.trim(),
              role: 'worker' as const,
              assigned_area_id: newWorkerArea,
              assigned_ward_no: newWorkerWard,
              note: newWorkerNote.trim()
            };
      await api.grantWorkspaceMember(payload);
      if (role === 'sub_admin') {
        setNewSubEmail('');
        setNewSubNote('');
        showToast(true, t('সাব-অ্যাডমিন এক্সেস দেওয়া হয়েছে।', 'Sub-Admin access granted.'));
      } else {
        setNewWorkerEmail('');
        setNewWorkerNote('');
        showToast(true, t('ফিল্ড কর্মী এক্সেস দেওয়া হয়েছে।', 'Field Worker access granted.'));
      }
      loadAll();
    } catch (err: any) {
      showToast(false, err.message);
    } finally {
      setBusyAction(false);
    }
  }

  const navItems: Array<{ id: Tab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'map', label: t('ম্যাপ', 'Map'), icon: MapIcon },
    { id: 'list', label: t('তালিকা', 'List'), icon: List },
    { id: 'report', label: t('রিপোর্ট', 'Report'), icon: FileText },
    { id: 'team', label: canManageSubAdmins ? t('টিম', 'Team') : t('কর্মী', 'Workers'), icon: Users },
    ...(isSuper ? [{ id: 'super' as Tab, label: t('অ্যাডমিন', 'Admins'), icon: Shield }] : []),
    { id: 'audit', label: t('লগ', 'Log'), icon: History }
  ];

  const statusPill = (st: string) => {
    if (st === 'approved') return 'bg-[#F0F9F4] text-[#1F7A54]';
    if (st === 'flagged') return 'bg-[#FDF2F2] text-[#B42318]';
    if (st === 'rejected') return 'bg-[#F4F3EF] text-[#6E7280]';
    return 'bg-[#FDF6DF] text-[#9A6F00]';
  };

  const statusLabel = (st: string) => {
    if (st === 'approved') return t('অনুমোদিত', 'Approved');
    if (st === 'flagged') return t('ফ্ল্যাগড', 'Flagged');
    if (st === 'rejected') return t('বাতিল', 'Rejected');
    return t('অপেক্ষমাণ', 'Pending');
  };

  return (
    <div className="px-3.5 sm:px-6 pt-4 pb-28 space-y-4">
      {/* Super Admin Workspace Switcher (ONLY rendered for fardintanvir286@gmail.com) */}
      {isSuper && allWorkspaces.length > 0 && (
        <div className="soft-card-sm px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[12px] font-semibold text-[#14161F]">
            <Building2 className="h-4 w-4 text-[#6E7280]" />
            <span>{t('সক্রিয় ওয়ার্কস্পেস', 'Active Workspace')}</span>
          </div>
          <select
            value={activeWsId}
            onChange={(e) => handleSwitchWorkspace(e.target.value)}
            className="soft-input px-3 py-1.5 text-[12.5px] font-semibold max-w-[260px]"
          >
            {allWorkspaces.map((ws) => (
              <option key={ws.id} value={ws.id}>
                {ws.name} ({ws.beneficiaries_count})
              </option>
            ))}
          </select>
        </div>
      )}

      {actionToast && (
        <div
          className={`soft-card-sm px-4 py-2.5 text-[12.5px] font-semibold ${
            actionToast.ok ? 'bg-[#F0F9F4] text-[#1F7A54]' : 'bg-[#FDF2F2] text-[#B42318]'
          }`}
        >
          {actionToast.text}
        </div>
      )}

      {/* Calm Editorial 4-KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="soft-card px-4 py-3.5">
          <div className="flex items-center justify-between">
            <span className="text-[11.5px] font-medium text-[#6E7280]">{t('সক্রিয় কর্মী', 'Active Field')}</span>
            <span className={`h-2 w-2 rounded-full ${wsLive ? 'bg-[#1F7A54]' : 'bg-[#B0B3BE]'}`} />
          </div>
          <div className="mt-1.5 flex items-baseline justify-between">
            <span className="font-num text-[24px] font-bold tracking-tight text-[#14161F]">{stats?.active_workers ?? 0}</span>
            <span className="font-num text-[11px] text-[#6E7280]">{formatDist(stats?.total_distance_m ?? 0)}</span>
          </div>
        </div>

        <div className="soft-card px-4 py-3.5">
          <div className="text-[11.5px] font-medium text-[#6E7280]">{t('মোট জরিপ', 'Total Records')}</div>
          <div className="mt-1.5 flex items-baseline justify-between">
            <span className="font-num text-[24px] font-bold tracking-tight text-[#14161F]">{stats?.total_beneficiaries ?? 0}</span>
            <span className="font-num text-[11px] text-[#1F7A54] font-semibold">{stats?.approved ?? 0} ✓</span>
          </div>
        </div>

        <div className="soft-card px-4 py-3.5">
          <div className="text-[11.5px] font-medium text-[#6E7280]">{t('অতি জরুরি', 'Critical Need')}</div>
          <div className="mt-1.5 flex items-baseline justify-between">
            <span className="font-num text-[24px] font-bold tracking-tight text-[#14161F]">{stats?.critical_eligible ?? 0}</span>
            <span className="font-num text-[11px] text-[#9A6F00] font-semibold">{stats?.avg_trust_score ?? 0}%</span>
          </div>
        </div>

        <div className="soft-card px-4 py-3.5">
          <div className="text-[11.5px] font-medium text-[#6E7280]">{t('সন্দেহজনক', 'Flagged')}</div>
          <div className="mt-1.5 flex items-baseline justify-between">
            <span className="font-num text-[24px] font-bold tracking-tight text-[#14161F]">{stats?.flagged ?? 0}</span>
            <span className="text-[11px] text-[#6E7280]">{stats?.pending ?? 0} {t('বাকি', 'wait')}</span>
          </div>
        </div>
      </div>

      {/* Single-Row Clean Filter Pill Strip */}
      {(tab === 'map' || tab === 'list' || tab === 'report') && (
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
          <select
            value={areaFilter}
            onChange={(e) => {
              const v = e.target.value;
              setAreaFilter(v);
              setWardFilter('all');
              const found = areas.find((a) => a.id === v);
              if (found) setFocusTarget({ lat: found.center_lat, lng: found.center_lng, zoom: 15, ts: Date.now() });
            }}
            className="rounded-full bg-[#14161F] text-white px-3.5 py-2 text-[12px] font-semibold shrink-0 outline-none cursor-pointer"
          >
            <option value="all">{t('সকল এলাকা', 'All Areas')}</option>
            {areas.map((a) => (
              <option key={a.id} value={a.id}>
                {areaName(a)} ({a.wards})
              </option>
            ))}
          </select>

          <select
            value={wardFilter}
            disabled={!selectedFilterArea}
            onChange={(e) => setWardFilter(e.target.value)}
            className="rounded-full bg-white border border-[#14161F]/[0.08] px-3 py-2 text-[12px] font-medium text-[#14161F] shrink-0 disabled:opacity-45 outline-none"
          >
            <option value="all">{selectedFilterArea ? `${t('সব ওয়ার্ড', 'All')} (${selectedFilterArea.wards})` : t('ওয়ার্ড', 'Ward')}</option>
            {selectedFilterArea &&
              Array.from({ length: selectedFilterArea.wards }, (_, i) => i + 1).map((w) => (
                <option key={w} value={String(w)}>
                  {wardLabel(w)}
                </option>
              ))}
          </select>

          {tab !== 'report' && (
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-full bg-white border border-[#14161F]/[0.08] px-3 py-2 text-[12px] font-medium text-[#14161F] shrink-0 outline-none"
            >
              <option value="all">{t('সব স্ট্যাটাস', 'All Status')}</option>
              <option value="pending">{t('অপেক্ষমাণ', 'Pending')}</option>
              <option value="approved">{t('অনুমোদিত', 'Approved')}</option>
              <option value="flagged">{t('ফ্ল্যাগড', 'Flagged')}</option>
              <option value="rejected">{t('বাতিল', 'Rejected')}</option>
            </select>
          )}

          <button
            type="button"
            onClick={() => loadAll()}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white border border-[#14161F]/[0.08] text-[#14161F] hover:bg-[#14161F] hover:text-white transition"
            title={t('রিফ্রেশ', 'Refresh')}
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>

          <a
            href={api.exportCsvUrl({
              ...(areaFilter !== 'all' ? { area_id: areaFilter } : {}),
              ...(statusFilter !== 'all' ? { status: statusFilter } : {})
            })}
            className="btn-ghost-pill px-3.5 py-2 text-[12px] inline-flex items-center gap-1.5 shrink-0"
          >
            <Download className="h-3.5 w-3.5" /> CSV
          </a>
        </div>
      )}

      {/* ==================== TAB: MAP ==================== */}
      {tab === 'map' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-8 h-[430px] sm:h-[520px] lg:h-[600px]">
            <AdminMap
              areas={areas}
              workers={workers}
              beneficiaries={beneficiaries}
              selectedAreaId={areaFilter}
              pathwayPoints={pathwayPoints}
              pathwaySession={pathwaySession}
              selectedBeneficiary={selectedBeneficiary}
              visitTarget={visitTarget}
              zoomTarget={focusTarget}
              onSelectBeneficiary={handlePinClick}
              onCloseVisit={() => setVisitTarget(null)}
            />
          </div>

          <div className="lg:col-span-4 space-y-4">
            {/* Pathway Sessions */}
            <div className="soft-card p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-[13.5px] font-bold text-[#14161F]">{t('ফিল্ড পাথওয়ে', 'Field Pathways')}</h3>
                <span className="font-num text-[11px] text-[#6E7280]">{sessions.length}</span>
              </div>
              {sessions.length === 0 ? (
                <p className="text-[12px] text-[#6E7280] py-3 text-center">
                  {t('এই ওয়ার্কস্পেসে এখনো কোনো ফিল্ড সেশন নেই।', 'No field sessions recorded yet.')}
                </p>
              ) : (
                <div className="space-y-1.5 max-h-52 overflow-y-auto">
                  {sessions.slice(0, 8).map((s) => {
                    const active = pathwaySession?.id === s.id;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => openPathway(s.id)}
                        className={`w-full text-left rounded-2xl px-3 py-2.5 transition flex items-center justify-between gap-2 ${
                          active ? 'bg-[#14161F] text-white' : 'bg-[#F7F6F2] hover:bg-[#EFECE4] text-[#14161F]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-[12.5px] font-semibold truncate">{s.worker_name}</div>
                          <div className={`text-[11px] truncate ${active ? 'text-white/70' : 'text-[#6E7280]'}`}>
                            {s.area_name_bn} · {wardLabel(s.ward_no)}
                          </div>
                        </div>
                        <span
                          className={`font-num text-[11px] font-semibold px-2 py-0.5 rounded-full shrink-0 ${
                            s.status === 'active'
                              ? 'bg-[#E9B424] text-[#14161F]'
                              : active
                              ? 'bg-white/15 text-white'
                              : 'bg-white text-[#14161F]'
                          }`}
                        >
                          {s.status === 'active' ? 'LIVE' : formatDist(s.total_distance_m)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Submitted Locations Quick List */}
            <div className="soft-card p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-[13.5px] font-bold text-[#14161F]">{t('সাবমিটকৃত লোকেশন', 'Submitted Locations')}</h3>
                <span className="font-num text-[11px] text-[#6E7280]">{beneficiaries.length}</span>
              </div>
              {beneficiaries.length === 0 ? (
                <p className="text-[12px] text-[#6E7280] py-4 text-center">
                  {t('এখনো কোনো তথ্য সাবমিট হয়নি।', 'No submissions yet in this workspace.')}
                </p>
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto">
                  {beneficiaries.slice(0, 12).map((b) => (
                    <div
                      key={b.id}
                      onClick={() => handlePinClick(b)}
                      className="rounded-2xl bg-[#F7F6F2] hover:bg-[#EFECE4] transition p-3 flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="ink-icon-tile h-8 w-8 shrink-0">
                          <MapPin className="h-3.5 w-3.5 text-[#E9B424]" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-[13px] font-semibold text-[#14161F] truncate">{b.full_name}</div>
                          <div className="text-[11px] text-[#6E7280] truncate">
                            {b.para_village} · {wardLabel(b.ward_no)} · <span className="font-num">{b.trust_score}%</span>
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          handleStartVisit(b);
                        }}
                        className="btn-ink-pill px-3 py-1.5 text-[11px] inline-flex items-center gap-1 shrink-0"
                      >
                        <Navigation className="h-3 w-3 text-[#E9B424]" />
                        {t('ভিজিট', 'Visit')}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB: LIST ==================== */}
      {tab === 'list' && (
        <div className="space-y-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-[#8E92A0]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('নাম, গ্রাম, ফোন বা NID দিয়ে খুঁজুন...', 'Search by name, village, phone or NID...')}
              className="soft-input bg-white w-full pl-11 pr-4 py-2.5 text-[13px]"
            />
          </div>

          {beneficiaries.length === 0 ? (
            <div className="soft-card p-10 text-center text-[13px] text-[#6E7280]">
              {t('কোনো রেকর্ড পাওয়া যায়নি।', 'No matching records found.')}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {beneficiaries.map((b) => (
                <div
                  key={b.id}
                  onClick={() => handlePinClick(b)}
                  className="soft-card p-4 flex items-center justify-between gap-3 cursor-pointer hover:border-[#14161F]/20 transition"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[14px] font-bold text-[#14161F] truncate">{b.full_name}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${statusPill(b.verification_status)}`}>
                        {statusLabel(b.verification_status)}
                      </span>
                    </div>
                    <div className="text-[12px] text-[#6E7280] truncate">
                      {b.father_or_husband} · {areaName(areas.find((a) => a.id === b.area_id), b.area_name_bn, b.area_name_en)}, {wardLabel(b.ward_no)}
                    </div>
                    <div className="text-[11.5px] text-[#4A4D5A]">
                      {b.category} · {b.house_type}
                    </div>
                  </div>
                  <div className="text-right shrink-0 space-y-1">
                    <div className="font-num text-[13px] font-bold text-[#14161F]">P{b.priority_score}</div>
                    <div className="font-num text-[11px] text-[#6E7280]">{b.trust_score}%</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB: PUBLIC REPORT ==================== */}
      {tab === 'report' && (
        <div className="space-y-4">
          <div className="soft-card p-5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6E7280]">
              {t('প্রকাশযোগ্য স্বচ্ছ প্রতিবেদন', 'Transparency Report')}
            </div>
            <h2 className="mt-0.5 text-[18px] font-bold text-[#14161F]">
              {workspaceInfo?.name || t('ত্রিশাল উপজেলা যোগ্য তালিকা', 'Eligible Priority List')}
            </h2>
            {publicReport && (
              <div className="mt-4 grid grid-cols-3 gap-3">
                <div className="rounded-2xl bg-[#F7F6F2] p-3">
                  <div className="text-[11px] text-[#6E7280]">{t('যোগ্য পরিবার', 'Eligible')}</div>
                  <div className="font-num text-[20px] font-bold text-[#14161F]">{publicReport.summary.total_eligible}</div>
                </div>
                <div className="rounded-2xl bg-[#F7F6F2] p-3">
                  <div className="text-[11px] text-[#6E7280]">{t('অতি জরুরি', 'Critical')}</div>
                  <div className="font-num text-[20px] font-bold text-[#14161F]">{publicReport.summary.critical_count}</div>
                </div>
                <div className="rounded-2xl bg-[#F7F6F2] p-3">
                  <div className="text-[11px] text-[#6E7280]">{t('গড় ট্রাস্ট', 'Avg Trust')}</div>
                  <div className="font-num text-[20px] font-bold text-[#1F7A54]">{publicReport.summary.avg_trust_score}%</div>
                </div>
              </div>
            )}
          </div>

          <div className="space-y-2">
            {(publicReport?.entries || []).map((e, i) => (
              <div key={e.id} className="soft-card-sm p-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[13.5px] font-bold text-[#14161F]">
                    <span className="font-num text-[#6E7280] mr-1.5">{i + 1}.</span>
                    {e.full_name}
                  </div>
                  <div className="text-[12px] text-[#6E7280] truncate">
                    {e.area_name_bn} · {wardLabel(e.ward_no)} · {e.para_village} · {e.phone_masked}
                  </div>
                </div>
                <span className="font-num rounded-full bg-[#14161F] text-[#E9B424] px-3 py-1 text-[12px] font-bold shrink-0">
                  P{e.priority_score}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ==================== TAB: TEAM & ACCESS (STRICTLY SCOPED TO WORKSPACE) ==================== */}
      {tab === 'team' && (
        <div className="space-y-5">
          {/* SUB-ADMIN MANAGEMENT — ONLY visible to Admin & Super Admin (Sub-Admin NEVER sees this!) */}
          {canManageSubAdmins && (
            <section className="soft-card p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="ink-icon-tile h-9 w-9">
                    <UserCheck className="h-4 w-4 text-[#E9B424]" />
                  </div>
                  <div>
                    <h3 className="text-[15px] font-bold text-[#14161F]">
                      {t('সাব-অ্যাডমিন এক্সেস', 'Sub-Admin Access')}
                    </h3>
                    <p className="text-[11.5px] text-[#6E7280]">
                      {t('আপনার ওয়ার্কস্পেস পরিচালনার জন্য বিশ্বস্ত ইমেইল যুক্ত করুন', 'Share this workspace admin panel with trusted co-managers')}
                    </p>
                  </div>
                </div>
                <span className="font-num text-[12px] font-semibold text-[#6E7280]">{subAdmins.length}</span>
              </div>

              <form onSubmit={(e) => handleGrantMember(e, 'sub_admin')} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <input
                  type="email"
                  required
                  value={newSubEmail}
                  onChange={(e) => setNewSubEmail(e.target.value)}
                  placeholder="subadmin@example.com"
                  className="soft-input sm:col-span-5 px-3.5 py-2.5 text-[13px]"
                />
                <input
                  type="text"
                  value={newSubNote}
                  onChange={(e) => setNewSubNote(e.target.value)}
                  placeholder={t('দায়িত্ব / নোট (ঐচ্ছিক)', 'Role / Note (optional)')}
                  className="soft-input sm:col-span-4 px-3.5 py-2.5 text-[13px]"
                />
                <button
                  type="submit"
                  disabled={busyAction}
                  className="btn-ink-pill sm:col-span-3 py-2.5 px-4 text-[12.5px] inline-flex items-center justify-center gap-1.5"
                >
                  <Plus className="h-3.5 w-3.5" /> {t('এক্সেস দিন', 'Grant')}
                </button>
              </form>

              {subAdmins.length > 0 && (
                <div className="space-y-2 pt-1">
                  {subAdmins.map((sa) => (
                    <div key={sa.id} className="rounded-2xl bg-[#F7F6F2] px-3.5 py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-[13px] font-semibold text-[#14161F] truncate">{sa.account_name || sa.email}</span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              sa.user_id ? 'bg-[#F0F9F4] text-[#1F7A54]' : 'bg-[#FDF6DF] text-[#9A6F00]'
                            }`}
                          >
                            {sa.user_id ? t('সক্রিয়', 'Active') : t('সাইনআপ বাকি', 'Pending Signup')}
                          </span>
                        </div>
                        <div className="text-[11.5px] text-[#6E7280] truncate">{sa.email}{sa.note ? ` · ${sa.note}` : ''}</div>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.revokeWorkspaceMember(sa.id);
                          loadAll();
                        }}
                        className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-[#B42318] border border-[#14161F]/[0.08] hover:bg-[#FDF2F2]"
                        title={t('এক্সেস বাতিল', 'Revoke')}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* FIELD WORKER ACCESS — Visible to Admin, Sub-Admin & Super Admin */}
          <section className="soft-card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="ink-icon-tile h-9 w-9">
                  <UserPlus className="h-4 w-4 text-[#E9B424]" />
                </div>
                <div>
                  <h3 className="text-[15px] font-bold text-[#14161F]">
                    {t('ফিল্ড কর্মী এক্সেস', 'Field Worker Access')}
                  </h3>
                  <p className="text-[11.5px] text-[#6E7280]">
                    {t('কর্মীর ইমেইল যুক্ত করলে সে শুধু তথ্য এন্ট্রি ও ট্র্যাকিং দেখতে পাবে', 'Authorized workers can only submit field data to your workspace')}
                  </p>
                </div>
              </div>
              <span className="font-num text-[12px] font-semibold text-[#6E7280]">{workerGrants.length}</span>
            </div>

            <form onSubmit={(e) => handleGrantMember(e, 'worker')} className="space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="email"
                  required
                  value={newWorkerEmail}
                  onChange={(e) => setNewWorkerEmail(e.target.value)}
                  placeholder="worker@example.com"
                  className="soft-input px-3.5 py-2.5 text-[13px]"
                />
                <input
                  type="text"
                  value={newWorkerNote}
                  onChange={(e) => setNewWorkerNote(e.target.value)}
                  placeholder={t('পরিচয় / নোট (ঐচ্ছিক)', 'Note (optional)')}
                  className="soft-input px-3.5 py-2.5 text-[13px]"
                />
              </div>
              <div className="grid grid-cols-5 sm:grid-cols-12 gap-2">
                <select
                  value={newWorkerArea}
                  onChange={(e) => {
                    setNewWorkerArea(e.target.value);
                    setNewWorkerWard(1);
                  }}
                  className="soft-input col-span-3 sm:col-span-5 px-3 py-2.5 text-[13px]"
                >
                  {areas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {areaName(a)} ({a.wards})
                    </option>
                  ))}
                </select>
                <select
                  value={Math.min(newWorkerWard, newWorkerAreaObj?.wards || 9)}
                  onChange={(e) => setNewWorkerWard(Number(e.target.value))}
                  className="soft-input col-span-2 sm:col-span-4 px-3 py-2.5 text-[13px]"
                >
                  {Array.from({ length: newWorkerAreaObj?.wards || 9 }, (_, i) => i + 1).map((w) => (
                    <option key={w} value={w}>
                      {wardLabel(w)}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  disabled={busyAction}
                  className="btn-ink-pill col-span-5 sm:col-span-3 py-2.5 px-4 text-[12.5px] inline-flex items-center justify-center gap-1.5"
                >
                  <Plus className="h-3.5 w-3.5" /> {t('কর্মী যুক্ত করুন', 'Add Worker')}
                </button>
              </div>
            </form>

            {workerGrants.length > 0 && (
              <div className="space-y-2 pt-1">
                {workerGrants.map((wg) => (
                  <div key={wg.id} className="rounded-2xl bg-[#F7F6F2] px-3.5 py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-semibold text-[#14161F] truncate">{wg.account_name || wg.email}</span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            wg.user_id ? 'bg-[#F0F9F4] text-[#1F7A54]' : 'bg-[#FDF6DF] text-[#9A6F00]'
                          }`}
                        >
                          {wg.user_id ? t('সক্রিয়', 'Active') : t('সাইনআপ বাকি', 'Invited')}
                        </span>
                      </div>
                      <div className="text-[11.5px] text-[#6E7280] truncate">
                        {wg.email} · {wg.area_name_bn || 'ত্রিশাল'} ({wardLabel(wg.assigned_ward_no || 1)}) · {wg.total_submissions || 0} {t('এন্ট্রি', 'entries')}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.revokeWorkspaceMember(wg.id);
                        loadAll();
                      }}
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-[#B42318] border border-[#14161F]/[0.08] hover:bg-[#FDF2F2]"
                      title={t('এক্সেস বাতিল', 'Revoke')}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Active Password Reset Codes for THIS workspace's members */}
          {wsResets.length > 0 && (
            <section className="soft-card p-5 space-y-2.5">
              <div className="flex items-center gap-2 text-[14px] font-bold text-[#14161F]">
                <KeyRound className="h-4 w-4 text-[#9A6F00]" />
                {t('পাসওয়ার্ড রিসেট কোড (এই ওয়ার্কস্পেস)', 'Active Password Reset Codes')}
              </div>
              {wsResets.map((r) => (
                <div key={r.id} className="rounded-xl bg-[#FDF6DF] px-3.5 py-2 flex items-center justify-between text-[12.5px]">
                  <span className="font-medium text-[#14161F] truncate">{r.email}</span>
                  <span className="font-num font-bold tracking-widest text-[#14161F] bg-white px-2.5 py-0.5 rounded-lg">{r.code}</span>
                </div>
              ))}
            </section>
          )}

          {/* Trishal Union / Pourashava Ward Count Settings */}
          <section className="soft-card p-5 space-y-3">
            <h3 className="text-[14px] font-bold text-[#14161F]">
              {t('ইউনিয়ন ও পৌরসভা ওয়ার্ড সংখ্যা', 'Union & Pourashava Ward Counts')}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {areas.map((a) => (
                <div key={a.id} className="rounded-2xl bg-[#F7F6F2] px-3.5 py-2 flex items-center justify-between">
                  <span className="text-[12.5px] font-medium text-[#14161F] truncate">{areaName(a)}</span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={async () => {
                        if (a.wards <= 1) return;
                        await api.updateAreaWards(a.id, a.wards - 1);
                        loadAll();
                      }}
                      className="h-7 w-7 rounded-full bg-white border border-[#14161F]/[0.08] font-bold text-xs hover:bg-[#14161F] hover:text-white transition"
                    >
                      −
                    </button>
                    <span className="font-num w-5 text-center text-[13px] font-bold">{a.wards}</span>
                    <button
                      type="button"
                      onClick={async () => {
                        if (a.wards >= 30) return;
                        await api.updateAreaWards(a.id, a.wards + 1);
                        loadAll();
                      }}
                      className="h-7 w-7 rounded-full bg-white border border-[#14161F]/[0.08] font-bold text-xs hover:bg-[#14161F] hover:text-white transition"
                    >
                      +
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* ==================== TAB: SUPER ADMIN EXCLUSIVE (fardintanvir286@gmail.com ONLY!) ==================== */}
      {isSuper && tab === 'super' && (
        <div className="space-y-5">
          <section className="soft-card p-5 space-y-4">
            <div className="flex items-center gap-3">
              <div className="ink-icon-tile h-10 w-10">
                <Shield className="h-4 w-4 text-[#E9B424]" />
              </div>
              <div>
                <h2 className="text-[16px] font-bold text-[#14161F]">
                  {t('মাস্টার অ্যাডমিন কন্ট্রোল', 'Master Admin Control')}
                </h2>
                <p className="text-[12px] text-[#6E7280]">
                  {t(
                    'নতুন অ্যাডমিন ইমেইল যুক্ত করলে তার জন্য সম্পূর্ণ আলাদা ডাটা স্পেস (ওয়ার্কস্পেস) তৈরি হবে।',
                    'Granting Admin access creates an isolated data workspace for that email.'
                  )}
                </p>
              </div>
            </div>

            <form onSubmit={handleGrantAdmin} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <input
                type="email"
                required
                value={newAdminEmail}
                onChange={(e) => setNewAdminEmail(e.target.value)}
                placeholder="newadmin@gmail.com"
                className="soft-input sm:col-span-4 px-3.5 py-2.5 text-[13px]"
              />
              <input
                type="text"
                value={newAdminWsName}
                onChange={(e) => setNewAdminWsName(e.target.value)}
                placeholder={t('ওয়ার্কস্পেসের নাম (যেমন: ধানীখোলা টিম)', 'Workspace Name (optional)')}
                className="soft-input sm:col-span-4 px-3.5 py-2.5 text-[13px]"
              />
              <input
                type="text"
                value={newAdminNote}
                onChange={(e) => setNewAdminNote(e.target.value)}
                placeholder={t('নোট', 'Note')}
                className="soft-input sm:col-span-2 px-3.5 py-2.5 text-[13px]"
              />
              <button
                type="submit"
                disabled={busyAction}
                className="btn-ink-pill sm:col-span-2 py-2.5 px-4 text-[12.5px] inline-flex items-center justify-center gap-1.5"
              >
                <Plus className="h-3.5 w-3.5" /> {t('অ্যাডমিন দিন', 'Grant')}
              </button>
            </form>
          </section>

          {/* All Isolated Workspaces & Admins */}
          <section className="soft-card p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-[14.5px] font-bold text-[#14161F]">
                {t('অনুমোদিত অ্যাডমিন ও আলাদা ডাটা স্পেস', 'Authorized Admins & Isolated Workspaces')}
              </h3>
              <span className="font-num text-[12px] text-[#6E7280]">{adminGrants.filter((g) => g.is_active).length}</span>
            </div>

            {adminGrants.filter((g) => g.is_active).length === 0 ? (
              <p className="text-[12.5px] text-[#6E7280] py-4 text-center">
                {t('এখনো অন্য কোনো অ্যাডমিন ইমেইল যুক্ত করা হয়নি।', 'No other Admin emails granted yet.')}
              </p>
            ) : (
              <div className="space-y-2.5">
                {adminGrants
                  .filter((g) => g.is_active)
                  .map((g) => {
                    const ws = allWorkspaces.find((w) => w.id === g.workspace_id);
                    return (
                      <div key={g.id} className="rounded-2xl bg-[#F7F6F2] p-3.5 flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-[13.5px] font-bold text-[#14161F]">{g.workspace_name}</span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                g.user_id ? 'bg-[#F0F9F4] text-[#1F7A54]' : 'bg-[#FDF6DF] text-[#9A6F00]'
                              }`}
                            >
                              {g.user_id ? t('অ্যাকাউন্ট সক্রিয়', 'Active') : t('সাইনআপ বাকি', 'Pre-Authorized')}
                            </span>
                          </div>
                          <div className="text-[12px] text-[#6E7280]">
                            {g.email} {g.account_name ? `(${g.account_name})` : ''}
                          </div>
                          {ws && (
                            <div className="mt-1 text-[11px] text-[#4A4D5A] font-num">
                              {t('তালিকা', 'Records')}: {ws.beneficiaries_count} · {t('সাব-অ্যাডমিন', 'Sub-Admins')}: {ws.sub_admins_count} · {t('কর্মী', 'Workers')}: {ws.workers_count}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              handleSwitchWorkspace(g.workspace_id);
                              setTab('map');
                            }}
                            className="btn-ghost-pill px-3 py-1.5 text-[11.5px]"
                          >
                            {t('ডাটা দেখুন', 'Inspect')}
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await api.revokeAdminAccess(g.id);
                              loadAll();
                            }}
                            className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-[#B42318] border border-[#14161F]/[0.08] hover:bg-[#FDF2F2]"
                            title={t('অ্যাডমিন বাতিল', 'Revoke Admin')}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
          </section>

          {superResets.length > 0 && (
            <section className="soft-card p-5 space-y-2.5">
              <div className="flex items-center gap-2 text-[14px] font-bold text-[#14161F]">
                <KeyRound className="h-4 w-4 text-[#9A6F00]" />
                {t('সব সক্রিয় পাসওয়ার্ড রিসেট কোড', 'All Active Password Reset Codes')}
              </div>
              {superResets.map((r) => (
                <div key={r.id} className="rounded-xl bg-[#FDF6DF] px-3.5 py-2 flex items-center justify-between text-[12.5px]">
                  <span className="font-medium text-[#14161F] truncate">{r.email}</span>
                  <span className="font-num font-bold tracking-widest text-[#14161F] bg-white px-2.5 py-0.5 rounded-lg">{r.code}</span>
                </div>
              ))}
            </section>
          )}
        </div>
      )}

      {/* ==================== TAB: AUDIT LOG ==================== */}
      {tab === 'audit' && (
        <div className="space-y-2">
          {auditLogs.length === 0 ? (
            <div className="soft-card p-8 text-center text-[13px] text-[#6E7280]">{t('কোনো লগ নেই।', 'No audit logs yet.')}</div>
          ) : (
            auditLogs.map((log) => (
              <div key={log.id} className="soft-card-sm px-4 py-3 flex items-start justify-between gap-3">
                <div>
                  <div className="font-num text-[10.5px] font-semibold uppercase tracking-wide text-[#6E7280]">{log.action}</div>
                  <div className="text-[13px] text-[#14161F] mt-0.5">{log.summary_bn}</div>
                </div>
                <span className="text-[11px] text-[#6E7280] shrink-0">{log.actor_name}</span>
              </div>
            ))
          )}
        </div>
      )}

      {/* ==================== LOCATION PIN DETAILS POPUP MODAL ==================== */}
      {popupOpen && selectedBeneficiary && (
        <div
          className="fixed inset-0 z-[900] bg-[#14161F]/40 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setPopupOpen(false)}
        >
          <div
            className="w-full sm:max-w-lg bg-white rounded-t-[28px] sm:rounded-[26px] max-h-[88vh] overflow-y-auto p-5 sm:p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="ink-icon-tile h-10 w-10 shrink-0">
                  <MapPin className="h-4 w-4 text-[#E9B424]" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="text-[16px] font-bold text-[#14161F] truncate">{selectedBeneficiary.full_name}</h3>
                    <span
                      className={`font-num rounded-full px-2 py-0.5 text-[11px] font-bold ${
                        selectedBeneficiary.trust_score >= 80 ? 'bg-[#F0F9F4] text-[#1F7A54]' : 'bg-[#FDF2F2] text-[#B42318]'
                      }`}
                    >
                      {selectedBeneficiary.trust_score}%
                    </span>
                  </div>
                  <p className="text-[12px] text-[#6E7280] truncate">
                    {selectedBeneficiary.father_or_husband} ·{' '}
                    {areaName(areas.find((a) => a.id === selectedBeneficiary.area_id), selectedBeneficiary.area_name_bn, selectedBeneficiary.area_name_en)},{' '}
                    {wardLabel(selectedBeneficiary.ward_no)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPopupOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F4F3EF] text-[#14161F] hover:bg-[#14161F] hover:text-white transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Primary Visit + HD Roof Zoom Actions */}
            <div className="grid grid-cols-5 gap-2">
              <button
                type="button"
                onClick={() => handleStartVisit(selectedBeneficiary)}
                className="btn-ink-pill col-span-3 py-2.5 text-[13px] inline-flex items-center justify-center gap-2"
              >
                <Navigation className="h-4 w-4 text-[#E9B424]" />
                {t('ভিজিট (রাস্তা দেখুন)', 'Visit (Navigate)')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPopupOpen(false);
                  setTab('map');
                  setFocusTarget({ lat: selectedBeneficiary.lat, lng: selectedBeneficiary.lng, zoom: 21, ts: Date.now() });
                }}
                className="btn-ghost-pill col-span-2 py-2.5 text-[12px]"
              >
                {t('ছাদ জুম (HD)', 'HD Roof')}
              </button>
            </div>

            {/* Submitted Form Details */}
            <div className="rounded-2xl bg-[#F7F6F2] p-4 space-y-2 text-[12.5px]">
              <div className="text-[11px] font-bold uppercase tracking-wider text-[#6E7280] mb-1">
                {t('সাবমিটকৃত ফর্মের তথ্য', 'Submitted Form Details')}
              </div>
              <div className="grid grid-cols-2 gap-y-1.5 gap-x-3">
                <span className="text-[#6E7280]">{t('গ্রাম / পাড়া', 'Village')}</span>
                <span className="font-semibold text-[#14161F]">
                  {selectedBeneficiary.para_village}
                  {selectedBeneficiary.holding_no ? ` · #${selectedBeneficiary.holding_no}` : ''}
                </span>
                <span className="text-[#6E7280]">{t('ধরন ও ঘর', 'Category / House')}</span>
                <span className="font-semibold text-[#14161F]">{selectedBeneficiary.category} · {selectedBeneficiary.house_type}</span>
                <span className="text-[#6E7280]">{t('প্রায়োরিটি', 'Priority')}</span>
                <span className="font-num font-bold text-[#14161F]">{selectedBeneficiary.priority_score} / 100</span>
                <span className="text-[#6E7280]">{t('সরকারি সহায়তা', 'Govt Aid')}</span>
                <span className="font-semibold text-[#14161F]">{selectedBeneficiary.govt_aid_status}</span>
                {selectedBeneficiary.phone && (
                  <>
                    <span className="text-[#6E7280]">{t('মোবাইল', 'Phone')}</span>
                    <span className="font-num font-semibold text-[#14161F]">{selectedBeneficiary.phone}</span>
                  </>
                )}
                {selectedBeneficiary.nid && (
                  <>
                    <span className="text-[#6E7280]">NID</span>
                    <span className="font-num font-semibold text-[#14161F]">{selectedBeneficiary.nid}</span>
                  </>
                )}
                <span className="text-[#6E7280]">{t('তথ্য সংগ্রহকারী', 'Collector')}</span>
                <span className="font-semibold text-[#14161F]">{selectedBeneficiary.worker_name}</span>
              </div>
            </div>

            {/* Anti-Fraud Telemetry */}
            <div className="grid grid-cols-2 gap-2 text-[12px]">
              <div className="rounded-xl bg-[#F7F6F2] px-3 py-2">
                <div className="text-[10.5px] text-[#6E7280]">{t('অবস্থান / ফর্ম সময়', 'Dwell / Form')}</div>
                <div className="font-num font-bold text-[#14161F]">
                  {selectedBeneficiary.dwell_seconds}s / {selectedBeneficiary.form_fill_seconds}s
                </div>
              </div>
              <div className="rounded-xl bg-[#F7F6F2] px-3 py-2">
                <div className="text-[10.5px] text-[#6E7280]">{t('পদক্ষেপ', 'Steps')}</div>
                <div className="font-num font-bold text-[#14161F]">{selectedBeneficiary.steps_since_last_entry}</div>
              </div>
            </div>

            {selectedBeneficiary.fraud_flags.length > 0 && (
              <div className="space-y-1.5">
                {selectedBeneficiary.fraud_flags.map((f, i) => (
                  <div key={i} className="rounded-xl bg-[#FDF2F2] px-3 py-2 text-[12px] text-[#B42318]">
                    <div className="font-bold">{f.title_bn}</div>
                    <div className="text-[#4A4D5A] text-[11.5px]">{f.detail_bn}</div>
                  </div>
                ))}
              </div>
            )}

            {selectedBeneficiary.house_photo_path && (
              <img
                src={selectedBeneficiary.house_photo_path}
                alt={selectedBeneficiary.full_name}
                className="w-full h-44 object-cover rounded-2xl border border-[#14161F]/[0.06]"
              />
            )}

            <input
              value={adminNote}
              onChange={(e) => setAdminNote(e.target.value)}
              placeholder={t('অ্যাডমিন নোট...', 'Admin note...')}
              className="soft-input w-full px-3.5 py-2.5 text-[13px]"
            />

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => handleVerify('approved')}
                className="rounded-full bg-[#1F7A54] text-white py-2.5 text-[12px] font-semibold inline-flex items-center justify-center gap-1 hover:brightness-95"
              >
                <Check className="h-3.5 w-3.5" /> {t('অনুমোদন', 'Approve')}
              </button>
              <button
                type="button"
                onClick={() => handleVerify('flagged')}
                className="btn-sun-pill py-2.5 text-[12px]"
              >
                {t('ফ্ল্যাগ', 'Flag')}
              </button>
              <button
                type="button"
                onClick={() => handleVerify('rejected')}
                className="btn-ghost-pill py-2.5 text-[12px]"
              >
                {t('বাতিল', 'Reject')}
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handlePeerVerify}
                className="btn-ghost-pill flex-1 py-2 text-[12px] inline-flex items-center justify-center gap-1.5"
              >
                <CheckCircle2 className="h-3.5 w-3.5 text-[#1F7A54]" />
                {selectedBeneficiary.peer_verified ? t('ক্রস-চেক সম্পন্ন', 'Cross-Checked') : t('ক্রস-চেক মার্ক করুন', 'Mark Cross-Check')}
              </button>
              <a
                href={`https://www.google.com/maps/dir/?api=1&destination=${selectedBeneficiary.lat},${selectedBeneficiary.lng}&travelmode=driving`}
                target="_blank"
                rel="noreferrer"
                className="btn-ghost-pill px-3.5 py-2 text-[12px] inline-flex items-center gap-1"
              >
                Google <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
        </div>
      )}

      {/* ==================== FLOATING DARK PILL BOTTOM NAV BAR ==================== */}
      <nav className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[600] max-w-[calc(100vw-24px)]">
        <div className="floating-nav-pill px-2 py-1.5 flex items-center gap-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex items-center gap-1.5 rounded-full transition px-3 py-2 text-[12px] font-semibold whitespace-nowrap focus:outline-none ${
                  active ? 'bg-white/[0.14] text-white' : 'text-white/60 hover:text-white'
                }`}
              >
                <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-[#E9B424]' : ''}`} />
                {active && <span>{item.label}</span>}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
