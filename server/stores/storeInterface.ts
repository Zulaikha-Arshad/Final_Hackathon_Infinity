import type {
  AppointmentChangeLog,
  AppointmentWithDetails,
  ChatMessage,
  ChatMessageMetadata,
  ChatSession,
  Doctor,
  PendingAction,
  PendingActionType,
  Profile,
} from '../../src/shared/types';

export interface CreatePendingActionInput {
  sessionId: string;
  patientId: string;
  actionType: PendingActionType;
  doctorId: string;
  appointmentId?: string | null;
  previousDoctorId?: string | null;
  previousDate?: string | null;
  previousTime?: string | null;
  proposedDate: string;
  proposedTime: string;
  notes?: string | null;
}

export interface AddChatMessageInput {
  sessionId: string;
  patientId: string;
  sender: 'USER' | 'ASSISTANT';
  content: string;
  metadata?: ChatMessageMetadata | null;
}

export class StoreError extends Error {
  statusCode: number;
  code: string;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface ClinicStore {
  readonly mode: 'supabase' | 'sqlite_local';
  authenticate(email: string, password: string): Promise<{ token: string; user: Profile } | null>;
  verifySession(token: string): Promise<Profile | null>;
  getDoctors(): Promise<Doctor[]>;
  getPatients(): Promise<Profile[]>;
  getAppointmentsForUser(user: Profile): Promise<AppointmentWithDetails[]>;
  getAppointmentById(id: string): Promise<AppointmentWithDetails | null>;
  getBookedSlots(doctorId: string, date: string, excludeAppointmentId?: string): Promise<string[]>;
  getChangeLogs(user: Profile, appointmentId?: string): Promise<AppointmentChangeLog[]>;
  getOrCreateChatSession(patientId: string): Promise<ChatSession>;
  getChatMessages(sessionId: string, patientId: string): Promise<ChatMessage[]>;
  addChatMessage(input: AddChatMessageInput): Promise<ChatMessage>;
  createPendingAction(input: CreatePendingActionInput): Promise<PendingAction>;
  supersedePendingActions(sessionId: string, patientId: string): Promise<void>;
  getPendingAction(actionId: string, patientId: string): Promise<PendingAction | null>;
  getLatestPendingAction(sessionId: string, patientId: string): Promise<PendingAction | null>;
  cancelPendingAction(actionId: string, patientId: string): Promise<PendingAction | null>;
  confirmPendingAction(
    actionId: string,
    actor: Profile
  ): Promise<{ appointment: AppointmentWithDetails; pendingAction: PendingAction }>;
  resetDemoData(actor: Profile): Promise<void>;
}
