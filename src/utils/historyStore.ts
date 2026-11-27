import { AppSettings, HistoryEntry } from '../types/order';

const HISTORY_KEY = 'coin_order_validator_history_v1';
const SETTINGS_KEY = 'coin_order_validator_settings_v1';
const LOGS_KEY = 'coin_order_validator_logs_v1';

export const DEFAULT_SETTINGS: AppSettings = {
  roundingTolerance: 0.02,
  fuzzyMatchThreshold: 0.85,
  allowDuplicateProcessing: false,
  overwriteExisting: false,
  outputRootLabel: 'Documents/CoinOrderValidator_Output',
  photosFolderLabel: 'Documents/CoinOrderValidator_Output/Product_Photos',
};

export function loadHistory(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveHistory(entries: HistoryEntry[]): void {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(entries.slice(0, 500)));
  } catch {
    // Ignore storage quota errors
  }
}

export function findDuplicateHistoryEntry(
  entries: HistoryEntry[],
  fileHash: string,
): HistoryEntry | undefined {
  return entries.find((e) => e.fileHash === fileHash);
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}

export function loadProcessingLogs(): string[] {
  try {
    const raw = localStorage.getItem(LOGS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function appendProcessingLog(level: 'INFO' | 'WARN' | 'ERROR', message: string): string[] {
  const timestamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const line = `${timestamp} [${level}] ${message}`;
  const current = loadProcessingLogs();
  const next = [line, ...current].slice(0, 400);
  try {
    localStorage.setItem(LOGS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
  return next;
}

export function clearProcessingHistoryAndLogs(): void {
  try {
    localStorage.removeItem(HISTORY_KEY);
    localStorage.removeItem(LOGS_KEY);
  } catch {
    // Ignore storage errors
  }
}
