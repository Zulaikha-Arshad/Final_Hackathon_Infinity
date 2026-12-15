import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  Clock,
  Eye,
  History,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  RefreshCw,
  RotateCcw,
  Search,
  Stethoscope,
  Users,
  X,
} from 'lucide-react';
import { formatFullDate, formatShortDate, formatWorkingDays, getClinicToday } from '../shared/clinic';
import type {
  AppointmentChangeLog,
  AppointmentWithDetails,
  ClinicClock,
  DashboardStats,
  Doctor,
  Profile,
} from '../shared/types';
import { api } from '../lib/api';
import { DoctorAvatar } from './DoctorAvatar';
import { StatusText } from './StatusText';

type ReceptionTab = 'overview' | 'appointments' | 'history' | 'doctors';

interface ReceptionWorkspaceProps {
  user: Profile;
  clinic: ClinicClock | null;
  onLogout: () => void;
}

export function ReceptionWorkspace({ user, clinic, onLogout }: ReceptionWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<ReceptionTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [appointments, setAppointments] = useState<AppointmentWithDetails[]>([]);
  const [patients, setPatients] = useState<Profile[]>([]);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [logs, setLogs] = useState<AppointmentChangeLog[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [doctorFilter, setDoctorFilter] = useState('ALL');
  const [patientFilter, setPatientFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [dateFilter, setDateFilter] = useState('');

  // Detail & Reset modals
  const [selectedAppointment, setSelectedAppointment] = useState<AppointmentWithDetails | null>(null);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const clinicToday = clinic?.today || getClinicToday();

  const showToast = (type: 'success' | 'error', text: string) => {
    setToast({ type, text });
    setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 5500);
  };

  const loadOverview = async () => {
    setLoading(true);
    try {
      const data = await api.getReceptionOverview();
      setStats(data.stats);
      setAppointments(data.appointments);
      setPatients(data.patients);
      setDoctors(data.doctors);
      setLogs(data.logs);
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to load reception overview.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOverview();
  }, []);

  const filteredAppointments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return appointments.filter((a) => {
      if (doctorFilter !== 'ALL' && a.doctorId !== doctorFilter) return false;
      if (patientFilter !== 'ALL' && a.patientId !== patientFilter) return false;
      if (statusFilter !== 'ALL' && a.status !== statusFilter) return false;
      if (dateFilter && a.appointmentDate !== dateFilter) return false;
      if (q) {
        const hay = `${a.patientName} ${a.patientEmail} ${a.doctorName} ${a.doctorSpecialty} ${a.notes || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [appointments, doctorFilter, patientFilter, statusFilter, dateFilter, searchQuery]);

  const handleResetDemo = async () => {
    setResetting(true);
    try {
      const res = await api.resetDemoData();
      setResetModalOpen(false);
      await loadOverview();
      showToast('success', res.message);
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to reset demo data.');
    } finally {
      setResetting(false);
    }
  };

  const navItems: Array<{ id: ReceptionTab; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'appointments', label: 'All Appointments', icon: Calendar },
    { id: 'history', label: 'Change History', icon: History },
    { id: 'doctors', label: 'Doctors & Schedules', icon: Users },
  ];

  const renderAppointmentsTable = () => (
    <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
      <div className="border-b border-slate-100 p-4 sm:px-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Appointments Registry</h2>
            <p className="text-xs text-slate-500 tabular-nums">
              Showing {filteredAppointments.length} of {appointments.length} total records
            </p>
          </div>
          <div className="flex items-center gap-2">
            {(searchQuery || doctorFilter !== 'ALL' || patientFilter !== 'ALL' || statusFilter !== 'ALL' || dateFilter) && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setDoctorFilter('ALL');
                  setPatientFilter('ALL');
                  setStatusFilter('ALL');
                  setDateFilter('');
                }}
                className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
              >
                Clear filters
              </button>
            )}
            <button
              type="button"
              onClick={loadOverview}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search patient or doctor..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-none"
            />
          </div>

          <select
            value={doctorFilter}
            onChange={(e) => setDoctorFilter(e.target.value)}
            aria-label="Filter by doctor"
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 focus:border-teal-600 focus:outline-none"
          >
            <option value="ALL">All Doctors</option>
            {doctors.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>

          <select
            value={patientFilter}
            onChange={(e) => setPatientFilter(e.target.value)}
            aria-label="Filter by patient"
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 focus:border-teal-600 focus:outline-none"
          >
            <option value="ALL">All Patients</option>
            {patients.map((p) => (
              <option key={p.id} value={p.id}>
                {p.fullName}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by status"
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 focus:border-teal-600 focus:outline-none"
          >
            <option value="ALL">All Statuses</option>
            <option value="BOOKED">Booked</option>
            <option value="CANCELLED">Cancelled</option>
            <option value="COMPLETED">Completed</option>
          </select>

          <input
            type="date"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            aria-label="Filter by date"
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-700 tabular-nums focus:border-teal-600 focus:outline-none"
          />
        </div>
      </div>

      {loading ? (
        <div className="p-8 text-center text-xs text-slate-500">Loading clinic registry...</div>
      ) : filteredAppointments.length === 0 ? (
        <div className="p-8 text-center text-sm text-slate-500">
          No appointments match your current filters.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
              <tr>
                <th className="px-5 py-3">Patient</th>
                <th className="px-5 py-3">Doctor</th>
                <th className="px-5 py-3">Specialty</th>
                <th className="px-5 py-3">Appointment Date</th>
                <th className="px-5 py-3">Time</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3">Booked On</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredAppointments.map((appt) => (
                <tr key={appt.id} className="hover:bg-slate-50/70 transition-colors">
                  <td className="px-5 py-3.5">
                    <p className="font-medium text-slate-900">{appt.patientName}</p>
                    <p className="text-xs text-slate-500">{appt.patientEmail}</p>
                  </td>
                  <td className="px-5 py-3.5 font-medium text-slate-800">{appt.doctorName}</td>
                  <td className="px-5 py-3.5 text-xs text-slate-600">{appt.doctorSpecialty}</td>
                  <td className="px-5 py-3.5 text-xs text-slate-700">{appt.fullDateLabel}</td>
                  <td className="px-5 py-3.5 font-mono text-xs font-medium text-slate-900 tabular-nums">
                    {appt.appointmentTime}
                  </td>
                  <td className="px-5 py-3.5">
                    <StatusText status={appt.status} />
                  </td>
                  <td className="px-5 py-3.5 font-mono text-xs text-slate-500 tabular-nums">
                    {formatShortDate(appt.createdAt.slice(0, 10))}
                  </td>
                  <td className="px-5 py-3.5 text-right">
                    <button
                      type="button"
                      onClick={() => setSelectedAppointment(appt)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Details
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Sidebar */}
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
                  active ? 'bg-teal-50 text-teal-800' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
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
            <p className="text-[11px] text-slate-500 truncate">Reception Console</p>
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

      <div className="flex-1 flex flex-col min-w-0">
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
            <span className="font-display text-sm font-semibold text-slate-900 truncate">
              Reception Console · {navItems.find((n) => n.id === activeTab)?.label}
            </span>
          </div>

          <div className="hidden md:flex items-center gap-2 text-xs text-slate-600 font-mono tabular-nums whitespace-nowrap shrink-0">
            <Calendar className="h-3.5 w-3.5 text-teal-600" />
            <span>{formatFullDate(clinicToday)} · 09:00 Asia/Karachi</span>
          </div>

          <button
            type="button"
            onClick={() => setResetModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-100 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Demo Data
          </button>
        </header>

        {mobileMenuOpen && (
          <div className="lg:hidden border-b border-slate-200 bg-white px-4 py-3 space-y-1">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`w-full text-left rounded-lg px-3 py-2 text-sm font-medium cursor-pointer ${
                  activeTab === item.id ? 'bg-teal-50 text-teal-800' : 'text-slate-700'
                }`}
              >
                {item.label}
              </button>
            ))}
            <button
              type="button"
              onClick={onLogout}
              className="w-full text-left rounded-lg px-3 py-2 text-sm font-medium text-rose-700 cursor-pointer"
            >
              Logout
            </button>
          </div>
        )}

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
              <button type="button" onClick={() => setToast(null)} className="cursor-pointer opacity-70">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto space-y-6">
          {/* Overview Metric Strip */}
          {stats && (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">Total Appointments</p>
                <p className="mt-1 font-display text-2xl font-bold text-slate-900 tabular-nums">
                  {stats.totalAppointments}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">Today&apos;s Appointments</p>
                <p className="mt-1 font-display text-2xl font-bold text-slate-900 tabular-nums">
                  {stats.todayAppointments}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">Upcoming Booked</p>
                <p className="mt-1 font-display text-2xl font-bold text-teal-700 tabular-nums">
                  {stats.upcomingAppointments}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">Cancelled</p>
                <p className="mt-1 font-display text-2xl font-bold text-slate-600 tabular-nums">
                  {stats.cancelledAppointments}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4 col-span-2 sm:col-span-1">
                <p className="text-xs text-slate-500">Registered Patients</p>
                <p className="mt-1 font-display text-2xl font-bold text-slate-900 tabular-nums">
                  {stats.registeredPatients}
                </p>
              </div>
            </div>
          )}

          {(activeTab === 'overview' || activeTab === 'appointments') && renderAppointmentsTable()}

          {(activeTab === 'overview' || activeTab === 'history') && (
            <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
              <div className="border-b border-slate-100 px-6 py-4 flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Appointment Change History</h2>
                  <p className="text-xs text-slate-500">Real-time database audit trail</p>
                </div>
                <span className="text-xs text-slate-500 tabular-nums">{logs.length} entries</span>
              </div>
              <div className="divide-y divide-slate-100">
                {logs.slice(0, activeTab === 'overview' ? 8 : 100).map((log) => (
                  <div key={log.id} className="px-6 py-3.5 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="text-sm font-medium text-slate-900">
                        {log.patientName} <span aria-hidden="true">·</span>{' '}
                        <span className="text-teal-700">{log.action}</span>
                      </p>
                      <p className="text-xs text-slate-600">
                        {log.action === 'RESCHEDULED' && log.previousDate && log.newDate
                          ? `${log.previousDoctorName} (${formatShortDate(log.previousDate)} ${log.previousTime}) → ${log.newDoctorName} (${formatShortDate(log.newDate)} ${log.newTime})`
                          : log.newDate
                            ? `${log.newDoctorName} · ${formatFullDate(log.newDate)} at ${log.newTime}`
                            : log.previousDate
                              ? `${log.previousDoctorName} · ${formatFullDate(log.previousDate)} at ${log.previousTime}`
                              : ''}
                      </p>
                      {log.reason && <p className="text-xs text-slate-500">{log.reason}</p>}
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-xs text-slate-500">By {log.actorName}</p>
                      <p className="font-mono text-[11px] text-slate-400 tabular-nums">
                        {new Date(log.createdAt).toLocaleString()}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'doctors' && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {doctors.map((doc) => (
                <div key={doc.id} className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
                  <div className="flex items-center gap-3">
                    <DoctorAvatar src={doc.avatarUrl} name={doc.name} sizeClass="h-12 w-12" />
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">{doc.name}</h3>
                      <p className="text-xs text-slate-500">{doc.specialty}</p>
                    </div>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">{doc.bio}</p>
                  <div className="border-t border-slate-100 pt-3 text-xs text-slate-700 space-y-1">
                    <p>Working Days: {formatWorkingDays(doc.workingDays)}</p>
                    <p className="font-mono tabular-nums flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5 text-teal-600" />
                      {doc.startTime}–{doc.endTime} (30-min slots)
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </main>
      </div>

      {/* Appointment Detail Modal */}
      {selectedAppointment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
              <h3 className="font-display text-base font-bold text-slate-900">Appointment Details</h3>
              <button
                type="button"
                onClick={() => setSelectedAppointment(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <p className="text-slate-500">Patient</p>
                  <p className="mt-0.5 text-sm font-semibold text-slate-900">{selectedAppointment.patientName}</p>
                  <p className="text-slate-500">{selectedAppointment.patientEmail}</p>
                </div>
                <div>
                  <p className="text-slate-500">Consultant</p>
                  <p className="mt-0.5 text-sm font-semibold text-slate-900">{selectedAppointment.doctorName}</p>
                  <p className="text-slate-500">{selectedAppointment.doctorSpecialty}</p>
                </div>
                <div>
                  <p className="text-slate-500">Date & Time</p>
                  <p className="mt-0.5 text-sm font-medium text-slate-900">
                    {selectedAppointment.fullDateLabel} ·{' '}
                    <span className="font-mono tabular-nums">{selectedAppointment.appointmentTime}</span>
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Status</p>
                  <div className="mt-1">
                    <StatusText status={selectedAppointment.status} />
                  </div>
                </div>
              </div>

              {selectedAppointment.notes && (
                <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-700">
                  Note: {selectedAppointment.notes}
                </div>
              )}

              <div className="border-t border-slate-100 pt-4">
                <p className="text-xs font-semibold text-slate-800 mb-2">Change Audit Trail</p>
                <div className="space-y-2 max-h-44 overflow-y-auto">
                  {logs
                    .filter((l) => l.appointmentId === selectedAppointment.id)
                    .map((l) => (
                      <div key={l.id} className="rounded-lg border border-slate-100 bg-slate-50/70 p-2.5 text-xs">
                        <div className="flex justify-between font-medium text-slate-800">
                          <span>{l.action}</span>
                          <span className="font-mono text-[11px] text-slate-500">
                            {new Date(l.createdAt).toLocaleString()}
                          </span>
                        </div>
                        {l.reason && <p className="mt-0.5 text-slate-600">{l.reason}</p>}
                      </div>
                    ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Reset Demo Data Confirmation Dialog */}
      {resetModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-50 text-rose-600 shrink-0">
                <AlertCircle className="h-5 w-5" />
              </div>
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">Reset Clinic Demo Data?</h3>
                <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                  This will remove all test appointments, chat sessions, chat messages, and change logs, and restore the exact 3 initial seed appointments (Bilal Hassan, Usama Tariq, and Rabia Anwar). Demo accounts and doctors will remain intact.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2.5 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={resetting}
                onClick={() => setResetModalOpen(false)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={resetting}
                onClick={handleResetDemo}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
              >
                {resetting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Confirm Reset
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
