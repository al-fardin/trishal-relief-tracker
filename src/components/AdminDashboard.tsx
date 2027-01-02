import {
  AlertTriangle,
  ArrowRight,
  ChevronRight,
  Crosshair,
  Download,
  FileText,
  Footprints,
  History,
  List,
  Map as MapIcon,
  MapPin,
  Navigation,
  Printer,
  Radio,
  RefreshCw,
  Search,
  ShieldCheck,
  Users,
  X
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, createRealtimeSocket } from '../lib/api';
import { formatTimeBn } from '../lib/geo';
import { useLang } from '../lib/i18n';
import type {
  Area,
  AuditLog,
  Beneficiary,
  DashboardStats,
  FieldSession,
  LocationPoint,
  PublicReportResponse,
  Worker
} from '../types';
import { AdminMap } from './AdminMap';

export function AdminDashboard() {
  const { lang, t, areaName, wardLabel, aidLabel, statusLabel, formatDist } = useLang();

  const [areas, setAreas] = useState<Area[]>([]);
  const [workers, setWorkers] = useState<Worker[]>([]);
  const [beneficiaries, setBeneficiaries] = useState<Beneficiary[]>([]);
  const [sessions, setSessions] = useState<FieldSession[]>([]);
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [publicReport, setPublicReport] = useState<PublicReportResponse | null>(null);
  const [pendingAdmins, setPendingAdmins] = useState<Worker[]>([]);
  const [approvedAdmins, setApprovedAdmins] = useState<Worker[]>([]);

  const [activeTab, setActiveTab] = useState<'map' | 'list' | 'public' | 'workers' | 'audit'>('map');
  const [wsConnected, setWsConnected] = useState(false);

  // Filters
  const [areaFilter, setAreaFilter] = useState('all');
  const [wardFilter, setWardFilter] = useState('all');
  const [workerFilter, setWorkerFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [govtAidFilter, setGovtAidFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Map selection, Popup modal, Visit navigation & Pathway
  const [selectedBeneficiary, setSelectedBeneficiary] = useState<Beneficiary | null>(null);
  const [popupOpen, setPopupOpen] = useState(false);
  const [visitTarget, setVisitTarget] = useState<Beneficiary | null>(null);
  const [pathwaySession, setPathwaySession] = useState<FieldSession | null>(null);
  const [pathwayPoints, setPathwayPoints] = useState<LocationPoint[]>([]);
  const [zoomTarget, setZoomTarget] = useState<{ lat: number; lng: number; zoom: number; ts: number } | null>(null);
  const [adminNote, setAdminNote] = useState('');
  const [verifying, setVerifying] = useState(false);

  // New worker form
  const [newWorker, setNewWorker] = useState({
    name: '',
    phone: '',
    pin: '1234',
    assigned_area_id: 'trishal-pourashava',
    assigned_ward_no: 1,
    home_lat: '24.5765',
    home_lng: '90.3930',
    home_label: ''
  });
  const [workerMsg, setWorkerMsg] = useState('');

  const selectedFilterArea = useMemo(
    () => (areaFilter === 'all' ? null : areas.find((a) => a.id === areaFilter) || null),
    [areas, areaFilter]
  );

  const filterWards = useMemo(() => {
    if (!selectedFilterArea) return [];
    return Array.from({ length: selectedFilterArea.wards }, (_, i) => i + 1);
  }, [selectedFilterArea]);

  const newWorkerArea = useMemo(
    () => areas.find((a) => a.id === newWorker.assigned_area_id) || null,
    [areas, newWorker.assigned_area_id]
  );

  const newWorkerWards = useMemo(
    () => Array.from({ length: newWorkerArea?.wards || 9 }, (_, i) => i + 1),
    [newWorkerArea]
  );

  const loadAll = useCallback(async () => {
    try {
      const [areasRes, workersRes, benRes, sessRes, statsRes, adminReqRes] = await Promise.all([
        api.getAreas(),
        api.getWorkers(),
        api.getBeneficiaries({
          area_id: areaFilter,
          ward_no: wardFilter,
          worker_id: workerFilter,
          status: statusFilter,
          govt_aid: govtAidFilter,
          search: searchQuery
        }),
        api.getSessions(),
        api.getStats(),
        api.getAdminRequests()
      ]);
      setAreas(areasRes.areas);
      setWorkers(workersRes.workers);
      setBeneficiaries(benRes.beneficiaries);
      setSessions(sessRes.sessions);
      setStats(statsRes);
      setPendingAdmins(adminReqRes.pending);
      setApprovedAdmins(adminReqRes.admins);

      if (!pathwaySession && sessRes.sessions.length > 0) {
        const latest = sessRes.sessions[0];
        const pathRes = await api.getSessionPathway(latest.id);
        setPathwaySession(pathRes.session);
        setPathwayPoints(pathRes.points);
      }
    } catch (err) {
      console.error(err);
    }
  }, [areaFilter, wardFilter, workerFilter, statusFilter, govtAidFilter, searchQuery, pathwaySession]);

  useEffect(() => {
    loadAll();
  }, [areaFilter, wardFilter, workerFilter, statusFilter, govtAidFilter, searchQuery]);

  useEffect(() => {
    if (activeTab === 'public') {
      api.getPublicReport({ area_id: areaFilter, ward_no: wardFilter }).then(setPublicReport).catch(() => {});
    }
    if (activeTab === 'audit') {
      api.getAuditLogs().then((r) => setAuditLogs(r.logs)).catch(() => {});
    }
  }, [activeTab, areaFilter, wardFilter]);

  useEffect(() => {
    const cleanup = createRealtimeSocket((event) => {
      if (event.type === 'CONNECTED') {
        setWsConnected(true);
        return;
      }
      if (event.type === 'WORKER_LOCATION') {
        const pt = event.payload;
        setWorkers((prev) =>
          prev.map((w) =>
            w.id === pt.worker_id
              ? {
                  ...w,
                  last_lat: pt.lat,
                  last_lng: pt.lng,
                  last_accuracy: pt.accuracy,
                  last_seen_at: pt.recorded_at,
                  active_session_id: pt.session_id
                }
              : w
          )
        );
        setPathwaySession((curr) => {
          if (curr && curr.id === pt.session_id) {
            setPathwayPoints((pts) => [...pts, pt]);
            return {
              ...curr,
              total_distance_m: (curr.total_distance_m || 0) + (pt.segment_distance_m || 0),
              points_count: (curr.points_count || 0) + 1
            };
          }
          return curr;
        });
      }
      if (event.type === 'SESSION_STARTED') {
        const { session } = event.payload;
        loadAll();
        api.getSessionPathway(session.id).then((res) => {
          setPathwaySession(res.session);
          setPathwayPoints(res.points);
        });
      }
      if (event.type === 'SESSION_ENDED') {
        loadAll();
      }
      if (event.type === 'NEW_SUBMISSION') {
        const b: Beneficiary = event.payload;
        setBeneficiaries((prev) => [b, ...prev.filter((item) => item.id !== b.id)]);
        api.getStats().then(setStats).catch(() => {});
        api.getSessions().then((r) => setSessions(r.sessions)).catch(() => {});
      }
      if (event.type === 'SUBMISSION_VERIFIED') {
        const updated: Beneficiary = event.payload;
        setBeneficiaries((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
        setSelectedBeneficiary((curr) => (curr?.id === updated.id ? updated : curr));
        api.getStats().then(setStats).catch(() => {});
      }
      if (event.type === 'WORKER_CREATED' || event.type === 'WORKER_UPDATED') {
        api.getWorkers().then((r) => setWorkers(r.workers)).catch(() => {});
      }
      if (event.type === 'ADMIN_REQUESTED' || event.type === 'ADMIN_REQUEST_UPDATED') {
        api
          .getAdminRequests()
          .then((r) => {
            setPendingAdmins(r.pending);
            setApprovedAdmins(r.admins);
          })
          .catch(() => {});
        api.getWorkers().then((r) => setWorkers(r.workers)).catch(() => {});
      }
      if (event.type === 'AREA_UPDATED') {
        api.getAreas().then((r) => setAreas(r.areas)).catch(() => {});
      }
    });
    return cleanup;
  }, [loadAll]);

  const loadPathway = async (sessionId: string) => {
    try {
      const res = await api.getSessionPathway(sessionId);
      setPathwaySession(res.session);
      setPathwayPoints(res.points);
      if (res.points.length > 0) {
        const last = res.points[res.points.length - 1];
        setZoomTarget({ lat: last.lat, lng: last.lng, zoom: 17, ts: Date.now() });
      }
    } catch {
      // ignore
    }
  };

  // Click any map location pin -> opens clean Beneficiary Details Popup!
  const handleSelectBeneficiary = async (b: Beneficiary) => {
    setSelectedBeneficiary(b);
    setAdminNote(b.admin_note || '');
    setPopupOpen(true);
    setZoomTarget({ lat: b.lat, lng: b.lng, zoom: 19, ts: Date.now() });
    if (b.session_id && pathwaySession?.id !== b.session_id) {
      try {
        const res = await api.getSessionPathway(b.session_id);
        setPathwaySession(res.session);
        setPathwayPoints(res.points);
      } catch {
        // ignore
      }
    }
  };

  const handleStartVisit = (b: Beneficiary) => {
    setPopupOpen(false);
    setActiveTab('map');
    setVisitTarget(b);
  };

  const handleVerify = async (status: 'approved' | 'flagged' | 'rejected') => {
    if (!selectedBeneficiary) return;
    setVerifying(true);
    try {
      const res = await api.verifyBeneficiary(selectedBeneficiary.id, status, adminNote);
      setSelectedBeneficiary(res.beneficiary);
    } finally {
      setVerifying(false);
    }
  };

  const handlePeerVerify = async () => {
    if (!selectedBeneficiary) return;
    setVerifying(true);
    try {
      const res = await api.peerVerifyBeneficiary(
        selectedBeneficiary.id,
        !selectedBeneficiary.peer_verified,
        t('অ্যাডমিন ক্রস-চেক', 'Admin Cross-Check'),
        adminNote || t('সরেজমিন যাচাইকৃত', 'Field cross-checked')
      );
      setSelectedBeneficiary(res.beneficiary);
    } finally {
      setVerifying(false);
    }
  };

  const handleCreateWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    setWorkerMsg('');
    try {
      await api.createWorker({
        ...newWorker,
        assigned_ward_no: Number(newWorker.assigned_ward_no),
        home_lat: newWorker.home_lat ? Number(newWorker.home_lat) : null,
        home_lng: newWorker.home_lng ? Number(newWorker.home_lng) : null
      });
      setWorkerMsg(t('সংরক্ষিত ✓', 'Saved ✓'));
      setNewWorker((p) => ({ ...p, name: '', phone: '', home_label: '' }));
      const r = await api.getWorkers();
      setWorkers(r.workers);
    } catch (err: any) {
      setWorkerMsg(err.message);
    }
  };

  const handleUpdateAreaWards = async (areaId: string, nextWards: number) => {
    if (nextWards < 1 || nextWards > 30) return;
    try {
      await api.updateAreaWards(areaId, nextWards);
      const r = await api.getAreas();
      setAreas(r.areas);
    } catch {
      // ignore
    }
  };

  const handleDecideAdmin = async (id: string, decision: 'approved' | 'rejected') => {
    try {
      await api.decideAdminRequest(id, decision);
      const r = await api.getAdminRequests();
      setPendingAdmins(r.pending);
      setApprovedAdmins(r.admins);
    } catch {
      // ignore
    }
  };

  const handlePromoteWorker = async (id: string) => {
    try {
      await api.promoteUserRole(id, 'admin');
      await loadAll();
    } catch {
      // ignore
    }
  };

  const lookupAreaName = (areaId: string, fallbackBn?: string, fallbackEn?: string) => {
    const found = areas.find((a) => a.id === areaId);
    return areaName(found, fallbackBn, fallbackEn);
  };

  return (
    <div className="max-w-[1520px] mx-auto px-4 sm:px-6 pt-1 pb-24 md:pb-8 space-y-4">
      {/* Reference-Style Floating White KPI Cards with Dark Rounded-Square Icons */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="soft-card p-3.5 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-3">
            <div className="ink-icon-tile h-11 w-11 shrink-0">
              <Radio className={`h-5 w-5 ${wsConnected ? 'text-[#FFD52E] animate-pulse' : 'text-white/50'}`} />
            </div>
            <div>
              <div className="text-[11px] font-medium text-[#8A8D9F]">{t('লাইভ কর্মী', 'Live Workers')}</div>
              <div className="font-num text-xl font-extrabold text-[#1C1C2B]">{stats?.active_workers ?? 0}</div>
            </div>
          </div>
          <span className="rounded-full bg-[#FFF9DB] px-2 py-0.5 text-[10px] font-bold text-[#1C1C2B]">
            {wsConnected ? 'LIVE' : '...'}
          </span>
        </div>

        <div className="soft-card p-3.5 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-3">
            <div className="ink-icon-tile h-11 w-11 shrink-0">
              <Users className="h-5 w-5 text-white" />
            </div>
            <div>
              <div className="text-[11px] font-medium text-[#8A8D9F]">{t('মোট জরিপ', 'Total Entries')}</div>
              <div className="font-num text-xl font-extrabold text-[#1C1C2B]">{stats?.total_beneficiaries ?? 0}</div>
            </div>
          </div>
          <div className="flex h-7 w-7 items-center justify-center rounded-xl bg-[#1C1C2B] text-white">
            <ChevronRight className="h-4 w-4" />
          </div>
        </div>

        <div className="soft-card p-3.5 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#FFD52E] text-[#1C1C2B]">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <div className="text-[11px] font-medium text-[#8A8D9F]">{t('অতি জরুরি', 'Urgent Eligible')}</div>
              <div className="font-num text-xl font-extrabold text-[#1C1C2B]">{stats?.critical_eligible ?? 0}</div>
            </div>
          </div>
          <span className="font-num text-[11px] font-bold text-[#8A8D9F]">{formatDist(stats?.total_distance_m ?? 0)}</span>
        </div>

        <div className="soft-card p-3.5 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-3">
            <div className="ink-icon-tile h-11 w-11 shrink-0">
              <AlertTriangle className="h-5 w-5 text-[#FFD52E]" />
            </div>
            <div>
              <div className="text-[11px] font-medium text-[#8A8D9F]">{t('সন্দেহজনক / অনুরোধ', 'Flagged / Req')}</div>
              <div className="font-num text-xl font-extrabold text-[#1C1C2B]">
                {stats?.flagged ?? 0}
                {pendingAdmins.length > 0 && (
                  <span className="ml-1.5 rounded-full bg-[#FFD52E] px-2 py-0.5 text-[10px] font-bold text-[#1C1C2B]">
                    +{pendingAdmins.length}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Clean Minimal Horizontal Text Tabs (like Tables | Chairs | Lamps | All in reference!) + Pill Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="hidden md:flex items-center gap-6 text-sm font-semibold">
          {(
            [
              ['map', t('লাইভ ম্যাপ', 'Live Map')],
              ['list', t('জরিপ তালিকা', 'Entries')],
              ['public', t('পাবলিক রিপোর্ট', 'Report')],
              ['workers', t('কর্মী ও পারমিশন', 'Team & Roles')],
              ['audit', t('অডিট লগ', 'Audit Log')]
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setActiveTab(id)}
              className={`pb-1 transition ${
                activeTab === id
                  ? 'text-[#1C1C2B] font-extrabold border-b-2 border-[#FFD52E]'
                  : 'text-[#8A8D9F] hover:text-[#1C1C2B]'
              }`}
            >
              {label}
              {id === 'workers' && pendingAdmins.length > 0 && (
                <span className="ml-1.5 rounded-full bg-[#FFD52E] px-1.5 py-0.5 text-[10px] font-bold text-[#1C1C2B]">
                  {pendingAdmins.length}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Clean Single-Line Pill Filter Strip */}
        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
          <select
            value={areaFilter}
            onChange={(e) => {
              const id = e.target.value;
              setAreaFilter(id);
              setWardFilter('all');
              const found = areas.find((a) => a.id === id);
              if (found) setZoomTarget({ lat: found.center_lat, lng: found.center_lng, zoom: 15, ts: Date.now() });
            }}
            className="flex-1 sm:flex-none rounded-full bg-[#1C1C2B] px-3.5 py-2 text-xs font-semibold text-white shadow-card focus:outline-none"
          >
            <option value="all">{t('সকল এলাকা (ত্রিশাল)', 'All Areas (Trishal)')}</option>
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
            className="rounded-full bg-white px-3.5 py-2 text-xs font-semibold text-[#1C1C2B] shadow-card focus:outline-none disabled:opacity-50"
          >
            {!selectedFilterArea ? (
              <option value="all">{t('ওয়ার্ড', 'Ward')}</option>
            ) : (
              <>
                <option value="all">{t(`সব (${selectedFilterArea.wards})`, `All (${selectedFilterArea.wards})`)}</option>
                {filterWards.map((w) => (
                  <option key={w} value={w}>
                    {wardLabel(w)}
                  </option>
                ))}
              </>
            )}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-full bg-white px-3 py-2 text-xs font-semibold text-[#1C1C2B] shadow-card focus:outline-none"
          >
            <option value="all">{t('সব স্ট্যাটাস', 'All Status')}</option>
            <option value="flagged">{t('সন্দেহজনক', 'Flagged')}</option>
            <option value="pending">{t('অপেক্ষমাণ', 'Pending')}</option>
            <option value="approved">{t('অনুমোদিত', 'Approved')}</option>
          </select>

          <button
            onClick={loadAll}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#1C1C2B] shadow-card hover:bg-[#1C1C2B] hover:text-[#FFD52E] transition"
            aria-label={t('রিফ্রেশ', 'Refresh')}
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>

          <a
            href={`/api/export/csv?area_id=${areaFilter}&status=${statusFilter}`}
            className="btn-sun-pill px-3.5 py-2 text-xs flex items-center gap-1"
          >
            <Download className="h-3.5 w-3.5" /> CSV
          </a>
        </div>
      </div>

      {/* TAB 1: ORGANIZED LIVE MAP + LOCATION PINS + POPUP */}
      {activeTab === 'map' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Live HD Map FIRST on mobile, 8 cols on desktop */}
          <div className="order-1 lg:order-2 lg:col-span-8 h-[58vh] min-h-[380px] lg:h-[680px]">
            <AdminMap
              areas={areas}
              workers={workers}
              beneficiaries={beneficiaries}
              selectedAreaId={areaFilter}
              selectedBeneficiary={selectedBeneficiary}
              onSelectBeneficiary={handleSelectBeneficiary}
              visitTarget={visitTarget}
              onCloseVisit={() => setVisitTarget(null)}
              pathwaySession={pathwaySession}
              pathwayPoints={pathwayPoints}
              zoomTarget={zoomTarget}
            />
          </div>

          {/* Left Organized List: Active Pathways & Submissions */}
          <div className="order-2 lg:order-1 lg:col-span-4 space-y-4 lg:max-h-[680px] lg:overflow-y-auto pr-0.5">
            {/* Active & Recent Pathways */}
            <div className="soft-card p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-extrabold text-[#1C1C2B] flex items-center gap-2">
                  <Footprints className="h-4 w-4 text-[#1C1C2B]" /> {t('কর্মীর পাথওয়ে', 'Worker Pathways')}
                </h3>
                <span className="rounded-full bg-[#EEF0F5] px-2.5 py-0.5 font-num text-[11px] font-bold text-[#1C1C2B]">
                  {sessions.length}
                </span>
              </div>
              <div className="space-y-2">
                {sessions.slice(0, 6).map((s) => {
                  const active = pathwaySession?.id === s.id;
                  return (
                    <button
                      key={s.id}
                      onClick={() => loadPathway(s.id)}
                      className={`w-full text-left rounded-2xl p-3 transition flex items-center justify-between gap-2 ${
                        active ? 'bg-[#1C1C2B] text-white shadow-pill' : 'bg-[#F4F6FA] hover:bg-[#EAECEF] text-[#1C1C2B]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold truncate">{s.worker_name}</div>
                        <div className={`text-[11px] truncate ${active ? 'text-white/70' : 'text-[#8A8D9F]'}`}>
                          {lookupAreaName(s.area_id, s.area_name_bn)} · {wardLabel(s.ward_no)}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <span
                          className={`rounded-full px-2 py-0.5 font-num text-[10px] font-bold ${
                            s.status === 'active'
                              ? 'bg-[#FFD52E] text-[#1C1C2B]'
                              : active
                              ? 'bg-white/15 text-white'
                              : 'bg-white text-[#1C1C2B]'
                          }`}
                        >
                          {s.status === 'active' ? 'LIVE' : formatDist(s.total_distance_m)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Recent Submissions (Tap to open Popup or Direct Visit!) */}
            <div className="soft-card p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-extrabold text-[#1C1C2B] flex items-center gap-2">
                  <MapPin className="h-4 w-4 text-[#1C1C2B]" /> {t('সাবমিশন লোকেশন', 'Submission Pins')}
                </h3>
                <span className="rounded-full bg-[#FFD52E] px-2.5 py-0.5 font-num text-[11px] font-bold text-[#1C1C2B]">
                  {beneficiaries.length}
                </span>
              </div>
              <div className="space-y-2">
                {beneficiaries.map((b) => (
                  <div
                    key={b.id}
                    onClick={() => handleSelectBeneficiary(b)}
                    className="cursor-pointer rounded-2xl bg-[#F4F6FA] p-3 hover:bg-[#EAECEF] transition flex items-center justify-between gap-2.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl font-num text-xs font-extrabold ${
                          b.verification_status === 'flagged'
                            ? 'bg-red-100 text-red-600'
                            : b.verification_status === 'approved'
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-[#FFD52E] text-[#1C1C2B]'
                        }`}
                      >
                        {b.trust_score}%
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[#1C1C2B] truncate">{b.full_name}</div>
                        <div className="text-[11px] text-[#8A8D9F] truncate">
                          {lookupAreaName(b.area_id, b.area_name_bn, b.area_name_en)} · {wardLabel(b.ward_no)}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleStartVisit(b);
                      }}
                      className="btn-ink-pill px-3 py-1.5 text-[11px] flex items-center gap-1 shrink-0"
                    >
                      <Navigation className="h-3 w-3 text-[#FFD52E]" /> {t('ভিজিট', 'Visit')}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: BENEFICIARY LIST */}
      {activeTab === 'list' && (
        <div className="soft-card p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-3.5 top-3 h-4 w-4 text-[#8A8D9F]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('নাম, পাড়া বা ভাতার তথ্য খুঁজুন...', 'Search name, village, or aid...')}
                className="soft-input w-full pl-10 pr-4 py-2.5 text-xs"
              />
            </div>
            <select
              value={govtAidFilter}
              onChange={(e) => setGovtAidFilter(e.target.value)}
              className="soft-input px-3.5 py-2.5 text-xs font-semibold"
            >
              <option value="all">{t('সরকারি ভাতা: সব', 'Govt Aid: All')}</option>
              <option value="transferred">{t('ট্রান্সফার / বাদ', 'Transferred / Cut')}</option>
              <option value="stopped">{t('বন্ধ', 'Stopped')}</option>
              <option value="never">{t('কখনো পায়নি', 'Never')}</option>
              <option value="receiving">{t('পাচ্ছে', 'Receiving')}</option>
            </select>
            <select
              value={workerFilter}
              onChange={(e) => setWorkerFilter(e.target.value)}
              className="soft-input px-3.5 py-2.5 text-xs font-semibold"
            >
              <option value="all">{t('সব কর্মী', 'All Workers')}</option>
              {workers.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {beneficiaries.map((b) => (
              <div
                key={b.id}
                onClick={() => handleSelectBeneficiary(b)}
                className="cursor-pointer rounded-2xl bg-[#F4F6FA] p-4 hover:bg-[#EAECEF] transition flex items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-sm text-[#1C1C2B] truncate">{b.full_name}</span>
                    <span className="rounded-full bg-[#FFD52E] px-2 py-0.5 font-num text-[10px] font-bold text-[#1C1C2B]">
                      P{b.priority_score}
                    </span>
                  </div>
                  <div className="text-xs text-[#6B6E80] truncate">
                    {lookupAreaName(b.area_id, b.area_name_bn, b.area_name_en)} · {wardLabel(b.ward_no)} · {b.para_village}
                  </div>
                  <div className="text-[11px] text-[#8A8D9F]">
                    {aidLabel(b.govt_aid_status)} · {t('ট্রাস্ট', 'Trust')} {b.trust_score}% · {statusLabel(b.verification_status)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleStartVisit(b);
                  }}
                  className="btn-ink-pill px-3.5 py-2 text-xs flex items-center gap-1 shrink-0"
                >
                  <Navigation className="h-3.5 w-3.5 text-[#FFD52E]" /> {t('ভিজিট', 'Visit')}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: PRIVACY-SAFE PUBLIC REPORT */}
      {activeTab === 'public' && (
        <div className="soft-card p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <span className="rounded-full bg-[#FFD52E] px-2.5 py-0.5 text-[10px] font-bold text-[#1C1C2B]">
                PUBLIC REPORT
              </span>
              <h2 className="text-lg font-extrabold text-[#1C1C2B] mt-1">
                {t('ত্রিশাল — যোগ্য উপকারভোগী তালিকা', 'Trishal — Eligible Beneficiaries')}
              </h2>
            </div>
            <button onClick={() => window.print()} className="btn-ink-pill px-4 py-2 text-xs flex items-center gap-1.5">
              <Printer className="h-3.5 w-3.5 text-[#FFD52E]" /> {t('প্রিন্ট', 'Print')}
            </button>
          </div>

          {publicReport && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="rounded-2xl bg-[#F4F6FA] p-3">
                  <div className="text-[#8A8D9F]">{t('যোগ্য পরিবার', 'Eligible')}</div>
                  <div className="font-num text-xl font-extrabold text-[#1C1C2B] mt-0.5">{publicReport.summary.total_eligible}</div>
                </div>
                <div className="rounded-2xl bg-[#FFF9DB] p-3">
                  <div className="text-[#8A8D9F]">{t('অতি জরুরি', 'Critical')}</div>
                  <div className="font-num text-xl font-extrabold text-[#1C1C2B] mt-0.5">{publicReport.summary.critical_count}</div>
                </div>
                <div className="rounded-2xl bg-[#F4F6FA] p-3">
                  <div className="text-[#8A8D9F]">{t('ভাতা বাদ/ট্রান্সফার', 'Aid Cut')}</div>
                  <div className="font-num text-xl font-extrabold text-[#1C1C2B] mt-0.5">
                    {publicReport.summary.stopped_or_transferred_aid}
                  </div>
                </div>
                <div className="rounded-2xl bg-[#F4F6FA] p-3">
                  <div className="text-[#8A8D9F]">{t('গড় ট্রাস্ট', 'Avg Trust')}</div>
                  <div className="font-num text-xl font-extrabold text-[#1C1C2B] mt-0.5">{publicReport.summary.avg_trust_score}%</div>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#EEF0F5] text-[#8A8D9F]">
                    <tr>
                      <th className="py-2.5 px-2">#</th>
                      <th className="py-2.5 px-2">{t('নাম', 'Name')}</th>
                      <th className="py-2.5 px-2">{t('এলাকা', 'Area')}</th>
                      <th className="py-2.5 px-2">{t('সরকারি ভাতা', 'Govt Aid')}</th>
                      <th className="py-2.5 px-2">{t('স্কোর', 'Score')}</th>
                      <th className="py-2.5 px-2">{t('ফোন', 'Phone')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF0F5]">
                    {publicReport.entries.map((e, i) => (
                      <tr key={e.id}>
                        <td className="py-3 px-2 font-num text-[#8A8D9F]">{String(i + 1).padStart(2, '0')}</td>
                        <td className="py-3 px-2">
                          <div className="font-bold text-[#1C1C2B]">{e.full_name}</div>
                          <div className="text-[11px] text-[#8A8D9F]">{e.father_or_husband}</div>
                        </td>
                        <td className="py-3 px-2 text-[#1C1C2B]">
                          {e.area_name_bn} · {wardLabel(e.ward_no)} ({e.para_village})
                        </td>
                        <td className="py-3 px-2 text-[#6B6E80]">{aidLabel(e.govt_aid_status)}</td>
                        <td className="py-3 px-2">
                          <span className="rounded-full bg-[#FFD52E] px-2 py-0.5 font-num font-bold text-[#1C1C2B]">
                            {e.priority_score}
                          </span>
                        </td>
                        <td className="py-3 px-2 font-num text-[#8A8D9F]">{e.phone_masked}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 4: WORKERS, ADMIN PERMISSIONS & WARD CONFIG */}
      {activeTab === 'workers' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 space-y-4">
            {/* Admin Permission Requests */}
            <div className="soft-card p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-extrabold text-[#1C1C2B]">
                  {t('অ্যাডমিন পারমিশন অনুরোধ', 'Admin Permission Requests')}
                </h3>
                <span className="rounded-full bg-[#FFD52E] px-2.5 py-0.5 font-num text-xs font-bold text-[#1C1C2B]">
                  {pendingAdmins.length}
                </span>
              </div>
              {pendingAdmins.length === 0 ? (
                <div className="text-xs text-[#8A8D9F]">{t('কোনো অপেক্ষমাণ অনুরোধ নেই।', 'No pending admin requests.')}</div>
              ) : (
                pendingAdmins.map((req) => (
                  <div
                    key={req.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#FFF9DB] p-3.5 text-xs"
                  >
                    <div>
                      <div className="font-bold text-[#1C1C2B]">{req.name}</div>
                      <div className="font-num text-[#6B6E80]">{req.phone}</div>
                      {req.request_note && <div className="text-[11px] text-[#1C1C2B] mt-0.5">{req.request_note}</div>}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button onClick={() => handleDecideAdmin(req.id, 'approved')} className="btn-ink-pill px-3.5 py-1.5 text-[11px]">
                        {t('অনুমোদন', 'Approve')}
                      </button>
                      <button
                        onClick={() => handleDecideAdmin(req.id, 'rejected')}
                        className="rounded-full bg-white px-3.5 py-1.5 text-[11px] font-bold text-red-600 shadow-sm"
                      >
                        {t('বাতিল', 'Reject')}
                      </button>
                    </div>
                  </div>
                ))
              )}

              {approvedAdmins.length > 0 && (
                <div className="border-t border-[#EEF0F5] pt-2.5 space-y-1">
                  <div className="text-[11px] font-bold text-[#8A8D9F]">
                    {t('সক্রিয় অ্যাডমিন', 'Active Admins')} ({approvedAdmins.length})
                  </div>
                  {approvedAdmins.map((a) => (
                    <div key={a.id} className="flex items-center justify-between text-xs text-[#1C1C2B]">
                      <span className="font-semibold">{a.name}</span>
                      <span className="font-num text-[#8A8D9F]">{a.phone}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Field Workers */}
            <div className="soft-card p-5 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-extrabold text-[#1C1C2B]">{t('ফিল্ড কর্মী', 'Field Workers')}</h3>
                <span className="rounded-full bg-[#EEF0F5] px-2.5 py-0.5 font-num text-xs font-bold text-[#1C1C2B]">
                  {workers.length}
                </span>
              </div>
              {workers.map((w) => (
                <div
                  key={w.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#F4F6FA] p-3 text-xs"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-[#1C1C2B]">{w.name}</span>
                      {w.active_session_id && (
                        <span className="rounded-full bg-[#FFD52E] px-2 py-0.5 font-num text-[9px] font-bold text-[#1C1C2B]">
                          LIVE
                        </span>
                      )}
                    </div>
                    <div className="text-[#8A8D9F] mt-0.5">
                      {lookupAreaName(w.assigned_area_id, w.area_name_bn, w.area_name_en)} · {wardLabel(w.assigned_ward_no)} ·{' '}
                      <span className="font-num">{w.phone}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="text-right font-num text-[11px] text-[#6B6E80]">
                      <div className="font-bold text-[#1C1C2B]">
                        {w.total_submissions ?? 0} {t('এন্ট্রি', 'entries')}
                      </div>
                      <div>{formatDist(w.total_walked_m ?? 0)}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handlePromoteWorker(w.id)}
                      className="rounded-full bg-white px-3 py-1.5 text-[10px] font-bold text-[#1C1C2B] shadow-sm hover:bg-[#1C1C2B] hover:text-white transition"
                    >
                      {t('অ্যাডমিন', 'Make Admin')}
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Union/Pourashava Ward Count Config */}
            <div className="soft-card p-5 space-y-2.5">
              <h3 className="text-sm font-extrabold text-[#1C1C2B]">
                {t('ইউনিয়ন / পৌরসভা ওয়ার্ড সংখ্যা', 'Union / Pourashava Ward Count')}
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {areas.map((a) => (
                  <div key={a.id} className="flex items-center justify-between rounded-2xl bg-[#F4F6FA] px-3 py-2 text-xs">
                    <span className="font-semibold text-[#1C1C2B] truncate pr-2">{areaName(a)}</span>
                    <div className="flex items-center gap-1.5 shrink-0 font-num">
                      <button
                        type="button"
                        onClick={() => handleUpdateAreaWards(a.id, a.wards - 1)}
                        className="h-7 w-7 rounded-full bg-white font-bold text-[#1C1C2B] shadow-sm hover:bg-[#1C1C2B] hover:text-white"
                      >
                        −
                      </button>
                      <span className="w-6 text-center font-extrabold text-[#1C1C2B]">{a.wards}</span>
                      <button
                        type="button"
                        onClick={() => handleUpdateAreaWards(a.id, a.wards + 1)}
                        className="h-7 w-7 rounded-full bg-white font-bold text-[#1C1C2B] shadow-sm hover:bg-[#1C1C2B] hover:text-white"
                      >
                        +
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Add New Worker Card */}
          <div className="lg:col-span-5 soft-card p-5 h-fit space-y-3">
            <h3 className="text-sm font-extrabold text-[#1C1C2B]">{t('নতুন কর্মী যুক্ত করুন', 'Add Field Worker')}</h3>
            <form onSubmit={handleCreateWorker} className="space-y-3 text-xs">
              <input
                required
                value={newWorker.name}
                onChange={(e) => setNewWorker({ ...newWorker, name: e.target.value })}
                placeholder={t('কর্মীর নাম', 'Full Name')}
                className="soft-input w-full px-3.5 py-2.5"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  required
                  value={newWorker.phone}
                  onChange={(e) => setNewWorker({ ...newWorker, phone: e.target.value })}
                  placeholder={t('মোবাইল', 'Phone')}
                  className="soft-input px-3.5 py-2.5 font-num"
                />
                <input
                  required
                  value={newWorker.pin}
                  onChange={(e) => setNewWorker({ ...newWorker, pin: e.target.value })}
                  placeholder={t('পিন', 'PIN')}
                  className="soft-input px-3.5 py-2.5 font-num"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={newWorker.assigned_area_id}
                  onChange={(e) => {
                    const a = areas.find((x) => x.id === e.target.value);
                    setNewWorker({
                      ...newWorker,
                      assigned_area_id: e.target.value,
                      assigned_ward_no: 1,
                      home_lat: a ? String(a.center_lat - 0.0015) : newWorker.home_lat,
                      home_lng: a ? String(a.center_lng - 0.0015) : newWorker.home_lng
                    });
                  }}
                  className="soft-input px-3 py-2.5"
                >
                  {areas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {areaName(a)} ({a.wards})
                    </option>
                  ))}
                </select>
                <select
                  value={newWorker.assigned_ward_no}
                  onChange={(e) => setNewWorker({ ...newWorker, assigned_ward_no: Number(e.target.value) })}
                  className="soft-input px-3 py-2.5"
                >
                  {newWorkerWards.map((w) => (
                    <option key={w} value={w}>
                      {wardLabel(w)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  value={newWorker.home_lat}
                  onChange={(e) => setNewWorker({ ...newWorker, home_lat: e.target.value })}
                  placeholder={t('বাসার Lat', 'Home Lat')}
                  className="soft-input px-3 py-2 font-num"
                />
                <input
                  value={newWorker.home_lng}
                  onChange={(e) => setNewWorker({ ...newWorker, home_lng: e.target.value })}
                  placeholder={t('বাসার Lng', 'Home Lng')}
                  className="soft-input px-3 py-2 font-num"
                />
              </div>
              {workerMsg && <div className="font-bold text-emerald-700">{workerMsg}</div>}
              <button type="submit" className="w-full btn-ink-pill py-3 flex items-center justify-center gap-2">
                {t('সংরক্ষণ করুন', 'Save Worker')} <ArrowRight className="h-4 w-4 text-[#FFD52E]" />
              </button>
            </form>
          </div>
        </div>
      )}

      {/* TAB 5: AUDIT LOG */}
      {activeTab === 'audit' && (
        <div className="soft-card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-extrabold text-[#1C1C2B]">{t('অডিট লগ', 'Audit Log')}</h3>
            <button
              onClick={() => api.getAuditLogs().then((r) => setAuditLogs(r.logs))}
              className="rounded-full bg-[#EEF0F5] px-3 py-1 text-xs font-bold text-[#1C1C2B]"
            >
              {t('রিফ্রেশ', 'Refresh')}
            </button>
          </div>
          <div className="space-y-2">
            {auditLogs.map((log) => (
              <div
                key={log.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#F4F6FA] px-3.5 py-2.5 text-xs"
              >
                <div>
                  <span className="rounded-full bg-[#1C1C2B] px-2 py-0.5 font-num text-[10px] font-bold text-[#FFD52E] mr-2">
                    {log.action}
                  </span>
                  <span className="text-[#1C1C2B] font-medium">{log.summary_bn}</span>
                </div>
                <span className="font-num text-[10px] text-[#8A8D9F]">{formatTimeBn(log.created_at)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* RICH BENEFICIARY LOCATION POPUP MODAL (Opens when clicking any Location Pin on Map!) */}
      {popupOpen && selectedBeneficiary && (
        <div
          className="fixed inset-0 z-[1000] bg-[#1C1C2B]/45 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setPopupOpen(false)}
        >
          <div
            className="w-full sm:max-w-lg max-h-[88vh] overflow-y-auto rounded-t-[28px] sm:rounded-[28px] bg-white p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#FFD52E] text-[#1C1C2B]">
                  <MapPin className="h-6 w-6" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="text-lg font-extrabold text-[#1C1C2B] truncate">{selectedBeneficiary.full_name}</h3>
                    <span className="rounded-full bg-[#1C1C2B] px-2 py-0.5 font-num text-[11px] font-bold text-[#FFD52E]">
                      {selectedBeneficiary.trust_score}%
                    </span>
                  </div>
                  <div className="text-xs text-[#8A8D9F]">
                    {selectedBeneficiary.father_or_husband} ·{' '}
                    {lookupAreaName(selectedBeneficiary.area_id, selectedBeneficiary.area_name_bn, selectedBeneficiary.area_name_en)},{' '}
                    {wardLabel(selectedBeneficiary.ward_no)}
                  </div>
                </div>
              </div>
              <button
                onClick={() => setPopupOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-[#EEF0F5] text-[#1C1C2B] hover:bg-[#1C1C2B] hover:text-white transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* PRIMARY ACTION ROW: 'ভিজিট' (Live Route Navigation) + Rooftop Zoom */}
            <div className="grid grid-cols-2 gap-2.5">
              <button
                onClick={() => handleStartVisit(selectedBeneficiary)}
                className="btn-ink-pill py-3 px-4 text-xs flex items-center justify-center gap-2"
              >
                <Navigation className="h-4 w-4 text-[#FFD52E]" /> {t('ভিজিট (রাস্তা দেখুন)', 'Visit (Route)')}
              </button>
              <button
                onClick={() => {
                  setPopupOpen(false);
                  setZoomTarget({ lat: selectedBeneficiary.lat, lng: selectedBeneficiary.lng, zoom: 21, ts: Date.now() });
                }}
                className="btn-sun-pill py-3 px-4 text-xs flex items-center justify-center gap-1.5"
              >
                <Crosshair className="h-4 w-4" /> {t('ছাদ জুম (HD)', 'Rooftop HD')}
              </button>
            </div>

            {/* Form Details Grid */}
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-2xl bg-[#F4F6FA] p-3">
                <div className="text-[10px] text-[#8A8D9F]">{t('গ্রাম / পাড়া ও হোল্ডিং', 'Village & Holding')}</div>
                <div className="font-bold text-[#1C1C2B] mt-0.5">
                  {selectedBeneficiary.para_village} {selectedBeneficiary.holding_no}
                </div>
              </div>
              <div className="rounded-2xl bg-[#F4F6FA] p-3">
                <div className="text-[10px] text-[#8A8D9F]">{t('ধরন ও ঘর', 'Category & House')}</div>
                <div className="font-bold text-[#1C1C2B] mt-0.5">
                  {selectedBeneficiary.category} · {selectedBeneficiary.house_type}
                </div>
              </div>
              <div className="rounded-2xl bg-[#FFFCE6] p-3">
                <div className="text-[10px] text-[#8A8D9F]">{t('প্রায়োরিটি স্কোর', 'Priority Score')}</div>
                <div className="font-num text-sm font-extrabold text-[#1C1C2B] mt-0.5">
                  {selectedBeneficiary.priority_score} / 100
                </div>
              </div>
              <div className="rounded-2xl bg-[#F4F6FA] p-3">
                <div className="text-[10px] text-[#8A8D9F]">{t('সরকারি সহায়তা', 'Govt Aid')}</div>
                <div className="font-bold text-[#1C1C2B] mt-0.5">{aidLabel(selectedBeneficiary.govt_aid_status)}</div>
              </div>
            </div>

            {selectedBeneficiary.govt_aid_detail && (
              <div className="rounded-2xl bg-[#FFF9DB] px-3.5 py-2.5 text-xs text-[#1C1C2B] font-medium">
                {selectedBeneficiary.govt_aid_program ? `${selectedBeneficiary.govt_aid_program}: ` : ''}
                {selectedBeneficiary.govt_aid_detail}
              </div>
            )}

            {/* Collector Verification Telemetry */}
            <div className="grid grid-cols-3 gap-2 text-center text-xs">
              <div className="rounded-2xl bg-[#F4F6FA] p-2.5">
                <div className="text-[10px] text-[#8A8D9F]">{t('অবস্থান', 'Dwell')}</div>
                <div className="font-num font-bold text-[#1C1C2B]">{selectedBeneficiary.dwell_seconds}s</div>
              </div>
              <div className="rounded-2xl bg-[#F4F6FA] p-2.5">
                <div className="text-[10px] text-[#8A8D9F]">{t('পদক্ষেপ', 'Steps')}</div>
                <div className="font-num font-bold text-[#1C1C2B]">{selectedBeneficiary.steps_since_last_entry ?? 0}</div>
              </div>
              <div className="rounded-2xl bg-[#F4F6FA] p-2.5">
                <div className="text-[10px] text-[#8A8D9F]">{t('নিজ বাসা হতে', 'From Home')}</div>
                <div className={`font-num font-bold ${selectedBeneficiary.near_worker_home ? 'text-red-600' : 'text-[#1C1C2B]'}`}>
                  {formatDist(selectedBeneficiary.distance_from_worker_home_m)}
                </div>
              </div>
            </div>

            {/* Fraud Flags */}
            {selectedBeneficiary.fraud_flags.length > 0 && (
              <div className="space-y-1.5">
                {selectedBeneficiary.fraud_flags.map((f, i) => (
                  <div key={i} className="rounded-2xl bg-red-50 border border-red-200 p-2.5 text-xs">
                    <div className="font-bold text-red-700">{lang === 'bn' ? f.title_bn : f.code}</div>
                    <div className="text-[11px] text-red-600/90 mt-0.5">{f.detail_bn}</div>
                  </div>
                ))}
              </div>
            )}

            {/* Watermarked House Photo */}
            {selectedBeneficiary.house_photo_path && (
              <img
                src={selectedBeneficiary.house_photo_path}
                alt={t('বাড়ির ছবি', 'House photo')}
                className="w-full rounded-2xl shadow-card object-cover"
              />
            )}

            <div className="text-[11px] text-[#8A8D9F] font-num">
              {t('তথ্যদাতা', 'Collector')}: {selectedBeneficiary.worker_name} · {selectedBeneficiary.phone || '—'} ·{' '}
              {formatTimeBn(selectedBeneficiary.created_at)}
            </div>

            {/* Admin Actions */}
            <div className="space-y-2.5 pt-2 border-t border-[#EEF0F5]">
              <input
                type="text"
                value={adminNote}
                onChange={(e) => setAdminNote(e.target.value)}
                placeholder={t('অ্যাডমিন নোট লিখুন...', 'Admin note...')}
                className="soft-input w-full px-3.5 py-2.5 text-xs"
              />
              <div className="grid grid-cols-3 gap-2 text-xs">
                <button
                  disabled={verifying}
                  onClick={() => handleVerify('approved')}
                  className="btn-ink-pill py-2.5"
                >
                  {t('অনুমোদন', 'Approve')}
                </button>
                <button
                  disabled={verifying}
                  onClick={() => handleVerify('flagged')}
                  className="btn-sun-pill py-2.5"
                >
                  {t('ফ্ল্যাগ', 'Flag')}
                </button>
                <button
                  disabled={verifying}
                  onClick={() => handleVerify('rejected')}
                  className="rounded-full bg-[#EEF0F5] py-2.5 font-bold text-red-600 hover:bg-red-100 transition"
                >
                  {t('বাতিল', 'Reject')}
                </button>
              </div>
              <button
                disabled={verifying}
                onClick={handlePeerVerify}
                className="w-full rounded-full bg-[#F4F6FA] py-2 text-xs font-bold text-[#1C1C2B] hover:bg-[#EAECEF] transition"
              >
                {selectedBeneficiary.peer_verified
                  ? t('ক্রস-চেক সম্পন্ন ✓', 'Cross-Checked ✓')
                  : t('ক্রস-চেক মার্ক করুন', 'Mark Cross-Check')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SIGNATURE FLOATING DARK PILL BOTTOM NAVIGATION BAR (Exact Reference Match!) */}
      <nav className="md:hidden fixed bottom-3 left-4 right-4 z-[900] rounded-full bg-[#1C1C2B] px-2 py-2 shadow-pill flex items-center justify-around">
        {(
          [
            ['map', t('ম্যাপ', 'Map'), MapIcon],
            ['list', t('তালিকা', 'List'), List],
            ['public', t('রিপোর্ট', 'Report'), FileText],
            ['workers', t('কর্মী', 'Team'), Users],
            ['audit', t('লগ', 'Log'), History]
          ] as const
        ).map(([id, label, Icon]) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              onClick={() => setActiveTab(id)}
              className={`flex items-center gap-1.5 rounded-full px-3 py-2 text-[11px] font-bold transition ${
                active ? 'bg-white/15 text-white' : 'text-white/55 hover:text-white'
              }`}
            >
              <Icon className={`h-4 w-4 ${active ? 'text-[#FFD52E]' : ''}`} />
              {active && <span>{label}</span>}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
