import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CLINIC_DOCTORS, formatFullDate, getClinicToday, validateDoctorSlot } from '../../src/shared/clinic';
import type {
  AppointmentChangeLog,
  AppointmentWithDetails,
  ChatMessage,
  ChatMessageMetadata,
  ChatSession,
  Doctor,
  PendingAction,
  Profile,
  UserRole,
} from '../../src/shared/types';
import { DEMO_USERS, INITIAL_APPOINTMENTS } from '../seedData';
import {
  type AddChatMessageInput,
  type ClinicStore,
  type CreatePendingActionInput,
  StoreError,
} from './storeInterface';

const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

function signToken(payload: { sub: string; role: UserRole; exp: number }): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyToken(token: string): { sub: string; role: UserRole; exp: number } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!parsed?.sub || !parsed?.role || typeof parsed.exp !== 'number') return null;
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export class SqliteClinicStore implements ClinicStore {
  readonly mode = 'sqlite_local' as const;
  private db: DatabaseSync;

  constructor(dbPath = path.resolve(process.cwd(), 'data', 'shifacare.db')) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.initSchema();
    this.seedInitialIfEmpty();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS profiles (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        full_name TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('PATIENT', 'RECEPTION', 'DOCTOR')),
        phone TEXT,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS doctors (
        id TEXT PRIMARY KEY,
        profile_id TEXT UNIQUE REFERENCES profiles(id) ON DELETE SET NULL,
        name TEXT NOT NULL,
        specialty TEXT NOT NULL,
        working_days TEXT NOT NULL,
        start_time TEXT NOT NULL,
        end_time TEXT NOT NULL,
        slot_duration_minutes INTEGER NOT NULL DEFAULT 30,
        avatar_url TEXT NOT NULL,
        bio TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS appointments (
        id TEXT PRIMARY KEY,
        patient_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        doctor_id TEXT NOT NULL REFERENCES doctors(id) ON DELETE RESTRICT,
        appointment_date TEXT NOT NULL,
        appointment_time TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'BOOKED' CHECK (status IN ('BOOKED', 'CANCELLED', 'COMPLETED')),
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_appointments_unique_active_slot
        ON appointments (doctor_id, appointment_date, appointment_time)
        WHERE status = 'BOOKED';

      CREATE INDEX IF NOT EXISTS idx_appointments_patient_id ON appointments (patient_id);
      CREATE INDEX IF NOT EXISTS idx_appointments_doctor_date ON appointments (doctor_id, appointment_date);

      CREATE TABLE IF NOT EXISTS chat_sessions (
        id TEXT PRIMARY KEY,
        patient_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
        patient_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        sender TEXT NOT NULL CHECK (sender IN ('USER', 'ASSISTANT')),
        content TEXT NOT NULL,
        metadata TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pending_actions (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
        patient_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        action_type TEXT NOT NULL CHECK (action_type IN ('BOOK', 'RESCHEDULE', 'CANCEL')),
        doctor_id TEXT NOT NULL REFERENCES doctors(id) ON DELETE RESTRICT,
        appointment_id TEXT REFERENCES appointments(id) ON DELETE SET NULL,
        previous_doctor_id TEXT REFERENCES doctors(id) ON DELETE SET NULL,
        previous_date TEXT,
        previous_time TEXT,
        proposed_date TEXT NOT NULL,
        proposed_time TEXT NOT NULL,
        notes TEXT,
        status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'CONFIRMED', 'CANCELLED', 'SUPERSEDED')),
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );

      CREATE TABLE IF NOT EXISTS appointment_change_logs (
        id TEXT PRIMARY KEY,
        appointment_id TEXT NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
        patient_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        actor_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        actor_role TEXT NOT NULL CHECK (actor_role IN ('PATIENT', 'RECEPTION', 'DOCTOR')),
        action TEXT NOT NULL CHECK (action IN ('BOOKED', 'RESCHEDULED', 'CANCELLED', 'SEEDED')),
        previous_doctor_id TEXT REFERENCES doctors(id) ON DELETE SET NULL,
        previous_date TEXT,
        previous_time TEXT,
        new_doctor_id TEXT REFERENCES doctors(id) ON DELETE SET NULL,
        new_date TEXT,
        new_time TEXT,
        reason TEXT,
        created_at TEXT NOT NULL
      );
    `);
  }

  private seedInitialIfEmpty(): void {
    const now = new Date().toISOString();
    const upsertProfile = this.db.prepare(`
      INSERT INTO profiles (id, email, full_name, role, phone, password_hash, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        email = excluded.email,
        full_name = excluded.full_name,
        role = excluded.role,
        phone = excluded.phone
    `);

    const countRow = this.db.prepare('SELECT COUNT(*) as cnt FROM profiles').get() as { cnt: number };
    if (countRow.cnt === 0) {
      for (const u of DEMO_USERS) {
        upsertProfile.run(u.id, u.email.toLowerCase(), u.fullName, u.role, u.phone ?? null, hashPassword(u.password), now);
      }
    }

    const upsertDoctor = this.db.prepare(`
      INSERT INTO doctors (id, profile_id, name, specialty, working_days, start_time, end_time, slot_duration_minutes, avatar_url, bio)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        profile_id = excluded.profile_id,
        name = excluded.name,
        specialty = excluded.specialty,
        working_days = excluded.working_days,
        start_time = excluded.start_time,
        end_time = excluded.end_time,
        slot_duration_minutes = excluded.slot_duration_minutes,
        avatar_url = excluded.avatar_url,
        bio = excluded.bio
    `);

    for (const d of CLINIC_DOCTORS) {
      upsertDoctor.run(
        d.id,
        d.profileId ?? null,
        d.name,
        d.specialty,
        JSON.stringify(d.workingDays),
        d.startTime,
        d.endTime,
        d.slotDurationMinutes,
        d.avatarUrl,
        d.bio
      );
    }

    const apptCount = this.db.prepare('SELECT COUNT(*) as cnt FROM appointments').get() as { cnt: number };
    const logCount = this.db.prepare('SELECT COUNT(*) as cnt FROM appointment_change_logs').get() as { cnt: number };
    if (apptCount.cnt === 0 && logCount.cnt === 0) {
      this.insertSeedAppointments(now);
    }
  }

  private insertSeedAppointments(now: string): void {
    const insertAppt = this.db.prepare(`
      INSERT INTO appointments (id, patient_id, doctor_id, appointment_date, appointment_time, status, notes, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'BOOKED', ?, ?, ?)
    `);
    const insertLog = this.db.prepare(`
      INSERT INTO appointment_change_logs (
        id, appointment_id, patient_id, actor_id, actor_role, action,
        new_doctor_id, new_date, new_time, reason, created_at
      ) VALUES (?, ?, ?, 'user_reception', 'RECEPTION', 'SEEDED', ?, ?, ?, ?, ?)
    `);

    for (const seed of INITIAL_APPOINTMENTS) {
      insertAppt.run(
        seed.id,
        seed.patientId,
        seed.doctorId,
        seed.appointmentDate,
        seed.appointmentTime,
        seed.notes ?? null,
        now,
        now
      );
      insertLog.run(
        `log_${crypto.randomUUID()}`,
        seed.id,
        seed.patientId,
        seed.doctorId,
        seed.appointmentDate,
        seed.appointmentTime,
        seed.notes ? `Initial clinic schedule (${seed.notes})` : 'Initial clinic schedule',
        now
      );
    }
  }

  async authenticate(email: string, password: string): Promise<{ token: string; user: Profile } | null> {
    const row = this.db
      .prepare('SELECT id, email, full_name, role, phone, password_hash, created_at FROM profiles WHERE lower(email) = lower(?)')
      .get(email.trim()) as
      | {
          id: string;
          email: string;
          full_name: string;
          role: UserRole;
          phone: string | null;
          password_hash: string;
          created_at: string;
        }
      | undefined;

    if (!row || !verifyPassword(password, row.password_hash)) {
      return null;
    }

    const user: Profile = {
      id: row.id,
      email: row.email,
      fullName: row.full_name,
      role: row.role,
      phone: row.phone,
      createdAt: row.created_at,
    };

    const token = signToken({
      sub: user.id,
      role: user.role,
      exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
    });

    return { token, user };
  }

  async verifySession(token: string): Promise<Profile | null> {
    const payload = verifyToken(token);
    if (!payload) return null;
    const row = this.db
      .prepare('SELECT id, email, full_name, role, phone, created_at FROM profiles WHERE id = ?')
      .get(payload.sub) as
      | { id: string; email: string; full_name: string; role: UserRole; phone: string | null; created_at: string }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      fullName: row.full_name,
      role: row.role,
      phone: row.phone,
      createdAt: row.created_at,
    };
  }

  async getDoctors(): Promise<Doctor[]> {
    const rows = this.db
      .prepare('SELECT id, profile_id, name, specialty, working_days, start_time, end_time, slot_duration_minutes, avatar_url, bio FROM doctors ORDER BY id')
      .all() as Array<{
      id: string;
      profile_id: string | null;
      name: string;
      specialty: string;
      working_days: string;
      start_time: string;
      end_time: string;
      slot_duration_minutes: number;
      avatar_url: string;
      bio: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      profileId: r.profile_id,
      name: r.name,
      specialty: r.specialty,
      workingDays: JSON.parse(r.working_days) as number[],
      startTime: r.start_time,
      endTime: r.end_time,
      slotDurationMinutes: r.slot_duration_minutes,
      avatarUrl: r.avatar_url,
      bio: r.bio,
    }));
  }

  async getPatients(): Promise<Profile[]> {
    const rows = this.db
      .prepare("SELECT id, email, full_name, role, phone, created_at FROM profiles WHERE role = 'PATIENT' ORDER BY full_name")
      .all() as Array<{ id: string; email: string; full_name: string; role: UserRole; phone: string | null; created_at: string }>;
    return rows.map((r) => ({
      id: r.id,
      email: r.email,
      fullName: r.full_name,
      role: r.role,
      phone: r.phone,
      createdAt: r.created_at,
    }));
  }

  private mapAppointmentRow(r: {
    id: string;
    patient_id: string;
    doctor_id: string;
    appointment_date: string;
    appointment_time: string;
    status: 'BOOKED' | 'CANCELLED' | 'COMPLETED';
    notes: string | null;
    created_at: string;
    updated_at: string;
    patient_name: string;
    patient_email: string;
    doctor_name: string;
    doctor_specialty: string;
    doctor_avatar_url: string;
  }): AppointmentWithDetails {
    return {
      id: r.id,
      patientId: r.patient_id,
      doctorId: r.doctor_id,
      appointmentDate: r.appointment_date,
      appointmentTime: r.appointment_time,
      status: r.status,
      notes: r.notes,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      patientName: r.patient_name,
      patientEmail: r.patient_email,
      doctorName: r.doctor_name,
      doctorSpecialty: r.doctor_specialty,
      doctorAvatarUrl: r.doctor_avatar_url,
      fullDateLabel: formatFullDate(r.appointment_date),
    };
  }

  async getAppointmentsForUser(user: Profile): Promise<AppointmentWithDetails[]> {
    const baseSql = `
      SELECT a.*, p.full_name AS patient_name, p.email AS patient_email,
             d.name AS doctor_name, d.specialty AS doctor_specialty, d.avatar_url AS doctor_avatar_url
      FROM appointments a
      JOIN profiles p ON p.id = a.patient_id
      JOIN doctors d ON d.id = a.doctor_id
    `;

    let rows: any[];
    if (user.role === 'RECEPTION') {
      rows = this.db
        .prepare(`${baseSql} ORDER BY a.appointment_date ASC, a.appointment_time ASC`)
        .all();
    } else if (user.role === 'DOCTOR') {
      rows = this.db
        .prepare(`${baseSql} WHERE d.profile_id = ? ORDER BY a.appointment_date ASC, a.appointment_time ASC`)
        .all(user.id);
    } else {
      rows = this.db
        .prepare(`${baseSql} WHERE a.patient_id = ? ORDER BY a.appointment_date ASC, a.appointment_time ASC`)
        .all(user.id);
    }

    return rows.map((r) => this.mapAppointmentRow(r));
  }

  async getAppointmentById(id: string): Promise<AppointmentWithDetails | null> {
    const row = this.db
      .prepare(`
        SELECT a.*, p.full_name AS patient_name, p.email AS patient_email,
               d.name AS doctor_name, d.specialty AS doctor_specialty, d.avatar_url AS doctor_avatar_url
        FROM appointments a
        JOIN profiles p ON p.id = a.patient_id
        JOIN doctors d ON d.id = a.doctor_id
        WHERE a.id = ?
      `)
      .get(id) as any;
    return row ? this.mapAppointmentRow(row) : null;
  }

  async getBookedSlots(doctorId: string, date: string, excludeAppointmentId?: string): Promise<string[]> {
    const rows = excludeAppointmentId
      ? (this.db
          .prepare(
            "SELECT appointment_time FROM appointments WHERE doctor_id = ? AND appointment_date = ? AND status = 'BOOKED' AND id <> ?"
          )
          .all(doctorId, date, excludeAppointmentId) as Array<{ appointment_time: string }>)
      : (this.db
          .prepare(
            "SELECT appointment_time FROM appointments WHERE doctor_id = ? AND appointment_date = ? AND status = 'BOOKED'"
          )
          .all(doctorId, date) as Array<{ appointment_time: string }>);
    return rows.map((r) => r.appointment_time);
  }

  async getChangeLogs(user: Profile, appointmentId?: string): Promise<AppointmentChangeLog[]> {
    const sql = `
      SELECT l.*,
             pat.full_name AS patient_name,
             act.full_name AS actor_name,
             prev_d.name AS previous_doctor_name,
             new_d.name AS new_doctor_name
      FROM appointment_change_logs l
      JOIN profiles pat ON pat.id = l.patient_id
      JOIN profiles act ON act.id = l.actor_id
      LEFT JOIN doctors prev_d ON prev_d.id = l.previous_doctor_id
      LEFT JOIN doctors new_d ON new_d.id = l.new_doctor_id
    `;

    let rows: any[];
    if (user.role === 'RECEPTION') {
      rows = appointmentId
        ? this.db.prepare(`${sql} WHERE l.appointment_id = ? ORDER BY l.created_at DESC`).all(appointmentId)
        : this.db.prepare(`${sql} ORDER BY l.created_at DESC LIMIT 200`).all();
    } else {
      rows = appointmentId
        ? this.db
            .prepare(`${sql} WHERE l.patient_id = ? AND l.appointment_id = ? ORDER BY l.created_at DESC`)
            .all(user.id, appointmentId)
        : this.db
            .prepare(`${sql} WHERE l.patient_id = ? ORDER BY l.created_at DESC LIMIT 100`)
            .all(user.id);
    }

    return rows.map((r) => ({
      id: r.id,
      appointmentId: r.appointment_id,
      patientId: r.patient_id,
      patientName: r.patient_name,
      actorId: r.actor_id,
      actorName: r.actor_name,
      actorRole: r.actor_role,
      action: r.action,
      previousDoctorName: r.previous_doctor_name,
      previousDate: r.previous_date,
      previousTime: r.previous_time,
      newDoctorName: r.new_doctor_name,
      newDate: r.new_date,
      newTime: r.new_time,
      reason: r.reason,
      createdAt: r.created_at,
    }));
  }

  async getOrCreateChatSession(patientId: string): Promise<ChatSession> {
    const existing = this.db
      .prepare('SELECT id, patient_id, title, created_at, updated_at FROM chat_sessions WHERE patient_id = ? ORDER BY updated_at DESC LIMIT 1')
      .get(patientId) as any;

    if (existing) {
      return {
        id: existing.id,
        patientId: existing.patient_id,
        title: existing.title,
        createdAt: existing.created_at,
        updatedAt: existing.updated_at,
      };
    }

    const now = new Date().toISOString();
    const id = `sess_${crypto.randomUUID()}`;
    this.db
      .prepare('INSERT INTO chat_sessions (id, patient_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, patientId, 'ShifaCare Assistant', now, now);

    return {
      id,
      patientId,
      title: 'ShifaCare Assistant',
      createdAt: now,
      updatedAt: now,
    };
  }

  async getChatMessages(sessionId: string, patientId: string): Promise<ChatMessage[]> {
    const rows = this.db
      .prepare('SELECT id, session_id, patient_id, sender, content, metadata, created_at FROM chat_messages WHERE session_id = ? AND patient_id = ? ORDER BY created_at ASC')
      .all(sessionId, patientId) as Array<{
      id: string;
      session_id: string;
      patient_id: string;
      sender: 'USER' | 'ASSISTANT';
      content: string;
      metadata: string | null;
      created_at: string;
    }>;

    // Hydrate current pendingAction status from pending_actions table
    const pendingRows = this.db
      .prepare('SELECT id, status, resolved_at FROM pending_actions WHERE session_id = ? AND patient_id = ?')
      .all(sessionId, patientId) as Array<{ id: string; status: string; resolved_at: string | null }>;
    const statusMap = new Map(pendingRows.map((p) => [p.id, p]));

    return rows.map((r) => {
      const metadata: ChatMessageMetadata | null = r.metadata ? JSON.parse(r.metadata) : null;
      if (metadata?.pendingAction?.id) {
        const live = statusMap.get(metadata.pendingAction.id);
        if (live) {
          metadata.pendingAction.status = live.status as any;
          metadata.pendingAction.resolvedAt = live.resolved_at;
        }
      }
      return {
        id: r.id,
        sessionId: r.session_id,
        patientId: r.patient_id,
        sender: r.sender,
        content: r.content,
        metadata,
        createdAt: r.created_at,
      };
    });
  }

  async addChatMessage(input: AddChatMessageInput): Promise<ChatMessage> {
    const now = new Date().toISOString();
    const id = `msg_${crypto.randomUUID()}`;
    this.db
      .prepare('INSERT INTO chat_messages (id, session_id, patient_id, sender, content, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.sessionId, input.patientId, input.sender, input.content, input.metadata ? JSON.stringify(input.metadata) : null, now);
    this.db.prepare('UPDATE chat_sessions SET updated_at = ? WHERE id = ?').run(now, input.sessionId);

    return {
      id,
      sessionId: input.sessionId,
      patientId: input.patientId,
      sender: input.sender,
      content: input.content,
      metadata: input.metadata ?? null,
      createdAt: now,
    };
  }

  async supersedePendingActions(sessionId: string, patientId: string): Promise<void> {
    const now = new Date().toISOString();
    this.db
      .prepare("UPDATE pending_actions SET status = 'SUPERSEDED', resolved_at = ? WHERE session_id = ? AND patient_id = ? AND status = 'PENDING'")
      .run(now, sessionId, patientId);
  }

  async createPendingAction(input: CreatePendingActionInput): Promise<PendingAction> {
    const now = new Date().toISOString();
    const id = `act_${crypto.randomUUID()}`;
    await this.supersedePendingActions(input.sessionId, input.patientId);

    this.db
      .prepare(`
        INSERT INTO pending_actions (
          id, session_id, patient_id, action_type, doctor_id, appointment_id,
          previous_doctor_id, previous_date, previous_time,
          proposed_date, proposed_time, notes, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?)
      `)
      .run(
        id,
        input.sessionId,
        input.patientId,
        input.actionType,
        input.doctorId,
        input.appointmentId ?? null,
        input.previousDoctorId ?? null,
        input.previousDate ?? null,
        input.previousTime ?? null,
        input.proposedDate,
        input.proposedTime,
        input.notes ?? null,
        now
      );

    return (await this.getPendingAction(id, input.patientId))!;
  }

  private mapPendingAction(r: any): PendingAction {
    return {
      id: r.id,
      sessionId: r.session_id,
      patientId: r.patient_id,
      actionType: r.action_type,
      doctorId: r.doctor_id,
      doctorName: r.doctor_name,
      doctorSpecialty: r.doctor_specialty,
      appointmentId: r.appointment_id,
      previousDoctorId: r.previous_doctor_id,
      previousDoctorName: r.previous_doctor_name,
      previousDate: r.previous_date,
      previousTime: r.previous_time,
      proposedDate: r.proposed_date,
      proposedTime: r.proposed_time,
      notes: r.notes,
      availabilityStatus: 'AVAILABLE',
      status: r.status,
      createdAt: r.created_at,
      resolvedAt: r.resolved_at,
    };
  }

  async getPendingAction(actionId: string, patientId: string): Promise<PendingAction | null> {
    const row = this.db
      .prepare(`
        SELECT pa.*, d.name AS doctor_name, d.specialty AS doctor_specialty,
               pd.name AS previous_doctor_name
        FROM pending_actions pa
        JOIN doctors d ON d.id = pa.doctor_id
        LEFT JOIN doctors pd ON pd.id = pa.previous_doctor_id
        WHERE pa.id = ? AND pa.patient_id = ?
      `)
      .get(actionId, patientId) as any;
    return row ? this.mapPendingAction(row) : null;
  }

  async getLatestPendingAction(sessionId: string, patientId: string): Promise<PendingAction | null> {
    const row = this.db
      .prepare(`
        SELECT pa.*, d.name AS doctor_name, d.specialty AS doctor_specialty,
               pd.name AS previous_doctor_name
        FROM pending_actions pa
        JOIN doctors d ON d.id = pa.doctor_id
        LEFT JOIN doctors pd ON pd.id = pa.previous_doctor_id
        WHERE pa.session_id = ? AND pa.patient_id = ? AND pa.status = 'PENDING'
        ORDER BY pa.created_at DESC LIMIT 1
      `)
      .get(sessionId, patientId) as any;
    return row ? this.mapPendingAction(row) : null;
  }

  async cancelPendingAction(actionId: string, patientId: string): Promise<PendingAction | null> {
    const now = new Date().toISOString();
    const res = this.db
      .prepare("UPDATE pending_actions SET status = 'CANCELLED', resolved_at = ? WHERE id = ? AND patient_id = ? AND status = 'PENDING'")
      .run(now, actionId, patientId);
    if (res.changes === 0) return null;
    return this.getPendingAction(actionId, patientId);
  }

  async confirmPendingAction(
    actionId: string,
    actor: Profile
  ): Promise<{ appointment: AppointmentWithDetails; pendingAction: PendingAction }> {
    const now = new Date().toISOString();
    const clinicToday = getClinicToday();

    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const action = this.db
        .prepare('SELECT * FROM pending_actions WHERE id = ?')
        .get(actionId) as any;

      if (!action) {
        throw new StoreError('NOT_FOUND', 'Pending confirmation request not found.', 404);
      }
      if (action.patient_id !== actor.id && actor.role !== 'RECEPTION') {
        throw new StoreError('FORBIDDEN', 'You are not authorized to confirm this appointment operation.', 403);
      }
      if (action.status !== 'PENDING') {
        throw new StoreError(
          'ALREADY_RESOLVED',
          `This confirmation request is already ${action.status.toLowerCase()}. Please start a new request if needed.`,
          409
        );
      }

      const doctorRow = this.db
        .prepare('SELECT * FROM doctors WHERE id = ?')
        .get(action.doctor_id) as any;
      if (!doctorRow) {
        throw new StoreError('NOT_FOUND', 'Doctor not found.', 404);
      }
      const doctor: Doctor = {
        id: doctorRow.id,
        profileId: doctorRow.profile_id,
        name: doctorRow.name,
        specialty: doctorRow.specialty,
        workingDays: JSON.parse(doctorRow.working_days),
        startTime: doctorRow.start_time,
        endTime: doctorRow.end_time,
        slotDurationMinutes: doctorRow.slot_duration_minutes,
        avatarUrl: doctorRow.avatar_url,
        bio: doctorRow.bio,
      };

      let targetAppointmentId: string;

      if (action.action_type === 'BOOK') {
        const check = validateDoctorSlot(doctor, action.proposed_date, action.proposed_time, clinicToday);
        if (!check.valid) {
          throw new StoreError('INVALID_SLOT', check.reason || 'Requested slot is invalid.', 400);
        }

        const conflict = this.db
          .prepare(
            "SELECT id FROM appointments WHERE doctor_id = ? AND appointment_date = ? AND appointment_time = ? AND status = 'BOOKED'"
          )
          .get(action.doctor_id, action.proposed_date, action.proposed_time);
        if (conflict) {
          throw new StoreError(
            'SLOT_UNAVAILABLE',
            `${doctor.name} on ${formatFullDate(action.proposed_date)} at ${action.proposed_time} was just booked by another patient.`,
            409
          );
        }

        targetAppointmentId = `appt_${crypto.randomUUID()}`;
        this.db
          .prepare(
            `INSERT INTO appointments (id, patient_id, doctor_id, appointment_date, appointment_time, status, notes, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, 'BOOKED', ?, ?, ?)`
          )
          .run(
            targetAppointmentId,
            action.patient_id,
            action.doctor_id,
            action.proposed_date,
            action.proposed_time,
            action.notes ?? null,
            now,
            now
          );

        this.db
          .prepare(
            `INSERT INTO appointment_change_logs (
              id, appointment_id, patient_id, actor_id, actor_role, action,
              new_doctor_id, new_date, new_time, reason, created_at
            ) VALUES (?, ?, ?, ?, ?, 'BOOKED', ?, ?, ?, ?, ?)`
          )
          .run(
            `log_${crypto.randomUUID()}`,
            targetAppointmentId,
            action.patient_id,
            actor.id,
            actor.role,
            action.doctor_id,
            action.proposed_date,
            action.proposed_time,
            action.notes || 'Patient confirmed booking',
            now
          );
      } else if (action.action_type === 'RESCHEDULE') {
        if (!action.appointment_id) {
          throw new StoreError('INVALID_ACTION', 'Missing appointment reference for rescheduling.', 400);
        }
        const existingAppt = this.db
          .prepare('SELECT * FROM appointments WHERE id = ?')
          .get(action.appointment_id) as any;
        if (!existingAppt) {
          throw new StoreError('NOT_FOUND', 'Original appointment no longer exists.', 404);
        }
        if (existingAppt.patient_id !== actor.id && actor.role !== 'RECEPTION') {
          throw new StoreError('FORBIDDEN', 'Cannot modify another patient appointment.', 403);
        }
        if (existingAppt.status !== 'BOOKED') {
          throw new StoreError('INVALID_STATE', 'Only active BOOKED appointments can be rescheduled.', 409);
        }

        const check = validateDoctorSlot(doctor, action.proposed_date, action.proposed_time, clinicToday);
        if (!check.valid) {
          throw new StoreError('INVALID_SLOT', check.reason || 'Proposed reschedule slot is invalid.', 400);
        }

        const conflict = this.db
          .prepare(
            "SELECT id FROM appointments WHERE doctor_id = ? AND appointment_date = ? AND appointment_time = ? AND status = 'BOOKED' AND id <> ?"
          )
          .get(action.doctor_id, action.proposed_date, action.proposed_time, existingAppt.id);
        if (conflict) {
          throw new StoreError(
            'SLOT_UNAVAILABLE',
            `${doctor.name} on ${formatFullDate(action.proposed_date)} at ${action.proposed_time} is already occupied. Your original appointment remains unchanged.`,
            409
          );
        }

        // Update releases the old slot atomically while keeping original intact if anything fails
        this.db
          .prepare(
            'UPDATE appointments SET doctor_id = ?, appointment_date = ?, appointment_time = ?, updated_at = ? WHERE id = ?'
          )
          .run(action.doctor_id, action.proposed_date, action.proposed_time, now, existingAppt.id);

        targetAppointmentId = existingAppt.id;

        this.db
          .prepare(
            `INSERT INTO appointment_change_logs (
              id, appointment_id, patient_id, actor_id, actor_role, action,
              previous_doctor_id, previous_date, previous_time,
              new_doctor_id, new_date, new_time, reason, created_at
            ) VALUES (?, ?, ?, ?, ?, 'RESCHEDULED', ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            `log_${crypto.randomUUID()}`,
            existingAppt.id,
            existingAppt.patient_id,
            actor.id,
            actor.role,
            existingAppt.doctor_id,
            existingAppt.appointment_date,
            existingAppt.appointment_time,
            action.doctor_id,
            action.proposed_date,
            action.proposed_time,
            'Patient confirmed reschedule',
            now
          );
      } else if (action.action_type === 'CANCEL') {
        if (!action.appointment_id) {
          throw new StoreError('INVALID_ACTION', 'Missing appointment reference for cancellation.', 400);
        }
        const existingAppt = this.db
          .prepare('SELECT * FROM appointments WHERE id = ?')
          .get(action.appointment_id) as any;
        if (!existingAppt) {
          throw new StoreError('NOT_FOUND', 'Appointment not found.', 404);
        }
        if (existingAppt.patient_id !== actor.id && actor.role !== 'RECEPTION') {
          throw new StoreError('FORBIDDEN', 'Cannot cancel another patient appointment.', 403);
        }
        if (existingAppt.status !== 'BOOKED') {
          throw new StoreError('INVALID_STATE', 'Appointment is already cancelled or completed.', 409);
        }

        this.db
          .prepare("UPDATE appointments SET status = 'CANCELLED', updated_at = ? WHERE id = ?")
          .run(now, existingAppt.id);

        targetAppointmentId = existingAppt.id;

        this.db
          .prepare(
            `INSERT INTO appointment_change_logs (
              id, appointment_id, patient_id, actor_id, actor_role, action,
              previous_doctor_id, previous_date, previous_time, reason, created_at
            ) VALUES (?, ?, ?, ?, ?, 'CANCELLED', ?, ?, ?, ?, ?)`
          )
          .run(
            `log_${crypto.randomUUID()}`,
            existingAppt.id,
            existingAppt.patient_id,
            actor.id,
            actor.role,
            existingAppt.doctor_id,
            existingAppt.appointment_date,
            existingAppt.appointment_time,
            action.notes || 'Patient confirmed cancellation',
            now
          );
      } else {
        throw new StoreError('INVALID_ACTION', 'Unsupported action type.', 400);
      }

      this.db
        .prepare("UPDATE pending_actions SET status = 'CONFIRMED', resolved_at = ? WHERE id = ?")
        .run(now, actionId);

      this.db.exec('COMMIT;');

      const appointment = (await this.getAppointmentById(targetAppointmentId))!;
      const pendingAction = (await this.getPendingAction(actionId, action.patient_id))!;
      return { appointment, pendingAction };
    } catch (err: any) {
      this.db.exec('ROLLBACK;');
      if (err instanceof StoreError) throw err;
      if (typeof err?.message === 'string' && err.message.includes('UNIQUE constraint failed')) {
        throw new StoreError(
          'SLOT_UNAVAILABLE',
          'That slot was just booked concurrently. Please choose another available time.',
          409
        );
      }
      throw err;
    }
  }

  async resetDemoData(actor: Profile): Promise<void> {
    if (actor.role !== 'RECEPTION') {
      throw new StoreError('FORBIDDEN', 'Only reception staff can reset demo data.', 403);
    }

    const now = new Date().toISOString();
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      this.db.exec('DELETE FROM pending_actions;');
      this.db.exec('DELETE FROM chat_messages;');
      this.db.exec('DELETE FROM chat_sessions;');
      this.db.exec('DELETE FROM appointment_change_logs;');
      this.db.exec('DELETE FROM appointments;');
      this.insertSeedAppointments(now);
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }
}
