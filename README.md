# ShifaCare – AI Clinic Booking Assistant

**ShifaCare Family Clinic (Islamabad, Pakistan)** — An AI-powered clinic appointment booking, rescheduling, cancellation, and reception management platform supporting natural English and Roman Urdu conversations.

---
## Team Members
- NOOR UL AIN ZAHID (team Lead)
- HAMNAH FATIMA KHAN
- ZULAIKHA ARSHAD
- ARIBA LATIF

## Deployed Link
https://shifacare-lovat.vercel.app/
## 1. Problem Statement
Patients calling or messaging family clinics often experience delayed responses, schedule confusion across multiple part-time specialists, and accidental double bookings. Staff lack a unified real-time view of schedule changes and audit trails, while patients speaking Roman Urdu struggle with rigid English-only booking forms.

## 2. Proposed Solution
ShifaCare combines a conversational **Gemini AI** interpreter (`gemini-4-hydrogen` with structured JSON output) with a deterministic schedule validator and transactional database engine:
- Interprets natural-language requests in **English** and **Roman Urdu** (anchored to `CLINIC_TODAY=2026-12-15` in `Asia/Karachi`).
- Checks **real database availability** before proposing any action.
- Enforces an explicit **Confirmation Card workflow** — no booking, reschedule, or cancellation is ever saved until the patient clicks Confirm.
- Protects against double bookings via a **database-level partial unique index** (`WHERE status = 'BOOKED'`) and atomic transactions.
- Halts routine booking on medical emergencies (`1122` alert) and strictly enforces patient privacy via **Row Level Security (RLS)** and server-side RBAC.

---

## 3. Features
- **Bilingual AI Booking Assistant (English & Roman Urdu)**: Understands relative dates (`today`, `tomorrow`/`kal`, `day after tomorrow`/`parson`, `Friday`, `next Monday`), doctor names, specialties, and conversational follow-ups.
- **Mandatory Confirmation Workflow**: Displays current vs. proposed appointment details with verified availability before executing atomic DB writes.
- **Double-Booking Prevention**: Enforced at both the transactional application layer and the PostgreSQL partial unique index (`idx_appointments_unique_active_slot`). When a slot is occupied, retrieves real nearest alternative slots.
- **Emergency Safety Guardrail**: Detects chest pain or breathing difficulty and immediately instructs the patient to call `1122` or visit the nearest emergency department.
- **Patient Dashboard**: Upcoming appointments, interactive AI chat, manual slot picker, appointment history audit log, and profile.
- **Reception Admin Console**: Overview KPIs, searchable/filterable registry across all patients & doctors, change history audit drawer, and one-click **Reset Demo Data** (Reception-only).
- **Doctor Portal (Bonus)**: Dedicated read-only consultant view for Dr. Nadia Rehman, Dr. Kashif Mir, and Dr. Amna Farooq.

---

## 4. Technology Stack
- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Lucide React
- **Backend**: Node.js, Express, TypeScript (`server.ts` + `server/app.ts`)
- **AI**: Google Gemini API (`@google/genai`, `gemini-4-hydrogen`, Structured JSON `responseSchema`)
- **Database & Auth**:
  - **Production**: Supabase PostgreSQL, Supabase Auth, Row Level Security (RLS), and PL/pgSQL transactional RPCs (`supabase/migrations/001_initial_schema.sql`)
  - **Local Preview Fallback**: When `SUPABASE_URL` / `SUPABASE_SECRET_KEY` are not yet set in `.env`, the backend uses Node's built-in `node:sqlite` (`data/shifacare.db`) with the identical schema, partial unique index, ACID `BEGIN IMMEDIATE` transactions, and `scrypt` password hashing.

---

## 5. Clinic Schedule & Demo Clock
- **Fixed Demo Date**: `Tuesday, 15 December 2026` (`CLINIC_TODAY=2026-12-15`)
- **Fixed Time / Zone**: `09:00 Asia/Karachi` (`CLINIC_TIMEZONE=Asia/Karachi`)
- **Slot Duration**: `30 minutes` (final appointment starts 30 minutes before closing)
- **Closed**: Saturday & Sunday

| Doctor | Specialty | Working Days | Hours |
| --- | --- | --- | --- |
| Dr. Nadia Rehman | General Physician | Monday – Friday | 10:00–13:00 (last slot 12:30) |
| Dr. Kashif Mir | Dentist | Monday, Wednesday, Friday | 15:00–18:00 (last slot 17:30) |
| Dr. Amna Farooq | Paediatrician | Tuesday, Thursday | 11:00–14:00 (last slot 13:30) |

---

## 6. Demo Accounts (Password for all: `Demo123!`)
| Role | Name | Email | Initial Appointments |
| --- | --- | --- | --- |
| `RECEPTION` | Ayesha Khan (Reception) | `reception@shifacare.example` | Admin access to all |
| `PATIENT` | Bilal Hassan | `bilal@shifacare.example` | Dr. Nadia Rehman · Thu, 17 Dec 2026 · 11:00 |
| `PATIENT` | Usama Tariq | `usama@shifacare.example` | Dr. Kashif Mir · Wed, 16 Dec 2026 · 16:00 |
| `PATIENT` | Rabia Anwar | `rabia@shifacare.example` | Dr. Amna Farooq · Thu, 17 Dec 2026 · 11:00 (for child) |
| `PATIENT` | Hira Siddiqui | `hira@shifacare.example` | None (0 appointments) |
| `DOCTOR` | Dr. Nadia Rehman | `nadia@shifacare.example` | Consultant view |
| `DOCTOR` | Dr. Kashif Mir | `kashif@shifacare.example` | Consultant view |
| `DOCTOR` | Dr. Amna Farooq | `amna@shifacare.example` | Consultant view |

---

## 7. Database Schema
Defined in `supabase/migrations/001_initial_schema.sql`:
- `profiles`: Linked to `auth.users(id)`, stores `role` (`PATIENT`, `RECEPTION`, `DOCTOR`), `full_name`, `email`, `phone`.
- `doctors`: Stores consultant profiles, `working_days`, `start_time`, `end_time`, and `slot_duration_minutes`.
- `appointments`: Stores bookings with `status` (`BOOKED`, `CANCELLED`, `COMPLETED`) and partial unique index `idx_appointments_unique_active_slot ON appointments(doctor_id, appointment_date, appointment_time) WHERE status = 'BOOKED'`.
- `chat_sessions` & `chat_messages`: Persistent per-patient conversation threads.
- `pending_actions`: Server-tracked confirmation requests (`BOOK`, `RESCHEDULE`, `CANCEL`) preventing stale confirmations.
- `appointment_change_logs`: Immutable audit history of `SEEDED`, `BOOKED`, `RESCHEDULED`, and `CANCELLED` events.

---

## 8. Installation & Local Development
```bash
# 1. Install dependencies
npm install

# 2. Configure environment variables
cp .env.example .env.local
# Add your GEMINI_API_KEY (and Supabase keys if connecting Supabase)

# 3. Start full-stack dev server on port 3000
npm run dev
```

### Environment Variables (`.env.example`)
```env
GEMINI_API_KEY=
CLINIC_TODAY=2026-12-15
CLINIC_TIMEZONE=Asia/Karachi
SUPABASE_URL=
SUPABASE_SECRET_KEY=
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
VITE_SUPABASE_URL=
VITE_SUPABASE_PUBLISHABLE_KEY=
APP_URL=http://localhost:3000
```

---

## 9. Supabase Setup, Migration & Seeding
1. Create a new Supabase project at [supabase.com](https://supabase.com).
2. Open the **SQL Editor** in Supabase and run the entire contents of `supabase/migrations/001_initial_schema.sql`.
3. Copy your Project URL, Publishable (anon) Key, and Service Role Secret Key into `.env.local` (or Vercel Environment Variables).
4. Run the repeatable server-side seed script to create all 8 Supabase Auth accounts, profiles, doctors, and the exact 3 initial appointments:
   ```bash
   npm run seed:supabase
   ```
5. Restart the server (`npm run dev`). The backend automatically detects `SUPABASE_URL` & `SUPABASE_SECRET_KEY` and switches from Local SQLite Preview mode to Supabase PostgreSQL + Auth + RLS.

---

## 10. Testing Instructions
Run the automated integration suite covering all 9 required hackathon scenarios (rescheduling, reception verification, double-booking block & alternatives, Saturday closure, dentist Tuesday rejection, emergency `1122` alert, patient privacy enforcement, Roman Urdu `"Parson busy hoon, Friday kar do"`, and Reception demo reset):
```bash
npm test
```
Type-check and build production bundle:
```bash
npm run lint
npm run build
```

---

## 11. GitHub & Vercel Deployment
1. Push repository to GitHub (`.gitignore` excludes `node_modules/`, `dist/`, `.env.local`, and `data/`).
2. Import the repository in **Vercel**.
3. Set Environment Variables in Vercel Project Settings:
   - `GEMINI_API_KEY`
   - `SUPABASE_URL`
   - `SUPABASE_SECRET_KEY`
   - `CLINIC_TODAY=2026-12-15`
   - `CLINIC_TIMEZONE=Asia/Karachi`
4. Deploy — `vercel.json` routes `/api/*` to the server bundle and serves the Vite React SPA.

---

## 12. Known Limitations
- In sandbox environments without `SUPABASE_URL` / `SUPABASE_SECRET_KEY` configured, the server runs on a local file-backed SQLite database (`data/shifacare.db`) implementing the same relational constraints and transactions until Supabase credentials are connected.
- Gemini AI responses require a valid server-side `GEMINI_API_KEY`.
- The clinic clock defaults to the fixed hackathon date (`2026-12-15 09:00 Asia/Karachi`) via `CLINIC_TODAY` and `CLINIC_TIMEZONE`.
