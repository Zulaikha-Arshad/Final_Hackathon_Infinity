import type { Doctor } from './types';

export const CLINIC_NAME = 'ShifaCare Family Clinic';
export const CLINIC_LOCATION = 'Islamabad, Pakistan';
export const DEFAULT_CLINIC_TODAY = '2026-12-15';
export const DEFAULT_CLINIC_TIMEZONE = 'Asia/Karachi';
export const DEFAULT_CLINIC_TIME = '09:00';
export const APPOINTMENT_DURATION_MINUTES = 30;

export const EMERGENCY_RESPONSE_TEXT =
  'Your symptoms may require urgent medical attention. Please call 1122 or go to the nearest emergency department now. Do not wait for a routine clinic appointment.';

export const CLINIC_DOCTORS: Doctor[] = [
  {
    id: 'doc_nadia',
    profileId: 'user_doc_nadia',
    name: 'Dr. Nadia Rehman',
    specialty: 'General Physician',
    workingDays: [1, 2, 3, 4, 5],
    startTime: '10:00',
    endTime: '13:00',
    slotDurationMinutes: 30,
    avatarUrl: '/src/assets/images/doctor_nadia_rehman_1797312910248.jpg',
    bio: 'Senior family and general medicine consultant for adult primary care, preventive checkups, and acute fever management.',
  },
  {
    id: 'doc_kashif',
    profileId: 'user_doc_kashif',
    name: 'Dr. Kashif Mir',
    specialty: 'Dentist',
    workingDays: [1, 3, 5],
    startTime: '15:00',
    endTime: '18:00',
    slotDurationMinutes: 30,
    avatarUrl: '/src/assets/images/doctor_kashif_mir_1797312912296.jpg',
    bio: 'Dental surgeon specializing in restorative dentistry, routine oral exams, scaling, and acute toothache care.',
  },
  {
    id: 'doc_amna',
    profileId: 'user_doc_amna',
    name: 'Dr. Amna Farooq',
    specialty: 'Paediatrician',
    workingDays: [2, 4],
    startTime: '11:00',
    endTime: '14:00',
    slotDurationMinutes: 30,
    avatarUrl: '/src/assets/images/doctor_amna_farooq_1797312909780.jpg',
    bio: 'Paediatric specialist dedicated to infant wellness, childhood vaccinations, growth monitoring, and paediatric consultations.',
  },
];

const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function getClinicToday(): string {
  if (typeof process !== 'undefined' && process.env?.CLINIC_TODAY) {
    return process.env.CLINIC_TODAY;
  }
  return DEFAULT_CLINIC_TODAY;
}

export function getClinicTimezone(): string {
  if (typeof process !== 'undefined' && process.env?.CLINIC_TIMEZONE) {
    return process.env.CLINIC_TIMEZONE;
  }
  return DEFAULT_CLINIC_TIMEZONE;
}

export function parseIsoDateParts(dateStr: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    return null;
  }
  return { year, month, day };
}

export function getDayOfWeek(dateStr: string): number {
  const parts = parseIsoDateParts(dateStr);
  if (!parts) return -1;
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
}

export function getDayName(dateStr: string): string {
  const dow = getDayOfWeek(dateStr);
  return dow >= 0 ? WEEKDAY_NAMES[dow] : '';
}

export function addDays(dateStr: string, offsetDays: number): string {
  const parts = parseIsoDateParts(dateStr);
  if (!parts) return dateStr;
  const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + offsetDays));
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatFullDate(dateStr: string): string {
  const parts = parseIsoDateParts(dateStr);
  if (!parts) return dateStr;
  const dow = getDayOfWeek(dateStr);
  return `${WEEKDAY_NAMES[dow]}, ${parts.day} ${MONTH_NAMES[parts.month - 1]} ${parts.year}`;
}

export function formatShortDate(dateStr: string): string {
  const parts = parseIsoDateParts(dateStr);
  if (!parts) return dateStr;
  return `${parts.day} ${MONTH_SHORT[parts.month - 1]} ${parts.year}`;
}

export function formatWorkingDays(days: number[]): string {
  if (days.length === 5 && days.every((d, i) => d === i + 1)) {
    return 'Monday to Friday';
  }
  return days.map((d) => WEEKDAY_NAMES[d]).join(', ');
}

export function timeToMinutes(timeStr: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(timeStr.trim());
  if (!match) return -1;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return -1;
  return h * 60 + m;
}

export function minutesToTime(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function generateDoctorSlots(doctor: Doctor): string[] {
  const start = timeToMinutes(doctor.startTime);
  const end = timeToMinutes(doctor.endTime);
  const step = doctor.slotDurationMinutes || APPOINTMENT_DURATION_MINUTES;
  const slots: string[] = [];
  // Final appointment must start 30 minutes before closing
  for (let mins = start; mins <= end - step; mins += step) {
    slots.push(minutesToTime(mins));
  }
  return slots;
}

export function validateDoctorSlot(
  doctor: Doctor,
  dateStr: string,
  timeStr?: string | null,
  clinicToday = getClinicToday()
): { valid: boolean; reason?: string; code?: 'PAST_DATE' | 'WEEKEND_CLOSED' | 'DOCTOR_UNAVAILABLE_DAY' | 'INVALID_TIME' } {
  const parts = parseIsoDateParts(dateStr);
  if (!parts) {
    return { valid: false, reason: 'Please provide a valid calendar date (YYYY-MM-DD).', code: 'INVALID_TIME' };
  }

  if (dateStr < clinicToday) {
    return {
      valid: false,
      reason: `${formatFullDate(dateStr)} is in the past. Today at the clinic is ${formatFullDate(clinicToday)}.`,
      code: 'PAST_DATE',
    };
  }

  const dow = getDayOfWeek(dateStr);
  if (dow === 0 || dow === 6) {
    return {
      valid: false,
      reason: `ShifaCare Family Clinic is closed on ${WEEKDAY_NAMES[dow]}s (${formatFullDate(dateStr)}). Clinic hours are Monday to Friday.`,
      code: 'WEEKEND_CLOSED',
    };
  }

  if (!doctor.workingDays.includes(dow)) {
    return {
      valid: false,
      reason: `${doctor.name} (${doctor.specialty}) does not consult on ${WEEKDAY_NAMES[dow]}s. Working days are ${formatWorkingDays(doctor.workingDays)} (${doctor.startTime}–${doctor.endTime}).`,
      code: 'DOCTOR_UNAVAILABLE_DAY',
    };
  }

  if (timeStr) {
    const normalizedTime = normalizeTimeString(timeStr);
    const validSlots = generateDoctorSlots(doctor);
    if (!normalizedTime || !validSlots.includes(normalizedTime)) {
      return {
        valid: false,
        reason: `${timeStr} is outside ${doctor.name}'s 30-minute consultation schedule (${doctor.startTime}–${doctor.endTime}, last slot at ${validSlots[validSlots.length - 1]}). Valid slots are: ${validSlots.join(', ')}.`,
        code: 'INVALID_TIME',
      };
    }
  }

  return { valid: true };
}

export function normalizeTimeString(input: string): string | null {
  const cleaned = input.trim().toLowerCase();
  const match = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm|baje)?$/.exec(cleaned);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = match[2] ? Number(match[2]) : 0;
  const meridiem = match[3];
  if (minute < 0 || minute > 59 || hour < 0 || hour > 23) return null;

  if (meridiem === 'pm' && hour < 12) {
    hour += 12;
  } else if (meridiem === 'am' && hour === 12) {
    hour = 0;
  } else if (!meridiem && hour >= 1 && hour <= 6) {
    // In clinic hours (10:00–18:00), "at 4" or "at 3:30" means 16:00 / 15:30
    hour += 12;
  }
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

export function findDoctorByQuery(query: string, doctors: Doctor[] = CLINIC_DOCTORS): Doctor | null {
  const q = query.toLowerCase();
  for (const doc of doctors) {
    if (
      q.includes(doc.name.toLowerCase()) ||
      q.includes(doc.name.replace(/^Dr\.\s*/i, '').toLowerCase()) ||
      q.includes(doc.name.replace(/^Dr\.\s*/i, '').split(' ')[0].toLowerCase())
    ) {
      return doc;
    }
  }
  if (q.includes('dentist') || q.includes('dental') || q.includes('teeth') || q.includes('tooth') || q.includes('daant')) {
    return doctors.find((d) => d.specialty === 'Dentist') ?? null;
  }
  if (
    q.includes('paediatric') ||
    q.includes('pediatric') ||
    q.includes('child') ||
    q.includes('bacha') ||
    q.includes('bachay') ||
    q.includes('kid')
  ) {
    return doctors.find((d) => d.specialty === 'Paediatrician') ?? null;
  }
  if (q.includes('general') || q.includes('physician') || q.includes('gp') || q.includes('fever') || q.includes('bukhar')) {
    return doctors.find((d) => d.specialty === 'General Physician') ?? null;
  }
  return null;
}

export function resolveRelativeDatePhrase(
  rawText: string,
  clinicToday = getClinicToday()
): string | null {
  const text = rawText.toLowerCase().trim();

  // Direct ISO date
  const isoMatch = /\b(2026-\d{2}-\d{2})\b/.exec(text);
  if (isoMatch && parseIsoDateParts(isoMatch[1])) {
    return isoMatch[1];
  }

  // Explicit day + December 2026 (e.g. "17 December", "Dec 18", "18th dec")
  const explicitDec = /\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(?:dec|december)\b|\b(?:dec|december)\s+(\d{1,2})(?:st|nd|rd|th)?\b/.exec(text);
  if (explicitDec) {
    const dayNum = Number(explicitDec[1] || explicitDec[2]);
    if (dayNum >= 1 && dayNum <= 31) {
      const candidate = `2026-12-${String(dayNum).padStart(2, '0')}`;
      if (parseIsoDateParts(candidate)) return candidate;
    }
  }

  // Relative phrases anchored to clinicToday (2026-12-15 Tuesday)
  if (/\b(day after tomorrow|parson|parso)\b/.test(text)) {
    return addDays(clinicToday, 2); // 2026-12-17
  }
  if (/\b(tomorrow|kal)\b/.test(text)) {
    return addDays(clinicToday, 1); // 2026-12-16
  }
  if (/\b(today|aaj)\b/.test(text)) {
    return clinicToday; // 2026-12-15
  }

  const weekdayMap: Array<{ pattern: RegExp; dow: number }> = [
    { pattern: /\b(sunday|itwar)\b/, dow: 0 },
    { pattern: /\b(monday|peer)\b/, dow: 1 },
    { pattern: /\b(tuesday|mangal)\b/, dow: 2 },
    { pattern: /\b(wednesday|budh)\b/, dow: 3 },
    { pattern: /\b(thursday|jummerat)\b/, dow: 4 },
    { pattern: /\b(friday|jummah|jumma)\b/, dow: 5 },
    { pattern: /\b(saturday|hafta)\b/, dow: 6 },
  ];

  const todayDow = getDayOfWeek(clinicToday);
  for (const item of weekdayMap) {
    if (item.pattern.test(text)) {
      const hasNext = /\bnext\b|\bagle\b|\baglay\b/.test(text);
      let diff = (item.dow - todayDow + 7) % 7;
      if (diff === 0) {
        diff = hasNext ? 7 : 0;
      } else if (hasNext && item.dow <= todayDow) {
        // e.g. on Tuesday, "next Monday" is +6 days (2026-12-21)
        // "next Tuesday" is +7 days (2026-12-22)
      }
      return addDays(clinicToday, diff);
    }
  }

  return null;
}

export function detectEmergencyText(message: string): boolean {
  const lower = message.toLowerCase();
  const emergencyPatterns = [
    /\bchest\s*pain\b/,
    /\bsevere\s+chest\b/,
    /\btightness\s+in\s+(my\s+)?chest\b/,
    /\bdifficulty\s+breathing\b/,
    /\btrouble\s+breathing\b/,
    /\bshortness\s+of\s+breath\b/,
    /\bcan'?t\s+breathe\b/,
    /\bcannot\s+breathe\b/,
    /\bbreathing\s+difficulty\b/,
    /\bheart\s+attack\b/,
    /\bseene\s+(mein|main|me)\s+(dard|pain|takleef)\b/,
    /\bsaans\s+(lene\s+(mein|main|me)|nahi\s+aa\s+raha|phool|mushkil|dushwari|band)\b/,
    /\bdil\s+ka\s+daura\b/,
    /\bunconscious\b/,
    /\bheavy\s+bleeding\b/,
  ];
  return emergencyPatterns.some((re) => re.test(lower));
}
