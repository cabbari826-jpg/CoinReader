import { HistoryEntry } from '../types/order';
import { formatCurrency } from '../utils/numberUtils';
import { ValidationStatusLabel } from './StatusLabel';

interface HistoryViewProps {
  entries: HistoryEntry[];
  logs: string[];
  onClearHistory: () => void;
  onGoToWorkspace: () => void;
}

export function HistoryView({
  entries,
  logs,
  onClearHistory,
  onGoToWorkspace,
}: HistoryViewProps) {
  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Processing History</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Persistent record of processed PDF orders, SHA-256 duplicate hashes, and validation summaries.
            </p>
          </div>
          {entries.length > 0 && (
            <button
              type="button"
              onClick={onClearHistory}
              className="px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-md hover:bg-red-50 transition-colors whitespace-nowrap"
            >
              Clear History
            </button>
          )}
        </div>

        {entries.length === 0 ? (
          <div className="p-12 text-center">
            <h3 className="text-sm font-medium text-slate-900">No processing history recorded yet</h3>
            <p className="mt-1 text-xs text-slate-500 max-w-md mx-auto">
              Processed batches and exported order workbooks are automatically logged here to prevent duplicate processing.
            </p>
            <button
              type="button"
              onClick={onGoToWorkspace}
              className="mt-4 px-4 py-2 text-xs font-medium text-white bg-[#1E3A5F] rounded-md hover:bg-[#162C49] transition-colors whitespace-nowrap"
            >
              Go to Workspace
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">Processed At</th>
                  <th className="py-2.5 px-4">PDF Filename</th>
                  <th className="py-2.5 px-4">Order #</th>
                  <th className="py-2.5 px-4 text-right">Lines</th>
                  <th className="py-2.5 px-4 text-right">Total Value</th>
                  <th className="py-2.5 px-4 text-right">Discrepancies</th>
                  <th className="py-2.5 px-4">Validation Status</th>
                  <th className="py-2.5 px-4">File Hash</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {entries.map((e) => (
                  <tr key={e.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                      {e.processedAt}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-900">{e.filename}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-800">#{e.orderNumber}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">{e.lineCount}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {formatCurrency(e.totalValue)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {e.discrepancyCount}
                    </td>
                    <td className="py-2.5 px-4">
                      <ValidationStatusLabel status={e.validationStatus} />
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-400">
                      {e.fileHash.slice(0, 12)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Processing Log File Preview */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-3.5 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">Processing Log</h3>
        </div>
        <div className="p-4 bg-slate-50 font-mono text-xs text-slate-700 max-h-56 overflow-y-auto space-y-1">
          {logs.length === 0 ? (
            <p className="text-slate-400">No events logged yet.</p>
          ) : (
            logs.map((line, i) => <div key={i}>{line}</div>)
          )}
        </div>
      </section>
    </div>
  );
}
