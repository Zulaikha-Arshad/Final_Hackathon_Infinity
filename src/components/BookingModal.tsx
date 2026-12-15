import { useEffect, useState } from 'react';
import { Calendar, Clock, Loader2, X } from 'lucide-react';
import { addDays, formatFullDate, formatWorkingDays, getClinicToday } from '../shared/clinic';
import type { AppointmentWithDetails, Doctor, PendingAction } from '../shared/types';
import { api } from '../lib/api';
import { ConfirmationCard } from './ConfirmationCard';
import { DoctorAvatar } from './DoctorAvatar';

interface BookingModalProps {
  mode: 'BOOK' | 'RESCHEDULE';
  doctors: Doctor[];
  clinicToday: string;
  existingAppointment?: AppointmentWithDetails | null;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

export function BookingModal({
  mode,
  doctors,
  clinicToday,
  existingAppointment,
  onClose,
  onSuccess,
}: BookingModalProps) {
  const initialDoctorId = existingAppointment?.doctorId || doctors[0]?.id || 'doc_nadia';
  const [doctorId, setDoctorId] = useState(initialDoctorId);
  const [date, setDate] = useState(
    existingAppointment?.appointmentDate || addDays(clinicToday || getClinicToday(), 1)
  );
  const [selectedTime, setSelectedTime] = useState<string>('');
  const [notes, setNotes] = useState(existingAppointment?.notes || '');
  const [availability, setAvailability] = useState<{
    isOpen: boolean;
    reason?: string;
    availableSlots: string[];
    bookedSlots: string[];
    fullDateLabel: string;
  } | null>(null);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);

  const selectedDoctor = doctors.find((d) => d.id === doctorId);

  useEffect(() => {
    let active = true;
    setLoadingSlots(true);
    setSelectedTime('');
    setPendingAction(null);
    setError(null);
    api
      .getDoctorAvailability(doctorId, date)
      .then((res) => {
        if (!active) return;
        setAvailability(res);
      })
      .catch((err) => {
        if (!active) return;
        setError(err?.message || 'Could not load doctor availability.');
      })
      .finally(() => {
        if (active) setLoadingSlots(false);
      });
    return () => {
      active = false;
    };
  }, [doctorId, date]);

  const handlePropose = async () => {
    if (!selectedTime) return;
    setSubmitting(true);
    setError(null);
    try {
      const { pendingAction: proposed } = await api.proposeAppointmentAction({
        actionType: mode,
        doctorId,
        date,
        time: selectedTime,
        appointmentId: existingAppointment?.id,
        notes: notes.trim() || undefined,
      });
      setPendingAction(proposed);
    } catch (err: any) {
      setError(err?.message || 'Slot unavailable.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirm = async (actionId: string) => {
    setSubmitting(true);
    setError(null);
    try {
      const { appointment } = await api.confirmAppointmentAction(actionId);
      onSuccess(
        mode === 'RESCHEDULE'
          ? `Rescheduled with ${appointment.doctorName} to ${appointment.fullDateLabel} at ${appointment.appointmentTime}.`
          : `Booked with ${appointment.doctorName} for ${appointment.fullDateLabel} at ${appointment.appointmentTime}.`
      );
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Unable to confirm.');
      setPendingAction(null);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDecline = async (actionId: string) => {
    setSubmitting(true);
    try {
      await api.declineAppointmentAction(actionId);
      setPendingAction(null);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-[1px]">
      <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <div>
            <h3 className="font-display text-base font-bold text-slate-900">
              {mode === 'RESCHEDULE' ? 'Reschedule Appointment' : 'Book New Appointment'}
            </h3>
            {existingAppointment && (
              <p className="mt-0.5 text-xs text-slate-500">
                Current: {existingAppointment.doctorName} · {existingAppointment.fullDateLabel} at{' '}
                {existingAppointment.appointmentTime}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
            aria-label="Close dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="overflow-y-auto p-6 space-y-5">
          {!pendingAction ? (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-2">Select Doctor</label>
                <div className="grid grid-cols-1 gap-2">
                  {doctors.map((doc) => (
                    <button
                      key={doc.id}
                      type="button"
                      onClick={() => setDoctorId(doc.id)}
                      className={`flex items-center justify-between gap-3 rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                        doctorId === doc.id
                          ? 'border-teal-600 bg-teal-50/50'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <DoctorAvatar src={doc.avatarUrl} name={doc.name} sizeClass="h-9 w-9" />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 truncate">{doc.name}</p>
                          <p className="text-xs text-slate-500 truncate">
                            {doc.specialty} · {formatWorkingDays(doc.workingDays)}
                          </p>
                        </div>
                      </div>
                      <span className="font-mono text-xs text-slate-600 tabular-nums shrink-0">
                        {doc.startTime}–{doc.endTime}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label htmlFor="modal-date" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Appointment Date
                </label>
                <div className="relative">
                  <Calendar className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="modal-date"
                    type="date"
                    min={clinicToday}
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 font-mono tabular-nums focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  {formatFullDate(date)} · {selectedDoctor?.name}
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-2">
                  Available 30-Minute Slots
                </label>
                {loadingSlots ? (
                  <div className="flex items-center gap-2 py-4 text-xs text-slate-500">
                    <Loader2 className="h-4 w-4 animate-spin text-teal-600" />
                    Checking real-time availability...
                  </div>
                ) : availability && !availability.isOpen ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                    {availability.reason}
                  </div>
                ) : availability && availability.availableSlots.length === 0 ? (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                    No open slots remaining on {availability.fullDateLabel}. Please select another date.
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                    {availability?.availableSlots.map((slot) => (
                      <button
                        key={slot}
                        type="button"
                        onClick={() => setSelectedTime(slot)}
                        className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 font-mono text-xs font-medium tabular-nums transition-colors cursor-pointer ${
                          selectedTime === slot
                            ? 'border-teal-600 bg-teal-600 text-white'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-teal-400 hover:bg-teal-50/40'
                        }`}
                      >
                        <Clock className="h-3 w-3" />
                        {slot}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {mode === 'BOOK' && (
                <div>
                  <label htmlFor="modal-notes" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Visit Note (Optional)
                  </label>
                  <input
                    id="modal-notes"
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="e.g., Booking for child, dental checkup"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
                  />
                </div>
              )}

              {error && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                  {error}
                </div>
              )}

              <div className="flex justify-end gap-2.5 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!selectedTime || submitting}
                  onClick={handlePropose}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50 cursor-pointer"
                >
                  {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Review & Confirm
                </button>
              </div>
            </>
          ) : (
            <div className="space-y-3">
              {error && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                  {error}
                </div>
              )}
              <ConfirmationCard
                action={pendingAction}
                busy={submitting}
                onConfirm={handleConfirm}
                onDecline={handleDecline}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
