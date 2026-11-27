import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import {
  ExportArtifact,
  LineValidationResult,
  OrderValidationSummary,
  PhotoStatus,
  ValidationStatus,
} from '../types/order';
import { safeFilename } from './numberUtils';

const HEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF1F4E78' },
};
const SUBHEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFD9E1F2' },
};
const GREEN_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFC6EFCE' },
};
const RED_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFFFC7CE' },
};
const YELLOW_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFFFEB9C' },
};

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFD9D9D9' } },
  left: { style: 'thin', color: { argb: 'FFD9D9D9' } },
  bottom: { style: 'thin', color: { argb: 'FFD9D9D9' } },
  right: { style: 'thin', color: { argb: 'FFD9D9D9' } },
};

const CURRENCY_FMT = '#,##0.00';
const QTY_FMT = '#,##0.##';

async function fetchImageBytes(
  src: string,
): Promise<{ buffer: ArrayBuffer; extension: 'png' | 'jpeg' } | null> {
  try {
    if (src.startsWith('data:image/')) {
      const isJpeg = src.startsWith('data:image/jpeg') || src.startsWith('data:image/jpg');
      const base64 = src.split(',')[1];
      if (!base64) return null;
      const binStr = atob(base64);
      const bytes = new Uint8Array(binStr.length);
      for (let i = 0; i < binStr.length; i++) {
        bytes[i] = binStr.charCodeAt(i);
      }
      return { buffer: bytes.buffer, extension: isJpeg ? 'jpeg' : 'png' };
    }

    const res = await fetch(src);
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    const contentType = res.headers.get('content-type') || '';
    const isJpeg = contentType.includes('jpeg') || contentType.includes('jpg') || /\.jpe?g$/i.test(src);
    return { buffer: buf, extension: isJpeg ? 'jpeg' : 'png' };
  } catch {
    return null;
  }
}

function styleStatusCell(cell: ExcelJS.Cell, status: ValidationStatus): void {
  if (status === ValidationStatus.VERIFIED) {
    cell.fill = GREEN_FILL;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF006100' } };
  } else if (status === ValidationStatus.DISCREPANCY || status === ValidationStatus.UNMATCHED) {
    cell.fill = RED_FILL;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF9C0006' } };
  } else if (status === ValidationStatus.MANUAL_REVIEW) {
    cell.fill = YELLOW_FILL;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF9C6500' } };
  }
}

export async function buildOrderWorkbookBlob(summary: OrderValidationSummary): Promise<Blob> {
  const wb = new ExcelJS.Workbook();
  const order = summary.order;

  // Sheet 1: Order Details
  const ws = wb.addWorksheet('Order Details');
  const metaRows: [string, string, string, string][] = [
    ['Order Number', order.orderNumber, 'Order Date', order.orderDate],
    ['Customer Name', order.customerName, 'Customer Code / VAT', order.customerCode],
    ['Destination Place', order.destinationPlace, 'Agent', order.agent],
    ['Collection', order.collectionName, 'Source PDF', order.sourcePdf],
  ];

  metaRows.forEach(([k1, v1, k2, v2], idx) => {
    const r = idx + 1;
    ws.getCell(r, 1).value = k1;
    ws.getCell(r, 1).font = { name: 'Calibri', size: 11, bold: true };
    ws.getCell(r, 2).value = v1;
    ws.getCell(r, 4).value = k2;
    ws.getCell(r, 4).font = { name: 'Calibri', size: 11, bold: true };
    ws.getCell(r, 5).value = v2;
  });

  const headerRow = 6;
  const headers = [
    'Product Photo',
    'Product SKU / Code',
    'Product Description',
    'Ordered Quantity',
    'Unit of Measurement',
    'Unit Price',
    'Line Total',
    'Official Price',
    'Price Difference',
    'Validation Status',
    'Department',
    'Function',
    'Colour / Size Info',
    'Discount',
    'VAT / Tax',
    'Photo File',
    'Validation Notes',
  ];

  const colWidths = [16, 18, 34, 15, 14, 14, 15, 15, 15, 22, 20, 24, 20, 12, 12, 22, 42];
  colWidths.forEach((w, i) => {
    ws.getColumn(i + 1).width = w;
  });

  const hRow = ws.getRow(headerRow);
  hRow.height = 28;
  headers.forEach((h, i) => {
    const cell = hRow.getCell(i + 1);
    cell.value = h;
    cell.fill = HEADER_FILL;
    cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = THIN_BORDER;
  });

  const startDataRow = headerRow + 1;
  for (let offset = 0; offset < summary.lineResults.length; offset++) {
    const r = startDataRow + offset;
    const res = summary.lineResults[offset];
    const ln = res.line;
    const row = ws.getRow(r);
    row.height = 56;

    if (ln.primaryPhotoDataUrl) {
      const img = await fetchImageBytes(ln.primaryPhotoDataUrl);
      if (img) {
        const imageId = wb.addImage({
          buffer: img.buffer,
          extension: img.extension,
        });
        ws.addImage(imageId, {
          tl: { col: 0.12, row: r - 1 + 0.08 } as ExcelJS.Anchor,
          br: { col: 0.88, row: r - 1 + 0.92 } as ExcelJS.Anchor,
          editAs: 'twoCell',
        });
      }
    } else {
      row.getCell(1).value = 'No Photo';
      row.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };
    }
    row.getCell(1).border = THIN_BORDER;

    const vals: (string | number | ExcelJS.CellFormulaValue | null)[] = [
      ln.sku,
      ln.description,
      ln.quantity,
      ln.uom,
      ln.unitPrice,
      ln.lineTotal,
      res.officialPrice,
      res.officialPrice !== null && ln.unitPrice !== null
        ? { formula: `IF(OR(F${r}="",H${r}=""),"",F${r}-H${r})` }
        : null,
      res.status,
      ln.department,
      ln.functionName,
      ln.colourInfo,
      ln.discount,
      ln.vat,
      ln.photoFilenames.join(', '),
      res.explanation,
    ];

    vals.forEach((v, idx) => {
      const cIdx = idx + 2;
      const cell = row.getCell(cIdx);
      cell.value = v;
      cell.font = { name: 'Calibri', size: 10 };
      cell.border = THIN_BORDER;
      cell.alignment = { vertical: 'middle', wrapText: cIdx === 3 || cIdx === 17 };
      if (cIdx === 4) cell.numFmt = QTY_FMT;
      if ([6, 7, 8, 9, 14, 15].includes(cIdx)) cell.numFmt = CURRENCY_FMT;
      if (cIdx === 10) styleStatusCell(cell, res.status);
    });
  }

  const endDataRow = Math.max(startDataRow, startDataRow + summary.lineResults.length - 1);
  ws.views = [{ state: 'frozen', ySplit: headerRow }];
  ws.autoFilter = {
    from: { row: headerRow, column: 1 },
    to: { row: endDataRow, column: headers.length },
  };

  // Sheet 2: Order Summary
  const wsSum = wb.addWorksheet('Order Summary');
  wsSum.getColumn(1).width = 36;
  wsSum.getColumn(2).width = 24;
  wsSum.getColumn(3).width = 38;
  wsSum.getCell(1, 1).value = 'Order Summary';
  wsSum.getCell(1, 1).font = { name: 'Calibri', size: 14, bold: true };

  const sumRows: [string, string | number | ExcelJS.CellFormulaValue | null, string, string?][] = [
    ['Order Number', order.orderNumber, ''],
    ['Order Date', order.orderDate, ''],
    ['Customer Name', order.customerName, ''],
    [
      'Total Number of Products (SKUs)',
      { formula: `COUNTA('Order Details'!B${startDataRow}:B${endDataRow})` },
      'Formula count from Order Details',
      QTY_FMT,
    ],
    [
      'Total Ordered Quantity (Calculated)',
      { formula: `SUM('Order Details'!D${startDataRow}:D${endDataRow})` },
      'Sum of extracted line quantities',
      QTY_FMT,
    ],
    ['Document Stated Quantity', order.statedTotalQty, 'As printed on PDF Page 1', QTY_FMT],
    [
      'Total Order Value (Calculated)',
      { formula: `SUM('Order Details'!G${startDataRow}:G${endDataRow})` },
      'Sum of extracted line totals',
      CURRENCY_FMT,
    ],
    ['Document Stated Total Value', order.statedTotalValue, 'As printed on PDF Page 1', CURRENCY_FMT],
    [
      'Total Discounts',
      { formula: `SUM('Order Details'!N${startDataRow}:N${endDataRow})` },
      '',
      CURRENCY_FMT,
    ],
    [
      'Total VAT',
      { formula: `SUM('Order Details'!O${startDataRow}:O${endDataRow})` },
      '',
      CURRENCY_FMT,
    ],
    ['Final Order Amount', { formula: 'B9-B11+B12' }, 'Calculated Total - Discounts + VAT', CURRENCY_FMT],
    [
      'Validation Status',
      summary.overallStatus,
      `Discrepancies: ${summary.priceDiscrepancyCount + summary.quantityDiscrepancyCount + summary.calculationErrorCount + summary.unmatchedCount}`,
    ],
  ];

  sumRows.forEach(([label, val, note, fmt], idx) => {
    const r = idx + 3;
    const c1 = wsSum.getCell(r, 1);
    c1.value = label;
    c1.font = { name: 'Calibri', size: 10, bold: true };
    c1.fill = SUBHEADER_FILL;
    c1.border = THIN_BORDER;

    const c2 = wsSum.getCell(r, 2);
    c2.value = val;
    c2.border = THIN_BORDER;
    if (fmt) c2.numFmt = fmt;

    const c3 = wsSum.getCell(r, 3);
    c3.value = note;
    c3.border = THIN_BORDER;
  });

  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

function writeValidationSheet(
  wb: ExcelJS.Workbook,
  title: string,
  rows: LineValidationResult[],
): void {
  const ws = wb.addWorksheet(title);
  const headers = [
    'Source PDF Filename',
    'Order Number',
    'Product Code',
    'Product Description',
    'Extracted Quantity',
    'Extracted Unit Price',
    'Official Unit Price',
    'Price Difference',
    'Extracted Line Total',
    'Expected Line Total',
    'Quantity Discrepancy',
    'Validation Status',
    'Explanation',
  ];

  const hRow = ws.getRow(1);
  hRow.height = 26;
  headers.forEach((h, i) => {
    ws.getColumn(i + 1).width = i === 3 || i === 12 ? 38 : 20;
    const cell = hRow.getCell(i + 1);
    cell.value = h;
    cell.fill = HEADER_FILL;
    cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = THIN_BORDER;
  });

  rows.forEach((r, idx) => {
    const row = ws.getRow(idx + 2);
    const vals = [
      r.sourcePdf,
      r.orderNumber,
      r.line.sku,
      r.line.description,
      r.line.quantity,
      r.line.unitPrice,
      r.officialPrice,
      r.priceDifference,
      r.line.lineTotal,
      r.expectedLineTotal,
      r.quantityDiscrepancy,
      r.status,
      r.explanation,
    ];
    vals.forEach((v, cIdx) => {
      const col = cIdx + 1;
      const cell = row.getCell(col);
      cell.value = v;
      cell.border = THIN_BORDER;
      if (col === 5) cell.numFmt = QTY_FMT;
      if ([6, 7, 8, 9, 10].includes(col)) cell.numFmt = CURRENCY_FMT;
      if (col === 12) styleStatusCell(cell, r.status);
    });
  });

  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: Math.max(2, rows.length + 1), column: headers.length },
  };
}

export async function buildValidationReportBlob(summaries: OrderValidationSummary[]): Promise<Blob> {
  const wb = new ExcelJS.Workbook();
  const allLines = summaries.flatMap((s) => s.lineResults);
  const ordersWithErrors = summaries.filter((s) => s.overallStatus !== ValidationStatus.VERIFIED).length;
  const priceDisc = allLines.filter((r) => r.hasPriceDiscrepancy);
  const qtyDisc = allLines.filter((r) => r.hasQuantityDiscrepancy);
  const unmatched = allLines.filter((r) => r.isUnmatched);
  const totalDiscVal = summaries.reduce((acc, s) => acc + s.totalDiscrepancyValue, 0);

  // Sheet 1: Executive Summary
  const wsExec = wb.addWorksheet('Executive Summary');
  wsExec.getColumn(1).width = 42;
  wsExec.getColumn(2).width = 24;
  wsExec.getCell(1, 1).value = 'Order Validation Executive Summary';
  wsExec.getCell(1, 1).font = { name: 'Calibri', size: 14, bold: true };
  wsExec.getCell(2, 1).value = `Generated: ${new Date().toISOString().replace('T', ' ').slice(0, 19)}`;

  const kpis: [string, number, string?][] = [
    ['Number of PDF Files Processed', summaries.length],
    ['Number of Successfully Converted Orders', summaries.length],
    ['Number of Orders with Errors / Review', ordersWithErrors],
    ['Number of Products Checked', allLines.length],
    ['Products with Price Discrepancies', priceDisc.length],
    ['Products with Quantity Discrepancies', qtyDisc.length],
    ['Unmatched Products', unmatched.length],
    ['Total Value of Detected Discrepancies', totalDiscVal, CURRENCY_FMT],
  ];
  kpis.forEach(([label, val, fmt], idx) => {
    const r = idx + 4;
    const c1 = wsExec.getCell(r, 1);
    c1.value = label;
    c1.font = { name: 'Calibri', size: 10, bold: true };
    c1.fill = SUBHEADER_FILL;
    c1.border = THIN_BORDER;

    const c2 = wsExec.getCell(r, 2);
    c2.value = val;
    c2.border = THIN_BORDER;
    if (fmt) c2.numFmt = fmt;
  });

  // Sheets 2-5
  writeValidationSheet(wb, 'Detailed Validation', allLines);
  writeValidationSheet(wb, 'Price Discrepancies', priceDisc);
  writeValidationSheet(wb, 'Quantity Discrepancies', qtyDisc);
  writeValidationSheet(wb, 'Missing and Unmatched Products', unmatched);

  // Sheet 6: Calculation Errors
  const wsCalc = wb.addWorksheet('Calculation Errors');
  const calcHeaders = [
    'Source PDF Filename',
    'Order Number',
    'Error Level',
    'Product Code / Section',
    'Extracted Quantity',
    'Extracted Unit Price',
    'Expected Subtotal/Total',
    'Document Stated Value',
    'Difference',
    'Explanation',
  ];
  calcHeaders.forEach((h, i) => {
    wsCalc.getColumn(i + 1).width = i === 9 ? 40 : 22;
    const cell = wsCalc.getCell(1, i + 1);
    cell.value = h;
    cell.fill = HEADER_FILL;
    cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.border = THIN_BORDER;
  });

  let calcRowIdx = 2;
  for (const r of allLines) {
    if (!r.hasCalculationError) continue;
    const vals = [
      r.sourcePdf,
      r.orderNumber,
      'Line Item',
      r.line.sku,
      r.line.quantity,
      r.line.unitPrice,
      r.arithmeticExpectedTotal,
      r.line.lineTotal,
      r.arithmeticError,
      r.explanation,
    ];
    vals.forEach((v, i) => {
      const cell = wsCalc.getCell(calcRowIdx, i + 1);
      cell.value = v;
      cell.border = THIN_BORDER;
      if ([6, 7, 8, 9].includes(i + 1)) cell.numFmt = CURRENCY_FMT;
    });
    calcRowIdx += 1;
  }

  for (const s of summaries) {
    for (const err of s.orderLevelErrors) {
      const vals = [
        s.order.sourcePdf,
        s.order.orderNumber,
        'Document Total',
        'SUMMARY',
        s.calculatedTotalQty,
        null,
        s.calculatedTotalValue,
        s.order.statedTotalValue,
        s.valueHeaderDiff,
        err,
      ];
      vals.forEach((v, i) => {
        const cell = wsCalc.getCell(calcRowIdx, i + 1);
        cell.value = v;
        cell.border = THIN_BORDER;
      });
      calcRowIdx += 1;
    }
  }

  wsCalc.views = [{ state: 'frozen', ySplit: 1 }];
  wsCalc.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: Math.max(2, calcRowIdx - 1), column: calcHeaders.length },
  };

  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

export async function buildPhotoLibraryBlob(summaries: OrderValidationSummary[]): Promise<Blob> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Product Photo Library');

  const headers = [
    'Product SKU',
    'Product Description',
    'Embedded Product Photo',
    'Extracted Image Filename',
    'Original PDF Filename',
    'Extraction Status',
    'Image Verification Status',
  ];
  const widths = [18, 36, 18, 24, 24, 20, 26];
  widths.forEach((w, i) => {
    ws.getColumn(i + 1).width = w;
    const cell = ws.getCell(1, i + 1);
    cell.value = headers[i];
    cell.fill = HEADER_FILL;
    cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    cell.border = THIN_BORDER;
  });
  ws.getRow(1).height = 26;

  let rowNum = 2;
  const seen = new Set<string>();
  for (const s of summaries) {
    for (const res of s.lineResults) {
      const ln = res.line;
      const key = `${ln.sku}::${ln.photoFilenames[0] ?? 'missing'}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const row = ws.getRow(rowNum);
      row.getCell(1).value = ln.sku;
      row.getCell(2).value = ln.description;

      if (ln.primaryPhotoDataUrl) {
        row.height = 56;
        const img = await fetchImageBytes(ln.primaryPhotoDataUrl);
        if (img) {
          const imageId = wb.addImage({ buffer: img.buffer, extension: img.extension });
          ws.addImage(imageId, {
            tl: { col: 2.12, row: rowNum - 1 + 0.08 } as ExcelJS.Anchor,
            br: { col: 2.88, row: rowNum - 1 + 0.92 } as ExcelJS.Anchor,
            editAs: 'twoCell',
          });
        }
        row.getCell(4).value = ln.photoFilenames[0] ?? `${safeFilename(ln.sku)}.png`;
        row.getCell(6).value = 'Extracted';
      } else {
        row.getCell(3).value = 'Missing';
        row.getCell(4).value = '';
        row.getCell(6).value = 'Not Found';
      }

      row.getCell(5).value = ln.sourcePdf;
      row.getCell(7).value = ln.photoStatus ?? PhotoStatus.MISSING;
      for (let c = 1; c <= 7; c++) {
        row.getCell(c).border = THIN_BORDER;
      }
      rowNum += 1;
    }
  }

  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: Math.max(2, rowNum - 1), column: 7 },
  };

  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

export async function generateExportArtifacts(
  summaries: OrderValidationSummary[],
  logs: string[],
  overwriteExisting: boolean,
): Promise<ExportArtifact[]> {
  const dateStr = new Date().toISOString().slice(0, 10);
  const stamp = overwriteExisting ? '' : `_${new Date().toTimeString().slice(0, 8).replace(/:/g, '')}`;
  const artifacts: ExportArtifact[] = [];

  const zip = new JSZip();
  const convertedDir = zip.folder('Converted_Orders');
  const reportsDir = zip.folder('Validation_Reports');
  const photosDir = zip.folder('Product_Photos');
  const logsDir = zip.folder('Processing_Logs');

  for (const s of summaries) {
    const ordId = safeFilename(s.order.orderNumber || s.order.sourcePdf.replace(/\.pdf$/i, ''));
    const filename = `Order_${ordId}${stamp}.xlsx`;
    const blob = await buildOrderWorkbookBlob(s);
    artifacts.push({
      id: `ord-${ordId}`,
      label: `Order #${ordId} Workbook`,
      filename,
      category: 'order',
      blob,
      sizeBytes: blob.size,
    });
    convertedDir?.file(filename, blob);

    // Add extracted product photos to Product_Photos/
    for (const ln of s.order.lines) {
      if (ln.primaryPhotoDataUrl) {
        const img = await fetchImageBytes(ln.primaryPhotoDataUrl);
        if (img) {
          const pName = ln.photoFilenames[0] || `${safeFilename(ln.sku)}.${img.extension}`;
          photosDir?.file(pName, img.buffer);
        }
      }
    }
  }

  const reportFilename = `Validation_Report_${dateStr}${stamp}.xlsx`;
  const reportBlob = await buildValidationReportBlob(summaries);
  artifacts.push({
    id: 'validation-report',
    label: 'Batch Validation Report (6 Sheets)',
    filename: reportFilename,
    category: 'report',
    blob: reportBlob,
    sizeBytes: reportBlob.size,
  });
  reportsDir?.file(reportFilename, reportBlob);

  const photoLibFilename = `Product_Photo_Library_${dateStr}${stamp}.xlsx`;
  const photoLibBlob = await buildPhotoLibraryBlob(summaries);
  artifacts.push({
    id: 'photo-library',
    label: 'Product Photo Library',
    filename: photoLibFilename,
    category: 'library',
    blob: photoLibBlob,
    sizeBytes: photoLibBlob.size,
  });
  zip.file(photoLibFilename, photoLibBlob);

  logsDir?.file('Processing_Log.txt', logs.join('\n') || 'No processing events recorded.');

  const zipBlob = await zip.generateAsync({ type: 'blob' });
  artifacts.push({
    id: 'full-bundle',
    label: 'Complete Output Bundle (.zip)',
    filename: `CoinOrderValidator_Output_${dateStr}${stamp}.zip`,
    category: 'bundle',
    blob: zipBlob,
    sizeBytes: zipBlob.size,
  });

  return artifacts;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
