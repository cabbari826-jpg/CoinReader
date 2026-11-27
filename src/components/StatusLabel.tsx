import { AlertCircle, AlertTriangle, CheckCircle2, HelpCircle, Minus } from 'lucide-react';
import { PhotoStatus, ValidationStatus } from '../types/order';

interface ValidationStatusLabelProps {
  status: ValidationStatus;
}

export function ValidationStatusLabel({ status }: ValidationStatusLabelProps) {
  switch (status) {
    case ValidationStatus.VERIFIED:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
          <span>{status}</span>
        </span>
      );
    case ValidationStatus.DISCREPANCY:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 whitespace-nowrap">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 text-red-600" aria-hidden="true" />
          <span>{status}</span>
        </span>
      );
    case ValidationStatus.UNMATCHED:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 whitespace-nowrap">
          <HelpCircle className="w-3.5 h-3.5 shrink-0 text-red-600" aria-hidden="true" />
          <span>{status}</span>
        </span>
      );
    case ValidationStatus.MANUAL_REVIEW:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 whitespace-nowrap">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600" aria-hidden="true" />
          <span>{status}</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 whitespace-nowrap">
          <Minus className="w-3.5 h-3.5 shrink-0 text-slate-400" aria-hidden="true" />
          <span>{status}</span>
        </span>
      );
  }
}

interface PhotoStatusLabelProps {
  status: PhotoStatus;
}

export function PhotoStatusLabel({ status }: PhotoStatusLabelProps) {
  switch (status) {
    case PhotoStatus.VERIFIED:
      return <span className="text-xs font-medium text-emerald-700 whitespace-nowrap">Verified</span>;
    case PhotoStatus.MULTIPLE:
      return <span className="text-xs font-medium text-slate-700 whitespace-nowrap">Multiple Photos</span>;
    case PhotoStatus.UNCERTAIN:
      return <span className="text-xs font-medium text-amber-700 whitespace-nowrap">Uncertain</span>;
    case PhotoStatus.MISSING:
    default:
      return <span className="text-xs font-medium text-red-700 whitespace-nowrap">Missing</span>;
  }
}
