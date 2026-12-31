export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function formatDistance(meters: number | null | undefined): string {
  if (meters == null || Number.isNaN(meters)) return '—';
  if (meters < 1000) return `${Math.round(meters)} মিটার`;
  return `${(meters / 1000).toFixed(2)} কি.মি.`;
}

export function formatTimeBn(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('bn-BD', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      day: '2-digit',
      month: 'short'
    });
  } catch {
    return iso;
  }
}

export interface WatermarkMeta {
  lat: number;
  lng: number;
  accuracy: number;
  workerName: string;
  areaLabel: string;
  label: string;
}

/**
 * Burns permanent GPS coordinates, timestamp, accuracy, and area watermark onto a captured video frame.
 */
export function captureWatermarkedFrame(video: HTMLVideoElement, meta: WatermarkMeta): string {
  const width = video.videoWidth || 640;
  const height = video.videoHeight || 480;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(video, 0, 0, width, height);
  drawWatermarkOverlay(ctx, width, height, meta);
  return canvas.toDataURL('image/jpeg', 0.82);
}

/**
 * Fallback live-geo proof canvas for desktop/local testing when no physical camera is attached.
 */
export function generateDemoHouseProofPhoto(meta: WatermarkMeta, houseType: string, para: string): string {
  const width = 640;
  const height = 420;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  // Sky & rural ground gradient
  const sky = ctx.createLinearGradient(0, 0, 0, height * 0.65);
  sky.addColorStop(0, '#0f4c5c');
  sky.addColorStop(1, '#38a3a5');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = '#1e3a2f';
  ctx.fillRect(0, height * 0.62, width, height * 0.38);

  // Simple tin-roof rural house silhouette
  ctx.fillStyle = '#cbd5e1';
  ctx.fillRect(180, 170, 280, 125);
  ctx.fillStyle = '#475569';
  ctx.beginPath();
  ctx.moveTo(150, 175);
  ctx.lineTo(320, 105);
  ctx.lineTo(490, 175);
  ctx.closePath();
  ctx.fill();

  // Door & windows
  ctx.fillStyle = '#334155';
  ctx.fillRect(295, 220, 50, 75);
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(215, 205, 48, 40);
  ctx.fillRect(377, 205, 48, 40);

  // Top badge
  ctx.fillStyle = 'rgba(10, 10, 10, 0.88)';
  ctx.fillRect(16, 16, 330, 52);
  ctx.fillStyle = '#E86A17';
  ctx.font = 'bold 14px sans-serif';
  ctx.fillText(`GEO PROOF · ${meta.label}`, 28, 37);
  ctx.fillStyle = '#f2f2f2';
  ctx.font = '12px sans-serif';
  ctx.fillText(`${houseType} · ${para || 'Trishal'}`, 28, 56);

  drawWatermarkOverlay(ctx, width, height, meta);
  return canvas.toDataURL('image/jpeg', 0.85);
}

function drawWatermarkOverlay(ctx: CanvasRenderingContext2D, width: number, height: number, meta: WatermarkMeta) {
  const barHeight = 76;
  ctx.fillStyle = 'rgba(10, 10, 10, 0.88)';
  ctx.fillRect(0, height - barHeight, width, barHeight);

  ctx.fillStyle = '#E86A17';
  ctx.fillRect(0, height - barHeight, 4, barHeight);

  const nowStr = new Date().toLocaleString('en-GB', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 15px monospace';
  ctx.fillText(
    `GPS: ${meta.lat.toFixed(6)}, ${meta.lng.toFixed(6)}  (±${Math.round(meta.accuracy)}m)`,
    18,
    height - 54
  );

  ctx.fillStyle = '#94a3b8';
  ctx.font = '13px sans-serif';
  ctx.fillText(`TIME: ${nowStr}   |   AREA: ${meta.areaLabel}`, 18, height - 32);
  ctx.fillText(`COLLECTOR: ${meta.workerName}   |   TRISHAL RELIEF VERIFIED`, 18, height - 12);
}
