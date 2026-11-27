import { useState } from 'react';
import { Download } from 'lucide-react';
import { AppSettings } from '../types/order';
import { downloadWindowsBuildKitZip } from '../utils/windowsKitExporter';

interface SettingsViewProps {
  settings: AppSettings;
  onSaveSettings: (next: AppSettings) => void;
}

export function SettingsView({ settings, onSaveSettings }: SettingsViewProps) {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [savedBanner, setSavedBanner] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveSettings(draft);
    setSavedBanner(true);
    setTimeout(() => setSavedBanner(false), 3000);
  };

  return (
    <div className="max-w-3xl space-y-6">
      <form
        onSubmit={handleSubmit}
        className="bg-white border border-slate-200 rounded-lg p-6 space-y-5"
      >
        <div className="border-b border-slate-200 pb-4">
          <h2 className="text-base font-semibold text-slate-900">
            Validation & Export Settings
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Configure tolerances, fuzzy description matching thresholds, and duplicate PDF handling.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div>
            <label
              htmlFor="setting-tolerance"
              className="block text-xs font-medium text-slate-700 mb-1.5"
            >
              Price & Arithmetic Rounding Tolerance
            </label>
            <input
              id="setting-tolerance"
              type="number"
              step="0.01"
              min="0"
              max="10"
              value={draft.roundingTolerance}
              onChange={(e) =>
                setDraft({ ...draft, roundingTolerance: Number(e.target.value) || 0 })
              }
              className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20 focus:border-[#1E3A5F]"
            />
            <p className="mt-1 text-[11px] text-slate-400">
              Differences within this amount are treated as rounding variance (default 0.02).
            </p>
          </div>

          <div>
            <label
              htmlFor="setting-fuzzy"
              className="block text-xs font-medium text-slate-700 mb-1.5"
            >
              Fuzzy Description Match Threshold
            </label>
            <input
              id="setting-fuzzy"
              type="number"
              step="0.05"
              min="0.5"
              max="1"
              value={draft.fuzzyMatchThreshold}
              onChange={(e) =>
                setDraft({ ...draft, fuzzyMatchThreshold: Number(e.target.value) || 0.85 })
              }
              className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20 focus:border-[#1E3A5F]"
            />
            <p className="mt-1 text-[11px] text-slate-400">
              Minimum similarity ratio (0.50–1.00) for fallback description matching.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div>
            <label
              htmlFor="setting-output-label"
              className="block text-xs font-medium text-slate-700 mb-1.5"
            >
              Archive Root Folder Name (in ZIP bundle)
            </label>
            <input
              id="setting-output-label"
              type="text"
              value={draft.outputRootLabel}
              onChange={(e) => setDraft({ ...draft, outputRootLabel: e.target.value })}
              className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
            />
          </div>

          <div>
            <label
              htmlFor="setting-photos-label"
              className="block text-xs font-medium text-slate-700 mb-1.5"
            >
              Product Photos Folder Name
            </label>
            <input
              id="setting-photos-label"
              type="text"
              value={draft.photosFolderLabel}
              onChange={(e) => setDraft({ ...draft, photosFolderLabel: e.target.value })}
              className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
            />
          </div>
        </div>

        <div className="space-y-3 pt-2 border-t border-slate-100">
          <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={draft.allowDuplicateProcessing}
              onChange={(e) =>
                setDraft({ ...draft, allowDuplicateProcessing: e.target.checked })
              }
              className="rounded border-slate-300 text-[#1E3A5F] focus:ring-[#1E3A5F]"
            />
            <span>Allow re-processing previously audited PDF files (bypass SHA-256 duplicate guard)</span>
          </label>

          <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={draft.overwriteExisting}
              onChange={(e) => setDraft({ ...draft, overwriteExisting: e.target.checked })}
              className="rounded border-slate-300 text-[#1E3A5F] focus:ring-[#1E3A5F]"
            />
            <span>Omit timestamp suffix on exported Excel filenames</span>
          </label>
        </div>

        <div className="pt-3 flex items-center justify-between gap-4">
          <button
            type="submit"
            className="px-4 py-2 text-xs font-medium text-white bg-[#1E3A5F] rounded-md hover:bg-[#162C49] transition-colors whitespace-nowrap"
          >
            Apply Settings
          </button>
          {savedBanner && (
            <span className="text-xs font-medium text-emerald-700">
              Settings saved and applied.
            </span>
          )}
        </div>
      </form>

      <section
        aria-label="Windows Desktop Installer Build Kit"
        className="bg-white border border-slate-200 rounded-lg p-6 space-y-4"
      >
        <div className="border-b border-slate-200 pb-3">
          <h2 className="text-base font-semibold text-slate-900">
            Windows Desktop Installer (.exe) Build Kit
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            This web sandbox runs on Linux and cannot compile Windows PE binaries directly. Download the complete Python/PySide6 source kit and double-click <span className="font-mono text-slate-700">build_installer.bat</span> on Windows 10/11 to generate <span className="font-mono text-slate-700">CoinOrderValidator_Setup_v1.0.0.exe</span>.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="text-xs text-slate-600 space-y-1">
            <div>Includes: <span className="font-mono">main.py · app/* · build_exe.spec · installer.iss · build_installer.bat</span></div>
            <div className="text-slate-400">
              Tip: You can also install this web app as a standalone Windows desktop window via Edge/Chrome → Install app.
            </div>
          </div>

          <button
            type="button"
            onClick={() => void downloadWindowsBuildKitZip()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#1E3A5F] rounded-md hover:bg-[#162C49] transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Download Windows Build Kit (.zip)</span>
          </button>
        </div>
      </section>
    </div>
  );
}
