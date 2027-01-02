import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Bike, Car, ExternalLink, Footprints, LocateFixed, Navigation, Pause, Play, RotateCcw, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatTimeBn, haversineMeters } from '../lib/geo';
import { useLang } from '../lib/i18n';
import { fetchNavigationRoute, formatEta, type NavigationRoute, type TravelMode } from '../lib/routing';
import type { Area, Beneficiary, FieldSession, LocationPoint, Worker } from '../types';

interface AdminMapProps {
  areas: Area[];
  workers: Worker[];
  beneficiaries: Beneficiary[];
  selectedAreaId: string;
  selectedBeneficiary: Beneficiary | null;
  onSelectBeneficiary: (b: Beneficiary) => void;
  visitTarget: Beneficiary | null;
  onCloseVisit: () => void;
  pathwaySession: FieldSession | null;
  pathwayPoints: LocationPoint[];
  zoomTarget: { lat: number; lng: number; zoom: number; ts: number } | null;
}

function buildLocationPinHtml(status: string, selected: boolean) {
  const fill =
    status === 'approved'
      ? '#10B981'
      : status === 'flagged'
      ? '#EF4444'
      : status === 'rejected'
      ? '#64748B'
      : '#1C1C2B';
  const dot = status === 'pending' ? '#FFD52E' : '#FFFFFF';
  return `
    <div class="loc-pin-wrap ${selected ? 'selected' : ''}">
      <svg width="34" height="42" viewBox="0 0 34 42" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M17 1.5C8.44 1.5 1.5 8.44 1.5 17C1.5 28.1 17 40.5 17 40.5C17 40.5 32.5 28.1 32.5 17C32.5 8.44 25.56 1.5 17 1.5Z" fill="${fill}" stroke="#FFFFFF" stroke-width="2.4"/>
        <circle cx="17" cy="16.5" r="6" fill="${dot}"/>
      </svg>
    </div>
  `;
}

export function AdminMap({
  areas,
  workers,
  beneficiaries,
  selectedAreaId,
  selectedBeneficiary,
  onSelectBeneficiary,
  visitTarget,
  onCloseVisit,
  pathwaySession,
  pathwayPoints,
  zoomTarget
}: AdminMapProps) {
  const { lang, t, areaName, wardLabel, formatDist } = useLang();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseLayerRef = useRef<L.TileLayer | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const pathwayLayerRef = useRef<L.LayerGroup | null>(null);
  const geofenceLayerRef = useRef<L.LayerGroup | null>(null);
  const navLayerRef = useRef<L.LayerGroup | null>(null);

  const [mapStyle, setMapStyle] = useState<'hybrid' | 'roads' | 'satellite'>('hybrid');
  const [replayIndex, setReplayIndex] = useState<number | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);

  // Live Google-Maps-Style Visit Navigation State
  const [travelMode, setTravelMode] = useState<TravelMode>('driving');
  const [adminPos, setAdminPos] = useState<{ lat: number; lng: number } | null>(null);
  const [adminTrail, setAdminTrail] = useState<Array<[number, number]>>([]);
  const [navRoute, setNavRoute] = useState<NavigationRoute | null>(null);
  const [navLoading, setNavLoading] = useState(false);
  const [navGpsNote, setNavGpsNote] = useState('');
  const lastRouteOriginRef = useRef<{ lat: number; lng: number; mode: TravelMode; targetId: string } | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [24.5778, 90.3948],
      zoom: 16,
      zoomControl: true,
      attributionControl: false,
      maxZoom: 23
    });

    geofenceLayerRef.current = L.layerGroup().addTo(map);
    pathwayLayerRef.current = L.layerGroup().addTo(map);
    navLayerRef.current = L.layerGroup().addTo(map);
    markersLayerRef.current = L.layerGroup().addTo(map);

    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Crisp HD Google Map Tiles (z=21 native, scale=2, no black screen up to 23x!)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (baseLayerRef.current) map.removeLayer(baseLayerRef.current);

    const lyrs = mapStyle === 'hybrid' ? 'y' : mapStyle === 'roads' ? 'm' : 's';
    const hl = lang === 'bn' ? 'bn' : 'en';

    baseLayerRef.current = L.tileLayer(
      `https://mt{s}.google.com/vt/lyrs=${lyrs}&hl=${hl}&scale=2&x={x}&y={y}&z={z}`,
      {
        subdomains: ['0', '1', '2', '3'],
        maxNativeZoom: 21,
        maxZoom: 23,
        keepBuffer: 4
      }
    ).addTo(map);
  }, [mapStyle, lang]);

  useEffect(() => {
    if (!zoomTarget || !mapRef.current) return;
    mapRef.current.flyTo([zoomTarget.lat, zoomTarget.lng], zoomTarget.zoom, { duration: 0.65 });
  }, [zoomTarget]);

  // --- VISIT MODE: LIVE ADMIN GPS WATCHER ---
  useEffect(() => {
    if (!visitTarget) {
      setNavRoute(null);
      setAdminTrail([]);
      setNavGpsNote('');
      lastRouteOriginRef.current = null;
      return;
    }

    let watchId: number | null = null;
    const fallbackStart = {
      lat: visitTarget.lat - 0.0045,
      lng: visitTarget.lng - 0.0032
    };

    if (!navigator.geolocation) {
      setAdminPos(fallbackStart);
      setAdminTrail([[fallbackStart.lat, fallbackStart.lng]]);
      setNavGpsNote(t('ব্রাউজারে GPS নেই — ডেমো অবস্থান ব্যবহৃত হচ্ছে', 'No GPS — using demo origin'));
      return;
    }

    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const next = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setNavGpsNote('');
        setAdminPos(next);
        setAdminTrail((prev) => {
          if (prev.length === 0) return [[next.lat, next.lng]];
          const last = prev[prev.length - 1];
          if (haversineMeters(last[0], last[1], next.lat, next.lng) >= 5) {
            return [...prev, [next.lat, next.lng]];
          }
          return prev;
        });
      },
      () => {
        setAdminPos((curr) => curr || fallbackStart);
        setAdminTrail((prev) => (prev.length ? prev : [[fallbackStart.lat, fallbackStart.lng]]));
        setNavGpsNote(t('GPS পারমিশন নেই — ত্রিশাল কেন্দ্র থেকে রুট দেখানো হচ্ছে', 'GPS off — routing from Trishal center'));
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 }
    );

    return () => {
      if (watchId !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchId);
      }
    };
  }, [visitTarget?.id, lang]);

  // --- VISIT MODE: FETCH REAL ROAD / WALKWAY / BIKE ROUTE WHENEVER ADMIN MOVES OR CHANGES MODE ---
  useEffect(() => {
    if (!visitTarget || !adminPos) return;

    const prev = lastRouteOriginRef.current;
    if (
      prev &&
      prev.mode === travelMode &&
      prev.targetId === visitTarget.id &&
      haversineMeters(prev.lat, prev.lng, adminPos.lat, adminPos.lng) < 12
    ) {
      return;
    }

    lastRouteOriginRef.current = {
      lat: adminPos.lat,
      lng: adminPos.lng,
      mode: travelMode,
      targetId: visitTarget.id
    };

    let cancelled = false;
    setNavLoading(true);
    fetchNavigationRoute(adminPos, { lat: visitTarget.lat, lng: visitTarget.lng }, travelMode)
      .then((route) => {
        if (cancelled) return;
        setNavRoute(route);
        setNavLoading(false);
        // Fit route nicely on first load for this target/mode
        if (!prev || prev.targetId !== visitTarget.id) {
          const bounds = L.latLngBounds(route.coordinates.map(([la, ln]) => [la, ln] as [number, number]));
          mapRef.current?.fitBounds(bounds, { padding: [64, 64], maxZoom: 18 });
        }
      })
      .catch(() => {
        if (!cancelled) setNavLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [visitTarget, adminPos, travelMode]);

  // Draw Google-Maps-Style Active Navigation Layer
  useEffect(() => {
    const layer = navLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (!visitTarget) return;

    // 1. Admin's covered live pathway trail (behind admin)
    if (adminTrail.length >= 2) {
      L.polyline(adminTrail, { color: '#1C1C2B', weight: 6, opacity: 0.7 }).addTo(layer);
      L.polyline(adminTrail, { color: '#FFD52E', weight: 3.5, opacity: 1 }).addTo(layer);
    }

    // 2. Remaining Google-Maps-Style Route ahead (Driving = solid blue, Walking = dotted blue walkway!)
    if (navRoute && navRoute.coordinates.length >= 2) {
      const isWalk = navRoute.mode === 'foot';
      L.polyline(navRoute.coordinates, {
        color: '#FFFFFF',
        weight: isWalk ? 7 : 9,
        opacity: 0.92
      }).addTo(layer);

      L.polyline(navRoute.coordinates, {
        color: '#2563EB',
        weight: isWalk ? 4.5 : 5.5,
        opacity: 0.98,
        dashArray: isWalk ? '2 10' : navRoute.mode === 'bike' ? '10 6' : undefined,
        lineCap: 'round'
      }).addTo(layer);
    }

    // 3. Admin's Live Blue Navigation Dot
    if (adminPos) {
      L.marker([adminPos.lat, adminPos.lng], {
        zIndexOffset: 1200,
        icon: L.divIcon({
          className: '',
          html: `<div class="admin-nav-dot"><div class="admin-nav-core"></div></div>`,
          iconSize: [22, 22],
          iconAnchor: [11, 11]
        })
      })
        .bindTooltip(t('আপনার বর্তমান অবস্থান', 'Your Current Location'), { direction: 'top' })
        .addTo(layer);
    }
  }, [visitTarget, navRoute, adminPos, adminTrail, lang]);

  // Step-along-route simulator button for desktop testing of progressive navigation
  const simulateAdvanceAlongRoute = () => {
    if (!navRoute || navRoute.coordinates.length < 2) return;
    // Jump ~25% further along the route geometry so the user sees Google-Maps-style progressive pathway!
    const nextIdx = Math.min(navRoute.coordinates.length - 1, Math.max(1, Math.floor(navRoute.coordinates.length * 0.25)));
    const [nextLat, nextLng] = navRoute.coordinates[nextIdx];
    const steppedSegment = navRoute.coordinates.slice(0, nextIdx + 1);
    setAdminTrail((prev) => [...prev, ...steppedSegment]);
    setAdminPos({ lat: nextLat, lng: nextLng });
    mapRef.current?.panTo([nextLat, nextLng], { animate: true, duration: 0.45 });
  };

  // Area Geofence
  useEffect(() => {
    const layer = geofenceLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    const targetArea =
      selectedAreaId !== 'all'
        ? areas.find((a) => a.id === selectedAreaId)
        : pathwaySession
        ? areas.find((a) => a.id === pathwaySession.area_id)
        : null;

    if (targetArea) {
      L.circle([targetArea.center_lat, targetArea.center_lng], {
        radius: targetArea.radius_m,
        color: '#1C1C2B',
        weight: 1.5,
        opacity: 0.45,
        dashArray: '8 6',
        fillColor: '#FFD52E',
        fillOpacity: 0.06
      })
        .bindTooltip(`${areaName(targetArea)} · ${formatDist(targetArea.radius_m)}`)
        .addTo(layer);
    }
  }, [areas, selectedAreaId, pathwaySession, lang]);

  useEffect(() => {
    setReplayIndex(null);
    setIsPlaying(false);
  }, [pathwaySession?.id, pathwayPoints.length]);

  useEffect(() => {
    if (!isPlaying || pathwayPoints.length < 2) return;
    const timer = window.setInterval(() => {
      setReplayIndex((prev) => {
        const next = prev === null ? 1 : prev + 1;
        if (next >= pathwayPoints.length) {
          setIsPlaying(false);
          return pathwayPoints.length - 1;
        }
        return next;
      });
    }, 600);
    return () => clearInterval(timer);
  }, [isPlaying, pathwayPoints.length]);

  // Worker Walked Pathway Polyline
  useEffect(() => {
    const layer = pathwayLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (pathwayPoints.length === 0) return;

    const visiblePoints = replayIndex !== null ? pathwayPoints.slice(0, replayIndex + 1) : pathwayPoints;
    const latlngs: L.LatLngExpression[] = visiblePoints.map((p) => [p.lat, p.lng]);

    if (latlngs.length >= 2) {
      L.polyline(latlngs, { color: '#1C1C2B', weight: 6, opacity: 0.85 }).addTo(layer);
      L.polyline(latlngs, { color: '#FFD52E', weight: 3.2, opacity: 1 }).addTo(layer);
    }

    visiblePoints.forEach((pt, idx) => {
      const isStart = idx === 0;
      const isEnd = idx === visiblePoints.length - 1;
      const isSuspicious = Boolean(pt.is_mock_suspected);

      L.circleMarker([pt.lat, pt.lng], {
        radius: isStart || isEnd ? 6 : 3.5,
        color: '#1C1C2B',
        weight: 1.8,
        fillColor: isSuspicious ? '#EF4444' : isStart ? '#FFFFFF' : '#FFD52E',
        fillOpacity: 1
      })
        .bindTooltip(
          `<div style="font-size:11px">
            <strong>${isStart ? t('শুরু', 'Start') : isEnd ? t('শেষ', 'End') : `#${idx + 1}`}</strong> · ${formatTimeBn(
            pt.recorded_at
          )}<br/>
            ±${Math.round(pt.accuracy || 10)}m
          </div>`,
          { direction: 'top' }
        )
        .addTo(layer);
    });

    if (pathwaySession?.home_lat && pathwaySession?.home_lng) {
      L.circle([pathwaySession.home_lat, pathwaySession.home_lng], {
        radius: 45,
        color: '#EF4444',
        weight: 1.5,
        dashArray: '4 4',
        fillColor: '#EF4444',
        fillOpacity: 0.12
      }).addTo(layer);

      L.marker([pathwaySession.home_lat, pathwaySession.home_lng], {
        icon: L.divIcon({
          className: '',
          html: `<div class="home-anchor-pin">H</div>`,
          iconSize: [28, 28],
          iconAnchor: [14, 14]
        })
      })
        .bindTooltip(`${t('কর্মীর নিজ বাসা', 'Worker Home')} · ${pathwaySession.home_label || pathwaySession.worker_name}`)
        .addTo(layer);
    }
  }, [pathwayPoints, pathwaySession, replayIndex, lang]);

  // Beautiful Teardrop Submission Location Pins & Live Worker Markers
  useEffect(() => {
    const layer = markersLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    beneficiaries.forEach((b) => {
      const isSelected = selectedBeneficiary?.id === b.id || visitTarget?.id === b.id;

      const marker = L.marker([b.lat, b.lng], {
        zIndexOffset: isSelected ? 950 : 400,
        icon: L.divIcon({
          className: '',
          html: buildLocationPinHtml(b.verification_status, isSelected),
          iconSize: [36, 44],
          iconAnchor: [18, 42]
        })
      });

      const aObj = areas.find((a) => a.id === b.area_id);
      marker.bindTooltip(
        `<div style="font-size:11px">
          <strong>${b.full_name}</strong><br/>
          ${areaName(aObj, b.area_name_bn, b.area_name_en)} · ${wardLabel(b.ward_no)} · ${b.trust_score}%
        </div>`,
        { direction: 'top', offset: [0, -38] }
      );

      marker.on('click', () => onSelectBeneficiary(b));
      marker.addTo(layer);

      if (isSelected) {
        L.circle([b.lat, b.lng], {
          radius: Math.max(6, b.accuracy || 10),
          color: '#1C1C2B',
          weight: 1.5,
          fillColor: '#FFD52E',
          fillOpacity: 0.2
        }).addTo(layer);
      }
    });

    workers.forEach((w) => {
      if (w.last_lat == null || w.last_lng == null) return;
      const isLive = Boolean(w.active_session_id);
      const aObj = areas.find((a) => a.id === w.assigned_area_id);

      const marker = L.marker([w.last_lat, w.last_lng], {
        zIndexOffset: isLive ? 1050 : 250,
        icon: L.divIcon({
          className: '',
          html: isLive
            ? `<div class="worker-live-dot"><div class="worker-live-core"></div></div>`
            : `<div style="width:14px;height:14px;border-radius:9999px;background:#8A8D9F;border:2.5px solid #FFFFFF"></div>`,
          iconSize: [20, 20],
          iconAnchor: [10, 10]
        })
      });

      marker.bindTooltip(
        `<div style="font-size:11px">
          <strong>${w.name}</strong> ${isLive ? '<span style="color:#FFD52E">● LIVE</span>' : ''}<br/>
          ${areaName(aObj, w.area_name_bn, w.area_name_en)} · ${wardLabel(w.assigned_ward_no)}
        </div>`,
        { direction: 'top' }
      );
      marker.addTo(layer);
    });
  }, [beneficiaries, workers, areas, selectedBeneficiary, visitTarget, onSelectBeneficiary, lang]);

  const remainingDist =
    visitTarget && adminPos ? haversineMeters(adminPos.lat, adminPos.lng, visitTarget.lat, visitTarget.lng) : null;
  const arrived = remainingDist !== null && remainingDist <= 25;

  return (
    <div className="relative h-full w-full overflow-hidden rounded-[24px] bg-[#DFE4EC] shadow-soft">
      <div ref={containerRef} className="h-full w-full z-0" />

      {/* Top-Right Crisp Floating Map Layer Pill */}
      <div className="absolute top-3 right-3 z-[400] flex items-center gap-1.5">
        <div className="flex rounded-full bg-white/95 p-1 shadow-soft backdrop-blur">
          {(
            [
              ['hybrid', t('হাইব্রিড', 'Hybrid')],
              ['roads', t('রোড', 'Roads')],
              ['satellite', t('ছাদ', 'Sat')]
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setMapStyle(id)}
              className={`rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                mapStyle === id ? 'bg-[#1C1C2B] text-white shadow' : 'text-[#6B6E80] hover:text-[#1C1C2B]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          onClick={() => mapRef.current?.flyTo([24.5778, 90.3948], 15, { duration: 0.6 })}
          className="flex h-9 w-9 items-center justify-center rounded-full bg-white/95 text-[#1C1C2B] shadow-soft hover:bg-[#1C1C2B] hover:text-[#FFD52E] transition"
          title={t('ত্রিশাল কেন্দ্র', 'Trishal Center')}
        >
          <LocateFixed className="h-4 w-4" />
        </button>
      </div>

      {/* LIVE GOOGLE-MAPS-STYLE VISIT NAVIGATION HUD */}
      {visitTarget && (
        <div className="absolute bottom-3 left-3 right-3 sm:top-14 sm:bottom-auto sm:left-14 sm:right-auto sm:w-[370px] z-[450] soft-card p-3 space-y-2 border border-[#1C1C2B]/10">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="ink-icon-tile h-9 w-9 shrink-0">
                <Navigation className="h-4 w-4 text-[#FFD52E]" />
              </div>
              <div className="min-w-0">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#2563EB]">
                  {arrived ? t('আপনি গন্তব্যে পৌঁছেছেন ✓', 'Arrived at Location ✓') : t('লাইভ ভিজিট নেভিগেশন', 'Live Visit Route')}
                </div>
                <div className="text-sm font-bold text-[#1C1C2B] truncate">{visitTarget.full_name}</div>
                <div className="text-[11px] text-[#8A8D9F] truncate">
                  {visitTarget.para_village} · {wardLabel(visitTarget.ward_no)}
                </div>
              </div>
            </div>
            <button
              onClick={onCloseVisit}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#EEF0F5] text-[#1C1C2B] hover:bg-[#1C1C2B] hover:text-white transition"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Google-Maps-Style Travel Mode Pills: Car/Bus | Walking | Bike */}
          <div className="grid grid-cols-3 gap-1.5 rounded-full bg-[#EEF0F5] p-1">
            {(
              [
                ['driving', t('গাড়ি / বাস', 'Car / Bus'), Car],
                ['foot', t('হেঁটে', 'Walk'), Footprints],
                ['bike', t('বাইক', 'Bike'), Bike]
              ] as const
            ).map(([m, label, Icon]) => (
              <button
                key={m}
                onClick={() => setTravelMode(m)}
                className={`flex items-center justify-center gap-1 whitespace-nowrap rounded-full py-1.5 text-[11px] font-semibold transition ${
                  travelMode === m ? 'bg-[#1C1C2B] text-white shadow' : 'text-[#6B6E80] hover:text-[#1C1C2B]'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" /> {label}
              </button>
            ))}
          </div>

          {/* Live Distance & ETA */}
          <div className="flex items-center justify-between gap-2 rounded-2xl bg-[#F4F6FA] px-3 py-2 text-xs">
            <div className="min-w-0">
              <div className="text-[10px] text-[#8A8D9F]">{t('বাকি দূরত্ব ও সময়', 'Distance & ETA')}</div>
              <div className="font-num text-xs sm:text-sm font-bold text-[#1C1C2B] truncate">
                {navLoading
                  ? t('রুট হিসাব হচ্ছে...', 'Calculating route...')
                  : navRoute
                  ? `${formatDist(navRoute.distance_m)} · ${formatEta(navRoute.duration_s, lang)}`
                  : '—'}
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {!arrived && (
                <button
                  type="button"
                  onClick={simulateAdvanceAlongRoute}
                  className="whitespace-nowrap rounded-full bg-[#FFD52E] px-2.5 py-1 text-[10px] font-bold text-[#1C1C2B] hover:bg-[#f2c410]"
                  title={t('রাস্তা ধরে এগোনোর টেস্ট', 'Step along route')}
                >
                  {t('এগোন →', 'Move →')}
                </button>
              )}
              <a
                href={`https://www.google.com/maps/dir/?api=1&destination=${visitTarget.lat},${visitTarget.lng}&travelmode=${
                  travelMode === 'foot' ? 'walking' : travelMode === 'bike' ? 'bicycling' : 'driving'
                }`}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-1 whitespace-nowrap rounded-full bg-[#1C1C2B] px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-[#2B2B40]"
              >
                Google <ExternalLink className="h-3 w-3 shrink-0" />
              </a>
            </div>
          </div>

          {navGpsNote && <div className="text-[10px] text-[#8A8D9F] truncate">{navGpsNote}</div>}
        </div>
      )}

      {/* Minimal Floating Legend */}
      <div className="absolute bottom-3 left-3 z-[400] hidden sm:flex items-center gap-3 rounded-full bg-white/95 px-3.5 py-1.5 text-[11px] font-medium text-[#1C1C2B] shadow-soft">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#FFD52E] ring-2 ring-[#1C1C2B]" /> {t('লাইভ কর্মী', 'Live')}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#10B981]" /> {t('অনুমোদিত', 'Approved')}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#EF4444]" /> {t('ফ্ল্যাগ', 'Flagged')}
        </span>
      </div>

      {/* Compact Pathway Replay Card */}
      {!visitTarget && pathwaySession && pathwayPoints.length >= 2 && (
        <div className="absolute bottom-3 right-3 left-3 sm:left-auto sm:w-80 z-[400] soft-card p-3">
          <div className="flex items-center justify-between text-xs mb-2">
            <span className="font-bold text-[#1C1C2B] truncate">{pathwaySession.worker_name}</span>
            <span className="font-num font-bold text-[#1C1C2B] bg-[#FFD52E] px-2 py-0.5 rounded-full text-[10px]">
              {formatDist(pathwaySession.total_distance_m)}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                if (replayIndex === null || replayIndex >= pathwayPoints.length - 1) setReplayIndex(0);
                setIsPlaying((p) => !p);
              }}
              className="btn-ink-pill flex items-center gap-1 px-3 py-1 text-[11px]"
            >
              {isPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              {isPlaying ? t('থামান', 'Pause') : t('রিপ্লে', 'Replay')}
            </button>
            <input
              type="range"
              min={0}
              max={pathwayPoints.length - 1}
              value={replayIndex ?? pathwayPoints.length - 1}
              onChange={(e) => {
                setIsPlaying(false);
                setReplayIndex(Number(e.target.value));
              }}
              className="flex-1 accent-[#1C1C2B]"
            />
            <button
              onClick={() => {
                setIsPlaying(false);
                setReplayIndex(null);
              }}
              className="flex h-7 w-7 items-center justify-center rounded-full bg-[#EEF0F5] text-[#1C1C2B] hover:bg-[#1C1C2B] hover:text-white transition"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
