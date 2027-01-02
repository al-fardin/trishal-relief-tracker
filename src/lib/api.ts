import type {
  ActivePasswordReset,
  Area,
  AuditLog,
  AuthUser,
  Beneficiary,
  DashboardStats,
  EmailGrant,
  FieldSession,
  LocationPoint,
  PublicReportResponse,
  Worker,
  WorkspaceSummary
} from '../types';

const TOKEN_KEY = 'trishal_auth_token_v2';
const ACTIVE_WS_KEY = 'trishal_super_workspace_v2';

export function getAuthToken(): string {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function setAuthToken(token: string) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export function getActiveWorkspaceOverride(): string {
  return localStorage.getItem(ACTIVE_WS_KEY) || '';
}

export function setActiveWorkspaceOverride(wsId: string) {
  if (wsId) localStorage.setItem(ACTIVE_WS_KEY, wsId);
  else localStorage.removeItem(ACTIVE_WS_KEY);
}

async function apiFetch<T>(url: string, options?: RequestInit): Promise<T> {
  const token = getAuthToken();
  const wsOverride = getActiveWorkspaceOverride();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options?.headers as Record<string, string>) || {})
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (wsOverride) headers['x-workspace-id'] = wsOverride;

  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data as T;
}

export const api = {
  // --- Auth ---
  login: (email: string, password: string) =>
    apiFetch<{ token: string; user: AuthUser; activeSession: FieldSession | null }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password })
    }),
  register: (payload: {
    name: string;
    email: string;
    password: string;
    phone?: string;
    recovery_answer?: string;
  }) =>
    apiFetch<{ token: string; user: AuthUser; activeSession: FieldSession | null }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  me: () =>
    apiFetch<{ user: AuthUser; active_workspace_id: string | null; activeSession: FieldSession | null }>('/api/auth/me'),
  forgotPassword: (email: string) =>
    apiFetch<{ ok: boolean; email_sent: boolean; has_recovery: boolean; message_bn: string; message_en: string }>(
      '/api/auth/forgot-password',
      { method: 'POST', body: JSON.stringify({ email }) }
    ),
  resetPassword: (payload: { email: string; code?: string; recovery_answer?: string; new_password: string }) =>
    apiFetch<{ ok: boolean; message_bn: string; message_en: string }>('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  // --- Super Admin ONLY (fardintanvir286@gmail.com) ---
  getSuperOverview: () =>
    apiFetch<{
      super_admin_email: string;
      workspaces: WorkspaceSummary[];
      admin_grants: EmailGrant[];
      active_resets: ActivePasswordReset[];
    }>('/api/super/overview'),
  grantAdminAccess: (payload: { email: string; workspace_name?: string; note?: string }) =>
    apiFetch<{ workspace: WorkspaceSummary; grant: EmailGrant; account_exists: boolean }>('/api/super/admins', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  revokeAdminAccess: (grantId: string) =>
    apiFetch<{ ok: boolean }>(`/api/super/admins/${grantId}`, { method: 'DELETE' }),

  // --- Workspace Team Management (Admin -> Sub-Admins & Workers; Sub-Admin -> Workers only) ---
  getWorkspaceMembers: () =>
    apiFetch<{
      workspace: WorkspaceSummary;
      can_manage_sub_admins: boolean;
      sub_admins: EmailGrant[];
      workers: EmailGrant[];
      active_resets: ActivePasswordReset[];
    }>('/api/workspace/members'),
  grantWorkspaceMember: (payload: {
    email: string;
    role: 'sub_admin' | 'worker';
    assigned_area_id?: string;
    assigned_ward_no?: number;
    note?: string;
  }) =>
    apiFetch<{ grant: EmailGrant; account_exists: boolean }>('/api/workspace/members', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  revokeWorkspaceMember: (grantId: string) =>
    apiFetch<{ ok: boolean }>(`/api/workspace/members/${grantId}`, { method: 'DELETE' }),

  // --- Areas & Operations ---
  getAreas: () => apiFetch<{ center: { lat: number; lng: number }; areas: Area[] }>('/api/areas'),
  updateAreaWards: (id: string, wards: number) =>
    apiFetch<{ area: Area }>(`/api/areas/${id}`, { method: 'PATCH', body: JSON.stringify({ wards }) }),
  getStats: () => apiFetch<DashboardStats>('/api/stats'),
  getWorkers: () => apiFetch<{ workers: Worker[] }>('/api/workers'),
  getSessions: (params?: { worker_id?: string; area_id?: string }) => {
    const qs = new URLSearchParams();
    if (params?.worker_id) qs.set('worker_id', params.worker_id);
    if (params?.area_id) qs.set('area_id', params.area_id);
    const s = qs.toString();
    return apiFetch<{ sessions: FieldSession[] }>(`/api/sessions${s ? `?${s}` : ''}`);
  },
  startSession: (payload: {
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
  },
  exportCsvUrl: (params?: Record<string, string>) => {
    const qs = new URLSearchParams({ ...(params || {}), token: getAuthToken() });
    const ws = getActiveWorkspaceOverride();
    if (ws) qs.set('workspace_id', ws);
    return `/api/export/csv?${qs.toString()}`;
  }
};

export function createRealtimeSocket(onEvent: (event: { type: string; payload: any; timestamp: string }) => void) {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const qs = new URLSearchParams({ token: getAuthToken() });
  const wsOverride = getActiveWorkspaceOverride();
  if (wsOverride) qs.set('workspace_id', wsOverride);
  const wsUrl = `${protocol}//${window.location.host}/ws?${qs.toString()}`;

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
