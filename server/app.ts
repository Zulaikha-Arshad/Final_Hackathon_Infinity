import express, { type NextFunction, type Request, type Response } from 'express';
import {
  CLINIC_LOCATION,
  CLINIC_NAME,
  DEFAULT_CLINIC_TIME,
  formatFullDate,
  generateDoctorSlots,
  getClinicTimezone,
  getClinicToday,
  validateDoctorSlot,
} from '../src/shared/clinic';
import type { Profile, UserRole } from '../src/shared/types';
import { GeminiUnavailableError, processPatientAssistantMessage } from './ai/geminiAssistant';
import { getClinicStore } from './stores';
import { type ClinicStore, StoreError } from './stores/storeInterface';

interface AuthenticatedRequest extends Request {
  user?: Profile;
}

export function createApp(injectedStore?: ClinicStore) {
  const app = express();
  const store = injectedStore || getClinicStore();

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  const parseCookieToken = (req: Request): string | null => {
    const raw = req.headers.cookie;
    if (!raw) return null;
    for (const part of raw.split(';')) {
      const [k, ...rest] = part.trim().split('=');
      if (k === 'shifacare_session') {
        return decodeURIComponent(rest.join('='));
      }
    }
    return null;
  };

  const requireAuth = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : null;
    const cookieToken = parseCookieToken(req);
    const token = bearerToken || cookieToken;

    if (!token) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }

    // If authenticated via cookie on a state-changing method, verify Origin or custom X-Requested-With header
    if (!bearerToken && cookieToken && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      const hasCustomHeader = req.headers['x-requested-with'] === 'ShifaCare-SPA';
      const origin = req.headers.origin;
      const expectedHost = (req.headers['x-forwarded-host'] || req.headers.host || '').toString().split(',')[0].trim();
      const originMatches = origin ? origin.endsWith(`://${expectedHost}`) : false;
      if (!hasCustomHeader && !originMatches) {
        res.status(403).json({ error: 'Invalid request origin.' });
        return;
      }
    }

    const user = await store.verifySession(token);
    if (!user) {
      res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
      return;
    }
    req.user = user;
    next();
  };

  const requireRole =
    (...roles: UserRole[]) =>
    (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      if (!req.user || !roles.includes(req.user.role)) {
        res.status(403).json({ error: 'You do not have permission to access this resource.' });
        return;
      }
      next();
    };

  // Health & Clinic Clock Metadata
  app.get('/api/health', (_req, res) => {
    const today = getClinicToday();
    res.json({
      ok: true,
      clinic: {
        today,
        todayFullLabel: formatFullDate(today),
        fixedTime: DEFAULT_CLINIC_TIME,
        timezone: getClinicTimezone(),
        clinicName: CLINIC_NAME,
        location: CLINIC_LOCATION,
        databaseMode: store.mode,
      },
      geminiConfigured: Boolean(
        process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
      ),
    });
  });

  // Authentication
  app.post('/api/auth/login', async (req, res) => {
    try {
      const { email, password } = req.body || {};
      if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
        res.status(400).json({ error: 'Email and password are required.' });
        return;
      }
      const result = await store.authenticate(email, password);
      if (!result) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }
      const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
      const cookieParts = [
        `shifacare_session=${encodeURIComponent(result.token)}`,
        'Path=/',
        'HttpOnly',
        isHttps ? 'SameSite=None' : 'SameSite=Lax',
        ...(isHttps ? ['Secure', 'Partitioned'] : []),
        `Max-Age=${60 * 60 * 24 * 7}`,
      ];
      res.setHeader('Set-Cookie', cookieParts.join('; '));
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Sign-in failed.' });
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
    const cookieParts = [
      'shifacare_session=',
      'Path=/',
      'HttpOnly',
      isHttps ? 'SameSite=None' : 'SameSite=Lax',
      ...(isHttps ? ['Secure', 'Partitioned'] : []),
      'Max-Age=0',
    ];
    res.setHeader('Set-Cookie', cookieParts.join('; '));
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  // Doctors & Real-Time Availability
  app.get('/api/doctors', requireAuth, async (_req, res) => {
    const doctors = await store.getDoctors();
    res.json({ doctors });
  });

  app.get('/api/doctors/:id/availability', requireAuth, async (req, res) => {
    const doctorId = String(req.params.id);
    const date = String(req.query.date || getClinicToday());
    const doctors = await store.getDoctors();
    const doctor = doctors.find((d) => d.id === doctorId);
    if (!doctor) {
      res.status(404).json({ error: 'Doctor not found.' });
      return;
    }

    const check = validateDoctorSlot(doctor, date, null, getClinicToday());
    if (!check.valid) {
      res.json({
        doctorId: doctor.id,
        doctorName: doctor.name,
        date,
        fullDateLabel: formatFullDate(date),
        isOpen: false,
        reason: check.reason,
        availableSlots: [],
        bookedSlots: [],
      });
      return;
    }

    const booked = await store.getBookedSlots(doctor.id, date);
    const allSlots = generateDoctorSlots(doctor);
    const availableSlots = allSlots.filter((s) => !booked.includes(s));

    res.json({
      doctorId: doctor.id,
      doctorName: doctor.name,
      date,
      fullDateLabel: formatFullDate(date),
      isOpen: true,
      availableSlots,
      bookedSlots: booked,
    });
  });

  // Appointments (RBAC-filtered in Store)
  app.get('/api/appointments', requireAuth, async (req: AuthenticatedRequest, res) => {
    const appointments = await store.getAppointmentsForUser(req.user!);
    res.json({ appointments });
  });

  app.get('/api/appointments/history', requireAuth, async (req: AuthenticatedRequest, res) => {
    const appointmentId = req.query.appointmentId ? String(req.query.appointmentId) : undefined;
    const logs = await store.getChangeLogs(req.user!, appointmentId);
    res.json({ logs });
  });

  // Propose Appointment Change (creates a server-side PendingAction; NEVER mutates appointments until /confirm)
  app.post('/api/appointments/propose', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const user = req.user!;
      if (user.role !== 'PATIENT') {
        res.status(403).json({ error: 'Only patients can propose appointment actions from this workspace.' });
        return;
      }

      const { actionType, doctorId, date, time, appointmentId, notes } = req.body || {};
      if (!['BOOK', 'RESCHEDULE', 'CANCEL'].includes(actionType)) {
        res.status(400).json({ error: 'Invalid appointment action type.' });
        return;
      }

      const session = await store.getOrCreateChatSession(user.id);
      const doctors = await store.getDoctors();
      const clinicToday = getClinicToday();

      if (actionType === 'CANCEL') {
        const appt = appointmentId ? await store.getAppointmentById(String(appointmentId)) : null;
        if (!appt || appt.patientId !== user.id) {
          res.status(404).json({ error: 'Appointment not found.' });
          return;
        }
        if (appt.status !== 'BOOKED') {
          res.status(409).json({ error: 'Only active booked appointments can be cancelled.' });
          return;
        }
        const pendingAction = await store.createPendingAction({
          sessionId: session.id,
          patientId: user.id,
          actionType: 'CANCEL',
          doctorId: appt.doctorId,
          appointmentId: appt.id,
          previousDoctorId: appt.doctorId,
          previousDate: appt.appointmentDate,
          previousTime: appt.appointmentTime,
          proposedDate: appt.appointmentDate,
          proposedTime: appt.appointmentTime,
          notes: typeof notes === 'string' ? notes : null,
        });
        res.json({ pendingAction });
        return;
      }

      const doctor = doctors.find((d) => d.id === String(doctorId));
      if (!doctor) {
        res.status(404).json({ error: 'Selected doctor was not found.' });
        return;
      }

      const check = validateDoctorSlot(doctor, String(date), String(time), clinicToday);
      if (!check.valid) {
        res.status(400).json({ error: check.reason });
        return;
      }

      let existingAppt = null;
      if (actionType === 'RESCHEDULE') {
        existingAppt = appointmentId ? await store.getAppointmentById(String(appointmentId)) : null;
        if (!existingAppt || existingAppt.patientId !== user.id) {
          res.status(404).json({ error: 'Original appointment not found.' });
          return;
        }
        if (existingAppt.status !== 'BOOKED') {
          res.status(409).json({ error: 'Only active booked appointments can be rescheduled.' });
          return;
        }
      }

      const booked = await store.getBookedSlots(doctor.id, String(date), existingAppt?.id);
      if (booked.includes(String(time))) {
        res.status(409).json({
          error: `${doctor.name} on ${formatFullDate(String(date))} at ${String(time)} is already booked. Please choose another available slot.`,
        });
        return;
      }

      const pendingAction = await store.createPendingAction({
        sessionId: session.id,
        patientId: user.id,
        actionType,
        doctorId: doctor.id,
        appointmentId: existingAppt?.id ?? null,
        previousDoctorId: existingAppt?.doctorId ?? null,
        previousDate: existingAppt?.appointmentDate ?? null,
        previousTime: existingAppt?.appointmentTime ?? null,
        proposedDate: String(date),
        proposedTime: String(time),
        notes: typeof notes === 'string' ? notes : null,
      });

      res.json({ pendingAction });
    } catch (err: any) {
      if (err instanceof StoreError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      res.status(500).json({ error: err?.message || 'Failed to prepare appointment confirmation.' });
    }
  });

  // Confirm Pending Action (atomic DB transaction + availability re-check)
  app.post('/api/appointments/confirm', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { actionId } = req.body || {};
      if (typeof actionId !== 'string' || !actionId) {
        res.status(400).json({ error: 'Missing confirmation action ID.' });
        return;
      }
      const result = await store.confirmPendingAction(actionId, req.user!);
      const session = await store.getOrCreateChatSession(req.user!.id);
      const verb =
        result.pendingAction.actionType === 'CANCEL'
          ? 'cancelled'
          : result.pendingAction.actionType === 'RESCHEDULE'
            ? 'rescheduled'
            : 'booked';

      await store.addChatMessage({
        sessionId: session.id,
        patientId: req.user!.id,
        sender: 'ASSISTANT',
        content:
          result.pendingAction.actionType === 'CANCEL'
            ? `Confirmed. Your appointment with ${result.appointment.doctorName} on ${result.appointment.fullDateLabel} at ${result.appointment.appointmentTime} has been cancelled.`
            : `Confirmed. Your appointment with ${result.appointment.doctorName} (${result.appointment.doctorSpecialty}) is ${verb} for ${result.appointment.fullDateLabel} at ${result.appointment.appointmentTime}.`,
        metadata: { intent: 'CONFIRMED' },
      });

      res.json(result);
    } catch (err: any) {
      if (err instanceof StoreError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      res.status(500).json({ error: err?.message || 'Failed to confirm appointment.' });
    }
  });

  // Decline Pending Action
  app.post('/api/appointments/decline', requireAuth, async (req: AuthenticatedRequest, res) => {
    const { actionId } = req.body || {};
    if (typeof actionId !== 'string' || !actionId) {
      res.status(400).json({ error: 'Missing confirmation action ID.' });
      return;
    }
    const cancelled = await store.cancelPendingAction(actionId, req.user!.id);
    if (!cancelled) {
      res.status(404).json({ error: 'Pending confirmation not found or already resolved.' });
      return;
    }
    res.json({ pendingAction: cancelled });
  });

  // Chat Session & AI Messages (Patient only)
  app.get('/api/chat/messages', requireAuth, requireRole('PATIENT'), async (req: AuthenticatedRequest, res) => {
    const session = await store.getOrCreateChatSession(req.user!.id);
    const messages = await store.getChatMessages(session.id, req.user!.id);
    res.json({ session, messages });
  });

  app.post('/api/chat/message', requireAuth, requireRole('PATIENT'), async (req: AuthenticatedRequest, res) => {
    try {
      const { message } = req.body || {};
      if (typeof message !== 'string' || !message.trim()) {
        res.status(400).json({ error: 'Message text is required.' });
        return;
      }
      const result = await processPatientAssistantMessage(store, req.user!, message);
      res.json(result);
    } catch (err: any) {
      if (err instanceof GeminiUnavailableError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      if (err instanceof StoreError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      res.status(500).json({ error: err?.message || 'Assistant could not process your request.' });
    }
  });

  // Reception Admin Endpoints
  app.get('/api/reception/overview', requireAuth, requireRole('RECEPTION'), async (req: AuthenticatedRequest, res) => {
    const [appointments, patients, doctors, logs] = await Promise.all([
      store.getAppointmentsForUser(req.user!),
      store.getPatients(),
      store.getDoctors(),
      store.getChangeLogs(req.user!),
    ]);

    const today = getClinicToday();
    const stats = {
      totalAppointments: appointments.length,
      todayAppointments: appointments.filter((a) => a.appointmentDate === today && a.status === 'BOOKED').length,
      upcomingAppointments: appointments.filter((a) => a.appointmentDate >= today && a.status === 'BOOKED').length,
      cancelledAppointments: appointments.filter((a) => a.status === 'CANCELLED').length,
      registeredPatients: patients.length,
    };

    res.json({ stats, appointments, patients, doctors, logs });
  });

  app.post('/api/reception/reset-demo', requireAuth, requireRole('RECEPTION'), async (req: AuthenticatedRequest, res) => {
    try {
      await store.resetDemoData(req.user!);
      const appointments = await store.getAppointmentsForUser(req.user!);
      const logs = await store.getChangeLogs(req.user!);
      res.json({
        ok: true,
        message: 'Demo clinic data has been restored to the original 3 seed appointments.',
        appointments,
        logs,
      });
    } catch (err: any) {
      if (err instanceof StoreError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      res.status(500).json({ error: err?.message || 'Failed to reset demo data.' });
    }
  });

  return app;
}
