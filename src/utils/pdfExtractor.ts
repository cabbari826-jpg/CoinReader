import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  ExtractedPhoto,
  OrderDocument,
  OrderLine,
  PhotoStatus,
  SummaryLine,
} from '../types/order';
import {
  computeSha256Hex,
  normalizeSku,
  parseDecimalSafe,
  safeFilename,
} from './numberUtils';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfWord {
  x0: number;
  y0: number; // top-down coordinate (0 at top of page)
  x1: number;
  y1: number;
  text: string;
}

interface ColumnBounds {
  photo: [number, number];
  models: [number, number];
  description: [number, number];
  price: [number, number];
  quantity: [number, number];
  value: [number, number];
  colour: [number, number];
}

const SKU_REGEX = /^[A-Z]\s*\d{6,8}-\d{3,5}$/i;
const SKU_EMBEDDED_REGEX = /([A-Z]\s*\d{6,8}-\d{3,5})/i;

function groupWordsIntoLines(words: PdfWord[], yTol = 4.0): { yMid: number; words: PdfWord[] }[] {
  if (words.length === 0) return [];
  const sorted = [...words].sort((a, b) => {
    const ya = (a.y0 + a.y1) / 2;
    const yb = (b.y0 + b.y1) / 2;
    if (Math.abs(ya - yb) > yTol) return ya - yb;
    return a.x0 - b.x0;
  });

  const groups: { yMid: number; words: PdfWord[] }[] = [];
  for (const w of sorted) {
    const ym = (w.y0 + w.y1) / 2;
    const last = groups[groups.length - 1];
    if (last && Math.abs(ym - last.yMid) <= yTol) {
      last.words.push(w);
    } else {
      groups.push({ yMid: ym, words: [w] });
    }
  }
  for (const g of groups) {
    g.words.sort((a, b) => a.x0 - b.x0);
  }
  return groups;
}

function detectColumnBounds(allPageWords: PdfWord[][]): ColumnBounds {
  const defaults: ColumnBounds = {
    photo: [15, 92],
    models: [92, 200],
    description: [200, 336],
    price: [336, 386],
    quantity: [386, 428],
    value: [428, 474],
    colour: [474, 600],
  };

  for (const words of allPageWords) {
    const lines = groupWordsIntoLines(words, 4.0);
    for (const line of lines) {
      const joined = line.words.map((w) => w.text).join(' ').toUpperCase();
      if (joined.includes('MODELS') && joined.includes('PRICE') && joined.includes('QUANTITY')) {
        const xs: Partial<Record<keyof ColumnBounds, number>> = {};
        for (const w of line.words) {
          const t = w.text.toUpperCase();
          if (t === 'MODELS') xs.models = w.x0;
          else if (t.includes('DESCRI')) xs.description = w.x0;
          else if (t === 'PRICE') xs.price = w.x0;
          else if (t.includes('QUAN') || t === 'Q') xs.quantity = w.x0;
          else if (t === 'VALUE') xs.value = w.x0;
          else if (t.includes('COLOUR') || t.includes('COLOR')) xs.colour = w.x0;
        }
        if (Object.keys(xs).length >= 5) {
          const mX = xs.models ?? 92;
          const dX = xs.description ?? 205;
          const pX = xs.price ?? 344;
          const qX = xs.quantity ?? 390;
          const vX = xs.value ?? 435;
          const cX = xs.colour ?? 476;
          return {
            photo: [15, mX - 3],
            models: [mX - 3, dX - 4],
            description: [dX - 4, pX - 6],
            price: [pX - 6, qX - 4],
            quantity: [qX - 4, vX - 4],
            value: [vX - 4, cX - 4],
            colour: [cX - 4, 600],
          };
        }
      }
    }
  }

  return defaults;
}

function parseDeptFunc(text: string): { dept: string; func: string } {
  const m = /DEPARTMENT:\s*(.+?)\s*-\s*FUNCTION:\s*(.+)$/i.exec(text);
  if (m) {
    return { dept: m[1].trim(), func: m[2].trim() };
  }
  const m2 = /DEPARTMENT:\s*(.+)$/i.exec(text);
  return { dept: m2 ? m2[1].trim() : '', func: '' };
}

function parsePage1Metadata(words: PdfWord[], order: OrderDocument): void {
  const lines = groupWordsIntoLines(words, 4.0);
  const fullText = lines.map((l) => l.words.map((w) => w.text).join(' ')).join('\n');

  const mNum = /Document\s*Number:\s*(\d+)/i.exec(fullText);
  if (mNum) order.orderNumber = mNum[1].trim();

  const mDate = /Document\s*Date:\s*(\d{2}\/\d{2}\/\d{4})/i.exec(fullText);
  if (mDate) order.orderDate = mDate[1].trim();

  const mAgent = /Agent:\s*([^\n]+?)(?:\s+Document|\n|$)/i.exec(fullText);
  if (mAgent) order.agent = mAgent[1].trim();

  const mTot = /Document\s+Total\s+(\d[\d.,]*)\s+(\d[\d.,]*)/i.exec(fullText);
  if (mTot) {
    order.statedTotalQty = parseDecimalSafe(mTot[1]);
    order.statedTotalValue = parseDecimalSafe(mTot[2]);
  }

  const mColl = /-\s*(Permanent collection[^\n]+)/i.exec(fullText);
  if (mColl) order.collectionName = mColl[1].trim();

  for (const line of lines) {
    const t = line.words.map((w) => w.text).join(' ').trim();
    if (t.toUpperCase().includes('ITALDIZAYN') && !order.customerName) {
      order.customerName = t;
    }
    const azMatch = /\b(AZ\d{4,})\b/i.exec(t);
    if (azMatch && !order.customerCode) {
      order.customerCode = azMatch[1].toUpperCase();
    }
    if (t.toUpperCase().includes('GANJLIK') || t.toUpperCase().includes('KHOYSKI')) {
      order.destinationPlace = order.destinationPlace
        ? `${order.destinationPlace} | ${t}`
        : t;
    }
  }

  // Summary breakdown
  let curDept = '';
  const summary: SummaryLine[] = [];
  for (const line of lines) {
    const clean = line.words.map((w) => w.text).join(' ').replace(/\s+/g, ' ').trim();
    if (clean.toUpperCase().startsWith('DEPARTMENT:')) {
      const mD = /^DEPARTMENT:\s*(.+?)\s+(\d[\d.,]*)\s+(\d[\d.,]*)$/i.exec(clean);
      if (mD) {
        curDept = mD[1].trim();
        summary.push({
          department: curDept,
          functionName: 'DEPARTMENT TOTAL',
          quantity: parseDecimalSafe(mD[2]) ?? 0,
          value: parseDecimalSafe(mD[3]) ?? 0,
        });
      }
    } else if (curDept && !clean.toUpperCase().startsWith('MODELS') && !clean.toUpperCase().includes('DOCUMENT TOTAL')) {
      const mF = /^([A-Z0-9 ./&-]{3,})\s+(\d[\d.,]*)\s+(\d[\d.,]*)$/.exec(clean);
      if (mF) {
        summary.push({
          department: curDept,
          functionName: mF[1].trim(),
          quantity: parseDecimalSafe(mF[2]) ?? 0,
          value: parseDecimalSafe(mF[3]) ?? 0,
        });
      }
    }
  }
  order.summaryBreakdown = summary;
}

async function cropPhotoBand(
  canvas: HTMLCanvasElement,
  scale: number,
  photoX0: number,
  photoX1: number,
  topY: number,
  botY: number,
): Promise<{ dataUrl: string; hash: string } | null> {
  const sx = Math.max(0, Math.floor(photoX0 * scale));
  const sw = Math.min(canvas.width - sx, Math.max(12, Math.floor((photoX1 - photoX0) * scale)));
  const sy = Math.max(0, Math.floor(topY * scale));
  const sh = Math.min(canvas.height - sy, Math.max(12, Math.floor((botY - topY) * scale)));
  if (sw <= 10 || sh <= 10) return null;

  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = sw;
  cropCanvas.height = sh;
  const ctx = cropCanvas.getContext('2d');
  if (!ctx) return null;

  ctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
  const imgData = ctx.getImageData(0, 0, sw, sh).data;

  // Detect if region is mostly blank white background (no embedded product photo)
  let nonWhitePixels = 0;
  const totalPixels = sw * sh;
  for (let i = 0; i < imgData.length; i += 4) {
    const r = imgData[i];
    const g = imgData[i + 1];
    const b = imgData[i + 2];
    if (r < 242 || g < 242 || b < 242) {
      nonWhitePixels += 1;
    }
  }
  const coverage = nonWhitePixels / Math.max(1, totalPixels);
  if (coverage < 0.02) {
    return null;
  }

  const dataUrl = cropCanvas.toDataURL('image/png');
  const rawBytes = new TextEncoder().encode(dataUrl.slice(0, 2048));
  const hash = await computeSha256Hex(rawBytes.buffer);
  return { dataUrl, hash };
}

export async function extractPdfOrder(file: File): Promise<OrderDocument> {
  const buf = await file.arrayBuffer();
  const fileHash = await computeSha256Hex(buf);
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;

  const order: OrderDocument = {
    sourcePdf: file.name,
    fileHash,
    orderNumber: file.name.replace(/\.pdf$/i, ''),
    orderDate: '',
    agent: '',
    customerName: '',
    customerCode: '',
    destinationPlace: '',
    collectionName: '',
    statedTotalQty: null,
    statedTotalValue: null,
    statedDiscount: null,
    statedVat: null,
    summaryBreakdown: [],
    lines: [],
    photos: [],
    extractionWarnings: [],
  };

  if (pdf.numPages === 0) {
    order.extractionWarnings.push('PDF contains 0 pages.');
    return order;
  }

  // Extract words with top-down coordinates across all pages
  const allPageWords: PdfWord[][] = [];
  const pageHeights: number[] = [];

  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const vp = page.getViewport({ scale: 1.0 });
    pageHeights.push(vp.height);
    const tc = await page.getTextContent();
    const words: PdfWord[] = [];

    for (const item of tc.items) {
      if (!('str' in item) || !item.str.trim()) continue;
      const x0 = item.transform[4];
      const yBottom = vp.height - item.transform[5];
      const h = Math.max(8, item.height || 10);
      const w = Math.max(2, item.width || item.str.length * 4);
      words.push({
        x0,
        y0: yBottom - h,
        x1: x0 + w,
        y1: yBottom,
        text: item.str.trim(),
      });
    }
    allPageWords.push(words);
  }

  parsePage1Metadata(allPageWords[0], order);
  const colBounds = detectColumnBounds(allPageWords);

  let currentDept = '';
  let currentFunc = '';
  let globalRowIdx = 0;

  for (let pageIdx = 0; pageIdx < pdf.numPages; pageIdx++) {
    const pageNum = pageIdx + 1;
    const words = allPageWords[pageIdx];
    const pageH = pageHeights[pageIdx];
    if (words.length === 0) continue;

    let footerY = pageH * 0.9;
    for (const w of words) {
      if (w.y0 > pageH * 0.85 && w.text.toUpperCase().includes('ORDER') && w.x0 < 100) {
        footerY = w.y0 - 6;
        break;
      }
    }

    let minY = 0;
    if (pageIdx === 0) {
      minY = 680;
      for (const w of words) {
        if (w.text.includes('Models') && w.x0 < 100 && w.y0 > 400) {
          minY = w.y0;
          break;
        }
        if (w.text.toUpperCase().includes('DEPARTMENT:') && w.y0 > 450) {
          minY = w.y0 - 2;
          break;
        }
      }
    }

    const contentWords = words.filter((w) => w.y0 >= minY && w.y0 < footerY);
    const linesByY = groupWordsIntoLines(contentWords, 4.0);

    const sectionEvents: { y: number; dept: string; func: string }[] = [];
    const ignoredHeaderYs: number[] = [];

    for (const line of linesByY) {
      const text = line.words.map((w) => w.text).join(' ').replace(/\s+/g, ' ').trim();
      const up = text.toUpperCase();
      if (up.includes('DEPARTMENT:')) {
        const { dept, func } = parseDeptFunc(text);
        sectionEvents.push({ y: line.yMid, dept, func });
        ignoredHeaderYs.push(line.yMid);
      } else if (up.includes('MODELS') && up.includes('PRICE') && up.includes('VALUE')) {
        ignoredHeaderYs.push(line.yMid);
      }
    }

    const skuAnchors: { y0: number; y1: number; sku: string }[] = [];
    const [modelsX0, modelsX1] = colBounds.models;

    for (const w of contentWords) {
      const ym = (w.y0 + w.y1) / 2;
      if (ignoredHeaderYs.some((hy) => Math.abs(ym - hy) < 7)) continue;
      const cx = (w.x0 + w.x1) / 2;
      if (cx >= modelsX0 && cx <= modelsX1) {
        const cleaned = normalizeSku(w.text);
        if (SKU_REGEX.test(cleaned)) {
          skuAnchors.push({ y0: w.y0, y1: w.y1, sku: cleaned });
        }
      }
    }

    // Check split SKU tokens (e.g., "S" + "2620155-0429")
    for (const line of linesByY) {
      if (ignoredHeaderYs.some((hy) => Math.abs(line.yMid - hy) < 7)) continue;
      const modWords = line.words.filter((w) => {
        const cx = (w.x0 + w.x1) / 2;
        return cx >= modelsX0 && cx <= modelsX1;
      });
      if (modWords.length >= 2) {
        const joined = normalizeSku(modWords.map((w) => w.text).join(''));
        const m = SKU_EMBEDDED_REGEX.exec(joined);
        if (m && !skuAnchors.some((a) => Math.abs(modWords[0].y0 - a.y0) < 6)) {
          skuAnchors.push({ y0: modWords[0].y0, y1: modWords[0].y1, sku: m[1].toUpperCase() });
        }
      }
    }

    skuAnchors.sort((a, b) => a.y0 - b.y0);
    if (skuAnchors.length === 0) continue;

    // Render page once for photo cropping if in browser DOM
    let pageCanvas: HTMLCanvasElement | null = null;
    const renderScale = 2.0;
    if (typeof document !== 'undefined') {
      const page = await pdf.getPage(pageNum);
      const vp = page.getViewport({ scale: renderScale });
      pageCanvas = document.createElement('canvas');
      pageCanvas.width = vp.width;
      pageCanvas.height = vp.height;
      const ctx = pageCanvas.getContext('2d');
      if (ctx) {
        await page.render({ canvasContext: ctx, viewport: vp, canvas: pageCanvas }).promise;
      }
    }

    let secIdx = 0;
    for (let idx = 0; idx < skuAnchors.length; idx++) {
      const anchor = skuAnchors[idx];
      while (secIdx < sectionEvents.length && sectionEvents[secIdx].y < anchor.y0) {
        if (sectionEvents[secIdx].dept) currentDept = sectionEvents[secIdx].dept;
        if (sectionEvents[secIdx].func) currentFunc = sectionEvents[secIdx].func;
        secIdx += 1;
      }

      let prevBot = idx > 0 ? skuAnchors[idx - 1].y1 : minY;
      for (const se of sectionEvents) {
        if (se.y > prevBot && se.y < anchor.y0) prevBot = se.y + 8;
      }
      const topY = Math.max(idx > 0 ? (prevBot + anchor.y0) / 2 : Math.max(minY, anchor.y0 - 28), anchor.y0 - 38);

      let nextTop = idx + 1 < skuAnchors.length ? skuAnchors[idx + 1].y0 : footerY;
      for (const se of sectionEvents) {
        if (se.y > anchor.y1 && se.y < nextTop) nextTop = se.y - 4;
      }
      const botY = Math.min(
        idx + 1 < skuAnchors.length ? (anchor.y1 + nextTop) / 2 : Math.min(footerY, anchor.y1 + 42),
        anchor.y1 + 45,
      );

      globalRowIdx += 1;
      const rowWords = contentWords.filter((w) => {
        const ym = (w.y0 + w.y1) / 2;
        return ym >= topY && ym <= botY && !ignoredHeaderYs.some((hy) => Math.abs(ym - hy) < 7);
      });

      const descTokens: PdfWord[] = [];
      const priceTokens: PdfWord[] = [];
      const qtyTokens: PdfWord[] = [];
      const valTokens: PdfWord[] = [];
      const colTokens: PdfWord[] = [];

      for (const w of rowWords) {
        const cx = (w.x0 + w.x1) / 2;
        if (cx >= colBounds.description[0] && cx < colBounds.price[1]) {
          const mMerged = /^([A-Z])(\d+\.\d{2})$/.exec(w.text.trim());
          if (mMerged && w.x1 > colBounds.price[0]) {
            descTokens.push({ ...w, text: mMerged[1] });
            priceTokens.push({ ...w, text: mMerged[2] });
            continue;
          }
        }
        if (cx >= colBounds.description[0] && cx < colBounds.description[1]) descTokens.push(w);
        else if (cx >= colBounds.price[0] && cx < colBounds.price[1]) priceTokens.push(w);
        else if (cx >= colBounds.quantity[0] && cx < colBounds.quantity[1]) qtyTokens.push(w);
        else if (cx >= colBounds.value[0] && cx < colBounds.value[1]) valTokens.push(w);
        else if (cx >= colBounds.colour[0] && cx <= colBounds.colour[1]) colTokens.push(w);
      }

      descTokens.sort((a, b) => Math.round(a.y0 / 5) - Math.round(b.y0 / 5) || a.x0 - b.x0);
      const description = descTokens.map((w) => w.text).join(' ').replace(/\s+/g, ' ').trim();
      const priceStr = priceTokens.sort((a, b) => a.x0 - b.x0).map((w) => w.text).join('');
      const qtyStr = qtyTokens.sort((a, b) => a.x0 - b.x0).map((w) => w.text).join('');
      const valStr = valTokens.sort((a, b) => a.x0 - b.x0).map((w) => w.text).join('');
      const colourInfo = colTokens
        .sort((a, b) => Math.round(a.y0 / 5) - Math.round(b.y0 / 5) || a.x0 - b.x0)
        .map((w) => w.text)
        .join(' ')
        .trim();

      const unitPrice = parseDecimalSafe(priceStr);
      const quantity = parseDecimalSafe(qtyStr);
      const lineTotal = parseDecimalSafe(valStr);

      const notes: string[] = [];
      let uncertain = false;
      if (!description) {
        uncertain = true;
        notes.push('Missing description');
      }
      if (unitPrice === null) {
        uncertain = true;
        notes.push(`Unparsed unit price '${priceStr}'`);
      }
      if (quantity === null) {
        uncertain = true;
        notes.push(`Unparsed quantity '${qtyStr}'`);
      }
      if (lineTotal === null) {
        uncertain = true;
        notes.push(`Unparsed line total '${valStr}'`);
      }

      let photoDataUrl: string | null = null;
      let photoStatus = PhotoStatus.MISSING;
      const photoFilenames: string[] = [];

      if (pageCanvas) {
        const cropped = await cropPhotoBand(
          pageCanvas,
          renderScale,
          colBounds.photo[0],
          colBounds.photo[1],
          topY + 2,
          botY - 2,
        );
        if (cropped) {
          photoDataUrl = cropped.dataUrl;
          photoStatus = PhotoStatus.VERIFIED;
          const fname = `${safeFilename(anchor.sku)}.png`;
          photoFilenames.push(fname);
          const photoEntry: ExtractedPhoto = {
            id: `${order.sourcePdf}-${globalRowIdx}`,
            sku: anchor.sku,
            dataUrl: cropped.dataUrl,
            filename: fname,
            sourcePdf: order.sourcePdf,
            pageNumber: pageNum,
            imageHash: cropped.hash,
            status: PhotoStatus.VERIFIED,
            notes: '',
          };
          order.photos.push(photoEntry);
        }
      }

      const line: OrderLine = {
        id: `${fileHash.slice(0, 8)}-${globalRowIdx}`,
        rowIndex: globalRowIdx,
        sourcePdf: order.sourcePdf,
        pageNumber: pageNum,
        department: currentDept,
        functionName: currentFunc,
        sku: anchor.sku,
        description,
        quantity,
        uom: 'PCS',
        unitPrice,
        lineTotal,
        colourInfo,
        discount: null,
        vat: null,
        extractionUncertain: uncertain,
        extractionNotes: notes.join('; '),
        primaryPhotoDataUrl: photoDataUrl,
        photoFilenames,
        photoStatus,
      };
      order.lines.push(line);
    }

    while (secIdx < sectionEvents.length) {
      if (sectionEvents[secIdx].dept) currentDept = sectionEvents[secIdx].dept;
      if (sectionEvents[secIdx].func) currentFunc = sectionEvents[secIdx].func;
      secIdx += 1;
    }
  }

  if (order.lines.length === 0) {
    order.extractionWarnings.push(
      'No product rows matched Coin Order Proposal layout (Models SKU + Price/Qty/Value columns).',
    );
  }

  return order;
}
