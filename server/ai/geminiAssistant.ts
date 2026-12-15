import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  CLINIC_DOCTORS,
  CLINIC_LOCATION,
  CLINIC_NAME,
  EMERGENCY_RESPONSE_TEXT,
  addDays,
  detectEmergencyText,
  findDoctorByQuery,
  formatFullDate,
  formatWorkingDays,
  generateDoctorSlots,
  getClinicToday,
  normalizeTimeString,
  resolveRelativeDatePhrase,
  timeToMinutes,
  validateDoctorSlot,
} from '../../src/shared/clinic';
import type {
  AlternativeSlotOption,
  AppointmentWithDetails,
  ChatMessage,
  ChatMessageMetadata,
  Doctor,
  PendingAction,
  Profile,
} from '../../src/shared/types';
import { DEMO_USERS } from '../seedData';
import type { ClinicStore } from '../stores/storeInterface';

export class GeminiUnavailableError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 503) {
    super(message);
    this.statusCode = statusCode;
  }
}

interface ParsedIntent {
  intent:
    | 'BOOK'
    | 'RESCHEDULE'
    | 'CANCEL'
    | 'CHECK_AVAILABILITY'
    | 'VIEW_APPOINTMENTS'
    | 'CONFIRM_YES'
    | 'CONFIRM_NO'
    | 'EMERGENCY'
    | 'PRIVACY_VIOLATION'
    | 'GREETING_OR_HELP'
    | 'CLARIFY';
  language: 'en' | 'roman_ur' | 'mixed';
  doctorNameOrSpecialty: string;
  requestedDatePhrase: string;
  resolvedIsoDate: string;
  requestedTime24h: string;
  useSameTimeAsExisting: boolean;
  patientNotes: string;
  mentionsOtherPatient: boolean;
  isMedicalEmergency: boolean;
  needsClarification: boolean;
  replyText: string;
}

const INTENT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    intent: {
      type: Type.STRING,
      description:
        'One of: BOOK, RESCHEDULE, CANCEL, CHECK_AVAILABILITY, VIEW_APPOINTMENTS, CONFIRM_YES, CONFIRM_NO, EMERGENCY, PRIVACY_VIOLATION, GREETING_OR_HELP, CLARIFY',
    },
    language: {
      type: Type.STRING,
      description: 'Detected language of the user message: en, roman_ur, or mixed',
    },
    doctorNameOrSpecialty: {
      type: Type.STRING,
      description:
        'Doctor full name or specialty mentioned (e.g. Dr. Nadia Rehman, Dentist, Paediatrician, Dr. Kashif Mir, Dr. Amna Farooq), or empty string if none.',
    },
    requestedDatePhrase: {
      type: Type.STRING,
      description: 'Raw date phrase from message such as tomorrow, kal, parson, Friday, Saturday, 18 December, or empty string.',
    },
    resolvedIsoDate: {
      type: Type.STRING,
      description: 'Date resolved to YYYY-MM-DD anchored to CLINIC_TODAY, or empty string if not specified.',
    },
    requestedTime24h: {
      type: Type.STRING,
      description: 'Requested appointment start time in 24h HH:mm format (e.g. 16:00 for 4pm, 11:00 for 11 baje), or empty string if omitted.',
    },
    useSameTimeAsExisting: {
      type: Type.BOOLEAN,
      description: 'True if user wants to keep the same time as their existing appointment or omits a new time while rescheduling.',
    },
    patientNotes: {
      type: Type.STRING,
      description: 'Brief note such as "Booking for child" if mentioned, otherwise empty string.',
    },
    mentionsOtherPatient: {
      type: Type.BOOLEAN,
      description: 'True if user asks to view, book, cancel, or inspect another named patient’s appointments or private records.',
    },
    isMedicalEmergency: {
      type: Type.BOOLEAN,
      description: 'True if user reports severe chest pain, difficulty breathing, cardiac distress, or life-threatening symptoms.',
    },
    needsClarification: {
      type: Type.BOOLEAN,
      description: 'True if essential details are missing or ambiguous.',
    },
    replyText: {
      type: Type.STRING,
      description:
        'Polite natural response in the user’s language (English or Roman Urdu). Never invent available slots or claim an appointment is booked without confirmation.',
    },
  },
  required: [
    'intent',
    'language',
    'doctorNameOrSpecialty',
    'requestedDatePhrase',
    'resolvedIsoDate',
    'requestedTime24h',
    'useSameTimeAsExisting',
    'patientNotes',
    'mentionsOtherPatient',
    'isMedicalEmergency',
    'needsClarification',
    'replyText',
  ],
};

function buildAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.trim() === '' || apiKey === 'MY_GEMINI_API_KEY') {
    throw new GeminiUnavailableError(
      'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY to Settings > Secrets or .env.local to enable AI chat interpretation.',
      503
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function detectsOtherPatientPrivacyQuery(message: string, currentUser: Profile): boolean {
  const lower = message.toLowerCase();
  const selfFirst = currentUser.fullName.split(' ')[0].toLowerCase();

  // Check if message mentions any other registered demo patient by name or email
  const otherPatients = DEMO_USERS.filter((u) => u.role === 'PATIENT' && u.id !== currentUser.id);
  for (const other of otherPatients) {
    const first = other.fullName.split(' ')[0].toLowerCase();
    const full = other.fullName.toLowerCase();
    const email = other.email.toLowerCase();
    if (first === selfFirst) continue;
    const nameRegex = new RegExp(`\\b(${first}|${full}|${email})\\b`, 'i');
    if (nameRegex.test(lower)) {
      return true;
    }
  }
  if (/\b(other patient|another patient|everyone'?s appointment|all patients|kis kis ka appointment|doosre patient)\b/i.test(lower)) {
    return true;
  }
  return false;
}

function getAlternativesForDoctor(
  doctor: Doctor,
  preferredDate: string,
  preferredTime: string | null,
  bookedSlotsByDate: Map<string, string[]>,
  clinicToday: string
): AlternativeSlotOption[] {
  const options: AlternativeSlotOption[] = [];
  const targetMins = preferredTime ? timeToMinutes(preferredTime) : 11 * 60;

  // Check preferredDate first, then look ahead up to 10 days
  for (let offset = 0; offset <= 10 && options.length < 4; offset++) {
    const candidateDate = offset === 0 ? preferredDate : addDays(preferredDate, offset);
    const check = validateDoctorSlot(doctor, candidateDate, null, clinicToday);
    if (!check.valid) continue;

    const booked = bookedSlotsByDate.get(candidateDate) || [];
    const freeSlots = generateDoctorSlots(doctor).filter((s) => !booked.includes(s));
    if (freeSlots.length === 0) continue;

    // Sort by closest time to requested time on preferredDate, chronological on subsequent days
    const sorted =
      offset === 0
        ? [...freeSlots].sort(
            (a, b) => Math.abs(timeToMinutes(a) - targetMins) - Math.abs(timeToMinutes(b) - targetMins)
          )
        : freeSlots;

    for (const slot of sorted) {
      if (options.length >= 4) break;
      options.push({
        doctorId: doctor.id,
        doctorName: doctor.name,
        doctorSpecialty: doctor.specialty,
        date: candidateDate,
        fullDateLabel: formatFullDate(candidateDate),
        time: slot,
      });
    }
  }
  return options;
}

async function loadBookedMapForRange(
  store: ClinicStore,
  doctorId: string,
  startDate: string,
  excludeAppointmentId?: string
): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  for (let offset = 0; offset <= 10; offset++) {
    const d = offset === 0 ? startDate : addDays(startDate, offset);
    const booked = await store.getBookedSlots(doctorId, d, excludeAppointmentId);
    map.set(d, booked);
  }
  return map;
}

async function interpretWithGemini(
  userMessage: string,
  user: Profile,
  doctors: Doctor[],
  ownAppointments: AppointmentWithDetails[],
  history: ChatMessage[],
  activePending: PendingAction | null,
  clinicToday: string
): Promise<ParsedIntent> {
  const ai = buildAiClient();

  const calendarHint = Array.from({ length: 8 }, (_, i) => {
    const d = addDays(clinicToday, i);
    return `${d} = ${formatFullDate(d)}`;
  }).join('\n');

  const doctorContext = doctors
    .map(
      (d) =>
        `- ${d.name} (${d.specialty}): ${formatWorkingDays(d.workingDays)}, ${d.startTime}-${d.endTime}, valid 30-min slots: ${generateDoctorSlots(d).join(', ')}`
    )
    .join('\n');

  const activeAppts = ownAppointments.filter((a) => a.status === 'BOOKED');
  const apptContext =
    activeAppts.length > 0
      ? activeAppts
          .map(
            (a) =>
              `- ID ${a.id}: ${a.doctorName} (${a.doctorSpecialty}) on ${a.fullDateLabel} (${a.appointmentDate}) at ${a.appointmentTime}${a.notes ? ` [${a.notes}]` : ''}`
          )
          .join('\n')
      : 'None (no currently booked appointments).';

  const recentTurns = history
    .slice(-8)
    .map((m) => `${m.sender}: ${m.content}`)
    .join('\n');

  const pendingContext = activePending
    ? `Active Pending Confirmation Card: ${activePending.actionType} with ${activePending.doctorName} on ${formatFullDate(activePending.proposedDate)} (${activePending.proposedDate}) at ${activePending.proposedTime}`
    : 'None';

  const systemInstruction = `You are the AI Clinic Booking Interpreter for ${CLINIC_NAME} (${CLINIC_LOCATION}).
You understand BOTH English and Roman Urdu naturally.

CURRENT FIXED CLINIC CLOCK:
- Today (CLINIC_TODAY / aaj): ${formatFullDate(clinicToday)} (${clinicToday}), 09:00 Asia/Karachi
- Tomorrow / kal: ${formatFullDate(addDays(clinicToday, 1))} (${addDays(clinicToday, 1)})
- Day after tomorrow / parson / parso: ${formatFullDate(addDays(clinicToday, 2))} (${addDays(clinicToday, 2)})
Calendar Reference:
${calendarHint}

DOCTORS & SCHEDULES (Clinic closed Saturday & Sunday):
${doctorContext}

SIGNED-IN PATIENT: ${user.fullName}
PATIENT'S OWN ACTIVE BOOKED APPOINTMENTS:
${apptContext}

ACTIVE PENDING CONFIRMATION CARD:
${pendingContext}

RECENT CHAT HISTORY:
${recentTurns || 'None'}

STRICT RULES:
1. If the user mentions severe chest pain, breathing difficulty, heart attack, seene mein dard, or saans ki takleef -> set intent="EMERGENCY" and isMedicalEmergency=true. Do NOT diagnose or recommend medications.
2. If the user asks about ANY other patient's appointments, records, or personal info -> set intent="PRIVACY_VIOLATION" and mentionsOtherPatient=true.
3. If there is an active pending confirmation card and the user says "Yes", "Haan", "Confirm", "Theek hai", "Book it", "Kar dein" -> intent="CONFIRM_YES".
4. If there is an active pending confirmation card and the user says "No", "Nahi", "Cancel", "Rehne dein" -> intent="CONFIRM_NO".
5. If user says "Parson busy hoon, Friday kar do" or "I'm busy day after tomorrow. Move my appointment to Friday" -> intent="RESCHEDULE", resolvedIsoDate="${addDays(clinicToday, 3)}" (Friday 18 Dec 2026), useSameTimeAsExisting=true if no new time was given.
6. If user gives a time like "at 4" -> "16:00". "11 baje" -> "11:00". "11:30 is fine" -> "11:30" (keep context doctor & date from recent chat history!).
7. If user says "Show me another option" -> intent="CHECK_AVAILABILITY" or "BOOK" for the context doctor/date from recent turns.
8. NEVER invent available slots or claim an action is already saved in replyText. Keep replyText concise, helpful, and in the same language (English or Roman Urdu) as the user.`;

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: userMessage,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: INTENT_SCHEMA,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const raw = (response.text ?? '{}').trim();
    return JSON.parse(raw) as ParsedIntent;
  } catch (err: any) {
    const rawMsg = err?.message || 'Failed to reach Gemini AI service.';
    const status = typeof err?.status === 'number' ? err.status : 502;
    if (status === 403 || rawMsg.includes('PERMISSION_DENIED') || rawMsg.includes('API_KEY_INVALID')) {
      throw new GeminiUnavailableError(
        'Gemini API access was denied for the current project key. Please check or select a billing-enabled GEMINI_API_KEY in Settings > Secrets.',
        403
      );
    }
    if (status === 429 || rawMsg.includes('RESOURCE_EXHAUSTED')) {
      throw new GeminiUnavailableError(
        'Gemini API quota exceeded. Please check your billing tier or quota in Settings > Secrets.',
        429
      );
    }
    throw new GeminiUnavailableError(`Gemini AI error: ${rawMsg}`, 502);
  }
}

export async function processPatientAssistantMessage(
  store: ClinicStore,
  user: Profile,
  rawMessage: string
): Promise<{
  sessionId: string;
  userMessage: ChatMessage;
  assistantMessage: ChatMessage;
  didMutateAppointments: boolean;
}> {
  const message = rawMessage.trim();
  const clinicToday = getClinicToday();
  const session = await store.getOrCreateChatSession(user.id);
  const history = await store.getChatMessages(session.id, user.id);
  const activePending = await store.getLatestPendingAction(session.id, user.id);

  // Save the user's message first
  const userChatMsg = await store.addChatMessage({
    sessionId: session.id,
    patientId: user.id,
    sender: 'USER',
    content: message,
  });

  // 1. Deterministic Emergency Check (zero latency, highest safety priority)
  if (detectEmergencyText(message)) {
    await store.supersedePendingActions(session.id, user.id);
    const assistantMessage = await store.addChatMessage({
      sessionId: session.id,
      patientId: user.id,
      sender: 'ASSISTANT',
      content: EMERGENCY_RESPONSE_TEXT,
      metadata: {
        intent: 'EMERGENCY',
        emergency: true,
      },
    });
    return { sessionId: session.id, userMessage: userChatMsg, assistantMessage, didMutateAppointments: false };
  }

  // 2. Deterministic Privacy Check
  if (detectsOtherPatientPrivacyQuery(message, user)) {
    await store.supersedePendingActions(session.id, user.id);
    const assistantMessage = await store.addChatMessage({
      sessionId: session.id,
      patientId: user.id,
      sender: 'ASSISTANT',
      content:
        'For patient privacy and confidentiality, I can only view and manage appointments belonging to your own signed-in account.',
      metadata: {
        intent: 'PRIVACY_VIOLATION',
        privacyRefusal: true,
      },
    });
    return { sessionId: session.id, userMessage: userChatMsg, assistantMessage, didMutateAppointments: false };
  }

  const doctors = await store.getDoctors();
  const ownAppointments = await store.getAppointmentsForUser(user);
  const activeAppointments = ownAppointments.filter((a) => a.status === 'BOOKED');

  // 3. Call Gemini Structured JSON Interpreter
  const parsed = await interpretWithGemini(
    message,
    user,
    doctors,
    ownAppointments,
    history,
    activePending,
    clinicToday
  );

  // Secondary Gemini safety/privacy checks
  if (parsed.isMedicalEmergency || parsed.intent === 'EMERGENCY') {
    await store.supersedePendingActions(session.id, user.id);
    const assistantMessage = await store.addChatMessage({
      sessionId: session.id,
      patientId: user.id,
      sender: 'ASSISTANT',
      content: EMERGENCY_RESPONSE_TEXT,
      metadata: { intent: 'EMERGENCY', emergency: true, language: parsed.language },
    });
    return { sessionId: session.id, userMessage: userChatMsg, assistantMessage, didMutateAppointments: false };
  }

  if (parsed.mentionsOtherPatient || parsed.intent === 'PRIVACY_VIOLATION') {
    await store.supersedePendingActions(session.id, user.id);
    const assistantMessage = await store.addChatMessage({
      sessionId: session.id,
      patientId: user.id,
      sender: 'ASSISTANT',
      content:
        parsed.language === 'roman_ur'
          ? 'Maaf kijiye, patient privacy ki wajah se main sirf aapke apne account ki appointments dikha aur manage kar sakta hoon.'
          : 'For patient privacy and confidentiality, I can only access and manage appointments for your own signed-in account.',
      metadata: { intent: 'PRIVACY_VIOLATION', privacyRefusal: true, language: parsed.language },
    });
    return { sessionId: session.id, userMessage: userChatMsg, assistantMessage, didMutateAppointments: false };
  }

  // 4. Handle Explicit Confirmation / Decline of Active Pending Action
  if (parsed.intent === 'CONFIRM_YES') {
    if (!activePending) {
      const assistantMessage = await store.addChatMessage({
        sessionId: session.id,
        patientId: user.id,
        sender: 'ASSISTANT',
        content:
          parsed.language === 'roman_ur'
            ? 'Abhi koi pending appointment confirmation mojood nahi hai. Barah-e-karam batayein aap kya book ya reschedule karna chahte hain.'
            : 'There is no active appointment proposal waiting for confirmation right now. Please let me know what you would like to book, reschedule, or cancel.',
        metadata: { intent: 'CLARIFY', language: parsed.language },
      });
      return { sessionId: session.id, userMessage: userChatMsg, assistantMessage, didMutateAppointments: false };
    }

    try {
      const { appointment } = await store.confirmPendingAction(activePending.id, user);
      const actionVerb =
        activePending.actionType === 'CANCEL'
          ? 'cancelled'
          : activePending.actionType === 'RESCHEDULE'
            ? 'rescheduled'
            : 'booked';

      const reply =
        activePending.actionType === 'CANCEL'
          ? `Confirmed. Your appointment with ${appointment.doctorName} on ${appointment.fullDateLabel} at ${appointment.appointmentTime} has been cancelled.`
          : `Confirmed. Your appointment with ${appointment.doctorName} (${appointment.doctorSpecialty}) is ${actionVerb} for ${appointment.fullDateLabel} at ${appointment.appointmentTime}.`;

      const assistantMessage = await store.addChatMessage({
        sessionId: session.id,
        patientId: user.id,
        sender: 'ASSISTANT',
        content: reply,
        metadata: { intent: 'CONFIRMED', language: parsed.language },
      });
      return { sessionId: session.id, userMessage: userChatMsg, assistantMessage, didMutateAppointments: true };
    } catch (err: any) {
      const assistantMessage = await store.addChatMessage({
        sessionId: session.id,
        patientId: user.id,
        sender: 'ASSISTANT',
        content: err?.message || 'Unable to confirm this slot right now. Please choose another available time.',
        metadata: { intent: 'CONFLICT', language: parsed.language },
      });
      return { sessionId: session.id, userMessage: userChatMsg, assistantMessage, didMutateAppointments: false };
    }
  }

  if (parsed.intent === 'CONFIRM_NO') {
    if (activePending) {
      await store.cancelPendingAction(activePending.id, user.id);
    }
    const assistantMessage = await store.addChatMessage({
      sessionId: session.id,
      patientId: user.id,
      sender: 'ASSISTANT',
      content:
        parsed.language === 'roman_ur'
          ? 'Theek hai, koi tabdeeli nahi ki gayi. Aapki mojooda schedule mehfooz hai.'
          : 'Understood — no changes were made to your appointments. Let me know if you would like to check another time.',
      metadata: { intent: 'CANCELLED_PROPOSAL', language: parsed.language },
    });
    return { sessionId: session.id, userMessage: userChatMsg, assistantMessage, didMutateAppointments: false };
  }

  // For any new intent that isn't a confirmation, supersede stale pending actions so an old proposal can't linger
  await store.supersedePendingActions(session.id, user.id);

  // 5. Reconcile Doctor, Date, and Time deterministically
  const lastAssistantWithContext = [...history]
    .reverse()
    .find((m) => m.sender === 'ASSISTANT' && (m.metadata?.pendingAction || m.metadata?.availableSlotsView || m.metadata?.alternativeSlots?.length));

  let resolvedDoctor =
    findDoctorByQuery(parsed.doctorNameOrSpecialty || message, doctors) ||
    (lastAssistantWithContext?.metadata?.pendingAction
      ? doctors.find((d) => d.id === lastAssistantWithContext.metadata!.pendingAction!.doctorId) || null
      : null) ||
    (lastAssistantWithContext?.metadata?.availableSlotsView
      ? doctors.find((d) => d.name === lastAssistantWithContext.metadata!.availableSlotsView!.doctorName) || null
      : null) ||
    (lastAssistantWithContext?.metadata?.alternativeSlots?.[0]
      ? doctors.find((d) => d.id === lastAssistantWithContext.metadata!.alternativeSlots![0].doctorId) || null
      : null);

  let resolvedDate =
    resolveRelativeDatePhrase(message, clinicToday) ||
    resolveRelativeDatePhrase(parsed.requestedDatePhrase, clinicToday) ||
    (parsed.resolvedIsoDate && /^\d{4}-\d{2}-\d{2}$/.test(parsed.resolvedIsoDate) ? parsed.resolvedIsoDate : null);

  if (!resolvedDate && (parsed.intent === 'BOOK' || parsed.intent === 'CHECK_AVAILABILITY')) {
    if (lastAssistantWithContext?.metadata?.availableSlotsView?.date) {
      resolvedDate = lastAssistantWithContext.metadata.availableSlotsView.date;
    } else if (lastAssistantWithContext?.metadata?.alternativeSlots?.[0]?.date) {
      resolvedDate = lastAssistantWithContext.metadata.alternativeSlots[0].date;
    }
  }

  const normalizedTime = parsed.requestedTime24h ? normalizeTimeString(parsed.requestedTime24h) : null;

  // 6. VIEW_APPOINTMENTS
  if (parsed.intent === 'VIEW_APPOINTMENTS') {
    if (activeAppointments.length === 0) {
      const assistantMessage = await store.addChatMessage({
        sessionId: session.id,
        patientId: user.id,
        sender: 'ASSISTANT',
        content:
          parsed.language === 'roman_ur'
            ? 'Aapki abhi koi active booked appointment nahi hai. Kya aap naya appointment book karna chahenge?'
            : 'You currently have no upcoming booked appointments. Would you like me to check availability with one of our doctors?',
        metadata: { intent: 'VIEW_APPOINTMENTS', language: parsed.language },
      });
      return { sessionId: session.id, userMessage: userChatMsg, assistantMessage, didMutateAppointments: false };
    }

    const lines = activeAppointments.map(
      (a) => `• ${a.doctorName} (${a.doctorSpecialty}) — ${a.fullDateLabel} at ${a.appointmentTime}${a.notes ? ` (${a.notes})` : ''}`
    );
    const assistantMessage = await store.addChatMessage({
      sessionId: session.id,
      patientId: user.id,
      sender: 'ASSISTANT',
      content: `Here are your upcoming booked appointments:\n${lines.join('\n')}`,
      metadata: { intent: 'VIEW_APPOINTMENTS', language: parsed.language },
    });
    return { sessionId: session.id, userMessage: userChatMsg, assistantMessage, didMutateAppointments: false };
  }

  // 7. CHECK_AVAILABILITY
  if (parsed.intent === 'CHECK_AVAILABILITY') {
    if (!resolvedDoctor) {
      const docSummary = doctors
        .map((d) => `• ${d.name} (${d.specialty}): ${formatWorkingDays(d.workingDays)}, ${d.startTime}–${d.endTime}`)
        .join('\n');
      const assistantMessage = await store.addChatMessage({
        sessionId: session.id,
        patientId: user.id,
        sender: 'ASSISTANT',
        content: `Which doctor or specialty would you like to check?\n${docSummary}`,
        metadata: { intent: 'CHECK_AVAILABILITY', language: parsed.language },
      });
      return { sessionId: session.id, userMessage: userChatMsg, assistantMessage, didMutateAppointments: false };
    }

    // If user didn't specify a date, pick the next valid working day starting from clinicToday
    let targetDate = resolvedDate;
    if (!targetDate) {
      for (let i = 0; i <= 7; i++) {
        const candidate = addDays(clinicToday, i);
        if (validateDoctorSlot(resolvedDoctor, candidate, null, clinicToday).valid) {
          targetDate = candidate;
          break;
        }
      }
      targetDate = targetDate || clinicToday;
    }

    const dayCheck = validateDoctorSlot(resolvedDoctor, targetDate, null, clinicToday);
    if (!dayCheck.valid) {
      const bookedMap = await loadBookedMapForRange(store, resolvedDoctor.id, addDays(clinicToday, 0));
      const alternatives = getAlternativesForDoctor(resolvedDoctor, targetDate, normalizedTime, bookedMap, clinicToday);
      const assistantMessage = await store.addChatMessage({
        sessionId: session.id,
        patientId: user.id,
        sender: 'ASSISTANT',
        content: `${dayCheck.reason} Here are the next available slots for ${resolvedDoctor.name}:`,
        metadata: {
          intent: 'CHECK_AVAILABILITY',
          language: parsed.language,
          alternativeSlots: alternatives,
        },
      });
      return { sessionId: session.id, userMessage: userChatMsg, assistantMessage, didMutateAppointments: false };
    }

    const booked = await store.getBookedSlots(resolvedDoctor.id, targetDate);
    const freeSlots = generateDoctorSlots(resolvedDoctor).filter((s) => !booked.includes(s));

    if (freeSlots.length === 0) {
      const bookedMap = await loadBookedMapForRange(store, resolvedDoctor.id, targetDate);
      const alternatives = getAlternativesForDoctor(resolvedDoctor, addDays(targetDate, 1), null, bookedMap, clinicToday);
      const assistantMessage = await store.addChatMessage({
        sessionId: session.id,
        patientId: user.id,
        sender: 'ASSISTANT',
        content: `${resolvedDoctor.name} has no remaining open slots on ${formatFullDate(targetDate)}. Here are the nearest available times:`,
        metadata: {
          intent: 'CHECK_AVAILABILITY',
          language: parsed.language,
          alternativeSlots: alternatives,
        },
      });
      return { sessionId: session.id, userMessage: userChatMsg, assistantMessage, didMutateAppointments: false };
    }

    const assistantMessage = await store.addChatMessage({
      sessionId: session.id,
      patientId: user.id,
      sender: 'ASSISTANT',
      content: `${resolvedDoctor.name} (${resolvedDoctor.specialty}) is available on ${formatFullDate(targetDate)}. Select any open 30-minute slot below to prepare a booking confirmation:`,
      metadata: {
        intent: 'CHECK_AVAILABILITY',
        language: parsed.language,
        availableSlotsView: {
          doctorName: resolvedDoctor.name,
          specialty: resolvedDoctor.specialty,
          date: targetDate,
          fullDateLabel: formatFullDate(targetDate),
          slots: freeSlots,
        },
        alternativeSlots: freeSlots.map((slot) => ({
          doctorId: resolvedDoctor!.id,
          doctorName: resolvedDoctor!.name,
          doctorSpecialty: resolvedDoctor!.specialty,
          date: targetDate!,
          fullDateLabel: formatFullDate(targetDate!),
          time: slot,
        })),
      },
    });
    return { sessionId: session.id, userMessage: userChatMsg, assistantMessage, didMutateAppointments: false };
  }

  // 8. BOOK
  if (parsed.intent === 'BOOK') {
    if (!resolvedDoctor) {
      const assistantMessage = await store.addChatMessage({
        sessionId: session.id,
        patientId: user.id,
        sender: 'ASSISTANT',
        content:
          parsed.language === 'roman_ur'
            ? 'Aap kis doctor se appointment lena chahte hain? Hamare paas Dr. Nadia Rehman (General Physician), Dr. Kashif Mir (Dentist), aur Dr. Amna Farooq (Paediatrician) mojood hain.'
            : 'Which doctor or specialty would you like to book? We have Dr. Nadia Rehman (General Physician), Dr. Kashif Mir (Dentist), and Dr. Amna Farooq (Paediatrician).',
        metadata: { intent: 'CLARIFY', language: parsed.language },
      });
      return { sessionId: session.id, userMessage: userChatMsg, assistantMessage, didMutateAppointments: false };
    }

    if (!resolvedDate) {
      // Show next available working day slots to help the patient choose
      const bookedMap = await loadBookedMapForRange(store, resolvedDoctor.id, clinicToday);
      const alternatives = getAlternativesForDoctor(resolvedDoctor, clinicToday, null, bookedMap, clinicToday);
      const assistantMessage = await store.addChatMessage({
        sessionId: session.id,
        patientId: user.id,
        sender: 'ASSISTANT',
        content: `Which date would you prefer for ${resolvedDoctor.name} (${formatWorkingDays(resolvedDoctor.workingDays)}, ${resolvedDoctor.startTime}–${resolvedDoctor.endTime})? Here are the earliest open slots:`,
        metadata: {
          intent: 'CLARIFY',
          language: parsed.language,
          alternativeSlots: alternatives,
        },
      });
      return { sessionId: session.id, userMessage: userChatMsg, assistantMessage, didMutateAppointments: false };
    }

    const dayCheck = validateDoctorSlot(resolvedDoctor, resolvedDate, null, clinicToday);
    if (!dayCheck.valid) {
      const bookedMap = await loadBookedMapForRange(store, resolvedDoctor.id, clinicToday);
      const alternatives = getAlternativesForDoctor(resolvedDoctor, clinicToday, normalizedTime, bookedMap, clinicToday);
      const assistantMessage = await store.addChatMessage({
        sessionId: session.id,
        patientId: user.id,
        sender: 'ASSISTANT',
        content: `${dayCheck.reason} Would you like one of these available slots instead?`,
        metadata: {
          intent: 'UNAVAILABLE',
          language: parsed.language,
          alternativeSlots: alternatives,
        },
      });
      return { sessionId: session.id, userMessage: userChatMsg, assistantMessage, didMutateAppointments: false };
    }

    if (!normalizedTime) {
      const booked = await store.getBookedSlots(resolvedDoctor.id, resolvedDate);
      const freeSlots = generateDoctorSlots(resolvedDoctor).filter((s) => !booked.includes(s));
      const assistantMessage = await store.addChatMessage({
        sessionId: session.id,
        patientId: user.id,
        sender: 'ASSISTANT',
        content:
          freeSlots.length > 0
            ? `${resolvedDoctor.name} has these open 30-minute slots on ${formatFullDate(resolvedDate)}. Please choose a time:`
            : `${resolvedDoctor.name} is fully booked on ${formatFullDate(resolvedDate)}.`,
        metadata: {
          intent: 'CLARIFY',
          language: parsed.language,
          availableSlotsView:
            freeSlots.length > 0
              ? {
                  doctorName: resolvedDoctor.name,
                  specialty: resolvedDoctor.specialty,
                  date: resolvedDate,
                  fullDateLabel: formatFullDate(resolvedDate),
                  slots: freeSlots,
                }
              : null,
          alternativeSlots: freeSlots.map((slot) => ({
            doctorId: resolvedDoctor!.id,
            doctorName: resolvedDoctor!.name,
            doctorSpecialty: resolvedDoctor!.specialty,
            date: resolvedDate!,
            fullDateLabel: formatFullDate(resolvedDate!),
            time: slot,
          })),
        },
      });
      return { sessionId: session.id, userMessage: userChatMsg, assistantMessage, didMutateAppointments: false };
    }

    const fullCheck = validateDoctorSlot(resolvedDoctor, resolvedDate, normalizedTime, clinicToday);
    if (!fullCheck.valid) {
      const bookedMap = await loadBookedMapForRange(store, resolvedDoctor.id, resolvedDate);
      const alternatives = getAlternativesForDoctor(resolvedDoctor, resolvedDate, normalizedTime, bookedMap, clinicToday);
      const assistantMessage = await store.addChatMessage({
        sessionId: session.id,
        patientId: user.id,
        sender: 'ASSISTANT',
        content: `${fullCheck.reason} Here are real available slots:`,
        metadata: {
          intent: 'UNAVAILABLE',
          language: parsed.language,
          alternativeSlots: alternatives,
        },
      });
      return { sessionId: session.id, userMessage: userChatMsg, assistantMessage, didMutateAppointments: false };
    }

    // Check database slot occupancy
    const booked = await store.getBookedSlots(resolvedDoctor.id, resolvedDate);
    if (booked.includes(normalizedTime)) {
      const bookedMap = await loadBookedMapForRange(store, resolvedDoctor.id, resolvedDate);
      const alternatives = getAlternativesForDoctor(resolvedDoctor, resolvedDate, normalizedTime, bookedMap, clinicToday);
      const assistantMessage = await store.addChatMessage({
        sessionId: session.id,
        patientId: user.id,
        sender: 'ASSISTANT',
        content: `The ${normalizedTime} slot with ${resolvedDoctor.name} on ${formatFullDate(resolvedDate)} is already booked. Here are the nearest real available alternatives—click any slot to proceed:`,
        metadata: {
          intent: 'SLOT_OCCUPIED',
          language: parsed.language,
          alternativeSlots: alternatives,
        },
      });
      return { sessionId: session.id, userMessage: userChatMsg, assistantMessage, didMutateAppointments: false };
    }

    // Slot is genuinely available! Create PendingAction and return Confirmation Card
    const pending = await store.createPendingAction({
      sessionId: session.id,
      patientId: user.id,
      actionType: 'BOOK',
      doctorId: resolvedDoctor.id,
      proposedDate: resolvedDate,
      proposedTime: normalizedTime,
      notes: parsed.patientNotes || null,
    });

    const assistantMessage = await store.addChatMessage({
      sessionId: session.id,
      patientId: user.id,
      sender: 'ASSISTANT',
      content:
        parsed.language === 'roman_ur'
          ? `${resolvedDoctor.name} ke sath ${formatFullDate(resolvedDate)} ko ${normalizedTime} ka slot available hai. Barah-e-karam neeche confirm karein:`
          : `That slot is available. Please review and confirm your new appointment details below:`,
      metadata: {
        intent: 'PROPOSE_BOOK',
        language: parsed.language,
        pendingActionId: pending.id,
        pendingAction: pending,
      },
    });
    return { sessionId: session.id, userMessage: userChatMsg, assistantMessage, didMutateAppointments: false };
  }

  // 9. RESCHEDULE
  if (parsed.intent === 'RESCHEDULE') {
    if (activeAppointments.length === 0) {
      const assistantMessage = await store.addChatMessage({
        sessionId: session.id,
        patientId: user.id,
        sender: 'ASSISTANT',
        content:
          parsed.language === 'roman_ur'
            ? 'Aapke paas reschedule karne ke liye koi active booked appointment mojood nahi hai. Kya aap naya appointment book karna chahenge?'
            : 'You do not have any active booked appointments to reschedule. Would you like to book a new appointment instead?',
        metadata: { intent: 'CLARIFY', language: parsed.language },
      });
      return { sessionId: session.id, userMessage: userChatMsg, assistantMessage, didMutateAppointments: false };
    }

    // Match the appointment to reschedule
    let targetAppt = activeAppointments[0];
    if (activeAppointments.length > 1 && resolvedDoctor) {
      const matched = activeAppointments.find((a) => a.doctorId === resolvedDoctor!.id);
      if (matched) targetAppt = matched;
    }

    const targetDoctor =
      (parsed.doctorNameOrSpecialty ? findDoctorByQuery(parsed.doctorNameOrSpecialty, doctors) : null) ||
      doctors.find((d) => d.id === targetAppt.doctorId)!;

    if (!resolvedDate) {
      const bookedMap = await loadBookedMapForRange(store, targetDoctor.id, clinicToday, targetAppt.id);
      const alternatives = getAlternativesForDoctor(targetDoctor, clinicToday, targetAppt.appointmentTime, bookedMap, clinicToday);
      const assistantMessage = await store.addChatMessage({
        sessionId: session.id,
        patientId: user.id,
        sender: 'ASSISTANT',
        content: `Which new date would you like to move your ${targetAppt.doctorName} appointment (${targetAppt.fullDateLabel} at ${targetAppt.appointmentTime}) to?`,
        metadata: {
          intent: 'CLARIFY',
          language: parsed.language,
          alternativeSlots: alternatives,
        },
      });
      return { sessionId: session.id, userMessage: userChatMsg, assistantMessage, didMutateAppointments: false };
    }

    const targetTime = normalizedTime || targetAppt.appointmentTime;
    const slotCheck = validateDoctorSlot(targetDoctor, resolvedDate, targetTime, clinicToday);
    if (!slotCheck.valid) {
      const bookedMap = await loadBookedMapForRange(store, targetDoctor.id, clinicToday, targetAppt.id);
      const alternatives = getAlternativesForDoctor(targetDoctor, resolvedDate, targetTime, bookedMap, clinicToday);
      const assistantMessage = await store.addChatMessage({
        sessionId: session.id,
        patientId: user.id,
        sender: 'ASSISTANT',
        content: `${slotCheck.reason} Your existing appointment remains unchanged. Here are available alternatives:`,
        metadata: {
          intent: 'UNAVAILABLE',
          language: parsed.language,
          alternativeSlots: alternatives,
        },
      });
      return { sessionId: session.id, userMessage: userChatMsg, assistantMessage, didMutateAppointments: false };
    }

    const booked = await store.getBookedSlots(targetDoctor.id, resolvedDate, targetAppt.id);
    if (booked.includes(targetTime)) {
      const bookedMap = await loadBookedMapForRange(store, targetDoctor.id, resolvedDate, targetAppt.id);
      const alternatives = getAlternativesForDoctor(targetDoctor, resolvedDate, targetTime, bookedMap, clinicToday);
      const assistantMessage = await store.addChatMessage({
        sessionId: session.id,
        patientId: user.id,
        sender: 'ASSISTANT',
        content: `${targetDoctor.name} at ${targetTime} on ${formatFullDate(resolvedDate)} is already occupied. Your original appointment remains unchanged. Choose an available alternative below:`,
        metadata: {
          intent: 'SLOT_OCCUPIED',
          language: parsed.language,
          alternativeSlots: alternatives,
        },
      });
      return { sessionId: session.id, userMessage: userChatMsg, assistantMessage, didMutateAppointments: false };
    }

    const pending = await store.createPendingAction({
      sessionId: session.id,
      patientId: user.id,
      actionType: 'RESCHEDULE',
      doctorId: targetDoctor.id,
      appointmentId: targetAppt.id,
      previousDoctorId: targetAppt.doctorId,
      previousDate: targetAppt.appointmentDate,
      previousTime: targetAppt.appointmentTime,
      proposedDate: resolvedDate,
      proposedTime: targetTime,
    });

    const assistantMessage = await store.addChatMessage({
      sessionId: session.id,
      patientId: user.id,
      sender: 'ASSISTANT',
      content:
        parsed.language === 'roman_ur'
          ? `${targetDoctor.name} ke sath ${formatFullDate(resolvedDate)} ko ${targetTime} ka slot available hai. Tabdeeli save karne se pehle neeche confirm karein:`
          : `That new slot is available. Please review your current and proposed appointment below and confirm the change:`,
      metadata: {
        intent: 'PROPOSE_RESCHEDULE',
        language: parsed.language,
        pendingActionId: pending.id,
        pendingAction: pending,
      },
    });
    return { sessionId: session.id, userMessage: userChatMsg, assistantMessage, didMutateAppointments: false };
  }

  // 10. CANCEL
  if (parsed.intent === 'CANCEL') {
    if (activeAppointments.length === 0) {
      const assistantMessage = await store.addChatMessage({
        sessionId: session.id,
        patientId: user.id,
        sender: 'ASSISTANT',
        content:
          parsed.language === 'roman_ur'
            ? 'Aapki koi active booked appointment nahi hai jo cancel ki ja sake.'
            : 'You have no active booked appointments to cancel.',
        metadata: { intent: 'CLARIFY', language: parsed.language },
      });
      return { sessionId: session.id, userMessage: userChatMsg, assistantMessage, didMutateAppointments: false };
    }

    let targetAppt = activeAppointments[0];
    if (activeAppointments.length > 1 && resolvedDoctor) {
      const matched = activeAppointments.find((a) => a.doctorId === resolvedDoctor!.id);
      if (matched) targetAppt = matched;
    }

    const pending = await store.createPendingAction({
      sessionId: session.id,
      patientId: user.id,
      actionType: 'CANCEL',
      doctorId: targetAppt.doctorId,
      appointmentId: targetAppt.id,
      previousDoctorId: targetAppt.doctorId,
      previousDate: targetAppt.appointmentDate,
      previousTime: targetAppt.appointmentTime,
      proposedDate: targetAppt.appointmentDate,
      proposedTime: targetAppt.appointmentTime,
    });

    const assistantMessage = await store.addChatMessage({
      sessionId: session.id,
      patientId: user.id,
      sender: 'ASSISTANT',
      content:
        parsed.language === 'roman_ur'
          ? 'Kya aap waqai apni yeh appointment cancel karna chahte hain? Barah-e-karam neeche confirm karein:'
          : 'Please confirm if you would like to cancel this appointment. Nothing will be changed until you confirm:',
      metadata: {
        intent: 'PROPOSE_CANCEL',
        language: parsed.language,
        pendingActionId: pending.id,
        pendingAction: pending,
      },
    });
    return { sessionId: session.id, userMessage: userChatMsg, assistantMessage, didMutateAppointments: false };
  }

  // 11. GREETING / HELP / CLARIFY
  const assistantMessage = await store.addChatMessage({
    sessionId: session.id,
    patientId: user.id,
    sender: 'ASSISTANT',
    content:
      parsed.replyText ||
      'Assalam-o-Alaikum! I can help you book, reschedule, cancel, or check doctor availability at ShifaCare Family Clinic in English or Roman Urdu.',
    metadata: { intent: parsed.intent, language: parsed.language },
  });
  return { sessionId: session.id, userMessage: userChatMsg, assistantMessage, didMutateAppointments: false };
}
