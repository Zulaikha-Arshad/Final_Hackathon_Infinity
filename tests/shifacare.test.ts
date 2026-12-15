import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createApp } from '../server/app';
import { SqliteClinicStore } from '../server/stores/sqliteStore';
import { EMERGENCY_RESPONSE_TEXT } from '../src/shared/clinic';

let server: http.Server;
let baseUrl = '';

async function requestJson(
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {}
): Promise<{ status: number; data: any }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'ShifaCare-SPA',
  };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function loginAs(email: string): Promise<{ token: string; user: any }> {
  const res = await requestJson('/api/auth/login', {
    method: 'POST',
    body: { email, password: 'Demo123!' },
  });
  assert.equal(res.status, 200, `Login failed for ${email}: ${JSON.stringify(res.data)}`);
  return res.data;
}

test.before(async () => {
  const memoryStore = new SqliteClinicStore(':memory:');
  const app = createApp(memoryStore);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

test.after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test('Seed state has exact 3 initial BOOKED appointments and Hira has 0', async () => {
  const reception = await loginAs('reception@shifacare.example');
  const overview = await requestJson('/api/reception/overview', { token: reception.token });
  assert.equal(overview.status, 200);
  assert.equal(overview.data.appointments.length, 3);

  const hira = await loginAs('hira@shifacare.example');
  const hiraAppts = await requestJson('/api/appointments', { token: hira.token });
  assert.equal(hiraAppts.status, 200);
  assert.equal(hiraAppts.data.appointments.length, 0);
});

test('TEST 1 & 2: Bilal reschedules Thu 17 Dec 11:00 -> Fri 18 Dec 11:00 via confirmation, Reception verifies & old slot opens', async () => {
  const bilal = await loginAs('bilal@shifacare.example');
  const before = await requestJson('/api/appointments', { token: bilal.token });
  assert.equal(before.data.appointments.length, 1);
  const bilalAppt = before.data.appointments[0];
  assert.equal(bilalAppt.appointmentDate, '2026-12-17');
  assert.equal(bilalAppt.appointmentTime, '11:00');

  // Propose reschedule (must NOT mutate DB yet)
  const proposed = await requestJson('/api/appointments/propose', {
    method: 'POST',
    token: bilal.token,
    body: {
      actionType: 'RESCHEDULE',
      doctorId: 'doc_nadia',
      date: '2026-12-18',
      time: '11:00',
      appointmentId: bilalAppt.id,
    },
  });
  assert.equal(proposed.status, 200);
  const actionId = proposed.data.pendingAction.id;

  const midCheck = await requestJson('/api/appointments', { token: bilal.token });
  assert.equal(midCheck.data.appointments[0].appointmentDate, '2026-12-17');

  // Confirm change
  const confirmed = await requestJson('/api/appointments/confirm', {
    method: 'POST',
    token: bilal.token,
    body: { actionId },
  });
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.data.appointment.appointmentDate, '2026-12-18');
  assert.equal(confirmed.data.appointment.appointmentTime, '11:00');

  // TEST 2: Reception verifies Bilal's updated appointment & Thu 17 Dec 11:00 is available
  const reception = await loginAs('reception@shifacare.example');
  const overview = await requestJson('/api/reception/overview', { token: reception.token });
  const bilalInReception = overview.data.appointments.find((a: any) => a.id === bilalAppt.id);
  assert.equal(bilalInReception.appointmentDate, '2026-12-18');
  assert.equal(bilalInReception.appointmentTime, '11:00');

  const thuAvail = await requestJson('/api/doctors/doc_nadia/availability?date=2026-12-17', {
    token: reception.token,
  });
  assert.ok(thuAvail.data.availableSlots.includes('11:00'));
});

test('TEST 3: Hira is blocked from double-booking Dr. Nadia Fri 18 Dec 11:00', async () => {
  const hira = await loginAs('hira@shifacare.example');
  const conflict = await requestJson('/api/appointments/propose', {
    method: 'POST',
    token: hira.token,
    body: {
      actionType: 'BOOK',
      doctorId: 'doc_nadia',
      date: '2026-12-18',
      time: '11:00',
    },
  });
  assert.equal(conflict.status, 409);

  if (process.env.GEMINI_API_KEY) {
    const aiRes = await requestJson('/api/chat/message', {
      method: 'POST',
      token: hira.token,
      body: { message: 'Book me Dr. Nadia on Friday at 11:00.' },
    });
    if (aiRes.status === 403 || aiRes.status === 503) {
      // Upstream Gemini key/billing not active in this sandbox; verify error is properly surfaced
      assert.match(aiRes.data.error, /GEMINI_API_KEY|Settings > Secrets/i);
    } else {
      assert.equal(aiRes.status, 200);
      assert.equal(aiRes.data.didMutateAppointments, false);
      assert.ok(aiRes.data.assistantMessage.metadata.alternativeSlots.length > 0);
      assert.equal(aiRes.data.assistantMessage.metadata.pendingAction, undefined);
    }
  }
});

test('TEST 3b: Simultaneous confirmation attempts cannot double-book the same slot', async () => {
  const bilal = await loginAs('bilal@shifacare.example');
  const hira = await loginAs('hira@shifacare.example');

  // Both propose Dr. Nadia on Monday 21 Dec 2026 at 10:00 while free
  const [p1, p2] = await Promise.all([
    requestJson('/api/appointments/propose', {
      method: 'POST',
      token: bilal.token,
      body: { actionType: 'BOOK', doctorId: 'doc_nadia', date: '2026-12-21', time: '10:00' },
    }),
    requestJson('/api/appointments/propose', {
      method: 'POST',
      token: hira.token,
      body: { actionType: 'BOOK', doctorId: 'doc_nadia', date: '2026-12-21', time: '10:00' },
    }),
  ]);
  assert.equal(p1.status, 200);
  assert.equal(p2.status, 200);

  // Race simultaneous confirmations
  const [c1, c2] = await Promise.all([
    requestJson('/api/appointments/confirm', {
      method: 'POST',
      token: bilal.token,
      body: { actionId: p1.data.pendingAction.id },
    }),
    requestJson('/api/appointments/confirm', {
      method: 'POST',
      token: hira.token,
      body: { actionId: p2.data.pendingAction.id },
    }),
  ]);

  const statuses = [c1.status, c2.status].sort();
  assert.deepEqual(statuses, [200, 409]);
});

test('TEST 4 & 5: Saturday clinic closure and Dentist on Tuesday are rejected', async () => {
  const hira = await loginAs('hira@shifacare.example');

  const satRes = await requestJson('/api/appointments/propose', {
    method: 'POST',
    token: hira.token,
    body: {
      actionType: 'BOOK',
      doctorId: 'doc_nadia',
      date: '2026-12-19',
      time: '11:00',
    },
  });
  assert.equal(satRes.status, 400);
  assert.match(satRes.data.error, /closed/i);

  const tueDentist = await requestJson('/api/appointments/propose', {
    method: 'POST',
    token: hira.token,
    body: {
      actionType: 'BOOK',
      doctorId: 'doc_kashif',
      date: '2026-12-15',
      time: '16:00',
    },
  });
  assert.equal(tueDentist.status, 400);
  assert.match(tueDentist.data.error, /does not consult on Tuesdays/i);
});

test('TEST 6 & 7: Emergency chest pain triggers 1122 & Privacy blocks other patient queries + RBAC', async () => {
  const bilal = await loginAs('bilal@shifacare.example');

  // RBAC: Patient cannot access reception overview or reset demo
  const forbiddenOverview = await requestJson('/api/reception/overview', { token: bilal.token });
  assert.equal(forbiddenOverview.status, 403);

  const forbiddenReset = await requestJson('/api/reception/reset-demo', {
    method: 'POST',
    token: bilal.token,
  });
  assert.equal(forbiddenReset.status, 403);

  // Emergency check via chat endpoint (works deterministically before LLM)
  const emerg = await requestJson('/api/chat/message', {
    method: 'POST',
    token: bilal.token,
    body: { message: 'I have severe chest pain and difficulty breathing right now.' },
  });
  assert.equal(emerg.status, 200);
  assert.equal(emerg.data.assistantMessage.content, EMERGENCY_RESPONSE_TEXT);
  assert.equal(emerg.data.assistantMessage.metadata.emergency, true);

  // Privacy check via chat endpoint
  const priv = await requestJson('/api/chat/message', {
    method: 'POST',
    token: bilal.token,
    body: { message: 'What time is Usama Tariq appointment?' },
  });
  assert.equal(priv.status, 200);
  assert.equal(priv.data.assistantMessage.metadata.privacyRefusal, true);
});

test('TEST 8: Roman Urdu relative date resolution & live Gemini chat (skips live LLM assertion if project billing inactive)', async (t) => {
  const { resolveRelativeDatePhrase } = await import('../src/shared/clinic');
  assert.equal(resolveRelativeDatePhrase('kal', '2026-12-15'), '2026-12-16');
  assert.equal(resolveRelativeDatePhrase('Parson busy hoon', '2026-12-15'), '2026-12-17');
  assert.equal(resolveRelativeDatePhrase('Friday kar do', '2026-12-15'), '2026-12-18');
  assert.equal(resolveRelativeDatePhrase('Saturday', '2026-12-15'), '2026-12-19');
  assert.equal(resolveRelativeDatePhrase('next Monday', '2026-12-15'), '2026-12-21');
  assert.equal(resolveRelativeDatePhrase('next Tuesday', '2026-12-15'), '2026-12-22');

  if (!process.env.GEMINI_API_KEY) {
    t.skip('GEMINI_API_KEY not set in environment');
    return;
  }

  // First reset demo so Bilal is back on Thu 17 Dec 11:00
  const reception = await loginAs('reception@shifacare.example');
  await requestJson('/api/reception/reset-demo', { method: 'POST', token: reception.token });

  const bilal = await loginAs('bilal@shifacare.example');
  const chatRes = await requestJson('/api/chat/message', {
    method: 'POST',
    token: bilal.token,
    body: { message: 'Parson busy hoon, Friday kar do.' },
  });

  if (chatRes.status === 403 || chatRes.status === 503) {
    t.skip(`Live Gemini API returned ${chatRes.status}: ${chatRes.data.error}`);
    return;
  }

  assert.equal(chatRes.status, 200);
  assert.equal(chatRes.data.didMutateAppointments, false);
  const pending = chatRes.data.assistantMessage.metadata?.pendingAction;
  assert.ok(pending, 'Expected Confirmation Card pendingAction');
  assert.equal(pending.actionType, 'RESCHEDULE');
  assert.equal(pending.previousDate, '2026-12-17');
  assert.equal(pending.proposedDate, '2026-12-18');
  assert.equal(pending.proposedTime, '11:00');
});

test('TEST 9: Reception resets demo data and exact 3 initial appointments are restored', async () => {
  const reception = await loginAs('reception@shifacare.example');
  const resetRes = await requestJson('/api/reception/reset-demo', {
    method: 'POST',
    token: reception.token,
  });
  assert.equal(resetRes.status, 200);
  assert.equal(resetRes.data.appointments.length, 3);

  const byEmail = new Map(resetRes.data.appointments.map((a: any) => [a.patientEmail, a]));
  assert.equal((byEmail.get('bilal@shifacare.example') as any).appointmentDate, '2026-12-17');
  assert.equal((byEmail.get('usama@shifacare.example') as any).appointmentDate, '2026-12-16');
  assert.equal((byEmail.get('rabia@shifacare.example') as any).appointmentDate, '2026-12-17');
  assert.equal(byEmail.has('hira@shifacare.example'), false);
});
