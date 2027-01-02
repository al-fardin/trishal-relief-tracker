import { ArrowRight, Camera, Clock, Footprints, Navigation, Play, RefreshCw, Square, Wifi, WifiOff } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import { captureWatermarkedFrame, generateDemoHouseProofPhoto, haversineMeters } from '../lib/geo';
import { useLang } from '../lib/i18n';
import {
  enqueueLocation,
  enqueueSubmission,
  flushOfflineQueues,
  getQueuedLocations,
  getQueuedSubmissions
} from '../lib/offlineQueue';
import type { Area, Beneficiary, FieldSession, GovtAidStatus, LocationPoint, Worker } from '../types';

const CATEGORIES: Array<[string, string]> = [
  ['বিধবা', 'Widow'],
  ['বয়স্ক ও অসহায়', 'Elderly'],
  ['প্রতিবন্ধী', 'Disabled'],
  ['দিনমজুর', 'Day Laborer'],
  ['অতি দরিদ্র', 'Extreme Poor']
];

const HOUSE_TYPES: Array<[string, string]> = [
  ['ঝুপড়ি / ভাঙা ঘর', 'Shack / Broken'],
  ['জীর্ণ কাঁচা ঘর', 'Worn Mud/Tin'],
  ['কাঁচা ঘর', 'Tin / Mud'],
  ['আধাপাকা ঘর', 'Semi-Brick'],
  ['পাকা ঘর', 'Brick']
];

const GOVT_AID_PROGRAMS: Array<[string, string]> = [
  ['বয়স্ক ভাতা', 'Old Age Allowance'],
  ['বিধবা ভাতা', 'Widow Allowance'],
  ['প্রতিবন্ধী ভাতা', 'Disability Allowance'],
  ['ভিজিডি / ভিজিএফ', 'VGD / VGF'],
  ['টিসিবি কার্ড', 'TCB Card'],
  ['অন্যান্য', 'Other']
];

function formatDuration(sec: number) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

interface FieldAppProps {
  user: Worker;
  initialSession: FieldSession | null;
}

/**
 * Normal User / Field Collector Screen — Light Minimalist UI matching reference image
 * - Strictly NO MAP shown to normal user
 * - Includes Union/Pourashava + Dynamic Ward selectors directly inside the Data Entry Form
 * - Silent GPS & walked-distance measurement from Start until Finish, streamed live to Admin
 */
export function FieldApp({ user, initialSession }: FieldAppProps) {
  const { lang, t, areaName, wardLabel, formatDist } = useLang();

  const [areas, setAreas] = useState<Area[]>([]);
  const [session, setSession] = useState<FieldSession | null>(initialSession);

  // Selected Union/Pourashava + Ward INSIDE the form!
  const [selectedAreaId, setSelectedAreaId] = useState<string>(user.assigned_area_id || 'trishal-pourashava');
  const [selectedWard, setSelectedWard] = useState<number>(user.assigned_ward_no || 1);

  const [gpsMode, setGpsMode] = useState<'real' | 'simulator'>('real');
  const [currentPos, setCurrentPos] = useState<{ lat: number; lng: number; accuracy: number } | null>(() =>
    user.last_lat != null && user.last_lng != null
      ? { lat: user.last_lat, lng: user.last_lng, accuracy: 10 }
      : user.area_center_lat != null && user.area_center_lng != null
      ? { lat: user.area_center_lat, lng: user.area_center_lng, accuracy: 10 }
      : null
  );
  const [gpsError, setGpsError] = useState('');
  const [walkedMeters, setWalkedMeters] = useState<number>(initialSession?.total_distance_m || 0);
  const [shiftSeconds, setShiftSeconds] = useState(0);
  const [dwellSeconds, setDwellSeconds] = useState(0);
  const [stepsCount, setStepsCount] = useState(0);
  const [entriesInShift, setEntriesInShift] = useState<number>(initialSession?.submissions_count || 0);
  const [motionChecked, setMotionChecked] = useState(false);
  const [finishedSummary, setFinishedSummary] = useState<{
    distanceM: number;
    durationSec: number;
    entries: number;
  } | null>(null);

  const [simulateOffline, setSimulateOffline] = useState(false);
  const [queuedCount, setQueuedCount] = useState(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [housePhoto, setHousePhoto] = useState<string | null>(null);
  const [photoMeta, setPhotoMeta] = useState<{ lat: number; lng: number; capturedAt: string } | null>(null);

  const formStartTimeRef = useRef<number | null>(null);
  const shiftStartRef = useRef<number | null>(initialSession ? new Date(initialSession.started_at).getTime() : null);

  const [form, setForm] = useState({
    full_name: '',
    father_or_husband: '',
    nid: '',
    phone: '',
    family_members: '4',
    monthly_income: '',
    category: 'বিধবা',
    house_type: 'জীর্ণ কাঁচা ঘর',
    earner_status: 'none',
    land_status: 'homestead_only',
    govt_aid_status: 'never' as GovtAidStatus,
    govt_aid_program: '',
    govt_aid_detail: '',
    para_village: '',
    holding_no: '',
    notes: '',
    collector_declaration: true
  });
  const [submitting, setSubmitting] = useState(false);
  const [lastResult, setLastResult] = useState<{ beneficiary?: Beneficiary; queued?: boolean; error?: string } | null>(
    null
  );

  const lastSentPosRef = useRef<{ lat: number; lng: number } | null>(null);
  const dwellAnchorRef = useRef<{ lat: number; lng: number; arrivedAt: number } | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const lastStepTsRef = useRef(0);

  const refreshQueueCount = useCallback(() => {
    setQueuedCount(getQueuedLocations().length + getQueuedSubmissions().length);
  }, []);

  // Load areas AND auto-restore active session on page refresh (Bug fix!)
  useEffect(() => {
    api.getAreas().then((r) => setAreas(r.areas)).catch(() => {});
    refreshQueueCount();

    if (!initialSession) {
      api
        .getSessions({ worker_id: user.id })
        .then((r) => {
          const active = r.sessions.find((s) => s.status === 'active');
          if (active) {
            setSession(active);
            setSelectedAreaId(active.area_id);
            setSelectedWard(active.ward_no);
            setWalkedMeters(active.total_distance_m || 0);
            setEntriesInShift(active.submissions_count || 0);
            shiftStartRef.current = new Date(active.started_at).getTime();
          }
        })
        .catch(() => {});
    }
  }, [user.id, initialSession, refreshQueueCount]);

  const currentArea = useMemo(
    () => areas.find((a) => a.id === selectedAreaId) || null,
    [areas, selectedAreaId]
  );

  const areaWards = useMemo(
    () => Array.from({ length: currentArea?.wards || 9 }, (_, i) => i + 1),
    [currentArea]
  );

  useEffect(() => {
    if (!session) return;
    if (!shiftStartRef.current) shiftStartRef.current = Date.now();
    const timer = window.setInterval(() => {
      if (shiftStartRef.current) {
        setShiftSeconds(Math.max(0, Math.floor((Date.now() - shiftStartRef.current) / 1000)));
      }
      if (dwellAnchorRef.current) {
        setDwellSeconds(Math.max(0, Math.floor((Date.now() - dwellAnchorRef.current.arrivedAt) / 1000)));
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [session]);

  useEffect(() => {
    if (!session || gpsMode !== 'real' || typeof window === 'undefined' || !('DeviceMotionEvent' in window)) return;
    const handler = (ev: DeviceMotionEvent) => {
      const acc = ev.accelerationIncludingGravity;
      if (!acc || acc.x == null || acc.y == null || acc.z == null) return;
      setMotionChecked(true);
      const mag = Math.sqrt(acc.x * acc.x + acc.y * acc.y + acc.z * acc.z);
      const now = Date.now();
      if (Math.abs(mag - 9.81) > 2.2 && now - lastStepTsRef.current > 380) {
        lastStepTsRef.current = now;
        setStepsCount((s) => s + 1);
      }
    };
    window.addEventListener('devicemotion', handler);
    return () => window.removeEventListener('devicemotion', handler);
  }, [session, gpsMode]);

  const recordLocationPoint = useCallback(
    async (lat: number, lng: number, accuracy: number, source: 'gps' | 'simulated', activeSes?: FieldSession | null) => {
      const targetSes = activeSes ?? session;
      setCurrentPos({ lat, lng, accuracy });

      if (!dwellAnchorRef.current) {
        dwellAnchorRef.current = { lat, lng, arrivedAt: Date.now() };
      } else if (haversineMeters(dwellAnchorRef.current.lat, dwellAnchorRef.current.lng, lat, lng) > 25) {
        dwellAnchorRef.current = { lat, lng, arrivedAt: Date.now() };
        setDwellSeconds(0);
      }

      if (!targetSes) return;

      let delta = 0;
      if (lastSentPosRef.current) {
        delta = haversineMeters(lastSentPosRef.current.lat, lastSentPosRef.current.lng, lat, lng);
      }
      lastSentPosRef.current = { lat, lng };
      setWalkedMeters((w) => w + delta);

      const pt: LocationPoint = {
        session_id: targetSes.id,
        worker_id: user.id,
        lat,
        lng,
        accuracy,
        speed: delta > 0 ? 1.2 : 0,
        source,
        recorded_at: new Date().toISOString()
      };

      if (simulateOffline || !navigator.onLine) {
        enqueueLocation(pt);
        refreshQueueCount();
        return;
      }

      try {
        await api.sendLocations([pt]);
      } catch {
        enqueueLocation(pt);
        refreshQueueCount();
      }
    },
    [session, user.id, simulateOffline, refreshQueueCount]
  );

  useEffect(() => {
    if (!session || gpsMode !== 'real') {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      return;
    }
    if (!navigator.geolocation) {
      setGpsError(t('ব্রাউজারে GPS সাপোর্ট নেই', 'GPS unavailable'));
      return;
    }
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        setGpsError('');
        const { latitude, longitude, accuracy } = pos.coords;
        const last = lastSentPosRef.current;
        if (!last || haversineMeters(last.lat, last.lng, latitude, longitude) >= 6) {
          recordLocationPoint(latitude, longitude, accuracy || 12, 'gps');
        } else {
          setCurrentPos({ lat: latitude, lng: longitude, accuracy: accuracy || 12 });
        }
      },
      () => setGpsError(t('লোকেশন পারমিশন চালু করুন', 'Enable location permission')),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
    );
    return () => {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, [session, gpsMode, recordLocationPoint, lang]);

  const handleStartShift = async () => {
    setFinishedSummary(null);
    setGpsError('');

    let startLat = currentPos?.lat ?? currentArea?.center_lat ?? user.area_center_lat ?? 24.5778;
    let startLng = currentPos?.lng ?? currentArea?.center_lng ?? user.area_center_lng ?? 90.3948;
    let acc = currentPos?.accuracy ?? 10;

    if (gpsMode === 'real' && navigator.geolocation) {
      try {
        const pos = await new Promise<GeolocationPosition>((resolve, reject) =>
          navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 8000 })
        );
        startLat = pos.coords.latitude;
        startLng = pos.coords.longitude;
        acc = pos.coords.accuracy || 10;
      } catch {
        setGpsError(t('GPS পারমিশন পাওয়া যায়নি — লোকেশন চালু করুন', 'GPS permission not granted'));
      }
    }

    const res = await api.startSession({
      worker_id: user.id,
      area_id: selectedAreaId,
      ward_no: selectedWard,
      lat: startLat,
      lng: startLng,
      accuracy: acc,
      source: gpsMode === 'simulator' ? 'simulated' : 'gps'
    });
    setSession(res.session);
    setCurrentPos({ lat: startLat, lng: startLng, accuracy: acc });
    lastSentPosRef.current = { lat: startLat, lng: startLng };
    dwellAnchorRef.current = { lat: startLat, lng: startLng, arrivedAt: Date.now() };
    shiftStartRef.current = Date.now();
    setWalkedMeters(0);
    setShiftSeconds(0);
    setDwellSeconds(0);
    setStepsCount(0);
    setEntriesInShift(0);
  };

  const handleFinishShift = async () => {
    if (!session) return;
    await api.endSession(session.id);
    setFinishedSummary({
      distanceM: walkedMeters,
      durationSec: shiftSeconds,
      entries: entriesInShift
    });
    setSession(null);
    shiftStartRef.current = null;
  };

  const simulateWalk40m = async () => {
    if (!session) return;
    setGpsMode('simulator');
    let lat = currentPos?.lat ?? currentArea?.center_lat ?? 24.5778;
    let lng = currentPos?.lng ?? currentArea?.center_lng ?? 90.3948;
    for (let i = 0; i < 3; i++) {
      lat += 0.00012;
      lng += 0.00011;
      await recordLocationPoint(lat, lng, 8, 'simulated');
    }
    setMotionChecked(true);
    setStepsCount((s) => s + 65);
    dwellAnchorRef.current = { lat, lng, arrivedAt: Date.now() - 28_000 };
    setDwellSeconds(28);
    formStartTimeRef.current = Date.now() - 22_000;
  };

  const openCamera = async () => {
    setCameraOpen(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
    } catch {
      setCameraOpen(false);
      takeDemoHousePhoto();
    }
  };

  const closeCamera = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCameraOpen(false);
  };

  const captureFromCamera = () => {
    if (!videoRef.current || !currentPos) return;
    const img = captureWatermarkedFrame(videoRef.current, {
      lat: currentPos.lat,
      lng: currentPos.lng,
      accuracy: currentPos.accuracy,
      workerName: user.name,
      areaLabel: `${areaName(currentArea, user.area_name_bn, user.area_name_en)} W-${selectedWard}`,
      label: 'CAMERA'
    });
    setHousePhoto(img);
    setPhotoMeta({ lat: currentPos.lat, lng: currentPos.lng, capturedAt: new Date().toISOString() });
    closeCamera();
  };

  const takeDemoHousePhoto = () => {
    if (!currentPos) return;
    const img = generateDemoHouseProofPhoto(
      {
        lat: currentPos.lat,
        lng: currentPos.lng,
        accuracy: currentPos.accuracy,
        workerName: user.name,
        areaLabel: `${areaName(currentArea, user.area_name_bn, user.area_name_en)} W-${selectedWard}`,
        label: 'GEO'
      },
      form.house_type,
      form.para_village
    );
    setHousePhoto(img);
    setPhotoMeta({ lat: currentPos.lat, lng: currentPos.lng, capturedAt: new Date().toISOString() });
  };

  const handleSyncOffline = async () => {
    await flushOfflineQueues();
    refreshQueueCount();
  };

  const handleSubmitBeneficiary = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session) {
      setLastResult({ error: t('তথ্য দেওয়ার আগে "শুরু করুন" বাটনে চাপুন।', 'Tap "Start" before submitting.') });
      return;
    }
    if (!currentPos) return;
    setSubmitting(true);
    setLastResult(null);

    const formFillSeconds = formStartTimeRef.current
      ? Math.max(1, Math.round((Date.now() - formStartTimeRef.current) / 1000))
      : 20;

    const payload = {
      session_id: session.id,
      worker_id: user.id,
      area_id: selectedAreaId,
      ward_no: selectedWard,
      full_name: form.full_name,
      father_or_husband: form.father_or_husband,
      nid: form.nid,
      phone: form.phone,
      family_members: Number(form.family_members) || 4,
      monthly_income: Number(form.monthly_income) || 0,
      category: form.category,
      house_type: form.house_type,
      earner_status: form.earner_status,
      land_status: form.land_status,
      govt_aid_status: form.govt_aid_status,
      govt_aid_program: form.govt_aid_program,
      govt_aid_detail: form.govt_aid_detail,
      para_village: form.para_village,
      holding_no: form.holding_no,
      notes: form.notes,
      lat: currentPos.lat,
      lng: currentPos.lng,
      accuracy: currentPos.accuracy,
      dwell_seconds: dwellSeconds,
      form_fill_seconds: formFillSeconds,
      steps_since_last_entry: stepsCount,
      motion_checked: motionChecked,
      photo_lat: photoMeta?.lat ?? null,
      photo_lng: photoMeta?.lng ?? null,
      photo_captured_at: photoMeta?.capturedAt ?? null,
      collector_declaration: form.collector_declaration,
      device_info: `${navigator.platform || 'Web'} ${window.screen.width}x${window.screen.height}`,
      source: gpsMode === 'simulator' ? 'simulated' : 'gps',
      house_photo_base64: housePhoto
    };

    if (simulateOffline || !navigator.onLine) {
      enqueueSubmission(payload);
      refreshQueueCount();
      setEntriesInShift((c) => c + 1);
      setLastResult({ queued: true });
      setSubmitting(false);
      return;
    }

    try {
      const res = await api.createBeneficiary(payload);
      setEntriesInShift((c) => c + 1);
      setLastResult({ beneficiary: res.beneficiary });
      setForm({
        full_name: '',
        father_or_husband: '',
        nid: '',
        phone: '',
        family_members: '4',
        monthly_income: '',
        category: 'বিধবা',
        house_type: 'জীর্ণ কাঁচা ঘর',
        earner_status: 'none',
        land_status: 'homestead_only',
        govt_aid_status: 'never',
        govt_aid_program: '',
        govt_aid_detail: '',
        para_village: form.para_village,
        holding_no: '',
        notes: '',
        collector_declaration: true
      });
      setHousePhoto(null);
      setPhotoMeta(null);
      setStepsCount(0);
      formStartTimeRef.current = null;
    } catch (err: any) {
      setLastResult({ error: err.message });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-lg mx-auto px-4 pt-2 pb-16 space-y-4">
      {/* Offline Queue Banner */}
      {queuedCount > 0 && (
        <div className="soft-card p-3.5 flex items-center justify-between bg-[#FFF9DB] border border-[#FFD52E] text-xs">
          <span className="font-bold text-[#1C1C2B]">
            {t('অফলাইন কিউ', 'Offline Queue')}: {queuedCount}
          </span>
          <button onClick={handleSyncOffline} className="btn-ink-pill px-3.5 py-1.5 text-[11px] flex items-center gap-1">
            <RefreshCw className="h-3 w-3" /> {t('সিঙ্ক', 'Sync')}
          </button>
        </div>
      )}

      {/* MAP-FREE Silent GPS & Distance Tracking Card (Reference Light Aesthetic!) */}
      <div className="soft-card p-4 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className={`h-11 w-11 rounded-2xl flex items-center justify-center shrink-0 ${session ? 'bg-[#FFD52E] text-[#1C1C2B]' : 'bg-[#EEF0F5] text-[#8A8D9F]'}`}>
              <Navigation className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-extrabold text-[#1C1C2B]">
                {session ? t('লোকেশন ট্র্যাকিং চালু', 'Tracking Active') : t('ফিল্ড কাজ শুরু করুন', 'Start Field Shift')}
              </div>
              <div className="text-[11px] text-[#8A8D9F] font-num">
                {session && currentPos
                  ? `${t('GPS সক্রিয়', 'GPS Active')} · ±${Math.round(currentPos.accuracy)}m`
                  : t('শুরু করলে দূরত্ব ও অবস্থান রেকর্ড হবে', 'Tracks walked distance & GPS silently')}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => {
                const next = !simulateOffline;
                setSimulateOffline(next);
                if (!next) handleSyncOffline();
              }}
              className={`h-9 w-9 rounded-2xl flex items-center justify-center transition ${
                simulateOffline ? 'bg-[#FFD52E] text-[#1C1C2B]' : 'bg-[#F4F6FA] text-[#1C1C2B]'
              }`}
              title={simulateOffline ? 'Offline' : 'Online'}
            >
              {simulateOffline ? <WifiOff className="h-4 w-4" /> : <Wifi className="h-4 w-4" />}
            </button>

            {!session ? (
              <button onClick={handleStartShift} className="btn-ink-pill px-4 py-2.5 text-xs flex items-center gap-1.5">
                <Play className="h-3.5 w-3.5 text-[#FFD52E]" /> {t('শুরু', 'Start')}
              </button>
            ) : (
              <button
                onClick={handleFinishShift}
                className="rounded-full bg-red-600 px-4 py-2.5 text-xs font-bold text-white shadow flex items-center gap-1.5 hover:bg-red-700 transition"
              >
                <Square className="h-3 w-3" /> {t('শেষ', 'Finish')}
              </button>
            )}
          </div>
        </div>

        {/* 4 Floating Soft Metric Tiles */}
        <div className="grid grid-cols-4 gap-2 text-center">
          <div className="rounded-2xl bg-[#F4F6FA] p-2.5">
            <div className="text-[10px] font-medium text-[#8A8D9F]">{t('দূরত্ব', 'Distance')}</div>
            <div className="font-num text-xs font-extrabold text-[#1C1C2B] mt-0.5">{formatDist(walkedMeters)}</div>
          </div>
          <div className="rounded-2xl bg-[#F4F6FA] p-2.5">
            <div className="text-[10px] font-medium text-[#8A8D9F] flex items-center justify-center gap-0.5">
              <Clock className="h-2.5 w-2.5" /> {t('সময়', 'Time')}
            </div>
            <div className="font-num text-xs font-extrabold text-[#1C1C2B] mt-0.5">{formatDuration(shiftSeconds)}</div>
          </div>
          <div className="rounded-2xl bg-[#F4F6FA] p-2.5">
            <div className="text-[10px] font-medium text-[#8A8D9F] flex items-center justify-center gap-0.5">
              <Footprints className="h-2.5 w-2.5" /> {t('পদক্ষেপ', 'Steps')}
            </div>
            <div className="font-num text-xs font-extrabold text-[#1C1C2B] mt-0.5">{stepsCount}</div>
          </div>
          <div className="rounded-2xl bg-[#FFFCE6] p-2.5">
            <div className="text-[10px] font-medium text-[#8A8D9F]">{t('এন্ট্রি', 'Entries')}</div>
            <div className="font-num text-xs font-extrabold text-[#1C1C2B] mt-0.5">{entriesInShift}</div>
          </div>
        </div>

        {gpsError && <div className="text-[11px] font-medium text-red-600">{gpsError}</div>}

        {session && (
          <div className="flex items-center justify-between pt-1 text-[11px]">
            <div className="flex rounded-full bg-[#EEF0F5] p-0.5">
              <button
                type="button"
                onClick={() => setGpsMode('real')}
                className={`rounded-full px-3 py-1 font-bold ${gpsMode === 'real' ? 'bg-[#1C1C2B] text-white' : 'text-[#8A8D9F]'}`}
              >
                GPS
              </button>
              <button
                type="button"
                onClick={() => setGpsMode('simulator')}
                className={`rounded-full px-3 py-1 font-bold ${gpsMode === 'simulator' ? 'bg-[#FFD52E] text-[#1C1C2B]' : 'text-[#8A8D9F]'}`}
              >
                {t('টেস্ট', 'Test')}
              </button>
            </div>
            {gpsMode === 'simulator' && (
              <button
                type="button"
                onClick={simulateWalk40m}
                className="btn-sun-pill px-3 py-1 text-[11px]"
              >
                +40m {t('হাঁটুন', 'Walk')}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Shift Finish Summary */}
      {finishedSummary && (
        <div className="soft-card p-4 bg-[#1C1C2B] text-white text-xs space-y-1">
          <div className="font-bold text-[#FFD52E]">{t('ফিল্ড কাজ সম্পন্ন ✓', 'Shift Completed ✓')}</div>
          <div className="font-num text-white/90">
            {t('মোট দূরত্ব', 'Distance')}: {formatDist(finishedSummary.distanceM)} · {t('সময়', 'Time')}:{' '}
            {formatDuration(finishedSummary.durationSec)} · {t('এন্ট্রি', 'Entries')}: {finishedSummary.entries}
          </div>
        </div>
      )}

      {lastResult && (
        <div className="soft-card p-4 border-l-4 border-[#FFD52E] text-xs space-y-1">
          {lastResult.error && <div className="font-bold text-red-600">{lastResult.error}</div>}
          {lastResult.queued && <div className="font-bold text-[#1C1C2B]">{t('অফলাইন কিউতে সেভ হয়েছে।', 'Saved to offline queue.')}</div>}
          {lastResult.beneficiary && (
            <div className="flex items-center justify-between font-bold text-[#1C1C2B]">
              <span>
                {lastResult.beneficiary.full_name} — {t('সেভ হয়েছে ✓', 'Saved ✓')}
              </span>
              <span className="rounded-full bg-[#FFD52E] px-2.5 py-0.5 font-num text-[11px]">
                P{lastResult.beneficiary.priority_score}
              </span>
            </div>
          )}
        </div>
      )}

      {/* DATA ENTRY FORM WITH UNION / POURASHAVA + DYNAMIC WARD INSIDE! */}
      <form
        onSubmit={handleSubmitBeneficiary}
        onFocus={() => {
          if (!formStartTimeRef.current) formStartTimeRef.current = Date.now();
        }}
        className={`soft-card p-5 space-y-3.5 text-xs transition ${!session ? 'opacity-55' : ''}`}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-extrabold text-[#1C1C2B]">{t('তথ্য এন্ট্রি ফর্ম', 'Data Entry Form')}</h3>
          <span className={`rounded-full px-3 py-1 text-[10px] font-bold ${session ? 'bg-[#FFD52E] text-[#1C1C2B]' : 'bg-[#EEF0F5] text-[#8A8D9F]'}`}>
            {session ? t('সক্রিয়', 'READY') : t('আগে শুরু করুন', 'START FIRST')}
          </span>
        </div>

        {/* Union/Pourashava + Dynamic Ward INSIDE Form */}
        <div className="rounded-2xl bg-[#F4F6FA] p-3 space-y-2">
          <div className="text-[11px] font-bold text-[#1C1C2B]">{t('এলাকা ও ওয়ার্ড নির্বাচন *', 'Union / Pourashava & Ward *')}</div>
          <div className="grid grid-cols-2 gap-2">
            <select
              required
              disabled={!session}
              value={selectedAreaId}
              onChange={(e) => {
                setSelectedAreaId(e.target.value);
                setSelectedWard(1);
              }}
              className="rounded-xl bg-white px-3 py-2.5 text-xs font-medium text-[#1C1C2B] shadow-sm focus:outline-none"
            >
              {areas.map((a) => (
                <option key={a.id} value={a.id}>
                  {areaName(a)}
                </option>
              ))}
            </select>
            <select
              required
              disabled={!session}
              value={selectedWard}
              onChange={(e) => setSelectedWard(Number(e.target.value))}
              className="rounded-xl bg-white px-3 py-2.5 text-xs font-medium text-[#1C1C2B] shadow-sm focus:outline-none"
            >
              {areaWards.map((w) => (
                <option key={w} value={w}>
                  {wardLabel(w)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <input
          required
          disabled={!session}
          value={form.full_name}
          onChange={(e) => setForm({ ...form, full_name: e.target.value })}
          placeholder={t('পরিবার প্রধানের নাম *', 'Full Name *')}
          className="soft-input w-full px-4 py-2.5 text-sm"
        />
        <input
          required
          disabled={!session}
          value={form.father_or_husband}
          onChange={(e) => setForm({ ...form, father_or_husband: e.target.value })}
          placeholder={t('পিতা / স্বামীর নাম *', 'Father / Husband *')}
          className="soft-input w-full px-4 py-2.5 text-sm"
        />

        <div className="grid grid-cols-2 gap-2.5">
          <input
            required
            disabled={!session}
            value={form.para_village}
            onChange={(e) => setForm({ ...form, para_village: e.target.value })}
            placeholder={t('গ্রাম / পাড়া *', 'Village / Para *')}
            className="soft-input px-3.5 py-2.5"
          />
          <input
            disabled={!session}
            value={form.holding_no}
            onChange={(e) => setForm({ ...form, holding_no: e.target.value })}
            placeholder={t('বাড়ি / হোল্ডিং', 'House / Holding')}
            className="soft-input px-3.5 py-2.5"
          />
          <input
            disabled={!session}
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
            placeholder={t('মোবাইল (ঐচ্ছিক)', 'Phone (Optional)')}
            className="soft-input px-3.5 py-2.5 font-num"
          />
          <input
            disabled={!session}
            value={form.nid}
            onChange={(e) => setForm({ ...form, nid: e.target.value })}
            placeholder={t('NID (ঐচ্ছিক)', 'NID (Optional)')}
            className="soft-input px-3.5 py-2.5 font-num"
          />
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <select
            disabled={!session}
            value={form.category}
            onChange={(e) => setForm({ ...form, category: e.target.value })}
            className="soft-input px-3 py-2.5"
          >
            {CATEGORIES.map(([bn, en]) => (
              <option key={bn} value={bn}>
                {lang === 'bn' ? bn : en}
              </option>
            ))}
          </select>
          <select
            disabled={!session}
            value={form.house_type}
            onChange={(e) => setForm({ ...form, house_type: e.target.value })}
            className="soft-input px-3 py-2.5"
          >
            {HOUSE_TYPES.map(([bn, en]) => (
              <option key={bn} value={bn}>
                {lang === 'bn' ? bn : en}
              </option>
            ))}
          </select>
          <select
            disabled={!session}
            value={form.earner_status}
            onChange={(e) => setForm({ ...form, earner_status: e.target.value })}
            className="soft-input px-3 py-2.5"
          >
            <option value="none">{t('উপার্জনক্ষম: কেউ নেই', 'Earner: None')}</option>
            <option value="day_laborer">{t('দিনমজুর', 'Day Laborer')}</option>
            <option value="irregular">{t('অনিয়মিত', 'Irregular')}</option>
            <option value="regular">{t('নিয়মিত আয়', 'Regular')}</option>
          </select>
          <select
            disabled={!session}
            value={form.land_status}
            onChange={(e) => setForm({ ...form, land_status: e.target.value })}
            className="soft-input px-3 py-2.5"
          >
            <option value="landless">{t('ভূমিহীন', 'Landless')}</option>
            <option value="homestead_only">{t('শুধু ভিটে', 'Homestead Only')}</option>
            <option value="has_land">{t('জমি আছে', 'Has Land')}</option>
          </select>
        </div>

        {/* Government Aid Status */}
        <div className="rounded-2xl bg-[#F4F6FA] p-3 space-y-2">
          <div className="text-[11px] font-bold text-[#1C1C2B]">{t('সরকারি সহায়তা ইতিহাস', 'Government Aid History')}</div>
          <select
            disabled={!session}
            value={form.govt_aid_status}
            onChange={(e) => setForm({ ...form, govt_aid_status: e.target.value as GovtAidStatus })}
            className="w-full rounded-xl bg-white px-3 py-2.5 text-[#1C1C2B] focus:outline-none"
          >
            <option value="never">{t('কখনো পাননি', 'Never received')}</option>
            <option value="transferred">{t('আগে পেতেন · অন্যের নামে ট্রান্সফার/বাদ', 'Previously received · Transferred/Dropped')}</option>
            <option value="stopped">{t('আগে পেতেন · এখন বন্ধ', 'Previously received · Stopped')}</option>
            <option value="receiving">{t('বর্তমানে পাচ্ছেন', 'Currently receiving')}</option>
            <option value="unknown">{t('নিশ্চিত নন', 'Unknown')}</option>
          </select>

          {form.govt_aid_status !== 'never' && form.govt_aid_status !== 'unknown' && (
            <div className="space-y-2">
              <select
                disabled={!session}
                value={form.govt_aid_program}
                onChange={(e) => setForm({ ...form, govt_aid_program: e.target.value })}
                className="w-full rounded-xl bg-white px-3 py-2 text-[#1C1C2B] focus:outline-none"
              >
                <option value="">{t('ভাতা / কার্ড', 'Program / Card')}</option>
                {GOVT_AID_PROGRAMS.map(([bn, en]) => (
                  <option key={bn} value={bn}>
                    {lang === 'bn' ? bn : en}
                  </option>
                ))}
              </select>
              <input
                disabled={!session}
                value={form.govt_aid_detail}
                onChange={(e) => setForm({ ...form, govt_aid_detail: e.target.value })}
                placeholder={t('সংক্ষিপ্ত বিবরণ', 'Short details')}
                className="w-full rounded-xl bg-white px-3 py-2 text-[#1C1C2B] focus:outline-none"
              />
            </div>
          )}
        </div>

        {/* Live Photo */}
        <div className="space-y-2">
          {cameraOpen && (
            <div className="space-y-2">
              <video ref={videoRef} playsInline muted className="w-full rounded-2xl border-2 border-[#1C1C2B]" />
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={captureFromCamera} className="btn-ink-pill py-2.5">
                  {t('ছবি তুলুন', 'Capture')}
                </button>
                <button type="button" onClick={closeCamera} className="rounded-full bg-[#EEF0F5] py-2.5 font-bold text-[#1C1C2B]">
                  {t('বাতিল', 'Cancel')}
                </button>
              </div>
            </div>
          )}

          {housePhoto ? (
            <div className="space-y-1.5">
              <img src={housePhoto} alt={t('বাড়ির ছবি', 'House')} className="w-full rounded-2xl shadow-card" />
              <button
                type="button"
                onClick={() => {
                  setHousePhoto(null);
                  setPhotoMeta(null);
                }}
                className="text-xs font-bold text-red-600"
              >
                {t('আবার তুলুন', 'Retake Photo')}
              </button>
            </div>
          ) : (
            !cameraOpen && (
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={!session}
                  onClick={openCamera}
                  className="rounded-2xl bg-[#1C1C2B] py-2.5 text-white font-semibold flex items-center justify-center gap-1.5 disabled:opacity-45"
                >
                  <Camera className="h-4 w-4 text-[#FFD52E]" /> {t('লাইভ ক্যামেরা', 'Live Camera')}
                </button>
                <button
                  type="button"
                  disabled={!session}
                  onClick={takeDemoHousePhoto}
                  className="rounded-2xl bg-[#F4F6FA] py-2.5 font-bold text-[#1C1C2B] hover:bg-[#FFD52E] transition disabled:opacity-45"
                >
                  {t('ডেমো ছবি', 'Demo Photo')}
                </button>
              </div>
            )
          )}
        </div>

        <label className="flex items-center gap-2 text-xs text-[#6B6E80] pt-1 cursor-pointer">
          <input
            type="checkbox"
            disabled={!session}
            checked={form.collector_declaration}
            onChange={(e) => setForm({ ...form, collector_declaration: e.target.checked })}
            className="h-4 w-4 accent-[#1C1C2B] rounded"
          />
          <span>{t('আমি সরেজমিনে উপস্থিত হয়ে নিরপেক্ষ তথ্য সংগ্রহ করেছি', 'Visited on-site & collected impartially')}</span>
        </label>

        <button
          type="submit"
          disabled={submitting || !session || !currentPos}
          className="w-full btn-ink-pill py-3.5 text-sm flex items-center justify-center gap-2"
        >
          {submitting ? t('সেভ হচ্ছে...', 'Saving...') : t('তথ্য সাবমিট করুন', 'Submit Entry')}{' '}
          <ArrowRight className="h-4 w-4 text-[#FFD52E]" />
        </button>
      </form>
    </div>
  );
}
