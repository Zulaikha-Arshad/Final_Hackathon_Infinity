import { CalendarCheck2, CheckCircle2, Clock, Loader2, X, XCircle } from 'lucide-react';
import { formatFullDate } from '../shared/clinic';
import type { PendingAction } from '../shared/types';

interface ConfirmationCardProps {
  action: PendingAction;
  busy?: boolean;
  onConfirm: (actionId: string) => void;
  onDecline: (actionId: string) => void;
}

export function ConfirmationCard({ action, busy = false, onConfirm, onDecline }: ConfirmationCardProps) {
  const isPending = action.status === 'PENDING';
  const isConfirmed = action.status === 'CONFIRMED';
  const isCancelled = action.status === 'CANCELLED' || action.status === 'SUPERSEDED';

  const title =
    action.actionType === 'RESCHEDULE'
      ? 'Confirm Appointment Reschedule'
      : action.actionType === 'CANCEL'
        ? 'Confirm Appointment Cancellation'
        : 'Confirm New Appointment Booking';

  const confirmLabel =
    action.actionType === 'RESCHEDULE'
      ? 'Confirm Change'
      : action.actionType === 'CANCEL'
        ? 'Confirm Cancellation'
        : 'Confirm Booking';

  return (
    <div className="mt-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs text-slate-900">
      <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
        <div className="flex items-center gap-2">
          <CalendarCheck2 className="h-4 w-4 text-teal-600 shrink-0" />
          <h4 className="text-sm font-semibold text-slate-900">{title}</h4>
        </div>
        <div className="text-xs font-medium whitespace-nowrap">
          {isPending && (
            <span className="inline-flex items-center gap-1 text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Verified Available
            </span>
          )}
          {isConfirmed && (
            <span className="inline-flex items-center gap-1 text-teal-700">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Confirmed
            </span>
          )}
          {isCancelled && (
            <span className="inline-flex items-center gap-1 text-slate-500">
              <XCircle className="h-3.5 w-3.5" />
              {action.status === 'SUPERSEDED' ? 'Superseded' : 'Cancelled'}
            </span>
          )}
        </div>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        {(action.actionType === 'RESCHEDULE' || action.actionType === 'CANCEL') && action.previousDate && (
          <div className="rounded-lg bg-slate-50 p-3">
            <p className="text-xs font-medium text-slate-500">Current Appointment</p>
            <p className="mt-1 text-sm font-semibold text-slate-900">
              {action.previousDoctorName || action.doctorName}
            </p>
            <p className="mt-0.5 text-xs text-slate-600">{formatFullDate(action.previousDate)}</p>
            <p className="mt-1 inline-flex items-center gap-1 font-mono text-xs text-slate-700 tabular-nums">
              <Clock className="h-3 w-3 text-slate-400" />
              {action.previousTime}
            </p>
          </div>
        )}

        {action.actionType !== 'CANCEL' && (
          <div className="rounded-lg bg-teal-50/70 border border-teal-100 p-3">
            <p className="text-xs font-medium text-teal-800">
              {action.actionType === 'RESCHEDULE' ? 'Proposed New Appointment' : 'Proposed Appointment'}
            </p>
            <p className="mt-1 text-sm font-semibold text-slate-900">{action.doctorName}</p>
            <p className="text-xs text-slate-600">{action.doctorSpecialty}</p>
            <p className="mt-1 text-xs font-medium text-slate-800">{formatFullDate(action.proposedDate)}</p>
            <p className="mt-1 inline-flex items-center gap-1 font-mono text-xs font-semibold text-teal-900 tabular-nums">
              <Clock className="h-3 w-3 text-teal-700" />
              {action.proposedTime} (30 min)
            </p>
          </div>
        )}
      </div>

      {action.notes && (
        <p className="mt-2.5 text-xs text-slate-600">
          Note: {action.notes}
        </p>
      )}

      {isPending && (
        <div className="mt-4 flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-100">
          <button
            type="button"
            disabled={busy}
            onClick={() => onConfirm(action.id)}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
            {confirmLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onDecline(action.id)}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <X className="h-3.5 w-3.5" />
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}
