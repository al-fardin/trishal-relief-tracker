-- Trishal Upazila Relief Survey & Real-Time Pathway Tracking System
-- PostgreSQL / Supabase Production Schema

CREATE TABLE IF NOT EXISTS areas (
  id TEXT PRIMARY KEY,
  name_bn TEXT NOT NULL,
  name_en TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('pourashava', 'union')),
  wards INTEGER NOT NULL DEFAULT 9,
  center_lat DOUBLE PRECISION NOT NULL,
  center_lng DOUBLE PRECISION NOT NULL,
  radius_m INTEGER NOT NULL DEFAULT 4000
);

CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_email TEXT NOT NULL,
  created_by_email TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  recovery_hash TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  home_lat DOUBLE PRECISION,
  home_lng DOUBLE PRECISION,
  home_label TEXT DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  last_lat DOUBLE PRECISION,
  last_lng DOUBLE PRECISION,
  last_accuracy DOUBLE PRECISION,
  last_seen_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS email_grants (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('super_admin', 'admin', 'sub_admin', 'worker')),
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  assigned_area_id TEXT REFERENCES areas(id),
  assigned_ward_no INTEGER DEFAULT 1,
  granted_by_email TEXT NOT NULL,
  note TEXT DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS password_resets (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  code TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS workers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT DEFAULT '',
  phone TEXT NOT NULL UNIQUE,
  pin TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'worker',
  workspace_id TEXT NOT NULL DEFAULT 'ws-master',
  assigned_area_id TEXT REFERENCES areas(id),
  assigned_ward_no INTEGER,
  home_lat DOUBLE PRECISION,
  home_lng DOUBLE PRECISION,
  home_label TEXT DEFAULT '',
  admin_status TEXT NOT NULL DEFAULT 'approved' CHECK (admin_status IN ('approved', 'pending', 'rejected')),
  request_note TEXT DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  last_lat DOUBLE PRECISION,
  last_lng DOUBLE PRECISION,
  last_accuracy DOUBLE PRECISION,
  last_seen_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS field_sessions (
  id TEXT PRIMARY KEY,
  worker_id TEXT NOT NULL REFERENCES workers(id),
  area_id TEXT NOT NULL REFERENCES areas(id),
  ward_no INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  total_distance_m DOUBLE PRECISION NOT NULL DEFAULT 0,
  points_count INTEGER NOT NULL DEFAULT 0,
  submissions_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS location_points (
  id BIGSERIAL PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES field_sessions(id),
  worker_id TEXT NOT NULL REFERENCES workers(id),
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  accuracy DOUBLE PRECISION DEFAULT 12,
  speed DOUBLE PRECISION DEFAULT 0,
  heading DOUBLE PRECISION DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'gps',
  is_mock_suspected INTEGER NOT NULL DEFAULT 0,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_loc_session ON location_points(session_id, recorded_at);
CREATE INDEX IF NOT EXISTS idx_loc_worker ON location_points(worker_id, recorded_at);

CREATE TABLE IF NOT EXISTS beneficiaries (
  id TEXT PRIMARY KEY,
  session_id TEXT REFERENCES field_sessions(id),
  worker_id TEXT NOT NULL REFERENCES workers(id),
  area_id TEXT NOT NULL REFERENCES areas(id),
  ward_no INTEGER NOT NULL,
  full_name TEXT NOT NULL,
  father_or_husband TEXT NOT NULL,
  nid TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  family_members INTEGER NOT NULL DEFAULT 4,
  monthly_income INTEGER NOT NULL DEFAULT 0,
  category TEXT NOT NULL,
  house_type TEXT NOT NULL,
  earner_status TEXT NOT NULL DEFAULT 'day_laborer',
  land_status TEXT NOT NULL DEFAULT 'homestead_only',
  govt_aid_status TEXT NOT NULL DEFAULT 'never',
  govt_aid_program TEXT DEFAULT '',
  govt_aid_detail TEXT DEFAULT '',
  priority_score INTEGER NOT NULL DEFAULT 60,
  priority_tier TEXT NOT NULL DEFAULT 'high',
  para_village TEXT NOT NULL,
  holding_no TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  accuracy DOUBLE PRECISION NOT NULL DEFAULT 12,
  dwell_seconds INTEGER NOT NULL DEFAULT 0,
  form_fill_seconds INTEGER NOT NULL DEFAULT 0,
  steps_since_last_entry INTEGER DEFAULT 0,
  photo_lat DOUBLE PRECISION,
  photo_lng DOUBLE PRECISION,
  photo_captured_at TIMESTAMPTZ,
  photo_submit_distance_m INTEGER,
  collector_declaration INTEGER NOT NULL DEFAULT 1,
  device_info TEXT DEFAULT '',
  approach_distance_m INTEGER NOT NULL DEFAULT 0,
  distance_from_area_center_m INTEGER NOT NULL DEFAULT 0,
  within_assigned_area INTEGER NOT NULL DEFAULT 1,
  distance_from_worker_home_m INTEGER,
  near_worker_home INTEGER NOT NULL DEFAULT 0,
  nearby_submissions_count INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'gps',
  house_photo_path TEXT,
  beneficiary_photo_path TEXT,
  trust_score INTEGER NOT NULL DEFAULT 100,
  fraud_flags JSONB NOT NULL DEFAULT '[]'::jsonb,
  verification_status TEXT NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending', 'approved', 'flagged', 'rejected')),
  peer_verified INTEGER NOT NULL DEFAULT 0,
  peer_verified_by TEXT DEFAULT '',
  peer_verified_at TIMESTAMPTZ,
  peer_note TEXT DEFAULT '',
  admin_note TEXT DEFAULT '',
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ben_area ON beneficiaries(area_id, ward_no);
CREATE INDEX IF NOT EXISTS idx_ben_worker ON beneficiaries(worker_id, created_at);
CREATE INDEX IF NOT EXISTS idx_ben_status ON beneficiaries(verification_status);

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY,
  action TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  target_id TEXT DEFAULT '',
  summary_bn TEXT NOT NULL,
  meta_json JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Seed Trishal Upazila: 1 Pourashava + 12 Union Parishads
INSERT INTO areas (id, name_bn, name_en, type, wards, center_lat, center_lng, radius_m) VALUES
  ('trishal-pourashava', 'ত্রিশাল পৌরসভা', 'Trishal Pourashava', 'pourashava', 9, 24.5778, 90.3948, 2600),
  ('dhanikhola', 'ধানীখোলা ইউনিয়ন', 'Dhanikhola Union', 'union', 9, 24.6383, 90.3631, 4200),
  ('bailar', 'বৈলর ইউনিয়ন', 'Bailar Union', 'union', 9, 24.6305, 90.3848, 4000),
  ('kanthal', 'কাঁঠাল ইউনিয়ন', 'Kanthal Union', 'union', 9, 24.6145, 90.4220, 4000),
  ('kanihari', 'কানিহারী ইউনিয়ন', 'Kanihari Union', 'union', 9, 24.6018, 90.4815, 4500),
  ('rampur', 'রামপুর ইউনিয়ন', 'Rampur Union', 'union', 9, 24.5855, 90.4290, 4200),
  ('trishal-union', 'ত্রিশাল ইউনিয়ন', 'Trishal Union', 'union', 9, 24.5670, 90.3710, 4200),
  ('harirampur', 'হরিরামপুর ইউনিয়ন', 'Harirampur Union', 'union', 9, 24.5440, 90.4150, 4200),
  ('sakhua', 'সাখুয়া ইউনিয়ন', 'Sakhua Union', 'union', 9, 24.5250, 90.3690, 4200),
  ('balipara', 'বালিপাড়া ইউনিয়ন', 'Balipara Union', 'union', 9, 24.5534, 90.5036, 4500),
  ('mathbari', 'মঠবাড়ী ইউনিয়ন', 'Mathbari Union', 'union', 9, 24.5130, 90.4520, 4300),
  ('mokshapur', 'মোক্ষপুর ইউনিয়ন', 'Mokshapur Union', 'union', 9, 24.4960, 90.3420, 4500),
  ('amirabari', 'আমিরাবাড়ী ইউনিয়ন', 'Amirabari Union', 'union', 9, 24.4769, 90.4266, 4500)
ON CONFLICT (id) DO NOTHING;

-- Ensure Master Workspace for Super Admin
INSERT INTO workspaces (id, name, owner_email, created_by_email) VALUES
  ('ws-master', 'ত্রিশাল মাস্টার ওয়ার্কস্পেস', 'fardintanvir286@gmail.com', 'fardintanvir286@gmail.com')
ON CONFLICT (id) DO NOTHING;

-- Seed initial Trishal demo accounts
INSERT INTO workers (id, name, phone, pin, role, assigned_area_id, assigned_ward_no, home_lat, home_lng, home_label) VALUES
  ('admin-trishal', 'কমিউনিটি অ্যাডমিন (ত্রিশাল)', '01700000000', '1234', 'admin', 'trishal-pourashava', 1, 24.5778, 90.3948, 'ত্রিশাল সদর'),
  ('wrk-kamrul', 'কামরুল হাসান', '01711000001', '1234', 'worker', 'trishal-pourashava', 3, 24.5762, 90.3921, 'কামরুলের নিজ বাসা (দরীরামপুর)'),
  ('wrk-nasrin', 'নাসরিন আক্তার', '01711000002', '1234', 'worker', 'dhanikhola', 4, 24.6365, 90.3612, 'নাসরিনের নিজ বাসা (ধানীখোলা বাজার)'),
  ('wrk-rafiq', 'রফিকুল ইসলাম', '01711000003', '1234', 'worker', 'bailar', 2, 24.6290, 90.3832, 'রফিকুলের নিজ বাসা (বৈলর)')
ON CONFLICT (id) DO NOTHING;
