import crypto from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { formatFullDate, getClinicToday, validateDoctorSlot } from '../../src/shared/clinic';
import type {
  AppointmentChangeLog,
  AppointmentWithDetails,
  ChatMessage,
  ChatSession,
  Doctor,
  PendingAction,
  Profile,
} from '../../src/shared/types';
import { INITIAL_APPOINTMENTS } from '../seedData';
import {
  type AddChatMessageInput,
  type ClinicStore,
  type CreatePendingActionInput,
  StoreError,
} from './storeInterface';

export class SupabaseClinicStore implements ClinicStore {
  readonly mode = 'supabase' as const;
  private adminClient: SupabaseClient;
  private url: string;
  private publishableKey: string;

  constructor(url: string, secretKey: string, publishableKey?: string) {
    this.url = url;
    this.publishableKey = publishableKey || secretKey;
    this.adminClient = createClient(url, secretKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }

  private getScopedClient(token: string): SupabaseClient {
    return createClient(this.url, this.publishableKey, {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
  }

  async authenticate(email: string, password: string): Promise<{ token: string; user: Profile } | null> {
    const authClient = createClient(this.url, this.publishableKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data, error } = await authClient.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error || !data.session || !data.user) {
      return null;
    }

    const { data: profile, error: profErr } = await this.adminClient
      .from('profiles')
      .select('*')
      .eq('id', data.user.id)
      .single();

    if (profErr || !profile) return null;

    return {
      token: data.session.access_token,
      user: {
        id: profile.id,
        email: profile.email,
        fullName: profile.full_name,
        role: profile.role,
        phone: profile.phone,
        createdAt: profile.created_at,
      },
    };
  }

  async verifySession(token: string): Promise<Profile | null> {
    const { data, error } = await this.adminClient.auth.getUser(token);
    if (error || !data.user) return null;

    const { data: profile } = await this.adminClient
      .from('profiles')
      .select('*')
      .eq('id', data.user.id)
      .single();
    if (!profile) return null;

    return {
      id: profile.id,
      email: profile.email,
      fullName: profile.full_name,
      role: profile.role,
      phone: profile.phone,
      createdAt: profile.created_at,
    };
  }

  async getDoctors(): Promise<Doctor[]> {
    const { data, error } = await this.adminClient.from('doctors').select('*').order('id');
    if (error) throw new StoreError('DB_ERROR', error.message, 500);
    return (data || []).map((d: any) => ({
      id: d.id,
      profileId: d.profile_id,
      name: d.name,
      specialty: d.specialty,
      workingDays: d.working_days,
      startTime: d.start_time,
      endTime: d.end_time,
      slotDurationMinutes: d.slot_duration_minutes,
      avatarUrl: d.avatar_url,
      bio: d.bio,
    }));
  }

  async getPatients(): Promise<Profile[]> {
    const { data, error } = await this.adminClient
      .from('profiles')
      .select('*')
      .eq('role', 'PATIENT')
      .order('full_name');
    if (error) throw new StoreError('DB_ERROR', error.message, 500);
    return (data || []).map((p: any) => ({
      id: p.id,
      email: p.email,
      fullName: p.full_name,
      role: p.role,
      phone: p.phone,
      createdAt: p.created_at,
    }));
  }

  private mapAppointment(r: any): AppointmentWithDetails {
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
      patientName: r.patient?.full_name || 'Patient',
      patientEmail: r.patient?.email || '',
      doctorName: r.doctor?.name || 'Doctor',
      doctorSpecialty: r.doctor?.specialty || '',
      doctorAvatarUrl: r.doctor?.avatar_url || '',
      fullDateLabel: formatFullDate(r.appointment_date),
    };
  }

  async getAppointmentsForUser(user: Profile): Promise<AppointmentWithDetails[]> {
    let query = this.adminClient
      .from('appointments')
      .select(`
        *,
        patient:profiles!appointments_patient_id_fkey(full_name, email),
        doctor:doctors!appointments_doctor_id_fkey(name, specialty, avatar_url, profile_id)
      `)
      .order('appointment_date', { ascending: true })
      .order('appointment_time', { ascending: true });

    if (user.role === 'PATIENT') {
      query = query.eq('patient_id', user.id);
    } else if (user.role === 'DOCTOR') {
      const { data: doc } = await this.adminClient.from('doctors').select('id').eq('profile_id', user.id).single();
      if (!doc) return [];
      query = query.eq('doctor_id', doc.id);
    }

    const { data, error } = await query;
    if (error) throw new StoreError('DB_ERROR', error.message, 500);
    return (data || []).map((r) => this.mapAppointment(r));
  }

  async getAppointmentById(id: string): Promise<AppointmentWithDetails | null> {
    const { data, error } = await this.adminClient
      .from('appointments')
      .select(`
        *,
        patient:profiles!appointments_patient_id_fkey(full_name, email),
        doctor:doctors!appointments_doctor_id_fkey(name, specialty, avatar_url)
      `)
      .eq('id', id)
      .single();
    if (error || !data) return null;
    return this.mapAppointment(data);
  }

  async getBookedSlots(doctorId: string, date: string, excludeAppointmentId?: string): Promise<string[]> {
    let query = this.adminClient
      .from('appointments')
      .select('appointment_time')
      .eq('doctor_id', doctorId)
      .eq('appointment_date', date)
      .eq('status', 'BOOKED');
    if (excludeAppointmentId) {
      query = query.neq('id', excludeAppointmentId);
    }
    const { data, error } = await query;
    if (error) throw new StoreError('DB_ERROR', error.message, 500);
    return (data || []).map((r: any) => r.appointment_time);
  }

  async getChangeLogs(user: Profile, appointmentId?: string): Promise<AppointmentChangeLog[]> {
    let query = this.adminClient
      .from('appointment_change_logs')
      .select(`
        *,
        patient:profiles!appointment_change_logs_patient_id_fkey(full_name),
        actor:profiles!appointment_change_logs_actor_id_fkey(full_name),
        prev_doc:doctors!appointment_change_logs_previous_doctor_id_fkey(name),
        new_doc:doctors!appointment_change_logs_new_doctor_id_fkey(name)
      `)
      .order('created_at', { ascending: false })
      .limit(200);

    if (user.role !== 'RECEPTION') {
      query = query.eq('patient_id', user.id);
    }
    if (appointmentId) {
      query = query.eq('appointment_id', appointmentId);
    }

    const { data, error } = await query;
    if (error) throw new StoreError('DB_ERROR', error.message, 500);

    return (data || []).map((r: any) => ({
      id: r.id,
      appointmentId: r.appointment_id,
      patientId: r.patient_id,
      patientName: r.patient?.full_name || 'Patient',
      actorId: r.actor_id,
      actorName: r.actor?.full_name || 'System',
      actorRole: r.actor_role,
      action: r.action,
      previousDoctorName: r.prev_doc?.name ?? null,
      previousDate: r.previous_date,
      previousTime: r.previous_time,
      newDoctorName: r.new_doc?.name ?? null,
      newDate: r.new_date,
      newTime: r.new_time,
      reason: r.reason,
      createdAt: r.created_at,
    }));
  }

  async getOrCreateChatSession(patientId: string): Promise<ChatSession> {
    const { data: existing } = await this.adminClient
      .from('chat_sessions')
      .select('*')
      .eq('patient_id', patientId)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existing) {
      return {
        id: existing.id,
        patientId: existing.patient_id,
        title: existing.title,
        createdAt: existing.created_at,
        updatedAt: existing.updated_at,
      };
    }

    const { data: created, error } = await this.adminClient
      .from('chat_sessions')
      .insert({ patient_id: patientId, title: 'ShifaCare Assistant' })
      .select('*')
      .single();
    if (error) throw new StoreError('DB_ERROR', error.message, 500);

    return {
      id: created.id,
      patientId: created.patient_id,
      title: created.title,
      createdAt: created.created_at,
      updatedAt: created.updated_at,
    };
  }

  async getChatMessages(sessionId: string, patientId: string): Promise<ChatMessage[]> {
    const { data, error } = await this.adminClient
      .from('chat_messages')
      .select('*')
      .eq('session_id', sessionId)
      .eq('patient_id', patientId)
      .order('created_at', { ascending: true });
    if (error) throw new StoreError('DB_ERROR', error.message, 500);

    const { data: pendingRows } = await this.adminClient
      .from('pending_actions')
      .select('id, status, resolved_at')
      .eq('session_id', sessionId)
      .eq('patient_id', patientId);
    const statusMap = new Map((pendingRows || []).map((p: any) => [p.id, p]));

    return (data || []).map((r: any) => {
      const metadata = r.metadata || null;
      if (metadata?.pendingAction?.id) {
        const live = statusMap.get(metadata.pendingAction.id);
        if (live) {
          metadata.pendingAction.status = live.status;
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
    const { data, error } = await this.adminClient
      .from('chat_messages')
      .insert({
        session_id: input.sessionId,
        patient_id: input.patientId,
        sender: input.sender,
        content: input.content,
        metadata: input.metadata || {},
      })
      .select('*')
      .single();
    if (error) throw new StoreError('DB_ERROR', error.message, 500);

    await this.adminClient
      .from('chat_sessions')
      .update({ updated_at: new Date().toISOString() })
      .eq('id', input.sessionId);

    return {
      id: data.id,
      sessionId: data.session_id,
      patientId: data.patient_id,
      sender: data.sender,
      content: data.content,
      metadata: data.metadata,
      createdAt: data.created_at,
    };
  }

  async supersedePendingActions(sessionId: string, patientId: string): Promise<void> {
    await this.adminClient
      .from('pending_actions')
      .update({ status: 'SUPERSEDED', resolved_at: new Date().toISOString() })
      .eq('session_id', sessionId)
      .eq('patient_id', patientId)
      .eq('status', 'PENDING');
  }

  async createPendingAction(input: CreatePendingActionInput): Promise<PendingAction> {
    await this.supersedePendingActions(input.sessionId, input.patientId);
    const { data, error } = await this.adminClient
      .from('pending_actions')
      .insert({
        session_id: input.sessionId,
        patient_id: input.patientId,
        action_type: input.actionType,
        doctor_id: input.doctorId,
        appointment_id: input.appointmentId ?? null,
        previous_doctor_id: input.previousDoctorId ?? null,
        previous_date: input.previousDate ?? null,
        previous_time: input.previousTime ?? null,
        proposed_date: input.proposedDate,
        proposed_time: input.proposedTime,
        notes: input.notes ?? null,
        status: 'PENDING',
      })
      .select('id')
      .single();
    if (error) throw new StoreError('DB_ERROR', error.message, 500);
    return (await this.getPendingAction(data.id, input.patientId))!;
  }

  private mapPendingAction(r: any): PendingAction {
    return {
      id: r.id,
      sessionId: r.session_id,
      patientId: r.patient_id,
      actionType: r.action_type,
      doctorId: r.doctor_id,
      doctorName: r.doctor?.name || '',
      doctorSpecialty: r.doctor?.specialty || '',
      appointmentId: r.appointment_id,
      previousDoctorId: r.previous_doctor_id,
      previousDoctorName: r.prev_doc?.name ?? null,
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
    const { data, error } = await this.adminClient
      .from('pending_actions')
      .select(`
        *,
        doctor:doctors!pending_actions_doctor_id_fkey(name, specialty),
        prev_doc:doctors!pending_actions_previous_doctor_id_fkey(name)
      `)
      .eq('id', actionId)
      .eq('patient_id', patientId)
      .maybeSingle();
    if (error || !data) return null;
    return this.mapPendingAction(data);
  }

  async getLatestPendingAction(sessionId: string, patientId: string): Promise<PendingAction | null> {
    const { data, error } = await this.adminClient
      .from('pending_actions')
      .select(`
        *,
        doctor:doctors!pending_actions_doctor_id_fkey(name, specialty),
        prev_doc:doctors!pending_actions_previous_doctor_id_fkey(name)
      `)
      .eq('session_id', sessionId)
      .eq('patient_id', patientId)
      .eq('status', 'PENDING')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data) return null;
    return this.mapPendingAction(data);
  }

  async cancelPendingAction(actionId: string, patientId: string): Promise<PendingAction | null> {
    const { data } = await this.adminClient
      .from('pending_actions')
      .update({ status: 'CANCELLED', resolved_at: new Date().toISOString() })
      .eq('id', actionId)
      .eq('patient_id', patientId)
      .eq('status', 'PENDING')
      .select('id')
      .maybeSingle();
    if (!data) return null;
    return this.getPendingAction(actionId, patientId);
  }

  async confirmPendingAction(
    actionId: string,
    actor: Profile
  ): Promise<{ appointment: AppointmentWithDetails; pendingAction: PendingAction }> {
    const { data: action, error: actErr } = await this.adminClient
      .from('pending_actions')
      .select('*')
      .eq('id', actionId)
      .maybeSingle();

    if (actErr || !action) {
      throw new StoreError('NOT_FOUND', 'Pending confirmation request not found.', 404);
    }
    if (action.patient_id !== actor.id && actor.role !== 'RECEPTION') {
      throw new StoreError('FORBIDDEN', 'You are not authorized to confirm this appointment operation.', 403);
    }
    if (action.status !== 'PENDING') {
      throw new StoreError('ALREADY_RESOLVED', `This confirmation request is already ${action.status.toLowerCase()}.`, 409);
    }

    const doctors = await this.getDoctors();
    const doctor = doctors.find((d) => d.id === action.doctor_id);
    if (!doctor) throw new StoreError('NOT_FOUND', 'Doctor not found.', 404);

    if (action.action_type !== 'CANCEL') {
      const check = validateDoctorSlot(doctor, action.proposed_date, action.proposed_time, getClinicToday());
      if (!check.valid) throw new StoreError('INVALID_SLOT', check.reason || 'Invalid slot.', 400);
    }

    let apptId: string;
    if (action.action_type === 'BOOK') {
      const { data, error } = await this.adminClient.rpc('book_appointment_tx', {
        p_patient_id: action.patient_id,
        p_doctor_id: action.doctor_id,
        p_date: action.proposed_date,
        p_time: action.proposed_time,
        p_notes: action.notes,
        p_actor_id: actor.id,
        p_actor_role: actor.role,
      });
      if (error) {
        const isConflict = error.message.includes('SLOT_UNAVAILABLE');
        throw new StoreError(
          isConflict ? 'SLOT_UNAVAILABLE' : 'DB_ERROR',
          isConflict
            ? `${doctor.name} on ${formatFullDate(action.proposed_date)} at ${action.proposed_time} is already booked.`
            : error.message,
          isConflict ? 409 : 400
        );
      }
      apptId = data;
    } else if (action.action_type === 'RESCHEDULE') {
      const { data, error } = await this.adminClient.rpc('reschedule_appointment_tx', {
        p_appointment_id: action.appointment_id,
        p_patient_id: action.patient_id,
        p_new_doctor_id: action.doctor_id,
        p_new_date: action.proposed_date,
        p_new_time: action.proposed_time,
        p_actor_id: actor.id,
        p_actor_role: actor.role,
      });
      if (error) {
        const isConflict = error.message.includes('SLOT_UNAVAILABLE');
        throw new StoreError(
          isConflict ? 'SLOT_UNAVAILABLE' : 'DB_ERROR',
          isConflict
            ? `${doctor.name} on ${formatFullDate(action.proposed_date)} at ${action.proposed_time} is already occupied.`
            : error.message,
          isConflict ? 409 : 400
        );
      }
      apptId = data;
    } else {
      const { data, error } = await this.adminClient.rpc('cancel_appointment_tx', {
        p_appointment_id: action.appointment_id,
        p_patient_id: action.patient_id,
        p_actor_id: actor.id,
        p_actor_role: actor.role,
        p_reason: action.notes || 'Patient confirmed cancellation',
      });
      if (error) throw new StoreError('DB_ERROR', error.message, 400);
      apptId = data;
    }

    await this.adminClient
      .from('pending_actions')
      .update({ status: 'CONFIRMED', resolved_at: new Date().toISOString() })
      .eq('id', actionId);

    const appointment = (await this.getAppointmentById(apptId))!;
    const pendingAction = (await this.getPendingAction(actionId, action.patient_id))!;
    return { appointment, pendingAction };
  }

  async resetDemoData(actor: Profile): Promise<void> {
    if (actor.role !== 'RECEPTION') {
      throw new StoreError('FORBIDDEN', 'Only reception staff can reset demo data.', 403);
    }

    await this.adminClient.from('pending_actions').delete().neq('id', '00000000-0000-0000-0000-000000000000');
    await this.adminClient.from('chat_messages').delete().neq('id', '00000000-0000-0000-0000-000000000000');
    await this.adminClient.from('chat_sessions').delete().neq('id', '00000000-0000-0000-0000-000000000000');
    await this.adminClient.from('appointment_change_logs').delete().neq('id', '00000000-0000-0000-0000-000000000000');
    await this.adminClient.from('appointments').delete().neq('id', '00000000-0000-0000-0000-000000000000');

    const { data: profiles } = await this.adminClient.from('profiles').select('id, email');
    const byEmail = new Map((profiles || []).map((p: any) => [p.email.toLowerCase(), p.id]));

    for (const seed of INITIAL_APPOINTMENTS) {
      const patientId = byEmail.get(seed.patientEmail.toLowerCase());
      if (!patientId) continue;
      const { data: inserted } = await this.adminClient
        .from('appointments')
        .insert({
          id: crypto.randomUUID(),
          patient_id: patientId,
          doctor_id: seed.doctorId,
          appointment_date: seed.appointmentDate,
          appointment_time: seed.appointmentTime,
          status: 'BOOKED',
          notes: seed.notes ?? null,
        })
        .select('id')
        .single();

      if (inserted) {
        await this.adminClient.from('appointment_change_logs').insert({
          appointment_id: inserted.id,
          patient_id: patientId,
          actor_id: actor.id,
          actor_role: 'RECEPTION',
          action: 'SEEDED',
          new_doctor_id: seed.doctorId,
          new_date: seed.appointmentDate,
          new_time: seed.appointmentTime,
          reason: seed.notes ? `Demo reset (${seed.notes})` : 'Demo reset',
        });
      }
    }
  }
}
