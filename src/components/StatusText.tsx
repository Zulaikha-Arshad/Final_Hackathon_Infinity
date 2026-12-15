import { Check, CheckCircle2, XCircle } from 'lucide-react';
import type { AppointmentStatus } from '../shared/types';

export function StatusText({ status }: { status: AppointmentStatus }) {
  if (status === 'BOOKED') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 whitespace-nowrap">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
        Booked
      </span>
    );
  }

  if (status === 'CANCELLED') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 whitespace-nowrap">
        <XCircle className="h-3.5 w-3.5 shrink-0" />
        Cancelled
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-700 whitespace-nowrap">
      <Check className="h-3.5 w-3.5 shrink-0" />
      Completed
    </span>
  );
}
