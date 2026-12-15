import { useState } from 'react';
import { Stethoscope } from 'lucide-react';

interface DoctorAvatarProps {
  src: string;
  name: string;
  sizeClass?: string;
}

export function DoctorAvatar({ src, name, sizeClass = 'h-11 w-11' }: DoctorAvatarProps) {
  const [failed, setFailed] = useState(false);

  if (failed || !src) {
    return (
      <div
        className={`${sizeClass} shrink-0 rounded-xl bg-teal-50 border border-teal-200 text-teal-700 flex items-center justify-center`}
        aria-label={name}
      >
        <Stethoscope className="h-5 w-5" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={name}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${sizeClass} shrink-0 rounded-xl object-cover border border-slate-200 bg-slate-100`}
    />
  );
}
