import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import { WebSocketServer } from 'ws';
import { computePriorityScore, evaluateSubmissionTrust, haversineMeters } from './anti-fraud.js';
import { UPLOADS_DIR } from './db.js';
import { createStore } from './store.js';
import { TRISHAL_AREAS, TRISHAL_CENTER } from './trishal-data.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function maskSensitive(str) {
  if (!str || String(str).trim().length < 4) return 'দেওয়া হয়নি';
  const s = String(str).trim();
  return `${s.slice(0, 3)}${'*'.repeat(Math.max(3, s.length - 5))}${s.slice(-2)}`;
}

function parseFlags(val) {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val || '[]');
    } catch {
      return [];
    }
  }
  return [];
}

function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

export async function createAppServer({ dbPath, databaseUrl = process.env.DATABASE_URL, port = 4500 } = {}) {
  const store = await createStore({ dbPath, databaseUrl });
  const app = express();
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  app.use(cors());
  app.use(express.json({ limit: '15mb' }));
  app.use('/uploads', express.static(UPLOADS_DIR));

  const clients = new Set();
  wss.on('connection', (ws) => {
    clients.add(ws);
    ws.send(JSON.stringify({ type: 'CONNECTED', timestamp: new Date().toISOString() }));
    ws.on('close', () => clients.delete(ws));
    ws.on('error', () => clients.delete(ws));
  });

  function broadcast(type, payload) {
    const msg = JSON.stringify({ type, payload, timestamp: new Date().toISOString() });
    for (const client of clients) {
      if (client.readyState === 1) {
        client.send(msg);
      }
    }
  }

  async function logAudit(action, actorName, targetId, summaryBn, meta = {}) {
    await store.run(
      `INSERT INTO audit_logs (action, actor_name, target_id, summary_bn, meta_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      action,
      actorName,
      targetId || '',
      summaryBn,
      JSON.stringify(meta),
      new Date().toISOString()
    );
  }

  async function saveBase64Image(dataUrl, prefix) {
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
      return null;
    }
    const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/);
    if (!match) return null;
    const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
    const mime = `image/${match[1] === 'jpg' ? 'jpeg' : match[1]}`;
    const filename = `${prefix}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
    const buffer = Buffer.from(match[2], 'base64');

    // Upload to Supabase Storage if configured (persists across Render restarts!)
    const sbUrl = process.env.SUPABASE_URL;
    const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (sbUrl && sbKey) {
      try {
        const bucket = process.env.SUPABASE_STORAGE_BUCKET || 'house-photos';
        const uploadRes = await fetch(`${sbUrl.replace(/\/$/, '')}/storage/v1/object/${bucket}/${filename}`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${sbKey}`,
            apikey: sbKey,
            'Content-Type': mime,
            'x-upsert': 'true'
          },
          body: buffer
        });
        if (uploadRes.ok) {
          return `${sbUrl.replace(/\/$/, '')}/storage/v1/object/public/${bucket}/${filename}`;
        }
      } catch {
        // fallback to local disk below
      }
    }

    const fullPath = path.join(UPLOADS_DIR, filename);
    fs.writeFileSync(fullPath, buffer);
    return `/uploads/${filename}`;
  }

  // --- KEEP-ALIVE PING & HEALTH (for 10-minute Render wake-up & health checks) ---
  app.get('/api/ping', asyncHandler(async (_req, res) => {
    await store.get('SELECT 1 as ok');
    res.json({
      ok: true,
      service: 'trishal-relief-tracker',
      db: store.engine,
      uptime_sec: Math.round(process.uptime()),
      keep_alive_interval_min: Number(process.env.KEEP_ALIVE_INTERVAL_MIN || 10),
      timestamp: new Date().toISOString()
    });
  }));

  // --- AUTO LIVE APP UPDATE VERSION CHECK (GitHub Releases + Cache) ---
  let cachedVersionInfo = null;
  let cachedVersionAt = 0;

  app.get('/api/app-version', asyncHandler(async (_req, res) => {
    const now = Date.now();
    if (cachedVersionInfo && now - cachedVersionAt < 2 * 60_000) {
      return res.json(cachedVersionInfo);
    }

    const repo = process.env.GITHUB_REPO || 'al-fardin/trishal-relief-tracker';
    let pubspecVersion = '1.3.0';
    try {
      const pubspecPath = path.join(ROOT_DIR, 'flutter_app', 'pubspec.yaml');
      if (fs.existsSync(pubspecPath)) {
        const m = fs.readFileSync(pubspecPath, 'utf8').match(/^version:\s*([0-9]+\.[0-9]+\.[0-9]+)/m);
        if (m) pubspecVersion = m[1];
      }
    } catch {
      // keep default
    }

    const fallback = {
      latest_version: process.env.LATEST_APP_VERSION || pubspecVersion,
      apk_url: `https://github.com/${repo}/releases/latest/download/trishal-survey-arm64.apk`,
      release_url: `https://github.com/${repo}/releases/latest`,
      release_notes: 'ত্রিশাল সহায়তা জরিপ সর্বশেষ সংস্করণ।',
      arch: 'arm64-v8a',
      force_update: false
    };

    try {
      const ghRes = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'trishal-relief-tracker' },
        signal: AbortSignal.timeout(7000)
      });
      if (ghRes.ok) {
        const rel = await ghRes.json();
        const tag = String(rel.tag_name || `v${pubspecVersion}`).replace(/^v/i, '');
        const assets = Array.isArray(rel.assets) ? rel.assets : [];
        const arm64Asset =
          assets.find((a) => /arm64.*\.apk$/i.test(a.name)) ||
          assets.find((a) => /\.apk$/i.test(a.name));

        cachedVersionInfo = {
          latest_version: tag,
          apk_url: arm64Asset?.browser_download_url || fallback.apk_url,
          apk_size_bytes: arm64Asset?.size || 0,
          release_url: rel.html_url || fallback.release_url,
          release_notes: rel.body || fallback.release_notes,
          published_at: rel.published_at || new Date().toISOString(),
          arch: 'arm64-v8a',
          force_update: false
        };
        cachedVersionAt = now;
        return res.json(cachedVersionInfo);
      }

      // Rate-limit-free fallback: follow GitHub /releases/latest redirect to read exact tag
      const redir = await fetch(`https://github.com/${repo}/releases/latest`, {
        method: 'HEAD',
        redirect: 'manual',
        signal: AbortSignal.timeout(5000)
      });
      const loc = redir.headers.get('location') || '';
      const tagMatch = loc.match(/\/releases\/tag\/v?([0-9]+\.[0-9]+\.[0-9]+)/i);
      if (tagMatch) {
        cachedVersionInfo = { ...fallback, latest_version: tagMatch[1] };
        cachedVersionAt = now;
        return res.json(cachedVersionInfo);
      }
    } catch {
      // fall through cleanly to fallback
    }

    res.json(fallback);
  }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      db: store.engine,
      upazila: 'Trishal, Mymensingh',
      center: TRISHAL_CENTER,
      clients: clients.size
    });
  });

  // --- AREAS ---
  app.get('/api/areas', asyncHandler(async (_req, res) => {
    const rows = await store.all(`
      SELECT a.*,
        (SELECT COUNT(*) FROM beneficiaries b WHERE b.area_id = a.id) as total_beneficiaries,
        (SELECT COUNT(*) FROM beneficiaries b WHERE b.area_id = a.id AND b.verification_status = 'approved') as approved_count,
        (SELECT COUNT(*) FROM beneficiaries b WHERE b.area_id = a.id AND b.verification_status = 'flagged') as flagged_count,
        (SELECT COUNT(*) FROM workers w WHERE w.assigned_area_id = a.id AND w.role = 'worker') as workers_count
      FROM areas a
      ORDER BY CASE WHEN a.type = 'pourashava' THEN 0 ELSE 1 END, a.name_en ASC
    `);

    const sampleRoadsMap = new Map(TRISHAL_AREAS.map((a) => [a.id, a.sample_roads || []]));
    const enriched = rows.map((r) => ({
      ...r,
      wards: Number(r.wards),
      total_beneficiaries: Number(r.total_beneficiaries || 0),
      approved_count: Number(r.approved_count || 0),
      flagged_count: Number(r.flagged_count || 0),
      workers_count: Number(r.workers_count || 0),
      sample_roads: sampleRoadsMap.get(r.id) || []
    }));
    res.json({ center: TRISHAL_CENTER, areas: enriched });
  }));

  app.patch('/api/areas/:id', asyncHandler(async (req, res) => {
    const { id } = req.params;
    const numWards = Number(req.body?.wards);
    if (!Number.isInteger(numWards) || numWards < 1 || numWards > 30) {
      return res.status(400).json({ error: 'ওয়ার্ড সংখ্যা ১ থেকে ৩০ এর মধ্যে হতে হবে।' });
    }
    const existing = await store.get('SELECT id FROM areas WHERE id = ?', id);
    if (!existing) return res.status(404).json({ error: 'এলাকা পাওয়া যায়নি।' });

    await store.run('UPDATE areas SET wards = ? WHERE id = ?', numWards, id);
    const updated = await store.get('SELECT * FROM areas WHERE id = ?', id);
    broadcast('AREA_UPDATED', updated);
    res.json({ area: updated });
  }));

  const AUTH_SECRET = process.env.AUTH_SECRET || 'trishal-relief-auth-secret-2027';
  const ADMIN_INVITE_CODE = process.env.ADMIN_INVITE_CODE || 'TRISHAL-ADMIN-2027';

  function signToken(user) {
    const payload = Buffer.from(JSON.stringify({ id: user.id, role: user.role, phone: user.phone })).toString('base64url');
    const sig = crypto.createHmac('sha256', AUTH_SECRET).update(payload).digest('base64url');
    return `${payload}.${sig}`;
  }

  // --- AUTH: REGISTER (Normal Worker instant | Admin requires Invite Code or Existing Admin Approval) ---
  app.post('/api/auth/register', asyncHandler(async (req, res) => {
    const {
      name,
      phone,
      pin,
      role = 'worker',
      assigned_area_id = 'trishal-pourashava',
      assigned_ward_no = 1,
      invite_code = '',
      request_note = ''
    } = req.body || {};

    const cleanName = String(name || '').trim();
    const cleanPhone = String(phone || '').trim();
    const cleanPin = String(pin || '').trim();

    if (!cleanName || !cleanPhone || cleanPin.length < 4) {
      return res.status(400).json({ error: 'নাম, মোবাইল নম্বর এবং কমপক্ষে ৪ ডিজিটের পিন দিন।' });
    }

    const exists = await store.get('SELECT id FROM workers WHERE phone = ?', cleanPhone);
    if (exists) {
      return res.status(409).json({ error: 'এই মোবাইল নম্বরে ইতিমধ্যেই অ্যাকাউন্ট রয়েছে। লগইন করুন।' });
    }

    const wantsAdmin = role === 'admin';
    const hasValidInvite = wantsAdmin && String(invite_code || '').trim() === ADMIN_INVITE_CODE;
    const finalRole = wantsAdmin ? 'admin' : 'worker';
    const adminStatus = !wantsAdmin || hasValidInvite ? 'approved' : 'pending';
    const isActive = adminStatus === 'approved' ? 1 : 0;
    const id = `${wantsAdmin ? 'adm' : 'wrk'}-${crypto.randomBytes(4).toString('hex')}`;

    await store.run(
      `INSERT INTO workers (id, name, phone, pin, role, assigned_area_id, assigned_ward_no, admin_status, request_note, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      cleanName,
      cleanPhone,
      cleanPin,
      finalRole,
      assigned_area_id || 'trishal-pourashava',
      Number(assigned_ward_no) || 1,
      adminStatus,
      String(request_note || '').trim(),
      isActive
    );

    const created = await store.get(
      `SELECT w.*, a.name_bn as area_name_bn, a.name_en as area_name_en,
              a.center_lat as area_center_lat, a.center_lng as area_center_lng, a.radius_m as area_radius_m
       FROM workers w LEFT JOIN areas a ON a.id = w.assigned_area_id WHERE w.id = ?`,
      id
    );

    if (adminStatus === 'pending') {
      await logAudit('ADMIN_REQUESTED', cleanName, id, `${cleanName} (${cleanPhone}) অ্যাডমিন অ্যাকাউন্টের অনুমোদনের অনুরোধ করেছেন।`);
      broadcast('ADMIN_REQUESTED', created);
      return res.status(202).json({
        status: 'pending',
        message_bn: 'অ্যাডমিন অনুমোদনের অনুরোধ পাঠানো হয়েছে। বর্তমান অ্যাডমিন অনুমোদন করলে লগইন করতে পারবেন।',
        message_en: 'Admin permission request sent. You can sign in once an existing admin approves.',
        user: created
      });
    }

    await logAudit(
      wantsAdmin ? 'ADMIN_CREATED' : 'USER_REGISTERED',
      cleanName,
      id,
      wantsAdmin
        ? `${cleanName} ইনভাইট কোডের মাধ্যমে অ্যাডমিন অ্যাকাউন্ট তৈরি করেছেন।`
        : `${cleanName} সাধারণ কর্মী হিসেবে নিবন্ধন করেছেন।`
    );
    broadcast(wantsAdmin ? 'ADMIN_REQUEST_UPDATED' : 'WORKER_CREATED', created);

    res.status(201).json({
      status: 'approved',
      user: created,
      activeSession: null,
      token: signToken(created)
    });
  }));

  // --- AUTH: LOGIN ---
  app.post('/api/auth/login', asyncHandler(async (req, res) => {
    const { phone, pin } = req.body || {};
    if (!phone || !pin) {
      return res.status(400).json({ error: 'মোবাইল নম্বর এবং পিন দিন।' });
    }
    const user = await store.get(
      `SELECT w.*, a.name_bn as area_name_bn, a.name_en as area_name_en,
              a.center_lat as area_center_lat, a.center_lng as area_center_lng, a.radius_m as area_radius_m
       FROM workers w
       LEFT JOIN areas a ON a.id = w.assigned_area_id
       WHERE w.phone = ? AND w.pin = ?`,
      String(phone).trim(),
      String(pin).trim()
    );

    if (!user) {
      return res.status(401).json({ error: 'ভুল মোবাইল নম্বর বা পিন!' });
    }
    if (user.role === 'admin' && user.admin_status === 'pending') {
      return res.status(403).json({
        code: 'ADMIN_PENDING',
        error: 'আপনার অ্যাডমিন অ্যাকাউন্টটি এখনো অনুমোদনের অপেক্ষায় আছে।'
      });
    }
    if (user.admin_status === 'rejected' || Number(user.is_active) === 0) {
      return res.status(403).json({
        code: 'ACCOUNT_DISABLED',
        error: 'এই অ্যাকাউন্টটি অনুমোদিত নয় বা বন্ধ করা হয়েছে।'
      });
    }

    const activeSession = await store.get(
      `SELECT * FROM field_sessions WHERE worker_id = ? AND status = 'active' ORDER BY started_at DESC LIMIT 1`,
      user.id
    );

    res.json({ user, activeSession: activeSession || null, token: signToken(user) });
  }));

  // --- ADMIN PERMISSION REQUESTS ---
  app.get('/api/admin/requests', asyncHandler(async (_req, res) => {
    const pending = await store.all(
      `SELECT w.*, a.name_bn as area_name_bn, a.name_en as area_name_en
       FROM workers w LEFT JOIN areas a ON a.id = w.assigned_area_id
       WHERE w.role = 'admin' AND w.admin_status = 'pending'
       ORDER BY w.created_at DESC`
    );
    const admins = await store.all(
      `SELECT w.*, a.name_bn as area_name_bn, a.name_en as area_name_en
       FROM workers w LEFT JOIN areas a ON a.id = w.assigned_area_id
       WHERE w.role = 'admin' AND w.admin_status = 'approved'
       ORDER BY w.created_at ASC`
    );
    res.json({ pending, admins });
  }));

  app.patch('/api/admin/requests/:id', asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { decision } = req.body || {};
    if (!['approved', 'rejected'].includes(decision)) {
      return res.status(400).json({ error: 'decision must be approved or rejected' });
    }
    const target = await store.get('SELECT * FROM workers WHERE id = ?', id);
    if (!target) return res.status(404).json({ error: 'অ্যাকাউন্ট পাওয়া যায়নি।' });

    await store.run(
      `UPDATE workers SET admin_status = ?, is_active = ? WHERE id = ?`,
      decision,
      decision === 'approved' ? 1 : 0,
      id
    );

    const updated = await store.get(
      `SELECT w.*, a.name_bn as area_name_bn, a.name_en as area_name_en FROM workers w LEFT JOIN areas a ON a.id = w.assigned_area_id WHERE w.id = ?`,
      id
    );
    await logAudit(
      decision === 'approved' ? 'ADMIN_APPROVED' : 'ADMIN_REJECTED',
      'অ্যাডমিন',
      id,
      `"${target.name}" (${target.phone})-এর অ্যাডমিন পারমিশন ${decision === 'approved' ? 'অনুমোদন' : 'বাতিল'} করা হয়েছে।`
    );
    broadcast('ADMIN_REQUEST_UPDATED', updated);
    res.json({ user: updated });
  }));

  app.patch('/api/admin/promote/:id', asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { role } = req.body || {};
    if (!['admin', 'worker'].includes(role)) {
      return res.status(400).json({ error: 'Invalid role' });
    }
    const target = await store.get('SELECT * FROM workers WHERE id = ?', id);
    if (!target) return res.status(404).json({ error: 'অ্যাকাউন্ট পাওয়া যায়নি।' });

    await store.run(`UPDATE workers SET role = ?, admin_status = 'approved', is_active = 1 WHERE id = ?`, role, id);
    const updated = await store.get(
      `SELECT w.*, a.name_bn as area_name_bn, a.name_en as area_name_en FROM workers w LEFT JOIN areas a ON a.id = w.assigned_area_id WHERE w.id = ?`,
      id
    );
    await logAudit('ROLE_CHANGED', 'অ্যাডমিন', id, `"${target.name}"-এর রোল "${role}" করা হয়েছে।`);
    broadcast('ADMIN_REQUEST_UPDATED', updated);
    res.json({ user: updated });
  }));

  // --- WORKERS ---
  app.get('/api/workers', asyncHandler(async (_req, res) => {
    const rows = await store.all(`
      SELECT w.*,
        a.name_bn as area_name_bn,
        a.name_en as area_name_en,
        a.center_lat as area_center_lat,
        a.center_lng as area_center_lng,
        a.radius_m as area_radius_m,
        (SELECT id FROM field_sessions s WHERE s.worker_id = w.id AND s.status = 'active' ORDER BY s.started_at DESC LIMIT 1) as active_session_id,
        (SELECT COUNT(*) FROM beneficiaries b WHERE b.worker_id = w.id) as total_submissions,
        (SELECT COUNT(*) FROM beneficiaries b WHERE b.worker_id = w.id AND b.verification_status = 'flagged') as flagged_submissions,
        (SELECT COALESCE(SUM(total_distance_m), 0) FROM field_sessions s WHERE s.worker_id = w.id) as total_walked_m
      FROM workers w
      LEFT JOIN areas a ON a.id = w.assigned_area_id
      WHERE w.role = 'worker'
      ORDER BY w.created_at DESC
    `);
    res.json({
      workers: rows.map((w) => ({
        ...w,
        total_submissions: Number(w.total_submissions || 0),
        flagged_submissions: Number(w.flagged_submissions || 0),
        total_walked_m: Number(w.total_walked_m || 0)
      }))
    });
  }));

  app.post('/api/workers', asyncHandler(async (req, res) => {
    const {
      name,
      phone,
      pin = '1234',
      assigned_area_id,
      assigned_ward_no = 1,
      home_lat = null,
      home_lng = null,
      home_label = ''
    } = req.body || {};

    if (!name || !phone || !assigned_area_id) {
      return res.status(400).json({ error: 'কর্মীর নাম, মোবাইল নম্বর এবং এলাকা আবশ্যক।' });
    }

    const id = `wrk-${crypto.randomBytes(4).toString('hex')}`;
    try {
      await store.run(
        `INSERT INTO workers (id, name, phone, pin, role, assigned_area_id, assigned_ward_no, home_lat, home_lng, home_label)
         VALUES (?, ?, ?, ?, 'worker', ?, ?, ?, ?, ?)`,
        id,
        String(name).trim(),
        String(phone).trim(),
        String(pin).trim(),
        assigned_area_id,
        Number(assigned_ward_no) || 1,
        home_lat !== null && home_lat !== '' ? Number(home_lat) : null,
        home_lng !== null && home_lng !== '' ? Number(home_lng) : null,
        String(home_label || '').trim()
      );
      const created = await store.get(
        `SELECT w.*, a.name_bn as area_name_bn, a.name_en as area_name_en FROM workers w LEFT JOIN areas a ON a.id = w.assigned_area_id WHERE w.id = ?`,
        id
      );
      await logAudit('WORKER_CREATED', 'অ্যাডমিন', id, `নতুন ফিল্ড কর্মী "${created.name}" যুক্ত করা হয়েছে।`);
      broadcast('WORKER_CREATED', created);
      res.status(201).json({ worker: created });
    } catch (err) {
      if (String(err.message).toLowerCase().includes('unique') || err.code === '23505') {
        return res.status(409).json({ error: 'এই মোবাইল নম্বরে ইতিমধ্যেই কর্মী নিবন্ধিত আছে।' });
      }
      throw err;
    }
  }));

  app.patch('/api/workers/:id', asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { assigned_area_id, assigned_ward_no, home_lat, home_lng, home_label, is_active } = req.body || {};
    const existing = await store.get('SELECT * FROM workers WHERE id = ?', id);
    if (!existing) return res.status(404).json({ error: 'কর্মী পাওয়া যায়নি।' });

    await store.run(
      `UPDATE workers
       SET assigned_area_id = COALESCE(?, assigned_area_id),
           assigned_ward_no = COALESCE(?, assigned_ward_no),
           home_lat = ?,
           home_lng = ?,
           home_label = COALESCE(?, home_label),
           is_active = COALESCE(?, is_active)
       WHERE id = ?`,
      assigned_area_id ?? null,
      assigned_ward_no != null ? Number(assigned_ward_no) : null,
      home_lat !== undefined ? (home_lat === '' || home_lat === null ? null : Number(home_lat)) : existing.home_lat,
      home_lng !== undefined ? (home_lng === '' || home_lng === null ? null : Number(home_lng)) : existing.home_lng,
      home_label ?? null,
      is_active != null ? (is_active ? 1 : 0) : null,
      id
    );

    const updated = await store.get(
      `SELECT w.*, a.name_bn as area_name_bn FROM workers w LEFT JOIN areas a ON a.id = w.assigned_area_id WHERE w.id = ?`,
      id
    );
    broadcast('WORKER_UPDATED', updated);
    res.json({ worker: updated });
  }));

  // --- SESSIONS ---
  app.post('/api/sessions/start', asyncHandler(async (req, res) => {
    const { worker_id, area_id, ward_no, lat, lng, accuracy = 12, source = 'gps' } = req.body || {};
    if (!worker_id) return res.status(400).json({ error: 'worker_id required' });

    const worker = await store.get('SELECT * FROM workers WHERE id = ?', worker_id);
    if (!worker) return res.status(404).json({ error: 'কর্মী পাওয়া যায়নি।' });

    const nowIso = new Date().toISOString();
    await store.run(`UPDATE field_sessions SET status = 'ended', ended_at = ? WHERE worker_id = ? AND status = 'active'`, nowIso, worker_id);

    const sessionId = `ses-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const targetArea = area_id || worker.assigned_area_id || 'trishal-pourashava';
    const targetWard = Number(ward_no || worker.assigned_ward_no || 1);

    await store.run(
      `INSERT INTO field_sessions (id, worker_id, area_id, ward_no, status, started_at)
       VALUES (?, ?, ?, ?, 'active', ?)`,
      sessionId,
      worker_id,
      targetArea,
      targetWard,
      nowIso
    );

    if (typeof lat === 'number' && typeof lng === 'number') {
      await store.run(
        `INSERT INTO location_points (session_id, worker_id, lat, lng, accuracy, speed, source, recorded_at)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
        sessionId,
        worker_id,
        lat,
        lng,
        accuracy,
        source,
        nowIso
      );
      await store.run(`UPDATE field_sessions SET points_count = 1 WHERE id = ?`, sessionId);
      await store.run(
        `UPDATE workers SET last_lat = ?, last_lng = ?, last_accuracy = ?, last_seen_at = ? WHERE id = ?`,
        lat,
        lng,
        accuracy,
        nowIso,
        worker_id
      );
    }

    const session = await store.get(
      `SELECT s.*, w.name as worker_name, a.name_bn as area_name_bn, a.name_en as area_name_en
       FROM field_sessions s
       JOIN workers w ON w.id = s.worker_id
       JOIN areas a ON a.id = s.area_id
       WHERE s.id = ?`,
      sessionId
    );

    await logAudit('SESSION_STARTED', worker.name, sessionId, `${worker.name} ${session.area_name_bn} (ওয়ার্ড ${targetWard})-এ ফিল্ড পাথওয়ে শুরু করেছেন।`);
    broadcast('SESSION_STARTED', { session, lat, lng });
    res.status(201).json({ session });
  }));

  app.post('/api/sessions/:id/end', asyncHandler(async (req, res) => {
    const { id } = req.params;
    const nowIso = new Date().toISOString();
    const existing = await store.get('SELECT * FROM field_sessions WHERE id = ?', id);
    if (!existing) return res.status(404).json({ error: 'সেশন পাওয়া যায়নি।' });

    await store.run(`UPDATE field_sessions SET status = 'ended', ended_at = ? WHERE id = ?`, nowIso, id);
    const updated = await store.get('SELECT * FROM field_sessions WHERE id = ?', id);
    broadcast('SESSION_ENDED', updated);
    res.json({ session: updated });
  }));

  app.get('/api/sessions', asyncHandler(async (req, res) => {
    const { worker_id, area_id } = req.query;
    let sql = `
      SELECT s.*, w.name as worker_name, w.phone as worker_phone, a.name_bn as area_name_bn, a.name_en as area_name_en
      FROM field_sessions s
      JOIN workers w ON w.id = s.worker_id
      JOIN areas a ON a.id = s.area_id
      WHERE 1=1
    `;
    const params = [];
    if (worker_id) {
      sql += ' AND s.worker_id = ?';
      params.push(worker_id);
    }
    if (area_id) {
      sql += ' AND s.area_id = ?';
      params.push(area_id);
    }
    sql += ' ORDER BY s.started_at DESC LIMIT 50';
    const sessions = await store.all(sql, ...params);
    res.json({ sessions });
  }));

  app.get('/api/sessions/:id/pathway', asyncHandler(async (req, res) => {
    const { id } = req.params;
    const session = await store.get(
      `SELECT s.*, w.name as worker_name, w.home_lat, w.home_lng, w.home_label, a.name_bn as area_name_bn, a.name_en as area_name_en,
              a.center_lat as area_center_lat, a.center_lng as area_center_lng, a.radius_m as area_radius_m
       FROM field_sessions s
       JOIN workers w ON w.id = s.worker_id
       JOIN areas a ON a.id = s.area_id
       WHERE s.id = ?`,
      id
    );
    if (!session) return res.status(404).json({ error: 'সেশন পাওয়া যায়নি।' });

    const points = await store.all(`SELECT * FROM location_points WHERE session_id = ? ORDER BY recorded_at ASC, id ASC`, id);
    const subs = await store.all(`SELECT * FROM beneficiaries WHERE session_id = ? ORDER BY created_at ASC`, id);
    res.json({
      session,
      points,
      submissions: subs.map((b) => ({ ...b, fraud_flags: parseFlags(b.fraud_flags) }))
    });
  }));

  // --- LIVE LOCATION TRACKING ---
  app.post('/api/locations', asyncHandler(async (req, res) => {
    const body = req.body || {};
    const points = Array.isArray(body.points) ? body.points : [body];
    if (points.length === 0) return res.status(400).json({ error: 'No location points provided' });

    const results = [];
    let latestBroadcast = null;

    for (const pt of points) {
      const { session_id, worker_id, lat, lng, accuracy = 12, speed = 0, heading = 0, source = 'gps', recorded_at } = pt;
      if (!session_id || !worker_id || typeof lat !== 'number' || typeof lng !== 'number') continue;

      const prevPt = await store.get(
        `SELECT lat, lng, recorded_at FROM location_points WHERE session_id = ? ORDER BY id DESC LIMIT 1`,
        session_id
      );

      const ts = recorded_at || new Date().toISOString();
      let segDist = 0;
      let isMockSuspected = 0;

      if (prevPt) {
        segDist = haversineMeters(prevPt.lat, prevPt.lng, lat, lng);
        const dtSec = Math.max(1, (new Date(ts) - new Date(prevPt.recorded_at)) / 1000);
        const kmh = (segDist / dtSec) * 3.6;
        if (kmh > 95 && segDist > 120) isMockSuspected = 1;
      }

      const info = await store.run(
        `INSERT INTO location_points (session_id, worker_id, lat, lng, accuracy, speed, heading, source, is_mock_suspected, recorded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        session_id,
        worker_id,
        lat,
        lng,
        accuracy,
        speed,
        heading,
        source,
        isMockSuspected,
        ts
      );

      await store.run(
        `UPDATE field_sessions SET total_distance_m = total_distance_m + ?, points_count = points_count + 1 WHERE id = ?`,
        segDist,
        session_id
      );

      await store.run(
        `UPDATE workers SET last_lat = ?, last_lng = ?, last_accuracy = ?, last_seen_at = ? WHERE id = ?`,
        lat,
        lng,
        accuracy,
        ts,
        worker_id
      );

      const savedPoint = {
        id: Number(info.lastInsertRowid),
        session_id,
        worker_id,
        lat,
        lng,
        accuracy,
        speed,
        heading,
        source,
        is_mock_suspected: isMockSuspected,
        recorded_at: ts,
        segment_distance_m: Math.round(segDist)
      };
      results.push(savedPoint);
      latestBroadcast = savedPoint;
    }

    if (latestBroadcast) {
      const worker = await store.get(
        `SELECT w.id, w.name, w.assigned_area_id, w.assigned_ward_no, a.name_bn as area_name_bn
         FROM workers w LEFT JOIN areas a ON a.id = w.assigned_area_id
         WHERE w.id = ?`,
        latestBroadcast.worker_id
      );
      broadcast('WORKER_LOCATION', { ...latestBroadcast, worker });
    }

    res.status(201).json({ saved: results.length, points: results });
  }));

  // --- BENEFICIARIES ---
  app.get('/api/beneficiaries', asyncHandler(async (req, res) => {
    const { area_id, ward_no, worker_id, status, govt_aid, search } = req.query;
    let sql = `
      SELECT b.*,
        a.name_bn as area_name_bn,
        a.name_en as area_name_en,
        w.name as worker_name,
        w.phone as worker_phone,
        w.home_lat as worker_home_lat,
        w.home_lng as worker_home_lng,
        w.home_label as worker_home_label
      FROM beneficiaries b
      JOIN areas a ON a.id = b.area_id
      JOIN workers w ON w.id = b.worker_id
      WHERE 1=1
    `;
    const params = [];

    if (area_id && area_id !== 'all') {
      sql += ' AND b.area_id = ?';
      params.push(area_id);
    }
    if (ward_no && ward_no !== 'all') {
      sql += ' AND b.ward_no = ?';
      params.push(Number(ward_no));
    }
    if (worker_id && worker_id !== 'all') {
      sql += ' AND b.worker_id = ?';
      params.push(worker_id);
    }
    if (status && status !== 'all') {
      sql += ' AND b.verification_status = ?';
      params.push(status);
    }
    if (govt_aid && govt_aid !== 'all') {
      sql += ' AND b.govt_aid_status = ?';
      params.push(govt_aid);
    }
    if (search && String(search).trim()) {
      sql += ' AND (b.full_name LIKE ? OR b.nid LIKE ? OR b.phone LIKE ? OR b.para_village LIKE ? OR b.govt_aid_detail LIKE ?)';
      const q = `%${String(search).trim()}%`;
      params.push(q, q, q, q, q);
    }

    sql += ' ORDER BY b.created_at DESC';
    const rows = await store.all(sql, ...params);
    res.json({
      beneficiaries: rows.map((r) => ({ ...r, fraud_flags: parseFlags(r.fraud_flags) }))
    });
  }));

  app.post('/api/beneficiaries', asyncHandler(async (req, res) => {
    const body = req.body || {};
    const {
      session_id,
      worker_id,
      area_id,
      ward_no,
      full_name,
      father_or_husband,
      nid = '',
      phone = '',
      family_members = 4,
      monthly_income = 0,
      category = 'দিনমজুর',
      house_type = 'কাঁচা ঘর',
      earner_status = 'day_laborer',
      land_status = 'homestead_only',
      govt_aid_status = 'never',
      govt_aid_program = '',
      govt_aid_detail = '',
      para_village,
      holding_no = '',
      notes = '',
      lat,
      lng,
      accuracy = 15,
      dwell_seconds = 0,
      form_fill_seconds = 0,
      steps_since_last_entry = 0,
      motion_checked = false,
      photo_lat = null,
      photo_lng = null,
      photo_captured_at = null,
      collector_declaration = true,
      device_info = '',
      source = 'gps',
      house_photo_base64,
      beneficiary_photo_base64
    } = body;

    if (!worker_id || !full_name || !father_or_husband || !para_village) {
      return res.status(400).json({ error: 'কমপক্ষে নাম, পিতা/স্বামীর নাম এবং গ্রাম/পাড়া পূরণ করুন।' });
    }
    if (typeof lat !== 'number' || typeof lng !== 'number') {
      return res.status(400).json({ error: 'সঠিক GPS লোকেশন ছাড়া তথ্য সাবমিট করা যাবে না।' });
    }

    const worker = await store.get('SELECT * FROM workers WHERE id = ?', worker_id);
    if (!worker) return res.status(404).json({ error: 'কর্মী পাওয়া যায়নি।' });

    const targetAreaId = area_id || worker.assigned_area_id;
    const area = await store.get('SELECT * FROM areas WHERE id = ?', targetAreaId);
    if (!area) return res.status(400).json({ error: 'সঠিক ইউনিয়ন বা পৌরসভা নির্বাচন করুন।' });

    const housePhotoPath = await saveBase64Image(house_photo_base64, 'house');
    const beneficiaryPhotoPath = await saveBase64Image(beneficiary_photo_base64, 'person');

    const sessionPoints = session_id
      ? await store.all('SELECT * FROM location_points WHERE session_id = ? ORDER BY recorded_at ASC, id ASC', session_id)
      : [];

    const cutoffIso = new Date(Date.now() - 45 * 60_000).toISOString();
    const recentWorkerSubmissions = await store.all(
      `SELECT id, lat, lng, created_at FROM beneficiaries WHERE worker_id = ? AND created_at >= ?`,
      worker_id,
      cutoffIso
    );

    const cleanNid = String(nid || '').trim();
    const cleanPhone = String(phone || '').trim();

    const duplicateNidRecord = cleanNid
      ? await store.get(`SELECT id, full_name, area_id FROM beneficiaries WHERE nid = ? AND nid <> '' LIMIT 1`, cleanNid)
      : null;

    const duplicatePhoneRecord = cleanPhone
      ? await store.get(`SELECT id, full_name, area_id FROM beneficiaries WHERE phone = ? AND phone <> '' LIMIT 1`, cleanPhone)
      : null;

    const priority = computePriorityScore({
      house_type,
      earner_status,
      category,
      land_status,
      govt_aid_status,
      monthly_income: Number(monthly_income) || 0,
      family_members: Number(family_members) || 4
    });

    const evaluation = evaluateSubmissionTrust({
      submission: {
        lat,
        lng,
        accuracy,
        dwell_seconds: Number(dwell_seconds) || 0,
        form_fill_seconds: Number(form_fill_seconds) || 0,
        steps_since_last_entry: Number(steps_since_last_entry) || 0,
        motion_checked: Boolean(motion_checked),
        photo_lat: typeof photo_lat === 'number' ? photo_lat : null,
        photo_lng: typeof photo_lng === 'number' ? photo_lng : null,
        photo_captured_at: photo_captured_at || null,
        collector_declaration: Boolean(collector_declaration),
        nid: cleanNid,
        phone: cleanPhone,
        house_photo_path: housePhotoPath,
        source
      },
      worker,
      area,
      sessionPoints,
      recentWorkerSubmissions,
      duplicateNidRecord,
      duplicatePhoneRecord
    });

    const id = `ben-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const nowIso = new Date().toISOString();

    await store.run(
      `INSERT INTO beneficiaries (
        id, session_id, worker_id, area_id, ward_no, full_name, father_or_husband, nid, phone,
        family_members, monthly_income, category, house_type, earner_status, land_status,
        govt_aid_status, govt_aid_program, govt_aid_detail, priority_score, priority_tier,
        para_village, holding_no, notes,
        lat, lng, accuracy, dwell_seconds, form_fill_seconds, steps_since_last_entry,
        photo_lat, photo_lng, photo_captured_at, photo_submit_distance_m, collector_declaration, device_info,
        approach_distance_m, distance_from_area_center_m, within_assigned_area,
        distance_from_worker_home_m, near_worker_home, nearby_submissions_count,
        source, house_photo_path, beneficiary_photo_path, trust_score, fraud_flags, verification_status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      session_id || null,
      worker_id,
      targetAreaId,
      Number(ward_no || worker.assigned_ward_no || 1),
      String(full_name).trim(),
      String(father_or_husband).trim(),
      cleanNid,
      cleanPhone,
      Number(family_members) || 4,
      Number(monthly_income) || 0,
      String(category).trim(),
      String(house_type).trim(),
      String(earner_status).trim(),
      String(land_status).trim(),
      String(govt_aid_status).trim(),
      String(govt_aid_program || '').trim(),
      String(govt_aid_detail || '').trim(),
      priority.priority_score,
      priority.priority_tier,
      String(para_village).trim(),
      String(holding_no || '').trim(),
      String(notes || '').trim(),
      lat,
      lng,
      accuracy,
      Math.round(Number(dwell_seconds) || 0),
      Math.round(Number(form_fill_seconds) || 0),
      Math.round(Number(steps_since_last_entry) || 0),
      typeof photo_lat === 'number' ? photo_lat : null,
      typeof photo_lng === 'number' ? photo_lng : null,
      photo_captured_at || null,
      evaluation.metrics.photo_submit_distance_m,
      collector_declaration ? 1 : 0,
      String(device_info || '').slice(0, 160),
      evaluation.metrics.approach_distance_m,
      evaluation.metrics.distance_from_area_center_m,
      evaluation.metrics.within_assigned_area,
      evaluation.metrics.distance_from_worker_home_m,
      evaluation.metrics.near_worker_home,
      evaluation.metrics.nearby_submissions_count,
      source,
      housePhotoPath,
      beneficiaryPhotoPath,
      evaluation.trust_score,
      JSON.stringify(evaluation.flags),
      evaluation.verification_status,
      nowIso
    );

    if (session_id) {
      await store.run('UPDATE field_sessions SET submissions_count = submissions_count + 1 WHERE id = ?', session_id);
    }

    const created = await store.get(
      `SELECT b.*, a.name_bn as area_name_bn, a.name_en as area_name_en,
              w.name as worker_name, w.phone as worker_phone,
              w.home_lat as worker_home_lat, w.home_lng as worker_home_lng, w.home_label as worker_home_label
       FROM beneficiaries b
       JOIN areas a ON a.id = b.area_id
       JOIN workers w ON w.id = b.worker_id
       WHERE b.id = ?`,
      id
    );

    const parsed = { ...created, fraud_flags: parseFlags(created.fraud_flags) };
    await logAudit(
      'SUBMISSION_CREATED',
      worker.name,
      id,
      `${worker.name} "${parsed.full_name}" (${parsed.area_name_bn}, ওয়ার্ড ${parsed.ward_no})-এর তথ্য সাবমিট করেছেন।`,
      { trust_score: parsed.trust_score, priority_score: parsed.priority_score }
    );
    broadcast('NEW_SUBMISSION', parsed);

    res.status(201).json({ beneficiary: parsed, evaluation, priority });
  }));

  app.patch('/api/beneficiaries/:id/verify', asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { status, admin_note = '' } = req.body || {};
    if (!['approved', 'flagged', 'rejected', 'pending'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status' });
    }
    const existing = await store.get('SELECT id, full_name FROM beneficiaries WHERE id = ?', id);
    if (!existing) return res.status(404).json({ error: 'তথ্য পাওয়া যায়নি।' });

    await store.run(
      `UPDATE beneficiaries SET verification_status = ?, admin_note = ?, verified_at = ? WHERE id = ?`,
      status,
      String(admin_note || ''),
      new Date().toISOString(),
      id
    );

    const updated = await store.get(
      `SELECT b.*, a.name_bn as area_name_bn, a.name_en as area_name_en, w.name as worker_name,
              w.home_lat as worker_home_lat, w.home_lng as worker_home_lng, w.home_label as worker_home_label
       FROM beneficiaries b
       JOIN areas a ON a.id = b.area_id
       JOIN workers w ON w.id = b.worker_id
       WHERE b.id = ?`,
      id
    );

    const parsed = { ...updated, fraud_flags: parseFlags(updated.fraud_flags) };
    await logAudit('ADMIN_VERIFIED', 'অ্যাডমিন', id, `"${existing.full_name}"-এর স্ট্যাটাস "${status}" করা হয়েছে।`);
    broadcast('SUBMISSION_VERIFIED', parsed);
    res.json({ beneficiary: parsed });
  }));

  app.patch('/api/beneficiaries/:id/peer-verify', asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { peer_verified = true, peer_verified_by = 'অ্যাডমিন ক্রস-চেক', peer_note = '' } = req.body || {};
    const existing = await store.get('SELECT id, full_name FROM beneficiaries WHERE id = ?', id);
    if (!existing) return res.status(404).json({ error: 'তথ্য পাওয়া যায়নি।' });

    const nowIso = new Date().toISOString();
    await store.run(
      `UPDATE beneficiaries SET peer_verified = ?, peer_verified_by = ?, peer_verified_at = ?, peer_note = ? WHERE id = ?`,
      peer_verified ? 1 : 0,
      String(peer_verified_by),
      peer_verified ? nowIso : null,
      String(peer_note || ''),
      id
    );

    const updated = await store.get(
      `SELECT b.*, a.name_bn as area_name_bn, a.name_en as area_name_en, w.name as worker_name,
              w.home_lat as worker_home_lat, w.home_lng as worker_home_lng, w.home_label as worker_home_label
       FROM beneficiaries b
       JOIN areas a ON a.id = b.area_id
       JOIN workers w ON w.id = b.worker_id
       WHERE b.id = ?`,
      id
    );

    const parsed = { ...updated, fraud_flags: parseFlags(updated.fraud_flags) };
    await logAudit('PEER_CROSS_CHECK', String(peer_verified_by), id, `"${existing.full_name}"-এর ক্রস-চেক হালনাগাদ হয়েছে।`);
    broadcast('SUBMISSION_VERIFIED', parsed);
    res.json({ beneficiary: parsed });
  }));

  app.get('/api/audit-logs', asyncHandler(async (_req, res) => {
    const logs = await store.all('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 100');
    res.json({ logs });
  }));

  app.get('/api/public-report', asyncHandler(async (req, res) => {
    const { area_id, ward_no, only_verified = 'false' } = req.query;
    let sql = `
      SELECT b.id, b.full_name, b.father_or_husband, b.nid, b.phone,
             a.name_bn as area_name_bn, a.name_en as area_name_en, b.ward_no, b.para_village,
             b.category, b.house_type, b.earner_status, b.land_status,
             b.govt_aid_status, b.govt_aid_program, b.govt_aid_detail,
             b.priority_score, b.priority_tier, b.trust_score,
             b.verification_status, b.peer_verified, b.peer_verified_by,
             b.house_photo_path, w.name as worker_name, b.created_at
      FROM beneficiaries b
      JOIN areas a ON a.id = b.area_id
      JOIN workers w ON w.id = b.worker_id
      WHERE b.verification_status <> 'rejected' AND b.verification_status <> 'flagged'
    `;
    const params = [];
    if (area_id && area_id !== 'all') {
      sql += ' AND b.area_id = ?';
      params.push(area_id);
    }
    if (ward_no && ward_no !== 'all') {
      sql += ' AND b.ward_no = ?';
      params.push(Number(ward_no));
    }
    if (only_verified === 'true') {
      sql += " AND (b.verification_status = 'approved' OR b.peer_verified = 1)";
    }
    sql += ' ORDER BY b.priority_score DESC, b.trust_score DESC';

    const rawRows = await store.all(sql, ...params);
    const rows = rawRows.map((r) => ({
      ...r,
      nid_masked: maskSensitive(r.nid),
      phone_masked: maskSensitive(r.phone),
      nid: undefined,
      phone: undefined
    }));

    const summary = {
      total_eligible: rows.length,
      critical_count: rows.filter((r) => r.priority_tier === 'critical').length,
      never_received_govt_aid: rows.filter((r) => r.govt_aid_status === 'never').length,
      stopped_or_transferred_aid: rows.filter((r) => r.govt_aid_status === 'stopped' || r.govt_aid_status === 'transferred').length,
      peer_verified_count: rows.filter((r) => Number(r.peer_verified) === 1).length,
      avg_trust_score: rows.length ? Math.round(rows.reduce((s, r) => s + Number(r.trust_score), 0) / rows.length) : 0
    };

    res.json({ generated_at: new Date().toISOString(), summary, entries: rows });
  }));

  app.get('/api/stats', asyncHandler(async (_req, res) => {
    const totals = await store.get(`
      SELECT
        COUNT(*) as total_beneficiaries,
        SUM(CASE WHEN verification_status = 'approved' THEN 1 ELSE 0 END) as approved,
        SUM(CASE WHEN verification_status = 'pending' THEN 1 ELSE 0 END) as pending,
        SUM(CASE WHEN verification_status = 'flagged' THEN 1 ELSE 0 END) as flagged,
        SUM(CASE WHEN verification_status = 'rejected' THEN 1 ELSE 0 END) as rejected,
        SUM(CASE WHEN priority_tier = 'critical' AND verification_status <> 'rejected' AND verification_status <> 'flagged' THEN 1 ELSE 0 END) as critical_eligible,
        SUM(CASE WHEN govt_aid_status IN ('stopped', 'transferred') THEN 1 ELSE 0 END) as aid_deprived_count,
        ROUND(AVG(trust_score)) as avg_trust_score
      FROM beneficiaries
    `);

    const activeSessions = await store.get(`
      SELECT COUNT(*) as active_sessions, COALESCE(SUM(total_distance_m), 0) as active_distance_m
      FROM field_sessions WHERE status = 'active'
    `);

    const totalDistance = await store.get(`
      SELECT COALESCE(SUM(total_distance_m), 0) as total_distance_m, COUNT(*) as total_sessions
      FROM field_sessions
    `);

    res.json({
      total_beneficiaries: Number(totals?.total_beneficiaries || 0),
      approved: Number(totals?.approved || 0),
      pending: Number(totals?.pending || 0),
      flagged: Number(totals?.flagged || 0),
      rejected: Number(totals?.rejected || 0),
      critical_eligible: Number(totals?.critical_eligible || 0),
      aid_deprived_count: Number(totals?.aid_deprived_count || 0),
      avg_trust_score: Number(totals?.avg_trust_score || 0),
      active_workers: Number(activeSessions?.active_sessions || 0),
      total_distance_m: Math.round(Number(totalDistance?.total_distance_m || 0)),
      total_sessions: Number(totalDistance?.total_sessions || 0)
    });
  }));

  app.get('/api/export/csv', asyncHandler(async (req, res) => {
    const { area_id, status } = req.query;
    let sql = `
      SELECT b.id, b.full_name, b.father_or_husband, b.nid, b.phone, b.category, b.house_type,
             b.govt_aid_status, b.govt_aid_program, b.govt_aid_detail, b.priority_score,
             a.name_bn as area_name, b.ward_no, b.para_village, b.holding_no, b.family_members, b.monthly_income,
             w.name as worker_name, b.lat, b.lng, b.accuracy, b.dwell_seconds, b.form_fill_seconds,
             b.steps_since_last_entry, b.trust_score, b.verification_status, b.peer_verified, b.created_at
      FROM beneficiaries b
      JOIN areas a ON a.id = b.area_id
      JOIN workers w ON w.id = b.worker_id
      WHERE 1=1
    `;
    const params = [];
    if (area_id && area_id !== 'all') {
      sql += ' AND b.area_id = ?';
      params.push(area_id);
    }
    if (status && status !== 'all') {
      sql += ' AND b.verification_status = ?';
      params.push(status);
    }
    sql += ' ORDER BY b.priority_score DESC, b.created_at DESC';

    const rows = await store.all(sql, ...params);
    const headers = [
      'ID', 'নাম', 'পিতা/স্বামী', 'NID', 'মোবাইল', 'ধরন', 'ঘরের ধরন',
      'সরকারি সহায়তা', 'ভাতা/কার্ড', 'বিস্তারিত', 'প্রায়োরিটি',
      'এলাকা', 'ওয়ার্ড', 'গ্রাম/পাড়া', 'হোল্ডিং', 'সদস্য', 'মাসিক আয়',
      'কর্মী', 'Lat', 'Lng', 'Accuracy(m)', 'Dwell(s)',
      'Form(s)', 'Steps', 'Trust', 'Status', 'Cross-Checked', 'Time'
    ];
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csvLines = [
      headers.map(esc).join(','),
      ...rows.map((r) => [
        r.id, r.full_name, r.father_or_husband, r.nid, r.phone, r.category, r.house_type,
        r.govt_aid_status, r.govt_aid_program, r.govt_aid_detail, r.priority_score,
        r.area_name, r.ward_no, r.para_village, r.holding_no, r.family_members, r.monthly_income,
        r.worker_name, r.lat, r.lng, r.accuracy, r.dwell_seconds, r.form_fill_seconds,
        r.steps_since_last_entry, r.trust_score, r.verification_status, r.peer_verified ? 'হ্যাঁ' : 'না', r.created_at
      ].map(esc).join(','))
    ];

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="trishal-beneficiaries.csv"');
    res.send('\uFEFF' + csvLines.join('\r\n'));
  }));

  // Global error handler
  app.use((err, _req, res, _next) => {
    console.error('[API Error]', err);
    res.status(500).json({ error: err?.message || 'Internal Server Error' });
  });

  // Serve production web frontend if built
  const distDir = path.join(__dirname, '..', 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/uploads') || req.path.startsWith('/ws')) {
        return next();
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return { app, server, store, wss, port };
}

/**
 * 10-Minute Render Keep-Alive Loop with retry handling
 */
function startKeepAliveLoop() {
  const targetUrl =
    process.env.KEEP_ALIVE_URL ||
    (process.env.RENDER_EXTERNAL_URL ? `${process.env.RENDER_EXTERNAL_URL.replace(/\/$/, '')}/api/ping` : '');
  if (!targetUrl) return null;

  const intervalMin = Math.max(1, Number(process.env.KEEP_ALIVE_INTERVAL_MIN || 10));
  const intervalMs = intervalMin * 60 * 1000;

  const pingOnce = async () => {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);
        const r = await fetch(targetUrl, { signal: controller.signal });
        clearTimeout(timeout);
        if (r.ok) {
          console.log(`[Keep-Alive] ${new Date().toISOString()} -> ${r.status} (${targetUrl})`);
          return;
        }
      } catch (err) {
        console.warn(`[Keep-Alive] attempt ${attempt} failed: ${err.message}`);
      }
    }
  };

  console.log(`[Keep-Alive] Enabled every ${intervalMin} min -> ${targetUrl}`);
  return setInterval(pingOnce, intervalMs);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isMain) {
  const port = Number(process.env.PORT || 4500);
  createAppServer({ port })
    .then(({ server, store }) => {
      server.listen(port, () => {
        console.log(`Trishal Relief Tracker running on http://localhost:${port} [DB: ${store.engine}]`);
        startKeepAliveLoop();
      });
    })
    .catch((err) => {
      console.error('Failed to start server:', err);
      process.exit(1);
    });
}
