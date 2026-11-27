import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AppSettings,
  ExportArtifact,
  HistoryEntry,
  OrderDocument,
  OrderValidationSummary,
  PhotoStatus,
  QueuedPdfFile,
  ValidationStatus,
} from './types/order';
import {
  getSampleCatalogIndex,
  getSampleQueuedFiles,
} from './data/sampleCoinBatch';
import { computeSha256Hex } from './utils/numberUtils';
import { loadPriceListFiles } from './utils/priceListLoader';
import { extractPdfOrder } from './utils/pdfExtractor';
import {
  CatalogIndex,
  revalidateSummaries,
  validateOrder,
} from './utils/validator';
import { generateExportArtifacts } from './utils/excelExporter';
import {
  appendProcessingLog,
  clearProcessingHistoryAndLogs,
  findDuplicateHistoryEntry,
  loadHistory,
  loadProcessingLogs,
  loadSettings,
  saveHistory,
  saveSettings,
} from './utils/historyStore';
import { KpiStrip } from './components/KpiStrip';
import { WorkspaceView } from './components/WorkspaceView';
import { PhotoReviewView } from './components/PhotoReviewView';
import { HistoryView } from './components/HistoryView';
import { SettingsView } from './components/SettingsView';

type ActiveTab = 'workspace' | 'review' | 'history' | 'settings';

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('workspace');
  const [catalog, setCatalog] = useState<CatalogIndex | null>(null);
  const [queuedPdfs, setQueuedPdfs] = useState<QueuedPdfFile[]>([]);
  const [summaries, setSummaries] = useState<OrderValidationSummary[]>([]);
  const [exportArtifacts, setExportArtifacts] = useState<ExportArtifact[]>([]);

  const [history, setHistory] = useState<HistoryEntry[]>(() => loadHistory());
  const [logs, setLogs] = useState<string[]>(() => loadProcessingLogs());
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());

  const [isProcessing, setIsProcessing] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [statusMessage, setStatusMessage] = useState(
    'Ready. Load official price list(s) and import PDF orders.',
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const logEvent = useCallback((level: 'INFO' | 'WARN' | 'ERROR', msg: string) => {
    const next = appendProcessingLog(level, msg);
    setLogs(next);
  }, []);

  const handleUploadPriceLists = async (files: File[]) => {
    setErrorMessage(null);
    try {
      const nextCatalog = await loadPriceListFiles(files);
      setCatalog(nextCatalog);
      const msg = `Loaded ${nextCatalog.allItems.length} catalog products from ${nextCatalog.loadedFileNames.length} file(s).`;
      setStatusMessage(msg);
      logEvent('INFO', msg);
      if (summaries.length > 0) {
        setSummaries((prev) =>
          revalidateSummaries(
            prev,
            nextCatalog,
            settings.roundingTolerance,
            settings.fuzzyMatchThreshold,
          ),
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load price list files.';
      setErrorMessage(msg);
      logEvent('ERROR', msg);
    }
  };

  const handleAddPdfFiles = (files: File[]) => {
    setErrorMessage(null);
    setQueuedPdfs((prev) => {
      const existingNames = new Set(prev.map((p) => p.name));
      const additions: QueuedPdfFile[] = [];
      for (const f of files) {
        if (!existingNames.has(f.name)) {
          additions.push({
            id: `${f.name}-${f.size}-${f.lastModified}`,
            name: f.name,
            sizeBytes: f.size,
            status: 'Queued',
            file: f,
          });
        }
      }
      return [...prev, ...additions];
    });
    setStatusMessage(`Queued ${files.length} PDF order file(s).`);
  };

  const handleClearQueue = () => {
    setQueuedPdfs([]);
    setSummaries([]);
    setExportArtifacts([]);
    setProgressPct(0);
    setErrorMessage(null);
    setStatusMessage('Queue cleared.');
  };

  const handleLoadSampleBatch = useCallback(() => {
    setErrorMessage(null);
    const sampleCat = getSampleCatalogIndex();
    const sampleQueue = getSampleQueuedFiles();
    setCatalog(sampleCat);
    setQueuedPdfs(sampleQueue);
    setSummaries([]);
    setExportArtifacts([]);
    setProgressPct(0);
    setActiveTab('workspace');
    const msg = `Sample Coin batch staged: ${sampleCat.allItems.length} catalog items and ${sampleQueue.length} PDF orders.`;
    setStatusMessage(msg);
    logEvent('INFO', msg);
  }, [logEvent]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('autostart') === '1') {
        handleLoadSampleBatch();
      }
    }
  }, [handleLoadSampleBatch]);

  const handleExtractAndValidate = async (bypassDuplicates = false) => {
    setErrorMessage(null);
    if (queuedPdfs.length === 0) {
      setErrorMessage('Import at least one PDF order file (or load the sample batch) before validating.');
      return;
    }
    if (!catalog || catalog.allItems.length === 0) {
      setErrorMessage('Select one or more Official Price List files before validating.');
      return;
    }

    setIsProcessing(true);
    setExportArtifacts([]);
    setProgressPct(0);

    const newSummaries: OrderValidationSummary[] = [];
    const updatedQueue: QueuedPdfFile[] = [];
    const skippedNotes: string[] = [];

    try {
      for (let i = 0; i < queuedPdfs.length; i++) {
        const item = queuedPdfs[i];
        setStatusMessage(`Extracting & validating ${item.name}...`);
        setProgressPct(Math.round((i / queuedPdfs.length) * 100));

        let orderDoc: OrderDocument;
        if (item.sampleOrder) {
          orderDoc = structuredClone(item.sampleOrder);
        } else if (item.file) {
          const buf = await item.file.arrayBuffer();
          const hash = await computeSha256Hex(buf);
          if (!settings.allowDuplicateProcessing && !bypassDuplicates) {
            const dup = findDuplicateHistoryEntry(history, hash);
            if (dup) {
              const msg = `Skipped duplicate PDF '${item.name}' (previously processed ${dup.processedAt}).`;
              skippedNotes.push(msg);
              logEvent('WARN', msg);
              updatedQueue.push({ ...item, status: 'Skipped (Duplicate)' });
              continue;
            }
          }
          orderDoc = await extractPdfOrder(item.file);
        } else {
          updatedQueue.push({ ...item, status: 'Error', errorMessage: 'Missing file handle' });
          continue;
        }

        if (item.sampleOrder && !settings.allowDuplicateProcessing && !bypassDuplicates) {
          const dup = findDuplicateHistoryEntry(history, orderDoc.fileHash);
          if (dup) {
            const msg = `Skipped duplicate PDF '${item.name}' (previously processed ${dup.processedAt}).`;
            skippedNotes.push(msg);
            logEvent('WARN', msg);
            updatedQueue.push({ ...item, status: 'Skipped (Duplicate)' });
            continue;
          }
        }

        const summary = validateOrder(
          orderDoc,
          catalog,
          settings.roundingTolerance,
          settings.fuzzyMatchThreshold,
        );
        newSummaries.push(summary);
        updatedQueue.push({ ...item, status: 'Processed' });

        logEvent(
          'INFO',
          `Processed '${orderDoc.sourcePdf}' (Order #${orderDoc.orderNumber}): ${orderDoc.lines.length} lines, status=${summary.overallStatus}`,
        );
      }

      setQueuedPdfs(updatedQueue);
      setSummaries(newSummaries);
      setProgressPct(100);

      if (skippedNotes.length > 0 && newSummaries.length === 0) {
        setErrorMessage(
          `${skippedNotes.join(' ')} Enable "Allow re-processing previously audited PDF files" in Settings to re-run.`,
        );
        setStatusMessage('All queued files were skipped as duplicates.');
      } else {
        const extra = skippedNotes.length > 0 ? ` (${skippedNotes.length} duplicate skipped)` : '';
        setStatusMessage(
          `Validation complete: ${newSummaries.length} order(s) audited${extra}.`,
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Batch extraction failed.';
      setErrorMessage(msg);
      logEvent('ERROR', msg);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSavePhotoEdits = (
    edits: Record<
      string,
      { sku: string; photoStatus: PhotoStatus; photoDataUrl: string | null; photoFilename?: string }
    >,
  ) => {
    if (!catalog) return;
    const updatedSummaries = summaries.map((s) => {
      const nextOrder: OrderDocument = {
        ...s.order,
        lines: s.order.lines.map((ln) => {
          const edit = edits[ln.id];
          if (!edit) return ln;
          return {
            ...ln,
            sku: edit.sku.trim().toUpperCase(),
            photoStatus: edit.photoStatus,
            primaryPhotoDataUrl: edit.photoDataUrl,
            photoFilenames: edit.photoFilename
              ? [edit.photoFilename]
              : ln.photoFilenames,
          };
        }),
      };
      return validateOrder(
        nextOrder,
        catalog,
        settings.roundingTolerance,
        settings.fuzzyMatchThreshold,
      );
    });

    setSummaries(updatedSummaries);
    setExportArtifacts([]);
    setActiveTab('workspace');
    const msg = 'Saved photo/SKU edits and revalidated all order lines.';
    setStatusMessage(msg);
    logEvent('INFO', msg);
  };

  const handleExportAll = async () => {
    if (summaries.length === 0) return;
    setErrorMessage(null);
    setIsExporting(true);
    setStatusMessage('Generating cell-anchored Excel workbooks and Validation Report...');

    try {
      const artifacts = await generateExportArtifacts(
        summaries,
        logs,
        settings.overwriteExisting,
      );
      setExportArtifacts(artifacts);

      const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
      const newHistoryEntries: HistoryEntry[] = summaries.map((s) => ({
        id: `${s.order.fileHash}-${Date.now()}`,
        filename: s.order.sourcePdf,
        fileHash: s.order.fileHash,
        orderNumber: s.order.orderNumber,
        processedAt: now,
        conversionStatus: 'Converted',
        validationStatus: s.overallStatus,
        discrepancyCount:
          s.priceDiscrepancyCount +
          s.quantityDiscrepancyCount +
          s.calculationErrorCount +
          s.unmatchedCount,
        lineCount: s.lineResults.length,
        totalValue: s.calculatedTotalValue,
      }));

      const nextHistory = [...newHistoryEntries, ...history].slice(0, 500);
      setHistory(nextHistory);
      saveHistory(nextHistory);

      const msg = `Exported ${summaries.length} order workbook(s), Validation Report, Photo Library, and ZIP bundle.`;
      setStatusMessage(msg);
      logEvent('INFO', msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Excel export failed.';
      setErrorMessage(msg);
      logEvent('ERROR', msg);
    } finally {
      setIsExporting(false);
    }
  };

  const handleSaveSettings = (next: AppSettings) => {
    setSettings(next);
    saveSettings(next);
    if (catalog && summaries.length > 0) {
      setSummaries((prev) =>
        revalidateSummaries(
          prev,
          catalog,
          next.roundingTolerance,
          next.fuzzyMatchThreshold,
        ),
      );
    }
    logEvent(
      'INFO',
      `Updated settings (tolerance=${next.roundingTolerance}, fuzzy=${next.fuzzyMatchThreshold}, allowDuplicates=${next.allowDuplicateProcessing}).`,
    );
  };

  const handleClearHistory = () => {
    clearProcessingHistoryAndLogs();
    setHistory([]);
    setLogs([]);
    setStatusMessage('Processing history and logs cleared.');
  };

  const kpis = useMemo(() => {
    const filesProcessed = summaries.length;
    const convertedOrders = summaries.length;
    const requiringReview = summaries.filter(
      (s) => s.overallStatus !== ValidationStatus.VERIFIED,
    ).length;
    const totalDiscrepancies = summaries.reduce(
      (acc, s) =>
        acc +
        s.priceDiscrepancyCount +
        s.quantityDiscrepancyCount +
        s.calculationErrorCount +
        s.unmatchedCount,
      0,
    );
    return { filesProcessed, convertedOrders, requiringReview, totalDiscrepancies };
  }, [summaries]);

  const navItems: { id: ActiveTab; label: string }[] = [
    { id: 'workspace', label: 'Workspace' },
    { id: 'review', label: 'Photo Review' },
    { id: 'history', label: 'History' },
    { id: 'settings', label: 'Settings' },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* 3-Zone Top Bar Contract */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-20">
        <div className="max-w-[1440px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('workspace');
            }}
            className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            Coin Order Validator
          </a>

          <nav aria-label="Primary navigation" className="flex items-center gap-6 overflow-x-auto">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`py-1.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-[#1E3A5F] text-slate-900'
                      : 'border-transparent text-slate-500 hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={handleLoadSampleBatch}
              className="px-4 py-2 text-xs font-medium text-white bg-[#1E3A5F] rounded-md hover:bg-[#162C49] transition-colors whitespace-nowrap shrink-0"
            >
              Load Sample Batch
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-6 py-6 space-y-6">
        {(activeTab === 'workspace' || activeTab === 'review') && (
          <KpiStrip
            filesProcessed={kpis.filesProcessed}
            convertedOrders={kpis.convertedOrders}
            requiringReview={kpis.requiringReview}
            totalDiscrepancies={kpis.totalDiscrepancies}
          />
        )}

        {activeTab === 'workspace' && (
          <WorkspaceView
            catalog={catalog}
            queuedPdfs={queuedPdfs}
            summaries={summaries}
            exportArtifacts={exportArtifacts}
            isProcessing={isProcessing}
            isExporting={isExporting}
            statusMessage={statusMessage}
            progressPct={progressPct}
            errorMessage={errorMessage}
            onUploadPriceLists={handleUploadPriceLists}
            onAddPdfFiles={handleAddPdfFiles}
            onClearQueue={handleClearQueue}
            onLoadSampleBatch={handleLoadSampleBatch}
            onExtractAndValidate={() => handleExtractAndValidate(false)}
            onForceExtractAndValidate={() => handleExtractAndValidate(true)}
            onOpenPhotoReview={() => setActiveTab('review')}
            onExportAll={handleExportAll}
          />
        )}

        {activeTab === 'review' && (
          <PhotoReviewView
            summaries={summaries}
            onSaveEdits={handleSavePhotoEdits}
            onGoToWorkspace={() => setActiveTab('workspace')}
          />
        )}

        {activeTab === 'history' && (
          <HistoryView
            entries={history}
            logs={logs}
            onClearHistory={handleClearHistory}
            onGoToWorkspace={() => setActiveTab('workspace')}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView settings={settings} onSaveSettings={handleSaveSettings} />
        )}
      </main>
    </div>
  );
}
