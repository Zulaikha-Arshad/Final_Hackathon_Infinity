import { useEffect, useState } from 'react';
import { Calendar, Clock, LogOut, RefreshCw, Stethoscope, Users } from 'lucide-react';
import { formatWorkingDays } from '../shared/clinic';
import type { AppointmentWithDetails, ClinicClock, Doctor, Profile } from '../shared/types';
import { api } from '../lib/api';
import { DoctorAvatar } from './DoctorAvatar';
import { StatusText } from './StatusText';

interface DoctorWorkspaceProps {
  user: Profile;
  clinic: ClinicClock | null;
  onLogout: () => void;
}

export function DoctorWorkspace({ user, clinic, onLogout }: DoctorWorkspaceProps) {
  const [appointments, setAppointments] = useState<AppointmentWithDetails[]>([]);
  const [doctorProfile, setDoctorProfile] = useState<Doctor | null>(null);
  const [loading, setLoading] = useState(true);

  const loadData = async () => {
    setLoading(true);
    try {
      const [{ appointments: appts }, { doctors }] = await Promise.all([
        api.getAppointments(),
        api.getDoctors(),
      ]);
      setAppointments(appts);
      const mine = doctors.find((d) => d.profileId === user.id || d.name === user.fullName) || null;
      setDoctorProfile(mine);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const activeBookings = appointments.filter((a) => a.status === 'BOOKED');

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="bg-white border-b border-slate-200 px-6 py-4">
        <div className="mx-auto max-w-6xl flex items-center justify-between gap-6">
          <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-600 text-white">
              <Stethoscope className="h-4 w-4" />
            </div>
            <span className="font-display text-lg font-bold tracking-tight text-slate-900">
              ShifaCare Doctor Desk
            </span>
          </div>

          <div className="hidden md:flex items-center gap-3 text-xs text-slate-600 whitespace-nowrap shrink-0">
            <Calendar className="h-3.5 w-3.5 text-teal-600" />
            <span className="font-mono tabular-nums">
              {clinic ? `${clinic.todayFullLabel} · ${clinic.fixedTime} PKT` : 'Tuesday, 15 December 2026 · 09:00 PKT'}
            </span>
          </div>

          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-6">
          <div className="flex items-center gap-4">
            <DoctorAvatar
              src={doctorProfile?.avatarUrl || ''}
              name={user.fullName}
              sizeClass="h-14 w-14"
            />
            <div>
              <h1 className="font-display text-xl font-bold text-slate-900">{user.fullName}</h1>
              {doctorProfile && (
                <p className="mt-0.5 text-sm text-slate-600">
                  {doctorProfile.specialty} · {formatWorkingDays(doctorProfile.workingDays)} ·{' '}
                  <span className="font-mono tabular-nums">
                    {doctorProfile.startTime}–{doctorProfile.endTime}
                  </span>
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-4">
            <div className="text-right">
              <p className="text-xs text-slate-500">Active Consultations</p>
              <p className="font-display text-2xl font-bold text-slate-900 tabular-nums">
                {activeBookings.length}
              </p>
            </div>
            <button
              type="button"
              onClick={loadData}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-teal-600" />
              <h2 className="text-sm font-semibold text-slate-900">Your Scheduled Appointments</h2>
            </div>
            <span className="text-xs text-slate-500">Read-only consultant view</span>
          </div>

          {loading ? (
            <div className="p-8 text-center text-sm text-slate-500">Loading your schedule...</div>
          ) : appointments.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No appointments currently scheduled under your calendar.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                  <tr>
                    <th className="px-6 py-3">Patient</th>
                    <th className="px-6 py-3">Date</th>
                    <th className="px-6 py-3">Time</th>
                    <th className="px-6 py-3">Notes</th>
                    <th className="px-6 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {appointments.map((appt) => (
                    <tr key={appt.id} className="hover:bg-slate-50/60">
                      <td className="px-6 py-3.5">
                        <p className="font-medium text-slate-900">{appt.patientName}</p>
                        <p className="text-xs text-slate-500">{appt.patientEmail}</p>
                      </td>
                      <td className="px-6 py-3.5 text-slate-700">{appt.fullDateLabel}</td>
                      <td className="px-6 py-3.5 font-mono text-xs text-slate-800 tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5 text-slate-400" />
                          {appt.appointmentTime}
                        </span>
                      </td>
                      <td className="px-6 py-3.5 text-xs text-slate-600">{appt.notes || '—'}</td>
                      <td className="px-6 py-3.5">
                        <StatusText status={appt.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
