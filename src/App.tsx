import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { ClinicClock, Profile } from './shared/types';
import { api, setAuthToken } from './lib/api';
import { DoctorWorkspace } from './components/DoctorWorkspace';
import { LoginView } from './components/LoginView';
import { PatientWorkspace } from './components/PatientWorkspace';
import { ReceptionWorkspace } from './components/ReceptionWorkspace';

export default function App() {
  const [user, setUser] = useState<Profile | null>(null);
  const [clinic, setClinic] = useState<ClinicClock | null>(null);
  const [booting, setBooting] = useState(true);

  useEffect(() => {
    let active = true;
    async function bootstrap() {
      try {
        const health = await api.health();
        if (active) setClinic(health.clinic);
      } catch {
        // Fallback clock if health probe fails temporarily
      }

      try {
        const { user: currentUser } = await api.me();
        if (active) setUser(currentUser);
      } catch {
        // Not signed in
      } finally {
        if (active) setBooting(false);
      }
    }
    bootstrap();
    return () => {
      active = false;
    };
  }, []);

  const handleLogout = async () => {
    try {
      await api.logout();
    } finally {
      setAuthToken(null);
      setUser(null);
    }
  };

  if (booting) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center gap-3 text-slate-600">
        <Loader2 className="h-6 w-6 animate-spin text-teal-600" />
        <p className="text-sm font-medium">Loading ShifaCare Family Clinic...</p>
      </div>
    );
  }

  if (!user) {
    return <LoginView clinic={clinic} onLoginSuccess={(u) => setUser(u)} />;
  }

  if (user.role === 'RECEPTION') {
    return <ReceptionWorkspace user={user} clinic={clinic} onLogout={handleLogout} />;
  }

  if (user.role === 'DOCTOR') {
    return <DoctorWorkspace user={user} clinic={clinic} onLogout={handleLogout} />;
  }

  return <PatientWorkspace user={user} clinic={clinic} onLogout={handleLogout} />;
}
