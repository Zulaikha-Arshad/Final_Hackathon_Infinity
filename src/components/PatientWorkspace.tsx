import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Bot,
  Calendar,
  CalendarPlus,
  Clock,
  History,
  LayoutDashboard,
  Loader2,
  LogOut,
  MapPin,
  Menu,
  MessageSquare,
  Send,
  ShieldAlert,
  Stethoscope,
  User,
  X,
} from 'lucide-react';
import { formatFullDate, formatShortDate, formatWorkingDays, getClinicToday } from '../shared/clinic';
import type {
  AlternativeSlotOption,
  AppointmentChangeLog,
  AppointmentWithDetails,
  ChatMessage,
  ClinicClock,
  Doctor,
  PendingAction,
  Profile,
} from '../shared/types';
import { api } from '../lib/api';
import { BookingModal } from './BookingModal';
import { ConfirmationCard } from './ConfirmationCard';
import { DoctorAvatar } from './DoctorAvatar';
import { StatusText } from './StatusText';

type PatientTab = 'dashboard' | 'assistant' | 'appointments' | 'history' | 'profile';

interface PatientWorkspaceProps {
  user: Profile;
  clinic: ClinicClock | null;
  onLogout: () => void;
}

const SUGGESTED_PROMPTS = [
  'Book me an appointment with the dentist on Wednesday at 4.',
  'Parson busy hoon, Friday kar do.',
  'Kal Dr. Nadia available hain?',
  'Show me the available slots for the paediatrician.',
  'What appointments do I have?',
  'Mera appointment cancel kar dein.',
];

export function PatientWorkspace({ user, clinic, onLogout }: PatientWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<PatientTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [appointments, setAppointments] = useState<AppointmentWithDetails[]>([]);
  const [historyLogs, setHistoryLogs] = useState<AppointmentChangeLog[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  const [loadingInitial, setLoadingInitial] = useState(true);
  const [chatInput, setChatInput] = useState('');
  const [sendingChat, setSendingChat] = useState(false);
  const [confirmBusyId, setConfirmBusyId] = useState<string | null>(null);

  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [bookingModal, setBookingModal] = useState<{
    mode: 'BOOK' | 'RESCHEDULE';
    appointment?: AppointmentWithDetails | null;
  } | null>(null);
  const [cancelConfirmAction, setCancelConfirmAction] = useState<PendingAction | null>(null);

  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const clinicToday = clinic?.today || getClinicToday();

  const showToast = (type: 'success' | 'error', text: string) => {
    setToast({ type, text });
    setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 5500);
  };

  const refreshPatientData = async () => {
    const [{ doctors: docs }, { appointments: appts }, { logs }, { messages: chatMsgs }] = await Promise.all([
      api.getDoctors(),
      api.getAppointments(),
      api.getHistory(),
      api.getChatMessages(),
    ]);
    setDoctors(docs);
    setAppointments(appts);
    setHistoryLogs(logs);
    setMessages(chatMsgs);
  };

  useEffect(() => {
    setLoadingInitial(true);
    refreshPatientData()
      .catch((err) => showToast('error', err?.message || 'Could not load clinic data.'))
      .finally(() => setLoadingInitial(false));
  }, []);

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [messages, sendingChat, activeTab]);

  const handleSendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? chatInput).trim();
    if (!text || sendingChat) return;

    if (!textOverride) setChatInput('');
    setSendingChat(true);

    // Optimistic user bubble
    const tempId = `temp_${Date.now()}`;
    const optimistic: ChatMessage = {
      id: tempId,
      sessionId: 'temp',
      patientId: user.id,
      sender: 'USER',
      content: text,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimistic]);

    try {
      const res = await api.sendChatMessage(text);
      await refreshPatientData();
      if (res.didMutateAppointments) {
        showToast('success', 'Your appointment schedule has been updated.');
      }
    } catch (err: any) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      if (!textOverride) setChatInput(text);
      showToast('error', err?.message || 'AI assistant failed to respond.');
    } finally {
      setSendingChat(false);
    }
  };

  const handleSelectAlternativeSlot = async (slot: AlternativeSlotOption) => {
    setSendingChat(true);
    try {
      const activeBooked = appointments.filter((a) => a.status === 'BOOKED');
      // If the conversation context was rescheduling and user has a matching doctor appointment, propose reschedule; otherwise propose book
      const lastProposal = [...messages].reverse().find((m) => m.metadata?.intent)?.metadata?.intent;
      const shouldReschedule =
        lastProposal === 'SLOT_OCCUPIED' &&
        activeBooked.some((a) => a.doctorId === slot.doctorId) &&
        messages.some((m) => /reschedule|move|parson|friday|shift/i.test(m.content));

      const targetExisting = shouldReschedule ? activeBooked.find((a) => a.doctorId === slot.doctorId) : undefined;

      await api.proposeAppointmentAction({
        actionType: targetExisting ? 'RESCHEDULE' : 'BOOK',
        doctorId: slot.doctorId,
        date: slot.date,
        time: slot.time,
        appointmentId: targetExisting?.id,
      });

      // Ask assistant contextually or simply fetch refreshed state after posting confirmation card message
      await handleSendMessage(
        `${targetExisting ? 'Reschedule' : 'Book'} ${slot.doctorName} on ${slot.date} at ${slot.time}`
      );
    } catch (err: any) {
      showToast('error', err?.message || 'Could not select slot.');
    } finally {
      setSendingChat(false);
    }
  };

  const handleConfirmPending = async (actionId: string) => {
    setConfirmBusyId(actionId);
    try {
      const { appointment } = await api.confirmAppointmentAction(actionId);
      setCancelConfirmAction(null);
      await refreshPatientData();
      showToast(
        'success',
        appointment.status === 'CANCELLED'
          ? `Appointment with ${appointment.doctorName} cancelled.`
          : `Confirmed: ${appointment.doctorName} on ${appointment.fullDateLabel} at ${appointment.appointmentTime}.`
      );
    } catch (err: any) {
      showToast('error', err?.message || 'Unable to confirm appointment.');
      await refreshPatientData();
    } finally {
      setConfirmBusyId(null);
    }
  };

  const handleDeclinePending = async (actionId: string) => {
    setConfirmBusyId(actionId);
    try {
      await api.declineAppointmentAction(actionId);
      setCancelConfirmAction(null);
      await refreshPatientData();
      showToast('success', 'Request cancelled — no changes were made.');
    } catch (err: any) {
      showToast('error', err?.message || 'Could not cancel request.');
    } finally {
      setConfirmBusyId(null);
    }
  };

  const handleRequestCancelAppointment = async (appt: AppointmentWithDetails) => {
    try {
      const { pendingAction } = await api.proposeAppointmentAction({
        actionType: 'CANCEL',
        appointmentId: appt.id,
      });
      setCancelConfirmAction(pendingAction);
    } catch (err: any) {
      showToast('error', err?.message || 'Unable to prepare cancellation.');
    }
  };

  const upcomingAppointments = appointments.filter((a) => a.status === 'BOOKED');
  const firstName = user.fullName.split(' ')[0];

  const navItems: Array<{ id: PatientTab; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'assistant', label: 'AI Assistant', icon: MessageSquare },
    { id: 'appointments', label: 'My Appointments', icon: Calendar },
    { id: 'history', label: 'Appointment History', icon: History },
    { id: 'profile', label: 'Profile', icon: User },
  ];

  const renderChatPanel = (tall = false) => (
    <div className="flex flex-col rounded-2xl border border-slate-200 bg-white overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-50 text-teal-700 shrink-0">
            <Bot className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 truncate">ShifaCare AI Assistant</h2>
            <p className="text-xs text-slate-500 truncate">English & Roman Urdu · Verified clinic availability</p>
          </div>
        </div>
        <span className="hidden sm:inline-block text-xs text-slate-500 whitespace-nowrap shrink-0">
          Confirmation required before changes
        </span>
      </div>

      {/* Chat Message History */}
      <div
        ref={chatScrollRef}
        className={`flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 bg-slate-50/50 ${
          tall ? 'h-[calc(100vh-300px)] min-h-[420px]' : 'h-[430px]'
        }`}
      >
        {messages.length === 0 && (
          <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700 space-y-2">
            <p className="font-semibold text-slate-900">Assalam-o-Alaikum, {firstName}.</p>
            <p className="text-xs text-slate-600 leading-relaxed">
              Ask me in English or Roman Urdu to check doctor availability, book a 30-minute consultation, or reschedule/cancel an existing appointment. I will always show a confirmation card before saving any change.
            </p>
          </div>
        )}

        {messages.map((msg) => {
          const isUser = msg.sender === 'USER';
          const isEmergency = Boolean(msg.metadata?.emergency);
          const isPrivacy = Boolean(msg.metadata?.privacyRefusal);
          const pending = msg.metadata?.pendingAction;
          const alternatives = msg.metadata?.alternativeSlots;

          return (
            <div key={msg.id} className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
              <div className={`max-w-[92%] sm:max-w-[84%] ${isUser ? 'items-end' : 'items-start'} flex flex-col`}>
                {isEmergency ? (
                  <div className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-rose-950 shadow-xs">
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />
                      <div>
                        <p className="text-xs font-bold text-rose-800">Urgent Medical Alert</p>
                        <p className="mt-1 text-sm font-medium leading-relaxed">{msg.content}</p>
                      </div>
                    </div>
                  </div>
                ) : isPrivacy ? (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-amber-950">
                    <div className="flex items-start gap-2">
                      <ShieldAlert className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                      <p className="text-sm leading-relaxed">{msg.content}</p>
                    </div>
                  </div>
                ) : (
                  <div
                    className={`rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-line ${
                      isUser
                        ? 'bg-teal-600 text-white rounded-br-sm'
                        : 'bg-white border border-slate-200 text-slate-800 rounded-bl-sm'
                    }`}
                  >
                    {msg.content}
                  </div>
                )}

                {/* Clickable Real Alternative / Available Slots */}
                {!isUser && alternatives && alternatives.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    {alternatives.map((slot) => (
                      <button
                        key={`${slot.doctorId}-${slot.date}-${slot.time}`}
                        type="button"
                        disabled={sendingChat}
                        onClick={() => handleSelectAlternativeSlot(slot)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-white px-3 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-50 hover:border-teal-400 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Clock className="h-3 w-3 text-teal-600" />
                        <span>{formatShortDate(slot.date)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono font-semibold tabular-nums">{slot.time}</span>
                      </button>
                    ))}
                  </div>
                )}

                {/* Mandatory Confirmation Card */}
                {!isUser && pending && (
                  <div className="w-full">
                    <ConfirmationCard
                      action={pending}
                      busy={confirmBusyId === pending.id}
                      onConfirm={handleConfirmPending}
                      onDecline={handleDeclinePending}
                    />
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {sendingChat && (
          <div className="flex justify-start">
            <div className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-500">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-600" />
              Checking clinic schedule & availability...
            </div>
          </div>
        )}
      </div>

      {/* Suggested Prompts */}
      <div className="border-t border-slate-100 bg-white px-4 pt-2.5 pb-1.5">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {SUGGESTED_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              disabled={sendingChat}
              onClick={() => handleSendMessage(prompt)}
              className="shrink-0 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] text-slate-600 hover:border-teal-300 hover:bg-teal-50/50 hover:text-teal-900 transition-colors cursor-pointer whitespace-nowrap"
            >
              {prompt}
            </button>
          ))}
        </div>
      </div>

      {/* Input Form */}
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          handleSendMessage();
        }}
        className="flex items-center gap-2 border-t border-slate-100 bg-white p-3 sm:px-4"
      >
        <input
          type="text"
          value={chatInput}
          onChange={(e) => setChatInput(e.target.value)}
          placeholder="Type in English or Roman Urdu (e.g., Parson busy hoon, Friday kar do)..."
          className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-none"
        />
        <button
          type="submit"
          disabled={!chatInput.trim() || sendingChat}
          className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Send className="h-3.5 w-3.5" />
          Send
        </button>
      </form>
    </div>
  );

  const renderAppointmentsList = (compact = false) => (
    <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
      <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">My Appointments</h2>
          <p className="text-xs text-slate-500">
            {upcomingAppointments.length} active booking{upcomingAppointments.length === 1 ? '' : 's'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setBookingModal({ mode: 'BOOK' })}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
        >
          <CalendarPlus className="h-3.5 w-3.5 text-teal-600" />
          New Booking
        </button>
      </div>

      {loadingInitial ? (
        <div className="p-6 text-center text-xs text-slate-500">Loading your appointments...</div>
      ) : appointments.length === 0 ? (
        <div className="p-6 text-center">
          <p className="text-sm font-medium text-slate-800">No appointments scheduled</p>
          <p className="mt-1 text-xs text-slate-500">
            Use the AI Assistant or click New Booking to schedule a consultation.
          </p>
          <button
            type="button"
            onClick={() => setBookingModal({ mode: 'BOOK' })}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer"
          >
            <CalendarPlus className="h-3.5 w-3.5" />
            Book Appointment
          </button>
        </div>
      ) : (
        <div className="divide-y divide-slate-100">
          {(compact ? appointments.slice(0, 5) : appointments).map((appt) => (
            <div key={appt.id} className="p-4 sm:px-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3 min-w-0">
                <DoctorAvatar src={appt.doctorAvatarUrl} name={appt.doctorName} sizeClass="h-10 w-10" />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold text-slate-900">{appt.doctorName}</p>
                    <span className="text-xs text-slate-400">·</span>
                    <span className="text-xs text-slate-600">{appt.doctorSpecialty}</span>
                  </div>
                  <p className="mt-1 text-xs text-slate-700">
                    {appt.fullDateLabel} <span aria-hidden="true">·</span>{' '}
                    <span className="font-mono font-medium tabular-nums">{appt.appointmentTime}</span>
                  </p>
                  {appt.notes && <p className="mt-1 text-xs text-slate-500">Note: {appt.notes}</p>}
                  <div className="mt-1.5">
                    <StatusText status={appt.status} />
                  </div>
                </div>
              </div>

              {appt.status === 'BOOKED' && (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setBookingModal({ mode: 'RESCHEDULE', appointment: appt })}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                  >
                    Reschedule
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRequestCancelAppointment(appt)}
                    className="rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 cursor-pointer whitespace-nowrap"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col border-r border-slate-200 bg-white shrink-0">
        <div className="flex items-center gap-2.5 border-b border-slate-100 px-6 py-4">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-600 text-white">
            <Stethoscope className="h-4 w-4" />
          </div>
          <span className="font-display text-lg font-bold tracking-tight text-slate-900">ShifaCare</span>
        </div>

        <nav className="flex-1 p-4 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-teal-50 text-teal-800'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-teal-600' : 'text-slate-400'}`} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-100 p-4 space-y-3">
          <div className="px-2">
            <p className="text-xs font-semibold text-slate-900 truncate">{user.fullName}</p>
            <p className="text-[11px] text-slate-500 truncate">{user.email}</p>
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="w-full flex items-center gap-2.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5 text-slate-500" />
            Logout
          </button>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar (3-zone contract) */}
        <header className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3.5 flex items-center justify-between gap-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="lg:hidden rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 cursor-pointer"
              aria-label="Toggle navigation menu"
            >
              {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
            <span className="font-display text-sm font-semibold text-slate-900 whitespace-nowrap truncate">
              {navItems.find((n) => n.id === activeTab)?.label}
            </span>
          </div>

          <div className="hidden md:flex items-center gap-2 text-xs text-slate-600 font-mono tabular-nums whitespace-nowrap shrink-0">
            <Calendar className="h-3.5 w-3.5 text-teal-600" />
            <span>
              {clinic ? `${clinic.todayFullLabel} · ${clinic.fixedTime} ${clinic.timezone}` : 'Tuesday, 15 December 2026 · 09:00 Asia/Karachi'}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setBookingModal({ mode: 'BOOK' })}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-700 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <CalendarPlus className="h-3.5 w-3.5" />
            Book Appointment
          </button>
        </header>

        {/* Mobile Drawer Nav */}
        {mobileMenuOpen && (
          <div className="lg:hidden border-b border-slate-200 bg-white px-4 py-3 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium cursor-pointer ${
                    activeTab === item.id ? 'bg-teal-50 text-teal-800' : 'text-slate-700'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </button>
              );
            })}
            <button
              type="button"
              onClick={onLogout}
              className="w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-rose-700 cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
              Logout
            </button>
          </div>
        )}

        {/* Toast Notification */}
        {toast && (
          <div className="px-4 sm:px-6 pt-4">
            <div
              className={`rounded-xl border px-4 py-3 text-xs font-medium flex items-center justify-between gap-3 ${
                toast.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-rose-200 bg-rose-50 text-rose-900'
              }`}
            >
              <span>{toast.text}</span>
              <button type="button" onClick={() => setToast(null)} className="cursor-pointer opacity-70 hover:opacity-100">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto space-y-6">
          {activeTab === 'dashboard' && (
            <>
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <p className="text-xs text-slate-500">
                    ShifaCare Family Clinic · Islamabad · {formatFullDate(clinicToday)}
                  </p>
                  <h1 className="mt-1 font-display text-2xl font-bold text-slate-900">
                    Welcome back, {user.fullName}
                  </h1>
                </div>
                <div className="text-xs text-slate-600 tabular-nums">
                  {upcomingAppointments.length} upcoming appointment{upcomingAppointments.length === 1 ? '' : 's'}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
                <div className="lg:col-span-7">{renderChatPanel(false)}</div>

                <div className="lg:col-span-5 space-y-6">
                  {renderAppointmentsList(true)}

                  <div className="rounded-2xl border border-slate-200 bg-white p-5">
                    <h3 className="text-sm font-semibold text-slate-900">Clinic Doctors</h3>
                    <div className="mt-3 divide-y divide-slate-100">
                      {doctors.map((doc) => (
                        <div key={doc.id} className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <DoctorAvatar src={doc.avatarUrl} name={doc.name} sizeClass="h-8 w-8" />
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-slate-900 truncate">{doc.name}</p>
                              <p className="text-[11px] text-slate-500 truncate">{doc.specialty}</p>
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="text-[11px] text-slate-600">{formatWorkingDays(doc.workingDays)}</p>
                            <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                              {doc.startTime}–{doc.endTime}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}

          {activeTab === 'assistant' && renderChatPanel(true)}

          {activeTab === 'appointments' && renderAppointmentsList(false)}

          {activeTab === 'history' && (
            <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
              <div className="border-b border-slate-100 px-6 py-4">
                <h2 className="text-sm font-semibold text-slate-900">Appointment Change History</h2>
                <p className="text-xs text-slate-500">Audit record of bookings, reschedules, and cancellations</p>
              </div>
              {historyLogs.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">No appointment history recorded yet.</div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {historyLogs.map((log) => (
                    <div key={log.id} className="px-6 py-4 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <p className="text-sm font-medium text-slate-900">
                          {log.action} · {log.newDoctorName || log.previousDoctorName}
                        </p>
                        <p className="text-xs text-slate-600 mt-0.5">
                          {log.action === 'RESCHEDULED' && log.previousDate && log.newDate
                            ? `Moved from ${formatShortDate(log.previousDate)} ${log.previousTime} to ${formatFullDate(log.newDate)} at ${log.newTime}`
                            : log.newDate
                              ? `${formatFullDate(log.newDate)} at ${log.newTime}`
                              : log.previousDate
                                ? `Cancelled slot: ${formatFullDate(log.previousDate)} at ${log.previousTime}`
                                : ''}
                        </p>
                        {log.reason && <p className="text-xs text-slate-500 mt-0.5">{log.reason}</p>}
                      </div>
                      <span className="font-mono text-xs text-slate-400 tabular-nums shrink-0">
                        {new Date(log.createdAt).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === 'profile' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
                <h2 className="text-sm font-semibold text-slate-900">Patient Account</h2>
                <div className="space-y-3 text-sm">
                  <div className="flex justify-between border-b border-slate-100 pb-2">
                    <span className="text-slate-500">Full Name</span>
                    <span className="font-medium text-slate-900">{user.fullName}</span>
                  </div>
                  <div className="flex justify-between border-b border-slate-100 pb-2">
                    <span className="text-slate-500">Email</span>
                    <span className="font-mono text-xs text-slate-800">{user.email}</span>
                  </div>
                  <div className="flex justify-between border-b border-slate-100 pb-2">
                    <span className="text-slate-500">Phone</span>
                    <span className="font-mono text-xs text-slate-800 tabular-nums">{user.phone || '—'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Account Role</span>
                    <span className="font-medium text-teal-700">Patient</span>
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
                <h2 className="text-sm font-semibold text-slate-900">Clinic Details</h2>
                <div className="space-y-2 text-sm text-slate-600">
                  <p className="flex items-center gap-2 font-medium text-slate-900">
                    <MapPin className="h-4 w-4 text-teal-600" />
                    ShifaCare Family Clinic, Islamabad, Pakistan
                  </p>
                  <p className="text-xs text-slate-500">
                    Operating Hours: Monday to Friday (Closed Saturday & Sunday) · 30-minute consultation slots
                  </p>
                  <p className="text-xs text-slate-500">
                    Emergency Notice: For chest pain or breathing difficulty, call 1122 immediately.
                  </p>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Booking / Reschedule Modal */}
      {bookingModal && (
        <BookingModal
          mode={bookingModal.mode}
          doctors={doctors}
          clinicToday={clinicToday}
          existingAppointment={bookingModal.appointment}
          onClose={() => setBookingModal(null)}
          onSuccess={async (msg) => {
            await refreshPatientData();
            showToast('success', msg);
          }}
        />
      )}

      {/* Cancellation Confirmation Modal */}
      {cancelConfirmAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl">
            <ConfirmationCard
              action={cancelConfirmAction}
              busy={confirmBusyId === cancelConfirmAction.id}
              onConfirm={handleConfirmPending}
              onDecline={handleDeclinePending}
            />
          </div>
        </div>
      )}
    </div>
  );
}
