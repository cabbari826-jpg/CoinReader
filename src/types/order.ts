export enum ValidationStatus {
  VERIFIED = 'Verified',
  DISCREPANCY = 'Discrepancy Found',
  MANUAL_REVIEW = 'Requires Manual Review',
  UNMATCHED = 'Unmatched Product',
  NOT_APPLICABLE = 'N/A',
}

export enum PhotoStatus {
  VERIFIED = 'Verified',
  UNCERTAIN = 'Uncertain - Manual Review',
  MISSING = 'Missing',
  MULTIPLE = 'Multiple Photos',
}

export interface PriceListItem {
  styleCode: string;
  description: string;
  additionalDescription?: string;
  department?: string;
  functionName?: string;
  retailPrice: number | null;
  kitQty: number | null;
  referenceQty: number | null;
  articleCode?: string;
  catalogue?: string;
  catalogueName?: string;
  material?: string;
  madeIn?: string;
}

export interface ExtractedPhoto {
  id: string;
  sku: string;
  dataUrl: string;
  filename: string;
  sourcePdf: string;
  pageNumber: number;
  imageHash: string;
  status: PhotoStatus;
  notes: string;
}

export interface OrderLine {
  id: string;
  rowIndex: number;
  sourcePdf: string;
  pageNumber: number;
  department: string;
  functionName: string;
  sku: string;
  description: string;
  quantity: number | null;
  uom: string;
  unitPrice: number | null;
  lineTotal: number | null;
  colourInfo: string;
  discount: number | null;
  vat: number | null;
  extractionUncertain: boolean;
  extractionNotes: string;
  primaryPhotoDataUrl: string | null;
  photoFilenames: string[];
  photoStatus: PhotoStatus;
}

export interface SummaryLine {
  department: string;
  functionName: string;
  quantity: number;
  value: number;
}

export interface OrderDocument {
  sourcePdf: string;
  fileHash: string;
  orderNumber: string;
  orderDate: string;
  agent: string;
  customerName: string;
  customerCode: string;
  destinationPlace: string;
  collectionName: string;
  statedTotalQty: number | null;
  statedTotalValue: number | null;
  statedDiscount: number | null;
  statedVat: number | null;
  summaryBreakdown: SummaryLine[];
  lines: OrderLine[];
  photos: ExtractedPhoto[];
  extractionWarnings: string[];
}

export type MatchMethod = 'Exact SKU' | 'Article Code' | 'Fuzzy Description' | 'Unmatched';

export interface LineValidationResult {
  id: string;
  sourcePdf: string;
  orderNumber: string;
  line: OrderLine;
  matchedItem: PriceListItem | null;
  matchMethod: MatchMethod;
  matchConfidence: number;
  officialPrice: number | null;
  priceDifference: number | null;
  expectedLineTotal: number | null;
  arithmeticExpectedTotal: number | null;
  arithmeticError: number | null;
  quantityDiscrepancy: string;
  hasPriceDiscrepancy: boolean;
  hasQuantityDiscrepancy: boolean;
  hasCalculationError: boolean;
  isUnmatched: boolean;
  status: ValidationStatus;
  explanation: string;
}

export interface OrderValidationSummary {
  order: OrderDocument;
  lineResults: LineValidationResult[];
  calculatedTotalQty: number;
  calculatedTotalValue: number;
  qtyHeaderDiff: number | null;
  valueHeaderDiff: number | null;
  totalDiscrepancyValue: number;
  priceDiscrepancyCount: number;
  quantityDiscrepancyCount: number;
  unmatchedCount: number;
  calculationErrorCount: number;
  manualReviewCount: number;
  overallStatus: ValidationStatus;
  orderLevelErrors: string[];
}

export interface QueuedPdfFile {
  id: string;
  name: string;
  sizeBytes: number;
  status: 'Queued' | 'Processed' | 'Skipped (Duplicate)' | 'Error';
  file?: File;
  sampleOrder?: OrderDocument;
  errorMessage?: string;
}

export interface HistoryEntry {
  id: string;
  filename: string;
  fileHash: string;
  orderNumber: string;
  processedAt: string;
  conversionStatus: string;
  validationStatus: ValidationStatus;
  discrepancyCount: number;
  lineCount: number;
  totalValue: number;
}

export interface AppSettings {
  roundingTolerance: number;
  fuzzyMatchThreshold: number;
  allowDuplicateProcessing: boolean;
  overwriteExisting: boolean;
  outputRootLabel: string;
  photosFolderLabel: string;
}

export interface ExportArtifact {
  id: string;
  label: string;
  filename: string;
  category: 'order' | 'report' | 'library' | 'bundle';
  blob: Blob;
  sizeBytes: number;
}
