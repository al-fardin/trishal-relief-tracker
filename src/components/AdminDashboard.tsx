import {
  ArrowRight,
  Crosshair,
  Download,
  FileText,
  History,
  List,
  Map as MapIcon,
  Printer,
  RefreshCw,
  Search,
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

  // Map selection & pathway
  const [selectedBeneficiary, setSelectedBeneficiary] = useState<Beneficiary | null>(null);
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

  // Dynamic ward lists strictly per selected Union / Pourashava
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

  const newWorkerWards = useMemo(() => {
    const count = newWorkerArea?.wards || 9;
    return Array.from({ length: count }, (_, i) => i + 1);
  }, [newWorkerArea]);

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
        api.getAdminRequests().then((r) => {
          setPendingAdmins(r.pending);
          setApprovedAdmins(r.admins);
        }).catch(() => {});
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

  const handleSelectBeneficiary = async (b: Beneficiary) => {
    setSelectedBeneficiary(b);
    setAdminNote(b.admin_note || '');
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
      setWorkerMsg(t('সংরক্ষিত', 'Saved'));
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
    <div className="max-w-[1600px] mx-auto px-3 sm:px-5 pt-3 pb-20 md:pb-6 space-y-3">
      {/* Compact Hairline KPI Row */}
      <div className="grid grid-cols-4 lg:grid-cols-6 border border-white/15 bg-[#111111] divide-x divide-white/10">
        <div className="p-2.5 sm:p-3">
          <div className="flex items-center justify-between text-[10px] text-white/50">
            <span>{t('লাইভ', 'Live')}</span>
            <span className="font-num text-[#E86A17]">{wsConnected ? 'ON' : '...'}</span>
          </div>
          <div className="mt-0.5 text-lg sm:text-2xl font-num font-light text-white">{stats?.active_workers ?? 0}</div>
        </div>
        <div className="p-2.5 sm:p-3">
          <div className="flex items-center justify-between text-[10px] text-white/50">
            <span>{t('তালিকা', 'Entries')}</span>
            <span className="font-num text-white/40">[01]</span>
          </div>
          <div className="mt-0.5 text-lg sm:text-2xl font-num font-light text-white">{stats?.total_beneficiaries ?? 0}</div>
        </div>
        <div className="p-2.5 sm:p-3">
          <div className="flex items-center justify-between text-[10px] text-white/50">
            <span>{t('জরুরি', 'Urgent')}</span>
            <span className="font-num text-[#E86A17]">[02]</span>
          </div>
          <div className="mt-0.5 text-lg sm:text-2xl font-num font-light text-[#E86A17]">{stats?.critical_eligible ?? 0}</div>
        </div>
        <div className="p-2.5 sm:p-3">
          <div className="flex items-center justify-between text-[10px] text-white/50">
            <span>{t('ফ্ল্যাগ', 'Flagged')}</span>
            <span className="font-num text-white/40">[03]</span>
          </div>
          <div className="mt-0.5 text-lg sm:text-2xl font-num font-light text-white">{stats?.flagged ?? 0}</div>
        </div>
        <div className="hidden lg:block p-3">
          <div className="flex items-center justify-between text-[10px] text-white/50">
            <span>{t('ভাতা বাদ', 'Aid Cut')}</span>
            <span className="font-num text-white/40">[04]</span>
          </div>
          <div className="mt-0.5 text-2xl font-num font-light text-white">{stats?.aid_deprived_count ?? 0}</div>
        </div>
        <div className="hidden lg:block p-3">
          <div className="flex items-center justify-between text-[10px] text-white/50">
            <span>{t('পাথওয়ে', 'Pathway')}</span>
            <span className="font-num text-white/40">[05]</span>
          </div>
          <div className="mt-0.5 text-xl font-num font-light text-white">{formatDist(stats?.total_distance_m ?? 0)}</div>
        </div>
      </div>

      {/* Desktop Nav + Dynamic Area/Ward Filter Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/15 pb-2.5">
        <div className="hidden md:flex items-center gap-5 text-xs">
          {(
            [
              ['map', t('ম্যাপ', 'Map')],
              ['list', t('তালিকা', 'List')],
              ['public', t('রিপোর্ট', 'Report')],
              ['workers', t('কর্মী ও এলাকা', 'Workers & Areas')],
              ['audit', t('লগ', 'Log')]
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setActiveTab(id)}
              className={`pb-1 transition ${
                activeTab === id ? 'text-white border-b border-[#E86A17]' : 'text-white/55 hover:text-white'
              }`}
            >
              {activeTab === id ? '▸ ' : ''}
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 w-full md:w-auto">
          <select
            value={areaFilter}
            onChange={(e) => {
              const id = e.target.value;
              setAreaFilter(id);
              setWardFilter('all'); // Reset ward whenever Union/Pourashava changes!
              const found = areas.find((a) => a.id === id);
              if (found) setZoomTarget({ lat: found.center_lat, lng: found.center_lng, zoom: 15, ts: Date.now() });
            }}
            className="flex-1 md:flex-none border border-white/15 bg-[#121212] px-2.5 py-1.5 text-xs text-white focus:border-[#E86A17] focus:outline-none"
          >
            <option value="all">{t('সকল এলাকা', 'All Areas')}</option>
            {areas.map((a) => (
              <option key={a.id} value={a.id}>
                {areaName(a)} ({a.wards} {t('ওয়ার্ড', 'W')})
              </option>
            ))}
          </select>

          {/* Dynamic Ward dropdown strictly bound to selected Union/Pourashava */}
          <select
            value={wardFilter}
            disabled={!selectedFilterArea}
            onChange={(e) => setWardFilter(e.target.value)}
            className="border border-white/15 bg-[#121212] px-2 py-1.5 text-xs text-white focus:border-[#E86A17] focus:outline-none disabled:opacity-45"
          >
            {!selectedFilterArea ? (
              <option value="all">{t('ওয়ার্ড (এলাকা দিন)', 'Ward (Pick area)')}</option>
            ) : (
              <>
                <option value="all">
                  {t(`সব ওয়ার্ড (${selectedFilterArea.wards})`, `All Wards (${selectedFilterArea.wards})`)}
                </option>
                {filterWards.map((w) => (
                  <option key={w} value={w}>
                    {wardLabel(w)}
                  </option>
                ))}
              </>
            )}
          </select>

          <select
            value={govtAidFilter}
            onChange={(e) => setGovtAidFilter(e.target.value)}
            className="hidden sm:block border border-white/15 bg-[#121212] px-2 py-1.5 text-xs text-white focus:border-[#E86A17] focus:outline-none"
          >
            <option value="all">{t('সরকারি ভাতা', 'Govt Aid')}</option>
            <option value="transferred">{t('ট্রান্সফার/বাদ', 'Transferred')}</option>
            <option value="stopped">{t('বন্ধ', 'Stopped')}</option>
            <option value="never">{t('কখনো পায়নি', 'Never')}</option>
            <option value="receiving">{t('পাচ্ছে', 'Receiving')}</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="border border-white/15 bg-[#121212] px-2 py-1.5 text-xs text-white focus:border-[#E86A17] focus:outline-none"
          >
            <option value="all">{t('স্ট্যাটাস', 'Status')}</option>
            <option value="flagged">{t('সন্দেহজনক', 'Flagged')}</option>
            <option value="pending">{t('অপেক্ষমাণ', 'Pending')}</option>
            <option value="approved">{t('অনুমোদিত', 'Approved')}</option>
          </select>

          <button
            onClick={loadAll}
            className="border border-white/15 bg-[#121212] p-1.5 text-white/80 hover:border-[#E86A17]"
            aria-label={t('রিফ্রেশ', 'Refresh')}
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>

          <a
            href={`/api/export/csv?area_id=${areaFilter}&status=${statusFilter}`}
            className="border border-white/25 bg-white px-2.5 py-1.5 text-[11px] font-geo font-semibold text-black hover:bg-white/90 flex items-center gap-1"
          >
            <Download className="h-3 w-3" /> CSV
          </a>
        </div>
      </div>

      {/* TAB 1: LIVE HD MAP */}
      {activeTab === 'map' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
          <div className={`order-1 lg:order-2 ${selectedBeneficiary ? 'lg:col-span-5' : 'lg:col-span-9'} h-[54vh] min-h-[350px] lg:h-[700px]`}>
            <AdminMap
              areas={areas}
              workers={workers}
              beneficiaries={beneficiaries}
              selectedAreaId={areaFilter}
              selectedBeneficiary={selectedBeneficiary}
              onSelectBeneficiary={handleSelectBeneficiary}
              pathwaySession={pathwaySession}
              pathwayPoints={pathwayPoints}
              zoomTarget={zoomTarget}
            />
          </div>

          {selectedBeneficiary && (
            <div className="order-2 lg:order-3 lg:col-span-4 bracket-card p-4 lg:max-h-[700px] lg:overflow-y-auto space-y-3">
              <div className="flex items-start justify-between gap-2 border-b border-white/10 pb-2.5">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-white">{selectedBeneficiary.full_name}</h3>
                    <span className="font-num text-xs text-[#E86A17]">{selectedBeneficiary.trust_score}%</span>
                  </div>
                  <div className="text-xs text-white/60 mt-0.5">
                    {selectedBeneficiary.father_or_husband} ·{' '}
                    {lookupAreaName(selectedBeneficiary.area_id, selectedBeneficiary.area_name_bn, selectedBeneficiary.area_name_en)},{' '}
                    {wardLabel(selectedBeneficiary.ward_no)}
                  </div>
                </div>
                <button
                  onClick={() => setSelectedBeneficiary(null)}
                  className="border border-white/15 p-1 text-white/70 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="hairline-card p-2">
                  <div className="text-[10px] text-white/50">{t('প্রায়োরিটি', 'Priority')}</div>
                  <div className="font-num text-sm text-[#E86A17] mt-0.5">{selectedBeneficiary.priority_score} / 100</div>
                </div>
                <div className="hairline-card p-2">
                  <div className="text-[10px] text-white/50">{t('সরকারি সহায়তা', 'Govt Aid')}</div>
                  <div className="text-xs text-white mt-0.5">{aidLabel(selectedBeneficiary.govt_aid_status)}</div>
                </div>
              </div>

              {selectedBeneficiary.govt_aid_detail && (
                <div className="border-l-2 border-[#E86A17] bg-[#171717] px-2.5 py-2 text-xs text-white/85">
                  {selectedBeneficiary.govt_aid_program ? `${selectedBeneficiary.govt_aid_program}: ` : ''}
                  {selectedBeneficiary.govt_aid_detail}
                </div>
              )}

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  onClick={() =>
                    setZoomTarget({
                      lat: selectedBeneficiary.lat,
                      lng: selectedBeneficiary.lng,
                      zoom: 21,
                      ts: Date.now()
                    })
                  }
                  className="btn-white py-2 px-2.5 text-xs flex items-center justify-center gap-1.5"
                >
                  <Crosshair className="h-3.5 w-3.5" /> {t('ছাদ জুম (HD)', 'Rooftop (HD)')}
                </button>
                <a
                  href={`https://www.google.com/maps/@${selectedBeneficiary.lat},${selectedBeneficiary.lng},21z/data=!3m1!1e3`}
                  target="_blank"
                  rel="noreferrer"
                  className="border border-white/25 py-2 px-2.5 text-xs text-white hover:border-[#E86A17] flex items-center justify-center gap-1"
                >
                  Google Maps ↗
                </a>
              </div>

              <div className="grid grid-cols-2 gap-1.5 text-xs">
                <div className="hairline-card p-2">
                  <div className="text-[10px] text-white/50">{t('অবস্থান / ফর্ম', 'Dwell / Form')}</div>
                  <div className="font-num text-white mt-0.5">
                    {selectedBeneficiary.dwell_seconds}s / {selectedBeneficiary.form_fill_seconds || 0}s
                  </div>
                </div>
                <div className="hairline-card p-2">
                  <div className="text-[10px] text-white/50">{t('পদক্ষেপ', 'Steps')}</div>
                  <div className="font-num text-white mt-0.5">{selectedBeneficiary.steps_since_last_entry ?? 0}</div>
                </div>
                <div className="hairline-card p-2">
                  <div className="text-[10px] text-white/50">{t('নিজ বাসা হতে', 'From Home')}</div>
                  <div className={`font-num mt-0.5 ${selectedBeneficiary.near_worker_home ? 'text-[#E86A17]' : 'text-white'}`}>
                    {formatDist(selectedBeneficiary.distance_from_worker_home_m)}
                  </div>
                </div>
                <div className="hairline-card p-2">
                  <div className="text-[10px] text-white/50">{t('ছবি ↔ সাবমিট', 'Photo ↔ Submit')}</div>
                  <div className="font-num text-white mt-0.5">
                    {selectedBeneficiary.photo_submit_distance_m != null
                      ? formatDist(selectedBeneficiary.photo_submit_distance_m)
                      : '—'}
                  </div>
                </div>
              </div>

              {selectedBeneficiary.fraud_flags.length > 0 && (
                <div className="space-y-1.5">
                  {selectedBeneficiary.fraud_flags.map((f, i) => (
                    <div key={i} className="border border-[#E86A17]/50 bg-[#1A120D] p-2 text-xs">
                      <div className="font-semibold text-[#E86A17]">{lang === 'bn' ? f.title_bn : f.code}</div>
                      <div className="text-[11px] text-white/75 mt-0.5">{f.detail_bn}</div>
                    </div>
                  ))}
                </div>
              )}

              {selectedBeneficiary.house_photo_path && (
                <img
                  src={selectedBeneficiary.house_photo_path}
                  alt={t('বাড়ির ছবি', 'House photo')}
                  className="w-full border border-white/15 object-cover"
                />
              )}

              <div className="text-xs text-white/70 space-y-1 border-t border-white/10 pt-2">
                <div>
                  {selectedBeneficiary.para_village} {selectedBeneficiary.holding_no} · {selectedBeneficiary.category} ·{' '}
                  {selectedBeneficiary.house_type}
                </div>
                <div className="font-num text-[11px] text-white/50">
                  {selectedBeneficiary.lat.toFixed(5)}, {selectedBeneficiary.lng.toFixed(5)} · {selectedBeneficiary.worker_name} ·{' '}
                  {formatTimeBn(selectedBeneficiary.created_at)}
                </div>
              </div>

              <div className="space-y-2 border-t border-white/10 pt-2.5">
                <input
                  type="text"
                  value={adminNote}
                  onChange={(e) => setAdminNote(e.target.value)}
                  placeholder={t('নোট...', 'Note...')}
                  className="w-full border border-white/15 bg-[#0A0A0A] px-2.5 py-1.5 text-xs text-white focus:border-[#E86A17] focus:outline-none"
                />
                <div className="grid grid-cols-3 gap-1.5 text-xs">
                  <button disabled={verifying} onClick={() => handleVerify('approved')} className="btn-white py-2">
                    {t('অনুমোদন', 'Approve')}
                  </button>
                  <button
                    disabled={verifying}
                    onClick={() => handleVerify('flagged')}
                    className="border border-[#E86A17] text-[#E86A17] py-2 hover:bg-[#E86A17] hover:text-black transition"
                  >
                    {t('ফ্ল্যাগ', 'Flag')}
                  </button>
                  <button
                    disabled={verifying}
                    onClick={() => handleVerify('rejected')}
                    className="border border-white/20 text-white/75 py-2 hover:border-white hover:text-white transition"
                  >
                    {t('বাতিল', 'Reject')}
                  </button>
                </div>
                <button
                  disabled={verifying}
                  onClick={handlePeerVerify}
                  className={`w-full border py-1.5 text-xs transition ${
                    selectedBeneficiary.peer_verified
                      ? 'border-white/40 bg-white/10 text-white'
                      : 'border-white/15 text-white/70 hover:border-[#E86A17] hover:text-white'
                  }`}
                >
                  {selectedBeneficiary.peer_verified
                    ? t('ক্রস-চেক সম্পন্ন ✓', 'Cross-Checked ✓')
                    : t('ক্রস-চেক মার্ক করুন', 'Mark Cross-Check')}
                </button>
              </div>
            </div>
          )}

          <div className="order-3 lg:order-1 lg:col-span-3 space-y-3 lg:max-h-[700px] lg:overflow-y-auto">
            <div className="bracket-card p-3">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs text-[#E86A17] font-semibold">{t('পাথওয়ে সেশন', 'Pathway Sessions')}</span>
                <span className="font-num text-[10px] text-white/45">[01]</span>
              </div>
              <div className="space-y-1.5">
                {sessions.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => loadPathway(s.id)}
                    className={`w-full text-left border p-2 transition ${
                      pathwaySession?.id === s.id
                        ? 'border-[#E86A17] bg-[#181410]'
                        : 'border-white/10 bg-[#0D0D0D] hover:border-white/30'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-white font-semibold">{s.worker_name}</span>
                      <span className={`font-num text-[10px] ${s.status === 'active' ? 'text-[#E86A17]' : 'text-white/45'}`}>
                        {s.status === 'active' ? 'LIVE' : formatDist(s.total_distance_m)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-white/55 mt-0.5">
                      <span>
                        {lookupAreaName(s.area_id, s.area_name_bn)} · {wardLabel(s.ward_no)}
                      </span>
                      <span className="font-num">{s.submissions_count}</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="hairline-card p-3">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs text-white/85 font-semibold">{t('সাবমিশন', 'Submissions')}</span>
                <span className="font-num text-[10px] text-[#E86A17]">[{String(beneficiaries.length).padStart(2, '0')}]</span>
              </div>
              <div className="space-y-1.5">
                {beneficiaries.map((b) => (
                  <button
                    key={b.id}
                    onClick={() => handleSelectBeneficiary(b)}
                    className={`w-full text-left border p-2 transition ${
                      selectedBeneficiary?.id === b.id
                        ? 'border-white bg-[#1B1B1B]'
                        : 'border-white/10 bg-[#0D0D0D] hover:border-white/30'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-white font-semibold truncate">{b.full_name}</span>
                      <span
                        className={`font-num text-[11px] shrink-0 ${
                          b.verification_status === 'flagged' ? 'text-[#E86A17]' : 'text-white/75'
                        }`}
                      >
                        {b.trust_score}%
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-white/50 mt-0.5">
                      <span className="truncate">
                        {lookupAreaName(b.area_id, b.area_name_bn, b.area_name_en)} · {wardLabel(b.ward_no)}
                      </span>
                      <span>{statusLabel(b.verification_status)}</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: LIST */}
      {activeTab === 'list' && (
        <div className="hairline-card p-3 sm:p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-white/40" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('নাম বা পাড়া খুঁজুন...', 'Search name or village...')}
                className="w-full border border-white/15 bg-[#0A0A0A] pl-8 pr-3 py-1.5 text-xs text-white focus:border-[#E86A17] focus:outline-none"
              />
            </div>
            <select
              value={workerFilter}
              onChange={(e) => setWorkerFilter(e.target.value)}
              className="border border-white/15 bg-[#0A0A0A] px-2.5 py-1.5 text-xs text-white"
            >
              <option value="all">{t('সব কর্মী', 'All Workers')}</option>
              {workers.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/15 text-white/50">
                <tr>
                  <th className="py-2 px-2">{t('নাম', 'Name')}</th>
                  <th className="py-2 px-2">{t('এলাকা', 'Area')}</th>
                  <th className="py-2 px-2">{t('সরকারি ভাতা', 'Govt Aid')}</th>
                  <th className="py-2 px-2">{t('স্কোর', 'Priority')}</th>
                  <th className="py-2 px-2">{t('ট্রাস্ট', 'Trust')}</th>
                  <th className="py-2 px-2">{t('স্ট্যাটাস', 'Status')}</th>
                  <th className="py-2 px-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {beneficiaries.map((b) => (
                  <tr key={b.id} className="hover:bg-white/[0.03]">
                    <td className="py-2.5 px-2">
                      <div className="text-white font-semibold">{b.full_name}</div>
                      <div className="text-[11px] text-white/50">
                        {b.category} · {b.house_type}
                      </div>
                    </td>
                    <td className="py-2.5 px-2 text-white/75">
                      {lookupAreaName(b.area_id, b.area_name_bn, b.area_name_en)} · {wardLabel(b.ward_no)}
                    </td>
                    <td className="py-2.5 px-2 text-white/75">{aidLabel(b.govt_aid_status)}</td>
                    <td className="py-2.5 px-2 font-num text-[#E86A17]">{b.priority_score}</td>
                    <td className="py-2.5 px-2 font-num text-white">{b.trust_score}%</td>
                    <td className="py-2.5 px-2 text-white/75">{statusLabel(b.verification_status)}</td>
                    <td className="py-2.5 px-2 text-right">
                      <button
                        onClick={() => {
                          setActiveTab('map');
                          handleSelectBeneficiary(b);
                        }}
                        className="border border-white/20 px-2 py-1 text-[11px] text-white hover:border-[#E86A17]"
                      >
                        {t('ম্যাপ →', 'Map →')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: PUBLIC REPORT */}
      {activeTab === 'public' && (
        <div className="bracket-card p-4 space-y-4">
          <div className="flex items-center justify-between border-b border-white/10 pb-3">
            <div>
              <span className="font-num text-[10px] text-[#E86A17]">PUBLIC REPORT</span>
              <h2 className="text-base font-bold text-white">{t('ত্রিশাল — যোগ্য তালিকা', 'Trishal — Eligible List')}</h2>
            </div>
            <button onClick={() => window.print()} className="btn-white px-3 py-1.5 text-xs flex items-center gap-1.5">
              <Printer className="h-3.5 w-3.5" /> {t('প্রিন্ট', 'Print')}
            </button>
          </div>

          {publicReport && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="hairline-card p-2.5">
                  <div className="text-white/50">{t('যোগ্য', 'Eligible')}</div>
                  <div className="font-num text-xl text-white mt-0.5">{publicReport.summary.total_eligible}</div>
                </div>
                <div className="hairline-card p-2.5">
                  <div className="text-white/50">{t('অতি জরুরি', 'Critical')}</div>
                  <div className="font-num text-xl text-[#E86A17] mt-0.5">{publicReport.summary.critical_count}</div>
                </div>
                <div className="hairline-card p-2.5">
                  <div className="text-white/50">{t('ভাতা বাদ/ট্রান্সফার', 'Aid Cut/Moved')}</div>
                  <div className="font-num text-xl text-white mt-0.5">{publicReport.summary.stopped_or_transferred_aid}</div>
                </div>
                <div className="hairline-card p-2.5">
                  <div className="text-white/50">{t('গড় ট্রাস্ট', 'Avg Trust')}</div>
                  <div className="font-num text-xl text-white mt-0.5">{publicReport.summary.avg_trust_score}%</div>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-white/15 text-white/50">
                    <tr>
                      <th className="py-2 px-2">#</th>
                      <th className="py-2 px-2">{t('নাম', 'Name')}</th>
                      <th className="py-2 px-2">{t('এলাকা', 'Area')}</th>
                      <th className="py-2 px-2">{t('সরকারি ভাতা', 'Govt Aid')}</th>
                      <th className="py-2 px-2">{t('স্কোর', 'Score')}</th>
                      <th className="py-2 px-2">{t('ফোন', 'Phone')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10">
                    {publicReport.entries.map((e, i) => (
                      <tr key={e.id}>
                        <td className="py-2.5 px-2 font-num text-white/45">{String(i + 1).padStart(2, '0')}</td>
                        <td className="py-2.5 px-2">
                          <div className="text-white font-semibold">{e.full_name}</div>
                          <div className="text-[11px] text-white/50">{e.father_or_husband}</div>
                        </td>
                        <td className="py-2.5 px-2 text-white/75">
                          {e.area_name_bn} · {wardLabel(e.ward_no)} ({e.para_village})
                        </td>
                        <td className="py-2.5 px-2 text-white/75">{aidLabel(e.govt_aid_status)}</td>
                        <td className="py-2.5 px-2 font-num text-[#E86A17]">{e.priority_score}</td>
                        <td className="py-2.5 px-2 font-num text-white/55">{e.phone_masked}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 4: WORKERS, ADMIN PERMISSIONS & AREA WARD CONFIG */}
      {activeTab === 'workers' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
          <div className="lg:col-span-7 space-y-3">
            {/* Pending Admin Permission Requests */}
            <div className="bracket-card p-3.5 space-y-2">
              <div className="flex items-center justify-between border-b border-white/10 pb-2">
                <span className="text-xs font-semibold text-[#E86A17]">
                  {t('অ্যাডমিন পারমিশন অনুরোধ', 'Admin Permission Requests')}
                </span>
                <span className="font-num text-[10px] text-[#E86A17]">[{pendingAdmins.length}]</span>
              </div>
              {pendingAdmins.length === 0 ? (
                <div className="text-xs text-white/45 py-1">{t('কোনো অপেক্ষমাণ অনুরোধ নেই।', 'No pending admin requests.')}</div>
              ) : (
                pendingAdmins.map((req) => (
                  <div key={req.id} className="flex flex-wrap items-center justify-between gap-2 border border-[#E86A17]/40 bg-[#17110D] p-2.5 text-xs">
                    <div>
                      <div className="font-semibold text-white">{req.name}</div>
                      <div className="text-white/55 font-num">{req.phone}</div>
                      {req.request_note && <div className="text-[11px] text-white/75 mt-0.5">{req.request_note}</div>}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button onClick={() => handleDecideAdmin(req.id, 'approved')} className="btn-white px-2.5 py-1 text-[11px]">
                        {t('অনুমোদন', 'Approve')}
                      </button>
                      <button
                        onClick={() => handleDecideAdmin(req.id, 'rejected')}
                        className="border border-white/25 px-2.5 py-1 text-[11px] text-white/75 hover:border-[#E86A17] hover:text-[#E86A17]"
                      >
                        {t('বাতিল', 'Reject')}
                      </button>
                    </div>
                  </div>
                ))
              )}

              {approvedAdmins.length > 0 && (
                <div className="border-t border-white/10 pt-2 space-y-1">
                  <div className="text-[10px] text-white/45">{t('সক্রিয় অ্যাডমিন', 'Active Admins')} ({approvedAdmins.length})</div>
                  {approvedAdmins.map((a) => (
                    <div key={a.id} className="flex items-center justify-between text-[11px] text-white/75">
                      <span>{a.name}</span>
                      <span className="font-num text-white/45">{a.phone}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="hairline-card p-3.5 space-y-2">
              <div className="flex items-center justify-between border-b border-white/10 pb-2">
                <span className="text-xs font-semibold text-white">{t('ফিল্ড কর্মী', 'Field Workers')}</span>
                <span className="font-num text-[10px] text-[#E86A17]">[{String(workers.length).padStart(2, '0')}]</span>
              </div>
              {workers.map((w) => (
                <div key={w.id} className="flex items-center justify-between border border-white/10 bg-[#0D0D0D] p-2.5 text-xs gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-white">{w.name}</span>
                      {w.active_session_id && <span className="font-num text-[10px] text-[#E86A17]">LIVE</span>}
                    </div>
                    <div className="text-white/55 mt-0.5">
                      {lookupAreaName(w.assigned_area_id, w.area_name_bn, w.area_name_en)} · {wardLabel(w.assigned_ward_no)} ·{' '}
                      <span className="font-num">{w.phone}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="text-right font-num text-[11px] text-white/70">
                      <div>
                        {w.total_submissions ?? 0} {t('এন্ট্রি', 'entries')}
                      </div>
                      <div className="text-white/45">{formatDist(w.total_walked_m ?? 0)}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handlePromoteWorker(w.id)}
                      className="border border-white/15 px-2 py-1 text-[10px] text-white/70 hover:border-[#E86A17] hover:text-[#E86A17]"
                    >
                      {t('অ্যাডমিন', 'Make Admin')}
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Per-Area Ward Count Configuration */}
            <div className="hairline-card p-3.5 space-y-2">
              <div className="flex items-center justify-between border-b border-white/10 pb-2">
                <span className="text-xs font-semibold text-white">{t('ইউনিয়ন / পৌরসভা ওয়ার্ড সংখ্যা', 'Union / Pourashava Ward Count')}</span>
                <span className="font-num text-[10px] text-[#E86A17]">[{areas.length}]</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {areas.map((a) => (
                  <div key={a.id} className="flex items-center justify-between border border-white/10 bg-[#0D0D0D] px-2.5 py-2 text-xs">
                    <span className="text-white/85 truncate pr-2">{areaName(a)}</span>
                    <div className="flex items-center gap-1.5 shrink-0 font-num">
                      <button
                        type="button"
                        onClick={() => handleUpdateAreaWards(a.id, a.wards - 1)}
                        className="border border-white/20 w-6 h-6 text-white hover:border-[#E86A17]"
                      >
                        −
                      </button>
                      <span className="w-6 text-center text-[#E86A17]">{a.wards}</span>
                      <button
                        type="button"
                        onClick={() => handleUpdateAreaWards(a.id, a.wards + 1)}
                        className="border border-white/20 w-6 h-6 text-white hover:border-[#E86A17]"
                      >
                        +
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 bracket-card p-4 h-fit">
            <div className="text-xs font-semibold text-[#E86A17] mb-3">{t('নতুন কর্মী যুক্ত', 'Add Field Worker')}</div>
            <form onSubmit={handleCreateWorker} className="space-y-2.5 text-xs">
              <input
                required
                value={newWorker.name}
                onChange={(e) => setNewWorker({ ...newWorker, name: e.target.value })}
                placeholder={t('নাম', 'Full Name')}
                className="w-full border border-white/15 bg-[#0A0A0A] px-3 py-2 text-white focus:border-[#E86A17] focus:outline-none"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  required
                  value={newWorker.phone}
                  onChange={(e) => setNewWorker({ ...newWorker, phone: e.target.value })}
                  placeholder={t('মোবাইল', 'Phone')}
                  className="border border-white/15 bg-[#0A0A0A] px-3 py-2 text-white font-num"
                />
                <input
                  required
                  value={newWorker.pin}
                  onChange={(e) => setNewWorker({ ...newWorker, pin: e.target.value })}
                  placeholder={t('পিন', 'PIN')}
                  className="border border-white/15 bg-[#0A0A0A] px-3 py-2 text-white font-num"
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
                  className="border border-white/15 bg-[#0A0A0A] px-2.5 py-2 text-white"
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
                  className="border border-white/15 bg-[#0A0A0A] px-2.5 py-2 text-white"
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
                  className="border border-white/15 bg-[#0A0A0A] px-2.5 py-1.5 text-white font-num"
                />
                <input
                  value={newWorker.home_lng}
                  onChange={(e) => setNewWorker({ ...newWorker, home_lng: e.target.value })}
                  placeholder={t('বাসার Lng', 'Home Lng')}
                  className="border border-white/15 bg-[#0A0A0A] px-2.5 py-1.5 text-white font-num"
                />
              </div>
              {workerMsg && <div className="text-xs text-[#E86A17]">{workerMsg}</div>}
              <button type="submit" className="w-full btn-white py-2.5 flex items-center justify-center gap-1.5">
                {t('সংরক্ষণ', 'Save')} <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </form>
          </div>
        </div>
      )}

      {/* TAB 5: AUDIT LOG */}
      {activeTab === 'audit' && (
        <div className="hairline-card p-3.5 space-y-2">
          <div className="flex items-center justify-between border-b border-white/10 pb-2">
            <span className="text-xs font-semibold text-white">{t('অডিট লগ', 'Audit Log')}</span>
            <button
              onClick={() => api.getAuditLogs().then((r) => setAuditLogs(r.logs))}
              className="text-[11px] text-white/60 hover:text-white"
            >
              {t('রিফ্রেশ', 'Refresh')}
            </button>
          </div>
          {auditLogs.map((log) => (
            <div key={log.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 py-2 text-xs">
              <div>
                <span className="font-num text-[10px] text-[#E86A17] mr-2">{log.action}</span>
                <span className="text-white">{log.summary_bn}</span>
              </div>
              <span className="font-num text-[10px] text-white/45">{formatTimeBn(log.created_at)}</span>
            </div>
          ))}
        </div>
      )}

      {/* Mobile Bottom Navigation */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-50 border-t border-white/15 bg-[#0A0A0A]/96 backdrop-blur grid grid-cols-5">
        {(
          [
            ['map', t('ম্যাপ', 'Map'), MapIcon],
            ['list', t('তালিকা', 'List'), List],
            ['public', t('রিপোর্ট', 'Report'), FileText],
            ['workers', t('কর্মী', 'Team'), Users],
            ['audit', t('লগ', 'Log'), History]
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            onClick={() => setActiveTab(id)}
            className={`flex flex-col items-center justify-center py-2.5 text-[10px] gap-1 ${
              activeTab === id ? 'text-[#E86A17] border-t-2 border-[#E86A17] -mt-[1px]' : 'text-white/55'
            }`}
          >
            <Icon className="h-4 w-4" />
            <span>{label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
