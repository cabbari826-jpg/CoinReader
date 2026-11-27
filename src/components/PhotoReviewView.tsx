import { useEffect, useState } from 'react';
import { ImageOff, Upload } from 'lucide-react';
import { OrderValidationSummary, PhotoStatus } from '../types/order';
import { ValidationStatusLabel } from './StatusLabel';

interface PhotoReviewViewProps {
  summaries: OrderValidationSummary[];
  onSaveEdits: (
    edits: Record<string, { sku: string; photoStatus: PhotoStatus; photoDataUrl: string | null; photoFilename?: string }>,
  ) => void;
  onGoToWorkspace: () => void;
}

interface EditableRowState {
  sku: string;
  photoStatus: PhotoStatus;
  photoDataUrl: string | null;
  photoFilename?: string;
}

export function PhotoReviewView({
  summaries,
  onSaveEdits,
  onGoToWorkspace,
}: PhotoReviewViewProps) {
  const [drafts, setDrafts] = useState<Record<string, EditableRowState>>({});
  const [filterMode, setFilterMode] = useState<'all' | 'attention'>('all');

  useEffect(() => {
    const initial: Record<string, EditableRowState> = {};
    for (const s of summaries) {
      for (const r of s.lineResults) {
        initial[r.id] = {
          sku: r.line.sku,
          photoStatus: r.line.photoStatus,
          photoDataUrl: r.line.primaryPhotoDataUrl,
          photoFilename: r.line.photoFilenames[0],
        };
      }
    }
    setDrafts(initial);
  }, [summaries]);

  const allRows = summaries.flatMap((s) => s.lineResults);
  const filteredRows =
    filterMode === 'attention'
      ? allRows.filter(
          (r) =>
            r.line.photoStatus === PhotoStatus.MISSING ||
            r.line.photoStatus === PhotoStatus.UNCERTAIN ||
            r.isUnmatched ||
            r.matchMethod === 'Fuzzy Description',
        )
      : allRows;

  const handlePhotoUpload = (lineId: string, file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setDrafts((prev) => ({
          ...prev,
          [lineId]: {
            ...prev[lineId],
            photoDataUrl: reader.result as string,
            photoStatus: PhotoStatus.VERIFIED,
            photoFilename: file.name,
          },
        }));
      }
    };
    reader.readAsDataURL(file);
  };

  if (allRows.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-12 text-center">
        <h2 className="text-lg font-semibold text-slate-900">No extracted orders to review</h2>
        <p className="mt-2 text-sm text-slate-500 max-w-md mx-auto">
          Import and validate one or more PDF order proposals in the Workspace first to inspect product photos and edit SKU pairings.
        </p>
        <button
          type="button"
          onClick={onGoToWorkspace}
          className="mt-5 px-4 py-2 text-sm font-medium text-white bg-[#1E3A5F] rounded-md hover:bg-[#162C49] transition-colors whitespace-nowrap"
        >
          Go to Workspace
        </button>
      </div>
    );
  }

  return (
    <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Image-to-SKU & Product Verification Review
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Inspect extracted thumbnails, correct mismatched SKUs, or replace missing photos before exporting Excel workbooks.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md" role="group" aria-label="Filter review items">
            <button
              type="button"
              onClick={() => setFilterMode('all')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                filterMode === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All Lines ({allRows.length})
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('attention')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                filterMode === 'attention' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Needs Attention
            </button>
          </div>

          <button
            type="button"
            onClick={() => onSaveEdits(drafts)}
            className="px-4 py-2 text-xs font-medium text-white bg-[#1E3A5F] rounded-md hover:bg-[#162C49] transition-colors whitespace-nowrap shrink-0"
          >
            Save & Revalidate
          </button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
              <th className="py-3 px-4">Order</th>
              <th className="py-3 px-4">Photo Preview</th>
              <th className="py-3 px-4">SKU (Editable)</th>
              <th className="py-3 px-4">Description</th>
              <th className="py-3 px-4">Photo Status</th>
              <th className="py-3 px-4">Validation Status</th>
              <th className="py-3 px-4 text-right">Replace Photo</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-sm">
            {filteredRows.map((res) => {
              const draft = drafts[res.id] || {
                sku: res.line.sku,
                photoStatus: res.line.photoStatus,
                photoDataUrl: res.line.primaryPhotoDataUrl,
              };
              return (
                <tr key={res.id} className="hover:bg-slate-50/70 transition-colors">
                  <td className="py-3 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                    #{res.orderNumber} · p.{res.line.pageNumber}
                  </td>
                  <td className="py-3 px-4">
                    {draft.photoDataUrl ? (
                      <img
                        src={draft.photoDataUrl}
                        alt={res.line.description || draft.sku}
                        referrerPolicy="no-referrer"
                        className="w-14 h-14 object-cover rounded border border-slate-200 bg-slate-50"
                      />
                    ) : (
                      <div className="w-14 h-14 rounded border border-dashed border-slate-300 bg-slate-50 flex flex-col items-center justify-center text-slate-400">
                        <ImageOff className="w-4 h-4" aria-hidden="true" />
                        <span className="text-[10px] mt-0.5">Missing</span>
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-4">
                    <label htmlFor={`sku-edit-${res.id}`} className="sr-only">
                      SKU for {res.line.description}
                    </label>
                    <input
                      id={`sku-edit-${res.id}`}
                      type="text"
                      value={draft.sku}
                      onChange={(e) =>
                        setDrafts((prev) => ({
                          ...prev,
                          [res.id]: { ...draft, sku: e.target.value.toUpperCase() },
                        }))
                      }
                      className="w-36 px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20 focus:border-[#1E3A5F]"
                    />
                  </td>
                  <td className="py-3 px-4 max-w-xs">
                    <div className="text-xs font-medium text-slate-900 truncate" title={res.line.description}>
                      {res.line.description}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5 truncate">
                      {res.line.department} · {res.matchMethod}
                    </div>
                  </td>
                  <td className="py-3 px-4">
                    <label htmlFor={`pstatus-${res.id}`} className="sr-only">
                      Photo status for {draft.sku}
                    </label>
                    <select
                      id={`pstatus-${res.id}`}
                      value={draft.photoStatus}
                      onChange={(e) =>
                        setDrafts((prev) => ({
                          ...prev,
                          [res.id]: { ...draft, photoStatus: e.target.value as PhotoStatus },
                        }))
                      }
                      className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20 focus:border-[#1E3A5F]"
                    >
                      {Object.values(PhotoStatus).map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-3 px-4">
                    <ValidationStatusLabel status={res.status} />
                  </td>
                  <td className="py-3 px-4 text-right">
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer transition-colors whitespace-nowrap">
                      <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Upload Image</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="sr-only"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handlePhotoUpload(res.id, f);
                        }}
                      />
                    </label>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
