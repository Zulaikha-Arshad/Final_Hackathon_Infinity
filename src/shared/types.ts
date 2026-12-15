export type UserRole = 'PATIENT' | 'RECEPTION' | 'DOCTOR';

export type AppointmentStatus = 'BOOKED' | 'CANCELLED' | 'COMPLETED';

export type PendingActionType = 'BOOK' | 'RESCHEDULE' | 'CANCEL';

export type PendingActionStatus = 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'SUPERSEDED';

export interface Profile {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  phone?: string | null;
  createdAt: string;
}

export interface Doctor {
  id: string;
  profileId?: string | null;
  name: string;
  specialty: string;
  workingDays: number[]; // 0 = Sun, 1 = Mon, ..., 6 = Sat
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  slotDurationMinutes: number;
  avatarUrl: string;
  bio: string;
}

export interface Appointment {
  id: string;
  patientId: string;
  doctorId: string;
  appointmentDate: string; // YYYY-MM-DD
  appointmentTime: string; // HH:mm
  status: AppointmentStatus;
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AppointmentWithDetails extends Appointment {
  patientName: string;
  patientEmail: string;
  doctorName: string;
  doctorSpecialty: string;
  doctorAvatarUrl: string;
  fullDateLabel: string;
}

export interface AppointmentChangeLog {
  id: string;
  appointmentId: string;
  patientId: string;
  patientName: string;
  actorId: string;
  actorName: string;
  actorRole: UserRole;
  action: 'BOOKED' | 'RESCHEDULED' | 'CANCELLED' | 'SEEDED';
  previousDoctorName?: string | null;
  previousDate?: string | null;
  previousTime?: string | null;
  newDoctorName?: string | null;
  newDate?: string | null;
  newTime?: string | null;
  reason?: string | null;
  createdAt: string;
}

export interface PendingAction {
  id: string;
  sessionId: string;
  patientId: string;
  actionType: PendingActionType;
  doctorId: string;
  doctorName: string;
  doctorSpecialty: string;
  appointmentId?: string | null;
  previousDoctorId?: string | null;
  previousDoctorName?: string | null;
  previousDate?: string | null;
  previousTime?: string | null;
  proposedDate: string;
  proposedTime: string;
  notes?: string | null;
  availabilityStatus: 'AVAILABLE' | 'UNAVAILABLE';
  status: PendingActionStatus;
  createdAt: string;
  resolvedAt?: string | null;
}

export interface AlternativeSlotOption {
  doctorId: string;
  doctorName: string;
  doctorSpecialty: string;
  date: string;
  fullDateLabel: string;
  time: string;
}

export interface ChatMessageMetadata {
  language?: 'en' | 'roman_ur' | 'mixed';
  intent?: string;
  emergency?: boolean;
  privacyRefusal?: boolean;
  pendingActionId?: string | null;
  pendingAction?: PendingAction | null;
  alternativeSlots?: AlternativeSlotOption[];
  availableSlotsView?: {
    doctorName: string;
    specialty: string;
    date: string;
    fullDateLabel: string;
    slots: string[];
  } | null;
}

export interface ChatMessage {
  id: string;
  sessionId: string;
  patientId: string;
  sender: 'USER' | 'ASSISTANT';
  content: string;
  metadata?: ChatMessageMetadata | null;
  createdAt: string;
}

export interface ChatSession {
  id: string;
  patientId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface ClinicClock {
  today: string; // YYYY-MM-DD
  todayFullLabel: string;
  fixedTime: string; // e.g. 09:00
  timezone: string;
  clinicName: string;
  location: string;
  databaseMode: 'supabase' | 'sqlite_local';
}

export interface DashboardStats {
  totalAppointments: number;
  todayAppointments: number;
  upcomingAppointments: number;
  cancelledAppointments: number;
  registeredPatients: number;
}
