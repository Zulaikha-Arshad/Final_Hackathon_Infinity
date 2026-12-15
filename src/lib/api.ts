import type {
  AppointmentChangeLog,
  AppointmentWithDetails,
  ChatMessage,
  ChatSession,
  ClinicClock,
  DashboardStats,
  Doctor,
  PendingAction,
  Profile,
} from '../shared/types';

// Stored strictly in memory (never localStorage or sessionStorage)
let inMemoryToken: string | null = null;

export function setAuthToken(token: string | null) {
  inMemoryToken = token;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'ShifaCare-SPA',
    ...(options.headers as Record<string, string> | undefined),
  };
  if (inMemoryToken) {
    headers.Authorization = `Bearer ${inMemoryToken}`;
  }

  const res = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data?.error || `Request failed (${res.status})`, res.status);
  }
  return data as T;
}

export const api = {
  health(): Promise<{ ok: boolean; clinic: ClinicClock; geminiConfigured: boolean }> {
    return apiRequest('/api/health');
  },

  async login(email: string, password: string): Promise<{ token: string; user: Profile }> {
    const res = await apiRequest<{ token: string; user: Profile }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    inMemoryToken = res.token;
    return res;
  },

  async logout(): Promise<void> {
    await apiRequest('/api/auth/logout', { method: 'POST' });
    inMemoryToken = null;
  },

  me(): Promise<{ user: Profile }> {
    return apiRequest('/api/auth/me');
  },

  getDoctors(): Promise<{ doctors: Doctor[] }> {
    return apiRequest('/api/doctors');
  },

  getDoctorAvailability(
    doctorId: string,
    date: string
  ): Promise<{
    doctorId: string;
    doctorName: string;
    date: string;
    fullDateLabel: string;
    isOpen: boolean;
    reason?: string;
    availableSlots: string[];
    bookedSlots: string[];
  }> {
    return apiRequest(`/api/doctors/${encodeURIComponent(doctorId)}/availability?date=${encodeURIComponent(date)}`);
  },

  getAppointments(): Promise<{ appointments: AppointmentWithDetails[] }> {
    return apiRequest('/api/appointments');
  },

  getHistory(appointmentId?: string): Promise<{ logs: AppointmentChangeLog[] }> {
    const qs = appointmentId ? `?appointmentId=${encodeURIComponent(appointmentId)}` : '';
    return apiRequest(`/api/appointments/history${qs}`);
  },

  proposeAppointmentAction(payload: {
    actionType: 'BOOK' | 'RESCHEDULE' | 'CANCEL';
    doctorId?: string;
    date?: string;
    time?: string;
    appointmentId?: string;
    notes?: string;
  }): Promise<{ pendingAction: PendingAction }> {
    return apiRequest('/api/appointments/propose', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  confirmAppointmentAction(
    actionId: string
  ): Promise<{ appointment: AppointmentWithDetails; pendingAction: PendingAction }> {
    return apiRequest('/api/appointments/confirm', {
      method: 'POST',
      body: JSON.stringify({ actionId }),
    });
  },

  declineAppointmentAction(actionId: string): Promise<{ pendingAction: PendingAction }> {
    return apiRequest('/api/appointments/decline', {
      method: 'POST',
      body: JSON.stringify({ actionId }),
    });
  },

  getChatMessages(): Promise<{ session: ChatSession; messages: ChatMessage[] }> {
    return apiRequest('/api/chat/messages');
  },

  sendChatMessage(message: string): Promise<{
    sessionId: string;
    userMessage: ChatMessage;
    assistantMessage: ChatMessage;
    didMutateAppointments: boolean;
  }> {
    return apiRequest('/api/chat/message', {
      method: 'POST',
      body: JSON.stringify({ message }),
    });
  },

  getReceptionOverview(): Promise<{
    stats: DashboardStats;
    appointments: AppointmentWithDetails[];
    patients: Profile[];
    doctors: Doctor[];
    logs: AppointmentChangeLog[];
  }> {
    return apiRequest('/api/reception/overview');
  },

  resetDemoData(): Promise<{
    ok: boolean;
    message: string;
    appointments: AppointmentWithDetails[];
    logs: AppointmentChangeLog[];
  }> {
    return apiRequest('/api/reception/reset-demo', {
      method: 'POST',
    });
  },
};
