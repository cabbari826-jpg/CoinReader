import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSku, parseDecimalSafe, round2, similarityRatio } from './numberUtils';
import { buildCatalogIndex, validateOrder } from './validator';
import { OrderDocument, PhotoStatus, PriceListItem, ValidationStatus } from '../types/order';

test('parseDecimalSafe handles US, European, and currency formats', () => {
  assert.equal(parseDecimalSafe('1,690.00'), 1690);
  assert.equal(parseDecimalSafe('1.690,00'), 1690);
  assert.equal(parseDecimalSafe('€ 19,90'), 19.9);
  assert.equal(parseDecimalSafe('7.90'), 7.9);
  assert.equal(parseDecimalSafe(''), null);
});

test('normalizeSku removes embedded spaces and uppercases', () => {
  assert.equal(normalizeSku('S 2620155-0429 '), 'S2620155-0429');
  assert.equal(normalizeSku('s2620155-0347'), 'S2620155-0347');
});

test('similarityRatio evaluates description similarity accurately', () => {
  const high = similarityRatio('BRUSH-PAPER HOLDER WH H73', 'BRUSH-PAPER HOLDER WH H73');
  const close = similarityRatio('TZ COLAZ.NBC MONOGRAM', 'TZ COLAZ NBC MONOGRAM');
  const low = similarityRatio('BATHROBE LINEN', 'SOAP DISPENSER');
  assert.equal(high, 1);
  assert.ok(close > 0.9);
  assert.ok(low < 0.5);
});

const sampleCatalogItems: PriceListItem[] = [
  {
    styleCode: 'S2620155-0430',
    description: 'SOAP DISPENSER STONE GREY',
    retailPrice: 19.9,
    kitQty: 6,
    referenceQty: 6,
    articleCode: 'ART-0430',
  },
  {
    styleCode: 'S2620155-0347',
    description: 'BRUSH-PAPER HOLDER WH H73',
    retailPrice: 79.9,
    kitQty: 1,
    referenceQty: 6,
    articleCode: 'ART-0347',
  },
  {
    styleCode: 'S2620161-0458',
    description: 'TZ COLAZ.NBC MONOGRAM',
    retailPrice: 7.9,
    kitQty: 3,
    referenceQty: 6,
    articleCode: 'ART-0458',
  },
];

test('validateOrder flags verified, quantity discrepancy, price discrepancy, arithmetic error, and unmatched items', () => {
  const catalog = buildCatalogIndex(sampleCatalogItems, ['Cat_3067.xlsx']);

  const order: OrderDocument = {
    sourcePdf: 'Document_64.pdf',
    fileHash: 'abc123',
    orderNumber: '64',
    orderDate: '29/06/2026',
    agent: 'Tamilla Zakiyeva',
    customerName: 'ITALDIZAYN CSJC',
    customerCode: 'AZ1001',
    destinationPlace: 'GANJLIK MALL 1ST FLOOR',
    collectionName: 'Permanent collection - bed & bath room',
    statedTotalQty: 13,
    statedTotalValue: 263.0,
    statedDiscount: null,
    statedVat: null,
    summaryBreakdown: [],
    photos: [],
    extractionWarnings: [],
    lines: [
      {
        id: '1',
        rowIndex: 1,
        sourcePdf: 'Document_64.pdf',
        pageNumber: 2,
        department: 'BATH',
        functionName: 'ACCESSORIES',
        sku: 'S 2620155-0430',
        description: 'SOAP DISPENSER STONE GREY',
        quantity: 6,
        uom: 'PCS',
        unitPrice: 19.9,
        lineTotal: 119.4,
        colourInfo: 'GREY',
        discount: null,
        vat: null,
        extractionUncertain: false,
        extractionNotes: '',
        primaryPhotoDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
        photoFilenames: ['S2620155-0430.png'],
        photoStatus: PhotoStatus.VERIFIED,
      },
      {
        id: '2',
        rowIndex: 2,
        sourcePdf: 'Document_64.pdf',
        pageNumber: 2,
        department: 'BATH',
        functionName: 'ACCESSORIES',
        sku: 'S2620155-0347',
        description: 'BRUSH-PAPER HOLDER WH H73',
        quantity: 1,
        uom: 'PCS',
        unitPrice: 79.9,
        lineTotal: 79.9,
        colourInfo: 'WHITE',
        discount: null,
        vat: null,
        extractionUncertain: false,
        extractionNotes: '',
        primaryPhotoDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
        photoFilenames: ['S2620155-0347.png'],
        photoStatus: PhotoStatus.VERIFIED,
      },
      {
        id: '3',
        rowIndex: 3,
        sourcePdf: 'Document_64.pdf',
        pageNumber: 3,
        department: 'TABLE',
        functionName: 'BREAKFAST',
        sku: 'S2620161-0458',
        description: 'TZ COLAZ.NBC MONOGRAM',
        quantity: 4,
        uom: 'PCS',
        unitPrice: 8.5,
        lineTotal: 34.0,
        colourInfo: 'NAVY',
        discount: null,
        vat: null,
        extractionUncertain: false,
        extractionNotes: '',
        primaryPhotoDataUrl: null,
        photoFilenames: [],
        photoStatus: PhotoStatus.MISSING,
      },
      {
        id: '4',
        rowIndex: 4,
        sourcePdf: 'Document_64.pdf',
        pageNumber: 3,
        department: 'TABLE',
        functionName: 'BREAKFAST',
        sku: 'S9999999-0001',
        description: 'UNKNOWN ITEM',
        quantity: 2,
        uom: 'PCS',
        unitPrice: 14.85,
        lineTotal: 29.7,
        colourInfo: 'ECRU',
        discount: null,
        vat: null,
        extractionUncertain: false,
        extractionNotes: '',
        primaryPhotoDataUrl: null,
        photoFilenames: [],
        photoStatus: PhotoStatus.MISSING,
      },
    ],
  };

  const summary = validateOrder(order, catalog, 0.02, 0.85);
  assert.equal(summary.lineResults[0].status, ValidationStatus.VERIFIED);
  assert.equal(summary.lineResults[1].status, ValidationStatus.DISCREPANCY);
  assert.equal(summary.lineResults[1].hasQuantityDiscrepancy, true);
  assert.equal(summary.lineResults[2].hasPriceDiscrepancy, true);
  assert.equal(summary.lineResults[2].hasQuantityDiscrepancy, true);
  assert.equal(round2(summary.lineResults[2].priceDifference!), 0.6);
  assert.equal(summary.lineResults[3].status, ValidationStatus.UNMATCHED);
  assert.equal(summary.unmatchedCount, 1);
  assert.equal(summary.priceDiscrepancyCount, 1);
  assert.equal(summary.quantityDiscrepancyCount, 2);
  assert.equal(summary.calculatedTotalQty, 13);
  assert.equal(summary.calculatedTotalValue, 263);
  assert.equal(summary.overallStatus, ValidationStatus.DISCREPANCY);
});
