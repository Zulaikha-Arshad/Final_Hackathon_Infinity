import type { UserRole } from '../src/shared/types';

export interface DemoUserSeed {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  password: string;
  phone?: string;
}

export const DEMO_USERS: DemoUserSeed[] = [
  {
    id: 'user_reception',
    email: 'reception@shifacare.example',
    fullName: 'Ayesha Khan (Reception)',
    role: 'RECEPTION',
    password: 'Demo123!',
    phone: '+92-51-5550100',
  },
  {
    id: 'user_bilal',
    email: 'bilal@shifacare.example',
    fullName: 'Bilal Hassan',
    role: 'PATIENT',
    password: 'Demo123!',
    phone: '+92-300-5550101',
  },
  {
    id: 'user_usama',
    email: 'usama@shifacare.example',
    fullName: 'Usama Tariq',
    role: 'PATIENT',
    password: 'Demo123!',
    phone: '+92-321-5550102',
  },
  {
    id: 'user_rabia',
    email: 'rabia@shifacare.example',
    fullName: 'Rabia Anwar',
    role: 'PATIENT',
    password: 'Demo123!',
    phone: '+92-333-5550103',
  },
  {
    id: 'user_hira',
    email: 'hira@shifacare.example',
    fullName: 'Hira Siddiqui',
    role: 'PATIENT',
    password: 'Demo123!',
    phone: '+92-345-5550104',
  },
  {
    id: 'user_doc_nadia',
    email: 'nadia@shifacare.example',
    fullName: 'Dr. Nadia Rehman',
    role: 'DOCTOR',
    password: 'Demo123!',
    phone: '+92-51-5550201',
  },
  {
    id: 'user_doc_kashif',
    email: 'kashif@shifacare.example',
    fullName: 'Dr. Kashif Mir',
    role: 'DOCTOR',
    password: 'Demo123!',
    phone: '+92-51-5550202',
  },
  {
    id: 'user_doc_amna',
    email: 'amna@shifacare.example',
    fullName: 'Dr. Amna Farooq',
    role: 'DOCTOR',
    password: 'Demo123!',
    phone: '+92-51-5550203',
  },
];

export interface InitialAppointmentSeed {
  id: string;
  patientId: string;
  patientEmail: string;
  doctorId: string;
  appointmentDate: string;
  appointmentTime: string;
  notes?: string;
}

export const INITIAL_APPOINTMENTS: InitialAppointmentSeed[] = [
  {
    id: 'appt_seed_bilal',
    patientId: 'user_bilal',
    patientEmail: 'bilal@shifacare.example',
    doctorId: 'doc_nadia',
    appointmentDate: '2026-12-17',
    appointmentTime: '11:00',
  },
  {
    id: 'appt_seed_usama',
    patientId: 'user_usama',
    patientEmail: 'usama@shifacare.example',
    doctorId: 'doc_kashif',
    appointmentDate: '2026-12-16',
    appointmentTime: '16:00',
  },
  {
    id: 'appt_seed_rabia',
    patientId: 'user_rabia',
    patientEmail: 'rabia@shifacare.example',
    doctorId: 'doc_amna',
    appointmentDate: '2026-12-17',
    appointmentTime: '11:00',
    notes: 'Booking for her child',
  },
];
