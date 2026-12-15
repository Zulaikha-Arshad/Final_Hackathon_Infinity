import { useState, type FormEvent } from 'react';
import { Calendar, Clock, Loader2, Lock, Mail, MapPin, ShieldCheck, Stethoscope } from 'lucide-react';
import { CLINIC_DOCTORS, formatWorkingDays } from '../shared/clinic';
import type { ClinicClock, Profile } from '../shared/types';
import { api } from '../lib/api';
import { DoctorAvatar } from './DoctorAvatar';

interface LoginViewProps {
  clinic: ClinicClock | null;
  onLoginSuccess: (user: Profile) => void;
}

const DEMO_ACCOUNTS = [
  { label: 'Bilal Hassan', role: 'Patient · 1 Appt', email: 'bilal@shifacare.example' },
  { label: 'Usama Tariq', role: 'Patient · 1 Appt', email: 'usama@shifacare.example' },
  { label: 'Rabia Anwar', role: 'Patient · Child Appt', email: 'rabia@shifacare.example' },
  { label: 'Hira Siddiqui', role: 'Patient · 0 Appts', email: 'hira@shifacare.example' },
  { label: 'Reception Desk', role: 'Staff Admin', email: 'reception@shifacare.example' },
  { label: 'Dr. Nadia Rehman', role: 'General Physician', email: 'nadia@shifacare.example' },
  { label: 'Dr. Kashif Mir', role: 'Dentist', email: 'kashif@shifacare.example' },
  { label: 'Dr. Amna Farooq', role: 'Paediatrician', email: 'amna@shifacare.example' },
];

export function LoginView({ clinic, onLoginSuccess }: LoginViewProps) {
  const [email, setEmail] = useState('bilal@shifacare.example');
  const [password, setPassword] = useState('Demo123!');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imgError, setImgError] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const { user } = await api.login(email, password);
      onLoginSuccess(user);
    } catch (err: any) {
      setError(err?.message || 'Unable to sign in. Check your credentials.');
    } finally {
      setLoading(false);
    }
  };

  const quickLogin = async (demoEmail: string) => {
    setEmail(demoEmail);
    setPassword('Demo123!');
    setError(null);
    setLoading(true);
    try {
      const { user } = await api.login(demoEmail, 'Demo123!');
      onLoginSuccess(user);
    } catch (err: any) {
      setError(err?.message || 'Unable to sign in.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="bg-white border-b border-slate-200 px-6 py-4">
        <div className="mx-auto max-w-6xl flex items-center justify-between gap-8">
          <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-600 text-white">
              <Stethoscope className="h-4 w-4" />
            </div>
            <span className="font-display text-lg font-bold tracking-tight text-slate-900">
              ShifaCare
            </span>
          </div>

          <div className="hidden md:flex items-center gap-4 text-xs text-slate-600 whitespace-nowrap shrink-0">
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="h-3.5 w-3.5 text-teal-600" />
              Islamabad, Pakistan
            </span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
              <Calendar className="h-3.5 w-3.5 text-teal-600" />
              {clinic ? `${clinic.todayFullLabel} · ${clinic.fixedTime} PKT` : 'Tuesday, 15 December 2026 · 09:00 PKT'}
            </span>
          </div>
        </div>
      </header>

      <main className="flex-1 mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 lg:py-12">
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-stretch">
          {/* Left Column: Clinic Overview & Doctors */}
          <div className="lg:col-span-7 flex flex-col justify-between gap-6">
            <div className="relative overflow-hidden rounded-2xl border border-slate-200 bg-slate-900 min-h-[260px] flex items-end">
              {!imgError ? (
                <img
                  src="/src/assets/images/shifacare_clinic_interior_1797312909499.jpg"
                  alt="ShifaCare Family Clinic reception in Islamabad"
                  referrerPolicy="no-referrer"
                  onError={() => setImgError(true)}
                  className="absolute inset-0 h-full w-full object-cover opacity-80"
                />
              ) : null}
              <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/50 to-slate-950/20" />
              <div className="relative p-6 sm:p-8 text-white">
                <p className="text-xs font-medium text-teal-300">
                  ShifaCare Family Clinic · Islamabad
                </p>
                <h1 className="mt-2 font-display text-2xl sm:text-3xl font-bold tracking-tight text-balance">
                  AI-assisted clinic scheduling in English and Roman Urdu
                </h1>
                <p className="mt-2 max-w-xl text-sm text-slate-200 leading-relaxed">
                  Check real-time doctor availability, book 30-minute consultations, or reschedule existing appointments with verified confirmation before any change is saved.
                </p>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-6">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h2 className="text-sm font-semibold text-slate-900">Consultant Schedule</h2>
                <span className="text-xs text-slate-500">Mon–Fri · 30-min slots</span>
              </div>
              <div className="mt-4 divide-y divide-slate-100">
                {CLINIC_DOCTORS.map((doc) => (
                  <div key={doc.id} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
                    <div className="flex items-center gap-3 min-w-0">
                      <DoctorAvatar src={doc.avatarUrl} name={doc.name} sizeClass="h-10 w-10" />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 truncate">{doc.name}</p>
                        <p className="text-xs text-slate-500 truncate">{doc.specialty}</p>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-xs font-medium text-slate-700">{formatWorkingDays(doc.workingDays)}</p>
                      <p className="mt-0.5 inline-flex items-center gap-1 font-mono text-xs text-slate-500 tabular-nums">
                        <Clock className="h-3 w-3" />
                        {doc.startTime}–{doc.endTime}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Right Column: Sign-In Form & Demo Accounts */}
          <div className="lg:col-span-5 flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
            <div>
              <div className="flex items-center gap-2 text-teal-700">
                <ShieldCheck className="h-5 w-5" />
                <span className="text-xs font-semibold">Secure Clinic Portal</span>
              </div>
              <h2 className="mt-2 font-display text-xl font-bold text-slate-900">Sign in to ShifaCare</h2>
              <p className="mt-1 text-sm text-slate-600">
                Access your patient booking assistant, reception console, or doctor schedule.
              </p>

              <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                <div>
                  <label htmlFor="email" className="block text-xs font-medium text-slate-700">
                    Email address
                  </label>
                  <div className="relative mt-1.5">
                    <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      id="email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="bilal@shifacare.example"
                      className="w-full rounded-lg border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="password" className="block text-xs font-medium text-slate-700">
                    Password
                  </label>
                  <div className="relative mt-1.5">
                    <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      id="password"
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
                    />
                  </div>
                </div>

                {error && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-800">
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-teal-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                  Sign In
                </button>
              </form>

              <div className="mt-6 border-t border-slate-100 pt-5">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-slate-800">Quick Demo Sign-In</p>
                  <span className="font-mono text-xs text-slate-500">Pass: Demo123!</span>
                </div>
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {DEMO_ACCOUNTS.map((acc) => (
                    <button
                      key={acc.email}
                      type="button"
                      disabled={loading}
                      onClick={() => quickLogin(acc.email)}
                      className="flex flex-col items-start rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-left hover:border-teal-300 hover:bg-teal-50/50 transition-colors cursor-pointer"
                    >
                      <span className="text-xs font-semibold text-slate-900 truncate w-full">{acc.label}</span>
                      <span className="text-[11px] text-slate-500 truncate w-full">{acc.role}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {clinic && (
              <p className="mt-6 border-t border-slate-100 pt-4 text-[11px] text-slate-500">
                {clinic.databaseMode === 'supabase'
                  ? 'Connected to Supabase PostgreSQL with Row Level Security.'
                  : 'Local SQLite relational engine active. Add Supabase credentials in .env to switch to Supabase PostgreSQL + RLS.'}
              </p>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
