import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { TRISHAL_AREAS } from './trishal-data.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DATA_DIR = path.join(__dirname, '..', 'data');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
export const DB_PATH = path.join(DATA_DIR, 'trishal.db');

fs.mkdirSync(UPLOADS_DIR, { recursive: true });

function ensureColumn(db, table, columnDef) {
  const colName = columnDef.split(' ')[0];
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(colName)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${columnDef};`);
  }
}

export function initDatabase(dbFilePath = DB_PATH) {
  const db = new DatabaseSync(dbFilePath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS areas (
      id TEXT PRIMARY KEY,
      name_bn TEXT NOT NULL,
      name_en TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('pourashava', 'union')),
      wards INTEGER NOT NULL DEFAULT 9,
      center_lat REAL NOT NULL,
      center_lng REAL NOT NULL,
      radius_m INTEGER NOT NULL DEFAULT 4000
    );

    CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      owner_email TEXT NOT NULL,
      created_by_email TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      recovery_hash TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      home_lat REAL,
      home_lng REAL,
      home_label TEXT DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      last_lat REAL,
      last_lng REAL,
      last_accuracy REAL,
      last_seen_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS email_grants (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL CHECK(role IN ('super_admin', 'admin', 'sub_admin', 'worker')),
      workspace_id TEXT NOT NULL REFERENCES workspaces(id),
      assigned_area_id TEXT REFERENCES areas(id),
      assigned_ward_no INTEGER DEFAULT 1,
      granted_by_email TEXT NOT NULL,
      note TEXT DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS password_resets (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      code TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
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
      home_lat REAL,
      home_lng REAL,
      home_label TEXT,
      admin_status TEXT NOT NULL DEFAULT 'approved',
      request_note TEXT DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      last_lat REAL,
      last_lng REAL,
      last_accuracy REAL,
      last_seen_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS field_sessions (
      id TEXT PRIMARY KEY,
      worker_id TEXT NOT NULL REFERENCES workers(id),
      area_id TEXT NOT NULL REFERENCES areas(id),
      ward_no INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'ended')),
      started_at TEXT NOT NULL DEFAULT (datetime('now')),
      ended_at TEXT,
      total_distance_m REAL NOT NULL DEFAULT 0,
      points_count INTEGER NOT NULL DEFAULT 0,
      submissions_count INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS location_points (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL REFERENCES field_sessions(id),
      worker_id TEXT NOT NULL REFERENCES workers(id),
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      accuracy REAL DEFAULT 12,
      speed REAL DEFAULT 0,
      heading REAL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'gps',
      is_mock_suspected INTEGER NOT NULL DEFAULT 0,
      recorded_at TEXT NOT NULL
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
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      accuracy REAL NOT NULL DEFAULT 12,
      dwell_seconds INTEGER NOT NULL DEFAULT 0,
      form_fill_seconds INTEGER NOT NULL DEFAULT 0,
      steps_since_last_entry INTEGER DEFAULT 0,
      photo_lat REAL,
      photo_lng REAL,
      photo_captured_at TEXT,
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
      fraud_flags TEXT NOT NULL DEFAULT '[]',
      verification_status TEXT NOT NULL DEFAULT 'pending' CHECK(verification_status IN ('pending', 'approved', 'flagged', 'rejected')),
      peer_verified INTEGER NOT NULL DEFAULT 0,
      peer_verified_by TEXT DEFAULT '',
      peer_verified_at TEXT,
      peer_note TEXT DEFAULT '',
      admin_note TEXT DEFAULT '',
      verified_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_ben_area ON beneficiaries(area_id, ward_no);
    CREATE INDEX IF NOT EXISTS idx_ben_worker ON beneficiaries(worker_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_ben_status ON beneficiaries(verification_status);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      target_id TEXT DEFAULT '',
      summary_bn TEXT NOT NULL,
      meta_json TEXT DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // Safe migrations for existing SQLite databases created before v2
  const migrations = [
    "earner_status TEXT NOT NULL DEFAULT 'day_laborer'",
    "land_status TEXT NOT NULL DEFAULT 'homestead_only'",
    "govt_aid_status TEXT NOT NULL DEFAULT 'never'",
    "govt_aid_program TEXT DEFAULT ''",
    "govt_aid_detail TEXT DEFAULT ''",
    'priority_score INTEGER NOT NULL DEFAULT 60',
    "priority_tier TEXT NOT NULL DEFAULT 'high'",
    'form_fill_seconds INTEGER NOT NULL DEFAULT 0',
    'steps_since_last_entry INTEGER DEFAULT 0',
    'photo_lat REAL',
    'photo_lng REAL',
    'photo_captured_at TEXT',
    'photo_submit_distance_m INTEGER',
    'collector_declaration INTEGER NOT NULL DEFAULT 1',
    "device_info TEXT DEFAULT ''",
    'peer_verified INTEGER NOT NULL DEFAULT 0',
    "peer_verified_by TEXT DEFAULT ''",
    'peer_verified_at TEXT',
    "peer_note TEXT DEFAULT ''"
  ];
  for (const colDef of migrations) {
    ensureColumn(db, 'beneficiaries', colDef);
  }
  ensureColumn(db, 'workers', "admin_status TEXT NOT NULL DEFAULT 'approved'");
  ensureColumn(db, 'workers', "request_note TEXT DEFAULT ''");
  ensureColumn(db, 'workers', "email TEXT DEFAULT ''");
  ensureColumn(db, 'workers', "workspace_id TEXT NOT NULL DEFAULT 'ws-master'");
  ensureColumn(db, 'field_sessions', "workspace_id TEXT NOT NULL DEFAULT 'ws-master'");
  ensureColumn(db, 'beneficiaries', "workspace_id TEXT NOT NULL DEFAULT 'ws-master'");
  ensureColumn(db, 'audit_logs', "workspace_id TEXT NOT NULL DEFAULT 'ws-master'");

  // Ensure Master Workspace for Super Admin (fardintanvir286@gmail.com)
  db.prepare(`
    INSERT OR IGNORE INTO workspaces (id, name, owner_email, created_by_email)
    VALUES ('ws-master', 'ত্রিশাল মাস্টার ওয়ার্কস্পেস', 'fardintanvir286@gmail.com', 'fardintanvir286@gmail.com')
  `).run();

  // Seed Trishal areas
  const insertArea = db.prepare(`
    INSERT OR IGNORE INTO areas (id, name_bn, name_en, type, wards, center_lat, center_lng, radius_m)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const a of TRISHAL_AREAS) {
    insertArea.run(a.id, a.name_bn, a.name_en, a.type, a.wards, a.center_lat, a.center_lng, a.radius_m);
  }

  // Seed demo admin + 3 Trishal field workers if table empty
  const workerCount = db.prepare('SELECT COUNT(*) as c FROM workers').get().c;
  if (workerCount === 0) {
    const insertWorker = db.prepare(`
      INSERT INTO workers (id, name, phone, pin, role, assigned_area_id, assigned_ward_no, home_lat, home_lng, home_label)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertWorker.run(
      'admin-trishal',
      'কমিউনিটি অ্যাডমিন (ত্রিশাল)',
      '01700000000',
      '1234',
      'admin',
      'trishal-pourashava',
      1,
      24.5778,
      90.3948,
      'ত্রিশাল সদর'
    );

    insertWorker.run(
      'wrk-kamrul',
      'কামরুল হাসান',
      '01711000001',
      '1234',
      'worker',
      'trishal-pourashava',
      3,
      24.5762,
      90.3921,
      'কামরুলের নিজ বাসা (দরীরামপুর)'
    );

    insertWorker.run(
      'wrk-nasrin',
      'নাসরিন আক্তার',
      '01711000002',
      '1234',
      'worker',
      'dhanikhola',
      4,
      24.6365,
      90.3612,
      'নাসরিনের নিজ বাসা (ধানীখোলা বাজার)'
    );

    insertWorker.run(
      'wrk-rafiq',
      'রফিকুল ইসলাম',
      '01711000003',
      '1234',
      'worker',
      'bailar',
      2,
      24.6290,
      90.3832,
      'রফিকুলের নিজ বাসা (বৈলর)'
    );

    const seedSessionId = 'ses-demo-pourashava-01';
    const now = Date.now();
    const t = (minsAgo) => new Date(now - minsAgo * 60_000).toISOString();

    db.prepare(`
      INSERT INTO field_sessions (id, worker_id, area_id, ward_no, status, started_at, ended_at, total_distance_m, points_count, submissions_count)
      VALUES (?, ?, ?, ?, 'ended', ?, ?, ?, ?, ?)
    `).run(seedSessionId, 'wrk-kamrul', 'trishal-pourashava', 3, t(55), t(15), 425, 10, 3);

    const demoPath = [
      [24.5771, 90.3934, 55],
      [24.5774, 90.3937, 52],
      [24.5777, 90.3940, 49],
      [24.5780, 90.3943, 45],
      [24.57802, 90.39432, 43],
      [24.5784, 90.3948, 38],
      [24.5787, 90.3952, 33],
      [24.57872, 90.39521, 31],
      [24.5791, 90.3957, 25],
      [24.5794, 90.3961, 18]
    ];

    const insPt = db.prepare(`
      INSERT INTO location_points (session_id, worker_id, lat, lng, accuracy, speed, source, recorded_at)
      VALUES (?, ?, ?, ?, 9, 1.2, 'gps', ?)
    `);
    for (const [lat, lng, minsAgo] of demoPath) {
      insPt.run(seedSessionId, 'wrk-kamrul', lat, lng, t(minsAgo));
    }

    db.prepare(`
      UPDATE workers SET last_lat = ?, last_lng = ?, last_accuracy = 9, last_seen_at = ? WHERE id = 'wrk-kamrul'
    `).run(24.5794, 90.3961, t(18));

    const insBen = db.prepare(`
      INSERT INTO beneficiaries (
        id, session_id, worker_id, area_id, ward_no, full_name, father_or_husband, nid, phone,
        family_members, monthly_income, category, house_type, earner_status, land_status,
        govt_aid_status, govt_aid_program, govt_aid_detail, priority_score, priority_tier,
        para_village, holding_no, notes,
        lat, lng, accuracy, dwell_seconds, form_fill_seconds, steps_since_last_entry,
        photo_submit_distance_m, collector_declaration, approach_distance_m, distance_from_area_center_m,
        within_assigned_area, distance_from_worker_home_m, near_worker_home, nearby_submissions_count,
        source, trust_score, fraud_flags, verification_status, peer_verified, peer_verified_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insBen.run(
      'ben-demo-001', seedSessionId, 'wrk-kamrul', 'trishal-pourashava', 3,
      'মোছাঃ রহিমা খাতুন', 'মৃত আব্দুল করিম', '', '01722334455',
      4, 3500, 'বিধবা', 'কাঁচা ঘর', 'none', 'landless',
      'transferred', 'বিধবা ভাতা / ভিজিডি', 'আগে ভিজিডি পেতেন, গত বছর নাম কেটে অন্য প্রভাবশালী পরিবারের নামে ট্রান্সফার করা হয়েছে।',
      98, 'critical',
      'দরীরামপুর পূর্ব পাড়া', 'হোল্ডিং-৪২/ক',
      'টিনের চালার জীর্ণ কাঁচা ঘর, পরিবারের একমাত্র উপার্জনক্ষম ব্যক্তি নেই।',
      24.57801, 90.39431, 8, 95, 58, 195,
      4, 1, 165, 58, 1, 298, 0, 0,
      'gps', 95, '[]', 'approved', 1, 'নাসরিন আক্তার (ক্রস-চেক)', t(43)
    );

    insBen.run(
      'ben-demo-002', seedSessionId, 'wrk-kamrul', 'trishal-pourashava', 3,
      'মোঃ জব্বার মিয়া', 'মোঃ হাসেম আলী', '', '',
      5, 4500, 'বয়স্ক ও অসহায়', 'ঝুপড়ি / টিনশেড', 'none', 'homestead_only',
      'never', '', 'বয়স ৭০+ হলেও কখনো বয়স্ক ভাতা বা টিসিবি কার্ড পাননি।',
      93, 'critical',
      'নজরুল একাডেমি পাড়া', 'হোল্ডিং-৭৮',
      'বয়স্ক, কাজ করতে পারেন না। NID/ফোন দিতে অস্বস্তি বোধ করায় নেওয়া হয়নি।',
      24.57871, 90.39520, 10, 110, 64, 140,
      3, 1, 310, 110, 1, 412, 0, 0,
      'gps', 96, '[]', 'pending', 0, '', t(31)
    );

    insBen.run(
      'ben-demo-003', seedSessionId, 'wrk-kamrul', 'trishal-pourashava', 3,
      'মোঃ সুমন মিয়া (সন্দেহজনক টেস্ট)', 'মোঃ রশিদ মিয়া', '19916119400998877', '01944556677',
      3, 7000, 'দিনমজুর', 'আধাপাকা ঘর', 'regular', 'has_land',
      'receiving', 'টিসিবি কার্ড', 'বর্তমানে টিসিবি কার্ড পাচ্ছেন।',
      22, 'moderate',
      'দরীরামপুর মোড়', 'হোল্ডিং-১২',
      'কর্মীর নিজের বাসার কাছ থেকে এবং হাঁটা ছাড়াই দ্রুত সাবমিট হওয়ায় অটো-ফ্ল্যাগড হয়েছে।',
      24.57625, 90.39218, 14, 4, 6, 0,
      null, 1, 425, 315, 1, 10, 1, 0,
      'gps', 18,
      JSON.stringify([
        {
          code: 'NEAR_WORKER_HOME',
          severity: 'high',
          title_bn: 'কর্মীর নিজের বাসার কাছ থেকে সাবমিট',
          detail_bn: 'কর্মীর রেজিস্টার্ড বাসা থেকে মাত্র ১০ মিটার দূর থেকে এন্ট্রি দেওয়া হয়েছে।'
        },
        {
          code: 'PATHWAY_DISCONTINUITY',
          severity: 'high',
          title_bn: 'পাথওয়ের সাথে লোকেশন মিলছে না',
          detail_bn: 'সর্বশেষ রেকর্ড করা রাস্তা থেকে ৪৯০ মিটার দূরে হঠাৎ সাবমিট করা হয়েছে।'
        },
        {
          code: 'FAST_FORM_SUBMIT',
          severity: 'medium',
          title_bn: 'অস্বাভাবিক দ্রুত ফর্ম পূরণ',
          detail_bn: 'মাত্র ৬ সেকেন্ডে ফর্ম পূরণ করা হয়েছে।'
        }
      ]),
      'flagged', 0, '', t(16)
    );

    db.prepare(`
      INSERT INTO audit_logs (action, actor_name, target_id, summary_bn, created_at)
      VALUES ('SYSTEM_SEED', 'সিস্টেম', 'trishal', 'ত্রিশাল উপজেলার ১৩টি এলাকা ও নমুনা জরিপ লোড হয়েছে।', ?)
    `).run(t(55));
  } else {
    // Backfill realistic govt_aid_status & priority_score on existing seeded demo rows if they still have defaults
    db.prepare(`
      UPDATE beneficiaries
      SET govt_aid_status = 'transferred',
          govt_aid_program = 'বিধবা ভাতা / ভিজিডি',
          govt_aid_detail = 'আগে ভিজিডি পেতেন, গত বছর নাম কেটে অন্য প্রভাবশালী পরিবারের নামে ট্রান্সফার করা হয়েছে।',
          earner_status = 'none',
          land_status = 'landless',
          priority_score = 98,
          priority_tier = 'critical',
          peer_verified = 1,
          peer_verified_by = 'নাসরিন আক্তার (ক্রস-চেক)',
          form_fill_seconds = 58,
          steps_since_last_entry = 195
      WHERE id = 'ben-demo-001' AND govt_aid_detail = ''
    `).run();

    db.prepare(`
      UPDATE beneficiaries
      SET govt_aid_status = 'never',
          govt_aid_detail = 'বয়স ৭০+ হলেও কখনো বয়স্ক ভাতা বা টিসিবি কার্ড পাননি।',
          earner_status = 'none',
          land_status = 'homestead_only',
          priority_score = 93,
          priority_tier = 'critical',
          form_fill_seconds = 64,
          steps_since_last_entry = 140
      WHERE id = 'ben-demo-002' AND govt_aid_detail = ''
    `).run();
  }

  return db;
}
