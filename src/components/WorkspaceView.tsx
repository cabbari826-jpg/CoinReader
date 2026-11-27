import { DragEvent, useMemo, useState } from 'react';
import {
  Archive,
  Download,
  FileSpreadsheet,
  FileText,
  ImageOff,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  ExportArtifact,
  OrderValidationSummary,
  QueuedPdfFile,
  ValidationStatus,
} from '../types/order';
import { formatCurrency, formatQty } from '../utils/numberUtils';
import { triggerBlobDownload } from '../utils/excelExporter';
import { CatalogIndex } from '../utils/validator';
import { PhotoStatusLabel, ValidationStatusLabel } from './StatusLabel';

interface WorkspaceViewProps {
  catalog: CatalogIndex | null;
  queuedPdfs: QueuedPdfFile[];
  summaries: OrderValidationSummary[];
  exportArtifacts: ExportArtifact[];
  isProcessing: boolean;
  isExporting: boolean;
  statusMessage: string;
  progressPct: number;
  errorMessage: string | null;
  onUploadPriceLists: (files: File[]) => void;
  onAddPdfFiles: (files: File[]) => void;
  onClearQueue: () => void;
  onLoadSampleBatch: () => void;
  onExtractAndValidate: () => void;
  onForceExtractAndValidate: () => void;
  onOpenPhotoReview: () => void;
  onExportAll: () => void;
}

const STATUS_FILTERS: ('All' | ValidationStatus)[] = [
  'All',
  ValidationStatus.VERIFIED,
  ValidationStatus.DISCREPANCY,
  ValidationStatus.MANUAL_REVIEW,
  ValidationStatus.UNMATCHED,
];

export function WorkspaceView({
  catalog,
  queuedPdfs,
  summaries,
  exportArtifacts,
  isProcessing,
  isExporting,
  statusMessage,
  progressPct,
  errorMessage,
  onUploadPriceLists,
  onAddPdfFiles,
  onClearQueue,
  onLoadSampleBatch,
  onExtractAndValidate,
  onForceExtractAndValidate,
  onOpenPhotoReview,
  onExportAll,
}: WorkspaceViewProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | ValidationStatus>('All');
  const [orderFilter, setOrderFilter] = useState<string>('All');

  const allLines = useMemo(() => summaries.flatMap((s) => s.lineResults), [summaries]);

  const filteredLines = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allLines.filter((r) => {
      if (statusFilter !== 'All' && r.status !== statusFilter) return false;
      if (orderFilter !== 'All' && r.orderNumber !== orderFilter) return false;
      if (!q) return true;
      return (
        r.line.sku.toLowerCase().includes(q) ||
        r.line.description.toLowerCase().includes(q) ||
        r.orderNumber.toLowerCase().includes(q) ||
        r.explanation.toLowerCase().includes(q)
      );
    });
  }, [allLines, searchQuery, statusFilter, orderFilter]);

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const dropped = Array.from(e.dataTransfer.files).filter((f) =>
      f.name.toLowerCase().endsWith('.pdf'),
    );
    if (dropped.length > 0) {
      onAddPdfFiles(dropped);
    }
  };

  return (
    <div className="space-y-6">
      {/* Input & Queue Configuration */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Official Price Lists */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">1. Official Price List(s)</h2>
                <p className="text-xs text-slate-500 mt-1">
                  Load one or more Excel, CSV, or PDF catalog files (e.g., Cat_3067, Cat_3068, Cat_3069).
                </p>
              </div>
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer transition-colors whitespace-nowrap shrink-0">
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Select Files</span>
                <input
                  type="file"
                  multiple
                  accept=".xlsx,.xls,.xlsm,.csv,.pdf"
                  className="sr-only"
                  onChange={(e) => {
                    const files = Array.from(e.target.files ?? []);
                    if (files.length > 0) onUploadPriceLists(files);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>

            <div className="mt-4 pt-4 border-t border-slate-100">
              {catalog && catalog.allItems.length > 0 ? (
                <div className="space-y-2">
                  <div className="flex items-baseline justify-between">
                    <span className="text-xs font-medium text-emerald-700">
                      {catalog.allItems.length} catalog products indexed
                    </span>
                    <span className="text-xs text-slate-500 tabular-nums">
                      {catalog.loadedFileNames.length} file(s)
                    </span>
                  </div>
                  <div className="text-xs text-slate-600 font-mono break-all">
                    {catalog.loadedFileNames.join(' · ')}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-400">
                  No price list loaded yet. Upload catalog spreadsheets or load the sample Coin batch.
                </p>
              )}
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
            <span className="text-xs text-slate-400">Multi-catalog SKU & Kit Q.ty merge enabled</span>
            <button
              type="button"
              onClick={onLoadSampleBatch}
              className="text-xs font-medium text-[#1E3A5F] hover:underline whitespace-nowrap"
            >
              Load Sample Coin Batch
            </button>
          </div>
        </div>

        {/* PDF Order Proposals Drop Zone & Queue */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">2. PDF Order Proposals</h2>
                <p className="text-xs text-slate-500 mt-1">
                  Drag and drop multi-page Coin PDF order proposals or import them from disk.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer transition-colors whitespace-nowrap">
                  <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Import PDFs</span>
                  <input
                    type="file"
                    multiple
                    accept=".pdf,application/pdf"
                    className="sr-only"
                    onChange={(e) => {
                      const files = Array.from(e.target.files ?? []);
                      if (files.length > 0) onAddPdfFiles(files);
                      e.target.value = '';
                    }}
                  />
                </label>
                {queuedPdfs.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearQueue}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 border border-slate-200 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap"
                    aria-label="Clear PDF queue"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Clear</span>
                  </button>
                )}
              </div>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              className={`mt-3 border border-dashed rounded-md px-4 py-3 transition-colors ${
                isDragging
                  ? 'border-[#1E3A5F] bg-slate-100'
                  : 'border-slate-300 bg-slate-50/70'
              }`}
            >
              {queuedPdfs.length === 0 ? (
                <div className="text-center py-3">
                  <p className="text-xs text-slate-500">
                    Drop PDF order files here (e.g., Document 64, 65, 66)
                  </p>
                </div>
              ) : (
                <div className="max-h-28 overflow-y-auto divide-y divide-slate-200/80">
                  {queuedPdfs.map((q) => (
                    <div key={q.id} className="py-1.5 flex items-center justify-between gap-4 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                        <span className="font-mono text-slate-800 truncate">{q.name}</span>
                        <span className="text-slate-400 tabular-nums shrink-0">
                          {(q.sizeBytes / 1024).toFixed(0)} KB
                        </span>
                      </div>
                      <span
                        className={`font-medium shrink-0 ${
                          q.status === 'Processed'
                            ? 'text-emerald-700'
                            : q.status === 'Error'
                              ? 'text-red-700'
                              : q.status === 'Skipped (Duplicate)'
                                ? 'text-amber-700'
                                : 'text-slate-600'
                        }`}
                      >
                        {q.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Primary Pipeline Action Row */}
          <div className="mt-4 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 flex-1 min-w-[200px]">
              <span className="text-xs text-slate-600 truncate">{statusMessage}</span>
              {isProcessing && (
                <span className="text-xs font-mono text-slate-500 tabular-nums">{progressPct}%</span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={onExtractAndValidate}
                disabled={isProcessing}
                className="px-4 py-2 text-xs font-medium text-white bg-[#1E3A5F] rounded-md hover:bg-[#162C49] disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                {isProcessing ? 'Processing Batch...' : '3. Extract & Validate Orders'}
              </button>

              <button
                type="button"
                onClick={onOpenPhotoReview}
                disabled={summaries.length === 0}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 transition-colors whitespace-nowrap"
              >
                4. Review Photos & Matches
              </button>

              <button
                type="button"
                onClick={onExportAll}
                disabled={summaries.length === 0 || isExporting}
                className="px-4 py-2 text-xs font-medium text-white bg-emerald-700 rounded-md hover:bg-emerald-800 disabled:opacity-40 transition-colors whitespace-nowrap"
              >
                {isExporting ? 'Generating Excel...' : '5. Export Excel Orders & Reports'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="bg-red-50 border border-red-200 rounded-lg px-4 py-3 text-xs text-red-800 flex items-center justify-between gap-4"
        >
          <span>{errorMessage}</span>
          {errorMessage.includes('Skipped duplicate') && (
            <button
              type="button"
              onClick={onForceExtractAndValidate}
              className="px-3 py-1.5 text-xs font-medium text-red-800 bg-white border border-red-300 rounded hover:bg-red-100 transition-colors whitespace-nowrap shrink-0"
            >
              Re-process Anyway
            </button>
          )}
        </div>
      )}

      {/* Exported Download Artifacts */}
      {exportArtifacts.length > 0 && (
        <section
          aria-label="Exported Excel files and reports"
          className="bg-white border border-slate-200 rounded-lg p-5"
        >
          <div className="flex items-center justify-between gap-4 pb-3 border-b border-slate-200">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Exported Excel Workbooks & Bundle
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Order workbooks include two-cell anchored product photos in Column A, live Excel formulas, and formatted summary tabs.
              </p>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-3">
            {exportArtifacts.map((art) => (
              <div
                key={art.id}
                className="border border-slate-200 rounded-md px-4 py-3 flex items-center justify-between gap-3 bg-slate-50/50"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {art.category === 'bundle' ? (
                    <Archive className="w-4 h-4 text-[#1E3A5F] shrink-0" aria-hidden="true" />
                  ) : (
                    <FileSpreadsheet className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-900 truncate">{art.label}</div>
                    <div
                      className="text-[11px] font-mono text-slate-500 truncate"
                      title={art.filename}
                    >
                      {art.filename} · {(art.sizeBytes / 1024).toFixed(1)} KB
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => triggerBlobDownload(art.blob, art.filename)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0"
                  aria-label={`Download ${art.filename}`}
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Download</span>
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Document-Level Summary Reconciliation */}
      {summaries.length > 0 && (
        <section
          aria-label="Order document totals reconciliation"
          className="bg-white border border-slate-200 rounded-lg overflow-hidden"
        >
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Document-Level Reconciliation</h2>
            <span className="text-xs text-slate-500 tabular-nums">{summaries.length} order(s)</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">Order #</th>
                  <th className="py-2.5 px-4">Source PDF</th>
                  <th className="py-2.5 px-4">Customer · Agent</th>
                  <th className="py-2.5 px-4 text-right">Calc Qty</th>
                  <th className="py-2.5 px-4 text-right">Stated Qty</th>
                  <th className="py-2.5 px-4 text-right">Calc Value</th>
                  <th className="py-2.5 px-4 text-right">Stated Value</th>
                  <th className="py-2.5 px-4 text-right">Discrepancy Impact</th>
                  <th className="py-2.5 px-4">Overall Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {summaries.map((s) => (
                  <tr key={s.order.fileHash} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-mono font-medium text-slate-900">
                      #{s.order.orderNumber}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-600">{s.order.sourcePdf}</td>
                    <td className="py-2.5 px-4 text-slate-700">
                      {s.order.customerName || '—'} · {s.order.agent || '—'}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {formatQty(s.calculatedTotalQty)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                      {formatQty(s.order.statedTotalQty)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {formatCurrency(s.calculatedTotalValue)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                      {formatCurrency(s.order.statedTotalValue)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-red-700">
                      {s.totalDiscrepancyValue > 0 ? formatCurrency(s.totalDiscrepancyValue) : '0.00'}
                    </td>
                    <td className="py-2.5 px-4">
                      <ValidationStatusLabel status={s.overallStatus} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Validation Results Preview Table */}
      <section
        aria-label="Validation results preview"
        className="bg-white border border-slate-200 rounded-lg overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Validation Results Preview</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Line-by-line audit comparing extracted PDF values against the loaded official catalog.
            </p>
          </div>

          {allLines.length > 0 && (
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative">
                <Search
                  className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2"
                  aria-hidden="true"
                />
                <label htmlFor="preview-search" className="sr-only">
                  Search SKU, description, or notes
                </label>
                <input
                  id="preview-search"
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search SKU or description..."
                  className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md w-56 focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20 focus:border-[#1E3A5F]"
                />
              </div>

              {summaries.length > 1 && (
                <div>
                  <label htmlFor="order-filter" className="sr-only">
                    Filter by order number
                  </label>
                  <select
                    id="order-filter"
                    value={orderFilter}
                    onChange={(e) => setOrderFilter(e.target.value)}
                    className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                  >
                    <option value="All">All Orders</option>
                    {summaries.map((s) => (
                      <option key={s.order.orderNumber} value={s.order.orderNumber}>
                        Order #{s.order.orderNumber}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div
                className="flex items-center gap-1 p-1 bg-slate-100 rounded-md overflow-x-auto"
                role="group"
                aria-label="Filter by validation status"
              >
                {STATUS_FILTERS.map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                      statusFilter === st
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {allLines.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <h3 className="text-sm font-medium text-slate-900">No validated lines yet</h3>
            <p className="mt-1 text-xs text-slate-500 max-w-md mx-auto">
              Select your official price list files, import PDF order proposals above, and click{' '}
              <span className="font-medium text-slate-700">Extract & Validate Orders</span> — or load the sample Coin batch to inspect a full run immediately.
            </p>
            <button
              type="button"
              onClick={onLoadSampleBatch}
              className="mt-4 px-4 py-2 text-xs font-medium text-white bg-[#1E3A5F] rounded-md hover:bg-[#162C49] transition-colors whitespace-nowrap"
            >
              Load Sample Coin Batch (Docs 64–66)
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-3">Photo</th>
                  <th className="py-2.5 px-3">Order</th>
                  <th className="py-2.5 px-3">SKU</th>
                  <th className="py-2.5 px-3">Description</th>
                  <th className="py-2.5 px-3 text-right">Qty</th>
                  <th className="py-2.5 px-3 text-right">PDF Price</th>
                  <th className="py-2.5 px-3 text-right">Official Price</th>
                  <th className="py-2.5 px-3 text-right">Diff</th>
                  <th className="py-2.5 px-3 text-right">Line Total</th>
                  <th className="py-2.5 px-3">Photo Status</th>
                  <th className="py-2.5 px-3">Validation Status</th>
                  <th className="py-2.5 px-3">Audit Explanation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {filteredLines.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-2 px-3">
                      {r.line.primaryPhotoDataUrl ? (
                        <img
                          src={r.line.primaryPhotoDataUrl}
                          alt={r.line.description || r.line.sku}
                          referrerPolicy="no-referrer"
                          className="w-10 h-10 object-cover rounded border border-slate-200 bg-slate-50"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded border border-dashed border-slate-300 bg-slate-50 flex items-center justify-center text-slate-400">
                          <ImageOff className="w-3.5 h-3.5" aria-hidden="true" />
                        </div>
                      )}
                    </td>
                    <td className="py-2 px-3 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                      #{r.orderNumber}
                    </td>
                    <td className="py-2 px-3 font-mono font-medium text-slate-900 whitespace-nowrap">
                      {r.line.sku}
                    </td>
                    <td className="py-2 px-3 max-w-[210px]">
                      <div className="text-slate-900 truncate" title={r.line.description}>
                        {r.line.description}
                      </div>
                      <div className="text-[11px] text-slate-400 truncate">
                        {r.line.department} · {r.line.colourInfo || '—'}
                      </div>
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-900">
                      {formatQty(r.line.quantity)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-900">
                      {formatCurrency(r.line.unitPrice)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600">
                      {formatCurrency(r.officialPrice)}
                    </td>
                    <td
                      className={`py-2 px-3 text-right font-mono tabular-nums ${
                        r.hasPriceDiscrepancy ? 'text-red-700 font-medium' : 'text-slate-500'
                      }`}
                    >
                      {r.priceDifference !== null
                        ? `${r.priceDifference > 0 ? '+' : ''}${r.priceDifference.toFixed(2)}`
                        : '—'}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-900">
                      {formatCurrency(r.line.lineTotal)}
                    </td>
                    <td className="py-2 px-3">
                      <PhotoStatusLabel status={r.line.photoStatus} />
                    </td>
                    <td className="py-2 px-3">
                      <ValidationStatusLabel status={r.status} />
                    </td>
                    <td className="py-2 px-3 max-w-[260px] text-slate-600">
                      <div className="line-clamp-2" title={r.explanation}>
                        {r.explanation}
                      </div>
                    </td>
                  </tr>
                ))}
                {filteredLines.length === 0 && (
                  <tr>
                    <td colSpan={12} className="py-8 text-center text-xs text-slate-500">
                      No rows match the current filter criteria.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
