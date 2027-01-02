import { haversineMeters } from './geo';

export type TravelMode = 'driving' | 'foot' | 'bike';

export interface RouteStep {
  instruction: string;
  distance_m: number;
}

export interface NavigationRoute {
  mode: TravelMode;
  coordinates: Array<[number, number]>; // [lat, lng]
  distance_m: number;
  duration_s: number;
  isFallback: boolean;
  steps: RouteStep[];
}

/**
 * Fetches real road/walkway/bike route via public OSRM routing servers (OpenStreetMap road network).
 * Falls back cleanly to a straight-line path + estimated ETA if routing server is unreachable.
 */
export async function fetchNavigationRoute(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
  mode: TravelMode
): Promise<NavigationRoute> {
  // Public OSRM profiles: routed-car, routed-foot, routed-bike (openstreetmap.de has dedicated car/foot/bike!)
  const endpoints: Record<TravelMode, string[]> = {
    driving: [
      `https://routing.openstreetmap.de/routed-car/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&steps=true`,
      `https://router.project-osrm.org/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&steps=true`
    ],
    foot: [
      `https://routing.openstreetmap.de/routed-foot/route/v1/foot/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&steps=true`,
      `https://router.project-osrm.org/route/v1/foot/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&steps=true`
    ],
    bike: [
      `https://routing.openstreetmap.de/routed-bike/route/v1/bicycle/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&steps=true`,
      `https://router.project-osrm.org/route/v1/cycling/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&steps=true`
    ]
  };

  for (const url of endpoints[mode]) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(7000) });
      if (!res.ok) continue;
      const data = await res.json();
      const route = data?.routes?.[0];
      const coords = route?.geometry?.coordinates;
      if (Array.isArray(coords) && coords.length >= 2) {
        const latlngs: Array<[number, number]> = coords.map((c: [number, number]) => [c[1], c[0]]);
        const rawSteps = route?.legs?.[0]?.steps || [];
        const steps: RouteStep[] = rawSteps.slice(0, 6).map((s: any) => ({
          instruction: [s.maneuver?.type, s.maneuver?.modifier, s.name].filter(Boolean).join(' · '),
          distance_m: Math.round(s.distance || 0)
        }));
        return {
          mode,
          coordinates: latlngs,
          distance_m: Math.round(route.distance || haversineMeters(from.lat, from.lng, to.lat, to.lng)),
          duration_s: Math.round(route.duration || 60),
          isFallback: false,
          steps
        };
      }
    } catch {
      // try next endpoint
    }
  }

  // Graceful fallback if offline/blocked
  const dist = haversineMeters(from.lat, from.lng, to.lat, to.lng);
  const speedMs = mode === 'driving' ? 8.5 : mode === 'bike' ? 4.2 : 1.3;
  return {
    mode,
    coordinates: [
      [from.lat, from.lng],
      [to.lat, to.lng]
    ],
    distance_m: Math.round(dist),
    duration_s: Math.max(30, Math.round(dist / speedMs)),
    isFallback: true,
    steps: []
  };
}

export function formatEta(seconds: number, lang: 'bn' | 'en'): string {
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 60) {
    return lang === 'bn' ? `${mins} মিনিট` : `${mins} min`;
  }
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return lang === 'bn' ? `${hrs} ঘ. ${rem} মি.` : `${hrs}h ${rem}m`;
}
