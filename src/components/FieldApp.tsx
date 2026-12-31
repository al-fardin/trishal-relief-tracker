import { ArrowRight, Camera, Play, Radio, RefreshCw, Square, Wifi, WifiOff } from 'lucide-react';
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
 * Normal User / Field Collector Screen
 * Strictly NO MAP shown to worker — silent background GPS & distance measurement
 * from Start until Finish, streamed live to Admin Map!
 */
export function FieldApp({ user, initialSession }: FieldAppProps) {
  const { lang, t, areaName, wardLabel, formatDist } = useLang();

  const [areas, setAreas] = useState<Area[]>([]);
  const [session, setSession] = useState<FieldSession | null>(initialSession);
  const [selectedWard, setSelectedWard] = useState<number>(user.assigned_ward_no || 1);

  // Silent Location, Distance, Duration & Motion State (NO MAP!)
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

  // Live Camera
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

  useEffect(() => {
    api.getAreas().then((r) => setAreas(r.areas)).catch(() => {});
    refreshQueueCount();
  }, [refreshQueueCount]);

  const currentArea = useMemo(
    () => areas.find((a) => a.id === user.assigned_area_id) || null,
    [areas, user.assigned_area_id]
  );

  const areaWards = useMemo(
    () => Array.from({ length: currentArea?.wards || 9 }, (_, i) => i + 1),
    [currentArea]
  );

  // Shift duration + Dwell timer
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

  // Accelerometer step detection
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

  // Silent Real GPS Tracker (streams to Admin Map live!)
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

    let startLat = currentPos?.lat ?? user.area_center_lat ?? 24.5778;
    let startLng = currentPos?.lng ?? user.area_center_lng ?? 90.3948;
    let acc = currentPos?.accuracy ?? 10;

    // Request real GPS location immediately on Start!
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
      area_id: user.assigned_area_id,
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
    let lat = currentPos?.lat ?? user.area_center_lat ?? 24.5778;
    let lng = currentPos?.lng ?? user.area_center_lng ?? 90.3948;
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
      setLastResult({ error: t('তথ্য দেওয়ার আগে "কাজ শুরু করুন" বাটনে চাপুন।', 'Tap "Start" before submitting entries.') });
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
      area_id: user.assigned_area_id,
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
    <div className="max-w-lg mx-auto px-3 pt-3 pb-16 space-y-3">
      {/* Worker Info + Area/Ward Bar */}
      <div className="hairline-card px-3 py-2.5 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-bold text-white leading-tight truncate">{user.name}</div>
          <div className="flex items-center gap-2 text-[11px] text-[#E86A17] mt-0.5">
            <span className="truncate">{areaName(currentArea, user.area_name_bn, user.area_name_en)}</span>
            <select
              value={selectedWard}
              onChange={(e) => setSelectedWard(Number(e.target.value))}
              className="border border-white/20 bg-[#0A0A0A] px-1.5 py-0.5 text-[10px] text-white"
            >
              {areaWards.map((w) => (
                <option key={w} value={w}>
                  {wardLabel(w)}
                </option>
              ))}
            </select>
          </div>
        </div>
        <button
          onClick={() => {
            const next = !simulateOffline;
            setSimulateOffline(next);
            if (!next) handleSyncOffline();
          }}
          className={`border px-2 py-1 text-[10px] font-geo flex items-center gap-1 shrink-0 ${
            simulateOffline ? 'border-[#E86A17] text-[#E86A17]' : 'border-white/20 text-white/80'
          }`}
        >
          {simulateOffline ? <WifiOff className="h-3 w-3" /> : <Wifi className="h-3 w-3" />}
          {simulateOffline ? 'OFF' : 'ON'}
        </button>
      </div>

      {queuedCount > 0 && (
        <div className="border border-[#E86A17] bg-[#18120C] px-3 py-2 flex items-center justify-between text-xs">
          <span className="text-[#E86A17]">
            {t('কিউ', 'Queue')}: {queuedCount}
          </span>
          <button onClick={handleSyncOffline} className="btn-white px-2.5 py-1 text-[11px] flex items-center gap-1">
            <RefreshCw className="h-3 w-3" /> {t('সিঙ্ক', 'Sync')}
          </button>
        </div>
      )}

      {/* MAP-FREE Silent GPS Tracking & Distance Card */}
      <div className="bracket-card p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Radio className={`h-4 w-4 ${session ? 'text-[#E86A17] animate-pulse' : 'text-white/35'}`} />
            <div>
              <div className="text-xs font-bold text-white">
                {session ? t('লোকেশন ট্র্যাকিং চালু', 'Location Tracking Active') : t('ফিল্ড কাজ বন্ধ', 'Shift Not Started')}
              </div>
              <div className="text-[10px] text-white/50 font-num">
                {session && currentPos
                  ? `${t('GPS লক', 'GPS Lock')} · ±${Math.round(currentPos.accuracy)}m`
                  : t('শুরু করলে দূরত্ব ও অবস্থান রেকর্ড হবে', 'Tap Start to track distance & GPS')}
              </div>
            </div>
          </div>

          {!session ? (
            <button onClick={handleStartShift} className="btn-white px-4 py-2 text-xs flex items-center gap-1.5 shrink-0">
              <Play className="h-3.5 w-3.5" /> {t('শুরু করুন', 'Start')}
            </button>
          ) : (
            <button
              onClick={handleFinishShift}
              className="border border-[#E86A17] text-[#E86A17] px-3.5 py-2 text-xs flex items-center gap-1.5 shrink-0 hover:bg-[#E86A17] hover:text-black transition"
            >
              <Square className="h-3 w-3" /> {t('শেষ করুন', 'Finish')}
            </button>
          )}
        </div>

        {/* Clean 4-Cell Walk Distance / Time / Steps / Entries */}
        <div className="grid grid-cols-4 border border-white/10 bg-[#0A0A0A] divide-x divide-white/10 text-center">
          <div className="py-2 px-1">
            <div className="text-[10px] text-white/45">{t('দূরত্ব', 'Distance')}</div>
            <div className="font-num text-xs font-semibold text-[#E86A17] mt-0.5">{formatDist(walkedMeters)}</div>
          </div>
          <div className="py-2 px-1">
            <div className="text-[10px] text-white/45">{t('সময়', 'Time')}</div>
            <div className="font-num text-xs text-white mt-0.5">{formatDuration(shiftSeconds)}</div>
          </div>
          <div className="py-2 px-1">
            <div className="text-[10px] text-white/45">{t('পদক্ষেপ', 'Steps')}</div>
            <div className="font-num text-xs text-white mt-0.5">{stepsCount}</div>
          </div>
          <div className="py-2 px-1">
            <div className="text-[10px] text-white/45">{t('এন্ট্রি', 'Entries')}</div>
            <div className="font-num text-xs text-white mt-0.5">{entriesInShift}</div>
          </div>
        </div>

        {gpsError && <div className="text-[11px] text-[#E86A17]">{gpsError}</div>}

        {session && (
          <div className="flex items-center justify-between border-t border-white/10 pt-2 text-[10px]">
            <div className="flex border border-white/15">
              <button
                type="button"
                onClick={() => setGpsMode('real')}
                className={`px-2 py-0.5 ${gpsMode === 'real' ? 'bg-white text-black font-semibold' : 'text-white/60'}`}
              >
                GPS
              </button>
              <button
                type="button"
                onClick={() => setGpsMode('simulator')}
                className={`px-2 py-0.5 ${gpsMode === 'simulator' ? 'bg-[#E86A17] text-black font-semibold' : 'text-white/60'}`}
              >
                {t('টেস্ট', 'Test')}
              </button>
            </div>
            {gpsMode === 'simulator' && (
              <button
                type="button"
                onClick={simulateWalk40m}
                className="border border-white/20 px-2 py-0.5 text-white hover:border-[#E86A17]"
              >
                +40m
              </button>
            )}
          </div>
        )}
      </div>

      {/* Shift Finish Summary */}
      {finishedSummary && (
        <div className="border border-white/25 bg-[#141414] p-3 text-xs space-y-1">
          <div className="text-[#E86A17] font-semibold">{t('ফিল্ড কাজ সম্পন্ন', 'Shift Completed')}</div>
          <div className="text-white font-num">
            {t('মোট দূরত্ব', 'Distance')}: {formatDist(finishedSummary.distanceM)} · {t('সময়', 'Time')}:{' '}
            {formatDuration(finishedSummary.durationSec)} · {t('এন্ট্রি', 'Entries')}: {finishedSummary.entries}
          </div>
        </div>
      )}

      {lastResult && (
        <div className="border border-[#E86A17] bg-[#16110D] p-3 text-xs space-y-1">
          {lastResult.error && <div className="text-[#E86A17]">{lastResult.error}</div>}
          {lastResult.queued && <div className="text-white">{t('অফলাইন কিউতে সেভ হয়েছে।', 'Saved to offline queue.')}</div>}
          {lastResult.beneficiary && (
            <div className="flex items-center justify-between text-white font-semibold">
              <span>
                {lastResult.beneficiary.full_name} — {t('সেভ হয়েছে', 'Saved')}
              </span>
              <span className="font-num text-[#E86A17]">P{lastResult.beneficiary.priority_score}</span>
            </div>
          )}
        </div>
      )}

      {/* Data Entry Form (Enabled only after Start) */}
      <form
        onSubmit={handleSubmitBeneficiary}
        onFocus={() => {
          if (!formStartTimeRef.current) formStartTimeRef.current = Date.now();
        }}
        className={`hairline-card p-3.5 space-y-2.5 text-xs transition ${!session ? 'opacity-50' : ''}`}
      >
        <div className="flex items-center justify-between border-b border-white/10 pb-2">
          <span className="text-xs font-semibold text-white">{t('তথ্য এন্ট্রি', 'Data Entry')}</span>
          <span className="font-num text-[10px] text-[#E86A17]">
            {session ? t('সক্রিয়', 'READY') : t('আগে শুরু করুন', 'START FIRST')}
          </span>
        </div>

        <input
          required
          disabled={!session}
          value={form.full_name}
          onChange={(e) => setForm({ ...form, full_name: e.target.value })}
          placeholder={t('নাম *', 'Full Name *')}
          className="w-full border border-white/15 bg-[#0A0A0A] px-3 py-2 text-sm text-white focus:border-[#E86A17] focus:outline-none"
        />
        <input
          required
          disabled={!session}
          value={form.father_or_husband}
          onChange={(e) => setForm({ ...form, father_or_husband: e.target.value })}
          placeholder={t('পিতা / স্বামী *', 'Father / Husband *')}
          className="w-full border border-white/15 bg-[#0A0A0A] px-3 py-2 text-sm text-white focus:border-[#E86A17] focus:outline-none"
        />

        <div className="grid grid-cols-2 gap-2">
          <input
            required
            disabled={!session}
            value={form.para_village}
            onChange={(e) => setForm({ ...form, para_village: e.target.value })}
            placeholder={t('গ্রাম / পাড়া *', 'Village / Para *')}
            className="border border-white/15 bg-[#0A0A0A] px-2.5 py-2 text-white focus:border-[#E86A17] focus:outline-none"
          />
          <input
            disabled={!session}
            value={form.holding_no}
            onChange={(e) => setForm({ ...form, holding_no: e.target.value })}
            placeholder={t('বাড়ি / হোল্ডিং', 'House / Holding')}
            className="border border-white/15 bg-[#0A0A0A] px-2.5 py-2 text-white"
          />
          <input
            disabled={!session}
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
            placeholder={t('মোবাইল (ঐচ্ছিক)', 'Phone (Optional)')}
            className="border border-white/15 bg-[#0A0A0A] px-2.5 py-2 text-white font-num"
          />
          <input
            disabled={!session}
            value={form.nid}
            onChange={(e) => setForm({ ...form, nid: e.target.value })}
            placeholder={t('NID (ঐচ্ছিক)', 'NID (Optional)')}
            className="border border-white/15 bg-[#0A0A0A] px-2.5 py-2 text-white font-num"
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <select
            disabled={!session}
            value={form.category}
            onChange={(e) => setForm({ ...form, category: e.target.value })}
            className="border border-white/15 bg-[#0A0A0A] px-2 py-2 text-white"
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
            className="border border-white/15 bg-[#0A0A0A] px-2 py-2 text-white"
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
            className="border border-white/15 bg-[#0A0A0A] px-2 py-2 text-white"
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
            className="border border-white/15 bg-[#0A0A0A] px-2 py-2 text-white"
          >
            <option value="landless">{t('ভূমিহীন', 'Landless')}</option>
            <option value="homestead_only">{t('শুধু ভিটে', 'Homestead Only')}</option>
            <option value="has_land">{t('জমি আছে', 'Has Land')}</option>
          </select>
        </div>

        <div className="border-t border-white/10 pt-2.5 space-y-2">
          <div className="text-[11px] text-[#E86A17]">{t('সরকারি সহায়তা', 'Government Aid')}</div>
          <select
            disabled={!session}
            value={form.govt_aid_status}
            onChange={(e) => setForm({ ...form, govt_aid_status: e.target.value as GovtAidStatus })}
            className="w-full border border-white/15 bg-[#0A0A0A] px-2.5 py-2 text-white"
          >
            <option value="never">{t('কখনো পাননি', 'Never received')}</option>
            <option value="transferred">{t('আগে পেতেন · অন্যের নামে ট্রান্সফার/বাদ', 'Previously received · Transferred/Dropped')}</option>
            <option value="stopped">{t('আগে পেতেন · এখন বন্ধ', 'Previously received · Stopped')}</option>
            <option value="receiving">{t('বর্তমানে পাচ্ছেন', 'Currently receiving')}</option>
            <option value="unknown">{t('নিশ্চিত নন', 'Unknown')}</option>
          </select>

          {form.govt_aid_status !== 'never' && form.govt_aid_status !== 'unknown' && (
            <div className="space-y-1.5">
              <select
                disabled={!session}
                value={form.govt_aid_program}
                onChange={(e) => setForm({ ...form, govt_aid_program: e.target.value })}
                className="w-full border border-white/15 bg-[#0A0A0A] px-2.5 py-2 text-white"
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
                className="w-full border border-white/15 bg-[#0A0A0A] px-2.5 py-2 text-white"
              />
            </div>
          )}
        </div>

        <div className="border-t border-white/10 pt-2.5 space-y-2">
          {cameraOpen && (
            <div className="space-y-2">
              <video ref={videoRef} playsInline muted className="w-full border border-[#E86A17]" />
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={captureFromCamera} className="btn-white py-2">
                  {t('তুলুন', 'Capture')}
                </button>
                <button type="button" onClick={closeCamera} className="border border-white/20 py-2 text-white">
                  {t('বাতিল', 'Cancel')}
                </button>
              </div>
            </div>
          )}

          {housePhoto ? (
            <div className="space-y-1.5">
              <img src={housePhoto} alt={t('বাড়ির ছবি', 'House')} className="w-full border border-white/20" />
              <button
                type="button"
                onClick={() => {
                  setHousePhoto(null);
                  setPhotoMeta(null);
                }}
                className="text-[11px] text-[#E86A17]"
              >
                {t('আবার তুলুন', 'Retake')}
              </button>
            </div>
          ) : (
            !cameraOpen && (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={!session}
                  onClick={openCamera}
                  className="border border-white/20 py-2 text-white hover:border-[#E86A17] flex items-center justify-center gap-1.5"
                >
                  <Camera className="h-3.5 w-3.5 text-[#E86A17]" /> {t('ক্যামেরা', 'Camera')}
                </button>
                <button
                  type="button"
                  disabled={!session}
                  onClick={takeDemoHousePhoto}
                  className="border border-white/15 py-2 text-white/75 hover:border-white"
                >
                  {t('ডেমো ছবি', 'Demo Photo')}
                </button>
              </div>
            )
          )}
        </div>

        <label className="flex items-center gap-2 text-[11px] text-white/75 pt-1 cursor-pointer">
          <input
            type="checkbox"
            disabled={!session}
            checked={form.collector_declaration}
            onChange={(e) => setForm({ ...form, collector_declaration: e.target.checked })}
            className="accent-[#E86A17]"
          />
          <span>{t('সরেজমিনে উপস্থিত ও নিরপেক্ষ', 'Visited on-site & impartial')}</span>
        </label>

        <button
          type="submit"
          disabled={submitting || !session || !currentPos}
          className="w-full btn-white py-2.5 text-sm flex items-center justify-center gap-2"
        >
          {submitting ? t('সেভ হচ্ছে...', 'Saving...') : t('সাবমিট', 'Submit')} <ArrowRight className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}
