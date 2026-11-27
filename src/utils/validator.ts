import {
  LineValidationResult,
  MatchMethod,
  OrderDocument,
  OrderLine,
  OrderValidationSummary,
  PhotoStatus,
  PriceListItem,
  ValidationStatus,
} from '../types/order';
import { normalizeSku, round2, similarityRatio } from './numberUtils';

export interface CatalogIndex {
  bySku: Map<string, PriceListItem>;
  byArticle: Map<string, PriceListItem>;
  allItems: PriceListItem[];
  loadedFileNames: string[];
}

export function buildCatalogIndex(items: PriceListItem[], loadedFileNames: string[] = []): CatalogIndex {
  const bySku = new Map<string, PriceListItem>();
  const byArticle = new Map<string, PriceListItem>();

  for (const item of items) {
    const sku = normalizeSku(item.styleCode);
    if (sku) {
      bySku.set(sku, { ...item, styleCode: sku });
    }
    const art = item.articleCode ? item.articleCode.trim().toUpperCase() : '';
    if (art) {
      byArticle.set(art, { ...item, styleCode: sku || item.styleCode });
    }
  }

  return {
    bySku,
    byArticle,
    allItems: items,
    loadedFileNames,
  };
}

export function findCatalogMatch(
  line: OrderLine,
  catalog: CatalogIndex,
  fuzzyThreshold: number,
): { matchedItem: PriceListItem | null; matchMethod: MatchMethod; confidence: number } {
  const sku = normalizeSku(line.sku);
  if (sku && catalog.bySku.has(sku)) {
    return { matchedItem: catalog.bySku.get(sku)!, matchMethod: 'Exact SKU', confidence: 1.0 };
  }
  if (sku && catalog.byArticle.has(sku)) {
    return { matchedItem: catalog.byArticle.get(sku)!, matchMethod: 'Article Code', confidence: 1.0 };
  }

  let bestItem: PriceListItem | null = null;
  let bestRatio = 0;

  if (line.description && line.description.trim().length > 0) {
    for (const item of catalog.allItems) {
      const ratio = similarityRatio(line.description, item.description);
      if (ratio > bestRatio) {
        bestRatio = ratio;
        bestItem = item;
      }
    }
    if (bestItem && bestRatio >= fuzzyThreshold) {
      return { matchedItem: bestItem, matchMethod: 'Fuzzy Description', confidence: bestRatio };
    }
  }

  return { matchedItem: null, matchMethod: 'Unmatched', confidence: 0 };
}

export function validateLine(
  orderNumber: string,
  line: OrderLine,
  catalog: CatalogIndex,
  roundingTolerance = 0.02,
  fuzzyThreshold = 0.85,
): LineValidationResult {
  const { matchedItem, matchMethod, confidence } = findCatalogMatch(line, catalog, fuzzyThreshold);
  const issues: string[] = [];

  const isUnmatched = matchedItem === null;
  if (isUnmatched) {
    issues.push('Product SKU not found in official price list');
  } else if (matchMethod === 'Fuzzy Description') {
    issues.push(
      `SKU not found; matched tentatively by description (${Math.round(confidence * 100)}%) — manual confirmation required`,
    );
  }

  const officialPrice = matchedItem?.retailPrice ?? null;
  let priceDifference: number | null = null;
  let expectedLineTotal: number | null = null;
  let arithmeticExpectedTotal: number | null = null;
  let arithmeticError: number | null = null;

  let hasPriceDiscrepancy = false;
  let hasQuantityDiscrepancy = false;
  let hasCalculationError = false;
  const qtyIssues: string[] = [];

  // 1. Official price verification
  if (officialPrice !== null && line.unitPrice !== null) {
    priceDifference = round2(line.unitPrice - officialPrice);
    if (Math.abs(priceDifference) > roundingTolerance) {
      hasPriceDiscrepancy = true;
      const dir = priceDifference > 0 ? 'higher' : 'lower';
      issues.push(
        `Unit price ${line.unitPrice.toFixed(2)} is ${Math.abs(priceDifference).toFixed(2)} ${dir} than official price ${officialPrice.toFixed(2)}`,
      );
    }
  } else if (matchedItem !== null && officialPrice === null) {
    issues.push('Official price missing in price list');
  }

  // 2. Expected line total (official price * qty)
  if (officialPrice !== null && line.quantity !== null) {
    expectedLineTotal = round2(officialPrice * line.quantity);
  }

  // 3. Line arithmetic check (extracted qty * extracted unit price == extracted line total)
  if (line.quantity !== null && line.unitPrice !== null) {
    arithmeticExpectedTotal = round2(line.quantity * line.unitPrice);
    if (line.lineTotal !== null) {
      arithmeticError = round2(line.lineTotal - arithmeticExpectedTotal);
      if (Math.abs(arithmeticError) > roundingTolerance) {
        hasCalculationError = true;
        issues.push(
          `Line arithmetic error: ${line.quantity} x ${line.unitPrice.toFixed(2)} = ${arithmeticExpectedTotal.toFixed(2)}, PDF states ${line.lineTotal.toFixed(2)}`,
        );
      }
    } else {
      hasCalculationError = true;
      issues.push('Missing line total in PDF');
    }
  } else {
    hasCalculationError = true;
    issues.push('Missing quantity or unit price for line calculation');
  }

  // 4. Quantity checks (positive quantity, Kit Q.ty divisibility, catalog Reference Qty)
  if (line.quantity === null || line.quantity <= 0) {
    hasQuantityDiscrepancy = true;
    qtyIssues.push('Missing or non-positive ordered quantity');
  } else if (matchedItem !== null) {
    if (matchedItem.kitQty !== null && matchedItem.kitQty > 0) {
      const rem = Math.abs(line.quantity % matchedItem.kitQty);
      if (rem > 1e-6 && Math.abs(rem - matchedItem.kitQty) > 1e-6) {
        hasQuantityDiscrepancy = true;
        qtyIssues.push(`Ordered qty ${line.quantity} is not a multiple of Kit Q.ty (${matchedItem.kitQty})`);
      }
    }
    if (matchedItem.referenceQty !== null && matchedItem.referenceQty > 0) {
      if (Math.abs(line.quantity - matchedItem.referenceQty) > 1e-6) {
        hasQuantityDiscrepancy = true;
        qtyIssues.push(
          `Ordered qty (${line.quantity}) differs from catalog Reference Qty (${matchedItem.referenceQty})`,
        );
      }
    }
  }

  if (qtyIssues.length > 0) {
    issues.push(...qtyIssues);
  }

  if (line.extractionUncertain) {
    issues.push(`Extraction uncertain: ${line.extractionNotes}`);
  }
  if (line.photoStatus === PhotoStatus.MISSING || line.photoStatus === PhotoStatus.UNCERTAIN) {
    issues.push(`Photo status: ${line.photoStatus}`);
  }

  let status: ValidationStatus;
  if (isUnmatched) {
    status = ValidationStatus.UNMATCHED;
  } else if (hasPriceDiscrepancy || hasQuantityDiscrepancy || hasCalculationError) {
    status = ValidationStatus.DISCREPANCY;
  } else if (
    matchMethod === 'Fuzzy Description' ||
    line.extractionUncertain ||
    line.photoStatus === PhotoStatus.UNCERTAIN
  ) {
    status = ValidationStatus.MANUAL_REVIEW;
  } else {
    status = ValidationStatus.VERIFIED;
  }

  return {
    id: line.id,
    sourcePdf: line.sourcePdf,
    orderNumber,
    line,
    matchedItem,
    matchMethod,
    matchConfidence: confidence,
    officialPrice,
    priceDifference,
    expectedLineTotal,
    arithmeticExpectedTotal,
    arithmeticError,
    quantityDiscrepancy: qtyIssues.length > 0 ? qtyIssues.join('; ') : 'None',
    hasPriceDiscrepancy,
    hasQuantityDiscrepancy,
    hasCalculationError,
    isUnmatched,
    status,
    explanation: issues.length > 0 ? issues.join('; ') : 'Verified',
  };
}

export function validateOrder(
  order: OrderDocument,
  catalog: CatalogIndex,
  roundingTolerance = 0.02,
  fuzzyThreshold = 0.85,
): OrderValidationSummary {
  const lineResults: LineValidationResult[] = [];
  let calcQty = 0;
  let calcVal = 0;
  let totalDiscrepancyValue = 0;
  let priceDiscrepancyCount = 0;
  let quantityDiscrepancyCount = 0;
  let unmatchedCount = 0;
  let calculationErrorCount = 0;
  let manualReviewCount = 0;

  for (const line of order.lines) {
    const res = validateLine(order.orderNumber, line, catalog, roundingTolerance, fuzzyThreshold);
    lineResults.push(res);

    if (line.quantity !== null) calcQty += line.quantity;
    if (line.lineTotal !== null) calcVal += line.lineTotal;

    if (res.hasPriceDiscrepancy) priceDiscrepancyCount += 1;
    if (res.hasQuantityDiscrepancy) quantityDiscrepancyCount += 1;
    if (res.isUnmatched) unmatchedCount += 1;
    if (res.hasCalculationError) calculationErrorCount += 1;
    if (res.status === ValidationStatus.MANUAL_REVIEW) manualReviewCount += 1;

    if (res.hasPriceDiscrepancy && res.priceDifference !== null && line.quantity !== null) {
      totalDiscrepancyValue = round2(totalDiscrepancyValue + Math.abs(res.priceDifference * line.quantity));
    } else if (res.hasCalculationError && res.arithmeticError !== null) {
      totalDiscrepancyValue = round2(totalDiscrepancyValue + Math.abs(res.arithmeticError));
    }
  }

  calcVal = round2(calcVal);
  const orderLevelErrors: string[] = [];
  let qtyHeaderDiff: number | null = null;
  let valueHeaderDiff: number | null = null;

  if (order.statedTotalQty !== null) {
    qtyHeaderDiff = round2(calcQty - order.statedTotalQty);
    if (Math.abs(qtyHeaderDiff) > 0) {
      orderLevelErrors.push(
        `Order total quantity mismatch: Extracted sum ${calcQty} vs Document Total ${order.statedTotalQty}`,
      );
    }
  }

  if (order.statedTotalValue !== null) {
    valueHeaderDiff = round2(calcVal - order.statedTotalValue);
    if (Math.abs(valueHeaderDiff) > roundingTolerance) {
      orderLevelErrors.push(
        `Order total value mismatch: Extracted sum ${calcVal.toFixed(2)} vs Document Total ${order.statedTotalValue.toFixed(2)}`,
      );
      totalDiscrepancyValue = round2(totalDiscrepancyValue + Math.abs(valueHeaderDiff));
    }
  }

  let overallStatus = ValidationStatus.VERIFIED;
  if (
    priceDiscrepancyCount > 0 ||
    quantityDiscrepancyCount > 0 ||
    calculationErrorCount > 0 ||
    unmatchedCount > 0 ||
    orderLevelErrors.length > 0
  ) {
    overallStatus = ValidationStatus.DISCREPANCY;
  } else if (manualReviewCount > 0) {
    overallStatus = ValidationStatus.MANUAL_REVIEW;
  }

  return {
    order,
    lineResults,
    calculatedTotalQty: calcQty,
    calculatedTotalValue: calcVal,
    qtyHeaderDiff,
    valueHeaderDiff,
    totalDiscrepancyValue,
    priceDiscrepancyCount,
    quantityDiscrepancyCount,
    unmatchedCount,
    calculationErrorCount,
    manualReviewCount,
    overallStatus,
    orderLevelErrors,
  };
}

export function revalidateSummaries(
  summaries: OrderValidationSummary[],
  catalog: CatalogIndex,
  roundingTolerance: number,
  fuzzyThreshold: number,
): OrderValidationSummary[] {
  return summaries.map((s) => validateOrder(s.order, catalog, roundingTolerance, fuzzyThreshold));
}
