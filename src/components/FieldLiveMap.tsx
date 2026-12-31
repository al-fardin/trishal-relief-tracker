import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { LocateFixed } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLang } from '../lib/i18n';

interface FieldLiveMapProps {
  currentPos: { lat: number; lng: number; accuracy: number } | null;
  trail: Array<{ lat: number; lng: number }>;
  areaCenter?: { lat: number; lng: number; radius_m?: number };
  isTracking: boolean;
}

export function FieldLiveMap({ currentPos, trail, areaCenter, isTracking }: FieldLiveMapProps) {
  const { lang, t } = useLang();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseLayerRef = useRef<L.TileLayer | null>(null);
  const overlayRef = useRef<L.LayerGroup | null>(null);
  const [style, setStyle] = useState<'hybrid' | 'roads'>('hybrid');

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const initLat = currentPos?.lat ?? areaCenter?.lat ?? 24.5778;
    const initLng = currentPos?.lng ?? areaCenter?.lng ?? 90.3948;

    const map = L.map(containerRef.current, {
      center: [initLat, initLng],
      zoom: 18,
      zoomControl: false,
      attributionControl: false,
      maxZoom: 23
    });

    overlayRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (baseLayerRef.current) map.removeLayer(baseLayerRef.current);

    const lyrs = style === 'hybrid' ? 'y' : 'm';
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
  }, [style, lang]);

  useEffect(() => {
    const layer = overlayRef.current;
    const map = mapRef.current;
    if (!layer || !map) return;
    layer.clearLayers();

    if (trail.length >= 2) {
      const latlngs = trail.map((p) => [p.lat, p.lng] as L.LatLngExpression);
      L.polyline(latlngs, { color: '#0A0A0A', weight: 6, opacity: 0.85 }).addTo(layer);
      L.polyline(latlngs, { color: '#E86A17', weight: 3.5, opacity: 1 }).addTo(layer);
    }

    if (currentPos) {
      L.circle([currentPos.lat, currentPos.lng], {
        radius: Math.max(6, currentPos.accuracy || 10),
        color: '#E86A17',
        weight: 1.2,
        fillColor: '#E86A17',
        fillOpacity: 0.16
      }).addTo(layer);

      L.marker([currentPos.lat, currentPos.lng], {
        icon: L.divIcon({
          className: '',
          html: isTracking
            ? `<div class="live-dot"><div class="live-dot-core"></div></div>`
            : `<div style="width:14px;height:14px;border-radius:9999px;background:#ffffff;border:2px solid #0a0a0a"></div>`,
          iconSize: [18, 18],
          iconAnchor: [9, 9]
        })
      }).addTo(layer);

      map.panTo([currentPos.lat, currentPos.lng], { animate: true, duration: 0.35 });
    }
  }, [currentPos, trail, isTracking]);

  return (
    <div className="relative h-56 sm:h-64 w-full border border-white/15 bg-[#0D0D0D] overflow-hidden">
      <div ref={containerRef} className="h-full w-full z-0" />

      <div className="absolute top-2 left-2 z-[400] bg-[#0A0A0A]/90 border border-white/20 px-2 py-1 text-[10px] font-num text-white flex items-center gap-2">
        <span className={`h-1.5 w-1.5 rounded-full ${isTracking ? 'bg-[#E86A17] animate-pulse' : 'bg-white/40'}`} />
        {currentPos ? (
          <span>
            {currentPos.lat.toFixed(5)}, {currentPos.lng.toFixed(5)} · ±{Math.round(currentPos.accuracy)}m
          </span>
        ) : (
          <span>{t('GPS অপেক্ষমাণ', 'Waiting GPS')}</span>
        )}
      </div>

      <div className="absolute top-2 right-2 z-[400] flex items-center gap-1">
        <div className="flex border border-white/25 bg-[#0A0A0A]/92 text-[10px]">
          <button
            type="button"
            onClick={() => setStyle('hybrid')}
            className={`px-2 py-1 ${style === 'hybrid' ? 'bg-white text-black font-semibold' : 'text-white/75'}`}
          >
            {t('হাইব্রিড', 'Hybrid')}
          </button>
          <button
            type="button"
            onClick={() => setStyle('roads')}
            className={`px-2 py-1 ${style === 'roads' ? 'bg-white text-black font-semibold' : 'text-white/75'}`}
          >
            {t('রোড', 'Roads')}
          </button>
        </div>
        {currentPos && (
          <button
            type="button"
            onClick={() => mapRef.current?.flyTo([currentPos.lat, currentPos.lng], 19, { duration: 0.5 })}
            className="bg-[#0A0A0A]/92 border border-white/25 p-1 text-white hover:border-[#E86A17]"
            aria-label={t('কেন্দ্রে আনুন', 'Recenter')}
          >
            <LocateFixed className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
