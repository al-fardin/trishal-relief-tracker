import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import { WebSocketServer } from 'ws';
import { computePriorityScore, evaluateSubmissionTrust, haversineMeters } from './anti-fraud.js';
import {
  hashSecret,
  isSuperAdminEmail,
  isValidEmail,
  MASTER_WORKSPACE_ID,
  normalizeEmail,
  resolveUserAccess,
  signAuthToken,
  SUPER_ADMIN_EMAIL,
  syncWorkerShadow,
  verifyAuthToken,
  verifySecret
} from './auth.js';
import { UPLOADS_DIR } from './db.js';
import { createStore } from './store.js';
import { TRISHAL_AREAS, TRISHAL_CENTER } from './trishal-data.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.join(__dirname, '..');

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

async function sendResetEmailIfConfigured(toEmail, code) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return false;
  try {
    const from = process.env.EMAIL_FROM || 'Trishal Survey <onboarding@resend.dev>';
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from,
        to: [toEmail],
        subject: 'পাসওয়ার্ড রিসেট কোড — ত্রিশাল সহায়তা জরিপ',
        text: `আপনার পাসওয়ার্ড রিসেট কোড: ${code}\nএই কোডটি ১৫ মিনিট পর্যন্ত কার্যকর থাকবে।`
      }),
      signal: AbortSignal.timeout(8000)
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function createAppServer({ dbPath, databaseUrl = process.env.DATABASE_URL, port = 4500 } = {}) {
  const store = await createStore({ dbPath, databaseUrl });
  const app = express();
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  app.use(cors());
  app.use(express.json({ limit: '15mb' }));
  app.use('/uploads', express.static(UPLOADS_DIR));

  // Authenticated tenant-isolated WebSocket connections
  const clients = new Set();
  wss.on('connection', async (ws, req) => {
    try {
      const parsedUrl = new URL(req.url || '/ws', 'http://localhost');
      const token = parsedUrl.searchParams.get('token') || '';
      const wsOverride = parsedUrl.searchParams.get('workspace_id') || '';
      const claims = verifyAuthToken(token);
      if (claims?.uid) {
        const user = await store.get('SELECT * FROM users WHERE id = ? AND is_active = 1', claims.uid);
        if (user) {
          const access = await resolveUserAccess(store, user);
          ws._role = access.role;
          ws._workspaceId =
            access.role === 'super_admin' && wsOverride ? wsOverride : access.workspace_id || '';
          ws._userId = access.id;
        }
      }
    } catch {
      // unauthenticated ws will not receive tenant events
    }
    clients.add(ws);
    ws.send(JSON.stringify({ type: 'CONNECTED', timestamp: new Date().toISOString() }));
    ws.on('close', () => clients.delete(ws));
    ws.on('error', () => clients.delete(ws));
  });

  function broadcast(type, payload, workspaceId = null) {
    const msg = JSON.stringify({ type, payload, workspace_id: workspaceId, timestamp: new Date().toISOString() });
    for (const client of clients) {
      if (client.readyState !== 1) continue;
      if (!workspaceId) {
        client.send(msg);
      } else if (client._workspaceId === workspaceId || client._role === 'super_admin') {
        client.send(msg);
      }
    }
  }

  async function logAudit(action, actorName, targetId, summaryBn, meta = {}, workspaceId = MASTER_WORKSPACE_ID) {
    await store.run(
      `INSERT INTO audit_logs (action, actor_name, target_id, summary_bn, meta_json, workspace_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      action,
      actorName,
      targetId || '',
      summaryBn,
      JSON.stringify(meta),
      workspaceId || MASTER_WORKSPACE_ID,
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

  // --- AUTH MIDDLEWARE ---
  function extractToken(req) {
    const authHeader = String(req.headers.authorization || '');
    if (authHeader.toLowerCase().startsWith('bearer ')) {
      return authHeader.slice(7).trim();
    }
    if (req.query?.token) return String(req.query.token).trim();
    return '';
  }

  const optionalAuth = asyncHandler(async (req, _res, next) => {
    const token = extractToken(req);
    if (!token) return next();
    const claims = verifyAuthToken(token);
    if (!claims?.uid) return next();
    const user = await store.get('SELECT * FROM users WHERE id = ? AND is_active = 1', claims.uid);
    if (!user) return next();
    const access = await resolveUserAccess(store, user);
    req.auth = access;
    const requestedWs = String(req.headers['x-workspace-id'] || req.query.workspace_id || '').trim();
    if (access.role === 'super_admin' && requestedWs) {
      const wsExists = await store.get('SELECT id FROM workspaces WHERE id = ?', requestedWs);
      req.workspaceId = wsExists ? wsExists.id : access.workspace_id;
    } else {
      req.workspaceId = access.workspace_id;
    }
    next();
  });

  const requireAuth = asyncHandler(async (req, res, next) => {
    const token = extractToken(req);
    if (!token) {
      return res.status(401).json({ error: 'লগইন আবশ্যক। (Unauthorized)' });
    }
    const claims = verifyAuthToken(token);
    if (!claims?.uid) {
      return res.status(401).json({ error: 'সেশনের মেয়াদ শেষ হয়েছে। আবার লগইন করুন।' });
    }
    const user = await store.get('SELECT * FROM users WHERE id = ? AND is_active = 1', claims.uid);
    if (!user) {
      return res.status(401).json({ error: 'অ্যাকাউন্ট পাওয়া যায়নি বা নিষ্ক্রিয়।' });
    }
    const access = await resolveUserAccess(store, user);
    req.auth = access;
    const requestedWs = String(req.headers['x-workspace-id'] || req.query.workspace_id || '').trim();
    if (access.role === 'super_admin' && requestedWs) {
      const wsExists = await store.get('SELECT id FROM workspaces WHERE id = ?', requestedWs);
      req.workspaceId = wsExists ? wsExists.id : access.workspace_id;
    } else {
      req.workspaceId = access.workspace_id;
    }
    next();
  });

  function requireRole(...allowedRoles) {
    return (req, res, next) => {
      if (!req.auth) return res.status(401).json({ error: 'লগইন আবশ্যক।' });
      if (!allowedRoles.includes(req.auth.role)) {
        return res.status(403).json({ error: 'এই অংশে আপনার প্রবেশাধিকার নেই। (Forbidden)' });
      }
      if (!req.workspaceId && req.auth.role !== 'unassigned') {
        return res.status(403).json({ error: 'কোনো ওয়ার্কস্পেস নির্ধারিত নেই।' });
      }
      next();
    };
  }

  // --- KEEP-ALIVE PING & HEALTH ---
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

  // --- AUTO LIVE APP UPDATE VERSION CHECK ---
  let cachedVersionInfo = null;
  let cachedVersionAt = 0;

  app.get('/api/app-version', asyncHandler(async (_req, res) => {
    const now = Date.now();
    if (cachedVersionInfo && now - cachedVersionAt < 2 * 60_000) {
      return res.json(cachedVersionInfo);
    }

    const repo = process.env.GITHUB_REPO || 'al-fardin/trishal-relief-tracker';
    let pubspecVersion = '1.4.0';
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

  // =====================================================================
  // EMAIL + PASSWORD AUTHENTICATION (Sign In, Create Account, Forgot/Reset)
  // =====================================================================

  app.post('/api/auth/register', asyncHandler(async (req, res) => {
    const { name, email, password, phone = '', recovery_answer = '' } = req.body || {};
    const cleanName = String(name || '').trim();
    const cleanEmail = normalizeEmail(email);
    const cleanPassword = String(password || '');
    const cleanRecovery = String(recovery_answer || '').trim().toLowerCase();

    if (!cleanName || cleanName.length < 2) {
      return res.status(400).json({ error: 'আপনার পূর্ণ নাম দিন।' });
    }
    if (!isValidEmail(cleanEmail)) {
      return res.status(400).json({ error: 'সঠিক ইমেইল ঠিকানা দিন।' });
    }
    if (cleanPassword.length < 6) {
      return res.status(400).json({ error: 'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।' });
    }

    const exists = await store.get('SELECT id FROM users WHERE LOWER(email) = ?', cleanEmail);
    if (exists) {
      return res.status(409).json({ error: 'এই ইমেইলে ইতিমধ্যেই অ্যাকাউন্ট তৈরি আছে। লগইন করুন।' });
    }

    const id = `usr-${crypto.randomBytes(6).toString('hex')}`;
    const nowIso = new Date().toISOString();
    const passwordHash = hashSecret(cleanPassword);
    const recoveryHash = cleanRecovery.length >= 2 ? hashSecret(cleanRecovery) : '';

    await store.run(
      `INSERT INTO users (id, name, email, password_hash, recovery_hash, phone, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
      id,
      cleanName,
      cleanEmail,
      passwordHash,
      recoveryHash,
      String(phone || '').trim(),
      nowIso
    );

    const createdUser = await store.get('SELECT * FROM users WHERE id = ?', id);
    const access = await resolveUserAccess(store, createdUser);
    const token = signAuthToken({ uid: id, email: cleanEmail });

    await logAudit(
      'ACCOUNT_CREATED',
      cleanName,
      id,
      `${cleanName} (${cleanEmail}) অ্যাকাউন্ট তৈরি করেছেন (${access.role}).`,
      { role: access.role },
      access.workspace_id || MASTER_WORKSPACE_ID
    );

    if (access.workspace_id) {
      broadcast('WORKSPACE_UPDATED', { email: cleanEmail, role: access.role }, access.workspace_id);
    }

    res.status(201).json({
      token,
      user: access,
      activeSession: null
    });
  }));

  app.post('/api/auth/login', asyncHandler(async (req, res) => {
    const { email, password } = req.body || {};
    const cleanEmail = normalizeEmail(email);
    const cleanPassword = String(password || '');

    if (!isValidEmail(cleanEmail) || !cleanPassword) {
      return res.status(400).json({ error: 'সঠিক ইমেইল এবং পাসওয়ার্ড দিন।' });
    }

    const user = await store.get('SELECT * FROM users WHERE LOWER(email) = ?', cleanEmail);
    if (!user || !verifySecret(cleanPassword, user.password_hash)) {
      return res.status(401).json({ error: 'ইমেইল অথবা পাসওয়ার্ড সঠিক নয়।' });
    }
    if (Number(user.is_active) === 0) {
      return res.status(403).json({ error: 'এই অ্যাকাউন্টটি নিষ্ক্রিয় করা হয়েছে।' });
    }

    const access = await resolveUserAccess(store, user);
    const token = signAuthToken({ uid: user.id, email: cleanEmail });

    let activeSession = null;
    if (access.workspace_id) {
      activeSession = await store.get(
        `SELECT * FROM field_sessions WHERE worker_id = ? AND workspace_id = ? AND status = 'active' ORDER BY started_at DESC LIMIT 1`,
        user.id,
        access.workspace_id
      );
    }

    res.json({
      token,
      user: access,
      activeSession: activeSession || null
    });
  }));

  app.get('/api/auth/me', requireAuth, asyncHandler(async (req, res) => {
    let activeSession = null;
    if (req.workspaceId) {
      activeSession = await store.get(
        `SELECT * FROM field_sessions WHERE worker_id = ? AND workspace_id = ? AND status = 'active' ORDER BY started_at DESC LIMIT 1`,
        req.auth.id,
        req.workspaceId
      );
    }
    res.json({
      user: req.auth,
      active_workspace_id: req.workspaceId,
      activeSession: activeSession || null
    });
  }));

  app.post('/api/auth/forgot-password', asyncHandler(async (req, res) => {
    const cleanEmail = normalizeEmail(req.body?.email);
    if (!isValidEmail(cleanEmail)) {
      return res.status(400).json({ error: 'সঠিক ইমেইল ঠিকানা দিন।' });
    }

    const user = await store.get('SELECT id, email, recovery_hash FROM users WHERE LOWER(email) = ?', cleanEmail);
    if (!user) {
      return res.status(404).json({ error: 'এই ইমেইলে কোনো অ্যাকাউন্ট পাওয়া যায়নি।' });
    }

    // Expire previous unused reset codes for this email
    await store.run('UPDATE password_resets SET used = 1 WHERE LOWER(email) = ? AND used = 0', cleanEmail);

    const code = String(crypto.randomInt(100000, 999999));
    const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
    await store.run(
      `INSERT INTO password_resets (id, email, code, expires_at, used, created_at)
       VALUES (?, ?, ?, ?, 0, ?)`,
      `rst-${crypto.randomBytes(4).toString('hex')}`,
      cleanEmail,
      code,
      expiresAt,
      new Date().toISOString()
    );

    const emailSent = await sendResetEmailIfConfigured(cleanEmail, code);
    const hasRecovery = Boolean(user.recovery_hash);

    res.json({
      ok: true,
      email_sent: emailSent,
      has_recovery: hasRecovery,
      message_bn: emailSent
        ? 'আপনার ইমেইলে ৬ ডিজিটের রিসেট কোড পাঠানো হয়েছে।'
        : hasRecovery
        ? 'রিসেট অনুরোধ তৈরি হয়েছে। আপনার রিকভারি কোড অথবা অ্যাডমিনের কাছ থেকে ৬ ডিজিটের রিসেট কোড নিয়ে নতুন পাসওয়ার্ড দিন।'
        : 'রিসেট অনুরোধ তৈরি হয়েছে। আপনার অ্যাডমিন বা সুপার অ্যাডমিনের প্যানেল থেকে ৬ ডিজিটের রিসেট কোড সংগ্রহ করে নতুন পাসওয়ার্ড সেট করুন।',
      message_en: emailSent
        ? 'A 6-digit reset code has been sent to your email.'
        : hasRecovery
        ? 'Reset requested. Enter your personal recovery code or the 6-digit code from your Admin.'
        : 'Reset requested. Ask your Admin or Super Admin for your 6-digit reset code.'
    });
  }));

  app.post('/api/auth/reset-password', asyncHandler(async (req, res) => {
    const cleanEmail = normalizeEmail(req.body?.email);
    const code = String(req.body?.code || '').trim();
    const recoveryAnswer = String(req.body?.recovery_answer || '').trim().toLowerCase();
    const newPassword = String(req.body?.new_password || '');

    if (!isValidEmail(cleanEmail) || newPassword.length < 6) {
      return res.status(400).json({ error: 'সঠিক ইমেইল এবং কমপক্ষে ৬ অক্ষরের নতুন পাসওয়ার্ড দিন।' });
    }

    const user = await store.get('SELECT * FROM users WHERE LOWER(email) = ?', cleanEmail);
    if (!user) {
      return res.status(404).json({ error: 'অ্যাকাউন্ট পাওয়া যায়নি।' });
    }

    let verified = false;
    let usedResetId = null;

    if (recoveryAnswer && user.recovery_hash && verifySecret(recoveryAnswer, user.recovery_hash)) {
      verified = true;
    } else if (code) {
      const resetRow = await store.get(
        `SELECT * FROM password_resets WHERE LOWER(email) = ? AND code = ? AND used = 0 ORDER BY created_at DESC LIMIT 1`,
        cleanEmail,
        code
      );
      if (resetRow && new Date(resetRow.expires_at).getTime() > Date.now()) {
        verified = true;
        usedResetId = resetRow.id;
      }
    }

    if (!verified) {
      return res.status(400).json({ error: 'রিসেট কোড অথবা রিকভারি উত্তর সঠিক নয় বা মেয়াদ শেষ হয়েছে।' });
    }

    await store.run('UPDATE users SET password_hash = ? WHERE id = ?', hashSecret(newPassword), user.id);
    if (usedResetId) {
      await store.run('UPDATE password_resets SET used = 1 WHERE id = ?', usedResetId);
    }

    res.json({
      ok: true,
      message_bn: 'পাসওয়ার্ড সফলভাবে পরিবর্তন হয়েছে। এখন নতুন পাসওয়ার্ড দিয়ে লগইন করুন।',
      message_en: 'Password updated successfully. You can sign in now.'
    });
  }));

  // =====================================================================
  // SUPER ADMIN EXCLUSIVE ROUTES (fardintanvir286@gmail.com ONLY)
  // =====================================================================

  app.get('/api/super/overview', requireAuth, requireRole('super_admin'), asyncHandler(async (_req, res) => {
    const workspaces = await store.all(`
      SELECT w.*,
        (SELECT COUNT(*) FROM email_grants g WHERE g.workspace_id = w.id AND g.is_active = 1 AND g.role = 'sub_admin') as sub_admins_count,
        (SELECT COUNT(*) FROM email_grants g WHERE g.workspace_id = w.id AND g.is_active = 1 AND g.role = 'worker') as workers_count,
        (SELECT COUNT(*) FROM beneficiaries b WHERE b.workspace_id = w.id) as beneficiaries_count,
        (SELECT COUNT(*) FROM field_sessions s WHERE s.workspace_id = w.id AND s.status = 'active') as active_sessions_count
      FROM workspaces w
      ORDER BY CASE WHEN w.id = 'ws-master' THEN 0 ELSE 1 END, w.created_at DESC
    `);

    const adminGrants = await store.all(`
      SELECT g.*, w.name as workspace_name,
             u.id as user_id, u.name as account_name, u.created_at as account_created_at
      FROM email_grants g
      JOIN workspaces w ON w.id = g.workspace_id
      LEFT JOIN users u ON LOWER(u.email) = LOWER(g.email)
      WHERE g.role = 'admin'
      ORDER BY g.created_at DESC
    `);

    const nowIso = new Date().toISOString();
    const activeResets = await store.all(
      `SELECT id, email, code, expires_at, created_at FROM password_resets WHERE used = 0 AND expires_at > ? ORDER BY created_at DESC LIMIT 20`,
      nowIso
    );

    res.json({
      super_admin_email: SUPER_ADMIN_EMAIL,
      workspaces: workspaces.map((w) => ({
        ...w,
        sub_admins_count: Number(w.sub_admins_count || 0),
        workers_count: Number(w.workers_count || 0),
        beneficiaries_count: Number(w.beneficiaries_count || 0),
        active_sessions_count: Number(w.active_sessions_count || 0)
      })),
      admin_grants: adminGrants,
      active_resets: activeResets
    });
  }));

  app.post('/api/super/admins', requireAuth, requireRole('super_admin'), asyncHandler(async (req, res) => {
    const cleanEmail = normalizeEmail(req.body?.email);
    const workspaceName = String(req.body?.workspace_name || '').trim();
    const note = String(req.body?.note || '').trim();

    if (!isValidEmail(cleanEmail)) {
      return res.status(400).json({ error: 'সঠিক অ্যাডমিন ইমেইল ঠিকানা দিন।' });
    }
    if (isSuperAdminEmail(cleanEmail)) {
      return res.status(400).json({ error: 'মাস্টার সুপার অ্যাডমিন ইমেইল ইতিমধ্যেই সর্বোচ্চ ক্ষমতাসম্পন্ন।' });
    }

    const nowIso = new Date().toISOString();

    // Reuse existing workspace if this owner already had one, otherwise create a brand-new isolated Data Space
    let ws = await store.get('SELECT * FROM workspaces WHERE LOWER(owner_email) = ? AND id <> ?', cleanEmail, MASTER_WORKSPACE_ID);
    const finalWsName = workspaceName || `${cleanEmail.split('@')[0]} — ওয়ার্কস্পেস`;

    if (!ws) {
      const wsId = `ws-${crypto.randomBytes(4).toString('hex')}`;
      await store.run(
        `INSERT INTO workspaces (id, name, owner_email, created_by_email, is_active, created_at)
         VALUES (?, ?, ?, ?, 1, ?)`,
        wsId,
        finalWsName,
        cleanEmail,
        req.auth.email,
        nowIso
      );
      ws = await store.get('SELECT * FROM workspaces WHERE id = ?', wsId);
    } else {
      await store.run(
        `UPDATE workspaces SET name = ?, is_active = 1 WHERE id = ?`,
        workspaceName || ws.name,
        ws.id
      );
      ws = await store.get('SELECT * FROM workspaces WHERE id = ?', ws.id);
    }

    // Upsert email_grant -> immediately grants Admin access to this isolated workspace (whether account exists yet or not!)
    const existingGrant = await store.get('SELECT * FROM email_grants WHERE LOWER(email) = ?', cleanEmail);
    let grantId = existingGrant?.id || `gr-${crypto.randomBytes(5).toString('hex')}`;

    if (existingGrant) {
      await store.run(
        `UPDATE email_grants
         SET role = 'admin', workspace_id = ?, granted_by_email = ?, note = ?, is_active = 1
         WHERE id = ?`,
        ws.id,
        req.auth.email,
        note,
        grantId
      );
    } else {
      await store.run(
        `INSERT INTO email_grants (id, email, role, workspace_id, assigned_area_id, assigned_ward_no, granted_by_email, note, is_active, created_at)
         VALUES (?, ?, 'admin', ?, 'trishal-pourashava', 1, ?, ?, 1, ?)`,
        grantId,
        cleanEmail,
        ws.id,
        req.auth.email,
        note,
        nowIso
      );
    }

    // If user already registered earlier, sync their workers shadow row immediately
    const existingUser = await store.get('SELECT * FROM users WHERE LOWER(email) = ?', cleanEmail);
    if (existingUser) {
      const resolved = await resolveUserAccess(store, existingUser);
      await syncWorkerShadow(store, existingUser, resolved);
    }

    const grant = await store.get('SELECT * FROM email_grants WHERE id = ?', grantId);
    await logAudit(
      'SUPER_GRANTED_ADMIN',
      req.auth.name,
      grantId,
      `${cleanEmail}-কে আলাদা ওয়ার্কস্পেস "${ws.name}" সহ অ্যাডমিন এক্সেস দেওয়া হয়েছে।`,
      { workspace_id: ws.id },
      MASTER_WORKSPACE_ID
    );

    res.status(201).json({
      workspace: ws,
      grant,
      account_exists: Boolean(existingUser)
    });
  }));

  app.delete('/api/super/admins/:grantId', requireAuth, requireRole('super_admin'), asyncHandler(async (req, res) => {
    const { grantId } = req.params;
    const grant = await store.get('SELECT * FROM email_grants WHERE id = ? AND role = ?', grantId, 'admin');
    if (!grant) return res.status(404).json({ error: 'অ্যাডমিন অনুমোদন পাওয়া যায়নি।' });

    await store.run('UPDATE email_grants SET is_active = 0 WHERE id = ?', grantId);
    await logAudit(
      'SUPER_REVOKED_ADMIN',
      req.auth.name,
      grantId,
      `${grant.email}-এর অ্যাডমিন এক্সেস বাতিল করা হয়েছে।`,
      { workspace_id: grant.workspace_id },
      MASTER_WORKSPACE_ID
    );
    res.json({ ok: true });
  }));

  // =====================================================================
  // WORKSPACE ACCESS MANAGEMENT (Admin -> Sub-Admins & Workers; Sub-Admin -> Workers only)
  // =====================================================================

  app.get('/api/workspace/members', requireAuth, requireRole('super_admin', 'admin', 'sub_admin'), asyncHandler(async (req, res) => {
    const wsId = req.workspaceId;
    const workspace = await store.get('SELECT * FROM workspaces WHERE id = ?', wsId);
    const canSeeSubAdmins = req.auth.role === 'super_admin' || req.auth.role === 'admin';

    const subAdmins = canSeeSubAdmins
      ? await store.all(
          `SELECT g.*, u.id as user_id, u.name as account_name, u.phone as account_phone, u.created_at as account_created_at
           FROM email_grants g
           LEFT JOIN users u ON LOWER(u.email) = LOWER(g.email)
           WHERE g.workspace_id = ? AND g.role = 'sub_admin' AND g.is_active = 1
           ORDER BY g.created_at DESC`,
          wsId
        )
      : [];

    const workerGrants = await store.all(
      `SELECT g.*, u.id as user_id, u.name as account_name, u.phone as account_phone,
              u.last_lat, u.last_lng, u.last_seen_at,
              a.name_bn as area_name_bn, a.name_en as area_name_en,
              (SELECT COUNT(*) FROM beneficiaries b WHERE b.worker_id = u.id AND b.workspace_id = g.workspace_id) as total_submissions,
              (SELECT COALESCE(SUM(total_distance_m), 0) FROM field_sessions s WHERE s.worker_id = u.id AND s.workspace_id = g.workspace_id) as total_walked_m
       FROM email_grants g
       LEFT JOIN users u ON LOWER(u.email) = LOWER(g.email)
       LEFT JOIN areas a ON a.id = g.assigned_area_id
       WHERE g.workspace_id = ? AND g.role = 'worker' AND g.is_active = 1
       ORDER BY g.created_at DESC`,
      wsId
    );

    const nowIso = new Date().toISOString();
    const wsResets = await store.all(
      `SELECT r.id, r.email, r.code, r.expires_at, r.created_at
       FROM password_resets r
       JOIN email_grants g ON LOWER(g.email) = LOWER(r.email) AND g.workspace_id = ? AND g.is_active = 1
       WHERE r.used = 0 AND r.expires_at > ?
       ORDER BY r.created_at DESC LIMIT 15`,
      wsId,
      nowIso
    );

    res.json({
      workspace,
      can_manage_sub_admins: canSeeSubAdmins,
      sub_admins: subAdmins,
      workers: workerGrants.map((w) => ({
        ...w,
        total_submissions: Number(w.total_submissions || 0),
        total_walked_m: Number(w.total_walked_m || 0)
      })),
      active_resets: wsResets
    });
  }));

  app.post('/api/workspace/members', requireAuth, requireRole('super_admin', 'admin', 'sub_admin'), asyncHandler(async (req, res) => {
    const cleanEmail = normalizeEmail(req.body?.email);
    const role = String(req.body?.role || 'worker').trim();
    const assignedAreaId = String(req.body?.assigned_area_id || 'trishal-pourashava').trim();
    const assignedWardNo = Number(req.body?.assigned_ward_no || 1);
    const note = String(req.body?.note || '').trim();

    if (!isValidEmail(cleanEmail)) {
      return res.status(400).json({ error: 'সঠিক ইমেইল ঠিকানা দিন।' });
    }
    if (!['sub_admin', 'worker'].includes(role)) {
      return res.status(403).json({ error: 'আপনি শুধুমাত্র সাব-অ্যাডমিন বা ফিল্ড কর্মী যুক্ত করতে পারবেন।' });
    }
    if (role === 'sub_admin' && req.auth.role === 'sub_admin') {
      return res.status(403).json({ error: 'সাব-অ্যাডমিন নতুন সাব-অ্যাডমিন তৈরি করতে পারবে না।' });
    }
    if (isSuperAdminEmail(cleanEmail)) {
      return res.status(403).json({ error: 'এই ইমেইল পরিবর্তন করা যাবে না।' });
    }

    const wsId = req.workspaceId;
    const existing = await store.get('SELECT * FROM email_grants WHERE LOWER(email) = ?', cleanEmail);
    if (existing && existing.is_active === 1 && existing.role === 'admin' && req.auth.role !== 'super_admin') {
      return res.status(409).json({ error: 'এই ইমেইল ইতিমধ্যেই একটি আলাদা ওয়ার্কস্পেসের অ্যাডমিন।' });
    }
    if (existing && existing.is_active === 1 && existing.workspace_id !== wsId && req.auth.role !== 'super_admin') {
      return res.status(409).json({ error: 'এই ইমেইল অন্য একটি ওয়ার্কস্পেসে নিযুক্ত আছে।' });
    }

    const grantId = existing?.id || `gr-${crypto.randomBytes(5).toString('hex')}`;
    const nowIso = new Date().toISOString();

    if (existing) {
      await store.run(
        `UPDATE email_grants
         SET role = ?, workspace_id = ?, assigned_area_id = ?, assigned_ward_no = ?, granted_by_email = ?, note = ?, is_active = 1
         WHERE id = ?`,
        role,
        wsId,
        assignedAreaId,
        assignedWardNo,
        req.auth.email,
        note,
        grantId
      );
    } else {
      await store.run(
        `INSERT INTO email_grants (id, email, role, workspace_id, assigned_area_id, assigned_ward_no, granted_by_email, note, is_active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
        grantId,
        cleanEmail,
        role,
        wsId,
        assignedAreaId,
        assignedWardNo,
        req.auth.email,
        note,
        nowIso
      );
    }

    const existingUser = await store.get('SELECT * FROM users WHERE LOWER(email) = ?', cleanEmail);
    if (existingUser) {
      const resolved = await resolveUserAccess(store, existingUser);
      await syncWorkerShadow(store, existingUser, resolved);
    }

    const grant = await store.get('SELECT * FROM email_grants WHERE id = ?', grantId);
    await logAudit(
      role === 'sub_admin' ? 'SUB_ADMIN_GRANTED' : 'WORKER_GRANTED',
      req.auth.name,
      grantId,
      `${cleanEmail}-কে ${role === 'sub_admin' ? 'সাব-অ্যাডমিন' : 'ফিল্ড কর্মী'} এক্সেস দেওয়া হয়েছে।`,
      { role },
      wsId
    );
    broadcast('WORKSPACE_UPDATED', { grant }, wsId);

    res.status(201).json({ grant, account_exists: Boolean(existingUser) });
  }));

  app.delete('/api/workspace/members/:grantId', requireAuth, requireRole('super_admin', 'admin', 'sub_admin'), asyncHandler(async (req, res) => {
    const { grantId } = req.params;
    const grant = await store.get(
      'SELECT * FROM email_grants WHERE id = ? AND workspace_id = ?',
      grantId,
      req.workspaceId
    );
    if (!grant) return res.status(404).json({ error: 'সদস্য পাওয়া যায়নি।' });
    if (grant.role === 'admin') {
      return res.status(403).json({ error: 'অ্যাডমিন রিমুভ করার ক্ষমতা আপনার নেই।' });
    }
    if (grant.role === 'sub_admin' && req.auth.role === 'sub_admin') {
      return res.status(403).json({ error: 'সাব-অ্যাডমিন অন্য সাব-অ্যাডমিন রিমুভ করতে পারবে না।' });
    }

    await store.run('UPDATE email_grants SET is_active = 0 WHERE id = ?', grantId);
    await logAudit(
      'MEMBER_REVOKED',
      req.auth.name,
      grantId,
      `${grant.email}-এর (${grant.role}) এক্সেস বাতিল করা হয়েছে।`,
      {},
      req.workspaceId
    );
    broadcast('WORKSPACE_UPDATED', { revoked: grantId }, req.workspaceId);
    res.json({ ok: true });
  }));

  // =====================================================================
  // AREAS (Trishal 13 Areas — counts strictly scoped to active workspace)
  // =====================================================================
  app.get('/api/areas', optionalAuth, asyncHandler(async (req, res) => {
    const wsId = req.workspaceId || MASTER_WORKSPACE_ID;
    const rows = await store.all(
      `SELECT a.*,
        (SELECT COUNT(*) FROM beneficiaries b WHERE b.area_id = a.id AND b.workspace_id = ?) as total_beneficiaries,
        (SELECT COUNT(*) FROM beneficiaries b WHERE b.area_id = a.id AND b.workspace_id = ? AND b.verification_status = 'approved') as approved_count,
        (SELECT COUNT(*) FROM beneficiaries b WHERE b.area_id = a.id AND b.workspace_id = ? AND b.verification_status = 'flagged') as flagged_count,
        (SELECT COUNT(*) FROM workers w WHERE w.assigned_area_id = a.id AND w.workspace_id = ? AND w.role = 'worker') as workers_count
      FROM areas a
      ORDER BY CASE WHEN a.type = 'pourashava' THEN 0 ELSE 1 END, a.name_en ASC`,
      wsId,
      wsId,
      wsId,
      wsId
    );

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

  app.patch('/api/areas/:id', requireAuth, requireRole('super_admin', 'admin', 'sub_admin'), asyncHandler(async (req, res) => {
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

  // =====================================================================
  // WORKSPACE WORKERS LIST (Strictly tenant-isolated)
  // =====================================================================
  app.get('/api/workers', requireAuth, requireRole('super_admin', 'admin', 'sub_admin'), asyncHandler(async (req, res) => {
    const wsId = req.workspaceId;
    const rows = await store.all(
      `SELECT w.*,
        a.name_bn as area_name_bn,
        a.name_en as area_name_en,
        a.center_lat as area_center_lat,
        a.center_lng as area_center_lng,
        a.radius_m as area_radius_m,
        (SELECT id FROM field_sessions s WHERE s.worker_id = w.id AND s.workspace_id = ? AND s.status = 'active' ORDER BY s.started_at DESC LIMIT 1) as active_session_id,
        (SELECT COUNT(*) FROM beneficiaries b WHERE b.worker_id = w.id AND b.workspace_id = ?) as total_submissions,
        (SELECT COUNT(*) FROM beneficiaries b WHERE b.worker_id = w.id AND b.workspace_id = ? AND b.verification_status = 'flagged') as flagged_submissions,
        (SELECT COALESCE(SUM(total_distance_m), 0) FROM field_sessions s WHERE s.worker_id = w.id AND s.workspace_id = ?) as total_walked_m
      FROM workers w
      LEFT JOIN areas a ON a.id = w.assigned_area_id
      WHERE w.workspace_id = ? AND w.role = 'worker'
      ORDER BY w.created_at DESC`,
      wsId,
      wsId,
      wsId,
      wsId,
      wsId
    );
    res.json({
      workers: rows.map((w) => ({
        ...w,
        total_submissions: Number(w.total_submissions || 0),
        flagged_submissions: Number(w.flagged_submissions || 0),
        total_walked_m: Number(w.total_walked_m || 0)
      }))
    });
  }));

  // =====================================================================
  // FIELD SESSIONS & REAL-TIME GPS TRACKING (Strictly tenant-isolated)
  // =====================================================================
  app.post('/api/sessions/start', requireAuth, requireRole('super_admin', 'admin', 'sub_admin', 'worker'), asyncHandler(async (req, res) => {
    const { area_id, ward_no, lat, lng, accuracy = 12, source = 'gps' } = req.body || {};
    const workerId = req.auth.id;
    const wsId = req.workspaceId;

    const worker = await store.get('SELECT * FROM workers WHERE id = ?', workerId);
    if (!worker) return res.status(404).json({ error: 'কর্মী প্রোফাইল পাওয়া যায়নি।' });

    const nowIso = new Date().toISOString();
    await store.run(
      `UPDATE field_sessions SET status = 'ended', ended_at = ? WHERE worker_id = ? AND workspace_id = ? AND status = 'active'`,
      nowIso,
      workerId,
      wsId
    );

    const sessionId = `ses-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const targetArea = area_id || worker.assigned_area_id || 'trishal-pourashava';
    const targetWard = Number(ward_no || worker.assigned_ward_no || 1);

    await store.run(
      `INSERT INTO field_sessions (id, worker_id, area_id, ward_no, workspace_id, status, started_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?)`,
      sessionId,
      workerId,
      targetArea,
      targetWard,
      wsId,
      nowIso
    );

    if (typeof lat === 'number' && typeof lng === 'number') {
      await store.run(
        `INSERT INTO location_points (session_id, worker_id, lat, lng, accuracy, speed, source, recorded_at)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
        sessionId,
        workerId,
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
        workerId
      );
      await store.run(
        `UPDATE users SET last_lat = ?, last_lng = ?, last_accuracy = ?, last_seen_at = ? WHERE id = ?`,
        lat,
        lng,
        accuracy,
        nowIso,
        workerId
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

    await logAudit(
      'SESSION_STARTED',
      req.auth.name,
      sessionId,
      `${req.auth.name} ${session.area_name_bn} (ওয়ার্ড ${targetWard})-এ ফিল্ড পাথওয়ে শুরু করেছেন।`,
      {},
      wsId
    );
    broadcast('SESSION_STARTED', { session, lat, lng }, wsId);
    res.status(201).json({ session });
  }));

  app.post('/api/sessions/:id/end', requireAuth, requireRole('super_admin', 'admin', 'sub_admin', 'worker'), asyncHandler(async (req, res) => {
    const { id } = req.params;
    const existing = await store.get('SELECT * FROM field_sessions WHERE id = ? AND workspace_id = ?', id, req.workspaceId);
    if (!existing) return res.status(404).json({ error: 'সেশন পাওয়া যায়নি।' });
    if (req.auth.role === 'worker' && existing.worker_id !== req.auth.id) {
      return res.status(403).json({ error: 'অন্য কর্মীর সেশন বন্ধ করা যাবে না।' });
    }

    const nowIso = new Date().toISOString();
    await store.run(`UPDATE field_sessions SET status = 'ended', ended_at = ? WHERE id = ?`, nowIso, id);
    const updated = await store.get('SELECT * FROM field_sessions WHERE id = ?', id);
    broadcast('SESSION_ENDED', updated, req.workspaceId);
    res.json({ session: updated });
  }));

  app.get('/api/sessions', requireAuth, requireRole('super_admin', 'admin', 'sub_admin', 'worker'), asyncHandler(async (req, res) => {
    const { worker_id, area_id } = req.query;
    let sql = `
      SELECT s.*, w.name as worker_name, w.phone as worker_phone, a.name_bn as area_name_bn, a.name_en as area_name_en
      FROM field_sessions s
      JOIN workers w ON w.id = s.worker_id
      JOIN areas a ON a.id = s.area_id
      WHERE s.workspace_id = ?
    `;
    const params = [req.workspaceId];

    if (req.auth.role === 'worker') {
      sql += ' AND s.worker_id = ?';
      params.push(req.auth.id);
    } else if (worker_id) {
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

  app.get('/api/sessions/:id/pathway', requireAuth, requireRole('super_admin', 'admin', 'sub_admin'), asyncHandler(async (req, res) => {
    const { id } = req.params;
    const session = await store.get(
      `SELECT s.*, w.name as worker_name, w.home_lat, w.home_lng, w.home_label, a.name_bn as area_name_bn, a.name_en as area_name_en,
              a.center_lat as area_center_lat, a.center_lng as area_center_lng, a.radius_m as area_radius_m
       FROM field_sessions s
       JOIN workers w ON w.id = s.worker_id
       JOIN areas a ON a.id = s.area_id
       WHERE s.id = ? AND s.workspace_id = ?`,
      id,
      req.workspaceId
    );
    if (!session) return res.status(404).json({ error: 'সেশন পাওয়া যায়নি।' });

    const points = await store.all(`SELECT * FROM location_points WHERE session_id = ? ORDER BY recorded_at ASC, id ASC`, id);
    const subs = await store.all(
      `SELECT * FROM beneficiaries WHERE session_id = ? AND workspace_id = ? ORDER BY created_at ASC`,
      id,
      req.workspaceId
    );
    res.json({
      session,
      points,
      submissions: subs.map((b) => ({ ...b, fraud_flags: parseFlags(b.fraud_flags) }))
    });
  }));

  app.post('/api/locations', requireAuth, requireRole('super_admin', 'admin', 'sub_admin', 'worker'), asyncHandler(async (req, res) => {
    const body = req.body || {};
    const points = Array.isArray(body.points) ? body.points : [body];
    if (points.length === 0) return res.status(400).json({ error: 'No location points provided' });

    const results = [];
    let latestBroadcast = null;
    const wsId = req.workspaceId;

    for (const pt of points) {
      const { session_id, lat, lng, accuracy = 12, speed = 0, heading = 0, source = 'gps', recorded_at } = pt;
      const worker_id = req.auth.id;
      if (!session_id || typeof lat !== 'number' || typeof lng !== 'number') continue;

      const sesCheck = await store.get(
        'SELECT id FROM field_sessions WHERE id = ? AND workspace_id = ?',
        session_id,
        wsId
      );
      if (!sesCheck) continue;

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
      await store.run(
        `UPDATE users SET last_lat = ?, last_lng = ?, last_accuracy = ?, last_seen_at = ? WHERE id = ?`,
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
      broadcast('WORKER_LOCATION', { ...latestBroadcast, worker }, wsId);
    }

    res.status(201).json({ saved: results.length, points: results });
  }));

  // =====================================================================
  // BENEFICIARIES (Strictly workspace-isolated!)
  // =====================================================================
  app.get('/api/beneficiaries', requireAuth, requireRole('super_admin', 'admin', 'sub_admin'), asyncHandler(async (req, res) => {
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
      WHERE b.workspace_id = ?
    `;
    const params = [req.workspaceId];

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

  app.post('/api/beneficiaries', requireAuth, requireRole('super_admin', 'admin', 'sub_admin', 'worker'), asyncHandler(async (req, res) => {
    const body = req.body || {};
    const worker_id = req.auth.id;
    const wsId = req.workspaceId;

    const {
      session_id,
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

    if (!full_name || !father_or_husband || !para_village) {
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
      `SELECT id, lat, lng, created_at FROM beneficiaries WHERE worker_id = ? AND workspace_id = ? AND created_at >= ?`,
      worker_id,
      wsId,
      cutoffIso
    );

    const cleanNid = String(nid || '').trim();
    const cleanPhone = String(phone || '').trim();

    const duplicateNidRecord = cleanNid
      ? await store.get(`SELECT id, full_name, area_id FROM beneficiaries WHERE workspace_id = ? AND nid = ? AND nid <> '' LIMIT 1`, wsId, cleanNid)
      : null;

    const duplicatePhoneRecord = cleanPhone
      ? await store.get(`SELECT id, full_name, area_id FROM beneficiaries WHERE workspace_id = ? AND phone = ? AND phone <> '' LIMIT 1`, wsId, cleanPhone)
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
        id, session_id, worker_id, area_id, ward_no, workspace_id, full_name, father_or_husband, nid, phone,
        family_members, monthly_income, category, house_type, earner_status, land_status,
        govt_aid_status, govt_aid_program, govt_aid_detail, priority_score, priority_tier,
        para_village, holding_no, notes,
        lat, lng, accuracy, dwell_seconds, form_fill_seconds, steps_since_last_entry,
        photo_lat, photo_lng, photo_captured_at, photo_submit_distance_m, collector_declaration, device_info,
        approach_distance_m, distance_from_area_center_m, within_assigned_area,
        distance_from_worker_home_m, near_worker_home, nearby_submissions_count,
        source, house_photo_path, beneficiary_photo_path, trust_score, fraud_flags, verification_status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      session_id || null,
      worker_id,
      targetAreaId,
      Number(ward_no || worker.assigned_ward_no || 1),
      wsId,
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
      req.auth.name,
      id,
      `${req.auth.name} "${parsed.full_name}" (${parsed.area_name_bn}, ওয়ার্ড ${parsed.ward_no})-এর তথ্য সাবমিট করেছেন।`,
      { trust_score: parsed.trust_score, priority_score: parsed.priority_score },
      wsId
    );
    broadcast('NEW_SUBMISSION', parsed, wsId);

    res.status(201).json({ beneficiary: parsed, evaluation, priority });
  }));

  app.patch('/api/beneficiaries/:id/verify', requireAuth, requireRole('super_admin', 'admin', 'sub_admin'), asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { status, admin_note = '' } = req.body || {};
    if (!['approved', 'flagged', 'rejected', 'pending'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status' });
    }
    const existing = await store.get(
      'SELECT id, full_name FROM beneficiaries WHERE id = ? AND workspace_id = ?',
      id,
      req.workspaceId
    );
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
    await logAudit(
      'ADMIN_VERIFIED',
      req.auth.name,
      id,
      `"${existing.full_name}"-এর স্ট্যাটাস "${status}" করা হয়েছে।`,
      {},
      req.workspaceId
    );
    broadcast('SUBMISSION_VERIFIED', parsed, req.workspaceId);
    res.json({ beneficiary: parsed });
  }));

  app.patch('/api/beneficiaries/:id/peer-verify', requireAuth, requireRole('super_admin', 'admin', 'sub_admin'), asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { peer_verified = true, peer_verified_by = req.auth.name, peer_note = '' } = req.body || {};
    const existing = await store.get(
      'SELECT id, full_name FROM beneficiaries WHERE id = ? AND workspace_id = ?',
      id,
      req.workspaceId
    );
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
    await logAudit(
      'PEER_CROSS_CHECK',
      String(peer_verified_by),
      id,
      `"${existing.full_name}"-এর ক্রস-চেক হালনাগাদ হয়েছে।`,
      {},
      req.workspaceId
    );
    broadcast('SUBMISSION_VERIFIED', parsed, req.workspaceId);
    res.json({ beneficiary: parsed });
  }));

  app.get('/api/audit-logs', requireAuth, requireRole('super_admin', 'admin', 'sub_admin'), asyncHandler(async (req, res) => {
    const logs = await store.all(
      'SELECT * FROM audit_logs WHERE workspace_id = ? ORDER BY id DESC LIMIT 100',
      req.workspaceId
    );
    res.json({ logs });
  }));

  app.get('/api/public-report', requireAuth, requireRole('super_admin', 'admin', 'sub_admin'), asyncHandler(async (req, res) => {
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
      WHERE b.workspace_id = ? AND b.verification_status <> 'rejected' AND b.verification_status <> 'flagged'
    `;
    const params = [req.workspaceId];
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

  app.get('/api/stats', requireAuth, requireRole('super_admin', 'admin', 'sub_admin'), asyncHandler(async (req, res) => {
    const wsId = req.workspaceId;
    const totals = await store.get(
      `SELECT
        COUNT(*) as total_beneficiaries,
        SUM(CASE WHEN verification_status = 'approved' THEN 1 ELSE 0 END) as approved,
        SUM(CASE WHEN verification_status = 'pending' THEN 1 ELSE 0 END) as pending,
        SUM(CASE WHEN verification_status = 'flagged' THEN 1 ELSE 0 END) as flagged,
        SUM(CASE WHEN verification_status = 'rejected' THEN 1 ELSE 0 END) as rejected,
        SUM(CASE WHEN priority_tier = 'critical' AND verification_status <> 'rejected' AND verification_status <> 'flagged' THEN 1 ELSE 0 END) as critical_eligible,
        SUM(CASE WHEN govt_aid_status IN ('stopped', 'transferred') THEN 1 ELSE 0 END) as aid_deprived_count,
        ROUND(AVG(trust_score)) as avg_trust_score
      FROM beneficiaries
      WHERE workspace_id = ?`,
      wsId
    );

    const activeSessions = await store.get(
      `SELECT COUNT(*) as active_sessions, COALESCE(SUM(total_distance_m), 0) as active_distance_m
       FROM field_sessions WHERE workspace_id = ? AND status = 'active'`,
      wsId
    );

    const totalDistance = await store.get(
      `SELECT COALESCE(SUM(total_distance_m), 0) as total_distance_m, COUNT(*) as total_sessions
       FROM field_sessions WHERE workspace_id = ?`,
      wsId
    );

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

  app.get('/api/export/csv', requireAuth, requireRole('super_admin', 'admin', 'sub_admin'), asyncHandler(async (req, res) => {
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
      WHERE b.workspace_id = ?
    `;
    const params = [req.workspaceId];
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
        if (attempt === 2) {
          console.warn(`[Keep-Alive] failed after 2 attempts: ${err.message}`);
        }
      }
    }
  };

  console.log(`[Keep-Alive] Scheduled every ${intervalMin} min -> ${targetUrl}`);
  return setInterval(pingOnce, intervalMs);
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isDirectRun) {
  const PORT = Number(process.env.PORT || 4500);
  createAppServer({ port: PORT })
    .then(({ server, store }) => {
      server.listen(PORT, () => {
        console.log(`\n🚀 ত্রিশাল সহায়তা জরিপ ও লাইভ পাথওয়ে সার্ভার চালু হয়েছে: http://localhost:${PORT} [DB: ${store.engine}]\n`);
        startKeepAliveLoop();
      });
    })
    .catch((err) => {
      console.error('Failed to start server:', err);
      process.exit(1);
    });
}
