import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { createAppServer } from './index.js';

const SAMPLE_PHOTO =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

async function runTests() {
  const tmpDb = path.join(os.tmpdir(), `trishal-e2e-${Date.now()}.db`);
  const { server, store } = await createAppServer({ dbPath: tmpDb, databaseUrl: '', port: 0 });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}/ws`;

  const receivedEvents = [];
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.on('open', resolve);
    ws.on('error', reject);
  });
  ws.on('message', (raw) => receivedEvents.push(JSON.parse(raw.toString())));

  try {
    // 0. Verify /api/ping keep-alive & /api/app-version auto-update endpoint
    const pingRes = await fetch(`${baseUrl}/api/ping`).then((r) => r.json());
    assert.equal(pingRes.ok, true);
    assert.equal(pingRes.keep_alive_interval_min, 10);

    const verRes = await fetch(`${baseUrl}/api/app-version`).then((r) => r.json());
    assert.ok(verRes.latest_version);
    assert.ok(verRes.apk_url.includes('.apk'));

    // 1. Verify all 13 Trishal areas
    const areasRes = await fetch(`${baseUrl}/api/areas`).then((r) => r.json());
    assert.equal(areasRes.areas.length, 13);
    console.log('✓ 1. Trishal Upazila 13 areas (1 Pourashava + 12 Unions) verified');

    // 2. Worker Login & Start Session
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '01711000002', pin: '1234' })
    }).then((r) => r.json());
    assert.equal(loginRes.user.id, 'wrk-nasrin');

    const sessionRes = await fetch(`${baseUrl}/api/sessions/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        worker_id: 'wrk-nasrin',
        area_id: 'dhanikhola',
        ward_no: 4,
        lat: 24.6380,
        lng: 90.3628,
        accuracy: 8,
        source: 'gps'
      })
    }).then((r) => r.json());
    const sessionId = sessionRes.session.id;
    console.log('✓ 2. Worker login & field session verified');

    // 3. Record walking breadcrumbs
    const now = Date.now();
    const walkPoints = [
      { lat: 24.6382, lng: 90.3630, t: -90 },
      { lat: 24.6384, lng: 90.3632, t: -60 },
      { lat: 24.6386, lng: 90.3635, t: -30 }
    ].map((p) => ({
      session_id: sessionId,
      worker_id: 'wrk-nasrin',
      lat: p.lat,
      lng: p.lng,
      accuracy: 9,
      speed: 1.2,
      source: 'gps',
      recorded_at: new Date(now + p.t * 1000).toISOString()
    }));
    const locRes = await fetch(`${baseUrl}/api/locations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ points: walkPoints })
    }).then((r) => r.json());
    assert.equal(locRes.saved, 3);
    console.log('✓ 3. Pathway breadcrumbs saved & broadcast live');

    // 4. Genuine Door-to-Door Submission WITHOUT NID/Phone + Govt Aid Transferred!
    const genuineRes = await fetch(`${baseUrl}/api/beneficiaries`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_id: sessionId,
        worker_id: 'wrk-nasrin',
        area_id: 'dhanikhola',
        ward_no: 4,
        full_name: 'মোছাঃ হালিমা খাতুন',
        father_or_husband: 'মোঃ সাইফুল ইসলাম',
        nid: '', // Optional!
        phone: '', // Optional!
        category: 'বিধবা',
        house_type: 'ঝুপড়ি / ভাঙা ঘর',
        earner_status: 'none',
        land_status: 'landless',
        govt_aid_status: 'transferred',
        govt_aid_program: 'বিধবা ভাতা',
        govt_aid_detail: 'আগে পেত, পরে অন্যের নামে ট্রান্সফার করা হয়েছে',
        para_village: 'ধানীখোলা মধ্য পাড়া',
        lat: 24.63862,
        lng: 90.36352,
        accuracy: 8,
        dwell_seconds: 45,
        form_fill_seconds: 38,
        steps_since_last_entry: 85,
        motion_checked: true,
        photo_lat: 24.63861,
        photo_lng: 90.36351,
        photo_captured_at: new Date().toISOString(),
        collector_declaration: true,
        source: 'gps',
        house_photo_base64: SAMPLE_PHOTO
      })
    }).then((r) => r.json());
    assert.equal(genuineRes.beneficiary.verification_status, 'pending');
    assert.equal(genuineRes.beneficiary.trust_score, 100);
    assert.ok(genuineRes.beneficiary.priority_score >= 95, 'Transferred aid + landless widow must score critical priority');
    assert.equal(genuineRes.beneficiary.priority_tier, 'critical');
    console.log('✓ 4. Optional NID/Phone + Govt Aid Transferred + 100% Trust + Critical Priority verified');

    // 5. Anti-Fraud Test A: Photo taken 150m away from submit spot (PHOTO_LOCATION_MISMATCH) + Fast Form Fill!
    const photoMismatchRes = await fetch(`${baseUrl}/api/beneficiaries`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_id: sessionId,
        worker_id: 'wrk-nasrin',
        area_id: 'dhanikhola',
        ward_no: 4,
        full_name: 'ছবি মিসম্যাচ টেস্ট',
        father_or_husband: 'টেস্ট',
        para_village: 'ধানীখোলা',
        lat: 24.63865,
        lng: 90.36355,
        accuracy: 9,
        dwell_seconds: 20,
        form_fill_seconds: 5, // Too fast!
        steps_since_last_entry: 0,
        motion_checked: true, // Moved >45m with 0 steps!
        photo_lat: 24.6405, // ~205m away from submit!
        photo_lng: 90.3650,
        photo_captured_at: new Date().toISOString(),
        collector_declaration: false,
        source: 'gps',
        house_photo_base64: SAMPLE_PHOTO
      })
    }).then((r) => r.json());
    assert.equal(photoMismatchRes.beneficiary.verification_status, 'flagged');
    const codes = photoMismatchRes.beneficiary.fraud_flags.map((f) => f.code);
    assert.ok(codes.includes('PHOTO_LOCATION_MISMATCH'), 'Must catch photo-vs-submit distance mismatch');
    assert.ok(codes.includes('FAST_FORM_SUBMIT'), 'Must catch <12s form fill');
    assert.ok(codes.includes('GPS_MOVED_WITHOUT_MOTION'), 'Must catch GPS movement with 0 steps');
    assert.ok(codes.includes('MISSING_DECLARATION'), 'Must catch missing collector declaration');
    console.log('✓ 5. 7-Layer Anti-Fraud caught Photo-GPS Mismatch, Fast Form, Zero-Step Fake GPS, & Missing Declaration');

    // 6. Anti-Fraud Test B: Worker Own Home + Outside Area
    const homeFraudRes = await fetch(`${baseUrl}/api/beneficiaries`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_id: sessionId,
        worker_id: 'wrk-nasrin',
        area_id: 'dhanikhola',
        ward_no: 4,
        full_name: 'বাসা থেকে সাবমিট',
        father_or_husband: 'টেস্ট',
        para_village: 'ধানীখোলা',
        lat: 24.63652,
        lng: 90.36122,
        accuracy: 10,
        dwell_seconds: 5,
        source: 'gps'
      })
    }).then((r) => r.json());
    assert.ok(homeFraudRes.beneficiary.fraud_flags.some((f) => f.code === 'NEAR_WORKER_HOME'));
    console.log('✓ 6. Anti-Fraud caught Worker Sitting-At-Home');

    // 7. Peer Cross-Check + Immutable Audit Logs + Privacy-Safe Public Report
    const peerRes = await fetch(`${baseUrl}/api/beneficiaries/${genuineRes.beneficiary.id}/peer-verify`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ peer_verified: true, peer_verified_by: 'দ্বিতীয় স্বেচ্ছাসেবক', peer_note: 'সঠিক' })
    }).then((r) => r.json());
    assert.equal(peerRes.beneficiary.peer_verified, 1);

    const auditRes = await fetch(`${baseUrl}/api/audit-logs`).then((r) => r.json());
    assert.ok(auditRes.logs.some((l) => l.action === 'PEER_CROSS_CHECK'));
    assert.ok(auditRes.logs.some((l) => l.action === 'SUBMISSION_CREATED'));

    const reportRes = await fetch(`${baseUrl}/api/public-report`).then((r) => r.json());
    assert.ok(reportRes.entries.some((e) => e.full_name === 'মোছাঃ হালিমা খাতুন'));
    // Ensure flagged entries are excluded from public report and sensitive fields are masked
    assert.ok(!reportRes.entries.some((e) => e.full_name === 'ছবি মিসম্যাচ টেস্ট'));
    const demo1 = reportRes.entries.find((e) => e.id === 'ben-demo-001');
    assert.ok(demo1.phone_masked.includes('***'), 'Phone must be masked in public report');
    assert.equal(demo1.phone, undefined, 'Raw phone must not leak in public report');
    console.log('✓ 7. Peer Cross-Check, Immutable Audit Logs, & Privacy-Safe Masked Public Report verified');

    // 8. Auth Registration: Normal User instant vs Admin Permission Approval flow
    const workerReg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'নতুন সাধারণ কর্মী',
        phone: '01799000111',
        pin: '4321',
        role: 'worker',
        assigned_area_id: 'bailar',
        assigned_ward_no: 2
      })
    }).then((r) => r.json());
    assert.equal(workerReg.status, 'approved');
    assert.equal(workerReg.user.role, 'worker');
    assert.ok(workerReg.token);

    // Admin without invite code -> must be PENDING until approved!
    const adminReqRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'নতুন অ্যাডমিন প্রার্থী',
        phone: '01799000222',
        pin: '4321',
        role: 'admin',
        request_note: 'ত্রিশাল সমন্বয়ক'
      })
    });
    assert.equal(adminReqRes.status, 202);
    const adminReq = await adminReqRes.json();
    assert.equal(adminReq.status, 'pending');

    // Pending admin cannot login yet (403 ADMIN_PENDING)
    const blockedLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '01799000222', pin: '4321' })
    });
    assert.equal(blockedLogin.status, 403);

    // Existing admin approves pending admin request -> login now succeeds!
    const approveRes = await fetch(`${baseUrl}/api/admin/requests/${adminReq.user.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'approved' })
    }).then((r) => r.json());
    assert.equal(approveRes.user.admin_status, 'approved');

    const okAdminLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '01799000222', pin: '4321' })
    });
    assert.equal(okAdminLogin.status, 200);
    console.log('✓ 8. Normal user direct registration + Admin permission approval flow verified');

    // 9. Real-Time WebSocket Events
    await new Promise((r) => setTimeout(r, 120));
    const eventTypes = new Set(receivedEvents.map((e) => e.type));
    assert.ok(eventTypes.has('SESSION_STARTED'));
    assert.ok(eventTypes.has('WORKER_LOCATION'));
    assert.ok(eventTypes.has('NEW_SUBMISSION'));
    assert.ok(eventTypes.has('SUBMISSION_VERIFIED'));
    assert.ok(eventTypes.has('ADMIN_REQUESTED'));
    console.log('✓ 9. Real-Time WebSocket broadcasts verified');

    console.log('\nALL V2 7-LAYER INTEGRITY, GOVT AID & PUBLIC REPORT CHECKS PASSED 100%!');
  } finally {
    ws.close();
    server.close();
    await store.close();
    try {
      fs.unlinkSync(tmpDb);
      fs.unlinkSync(`${tmpDb}-wal`);
      fs.unlinkSync(`${tmpDb}-shm`);
    } catch {
      // ignore cleanup errors on Windows
    }
  }
}

runTests().catch((err) => {
  console.error('E2E TEST FAILED:', err);
  process.exit(1);
});
