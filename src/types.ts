export type AppRole = 'super_admin' | 'admin' | 'sub_admin' | 'worker' | 'unassigned';

export interface UserPermissions {
  can_manage_admins: boolean;
  can_manage_sub_admins: boolean;
  can_manage_workers: boolean;
  can_view_admin_panel: boolean;
  can_submit_field_data: boolean;
}

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: AppRole;
  workspace_id: string | null;
  workspace_name: string | null;
  assigned_area_id: string;
  assigned_ward_no: number;
  area_name_bn: string;
  area_name_en: string;
  area_center_lat: number;
  area_center_lng: number;
  last_lat: number | null;
  last_lng: number | null;
  has_recovery?: boolean;
  permissions: UserPermissions;
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  owner_email: string;
  created_by_email: string;
  is_active: number;
  created_at: string;
  sub_admins_count: number;
  workers_count: number;
  beneficiaries_count: number;
  active_sessions_count: number;
}

export interface EmailGrant {
  id: string;
  email: string;
  role: 'super_admin' | 'admin' | 'sub_admin' | 'worker';
  workspace_id: string;
  workspace_name?: string;
  assigned_area_id?: string;
  assigned_ward_no?: number;
  area_name_bn?: string;
  area_name_en?: string;
  granted_by_email: string;
  note: string;
  is_active: number;
  created_at: string;
  user_id?: string | null;
  account_name?: string | null;
  account_phone?: string | null;
  account_created_at?: string | null;
  total_submissions?: number;
  total_walked_m?: number;
}

export interface ActivePasswordReset {
  id: string;
  email: string;
  code: string;
  expires_at: string;
  created_at: string;
}

export interface Area {
  id: string;
  name_bn: string;
  name_en: string;
  type: 'pourashava' | 'union';
  wards: number;
  center_lat: number;
  center_lng: number;
  radius_m: number;
  total_beneficiaries?: number;
  approved_count?: number;
  flagged_count?: number;
  workers_count?: number;
  sample_roads?: Array<{ lat: number; lng: number; label: string }>;
}

export interface Worker {
  id: string;
  name: string;
  email?: string;
  phone: string;
  role: string;
  workspace_id?: string;
  assigned_area_id: string;
  assigned_ward_no: number;
  area_name_bn?: string;
  area_name_en?: string;
  area_center_lat?: number;
  area_center_lng?: number;
  area_radius_m?: number;
  home_lat: number | null;
  home_lng: number | null;
  home_label?: string;
  is_active: number;
  last_lat: number | null;
  last_lng: number | null;
  last_accuracy: number | null;
  last_seen_at: string | null;
  active_session_id?: string | null;
  total_submissions?: number;
  flagged_submissions?: number;
  total_walked_m?: number;
}

export interface FieldSession {
  id: string;
  worker_id: string;
  worker_name?: string;
  area_id: string;
  area_name_bn?: string;
  ward_no: number;
  status: 'active' | 'ended';
  started_at: string;
  ended_at: string | null;
  total_distance_m: number;
  points_count: number;
  submissions_count: number;
  home_lat?: number | null;
  home_lng?: number | null;
  home_label?: string;
  area_center_lat?: number;
  area_center_lng?: number;
  area_radius_m?: number;
}

export interface LocationPoint {
  id?: number;
  session_id: string;
  worker_id: string;
  lat: number;
  lng: number;
  accuracy: number;
  speed?: number;
  heading?: number;
  source: 'gps' | 'simulated';
  is_mock_suspected?: number;
  recorded_at: string;
}

export interface FraudFlag {
  code: string;
  severity: 'high' | 'medium' | 'low' | 'info';
  title_bn: string;
  detail_bn: string;
}

export type GovtAidStatus = 'never' | 'receiving' | 'stopped' | 'transferred' | 'unknown';

export interface Beneficiary {
  id: string;
  session_id: string | null;
  worker_id: string;
  worker_name?: string;
  worker_phone?: string;
  worker_home_lat?: number | null;
  worker_home_lng?: number | null;
  worker_home_label?: string | null;
  area_id: string;
  area_name_bn?: string;
  area_name_en?: string;
  ward_no: number;
  full_name: string;
  father_or_husband: string;
  nid: string;
  phone: string;
  family_members: number;
  monthly_income: number;
  category: string;
  house_type: string;
  earner_status: string;
  land_status: string;
  govt_aid_status: GovtAidStatus;
  govt_aid_program: string;
  govt_aid_detail: string;
  priority_score: number;
  priority_tier: 'critical' | 'high' | 'moderate';
  para_village: string;
  holding_no: string;
  notes: string;
  lat: number;
  lng: number;
  accuracy: number;
  dwell_seconds: number;
  form_fill_seconds: number;
  steps_since_last_entry: number;
  photo_lat?: number | null;
  photo_lng?: number | null;
  photo_captured_at?: string | null;
  photo_submit_distance_m?: number | null;
  collector_declaration: number;
  device_info?: string;
  approach_distance_m: number;
  distance_from_area_center_m: number;
  within_assigned_area: number;
  distance_from_worker_home_m: number | null;
  near_worker_home: number;
  nearby_submissions_count: number;
  source: 'gps' | 'simulated';
  house_photo_path: string | null;
  beneficiary_photo_path: string | null;
  trust_score: number;
  fraud_flags: FraudFlag[];
  verification_status: 'pending' | 'approved' | 'flagged' | 'rejected';
  peer_verified: number;
  peer_verified_by?: string;
  peer_verified_at?: string | null;
  peer_note?: string;
  admin_note: string;
  verified_at: string | null;
  created_at: string;
}

export interface AuditLog {
  id: number;
  action: string;
  actor_name: string;
  target_id: string;
  summary_bn: string;
  created_at: string;
}

export interface PublicReportEntry {
  id: string;
  full_name: string;
  father_or_husband: string;
  nid_masked: string;
  phone_masked: string;
  area_name_bn: string;
  ward_no: number;
  para_village: string;
  category: string;
  house_type: string;
  govt_aid_status: GovtAidStatus;
  govt_aid_program: string;
  govt_aid_detail: string;
  priority_score: number;
  priority_tier: 'critical' | 'high' | 'moderate';
  trust_score: number;
  verification_status: string;
  peer_verified: number;
  peer_verified_by?: string;
  house_photo_path: string | null;
  worker_name: string;
  created_at: string;
}

export interface PublicReportResponse {
  generated_at: string;
  summary: {
    total_eligible: number;
    critical_count: number;
    never_received_govt_aid: number;
    stopped_or_transferred_aid: number;
    peer_verified_count: number;
    avg_trust_score: number;
  };
  entries: PublicReportEntry[];
}

export interface DashboardStats {
  total_beneficiaries: number;
  approved: number;
  pending: number;
  flagged: number;
  rejected: number;
  critical_eligible: number;
  aid_deprived_count: number;
  avg_trust_score: number;
  active_workers: number;
  total_distance_m: number;
  total_sessions: number;
}
