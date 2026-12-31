import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { LocateFixed, Pause, Play, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatTimeBn } from '../lib/geo';
import { useLang } from '../lib/i18n';
import type { Area, Beneficiary, FieldSession, LocationPoint, Worker } from '../types';

interface AdminMapProps {
  areas: Area[];
  workers: Worker[];
  beneficiaries: Beneficiary[];
  selectedAreaId: string;
  selectedBeneficiary: Beneficiary | null;
  onSelectBeneficiary: (b: Beneficiary) => void;
  pathwaySession: FieldSession | null;
  pathwayPoints: LocationPoint[];
  zoomTarget: { lat: number; lng: number; zoom: number; ts: number } | null;
}

const PIN_STYLES: Record<string, { bg: string; fg: string; glyph: string }> = {
  approved: { bg: '#FFFFFF', fg: '#0A0A0A', glyph: '✓' },
  pending: { bg: '#D4D4D4', fg: '#0A0A0A', glyph: '·' },
  flagged: { bg: '#E86A17', fg: '#FFFFFF', glyph: '!' },
  rejected: { bg: '#525252', fg: '#FFFFFF', glyph: '×' }
};

export function AdminMap({
  areas,
  workers,
  beneficiaries,
  selectedAreaId,
  selectedBeneficiary,
  onSelectBeneficiary,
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

  const [mapStyle, setMapStyle] = useState<'hybrid' | 'roads' | 'satellite'>('hybrid');
  const [replayIndex, setReplayIndex] = useState<number | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [24.5778, 90.3948],
      zoom: 16,
      zoomControl: true,
      attributionControl: false,
      maxZoom: 23
    });

    markersLayerRef.current = L.layerGroup().addTo(map);
    pathwayLayerRef.current = L.layerGroup().addTo(map);
    geofenceLayerRef.current = L.layerGroup().addTo(map);

    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Crystal-Clear HD Real Maps (Google Hybrid / Roads / Pure Satellite, localized to BN or EN!)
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

  // Geofence circle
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
        color: '#FFFFFF',
        weight: 1.2,
        opacity: 0.55,
        dashArray: '6 6',
        fillColor: '#FFFFFF',
        fillOpacity: 0.03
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

  // Pathway Polyline
  useEffect(() => {
    const layer = pathwayLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    if (pathwayPoints.length === 0) return;

    const visiblePoints = replayIndex !== null ? pathwayPoints.slice(0, replayIndex + 1) : pathwayPoints;
    const latlngs: L.LatLngExpression[] = visiblePoints.map((p) => [p.lat, p.lng]);

    if (latlngs.length >= 2) {
      L.polyline(latlngs, { color: '#0A0A0A', weight: 6, opacity: 0.85 }).addTo(layer);
      L.polyline(latlngs, { color: '#E86A17', weight: 3.5, opacity: 1 }).addTo(layer);
    }

    visiblePoints.forEach((pt, idx) => {
      const isStart = idx === 0;
      const isEnd = idx === visiblePoints.length - 1;
      const isSuspicious = Boolean(pt.is_mock_suspected);

      L.circleMarker([pt.lat, pt.lng], {
        radius: isStart || isEnd ? 6 : 3.5,
        color: '#0A0A0A',
        weight: 1.5,
        fillColor: isSuspicious ? '#DC2626' : isStart ? '#FFFFFF' : '#E86A17',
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
        color: '#E86A17',
        weight: 1.5,
        dashArray: '4 4',
        fillColor: '#E86A17',
        fillOpacity: 0.14
      }).addTo(layer);

      L.marker([pathwaySession.home_lat, pathwaySession.home_lng], {
        icon: L.divIcon({
          className: '',
          html: `<div class="home-anchor-pin">H</div>`,
          iconSize: [22, 22],
          iconAnchor: [11, 11]
        })
      })
        .bindTooltip(`${t('নিজ বাসা', 'Home')} · ${pathwaySession.home_label || pathwaySession.worker_name}`)
        .addTo(layer);
    }
  }, [pathwayPoints, pathwaySession, replayIndex, lang]);

  // Pins & Live Workers
  useEffect(() => {
    const layer = markersLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    beneficiaries.forEach((b) => {
      const style = PIN_STYLES[b.verification_status] || PIN_STYLES.pending;
      const isSelected = selectedBeneficiary?.id === b.id;

      const marker = L.marker([b.lat, b.lng], {
        zIndexOffset: isSelected ? 900 : 300,
        icon: L.divIcon({
          className: '',
          html: `<div class="editorial-pin" style="background:${style.bg};${
            isSelected ? 'transform:rotate(45deg) scale(1.28);border-color:#E86A17;' : ''
          }"><span class="editorial-pin-inner" style="color:${style.fg}">${style.glyph}</span></div>`,
          iconSize: [22, 22],
          iconAnchor: [11, 11]
        })
      });

      const aObj = areas.find((a) => a.id === b.area_id);
      marker.bindTooltip(
        `<div style="font-size:11px">
          <strong>${b.full_name}</strong><br/>
          ${areaName(aObj, b.area_name_bn, b.area_name_en)} · ${wardLabel(b.ward_no)} · ${b.trust_score}%
        </div>`,
        { direction: 'top', offset: [0, -14] }
      );

      marker.on('click', () => onSelectBeneficiary(b));
      marker.addTo(layer);

      if (isSelected) {
        L.circle([b.lat, b.lng], {
          radius: Math.max(6, b.accuracy || 10),
          color: '#E86A17',
          weight: 1.5,
          fillColor: '#E86A17',
          fillOpacity: 0.16
        }).addTo(layer);
      }
    });

    workers.forEach((w) => {
      if (w.last_lat == null || w.last_lng == null) return;
      const isLive = Boolean(w.active_session_id);
      const aObj = areas.find((a) => a.id === w.assigned_area_id);

      const marker = L.marker([w.last_lat, w.last_lng], {
        zIndexOffset: isLive ? 1000 : 200,
        icon: L.divIcon({
          className: '',
          html: isLive
            ? `<div class="live-dot"><div class="live-dot-core"></div></div>`
            : `<div style="width:14px;height:14px;border-radius:9999px;background:#262626;border:2px solid #A3A3A3"></div>`,
          iconSize: [18, 18],
          iconAnchor: [9, 9]
        })
      });

      marker.bindTooltip(
        `<div style="font-size:11px">
          <strong>${w.name}</strong> ${isLive ? '<span style="color:#E86A17">LIVE</span>' : ''}<br/>
          ${areaName(aObj, w.area_name_bn, w.area_name_en)} · ${wardLabel(w.assigned_ward_no)}
        </div>`,
        { direction: 'top' }
      );
      marker.addTo(layer);
    });
  }, [beneficiaries, workers, areas, selectedBeneficiary, onSelectBeneficiary, lang]);

  return (
    <div className="relative h-full w-full overflow-hidden border border-white/15 bg-[#0D0D0D]">
      <div ref={containerRef} className="h-full w-full z-0" />

      {/* Crisp 3-Way HD Map Switcher */}
      <div className="absolute top-2.5 right-2.5 z-[400] flex items-center gap-1">
        <div className="flex border border-white/25 bg-[#0A0A0A]/92">
          <button
            onClick={() => setMapStyle('hybrid')}
            className={`px-2 py-1 text-[11px] transition ${
              mapStyle === 'hybrid' ? 'bg-white text-black font-semibold' : 'text-white/80 hover:text-white'
            }`}
          >
            {t('হাইব্রিড', 'Hybrid')}
          </button>
          <button
            onClick={() => setMapStyle('roads')}
            className={`px-2 py-1 text-[11px] transition ${
              mapStyle === 'roads' ? 'bg-white text-black font-semibold' : 'text-white/80 hover:text-white'
            }`}
          >
            {t('রোড', 'Roads')}
          </button>
          <button
            onClick={() => setMapStyle('satellite')}
            className={`px-2 py-1 text-[11px] transition ${
              mapStyle === 'satellite' ? 'bg-white text-black font-semibold' : 'text-white/80 hover:text-white'
            }`}
          >
            {t('ছাদ', 'Sat')}
          </button>
        </div>
        <button
          onClick={() => mapRef.current?.flyTo([24.5778, 90.3948], 15, { duration: 0.6 })}
          className="border border-white/25 bg-[#0A0A0A]/92 p-1.5 text-white hover:border-[#E86A17]"
          title={t('ত্রিশাল কেন্দ্র', 'Trishal Center')}
        >
          <LocateFixed className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Minimal Legend */}
      <div className="absolute bottom-2.5 left-2.5 z-[400] hidden sm:flex items-center gap-3 border border-white/15 bg-[#0A0A0A]/90 px-2.5 py-1.5 text-[10px] text-white/85">
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-[#E86A17]" /> {t('লাইভ / পাথওয়ে', 'Live / Path')}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 bg-white" /> {t('অনুমোদিত', 'Approved')}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 border border-[#E86A17] bg-[#0A0A0A]" /> {t('নিজ বাসা', 'Home')}
        </span>
      </div>

      {/* Pathway Replay */}
      {pathwaySession && pathwayPoints.length >= 2 && (
        <div className="absolute bottom-2.5 right-2.5 left-2.5 sm:left-auto sm:w-80 z-[400] bracket-card bg-[#0A0A0A]/95 p-2.5">
          <div className="flex items-center justify-between text-[11px] mb-1.5">
            <span className="text-white truncate">{pathwaySession.worker_name}</span>
            <span className="font-num text-[#E86A17]">{formatDist(pathwaySession.total_distance_m)}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                if (replayIndex === null || replayIndex >= pathwayPoints.length - 1) setReplayIndex(0);
                setIsPlaying((p) => !p);
              }}
              className="btn-white flex items-center gap-1 px-2.5 py-1 text-[11px]"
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
              className="flex-1 accent-[#E86A17]"
            />
            <button
              onClick={() => {
                setIsPlaying(false);
                setReplayIndex(null);
              }}
              className="border border-white/20 p-1 text-white/80 hover:border-[#E86A17]"
            >
              <RotateCcw className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
