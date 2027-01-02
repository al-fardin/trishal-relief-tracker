import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './db.js';

export const SUPER_ADMIN_EMAIL = String(
  process.env.SUPER_ADMIN_EMAIL || 'fardintanvir286@gmail.com'
)
  .trim()
  .toLowerCase();

export const MASTER_WORKSPACE_ID = 'ws-master';

function resolveAuthSecret() {
  if (process.env.AUTH_SECRET && process.env.AUTH_SECRET.trim().length >= 16) {
    return process.env.AUTH_SECRET.trim();
  }
  if (process.env.DATABASE_URL && process.env.DATABASE_URL.trim().length >= 16) {
    return crypto
      .createHash('sha256')
      .update(`trishal-auth-v1:${process.env.DATABASE_URL.trim()}`)
      .digest('hex');
  }
  const secretFile = path.join(DATA_DIR, '.auth-secret');
  try {
    if (fs.existsSync(secretFile)) {
      const existing = fs.readFileSync(secretFile, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(secretFile, generated, { mode: 0o600 });
    return generated;
  } catch {
    return crypto.createHash('sha256').update('trishal-local-dev-secret-v1').digest('hex');
  }
}

const AUTH_SECRET = resolveAuthSecret();

export function normalizeEmail(raw) {
  return String(raw || '').trim().toLowerCase();
}

export function isValidEmail(raw) {
  const email = normalizeEmail(raw);
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

export function hashSecret(plain) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(plain), salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifySecret(plain, storedHash) {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hex] = parts;
  const derived = crypto.scryptSync(String(plain), salt, 64);
  const expected = Buffer.from(hex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function signAuthToken(payload, ttlSeconds = 60 * 60 * 24 * 30) {
  const body = {
    ...payload,
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + ttlSeconds
  };
  const encoded = Buffer.from(JSON.stringify(body)).toString('base64url');
  const sig = crypto.createHmac('sha256', AUTH_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyAuthToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expected = crypto.createHmac('sha256', AUTH_SECRET).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function isSuperAdminEmail(email) {
  return normalizeEmail(email) === SUPER_ADMIN_EMAIL;
}

/**
 * Ensures the `workers` row stays synchronized with a `users` account so
 * foreign keys on `field_sessions`, `location_points`, and `beneficiaries` remain 100% valid.
 */
export async function syncWorkerShadow(store, user, resolved) {
  const roleForWorkers = resolved.role === 'worker' ? 'worker' : 'admin';
  const existing = await store.get('SELECT id FROM workers WHERE id = ?', user.id);
  const areaId = resolved.assigned_area_id || 'trishal-pourashava';
  const wardNo = Number(resolved.assigned_ward_no || 1);
  const wsId = resolved.workspace_id || MASTER_WORKSPACE_ID;

  if (existing) {
    await store.run(
      `UPDATE workers
       SET name = ?, email = ?, role = ?, workspace_id = ?, assigned_area_id = ?, assigned_ward_no = ?, is_active = ?
       WHERE id = ?`,
      user.name,
      user.email,
      roleForWorkers,
      wsId,
      areaId,
      wardNo,
      user.is_active ? 1 : 0,
      user.id
    );
  } else {
    const safePhone = user.phone && user.phone.trim() ? user.phone.trim() : `u-${user.id.slice(-10)}`;
    await store.run(
      `INSERT INTO workers (id, name, email, phone, pin, role, workspace_id, assigned_area_id, assigned_ward_no, admin_status, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', 1, ?)`,
      user.id,
      user.name,
      user.email,
      safePhone,
      'email-auth',
      roleForWorkers,
      wsId,
      areaId,
      wardNo,
      new Date().toISOString()
    );
  }
}

/**
 * Resolves a user's live authoritative role, workspace, and permissions directly from DB.
 * Super Admin (`fardintanvir286@gmail.com`) always resolves as `super_admin`.
 */
export async function resolveUserAccess(store, user) {
  const email = normalizeEmail(user.email);

  if (isSuperAdminEmail(email)) {
    const ws = await store.get('SELECT * FROM workspaces WHERE id = ?', MASTER_WORKSPACE_ID);
    const area = await store.get('SELECT * FROM areas WHERE id = ?', 'trishal-pourashava');
    const resolved = {
      id: user.id,
      name: user.name,
      email,
      phone: user.phone || '',
      role: 'super_admin',
      workspace_id: ws?.id || MASTER_WORKSPACE_ID,
      workspace_name: ws?.name || 'ত্রিশাল মাস্টার ওয়ার্কস্পেস',
      assigned_area_id: area?.id || 'trishal-pourashava',
      assigned_ward_no: 1,
      area_name_bn: area?.name_bn || 'ত্রিশাল পৌরসভা',
      area_name_en: area?.name_en || 'Trishal Pourashava',
      area_center_lat: area?.center_lat || 24.5778,
      area_center_lng: area?.center_lng || 90.3948,
      last_lat: user.last_lat ?? null,
      last_lng: user.last_lng ?? null,
      has_recovery: Boolean(user.recovery_hash),
      permissions: {
        can_manage_admins: true,
        can_manage_sub_admins: true,
        can_manage_workers: true,
        can_view_admin_panel: true,
        can_submit_field_data: true
      }
    };
    await syncWorkerShadow(store, user, resolved);
    return resolved;
  }

  const grant = await store.get(
    `SELECT g.*, w.name as workspace_name, w.is_active as workspace_active,
            a.name_bn as area_name_bn, a.name_en as area_name_en,
            a.center_lat as area_center_lat, a.center_lng as area_center_lng
     FROM email_grants g
     JOIN workspaces w ON w.id = g.workspace_id
     LEFT JOIN areas a ON a.id = g.assigned_area_id
     WHERE LOWER(g.email) = ? AND g.is_active = 1 AND w.is_active = 1`,
    email
  );

  if (!grant) {
    return {
      id: user.id,
      name: user.name,
      email,
      phone: user.phone || '',
      role: 'unassigned',
      workspace_id: null,
      workspace_name: null,
      assigned_area_id: 'trishal-pourashava',
      assigned_ward_no: 1,
      area_name_bn: 'ত্রিশাল পৌরসভা',
      area_name_en: 'Trishal Pourashava',
      area_center_lat: 24.5778,
      area_center_lng: 90.3948,
      last_lat: user.last_lat ?? null,
      last_lng: user.last_lng ?? null,
      has_recovery: Boolean(user.recovery_hash),
      permissions: {
        can_manage_admins: false,
        can_manage_sub_admins: false,
        can_manage_workers: false,
        can_view_admin_panel: false,
        can_submit_field_data: false
      }
    };
  }

  const role = grant.role; // 'admin' | 'sub_admin' | 'worker'
  const resolved = {
    id: user.id,
    name: user.name,
    email,
    phone: user.phone || '',
    role,
    workspace_id: grant.workspace_id,
    workspace_name: grant.workspace_name,
    assigned_area_id: grant.assigned_area_id || 'trishal-pourashava',
    assigned_ward_no: Number(grant.assigned_ward_no || 1),
    area_name_bn: grant.area_name_bn || 'ত্রিশাল পৌরসভা',
    area_name_en: grant.area_name_en || 'Trishal Pourashava',
    area_center_lat: grant.area_center_lat || 24.5778,
    area_center_lng: grant.area_center_lng || 90.3948,
    last_lat: user.last_lat ?? null,
    last_lng: user.last_lng ?? null,
    has_recovery: Boolean(user.recovery_hash),
    permissions: {
      can_manage_admins: false,
      can_manage_sub_admins: role === 'admin',
      can_manage_workers: role === 'admin' || role === 'sub_admin',
      can_view_admin_panel: role === 'admin' || role === 'sub_admin',
      can_submit_field_data: role === 'worker' || role === 'admin' || role === 'sub_admin'
    }
  };
  await syncWorkerShadow(store, user, resolved);
  return resolved;
}
