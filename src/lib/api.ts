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

async function apiFetch<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options?.headers || {}) },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data as T;
}

export const api = {
  getAreas: () => apiFetch<{ center: { lat: number; lng: number }; areas: Area[] }>('/api/areas'),
  updateAreaWards: (id: string, wards: number) =>
    apiFetch<{ area: Area }>(`/api/areas/${id}`, { method: 'PATCH', body: JSON.stringify({ wards }) }),
  getStats: () => apiFetch<DashboardStats>('/api/stats'),
  getWorkers: () => apiFetch<{ workers: Worker[] }>('/api/workers'),
  createWorker: (payload: Record<string, unknown>) =>
    apiFetch<{ worker: Worker }>('/api/workers', { method: 'POST', body: JSON.stringify(payload) }),
  updateWorker: (id: string, payload: Record<string, unknown>) =>
    apiFetch<{ worker: Worker }>(`/api/workers/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  login: (phone: string, pin: string) =>
    apiFetch<{ user: Worker; activeSession: FieldSession | null; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ phone, pin })
    }),
  register: (payload: {
    name: string;
    phone: string;
    pin: string;
    role: 'worker' | 'admin';
    assigned_area_id: string;
    assigned_ward_no: number;
    invite_code?: string;
    request_note?: string;
  }) =>
    apiFetch<{
      status: 'approved' | 'pending';
      user: Worker;
      activeSession?: FieldSession | null;
      token?: string;
      message_bn?: string;
      message_en?: string;
    }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  getAdminRequests: () => apiFetch<{ pending: Worker[]; admins: Worker[] }>('/api/admin/requests'),
  decideAdminRequest: (id: string, decision: 'approved' | 'rejected') =>
    apiFetch<{ user: Worker }>(`/api/admin/requests/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ decision })
    }),
  promoteUserRole: (id: string, role: 'admin' | 'worker') =>
    apiFetch<{ user: Worker }>(`/api/admin/promote/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ role })
    }),
  getSessions: (params?: { worker_id?: string; area_id?: string }) => {
    const qs = new URLSearchParams();
    if (params?.worker_id) qs.set('worker_id', params.worker_id);
    if (params?.area_id) qs.set('area_id', params.area_id);
    const s = qs.toString();
    return apiFetch<{ sessions: FieldSession[] }>(`/api/sessions${s ? `?${s}` : ''}`);
  },
  startSession: (payload: {
    worker_id: string;
    area_id: string;
    ward_no: number;
    lat?: number;
    lng?: number;
    accuracy?: number;
    source?: string;
  }) => apiFetch<{ session: FieldSession }>('/api/sessions/start', { method: 'POST', body: JSON.stringify(payload) }),
  endSession: (id: string) =>
    apiFetch<{ session: FieldSession }>(`/api/sessions/${id}/end`, { method: 'POST' }),
  getSessionPathway: (id: string) =>
    apiFetch<{ session: FieldSession; points: LocationPoint[]; submissions: Beneficiary[] }>(
      `/api/sessions/${id}/pathway`
    ),
  sendLocations: (points: LocationPoint[]) =>
    apiFetch<{ saved: number; points: LocationPoint[] }>('/api/locations', {
      method: 'POST',
      body: JSON.stringify({ points })
    }),
  getBeneficiaries: (params?: Record<string, string>) => {
    const qs = new URLSearchParams(params || {}).toString();
    return apiFetch<{ beneficiaries: Beneficiary[] }>(`/api/beneficiaries${qs ? `?${qs}` : ''}`);
  },
  createBeneficiary: (payload: Record<string, unknown>) =>
    apiFetch<{ beneficiary: Beneficiary; evaluation: unknown }>('/api/beneficiaries', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  verifyBeneficiary: (id: string, status: string, admin_note: string) =>
    apiFetch<{ beneficiary: Beneficiary }>(`/api/beneficiaries/${id}/verify`, {
      method: 'PATCH',
      body: JSON.stringify({ status, admin_note })
    }),
  peerVerifyBeneficiary: (id: string, peer_verified: boolean, peer_verified_by: string, peer_note: string) =>
    apiFetch<{ beneficiary: Beneficiary }>(`/api/beneficiaries/${id}/peer-verify`, {
      method: 'PATCH',
      body: JSON.stringify({ peer_verified, peer_verified_by, peer_note })
    }),
  getAuditLogs: () => apiFetch<{ logs: AuditLog[] }>('/api/audit-logs'),
  getPublicReport: (params?: Record<string, string>) => {
    const qs = new URLSearchParams(params || {}).toString();
    return apiFetch<PublicReportResponse>(`/api/public-report${qs ? `?${qs}` : ''}`);
  }
};

export function createRealtimeSocket(onEvent: (event: { type: string; payload: any; timestamp: string }) => void) {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.host}/ws`;
  let ws: WebSocket | null = null;
  let closedManually = false;
  let reconnectTimer: number | null = null;

  function connect() {
    if (closedManually) return;
    ws = new WebSocket(wsUrl);
    ws.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(ev.data);
        onEvent(parsed);
      } catch {
        // ignore
      }
    };
    ws.onclose = () => {
      if (!closedManually) {
        reconnectTimer = window.setTimeout(connect, 2500);
      }
    };
    ws.onerror = () => {
      ws?.close();
    };
  }

  connect();

  return () => {
    closedManually = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    ws?.close();
  };
}
