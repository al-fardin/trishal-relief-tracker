import { ArrowRight, Camera, LogOut, Play, RefreshCw, Square, Wifi, WifiOff } from 'lucide-react';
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
import { FieldLiveMap } from './FieldLiveMap';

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

export function FieldApp() {
  const { lang, t, areaName, wardLabel, formatDist } = useLang();

  const [areas, setAreas] = useState<Area[]>([]);
  const [demoWorkers, setDemoWorkers] = useState<Worker[]>([]);
  const [user, setUser] = useState<Worker | null>(null);
  const [session, setSession] = useState<FieldSession | null>(null);
  const [selectedWard, setSelectedWard] = useState<number>(1);

  const [loginPhone, setLoginPhone] = useState('01711000001');
  const [loginPin, setLoginPin] = useState('1234');
  const [loginErr, setLoginErr] = useState('');

  const [gpsMode, setGpsMode] = useState<'real' | 'simulator'>('real');
  const [currentPos, setCurrentPos] = useState<{ lat: number; lng: number; accuracy: number } | null>(null);
  const [trail, setTrail] = useState<Array<{ lat: number; lng: number }>>([]);
  const [gpsError, setGpsError] = useState('');
  const [walkedMeters, setWalkedMeters] = useState(0);
  const [dwellSeconds, setDwellSeconds] = useState(0);
  const [stepsCount, setStepsCount] = useState(0);
  const [motionChecked, setMotionChecked] = useState(false);
  const [autoWalking, setAutoWalking] = useState(false);

  const [simulateOffline, setSimulateOffline] = useState(false);
  const [queuedCount, setQueuedCount] = useState(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [housePhoto, setHousePhoto] = useState<string | null>(null);
  const [photoMeta, setPhotoMeta] = useState<{ lat: number; lng: number; capturedAt: string } | null>(null);

  const formStartTimeRef = useRef<number | null>(null);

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
  const simStepRef = useRef(0);
  const watchIdRef = useRef<number | null>(null);
  const lastStepTsRef = useRef(0);

  const refreshQueueCount = useCallback(() => {
    setQueuedCount(getQueuedLocations().length + getQueuedSubmissions().length);
  }, []);

  useEffect(() => {
    api.getAreas().then((r) => setAreas(r.areas)).catch(() => {});
    api.getWorkers().then((r) => setDemoWorkers(r.workers)).catch(() => {});
    refreshQueueCount();
  }, [refreshQueueCount]);

  const currentArea = useMemo(
    () => areas.find((a) => a.id === user?.assigned_area_id) || null,
    [areas, user?.assigned_area_id]
  );

  const areaWards = useMemo(() => {
    const count = currentArea?.wards || 9;
    return Array.from({ length: count }, (_, i) => i + 1);
  }, [currentArea]);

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

  useEffect(() => {
    if (!session || !currentPos) return;
    if (!dwellAnchorRef.current) {
      dwellAnchorRef.current = { lat: currentPos.lat, lng: currentPos.lng, arrivedAt: Date.now() };
      setDwellSeconds(0);
    } else {
      const dist = haversineMeters(dwellAnchorRef.current.lat, dwellAnchorRef.current.lng, currentPos.lat, currentPos.lng);
      if (dist > 25) {
        dwellAnchorRef.current = { lat: currentPos.lat, lng: currentPos.lng, arrivedAt: Date.now() };
        setDwellSeconds(0);
      }
    }
    const interval = window.setInterval(() => {
      if (dwellAnchorRef.current) {
        setDwellSeconds(Math.floor((Date.now() - dwellAnchorRef.current.arrivedAt) / 1000));
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [session, currentPos]);

  const recordLocationPoint = useCallback(
    async (lat: number, lng: number, accuracy: number, source: 'gps' | 'simulated', activeSes?: FieldSession | null) => {
      const targetSes = activeSes ?? session;
      setCurrentPos({ lat, lng, accuracy });
      setTrail((prev) => [...prev, { lat, lng }]);
      if (!targetSes || !user) return;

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
    [session, user, simulateOffline, refreshQueueCount]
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
      setGpsError(t('GPS সাপোর্ট নেই', 'GPS unavailable'));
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
      () => setGpsError(t('GPS পাওয়া যায়নি · টেস্ট মোড ব্যবহার করুন', 'GPS unavailable · use Test mode')),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
    );
    return () => {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, [session, gpsMode, recordLocationPoint, lang]);

  const stepSimulateWalk = useCallback(() => {
    if (!user || !session) return;
    const baseLat = currentPos?.lat ?? user.area_center_lat ?? 24.5778;
    const baseLng = currentPos?.lng ?? user.area_center_lng ?? 90.3948;
    simStepRef.current += 1;
    const angle = 0.65 + Math.sin(simStepRef.current * 0.4) * 0.25;
    const nextLat = baseLat + Math.cos(angle) * 0.00014;
    const nextLng = baseLng + Math.sin(angle) * 0.00014;
    setMotionChecked(true);
    setStepsCount((s) => s + 20);
    recordLocationPoint(nextLat, nextLng, 8, 'simulated');
  }, [user, session, currentPos, recordLocationPoint]);

  useEffect(() => {
    if (!autoWalking || !session || gpsMode !== 'simulator') return;
    const timer = window.setInterval(stepSimulateWalk, 1500);
    return () => clearInterval(timer);
  }, [autoWalking, session, gpsMode, stepSimulateWalk]);

  const handleLogin = async (phone = loginPhone, pin = loginPin) => {
    setLoginErr('');
    try {
      const res = await api.login(phone, pin);
      setUser(res.user);
      setSession(res.activeSession);
      setSelectedWard(res.user.assigned_ward_no || 1);
      const lat = res.user.last_lat ?? res.user.area_center_lat ?? 24.5778;
      const lng = res.user.last_lng ?? res.user.area_center_lng ?? 90.3948;
      setCurrentPos({ lat, lng, accuracy: 9 });
      setTrail([{ lat, lng }]);
    } catch (err: any) {
      setLoginErr(err.message);
    }
  };

  const handleStartShift = async () => {
    if (!user) return;
    const startLat = currentPos?.lat ?? user.area_center_lat ?? 24.5778;
    const startLng = currentPos?.lng ?? user.area_center_lng ?? 90.3948;
    const res = await api.startSession({
      worker_id: user.id,
      area_id: user.assigned_area_id,
      ward_no: selectedWard,
      lat: startLat,
      lng: startLng,
      accuracy: currentPos?.accuracy ?? 9,
      source: gpsMode === 'simulator' ? 'simulated' : 'gps'
    });
    setSession(res.session);
    lastSentPosRef.current = { lat: startLat, lng: startLng };
    dwellAnchorRef.current = { lat: startLat, lng: startLng, arrivedAt: Date.now() };
    setTrail([{ lat: startLat, lng: startLng }]);
    setWalkedMeters(0);
    setDwellSeconds(0);
    setStepsCount(0);
  };

  const handleEndShift = async () => {
    if (!session) return;
    setAutoWalking(false);
    await api.endSession(session.id);
    setSession(null);
  };

  const simulateWalkToNextHouse = async () => {
    if (!user || !session) return;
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

  const simulateGoToOwnHome = () => {
    if (!user || !session || !user.home_lat || !user.home_lng) return;
    setGpsMode('simulator');
    const lat = user.home_lat + 0.00004;
    const lng = user.home_lng + 0.00003;
    setCurrentPos({ lat, lng, accuracy: 10 });
    dwellAnchorRef.current = { lat, lng, arrivedAt: Date.now() - 3_000 };
    setDwellSeconds(3);
  };

  const simulateFakeGpsNoSteps = async () => {
    if (!user || !session) return;
    setGpsMode('simulator');
    let lat = currentPos?.lat ?? user.area_center_lat ?? 24.5778;
    let lng = currentPos?.lng ?? user.area_center_lng ?? 90.3948;
    for (let i = 0; i < 3; i++) {
      lat += 0.00022;
      lng += 0.00018;
      await recordLocationPoint(lat, lng, 12, 'simulated');
    }
    setMotionChecked(true);
    setStepsCount(0);
    dwellAnchorRef.current = { lat, lng, arrivedAt: Date.now() - 4_000 };
    setDwellSeconds(4);
    formStartTimeRef.current = Date.now() - 5_000;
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
    if (!videoRef.current || !currentPos || !user) return;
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
    if (!currentPos || !user) return;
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
    if (!user || !currentPos) return;
    setSubmitting(true);
    setLastResult(null);

    const formFillSeconds = formStartTimeRef.current
      ? Math.max(1, Math.round((Date.now() - formStartTimeRef.current) / 1000))
      : 20;

    const payload = {
      session_id: session?.id || null,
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
      setLastResult({ queued: true });
      setSubmitting(false);
      return;
    }

    try {
      const res = await api.createBeneficiary(payload);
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

  if (!user) {
    return (
      <div className="max-w-md mx-auto px-4 pt-8 pb-12">
        <div className="bracket-card p-6 space-y-5">
          <div className="flex items-start justify-between">
            <div>
              <div className="font-geo text-[11px] uppercase tracking-widest text-[#E86A17]">
                {t('ফিল্ড অ্যাক্সেস', 'FIELD ACCESS')}
              </div>
              <h2 className="text-2xl font-bold text-white mt-1">{t('ফিল্ড লগইন', 'Field Login')}</h2>
            </div>
            <span className="font-num text-xs text-white/40">[01]</span>
          </div>

          <div className="space-y-2.5 text-xs">
            <input
              value={loginPhone}
              onChange={(e) => setLoginPhone(e.target.value)}
              placeholder={t('মোবাইল নম্বর', 'Phone Number')}
              className="w-full border border-white/15 bg-[#0A0A0A] px-3 py-2.5 text-sm text-white font-num focus:border-[#E86A17] focus:outline-none"
            />
            <input
              type="password"
              value={loginPin}
              onChange={(e) => setLoginPin(e.target.value)}
              placeholder={t('পিন', 'PIN')}
              className="w-full border border-white/15 bg-[#0A0A0A] px-3 py-2.5 text-sm text-white font-num focus:border-[#E86A17] focus:outline-none"
            />
            {loginErr && <div className="text-xs text-[#E86A17]">{loginErr}</div>}
            <button onClick={() => handleLogin()} className="w-full btn-white py-2.5 text-sm flex items-center justify-center gap-2">
              {t('প্রবেশ করুন', 'Sign In')} <ArrowRight className="h-4 w-4" />
            </button>
          </div>

          <div className="border-t border-white/10 pt-4 space-y-1.5">
            <div className="text-[11px] text-white/45 font-geo uppercase tracking-wider">
              {t('দ্রুত নির্বাচন', 'Quick Select')}
            </div>
            {demoWorkers.map((w) => {
              const aObj = areas.find((a) => a.id === w.assigned_area_id);
              return (
                <button
                  key={w.id}
                  onClick={() => handleLogin(w.phone, w.pin || '1234')}
                  className="w-full flex items-center justify-between border border-white/10 bg-[#0D0D0D] px-3 py-2 text-left hover:border-[#E86A17] transition"
                >
                  <div>
                    <div className="text-xs font-semibold text-white">{w.name}</div>
                    <div className="text-[11px] text-white/50">
                      {areaName(aObj, w.area_name_bn, w.area_name_en)} · {wardLabel(w.assigned_ward_no)}
                    </div>
                  </div>
                  <span className="font-num text-[11px] text-white/50">{w.phone}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-lg mx-auto px-3 pt-3 pb-16 space-y-3">
      {/* Compact Worker Bar with Dynamic Area Ward Selector */}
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
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => {
              const next = !simulateOffline;
              setSimulateOffline(next);
              if (!next) handleSyncOffline();
            }}
            className={`border px-2 py-1 text-[10px] font-geo flex items-center gap-1 ${
              simulateOffline ? 'border-[#E86A17] text-[#E86A17]' : 'border-white/20 text-white/80'
            }`}
          >
            {simulateOffline ? <WifiOff className="h-3 w-3" /> : <Wifi className="h-3 w-3" />}
            {simulateOffline ? 'OFF' : 'ON'}
          </button>
          <button
            onClick={() => {
              setAutoWalking(false);
              setUser(null);
            }}
            className="border border-white/15 p-1.5 text-white/70 hover:text-white"
            aria-label={t('লগআউট', 'Logout')}
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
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

      {/* Embedded HD Live Location Map */}
      <FieldLiveMap
        currentPos={currentPos}
        trail={trail}
        areaCenter={
          user.area_center_lat && user.area_center_lng
            ? { lat: user.area_center_lat, lng: user.area_center_lng }
            : undefined
        }
        isTracking={Boolean(session)}
      />

      {/* Shift Control & Telemetry */}
      <div className="bracket-card p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="grid grid-cols-3 gap-3 flex-1 text-center">
            <div>
              <div className="text-[10px] text-white/45">{t('পাথওয়ে', 'Path')}</div>
              <div className="font-num text-xs text-white">{formatDist(walkedMeters)}</div>
            </div>
            <div>
              <div className="text-[10px] text-white/45">{t('অবস্থান', 'Dwell')}</div>
              <div className="font-num text-xs text-[#E86A17]">{dwellSeconds}s</div>
            </div>
            <div>
              <div className="text-[10px] text-white/45">{t('পদক্ষেপ', 'Steps')}</div>
              <div className="font-num text-xs text-white">{stepsCount}</div>
            </div>
          </div>

          {!session ? (
            <button onClick={handleStartShift} className="btn-white px-3.5 py-2 text-xs flex items-center gap-1 shrink-0">
              <Play className="h-3.5 w-3.5" /> {t('শুরু', 'Start')}
            </button>
          ) : (
            <button
              onClick={handleEndShift}
              className="border border-[#E86A17] text-[#E86A17] px-3 py-2 text-xs flex items-center gap-1 shrink-0 hover:bg-[#E86A17] hover:text-black"
            >
              <Square className="h-3 w-3" /> {t('শেষ', 'End')}
            </button>
          )}
        </div>

        {gpsError && <div className="text-[11px] text-[#E86A17]">{gpsError}</div>}

        <div className="flex items-center justify-between border-t border-white/10 pt-2 text-[11px]">
          <div className="flex border border-white/15">
            <button
              type="button"
              onClick={() => {
                setAutoWalking(false);
                setGpsMode('real');
              }}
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

          {session && (
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={simulateWalkToNextHouse}
                className="border border-white/20 px-2 py-0.5 text-white hover:border-[#E86A17]"
              >
                +40m
              </button>
              <button
                type="button"
                onClick={() => {
                  setGpsMode('simulator');
                  setAutoWalking((v) => !v);
                }}
                className={`border px-2 py-0.5 ${autoWalking ? 'border-[#E86A17] text-[#E86A17]' : 'border-white/20 text-white'}`}
              >
                {autoWalking ? t('থামান', 'Stop') : t('অটো', 'Auto')}
              </button>
              <button
                type="button"
                onClick={simulateGoToOwnHome}
                className="border border-white/15 px-2 py-0.5 text-white/65 hover:text-[#E86A17]"
              >
                {t('বাসা', 'Home')}
              </button>
              <button
                type="button"
                onClick={simulateFakeGpsNoSteps}
                className="border border-white/15 px-2 py-0.5 text-white/65 hover:text-[#E86A17]"
              >
                {t('০-ধাপ', '0-Step')}
              </button>
            </div>
          )}
        </div>
      </div>

      {lastResult && (
        <div className="border border-[#E86A17] bg-[#16110D] p-3 text-xs space-y-1">
          {lastResult.error && <div className="text-[#E86A17]">{lastResult.error}</div>}
          {lastResult.queued && <div className="text-white">{t('অফলাইন কিউতে সেভ হয়েছে।', 'Saved to offline queue.')}</div>}
          {lastResult.beneficiary && (
            <>
              <div className="flex items-center justify-between text-white font-semibold">
                <span>
                  {lastResult.beneficiary.full_name} — {t('সেভ হয়েছে', 'Saved')}
                </span>
                <span className="font-num text-[#E86A17]">
                  {lastResult.beneficiary.trust_score}% · P{lastResult.beneficiary.priority_score}
                </span>
              </div>
              {lastResult.beneficiary.fraud_flags.map((f, idx) => (
                <div key={idx} className="text-[11px] text-[#E86A17]">
                  — {lang === 'bn' ? f.title_bn : f.code}
                </div>
              ))}
            </>
          )}
        </div>
      )}

      {/* Clean Minimal Form */}
      <form
        onSubmit={handleSubmitBeneficiary}
        onFocus={() => {
          if (!formStartTimeRef.current) formStartTimeRef.current = Date.now();
        }}
        className="hairline-card p-3.5 space-y-2.5 text-xs"
      >
        <div className="flex items-center justify-between border-b border-white/10 pb-2">
          <span className="text-xs font-semibold text-white">{t('তথ্য এন্ট্রি', 'Entry Form')}</span>
          <span className="font-num text-[10px] text-[#E86A17]">[02]</span>
        </div>

        <input
          required
          value={form.full_name}
          onChange={(e) => setForm({ ...form, full_name: e.target.value })}
          placeholder={t('নাম *', 'Full Name *')}
          className="w-full border border-white/15 bg-[#0A0A0A] px-3 py-2 text-sm text-white focus:border-[#E86A17] focus:outline-none"
        />
        <input
          required
          value={form.father_or_husband}
          onChange={(e) => setForm({ ...form, father_or_husband: e.target.value })}
          placeholder={t('পিতা / স্বামী *', 'Father / Husband *')}
          className="w-full border border-white/15 bg-[#0A0A0A] px-3 py-2 text-sm text-white focus:border-[#E86A17] focus:outline-none"
        />

        <div className="grid grid-cols-2 gap-2">
          <input
            required
            value={form.para_village}
            onChange={(e) => setForm({ ...form, para_village: e.target.value })}
            placeholder={t('গ্রাম / পাড়া *', 'Village / Para *')}
            className="border border-white/15 bg-[#0A0A0A] px-2.5 py-2 text-white focus:border-[#E86A17] focus:outline-none"
          />
          <input
            value={form.holding_no}
            onChange={(e) => setForm({ ...form, holding_no: e.target.value })}
            placeholder={t('বাড়ি / হোল্ডিং', 'House / Holding')}
            className="border border-white/15 bg-[#0A0A0A] px-2.5 py-2 text-white"
          />
          <input
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
            placeholder={t('মোবাইল (ঐচ্ছিক)', 'Phone (Optional)')}
            className="border border-white/15 bg-[#0A0A0A] px-2.5 py-2 text-white font-num"
          />
          <input
            value={form.nid}
            onChange={(e) => setForm({ ...form, nid: e.target.value })}
            placeholder={t('NID (ঐচ্ছিক)', 'NID (Optional)')}
            className="border border-white/15 bg-[#0A0A0A] px-2.5 py-2 text-white font-num"
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <select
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
                  onClick={openCamera}
                  className="border border-white/20 py-2 text-white hover:border-[#E86A17] flex items-center justify-center gap-1.5"
                >
                  <Camera className="h-3.5 w-3.5 text-[#E86A17]" /> {t('ক্যামেরা', 'Camera')}
                </button>
                <button
                  type="button"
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
            checked={form.collector_declaration}
            onChange={(e) => setForm({ ...form, collector_declaration: e.target.checked })}
            className="accent-[#E86A17]"
          />
          <span>{t('সরেজমিনে উপস্থিত ও নিরপেক্ষ', 'Visited on-site & impartial')}</span>
        </label>

        <button
          type="submit"
          disabled={submitting || !currentPos}
          className="w-full btn-white py-2.5 text-sm flex items-center justify-center gap-2"
        >
          {submitting ? t('সেভ হচ্ছে...', 'Saving...') : t('সাবমিট', 'Submit')} <ArrowRight className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}
