import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { createAppServer } from './index.js';

async function runTests() {
  const tmpDb = path.join(os.tmpdir(), `trishal-rbac-test-${Date.now()}.db`);
  const { server, store, wss } = await createAppServer({ dbPath: tmpDb, databaseUrl: '', port: 0 });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  const req = async (method, urlPath, body, token, extraHeaders = {}) => {
    const headers = { 'Content-Type': 'application/json', ...extraHeaders };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${base}${urlPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const text = await res.text();
    let json = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { raw: text };
    }
    return { status: res.status, json };
  };

  try {
    // 1. Trishal 13 areas present
    const areasRes = await req('GET', '/api/areas');
    assert.equal(areasRes.status, 200);
    assert.equal(areasRes.json.areas.length, 13);
    console.log('✓ 1. Trishal 13 areas verified');

    // 2. Super Admin (fardintanvir286@gmail.com) creates account -> immediately super_admin
    const superReg = await req('POST', '/api/auth/register', {
      name: 'Fardin Tanvir',
      email: 'fardintanvir286@gmail.com',
      password: 'MasterPassword123',
      recovery_answer: 'trishal-home'
    });
    assert.equal(superReg.status, 201);
    assert.equal(superReg.json.user.role, 'super_admin');
    assert.equal(superReg.json.user.permissions.can_manage_admins, true);
    const superToken = superReg.json.token;
    console.log('✓ 2. Master Super Admin (fardintanvir286@gmail.com) verified');

    // 3. Random unassigned user registers -> zero access (403 everywhere!)
    const unReg = await req('POST', '/api/auth/register', {
      name: 'Admin B (Pre-Registered)',
      email: 'adminb@trishal.org',
      password: 'PasswordB123',
      recovery_answer: 'mymensingh'
    });
    assert.equal(unReg.status, 201);
    assert.equal(unReg.json.user.role, 'unassigned');
    const adminBToken = unReg.json.token;

    assert.equal((await req('GET', '/api/beneficiaries', undefined, adminBToken)).status, 403);
    assert.equal((await req('GET', '/api/super/overview', undefined, adminBToken)).status, 403);
    assert.equal((await req('POST', '/api/sessions/start', { area_id: 'bailar', ward_no: 1 }, adminBToken)).status, 403);
    console.log('✓ 3. Unassigned account strictly blocked from all protected routes (403)');

    // 4. Super Admin grants Admin A (BEFORE signup) AND Admin B (AFTER signup -> auto-upgrade!)
    const grantA = await req('POST', '/api/super/admins', {
      email: 'admina@trishal.org',
      workspace_name: 'ওয়ার্কস্পেস এ (পৌরসভা)'
    }, superToken);
    assert.equal(grantA.status, 201);

    const grantB = await req('POST', '/api/super/admins', {
      email: 'adminb@trishal.org',
      workspace_name: 'ওয়ার্কস্পেস বি (বৈলর)'
    }, superToken);
    assert.equal(grantB.status, 201);
    assert.equal(grantB.json.account_exists, true);
    assert.notEqual(grantA.json.workspace.id, grantB.json.workspace.id);

    // Admin A registers AFTER grant -> immediately enters Admin Panel with Workspace A
    const regA = await req('POST', '/api/auth/register', {
      name: 'Admin A',
      email: 'admina@trishal.org',
      password: 'PasswordA123'
    });
    assert.equal(regA.status, 201);
    assert.equal(regA.json.user.role, 'admin');
    assert.equal(regA.json.user.workspace_id, grantA.json.workspace.id);
    const adminAToken = regA.json.token;

    // Admin B calls /api/auth/me -> immediately upgraded to Admin with Workspace B!
    const meB = await req('GET', '/api/auth/me', undefined, adminBToken);
    assert.equal(meB.status, 200);
    assert.equal(meB.json.user.role, 'admin');
    assert.equal(meB.json.user.workspace_id, grantB.json.workspace.id);
    console.log('✓ 4. Pre-signup & post-signup Admin grants + isolated Workspaces verified');

    // 5. Strict RBAC boundary: Normal Admin CANNOT see/call Super Admin APIs
    assert.equal((await req('GET', '/api/super/overview', undefined, adminAToken)).status, 403);
    assert.equal((await req('POST', '/api/super/admins', { email: 'hack@trishal.org' }, adminAToken)).status, 403);
    console.log('✓ 5. Normal Admin strictly blocked from Super Admin endpoints (403)');

    // 6. Admin A adds Sub-Admin A & Worker A; Admin B adds Worker B
    const addSubA = await req('POST', '/api/workspace/members', {
      email: 'suba@trishal.org',
      role: 'sub_admin'
    }, adminAToken);
    assert.equal(addSubA.status, 201);

    const addWrkA = await req('POST', '/api/workspace/members', {
      email: 'workera@trishal.org',
      role: 'worker',
      assigned_area_id: 'trishal-pourashava',
      assigned_ward_no: 3
    }, adminAToken);
    assert.equal(addWrkA.status, 201);

    const addWrkB = await req('POST', '/api/workspace/members', {
      email: 'workerb@trishal.org',
      role: 'worker',
      assigned_area_id: 'bailar',
      assigned_ward_no: 2
    }, adminBToken);
    assert.equal(addWrkB.status, 201);

    const regSubA = await req('POST', '/api/auth/register', { name: 'Sub Admin A', email: 'suba@trishal.org', password: 'SubPassword1' });
    assert.equal(regSubA.json.user.role, 'sub_admin');
    assert.equal(regSubA.json.user.workspace_id, grantA.json.workspace.id);
    const subAToken = regSubA.json.token;

    // Sub-Admin A CANNOT add another Sub-Admin or access Super Admin!
    assert.equal((await req('POST', '/api/workspace/members', { email: 'sub2@trishal.org', role: 'sub_admin' }, subAToken)).status, 403);
    assert.equal((await req('GET', '/api/super/overview', undefined, subAToken)).status, 403);

    const regWrkA = await req('POST', '/api/auth/register', { name: 'Worker A', email: 'workera@trishal.org', password: 'WrkPassword1' });
    assert.equal(regWrkA.json.user.role, 'worker');
    const wrkAToken = regWrkA.json.token;

    const regWrkB = await req('POST', '/api/auth/register', { name: 'Worker B', email: 'workerb@trishal.org', password: 'WrkPassword2' });
    assert.equal(regWrkB.json.user.role, 'worker');
    const wrkBToken = regWrkB.json.token;

    // Worker A CANNOT access admin panel endpoints!
    assert.equal((await req('GET', '/api/beneficiaries', undefined, wrkAToken)).status, 403);
    assert.equal((await req('GET', '/api/workspace/members', undefined, wrkAToken)).status, 403);
    console.log('✓ 6. Sub-Admin & Worker strict role boundaries verified (403)');

    // 7. Tenant-Scoped WebSocket + Field Submission Isolation
    const wsEventsA = [];
    const wsEventsB = [];
    const wsA = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(adminAToken)}`);
    const wsB = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(adminBToken)}`);
    wsA.on('message', (d) => wsEventsA.push(JSON.parse(d.toString())));
    wsB.on('message', (d) => wsEventsB.push(JSON.parse(d.toString())));
    await new Promise((r) => setTimeout(r, 150));

    const sesA = await req('POST', '/api/sessions/start', {
      area_id: 'trishal-pourashava',
      ward_no: 3,
      lat: 24.5781,
      lng: 90.3951
    }, wrkAToken);
    assert.equal(sesA.status, 201);

    const nowMs = Date.now();
    await req('POST', '/api/locations', {
      points: [
        { session_id: sesA.json.session.id, lat: 24.5784, lng: 90.3954, accuracy: 8, recorded_at: new Date(nowMs + 40_000).toISOString() },
        { session_id: sesA.json.session.id, lat: 24.5787, lng: 90.3957, accuracy: 7, recorded_at: new Date(nowMs + 80_000).toISOString() }
      ]
    }, wrkAToken);

    const subBenA = await req('POST', '/api/beneficiaries', {
      session_id: sesA.json.session.id,
      area_id: 'trishal-pourashava',
      ward_no: 3,
      full_name: 'রহিমা খাতুন (স্পেস-এ)',
      father_or_husband: 'মৃত করিম',
      para_village: 'দরীরামপুর',
      category: 'বিধবা',
      house_type: 'ঝুপড়ি / ভাঙা ঘর',
      govt_aid_status: 'transferred',
      lat: 24.5787,
      lng: 90.3957,
      accuracy: 8,
      dwell_seconds: 35,
      form_fill_seconds: 25,
      steps_since_last_entry: 70,
      motion_checked: true,
      collector_declaration: true,
      photo_lat: 24.5787,
      photo_lng: 90.3957,
      photo_captured_at: new Date().toISOString(),
      house_photo_base64: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg=='
    }, wrkAToken);
    assert.equal(subBenA.status, 201);
    assert.equal(subBenA.json.beneficiary.trust_score, 100);

    // Worker B submits in Workspace B
    const subBenB = await req('POST', '/api/beneficiaries', {
      area_id: 'bailar',
      ward_no: 2,
      full_name: 'জসিম উদ্দিন (স্পেস-বি)',
      father_or_husband: 'রফিক',
      para_village: 'বৈলর বাজার',
      category: 'দিনমজুর',
      house_type: 'কাঁচা ঘর',
      lat: 24.6305,
      lng: 90.3848,
      accuracy: 9,
      dwell_seconds: 30,
      form_fill_seconds: 20,
      steps_since_last_entry: 55,
      motion_checked: true
    }, wrkBToken);
    assert.equal(subBenB.status, 201);

    await new Promise((r) => setTimeout(r, 150));

    // Verify COMPLETE data space isolation!
    const listA = await req('GET', '/api/beneficiaries', undefined, adminAToken);
    const listSubA = await req('GET', '/api/beneficiaries', undefined, subAToken);
    const listB = await req('GET', '/api/beneficiaries', undefined, adminBToken);

    assert.equal(listA.json.beneficiaries.length, 1);
    assert.equal(listA.json.beneficiaries[0].full_name, 'রহিমা খাতুন (স্পেস-এ)');
    assert.equal(listSubA.json.beneficiaries.length, 1);
    assert.equal(listB.json.beneficiaries.length, 1);
    assert.equal(listB.json.beneficiaries[0].full_name, 'জসিম উদ্দিন (স্পেস-বি)');

    // Admin A CANNOT verify Workspace B's beneficiary!
    assert.equal(
      (await req('PATCH', `/api/beneficiaries/${subBenB.json.beneficiary.id}/verify`, { status: 'approved' }, adminAToken)).status,
      404
    );

    // Tenant-scoped WebSockets: Admin B NEVER received Admin A's NEW_SUBMISSION!
    assert.ok(wsEventsA.some((e) => e.type === 'NEW_SUBMISSION' && e.payload.full_name === 'রহিমা খাতুন (স্পেস-এ)'));
    assert.ok(!wsEventsB.some((e) => e.type === 'NEW_SUBMISSION' && e.payload.full_name === 'রহিমা খাতুন (স্পেস-এ)'));
    wsA.close();
    wsB.close();
    console.log('✓ 7. Multi-Tenant Data Space & Real-Time WebSocket isolation verified 100%');

    // 8. Forgot Password + Reset via Recovery Answer AND via Admin 6-digit Reset Code
    const forgotRes = await req('POST', '/api/auth/forgot-password', { email: 'workera@trishal.org' });
    assert.equal(forgotRes.status, 200);

    // Admin A sees active reset code for their worker in /api/workspace/members (Admin B does NOT!)
    const memA = await req('GET', '/api/workspace/members', undefined, adminAToken);
    const memB = await req('GET', '/api/workspace/members', undefined, adminBToken);
    assert.equal(memA.json.active_resets.length, 1);
    assert.equal(memB.json.active_resets.length, 0);
    const otpCode = memA.json.active_resets[0].code;

    const resetViaCode = await req('POST', '/api/auth/reset-password', {
      email: 'workera@trishal.org',
      code: otpCode,
      new_password: 'NewWrkPassword99'
    });
    assert.equal(resetViaCode.status, 200);

    const loginNew = await req('POST', '/api/auth/login', { email: 'workera@trishal.org', password: 'NewWrkPassword99' });
    assert.equal(loginNew.status, 200);

    // Reset via personal recovery_answer (Super Admin)
    const resetViaRecovery = await req('POST', '/api/auth/reset-password', {
      email: 'fardintanvir286@gmail.com',
      recovery_answer: 'trishal-home',
      new_password: 'SuperNewPassword99'
    });
    assert.equal(resetViaRecovery.status, 200);
    assert.equal((await req('POST', '/api/auth/login', { email: 'fardintanvir286@gmail.com', password: 'SuperNewPassword99' })).status, 200);
    console.log('✓ 8. Forgot Password & Reset (Admin 6-digit OTP + Personal Recovery) verified');

    console.log('\nALL MULTI-TENANT RBAC, ISOLATED WORKSPACE & AUTH TESTS PASSED 100%!');
  } finally {
    wss.clients.forEach((c) => c.terminate());
    wss.close();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    await store.close();
    try {
      fs.unlinkSync(tmpDb);
    } catch {}
  }
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
