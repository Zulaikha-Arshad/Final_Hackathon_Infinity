import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';
import { CLINIC_DOCTORS } from '../src/shared/clinic';
import { DEMO_USERS, INITIAL_APPOINTMENTS } from '../server/seedData';

const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseSecretKey = process.env.SUPABASE_SECRET_KEY;

if (!supabaseUrl || !supabaseSecretKey) {
  console.error('Error: SUPABASE_URL and SUPABASE_SECRET_KEY must be set before running seed:supabase.');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseSecretKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function seedSupabase() {
  console.log('Seeding ShifaCare demo accounts, doctors, and initial appointments into Supabase...');

  const { data: existingUsersList, error: listError } = await supabase.auth.admin.listUsers({ perPage: 200 });
  if (listError) throw listError;

  const userIdByEmail = new Map<string, string>();
  for (const u of existingUsersList.users) {
    if (u.email) userIdByEmail.set(u.email.toLowerCase(), u.id);
  }

  for (const account of DEMO_USERS) {
    let authUserId = userIdByEmail.get(account.email.toLowerCase());
    if (!authUserId) {
      const { data: created, error: createErr } = await supabase.auth.admin.createUser({
        email: account.email,
        password: account.password,
        email_confirm: true,
        user_metadata: { full_name: account.fullName, role: account.role },
      });
      if (createErr) throw createErr;
      authUserId = created.user.id;
      console.log(`Created Auth user: ${account.email} (${account.role})`);
    } else {
      await supabase.auth.admin.updateUserById(authUserId, {
        password: account.password,
        email_confirm: true,
        user_metadata: { full_name: account.fullName, role: account.role },
      });
      console.log(`Synced Auth user: ${account.email} (${account.role})`);
    }
    userIdByEmail.set(account.email.toLowerCase(), authUserId);

    const { error: profileErr } = await supabase.from('profiles').upsert({
      id: authUserId,
      email: account.email,
      full_name: account.fullName,
      role: account.role,
      phone: account.phone ?? null,
    });
    if (profileErr) throw profileErr;
  }

  for (const doc of CLINIC_DOCTORS) {
    const docEmail =
      doc.id === 'doc_nadia'
        ? 'nadia@shifacare.example'
        : doc.id === 'doc_kashif'
          ? 'kashif@shifacare.example'
          : 'amna@shifacare.example';
    const docProfileId = userIdByEmail.get(docEmail) ?? null;

    const { error: docErr } = await supabase.from('doctors').upsert({
      id: doc.id,
      profile_id: docProfileId,
      name: doc.name,
      specialty: doc.specialty,
      working_days: doc.workingDays,
      start_time: doc.startTime,
      end_time: doc.endTime,
      slot_duration_minutes: doc.slotDurationMinutes,
      avatar_url: doc.avatarUrl,
      bio: doc.bio,
    });
    if (docErr) throw docErr;
  }

  // Clear and restore exact initial demo appointments
  await supabase.from('pending_actions').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  await supabase.from('chat_messages').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  await supabase.from('chat_sessions').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  await supabase.from('appointment_change_logs').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  await supabase.from('appointments').delete().neq('id', '00000000-0000-0000-0000-000000000000');

  const receptionId = userIdByEmail.get('reception@shifacare.example')!;

  for (const seed of INITIAL_APPOINTMENTS) {
    const patientId = userIdByEmail.get(seed.patientEmail.toLowerCase());
    if (!patientId) throw new Error(`Missing patient user ${seed.patientEmail}`);
    const { data: inserted, error: apptErr } = await supabase
      .from('appointments')
      .insert({
        patient_id: patientId,
        doctor_id: seed.doctorId,
        appointment_date: seed.appointmentDate,
        appointment_time: seed.appointmentTime,
        status: 'BOOKED',
        notes: seed.notes ?? null,
      })
      .select('id')
      .single();
    if (apptErr) throw apptErr;

    await supabase.from('appointment_change_logs').insert({
      appointment_id: inserted.id,
      patient_id: patientId,
      actor_id: receptionId,
      actor_role: 'RECEPTION',
      action: 'SEEDED',
      new_doctor_id: seed.doctorId,
      new_date: seed.appointmentDate,
      new_time: seed.appointmentTime,
      reason: seed.notes ? `Initial clinic schedule (${seed.notes})` : 'Initial clinic schedule',
    });
  }

  console.log('Seeded 3 exact initial appointments successfully.');
}

seedSupabase().catch((err) => {
  console.error('Supabase seed failed:', err);
  process.exit(1);
});
