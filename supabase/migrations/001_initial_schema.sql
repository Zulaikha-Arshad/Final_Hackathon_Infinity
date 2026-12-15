-- ShifaCare Family Clinic - Supabase PostgreSQL Schema, RLS, and Transactional RPCs
-- Run via Supabase SQL Editor or `supabase db push`

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. PROFILES TABLE
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT UNIQUE NOT NULL,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('PATIENT', 'RECEPTION', 'DOCTOR')),
  phone TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. DOCTORS TABLE
CREATE TABLE IF NOT EXISTS public.doctors (
  id TEXT PRIMARY KEY,
  profile_id UUID UNIQUE REFERENCES public.profiles(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  specialty TEXT NOT NULL,
  working_days INTEGER[] NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  slot_duration_minutes INTEGER NOT NULL DEFAULT 30,
  avatar_url TEXT NOT NULL,
  bio TEXT NOT NULL DEFAULT ''
);

-- 3. APPOINTMENTS TABLE
CREATE TABLE IF NOT EXISTS public.appointments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  doctor_id TEXT NOT NULL REFERENCES public.doctors(id) ON DELETE RESTRICT,
  appointment_date DATE NOT NULL,
  appointment_time TEXT NOT NULL CHECK (appointment_time ~ '^\d{2}:\d{2}$'),
  status TEXT NOT NULL DEFAULT 'BOOKED' CHECK (status IN ('BOOKED', 'CANCELLED', 'COMPLETED')),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- CRITICAL DOUBLE-BOOKING PROTECTION:
-- Database-level partial unique index guarantees two active BOOKED appointments
-- can never occupy the same doctor, date, and time simultaneously.
CREATE UNIQUE INDEX IF NOT EXISTS idx_appointments_unique_active_slot
  ON public.appointments (doctor_id, appointment_date, appointment_time)
  WHERE status = 'BOOKED';

CREATE INDEX IF NOT EXISTS idx_appointments_patient_id ON public.appointments (patient_id);
CREATE INDEX IF NOT EXISTS idx_appointments_doctor_date ON public.appointments (doctor_id, appointment_date);

-- 4. CHAT SESSIONS & MESSAGES
CREATE TABLE IF NOT EXISTS public.chat_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'Clinic Booking Assistant',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.chat_sessions(id) ON DELETE CASCADE,
  patient_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  sender TEXT NOT NULL CHECK (sender IN ('USER', 'ASSISTANT')),
  content TEXT NOT NULL,
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_session ON public.chat_messages (session_id, created_at);

-- 5. PENDING CONFIRMATION ACTIONS (prevents stale "yes" confirmation)
CREATE TABLE IF NOT EXISTS public.pending_actions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.chat_sessions(id) ON DELETE CASCADE,
  patient_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  action_type TEXT NOT NULL CHECK (action_type IN ('BOOK', 'RESCHEDULE', 'CANCEL')),
  doctor_id TEXT NOT NULL REFERENCES public.doctors(id) ON DELETE RESTRICT,
  appointment_id UUID REFERENCES public.appointments(id) ON DELETE SET NULL,
  previous_doctor_id TEXT REFERENCES public.doctors(id) ON DELETE SET NULL,
  previous_date DATE,
  previous_time TEXT,
  proposed_date DATE NOT NULL,
  proposed_time TEXT NOT NULL,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'CONFIRMED', 'CANCELLED', 'SUPERSEDED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_pending_actions_patient ON public.pending_actions (patient_id, status);

-- 6. APPOINTMENT CHANGE AUDIT LOGS
CREATE TABLE IF NOT EXISTS public.appointment_change_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_id UUID NOT NULL REFERENCES public.appointments(id) ON DELETE CASCADE,
  patient_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  actor_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  actor_role TEXT NOT NULL CHECK (actor_role IN ('PATIENT', 'RECEPTION', 'DOCTOR')),
  action TEXT NOT NULL CHECK (action IN ('BOOKED', 'RESCHEDULED', 'CANCELLED', 'SEEDED')),
  previous_doctor_id TEXT REFERENCES public.doctors(id) ON DELETE SET NULL,
  previous_date DATE,
  previous_time TEXT,
  new_doctor_id TEXT REFERENCES public.doctors(id) ON DELETE SET NULL,
  new_date DATE,
  new_time TEXT,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_change_logs_appointment ON public.appointment_change_logs (appointment_id, created_at DESC);

-- 7. ROW LEVEL SECURITY (RLS)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doctors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pending_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointment_change_logs ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT
LANGUAGE SQL
STABLE
SECURITY DEFINER
AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid();
$$;

-- Profiles RLS
CREATE POLICY "Users read own profile or reception reads all"
  ON public.profiles FOR SELECT
  USING (id = auth.uid() OR public.current_user_role() = 'RECEPTION');

-- Doctors RLS (publicly readable directory for authenticated users)
CREATE POLICY "Authenticated users read doctors"
  ON public.doctors FOR SELECT
  TO authenticated
  USING (true);

-- Appointments RLS
CREATE POLICY "Patients read own appointments, doctors read theirs, reception reads all"
  ON public.appointments FOR SELECT
  USING (
    patient_id = auth.uid()
    OR public.current_user_role() = 'RECEPTION'
    OR EXISTS (
      SELECT 1 FROM public.doctors d WHERE d.id = doctor_id AND d.profile_id = auth.uid()
    )
  );

-- Chat Sessions & Messages RLS (strictly private to owning patient)
CREATE POLICY "Patients manage own chat sessions"
  ON public.chat_sessions FOR ALL
  USING (patient_id = auth.uid())
  WITH CHECK (patient_id = auth.uid());

CREATE POLICY "Patients manage own chat messages"
  ON public.chat_messages FOR ALL
  USING (patient_id = auth.uid())
  WITH CHECK (patient_id = auth.uid());

CREATE POLICY "Patients manage own pending actions"
  ON public.pending_actions FOR ALL
  USING (patient_id = auth.uid())
  WITH CHECK (patient_id = auth.uid());

-- Audit logs RLS
CREATE POLICY "Patients read own logs, reception reads all"
  ON public.appointment_change_logs FOR SELECT
  USING (patient_id = auth.uid() OR public.current_user_role() = 'RECEPTION');

-- 8. ATOMIC TRANSACTIONAL RPCs
CREATE OR REPLACE FUNCTION public.book_appointment_tx(
  p_patient_id UUID,
  p_doctor_id TEXT,
  p_date DATE,
  p_time TEXT,
  p_notes TEXT DEFAULT NULL,
  p_actor_id UUID DEFAULT NULL,
  p_actor_role TEXT DEFAULT 'PATIENT'
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_appt_id UUID;
  v_actor UUID := COALESCE(p_actor_id, p_patient_id);
BEGIN
  -- Lock conflicting rows if any
  PERFORM 1 FROM public.appointments
    WHERE doctor_id = p_doctor_id AND appointment_date = p_date AND appointment_time = p_time AND status = 'BOOKED'
    FOR UPDATE;

  IF FOUND THEN
    RAISE EXCEPTION 'SLOT_UNAVAILABLE: This appointment slot is already booked.';
  END IF;

  INSERT INTO public.appointments (patient_id, doctor_id, appointment_date, appointment_time, status, notes)
  VALUES (p_patient_id, p_doctor_id, p_date, p_time, 'BOOKED', p_notes)
  RETURNING id INTO v_appt_id;

  INSERT INTO public.appointment_change_logs (
    appointment_id, patient_id, actor_id, actor_role, action, new_doctor_id, new_date, new_time, reason
  ) VALUES (
    v_appt_id, p_patient_id, v_actor, p_actor_role, 'BOOKED', p_doctor_id, p_date, p_time, COALESCE(p_notes, 'Patient confirmed booking')
  );

  RETURN v_appt_id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'SLOT_UNAVAILABLE: This appointment slot was just booked by another patient.';
END;
$$;

CREATE OR REPLACE FUNCTION public.reschedule_appointment_tx(
  p_appointment_id UUID,
  p_patient_id UUID,
  p_new_doctor_id TEXT,
  p_new_date DATE,
  p_new_time TEXT,
  p_actor_id UUID DEFAULT NULL,
  p_actor_role TEXT DEFAULT 'PATIENT'
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_existing public.appointments%ROWTYPE;
  v_actor UUID := COALESCE(p_actor_id, p_patient_id);
BEGIN
  SELECT * INTO v_existing FROM public.appointments WHERE id = p_appointment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Appointment not found.';
  END IF;
  IF v_existing.patient_id <> p_patient_id AND p_actor_role <> 'RECEPTION' THEN
    RAISE EXCEPTION 'FORBIDDEN: Cannot modify another patient appointment.';
  END IF;
  IF v_existing.status <> 'BOOKED' THEN
    RAISE EXCEPTION 'INVALID_STATE: Only BOOKED appointments can be rescheduled.';
  END IF;

  -- Check target slot availability (excluding current appointment if same doctor/date/time)
  PERFORM 1 FROM public.appointments
    WHERE doctor_id = p_new_doctor_id
      AND appointment_date = p_new_date
      AND appointment_time = p_new_time
      AND status = 'BOOKED'
      AND id <> p_appointment_id
    FOR UPDATE;

  IF FOUND THEN
    RAISE EXCEPTION 'SLOT_UNAVAILABLE: Proposed target slot is already occupied.';
  END IF;

  UPDATE public.appointments
  SET doctor_id = p_new_doctor_id,
      appointment_date = p_new_date,
      appointment_time = p_new_time,
      updated_at = NOW()
  WHERE id = p_appointment_id;

  INSERT INTO public.appointment_change_logs (
    appointment_id, patient_id, actor_id, actor_role, action,
    previous_doctor_id, previous_date, previous_time,
    new_doctor_id, new_date, new_time,
    reason
  ) VALUES (
    p_appointment_id, v_existing.patient_id, v_actor, p_actor_role, 'RESCHEDULED',
    v_existing.doctor_id, v_existing.appointment_date, v_existing.appointment_time,
    p_new_doctor_id, p_new_date, p_new_time,
    'Patient confirmed reschedule'
  );

  RETURN p_appointment_id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'SLOT_UNAVAILABLE: Proposed target slot was booked concurrently.';
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_appointment_tx(
  p_appointment_id UUID,
  p_patient_id UUID,
  p_actor_id UUID DEFAULT NULL,
  p_actor_role TEXT DEFAULT 'PATIENT',
  p_reason TEXT DEFAULT 'Patient confirmed cancellation'
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_existing public.appointments%ROWTYPE;
  v_actor UUID := COALESCE(p_actor_id, p_patient_id);
BEGIN
  SELECT * INTO v_existing FROM public.appointments WHERE id = p_appointment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Appointment not found.';
  END IF;
  IF v_existing.patient_id <> p_patient_id AND p_actor_role <> 'RECEPTION' THEN
    RAISE EXCEPTION 'FORBIDDEN: Cannot cancel another patient appointment.';
  END IF;
  IF v_existing.status <> 'BOOKED' THEN
    RAISE EXCEPTION 'INVALID_STATE: Appointment is already cancelled or completed.';
  END IF;

  UPDATE public.appointments
  SET status = 'CANCELLED', updated_at = NOW()
  WHERE id = p_appointment_id;

  INSERT INTO public.appointment_change_logs (
    appointment_id, patient_id, actor_id, actor_role, action,
    previous_doctor_id, previous_date, previous_time,
    reason
  ) VALUES (
    p_appointment_id, v_existing.patient_id, v_actor, p_actor_role, 'CANCELLED',
    v_existing.doctor_id, v_existing.appointment_date, v_existing.appointment_time,
    p_reason
  );

  RETURN p_appointment_id;
END;
$$;
