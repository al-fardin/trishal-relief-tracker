import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Camera,
  CheckCircle2,
  ClipboardList,
  Compass,
  Play,
  RefreshCw,
  Square,
  WifiOff
} from 'lucide-react';
import { api } from '../lib/api';
import { haversineMeters } from '../lib/geo';
import { useI18n } from '../lib/i18n';
import { enqueueLocation, enqueueSubmission, flushOfflineQueues, getQueuedLocations, getQueuedSubmissions } from '../lib/offlineQueue';
import type { Area, AuthUser, FieldSession, GovtAidStatus, LocationPoint } from '../types';

const CATEGORIES = ['বিধবা', 'বয়স্ক ও অসহায়', 'প্রতিবন্ধী', 'দিনমজুর', 'অতি দরিদ্র', 'নদীভাঙন / গৃহহীন', 'অন্যান্য'];
const HOUSE_TYPES = ['ঝুপড়ি / ভাঙা ঘর', 'জীর্ণ কাঁচা ঘর', 'কাঁচা ঘর', 'আধাপাকা ঘর', 'পাকা ঘর'];

interface Props {
  user: AuthUser;
  initialSession?: FieldSession | null;
}

export function FieldApp({ user, initialSession = null }: Props) {
  const { t, areaName, wardLabel, formatDist } = useI18n();
  const [areas, setAreas] = useState<Area[]>([]);
  const [session, setSession] = useState<FieldSession | null>(initialSession);
  const [selectedAreaId, setSelectedAreaId] = useState<string>(initialSession?.area_id || user.assigned_area_id || 'trishal-pourashava');
  const [selectedWard, setSelectedWard] = useState<number>(initialSession?.ward_no || user.assigned_ward_no || 1);

  const [isTracking, setIsTracking] = useState(Boolean(initialSession));
  const [simMode, setSimMode] = useState(false);
  const [currentPos, setCurrentPos] = useState<{ lat: number; lng: number; accuracy: number } | null>(() => {
    const lat = user.last_lat || user.area_center_lat || 24.5778;
    const lng = user.last_lng || user.area_center_lng || 90.3948;
    return { lat, lng, accuracy: 10 };
  });

  const [walkedMeters, setWalkedMeters] = useState<number>(initialSession?.total_distance_m || 0);
  const [shiftSeconds, setShiftSeconds] = useState<number>(0);
  const [dwellSeconds, setDwellSeconds] = useState<number>(0);
  const [stepsSinceLast, setStepsSinceLast] = useState<number>(0);
  const [entriesInShift, setEntriesInShift] = useState<number>(initialSession?.submissions_count || 0);
  const [motionChecked, setMotionChecked] = useState<boolean>(false);
  const [queueCount, setQueueCount] = useState<number>(0);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [finishSummary, setFinishSummary] = useState<string | null>(null);

  const [formStartedAt, setFormStartedAt] = useState<number | null>(null);
  const [fullName, setFullName] = useState('');
  const [fatherOrHusband, setFatherOrHusband] = useState('');
  const [nid, setNid] = useState('');
  const [benPhone, setBenPhone] = useState('');
  const [familyMembers, setFamilyMembers] = useState(4);
  const [monthlyIncome, setMonthlyIncome] = useState(0);
  const [category, setCategory] = useState(CATEGORIES[0]);
  const [houseType, setHouseType] = useState(HOUSE_TYPES[1]);
  const [earnerStatus, setEarnerStatus] = useState('none');
  const [landStatus, setLandStatus] = useState('homestead_only');
  const [govtAidStatus, setGovtAidStatus] = useState<GovtAidStatus>('never');
  const [govtAidProgram, setGovtAidProgram] = useState('');
  const [govtAidDetail, setGovtAidDetail] = useState('');
  const [paraVillage, setParaVillage] = useState('');
  const [holdingNo, setHoldingNo] = useState('');
  const [notes, setNotes] = useState('');
  const [declaration, setDeclaration] = useState(true);

  const [housePhotoBase64, setHousePhotoBase64] = useState<string | null>(null);
  const [photoMeta, setPhotoMeta] = useState<{ lat: number; lng: number; captured_at: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null);

  const watchIdRef = useRef<number | null>(null);
  const lastPointRef = useRef<{ lat: number; lng: number } | null>(null);
  const dwellAnchorRef = useRef<{ lat: number; lng: number; arrivedAt: number } | null>(null);
  const shiftStartRef = useRef<number | null>(initialSession ? new Date(initialSession.started_at).getTime() : null);
  const lastStepTimeRef = useRef<number>(0);

  const selectedArea = areas.find((a) => a.id === selectedAreaId) || areas[0];
  const areaWardsCount = selectedArea?.wards || 9;

  useEffect(() => {
    api.getAreas().then((res) => setAreas(res.areas)).catch(() => {});
    setQueueCount(getQueuedLocations().length + getQueuedSubmissions().length);

    if (!initialSession) {
      api
        .getSessions({ worker_id: user.id })
        .then((res) => {
          const open = res.sessions.find((s) => s.status === 'active');
          if (open) {
            setSession(open);
            setIsTracking(true);
            setSelectedAreaId(open.area_id);
            setSelectedWard(open.ward_no);
            setWalkedMeters(open.total_distance_m || 0);
            setEntriesInShift(open.submissions_count || 0);
            shiftStartRef.current = new Date(open.started_at).getTime();
          }
        })
        .catch(() => {});
    }
  }, [user.id, initialSession]);

  useEffect(() => {
    if (!isTracking) return;
    const onMotion = (ev: DeviceMotionEvent) => {
      const acc = ev.accelerationIncludingGravity;
      if (!acc || acc.x == null || acc.y == null || acc.z == null) return;
      setMotionChecked(true);
      const mag = Math.sqrt(acc.x * acc.x + acc.y * acc.y + acc.z * acc.z);
      const now = Date.now();
      if (Math.abs(mag - 9.81) > 2.2 && now - lastStepTimeRef.current > 380) {
        lastStepTimeRef.current = now;
        setStepsSinceLast((s) => s + 1);
      }
    };
    window.addEventListener('devicemotion', onMotion);
    return () => window.removeEventListener('devicemotion', onMotion);
  }, [isTracking]);

  useEffect(() => {
    if (!isTracking) return;
    const timer = window.setInterval(() => {
      if (shiftStartRef.current) {
        setShiftSeconds(Math.max(0, Math.floor((Date.now() - shiftStartRef.current) / 1000)));
      }
      if (dwellAnchorRef.current) {
        setDwellSeconds(Math.floor((Date.now() - dwellAnchorRef.current.arrivedAt) / 1000));
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [isTracking]);

  const formatDuration = (sec: number) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const p = (n: number) => String(n).padStart(2, '0');
    return h > 0 ? `${p(h)}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
  };

  async function recordLocationPoint(
    sesId: string,
    lat: number,
    lng: number,
    accuracy: number,
    source: 'gps' | 'simulated'
  ) {
    const prev = lastPointRef.current;
    const delta = prev ? haversineMeters(prev.lat, prev.lng, lat, lng) : 0;
    if (prev && delta < 4 && source === 'gps') return;

    const pt: LocationPoint = {
      session_id: sesId,
      worker_id: user.id,
      lat,
      lng,
      accuracy,
      speed: delta > 0 ? 1.2 : 0,
      source,
      recorded_at: new Date().toISOString()
    };

    lastPointRef.current = { lat, lng };
    setCurrentPos({ lat, lng, accuracy });
    if (delta > 0) setWalkedMeters((m) => m + delta);

    if (!dwellAnchorRef.current || haversineMeters(dwellAnchorRef.current.lat, dwellAnchorRef.current.lng, lat, lng) > 25) {
      dwellAnchorRef.current = { lat, lng, arrivedAt: Date.now() };
      setDwellSeconds(0);
    }

    try {
      await api.sendLocations([pt]);
    } catch {
      enqueueLocation(pt);
      setQueueCount(getQueuedLocations().length + getQueuedSubmissions().length);
    }
  }

  async function startTracking() {
    setGpsError(null);
    setFinishSummary(null);
    setToast(null);

    let initLat = currentPos?.lat || selectedArea?.center_lat || 24.5778;
    let initLng = currentPos?.lng || selectedArea?.center_lng || 90.3948;
    let initAcc = 10;

    if (!simMode && navigator.geolocation) {
      try {
        const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject, {
            enableHighAccuracy: true,
            timeout: 10000,
            maximumAge: 2000
          });
        });
        initLat = pos.coords.latitude;
        initLng = pos.coords.longitude;
        initAcc = Math.round(pos.coords.accuracy || 12);
      } catch {
        setGpsError(t('GPS পারমিশন না পাওয়ায় এলাকার কেন্দ্র থেকে শুরু হয়েছে।', 'Location permission unavailable; using area anchor.'));
      }
    }

    try {
      const res = await api.startSession({
        area_id: selectedAreaId,
        ward_no: selectedWard,
        lat: initLat,
        lng: initLng,
        accuracy: initAcc,
        source: simMode ? 'simulated' : 'gps'
      });

      setSession(res.session);
      setIsTracking(true);
      setWalkedMeters(0);
      setShiftSeconds(0);
      setStepsSinceLast(0);
      setEntriesInShift(0);
      shiftStartRef.current = Date.now();
      lastPointRef.current = { lat: initLat, lng: initLng };
      dwellAnchorRef.current = { lat: initLat, lng: initLng, arrivedAt: Date.now() };
      setCurrentPos({ lat: initLat, lng: initLng, accuracy: initAcc });

      if (!simMode && navigator.geolocation) {
        if (watchIdRef.current !== null) navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = navigator.geolocation.watchPosition(
          (p) => {
            recordLocationPoint(res.session.id, p.coords.latitude, p.coords.longitude, Math.round(p.coords.accuracy || 12), 'gps');
          },
          () => {},
          { enableHighAccuracy: true, maximumAge: 3000, timeout: 12000 }
        );
      }
    } catch (err: any) {
      setGpsError(err.message);
    }
  }

  async function finishTracking() {
    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (session) {
      await api.endSession(session.id).catch(() => {});
    }
    setFinishSummary(
      `${t('কাজ সম্পন্ন', 'Shift Completed')} · ${formatDist(walkedMeters)} · ${formatDuration(shiftSeconds)} · ${entriesInShift} ${t('এন্ট্রি', 'entries')}`
    );
    setIsTracking(false);
    setSession(null);
    shiftStartRef.current = null;
  }

  async function simulateWalk40m() {
    if (!session || !currentPos) return;
    setSimMode(true);
    let lat = currentPos.lat;
    let lng = currentPos.lng;
    for (let i = 0; i < 3; i++) {
      lat += 0.00012;
      lng += 0.00011;
      await recordLocationPoint(session.id, lat, lng, 8, 'simulated');
    }
    setMotionChecked(true);
    setStepsSinceLast((s) => s + 55);
    dwellAnchorRef.current = { lat, lng, arrivedAt: Date.now() - 28000 };
    setDwellSeconds(28);
    setFormStartedAt(Date.now() - 22000);
  }

  function handleHousePhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !currentPos) return;
    const reader = new FileReader();
    reader.onload = () => {
      setHousePhotoBase64(String(reader.result));
      setPhotoMeta({ lat: currentPos.lat, lng: currentPos.lng, captured_at: new Date().toISOString() });
    };
    reader.readAsDataURL(file);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setToast(null);
    if (!session || !currentPos) {
      setToast({ ok: false, text: t('আগে "শুরু করুন" বাটনে চাপুন।', 'Tap Start before submitting.') });
      return;
    }

    setSubmitting(true);
    const fillSec = formStartedAt ? Math.max(1, Math.round((Date.now() - formStartedAt) / 1000)) : 20;

    const payload = {
      session_id: session.id,
      area_id: selectedAreaId,
      ward_no: selectedWard,
      full_name: fullName.trim(),
      father_or_husband: fatherOrHusband.trim(),
      nid: nid.trim(),
      phone: benPhone.trim(),
      family_members: Number(familyMembers) || 4,
      monthly_income: Number(monthlyIncome) || 0,
      category,
      house_type: houseType,
      earner_status: earnerStatus,
      land_status: landStatus,
      govt_aid_status: govtAidStatus,
      govt_aid_program: govtAidProgram.trim(),
      govt_aid_detail: govtAidDetail.trim(),
      para_village: paraVillage.trim(),
      holding_no: holdingNo.trim(),
      notes: notes.trim(),
      lat: currentPos.lat,
      lng: currentPos.lng,
      accuracy: currentPos.accuracy,
      dwell_seconds: dwellSeconds,
      form_fill_seconds: fillSec,
      steps_since_last_entry: stepsSinceLast,
      motion_checked: motionChecked,
      photo_lat: photoMeta?.lat ?? null,
      photo_lng: photoMeta?.lng ?? null,
      photo_captured_at: photoMeta?.captured_at ?? null,
      collector_declaration: declaration,
      device_info: navigator.userAgent.slice(0, 120),
      source: simMode ? 'simulated' : 'gps',
      house_photo_base64: housePhotoBase64
    };

    try {
      const res = await api.createBeneficiary(payload);
      setEntriesInShift((n) => n + 1);
      setToast({
        ok: true,
        text: `${res.beneficiary.full_name} — ${t('সফলভাবে সংরক্ষিত হয়েছে', 'Saved successfully')} (P${res.beneficiary.priority_score})`
      });
      setFullName('');
      setFatherOrHusband('');
      setNid('');
      setBenPhone('');
      setHoldingNo('');
      setGovtAidProgram('');
      setGovtAidDetail('');
      setNotes('');
      setHousePhotoBase64(null);
      setPhotoMeta(null);
      setStepsSinceLast(0);
      setFormStartedAt(null);
    } catch {
      enqueueSubmission(payload);
      setQueueCount(getQueuedLocations().length + getQueuedSubmissions().length);
      setEntriesInShift((n) => n + 1);
      setToast({ ok: true, text: t('অফলাইন কিউতে সংরক্ষিত হয়েছে।', 'Saved to offline queue.') });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-xl px-3.5 py-5 pb-14 space-y-4">
      {queueCount > 0 && (
        <div className="soft-card-sm flex items-center justify-between px-4 py-3 bg-[#FDF6DF]">
          <div className="flex items-center gap-2 text-[12.5px] font-semibold text-[#14161F]">
            <WifiOff className="h-4 w-4 text-[#9A6F00]" />
            {t('অফলাইন কিউ', 'Offline Queue')}: <span className="font-num">{queueCount}</span>
          </div>
          <button
            type="button"
            onClick={async () => {
      await flushOfflineQueues();
      setQueueCount(getQueuedLocations().length + getQueuedSubmissions().length);
            }}
            className="btn-ink-pill px-3.5 py-1.5 text-[11.5px] inline-flex items-center gap-1.5"
          >
            <RefreshCw className="h-3 w-3" /> {t('সিঙ্ক', 'Sync')}
          </button>
        </div>
      )}

      {/* Calm Field Tracker Card (Strictly NO MAP for Workers) */}
      <section className="soft-card p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="ink-icon-tile h-10 w-10 shrink-0">
              <Compass className={`h-4 w-4 ${isTracking ? 'text-[#E9B424]' : 'text-white'}`} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className={`h-2 w-2 rounded-full ${isTracking ? 'bg-[#1F7A54]' : 'bg-[#B0B3BE]'}`} />
                <span className="text-[14px] font-bold text-[#14161F] truncate">
                  {isTracking ? t('ফিল্ড ট্র্যাকিং চালু আছে', 'Field Tracking Active') : t('ফিল্ড জরিপ শুরু করুন', 'Start Field Shift')}
                </span>
              </div>
              <p className="text-[12px] text-[#6E7280] truncate">
                {isTracking
                  ? `${t('GPS সংযুক্ত', 'GPS Locked')} · ±${currentPos?.accuracy || 10}m`
                  : t('শুরু করলে হাঁটার দূরত্ব ও লোকেশন রেকর্ড হবে', 'Records distance & GPS automatically until finish')}
              </p>
            </div>
          </div>

          {!isTracking ? (
            <button
              type="button"
              onClick={startTracking}
              className="btn-ink-pill px-4 py-2 text-[12.5px] inline-flex items-center gap-1.5 shrink-0"
            >
              <Play className="h-3.5 w-3.5 fill-current" /> {t('শুরু করুন', 'Start')}
            </button>
          ) : (
            <button
              type="button"
              onClick={finishTracking}
              className="btn-sun-pill px-4 py-2 text-[12.5px] inline-flex items-center gap-1.5 shrink-0"
            >
              <Square className="h-3 w-3 fill-current" /> {t('শেষ করুন', 'Finish')}
            </button>
          )}
        </div>

        <div className="grid grid-cols-4 divide-x divide-[#14161F]/[0.06] rounded-2xl bg-[#F7F6F2] py-3">
          <div className="text-center px-1">
            <div className="text-[10.5px] text-[#6E7280]">{t('দূরত্ব', 'Distance')}</div>
            <div className="font-num text-[14px] font-bold text-[#14161F] mt-0.5">{formatDist(walkedMeters)}</div>
          </div>
          <div className="text-center px-1">
            <div className="text-[10.5px] text-[#6E7280]">{t('সময়', 'Time')}</div>
            <div className="font-num text-[14px] font-bold text-[#14161F] mt-0.5">{formatDuration(shiftSeconds)}</div>
          </div>
          <div className="text-center px-1">
            <div className="text-[10.5px] text-[#6E7280]">{t('পদক্ষেপ', 'Steps')}</div>
            <div className="font-num text-[14px] font-bold text-[#14161F] mt-0.5">{stepsSinceLast}</div>
          </div>
          <div className="text-center px-1">
            <div className="text-[10.5px] text-[#6E7280]">{t('এন্ট্রি', 'Entries')}</div>
            <div className="font-num text-[14px] font-bold text-[#14161F] mt-0.5">{entriesInShift}</div>
          </div>
        </div>

        {isTracking && (
          <div className="flex items-center justify-between pt-0.5">
            <div className="inline-flex rounded-full bg-[#F4F3EF] p-0.5 border border-[#14161F]/[0.06]">
              <button
                type="button"
                onClick={() => setSimMode(false)}
                className={`rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                  !simMode ? 'bg-[#14161F] text-white' : 'text-[#6E7280]'
                }`}
              >
                GPS
              </button>
              <button
                type="button"
                onClick={() => setSimMode(true)}
                className={`rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                  simMode ? 'bg-[#14161F] text-white' : 'text-[#6E7280]'
                }`}
              >
                {t('টেস্ট', 'Test')}
              </button>
            </div>
            {simMode && (
              <button
                type="button"
                onClick={simulateWalk40m}
                className="btn-ghost-pill px-3 py-1 text-[11px] font-num"
              >
                +40m {t('হাঁটুন', 'Walk')}
              </button>
            )}
          </div>
        )}

        {gpsError && <p className="text-[12px] text-[#B42318]">{gpsError}</p>}
      </section>

      {finishSummary && (
        <div className="soft-card-sm px-4 py-3 bg-[#F0F9F4] border-[#1F7A54]/20 text-[12.5px] font-semibold text-[#1F7A54]">
          {finishSummary}
        </div>
      )}

      {toast && (
        <div
          className={`soft-card-sm px-4 py-3 text-[12.5px] font-semibold ${
            toast.ok ? 'bg-[#F0F9F4] text-[#1F7A54] border-[#1F7A54]/20' : 'bg-[#FDF2F2] text-[#B42318] border-[#C93B3B]/20'
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* Data Entry Form with Union/Pourashava + Dynamic Ward */}
      <form
        onSubmit={handleSubmit}
        className={`soft-card p-5 sm:p-6 space-y-4 transition ${!isTracking ? 'opacity-55 pointer-events-none' : ''}`}
      >
        <div className="flex items-center justify-between pb-3 border-b border-[#14161F]/[0.06]">
          <div className="flex items-center gap-2.5">
            <div className="ink-icon-tile h-9 w-9">
              <ClipboardList className="h-4 w-4 text-[#E9B424]" />
            </div>
            <div>
              <h2 className="text-[15px] font-bold text-[#14161F]">{t('তথ্য এন্ট্রি ফর্ম', 'Beneficiary Entry')}</h2>
              <p className="text-[11.5px] text-[#6E7280]">{t('উপকারভোগীর বাড়িতে দাঁড়িয়ে তথ্য পূরণ করুন', 'Fill on-site at household')}</p>
            </div>
          </div>
          <span
            className={`rounded-full px-2.5 py-1 text-[10.5px] font-semibold ${
              isTracking ? 'bg-[#F0F9F4] text-[#1F7A54]' : 'bg-[#F4F3EF] text-[#6E7280]'
            }`}
          >
            {isTracking ? t('সক্রিয়', 'Active') : t('অপেক্ষমাণ', 'Idle')}
          </span>
        </div>

        {/* Union/Pourashava + Dynamic Ward inside Form */}
        <div>
          <label className="block text-[12px] font-semibold text-[#14161F] mb-1.5">
            {t('ইউনিয়ন / পৌরসভা ও ওয়ার্ড *', 'Union / Pourashava & Ward *')}
          </label>
          <div className="grid grid-cols-5 gap-2">
            <select
              value={selectedAreaId}
              onChange={(e) => {
                setSelectedAreaId(e.target.value);
                setSelectedWard(1);
              }}
              className="soft-input col-span-3 px-3 py-2.5 text-[13px]"
            >
              {areas.map((a) => (
                <option key={a.id} value={a.id}>
                  {areaName(a)} ({a.wards})
                </option>
              ))}
            </select>
            <select
              value={Math.min(selectedWard, areaWardsCount)}
              onChange={(e) => setSelectedWard(Number(e.target.value))}
              className="soft-input col-span-2 px-3 py-2.5 text-[13px]"
            >
              {Array.from({ length: areaWardsCount }, (_, i) => i + 1).map((w) => (
                <option key={w} value={w}>
                  {wardLabel(w)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-2.5">
          <input
            required
            value={fullName}
            onFocus={() => {
              if (!formStartedAt) setFormStartedAt(Date.now());
            }}
            onChange={(e) => setFullName(e.target.value)}
            placeholder={t('উপকারভোগীর পূর্ণ নাম *', 'Full Name *')}
            className="soft-input w-full px-3.5 py-2.5 text-[13.5px]"
          />
          <input
            required
            value={fatherOrHusband}
            onChange={(e) => setFatherOrHusband(e.target.value)}
            placeholder={t('পিতা / স্বামীর নাম *', 'Father / Husband Name *')}
            className="soft-input w-full px-3.5 py-2.5 text-[13.5px]"
          />
          <div className="grid grid-cols-2 gap-2.5">
            <input
              required
              value={paraVillage}
              onChange={(e) => setParaVillage(e.target.value)}
              placeholder={t('গ্রাম / পাড়া *', 'Village / Para *')}
              className="soft-input px-3.5 py-2.5 text-[13px]"
            />
            <input
              value={holdingNo}
              onChange={(e) => setHoldingNo(e.target.value)}
              placeholder={t('বাড়ি / হোল্ডিং নং', 'Holding No')}
              className="soft-input px-3.5 py-2.5 text-[13px]"
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <input
              value={benPhone}
              onChange={(e) => setBenPhone(e.target.value)}
              placeholder={t('মোবাইল (ঐচ্ছিক)', 'Phone (Optional)')}
              className="soft-input px-3.5 py-2.5 text-[13px]"
            />
            <input
              value={nid}
              onChange={(e) => setNid(e.target.value)}
              placeholder={t('NID (ঐচ্ছিক)', 'NID (Optional)')}
              className="soft-input px-3.5 py-2.5 text-[13px]"
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <select value={category} onChange={(e) => setCategory(e.target.value)} className="soft-input px-3 py-2.5 text-[13px]">
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <select value={houseType} onChange={(e) => setHouseType(e.target.value)} className="soft-input px-3 py-2.5 text-[13px]">
              {HOUSE_TYPES.map((h) => (
                <option key={h} value={h}>
                  {h}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <select value={earnerStatus} onChange={(e) => setEarnerStatus(e.target.value)} className="soft-input px-3 py-2.5 text-[13px]">
              <option value="none">{t('উপার্জনক্ষম ব্যক্তি নেই', 'No Earner')}</option>
              <option value="irregular">{t('অনিয়মিত উপার্জন', 'Irregular Earner')}</option>
              <option value="day_laborer">{t('দিনমজুর', 'Day Laborer')}</option>
              <option value="regular">{t('নিয়মিত আয়', 'Regular Income')}</option>
            </select>
            <select value={landStatus} onChange={(e) => setLandStatus(e.target.value)} className="soft-input px-3 py-2.5 text-[13px]">
              <option value="landless">{t('সম্পূর্ণ ভূমিহীন', 'Landless')}</option>
              <option value="homestead_only">{t('শুধু ভিটেমাটি', 'Homestead Only')}</option>
              <option value="small_farm">{t('অল্প জমি আছে', 'Small Land')}</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <input
              type="number"
              min={1}
              max={25}
              value={familyMembers}
              onChange={(e) => setFamilyMembers(Number(e.target.value))}
              placeholder={t('পরিবারের সদস্য', 'Family Members')}
              className="soft-input px-3.5 py-2.5 text-[13px]"
            />
            <input
              type="number"
              min={0}
              value={monthlyIncome || ''}
              onChange={(e) => setMonthlyIncome(Number(e.target.value))}
              placeholder={t('মাসিক আয় (টাকা)', 'Monthly Income')}
              className="soft-input px-3.5 py-2.5 text-[13px]"
            />
          </div>
        </div>

        {/* Govt Aid Status */}
        <div className="space-y-2 pt-1">
          <label className="block text-[12px] font-semibold text-[#14161F]">
            {t('সরকারি সহায়তার অবস্থা', 'Government Aid History')}
          </label>
          <select
            value={govtAidStatus}
            onChange={(e) => setGovtAidStatus(e.target.value as GovtAidStatus)}
            className="soft-input w-full px-3 py-2.5 text-[13px]"
          >
            <option value="never">{t('কখনো কোনো সরকারি সহায়তা পাননি', 'Never received government aid')}</option>
            <option value="transferred">{t('আগে পেতেন — পরে অন্য নামে ট্রান্সফার/বাদ', 'Previously received — transferred / dropped')}</option>
            <option value="stopped">{t('আগে পেতেন — বর্তমানে বন্ধ', 'Previously received — stopped')}</option>
            <option value="receiving">{t('বর্তমানে সরকারি ভাতা/কার্ড পাচ্ছেন', 'Currently receiving aid')}</option>
          </select>
          {govtAidStatus !== 'never' && (
            <div className="grid grid-cols-2 gap-2">
              <input
                value={govtAidProgram}
                onChange={(e) => setGovtAidProgram(e.target.value)}
                placeholder={t('ভাতা/কার্ডের নাম', 'Program name')}
                className="soft-input px-3 py-2 text-[12.5px]"
              />
              <input
                value={govtAidDetail}
                onChange={(e) => setGovtAidDetail(e.target.value)}
                placeholder={t('সংক্ষিপ্ত বিবরণ', 'Details')}
                className="soft-input px-3 py-2 text-[12.5px]"
              />
            </div>
          )}
        </div>

        <textarea
          rows={2}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder={t('অতিরিক্ত মন্তব্য (ঐচ্ছিক)', 'Additional notes (optional)')}
          className="soft-input w-full px-3.5 py-2.5 text-[13px]"
        />

        <label className="btn-ghost-pill flex items-center justify-center gap-2 py-2.5 px-4 text-[12.5px] cursor-pointer">
          {housePhotoBase64 ? (
            <>
              <CheckCircle2 className="h-4 w-4 text-[#1F7A54]" />
              {t('বাড়ির লাইভ ছবি যুক্ত হয়েছে', 'Live House Photo Attached')}
            </>
          ) : (
            <>
              <Camera className="h-4 w-4 text-[#14161F]" />
              {t('লাইভ ক্যামেরা ছবি তুলুন', 'Capture Live House Photo')}
            </>
          )}
          <input type="file" accept="image/*" capture="environment" onChange={handleHousePhoto} className="hidden" />
        </label>

        <label className="flex items-start gap-2.5 text-[12px] text-[#4A4D5A] cursor-pointer">
          <input
            type="checkbox"
            checked={declaration}
            onChange={(e) => setDeclaration(e.target.checked)}
            className="mt-0.5 accent-[#14161F]"
          />
          <span>{t('আমি সরেজমিনে বাড়িতে উপস্থিত হয়ে নিরপেক্ষভাবে তথ্য সংগ্রহ করেছি।', 'I visited the household in person and verified impartially.')}</span>
        </label>

        <button
          type="submit"
          disabled={submitting}
          className="btn-ink-pill w-full py-3 text-[13.5px] flex items-center justify-center gap-2"
        >
          {submitting ? t('সংরক্ষণ হচ্ছে...', 'Saving...') : t('তথ্য সাবমিট করুন', 'Submit Record')}
          <ArrowRight className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}
