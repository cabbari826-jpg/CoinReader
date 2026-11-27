import * as XLSX from 'xlsx';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PriceListItem } from '../types/order';
import { normalizeSku, parseDecimalSafe } from './numberUtils';
import { buildCatalogIndex, CatalogIndex } from './validator';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

function findColKey(columns: string[], aliases: string[]): string | null {
  const lowerMap = new Map<string, string>();
  for (const col of columns) {
    lowerMap.set(col.trim().toLowerCase(), col);
  }
  for (const alias of aliases) {
    const found = lowerMap.get(alias.toLowerCase());
    if (found) return found;
  }
  return null;
}

function ingestRows(rows: Record<string, unknown>[]): PriceListItem[] {
  if (rows.length === 0) return [];
  const columns = Object.keys(rows[0]);

  const cSku = findColKey(columns, ['Style Code', 'Product Code', 'SKU', 'Models', 'Code']);
  const cDesc = findColKey(columns, ['Style Description', 'Description', 'Product Name']);
  const cAdd = findColKey(columns, ['Additional Description']);
  const cDept = findColKey(columns, ['Department']);
  const cFunc = findColKey(columns, ['Function']);
  const cPrice = findColKey(columns, ['Retail Price', 'Official Price', 'Unit Price', 'Price']);
  const cKit = findColKey(columns, ['Kit Q.ty', 'Kit Qty', 'Pack Qty']);
  const cQty = findColKey(columns, ['Quantity', 'Ref Quantity', 'Reference Qty']);
  const cArt = findColKey(columns, ['Article Code']);
  const cCat = findColKey(columns, ['Catalogue']);
  const cCatName = findColKey(columns, ['Catalogue Name']);
  const cMat = findColKey(columns, ['Material']);
  const cMade = findColKey(columns, ['Made In']);

  if (!cSku || !cPrice) {
    throw new Error('Price list file must contain Style Code/SKU and Retail Price/Price columns.');
  }

  const items: PriceListItem[] = [];
  for (const row of rows) {
    const rawSku = String(row[cSku] ?? '').trim();
    if (!rawSku || rawSku.toLowerCase() === 'nan') continue;

    const sku = normalizeSku(rawSku);
    const desc = cDesc ? String(row[cDesc] ?? '').trim() : '';
    const priceVal = parseDecimalSafe(row[cPrice] as string | number);
    const kitVal = cKit ? parseDecimalSafe(row[cKit] as string | number) : null;
    const qtyVal = cQty ? parseDecimalSafe(row[cQty] as string | number) : null;
    const art = cArt ? String(row[cArt] ?? '').trim() : '';

    items.push({
      styleCode: sku,
      description: desc === 'nan' ? '' : desc,
      additionalDescription: cAdd ? String(row[cAdd] ?? '').trim() : '',
      department: cDept ? String(row[cDept] ?? '').trim() : '',
      functionName: cFunc ? String(row[cFunc] ?? '').trim() : '',
      retailPrice: priceVal,
      kitQty: kitVal,
      referenceQty: qtyVal,
      articleCode: art === 'nan' ? '' : art,
      catalogue: cCat ? String(row[cCat] ?? '').trim() : '',
      catalogueName: cCatName ? String(row[cCatName] ?? '').trim() : '',
      material: cMat ? String(row[cMat] ?? '').trim() : '',
      madeIn: cMade ? String(row[cMade] ?? '').trim() : '',
    });
  }

  return items;
}

async function parsePdfPriceList(buffer: ArrayBuffer): Promise<PriceListItem[]> {
  const doc = await pdfjsLib.getDocument({ data: new Uint8Array(buffer) }).promise;
  const items: PriceListItem[] = [];
  const linePattern = /([A-Z]\s*\d{6,8}-\d{3,5})\s+(.+?)\s+(\d[\d.,]*\.\d{2})\b/i;

  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const lines = new Map<number, { x: number; str: string }[]>();

    for (const item of tc.items) {
      if (!('str' in item)) continue;
      const y = Math.round(item.transform[5] / 4) * 4;
      const x = item.transform[4];
      if (!lines.has(y)) lines.set(y, []);
      lines.get(y)!.push({ x, str: item.str });
    }

    const sortedYs = Array.from(lines.keys()).sort((a, b) => b - a);
    for (const y of sortedYs) {
      const tokens = lines.get(y)!.sort((a, b) => a.x - b.x);
      const lineText = tokens.map((t) => t.str).join(' ').replace(/\s+/g, ' ').trim();
      const match = linePattern.exec(lineText);
      if (match) {
        items.push({
          styleCode: normalizeSku(match[1]),
          description: match[2].trim(),
          retailPrice: parseDecimalSafe(match[3]),
          kitQty: null,
          referenceQty: null,
        });
      }
    }
  }

  return items;
}

export async function loadPriceListFiles(files: File[]): Promise<CatalogIndex> {
  const allItems: PriceListItem[] = [];
  const loadedNames: string[] = [];

  for (const file of files) {
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    const buf = await file.arrayBuffer();

    if (ext === 'xlsx' || ext === 'xls' || ext === 'xlsm' || ext === 'csv') {
      const workbook = XLSX.read(buf, { type: 'array' });
      const firstSheet = workbook.SheetNames[0];
      if (!firstSheet) continue;
      const sheet = workbook.Sheets[firstSheet];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
      allItems.push(...ingestRows(rows));
      loadedNames.push(file.name);
    } else if (ext === 'pdf') {
      const pdfItems = await parsePdfPriceList(buf);
      allItems.push(...pdfItems);
      loadedNames.push(file.name);
    } else {
      throw new Error(`Unsupported price list format: ${file.name}`);
    }
  }

  return buildCatalogIndex(allItems, loadedNames);
}
