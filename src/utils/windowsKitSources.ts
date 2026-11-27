export const PDF_EXTRACTOR_PY = `import hashlib
import io
import os
import re
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Optional

import fitz
from PIL import Image
import pytesseract

from app.models import ExtractedPhoto, OrderDocument, OrderLine, PhotoStatus, SummaryLine

SKU_REGEX = re.compile(r"^[A-Z]\\s*\\d{6,8}-\\d{3,5}$", re.IGNORECASE)
SKU_EMBEDDED_REGEX = re.compile(r"([A-Z]\\s*\\d{6,8}-\\d{3,5})", re.IGNORECASE)


def compute_file_hash(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def parse_decimal_safe(raw: str) -> Optional[Decimal]:
    if not raw:
        return None
    s = raw.strip().replace(" ", "").replace("€", "").replace("$", "")
    if not s:
        return None
    if "," in s and "." in s:
        if s.rfind(".") > s.rfind(","):
            s = s.replace(",", "")
        else:
            s = s.replace(".", "").replace(",", ".")
    elif "," in s:
        parts = s.split(",")
        if len(parts[-1]) == 2:
            s = s.replace(",", ".")
        else:
            s = s.replace(",", "")
    try:
        return Decimal(s)
    except InvalidOperation:
        return None


def normalize_sku(raw: str) -> str:
    return re.sub(r"\\s+", "", raw.strip().upper())


def _safe_filename(name: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]", "_", name)


class PdfOrderExtractor:
    def __init__(self, photos_dir: Path, tesseract_cmd: Optional[str] = None, overwrite_photos: bool = False):
        self.photos_dir = photos_dir
        self.photos_dir.mkdir(parents=True, exist_ok=True)
        self.overwrite_photos = overwrite_photos
        if tesseract_cmd and os.path.exists(tesseract_cmd):
            pytesseract.pytesseract.tesseract_cmd = tesseract_cmd

    def extract(self, pdf_path: Path) -> OrderDocument:
        doc_hash = compute_file_hash(pdf_path)
        order = OrderDocument(source_pdf=pdf_path.name, file_hash=doc_hash)
        pdf = fitz.open(pdf_path)
        try:
            if len(pdf) == 0:
                order.extraction_warnings.append("PDF has 0 pages.")
                return order
            self._parse_page1_header_and_summary(pdf[0], order)
            col_bounds = self._detect_column_bounds(pdf)
            current_dept = ""
            current_func = ""
            global_row_idx = 0
            for page_idx in range(len(pdf)):
                page = pdf[page_idx]
                page_num = page_idx + 1
                words = self._get_page_words(page, order)
                if not words:
                    continue
                footer_y = self._find_footer_y(page, words)
                min_y = self._find_models_details_y(words) if page_idx == 0 else 0.0
                if min_y is None:
                    min_y = 0.0
                content_words = [w for w in words if min_y <= w[1] < footer_y]
                lines_by_y = self._group_words_into_lines(content_words, y_tol=4.0)
                section_events, ignored_header_ys = [], []
                for y_mid, line_words in lines_by_y:
                    norm_line = re.sub(r"\\s+", " ", " ".join(w[4] for w in line_words)).strip()
                    if "DEPARTMENT:" in norm_line.upper():
                        dept, func = self._parse_dept_func(norm_line)
                        section_events.append((y_mid, dept, func))
                        ignored_header_ys.append(y_mid)
                    elif self._is_table_header_line(norm_line):
                        ignored_header_ys.append(y_mid)
                sku_anchors = []
                models_x0, models_x1 = col_bounds["models"]
                for w in content_words:
                    wx0, wy0, wx1, wy1, text = w[:5]
                    if any(abs((wy0 + wy1) / 2 - hy) < 7.0 for hy in ignored_header_ys):
                        continue
                    if models_x0 <= (wx0 + wx1) / 2 <= models_x1:
                        cleaned = normalize_sku(text)
                        if SKU_REGEX.match(cleaned):
                            sku_anchors.append((wy0, wy1, cleaned))
                existing_ys = [a[0] for a in sku_anchors]
                for y_mid, line_words in lines_by_y:
                    if any(abs(y_mid - hy) < 7.0 for hy in ignored_header_ys):
                        continue
                    mod_words = [w for w in line_words if models_x0 <= (w[0] + w[2]) / 2 <= models_x1]
                    if len(mod_words) >= 2:
                        joined = normalize_sku("".join(w[4] for w in mod_words))
                        m = SKU_EMBEDDED_REGEX.search(joined)
                        if m and not any(abs(mod_words[0][1] - ey) < 6.0 for ey in existing_ys):
                            sku_anchors.append((mod_words[0][1], mod_words[0][3], m.group(1).upper()))
                            existing_ys.append(mod_words[0][1])
                sku_anchors.sort(key=lambda a: a[0])
                sec_idx = 0
                row_bands = []
                for idx, (ay0, ay1, sku) in enumerate(sku_anchors):
                    while sec_idx < len(section_events) and section_events[sec_idx][0] < ay0:
                        if section_events[sec_idx][1]:
                            current_dept = section_events[sec_idx][1]
                        if section_events[sec_idx][2]:
                            current_func = section_events[sec_idx][2]
                        sec_idx += 1
                    prev_bot = sku_anchors[idx - 1][1] if idx > 0 else min_y
                    for sy, _, _ in section_events:
                        if prev_bot < sy < ay0:
                            prev_bot = sy + 8.0
                    top_y = max((prev_bot + ay0) / 2 if idx > 0 else max(min_y, ay0 - 28.0), ay0 - 38.0)
                    next_top = sku_anchors[idx + 1][0] if idx + 1 < len(sku_anchors) else footer_y
                    for sy, _, _ in section_events:
                        if ay1 < sy < next_top:
                            next_top = sy - 4.0
                    bot_y = min((ay1 + next_top) / 2 if idx + 1 < len(sku_anchors) else min(footer_y, ay1 + 42.0), ay1 + 45.0)
                    row_bands.append((top_y, bot_y, sku, current_dept, current_func))
                while sec_idx < len(section_events):
                    if section_events[sec_idx][1]:
                        current_dept = section_events[sec_idx][1]
                    if section_events[sec_idx][2]:
                        current_func = section_events[sec_idx][2]
                    sec_idx += 1
                page_lines = []
                for top_y, bot_y, sku, dept, func in row_bands:
                    global_row_idx += 1
                    row_words = [w for w in content_words if top_y <= (w[1] + w[3]) / 2 <= bot_y and not any(abs((w[1] + w[3]) / 2 - hy) < 7.0 for hy in ignored_header_ys)]
                    line = self._build_order_line(global_row_idx, order.source_pdf, page_num, dept, func, sku, row_words, col_bounds)
                    order.lines.append(line)
                    page_lines.append((top_y, bot_y, line))
                self._extract_page_photos(pdf, page, page_num, page_lines, col_bounds, order, min_y, footer_y)
            if not order.lines:
                order.extraction_warnings.append("No product lines could be extracted from the PDF.")
        finally:
            pdf.close()
        return order

    def _get_page_words(self, page: fitz.Page, order: OrderDocument) -> list[tuple]:
        words = page.get_text("words")
        if len(words) >= 15:
            return words
        try:
            pix = page.get_pixmap(dpi=250)
            img = Image.open(io.BytesIO(pix.tobytes("png")))
            data = pytesseract.image_to_data(img, output_type=pytesseract.Output.DICT)
            scale = 72.0 / 250.0
            ocr_words = []
            for i in range(len(data["text"])):
                txt = (data["text"][i] or "").strip()
                if not txt:
                    continue
                ocr_words.append((data["left"][i] * scale, data["top"][i] * scale, (data["left"][i] + data["width"][i]) * scale, (data["top"][i] + data["height"][i]) * scale, txt, 0, 0, i))
            if ocr_words:
                order.used_ocr = True
            return ocr_words
        except Exception as exc:
            order.extraction_warnings.append(f"OCR fallback failed on page {page.number + 1}: {exc}")
            return words

    def _detect_column_bounds(self, pdf: fitz.Document) -> dict[str, tuple[float, float]]:
        bounds = {"photo": (20.0, 92.0), "models": (92.0, 200.0), "description": (200.0, 336.0), "price": (336.0, 386.0), "quantity": (386.0, 428.0), "value": (428.0, 474.0), "colour": (474.0, 595.0)}
        for page in pdf:
            for _, lwords in self._group_words_into_lines(page.get_text("words"), y_tol=4.0):
                joined = " ".join(w[4] for w in lwords).upper()
                if "MODELS" in joined and "PRICE" in joined and "QUANTITY" in joined:
                    col_xs = {}
                    for w in lwords:
                        t = w[4].upper()
                        if t == "MODELS": col_xs["models"] = w[0]
                        elif "DESCRI" in t: col_xs["description"] = w[0]
                        elif t == "PRICE": col_xs["price"] = w[0]
                        elif "QUAN" in t or t == "Q": col_xs["quantity"] = w[0]
                        elif t == "VALUE": col_xs["value"] = w[0]
                        elif "COLOUR" in t or "COLOR" in t: col_xs["colour"] = w[0]
                    if len(col_xs) >= 5:
                        m_x, d_x, p_x, q_x, v_x, c_x = col_xs.get("models", 92.0), col_xs.get("description", 205.0), col_xs.get("price", 344.0), col_xs.get("quantity", 390.0), col_xs.get("value", 435.0), col_xs.get("colour", 476.0)
                        return {"photo": (15.0, m_x - 3.0), "models": (m_x - 3.0, d_x - 4.0), "description": (d_x - 4.0, p_x - 6.0), "price": (p_x - 6.0, q_x - 4.0), "quantity": (q_x - 4.0, v_x - 4.0), "value": (v_x - 4.0, c_x - 4.0), "colour": (c_x - 4.0, 600.0)}
        return bounds

    def _parse_page1_header_and_summary(self, page: fitz.Page, order: OrderDocument) -> None:
        raw_text = page.get_text("text")
        if len(raw_text.strip()) < 30:
            return
        m_num = re.search(r"Document\\s*Number:\\s*(\\d+)", raw_text, re.IGNORECASE)
        if m_num: order.order_number = m_num.group(1).strip()
        m_date = re.search(r"Document\\s*Date:\\s*(\\d{2}/\\d{2}/\\d{4})", raw_text, re.IGNORECASE)
        if m_date: order.order_date = m_date.group(1).strip()
        for b in page.get_text("blocks"):
            txt = b[4].strip()
            if "Agent:" in txt and b[1] < 130:
                cleaned = txt.replace("Agent:", "").strip().splitlines()
                if cleaned: order.agent = cleaned[0].strip()
            elif b[0] < 300 and 110 < b[1] < 210 and "ITALDIZAYN" in txt.upper():
                lines = [ln.strip() for ln in txt.splitlines() if ln.strip() and "Respectable" not in ln]
                if lines: order.customer_name = lines[0]
            elif b[0] >= 290 and 110 < b[1] < 210 and "Destination" not in txt:
                order.destination_place = " | ".join(ln.strip() for ln in txt.splitlines() if ln.strip())
            elif "Permanent collection" in txt:
                order.collection_name = txt.splitlines()[0].strip("- ").strip()
        m_tot = re.search(r"Document Total\\s+(\\d[\\d.,]*)\\s+(\\d[\\d.,]*)", raw_text, re.IGNORECASE)
        if m_tot:
            order.stated_total_qty = parse_decimal_safe(m_tot.group(1))
            order.stated_total_value = parse_decimal_safe(m_tot.group(2))

    def _find_models_details_y(self, words: list[tuple]) -> Optional[float]:
        for w in words:
            if "Models" in w[4] and w[0] < 100 and w[1] > 400: return w[1]
            if "DEPARTMENT:" in w[4].upper() and w[1] > 450: return w[1] - 2.0
        return 680.0

    def _find_footer_y(self, page: fitz.Page, words: list[tuple]) -> float:
        page_h = page.rect.height
        for w in words:
            if w[1] > page_h * 0.85 and "ORDER" in w[4].upper() and w[0] < 100: return w[1] - 6.0
        return page_h * 0.90

    def _group_words_into_lines(self, words: list[tuple], y_tol: float = 4.0) -> list[tuple[float, list[tuple]]]:
        if not words: return []
        groups = []
        for w in sorted(words, key=lambda w: ((w[1] + w[3]) / 2, w[0])):
            ym = (w[1] + w[3]) / 2
            if groups and abs(ym - groups[-1][0]) <= y_tol: groups[-1][1].append(w)
            else: groups.append((ym, [w]))
        for _, g in groups: g.sort(key=lambda w: w[0])
        return groups

    def _parse_dept_func(self, text: str) -> tuple[str, str]:
        m = re.search(r"DEPARTMENT:\\s*(.+?)\\s*-\\s*FUNCTION:\\s*(.+)$", text, re.IGNORECASE)
        if m: return m.group(1).strip(), m.group(2).strip()
        m2 = re.search(r"DEPARTMENT:\\s*(.+)$", text, re.IGNORECASE)
        return (m2.group(1).strip(), "") if m2 else ("", "")

    def _is_table_header_line(self, text: str) -> bool:
        up = text.upper()
        return "MODELS" in up and "PRICE" in up and "VALUE" in up

    def _build_order_line(self, row_idx, source_pdf, page_num, dept, func, sku, row_words, col_bounds) -> OrderLine:
        desc_tokens, price_tokens, qty_tokens, val_tokens, col_tokens = [], [], [], [], []
        for w in row_words:
            cx = (w[0] + w[2]) / 2
            if col_bounds["description"][0] <= cx < col_bounds["price"][1]:
                m_merged = re.match(r"^([A-Z])(\\d+\\.\\d{2})$", w[4].strip())
                if m_merged and w[2] > col_bounds["price"][0]:
                    desc_tokens.append((w[0], w[1], col_bounds["description"][1], w[3], m_merged.group(1)))
                    price_tokens.append((col_bounds["price"][0], w[1], w[2], w[3], m_merged.group(2)))
                    continue
            if col_bounds["description"][0] <= cx < col_bounds["description"][1]: desc_tokens.append(w)
            elif col_bounds["price"][0] <= cx < col_bounds["price"][1]: price_tokens.append(w)
            elif col_bounds["quantity"][0] <= cx < col_bounds["quantity"][1]: qty_tokens.append(w)
            elif col_bounds["value"][0] <= cx < col_bounds["value"][1]: val_tokens.append(w)
            elif col_bounds["colour"][0] <= cx <= col_bounds["colour"][1]: col_tokens.append(w)
        desc_tokens.sort(key=lambda w: (round(w[1] / 5), w[0]))
        description = re.sub(r"\\s+", " ", " ".join(w[4].strip() for w in desc_tokens).strip())
        price_str = "".join(w[4].strip() for w in sorted(price_tokens, key=lambda w: w[0]))
        qty_str = "".join(w[4].strip() for w in sorted(qty_tokens, key=lambda w: w[0]))
        val_str = "".join(w[4].strip() for w in sorted(val_tokens, key=lambda w: w[0]))
        colour_info = " ".join(w[4].strip() for w in sorted(col_tokens, key=lambda w: (round(w[1] / 5), w[0]))).strip()
        unit_price, quantity, line_total = parse_decimal_safe(price_str), parse_decimal_safe(qty_str), parse_decimal_safe(val_str)
        notes = []
        if not description: notes.append("Missing description")
        if unit_price is None: notes.append(f"Unparsed unit price '{price_str}'")
        if quantity is None: notes.append(f"Unparsed quantity '{qty_str}'")
        if line_total is None: notes.append(f"Unparsed line total '{val_str}'")
        return OrderLine(row_index=row_idx, source_pdf=source_pdf, page_number=page_num, department=dept, function=func, sku=sku, description=description, quantity=quantity, uom="PCS", unit_price=unit_price, line_total=line_total, colour_info=colour_info, extraction_uncertain=bool(notes), extraction_notes="; ".join(notes))

    def _extract_page_photos(self, pdf, page, page_num, page_lines, col_bounds, order, min_y, footer_y) -> None:
        if not page_lines: return
        models_x0 = col_bounds["models"][0]
        candidate_imgs = []
        for info in page.get_image_info(xrefs=True):
            xref = info.get("xref", 0)
            if not xref: continue
            x0, y0, x1, y1 = info.get("bbox", (0, 0, 0, 0))
            if y1 < min_y or y0 > footer_y or x0 > models_x0 + 15.0: continue
            if info.get("width", 0) < 16 or info.get("height", 0) < 16: continue
            if page_num == 1 and y0 < 120: continue
            if (x1 - x0) > 120 and (y1 - y0) > 120: continue
            candidate_imgs.append((xref, (x0, y0, x1, y1), (x1 - x0) * (y1 - y0)))
        row_matches = {i: [] for i in range(len(page_lines))}
        for xref, bbox, area in candidate_imgs:
            ix0, iy0, ix1, iy1 = bbox
            overlapping = [(idx, max(0.0, min(iy1, bot_y) - max(iy0, top_y))) for idx, (top_y, bot_y, _) in enumerate(page_lines) if max(0.0, min(iy1, bot_y) - max(iy0, top_y)) > 0]
            if not overlapping: continue
            overlapping.sort(key=lambda t: t[1], reverse=True)
            best_idx, best_ov = overlapping[0]
            img_h = max(1.0, iy1 - iy0)
            ambiguous = (len(overlapping) > 1 and overlapping[1][1] / img_h > 0.25) or (best_ov / img_h < 0.45)
            row_matches[best_idx].append((xref, bbox, area, ambiguous))
        for idx, (_, _, line) in enumerate(page_lines):
            imgs = sorted(row_matches[idx], key=lambda t: t[2], reverse=True)
            if not imgs:
                line.photo_status = PhotoStatus.MISSING
                continue
            has_ambiguous = any(t[3] for t in imgs)
            saved_paths = []
            for seq, (xref, bbox, area, _) in enumerate(imgs, start=1):
                saved_path, img_hash = self._save_extracted_image(pdf, xref, line.sku, seq, len(imgs))
                if saved_path:
                    saved_paths.append(saved_path)
                    st = PhotoStatus.UNCERTAIN if has_ambiguous else (PhotoStatus.MULTIPLE if len(imgs) > 1 else PhotoStatus.VERIFIED)
                    order.photos.append(ExtractedPhoto(sku=line.sku, image_path=saved_path, filename=Path(saved_path).name, source_pdf=order.source_pdf, page_number=page_num, bbox=bbox, image_hash=img_hash, status=st))
            if saved_paths:
                line.primary_photo_path = saved_paths[0]
                line.photo_filenames = [Path(p).name for p in saved_paths]
                line.photo_status = PhotoStatus.UNCERTAIN if has_ambiguous else (PhotoStatus.MULTIPLE if len(saved_paths) > 1 else PhotoStatus.VERIFIED)

    def _save_extracted_image(self, pdf, xref, sku, seq, total_for_sku) -> tuple[Optional[str], str]:
        try:
            img_dict = pdf.extract_image(xref)
            img_bytes, ext = img_dict["image"], img_dict.get("ext", "png").lower()
        except Exception:
            return None, ""
        if ext not in ("jpg", "jpeg", "png"):
            try:
                buf = io.BytesIO()
                Image.open(io.BytesIO(img_bytes)).convert("RGBA").save(buf, format="PNG")
                img_bytes, ext = buf.getvalue(), "png"
            except Exception:
                return None, ""
        img_hash = hashlib.sha256(img_bytes).hexdigest()
        base_sku = _safe_filename(sku)
        filename = f"{base_sku}.{ext}" if total_for_sku == 1 else f"{base_sku}_{seq:02d}.{ext}"
        target_path = self.photos_dir / filename
        if target_path.exists():
            if hashlib.sha256(target_path.read_bytes()).hexdigest() == img_hash:
                return str(target_path), img_hash
            if not self.overwrite_photos:
                target_path = self.photos_dir / f"{base_sku}_{seq:02d}_{img_hash[:6]}.{ext}"
        target_path.write_bytes(img_bytes)
        return str(target_path), img_hash
`;

export const EXCEL_EXPORTER_PY = `from datetime import datetime
from decimal import Decimal
from pathlib import Path
from typing import Optional
from openpyxl import Workbook
from openpyxl.drawing.image import Image as XLImage
from openpyxl.drawing.spreadsheet_drawing import AnchorMarker, TwoCellAnchor
from openpyxl.formatting.rule import CellIsRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from PIL import Image as PILImage
from app.models import OrderValidationSummary, PhotoStatus, ValidationStatus

HEADER_FILL = PatternFill("solid", fgColor="1F4E78")
HEADER_FONT = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
SUBHEADER_FILL = PatternFill("solid", fgColor="D9E1F2")
BOLD_FONT = Font(name="Calibri", size=11, bold=True)
BASE_FONT = Font(name="Calibri", size=10)
GREEN_FILL = PatternFill("solid", fgColor="C6EFCE")
GREEN_FONT = Font(name="Calibri", size=10, color="006100")
RED_FILL = PatternFill("solid", fgColor="FFC7CE")
RED_FONT = Font(name="Calibri", size=10, color="9C0006")
YELLOW_FILL = PatternFill("solid", fgColor="FFEB9C")
YELLOW_FONT = Font(name="Calibri", size=10, color="9C6500")
THIN_BORDER = Border(left=Side(style="thin", color="D9D9D9"), right=Side(style="thin", color="D9D9D9"), top=Side(style="thin", color="D9D9D9"), bottom=Side(style="thin", color="D9D9D9"))
CURRENCY_FMT = "#,##0.00"
QTY_FMT = "#,##0.##"


def _to_float(val: Optional[Decimal]) -> Optional[float]:
    return float(val) if val is not None else None


def embed_image_in_cell(ws, image_path: str, col_idx_1based: int, row_idx_1based: int, cell_width_px: int = 110, cell_height_px: int = 75, padding_px: int = 4) -> None:
    path = Path(image_path)
    if not path.exists(): return
    with PILImage.open(path) as im: orig_w, orig_h = im.size
    if orig_w <= 0 or orig_h <= 0: return
    scale = min(max(10, cell_width_px - 2 * padding_px) / orig_w, max(10, cell_height_px - 2 * padding_px) / orig_h)
    draw_w, draw_h = int(orig_w * scale), int(orig_h * scale)
    emu = 9525
    left_off = int(((cell_width_px - draw_w) / 2) * emu)
    top_off = int(((cell_height_px - draw_h) / 2) * emu)
    xl_img = XLImage(str(path))
    xl_img.width, xl_img.height = draw_w, draw_h
    col0, row0 = col_idx_1based - 1, row_idx_1based - 1
    xl_img.anchor = TwoCellAnchor(editAs="twoCell", _from=AnchorMarker(col=col0, colOff=left_off, row=row0, rowOff=top_off), to=AnchorMarker(col=col0, colOff=left_off + draw_w * emu, row=row0, rowOff=top_off + draw_h * emu))
    ws.add_image(xl_img)


def apply_status_formatting(ws, col_letter: str, start_row: int, end_row: int) -> None:
    rng = f"{col_letter}{start_row}:{col_letter}{end_row}"
    ws.conditional_formatting.add(rng, CellIsRule(operator="equal", formula=[f'"{ValidationStatus.VERIFIED.value}"'], fill=GREEN_FILL, font=GREEN_FONT))
    ws.conditional_formatting.add(rng, CellIsRule(operator="equal", formula=[f'"{ValidationStatus.DISCREPANCY.value}"'], fill=RED_FILL, font=RED_FONT))
    ws.conditional_formatting.add(rng, CellIsRule(operator="equal", formula=[f'"{ValidationStatus.UNMATCHED.value}"'], fill=RED_FILL, font=RED_FONT))
    ws.conditional_formatting.add(rng, CellIsRule(operator="equal", formula=[f'"{ValidationStatus.MANUAL_REVIEW.value}"'], fill=YELLOW_FILL, font=YELLOW_FONT))


class ExcelExporter:
    def export_order_workbook(self, summary: OrderValidationSummary, output_path: Path) -> Path:
        wb = Workbook()
        order = summary.order
        ws = wb.active
        ws.title = "Order Details"
        for r_idx, (k1, v1, k2, v2) in enumerate([("Order Number", order.order_number, "Order Date", order.order_date), ("Customer Name", order.customer_name, "Customer Code", order.customer_code), ("Destination Place", order.destination_place, "Agent", order.agent), ("Collection", order.collection_name, "Source PDF", order.source_pdf)], start=1):
            ws.cell(r_idx, 1, k1).font = BOLD_FONT
            ws.cell(r_idx, 2, v1).font = BASE_FONT
            ws.cell(r_idx, 4, k2).font = BOLD_FONT
            ws.cell(r_idx, 5, v2).font = BASE_FONT
        header_row = 6
        headers = ["Product Photo", "Product SKU / Code", "Product Description", "Ordered Quantity", "Unit of Measurement", "Unit Price", "Line Total", "Official Price", "Price Difference", "Validation Status", "Department", "Function", "Colour / Size Info", "Discount", "VAT / Tax", "Photo File", "Validation Notes"]
        for c_idx, h in enumerate(headers, start=1):
            c = ws.cell(header_row, c_idx, h)
            c.fill, c.font, c.border = HEADER_FILL, HEADER_FONT, THIN_BORDER
            c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
            ws.column_dimensions[get_column_letter(c_idx)].width = 18 if c_idx not in (3, 17) else 38
        ws.row_dimensions[header_row].height = 28
        start_row = header_row + 1
        for offset, res in enumerate(summary.line_results):
            r, ln = start_row + offset, res.line
            ws.row_dimensions[r].height = 56
            if ln.primary_photo_path: embed_image_in_cell(ws, ln.primary_photo_path, 1, r, 112, 75)
            else: ws.cell(r, 1, "No Photo")
            vals = [None, ln.sku, ln.description, _to_float(ln.quantity), ln.uom, _to_float(ln.unit_price), _to_float(ln.line_total), _to_float(res.official_price), f'=IF(OR(F{r}="",H{r}=""),"",F{r}-H{r})', res.status.value, ln.department, ln.function, ln.colour_info, _to_float(ln.discount), _to_float(ln.vat), ", ".join(ln.photo_filenames), res.explanation]
            for c_idx in range(2, len(headers) + 1):
                c = ws.cell(r, c_idx, vals[c_idx - 1])
                c.font, c.border = BASE_FONT, THIN_BORDER
                if c_idx == 4: c.number_format = QTY_FMT
                elif c_idx in (6, 7, 8, 9, 14, 15): c.number_format = CURRENCY_FMT
        end_row = max(start_row, start_row + len(summary.line_results) - 1)
        ws.freeze_panes = f"A{start_row}"
        ws.auto_filter.ref = f"A{header_row}:{get_column_letter(len(headers))}{end_row}"
        apply_status_formatting(ws, "J", start_row, end_row)
        ws_sum = wb.create_sheet("Order Summary")
        ws_sum.cell(1, 1, "Order Summary").font = Font(name="Calibri", size=14, bold=True)
        for idx, (lbl, val) in enumerate([("Order Number", order.order_number), ("Total Products", f"=COUNTA('Order Details'!B{start_row}:B{end_row})"), ("Total Quantity", f"=SUM('Order Details'!D{start_row}:D{end_row})"), ("Total Value", f"=SUM('Order Details'!G{start_row}:G{end_row})"), ("Validation Status", summary.overall_status.value)], start=3):
            ws_sum.cell(idx, 1, lbl).font = BOLD_FONT
            ws_sum.cell(idx, 2, val).font = BASE_FONT
        output_path.parent.mkdir(parents=True, exist_ok=True)
        wb.save(output_path)
        return output_path

    def export_validation_report(self, summaries: list[OrderValidationSummary], output_path: Path) -> Path:
        wb = Workbook()
        ws = wb.active
        ws.title = "Executive Summary"
        all_lines = [r for s in summaries for r in s.line_results]
        ws.cell(1, 1, "Order Validation Executive Summary").font = Font(name="Calibri", size=14, bold=True)
        for idx, (k, v) in enumerate([("PDF Files Processed", len(summaries)), ("Products Checked", len(all_lines)), ("Price Discrepancies", sum(1 for r in all_lines if r.has_price_discrepancy)), ("Quantity Discrepancies", sum(1 for r in all_lines if r.has_quantity_discrepancy)), ("Unmatched Products", sum(1 for r in all_lines if r.is_unmatched))], start=3):
            ws.cell(idx, 1, k).font = BOLD_FONT
            ws.cell(idx, 2, v).font = BASE_FONT
        for title, rows in [("Detailed Validation", all_lines), ("Price Discrepancies", [r for r in all_lines if r.has_price_discrepancy]), ("Quantity Discrepancies", [r for r in all_lines if r.has_quantity_discrepancy]), ("Missing and Unmatched Products", [r for r in all_lines if r.is_unmatched])]:
            s_ws = wb.create_sheet(title)
            hdrs = ["Source PDF", "Order #", "SKU", "Description", "Qty", "PDF Price", "Official Price", "Diff", "Line Total", "Status", "Explanation"]
            for c, h in enumerate(hdrs, start=1):
                cell = s_ws.cell(1, c, h)
                cell.fill, cell.font = HEADER_FILL, HEADER_FONT
            for r_i, r in enumerate(rows, start=2):
                for c_i, val in enumerate([r.source_pdf, r.order_number, r.line.sku, r.line.description, _to_float(r.line.quantity), _to_float(r.line.unit_price), _to_float(r.official_price), _to_float(r.price_difference), _to_float(r.line.line_total), r.status.value, r.explanation], start=1):
                    s_ws.cell(r_i, c_i, val)
        wb.create_sheet("Calculation Errors")
        output_path.parent.mkdir(parents=True, exist_ok=True)
        wb.save(output_path)
        return output_path

    def export_photo_library(self, summaries: list[OrderValidationSummary], output_path: Path) -> Path:
        wb = Workbook()
        ws = wb.active
        ws.title = "Product Photo Library"
        for c, h in enumerate(["Product SKU", "Product Description", "Embedded Photo", "Filename", "Source PDF", "Verification Status"], start=1):
            cell = ws.cell(1, c, h)
            cell.fill, cell.font = HEADER_FILL, HEADER_FONT
        row_num = 2
        for s in summaries:
            for p in s.order.photos:
                ws.row_dimensions[row_num].height = 56
                ws.cell(row_num, 1, p.sku)
                embed_image_in_cell(ws, p.image_path, 3, row_num, 112, 75)
                ws.cell(row_num, 4, p.filename)
                ws.cell(row_num, 5, p.source_pdf)
                ws.cell(row_num, 6, p.status.value)
                row_num += 1
        output_path.parent.mkdir(parents=True, exist_ok=True)
        wb.save(output_path)
        return output_path
`;

export const PIPELINE_PY = `from datetime import datetime
import logging
from pathlib import Path
from typing import Callable, Optional
from app.config import AppConfig
from app.database import HistoryDatabase
from app.excel_exporter import ExcelExporter
from app.models import OrderDocument, OrderValidationSummary
from app.pdf_extractor import PdfOrderExtractor, compute_file_hash
from app.price_list_loader import OfficialPriceList
from app.validator import OrderValidator


class ProcessingPipeline:
    def __init__(self, config: AppConfig):
        self.config = config
        self.config.ensure_directories()
        self.db = HistoryDatabase(config.db_path)
        self.price_list = OfficialPriceList()
        self.exporter = ExcelExporter()
        self.logger = logging.getLogger("CoinOrderValidator")
        self.logger.setLevel(logging.INFO)
        if not self.logger.handlers:
            fh = logging.FileHandler(self.config.processing_logs_dir / "Processing_Log.txt", encoding="utf-8")
            fh.setFormatter(logging.Formatter("%(asctime)s [%(levelname)s] %(message)s"))
            self.logger.addHandler(fh)

    def load_price_lists(self, paths: list[Path]) -> int:
        self.config.price_list_paths = paths
        self.price_list.load_files(paths)
        return len(self.price_list.all_items)

    def extract_and_validate_batch(self, pdf_paths: list[Path], progress_cb: Optional[Callable[[int, int, str], None]] = None) -> tuple[list[OrderValidationSummary], list[str]]:
        extractor = PdfOrderExtractor(photos_dir=self.config.photos_dir, tesseract_cmd=self.config.tesseract_cmd, overwrite_photos=self.config.overwrite_existing)
        validator = OrderValidator(price_list=self.price_list, rounding_tolerance=self.config.rounding_tolerance, fuzzy_threshold=self.config.fuzzy_match_threshold)
        summaries, skipped = [], []
        for idx, pdf_path in enumerate(pdf_paths, start=1):
            if progress_cb: progress_cb(idx - 1, len(pdf_paths), f"Processing {pdf_path.name}...")
            fhash = compute_file_hash(pdf_path)
            if not self.config.allow_duplicate_processing and self.db.is_duplicate_file(fhash):
                skipped.append(f"Skipped duplicate PDF '{pdf_path.name}'.")
                continue
            summaries.append(validator.validate(extractor.extract(pdf_path)))
        if progress_cb: progress_cb(len(pdf_paths), len(pdf_paths), "Extraction & validation complete.")
        return summaries, skipped

    def revalidate_summaries(self, summaries: list[OrderValidationSummary]) -> list[OrderValidationSummary]:
        validator = OrderValidator(price_list=self.price_list, rounding_tolerance=self.config.rounding_tolerance, fuzzy_threshold=self.config.fuzzy_match_threshold)
        return [validator.validate(s.order) for s in summaries]

    def export_all(self, summaries: list[OrderValidationSummary]) -> tuple[list[Path], Optional[Path], Optional[Path]]:
        self.config.ensure_directories()
        order_files = []
        date_str = datetime.now().strftime("%Y-%m-%d")
        report_path = self.config.validation_reports_dir / f"Validation_Report_{date_str}.xlsx"
        photo_lib_path = self.config.output_root / f"Product_Photo_Library_{date_str}.xlsx"
        for s in summaries:
            ord_id = s.order.order_number or Path(s.order.source_pdf).stem
            order_path = self.config.converted_orders_dir / f"Order_{ord_id}.xlsx"
            self.exporter.export_order_workbook(s, order_path)
            order_files.append(order_path)
            disc_cnt = s.price_discrepancy_count + s.quantity_discrepancy_count + s.calculation_error_count + s.unmatched_count
            self.db.add_history_entry(s.order.source_pdf, s.order.file_hash, s.order.order_number, "Converted", s.overall_status.value, disc_cnt, str(order_path), str(report_path), str(photo_lib_path))
        self.exporter.export_validation_report(summaries, report_path)
        self.exporter.export_photo_library(summaries, photo_lib_path)
        return order_files, report_path, photo_lib_path
`;

export const WORKERS_PY = `from pathlib import Path
from PySide6.QtCore import QThread, Signal
from app.pipeline import ProcessingPipeline


class BatchProcessWorker(QThread):
    progress = Signal(int, int, str)
    finished_ok = Signal(list, list)
    failed = Signal(str)

    def __init__(self, pipeline: ProcessingPipeline, pdf_paths: list[Path]):
        super().__init__()
        self.pipeline = pipeline
        self.pdf_paths = pdf_paths

    def run(self) -> None:
        try:
            summaries, skipped = self.pipeline.extract_and_validate_batch(self.pdf_paths, progress_cb=lambda cur, tot, msg: self.progress.emit(cur, tot, msg))
            self.finished_ok.emit(summaries, skipped)
        except Exception as exc:
            self.failed.emit(str(exc))


class ExportWorker(QThread):
    finished_ok = Signal(list, object, object)
    failed = Signal(str)

    def __init__(self, pipeline: ProcessingPipeline, summaries: list):
        super().__init__()
        self.pipeline = pipeline
        self.summaries = summaries

    def run(self) -> None:
        try:
            order_files, report_path, photo_lib_path = self.pipeline.export_all(self.summaries)
            self.finished_ok.emit(order_files, report_path, photo_lib_path)
        except Exception as exc:
            self.failed.emit(str(exc))
`;

export const REVIEW_DIALOG_PY = `from pathlib import Path
from PySide6.QtCore import Qt
from PySide6.QtGui import QPixmap
from PySide6.QtWidgets import QComboBox, QDialog, QFileDialog, QHBoxLayout, QHeaderView, QLabel, QPushButton, QTableWidget, QTableWidgetItem, QVBoxLayout
from app.models import OrderValidationSummary, PhotoStatus


class ManualReviewDialog(QDialog):
    def __init__(self, summaries: list[OrderValidationSummary], parent=None):
        super().__init__(parent)
        self.summaries = summaries
        self.setWindowTitle("Image-to-SKU & Product Verification Review")
        self.resize(1100, 680)
        layout = QVBoxLayout(self)
        self.table = QTableWidget(0, 7)
        self.table.setHorizontalHeaderLabels(["Order #", "SKU (Editable)", "Description", "Photo Preview", "Photo Status", "Validation Status", "Action"])
        self.table.horizontalHeader().setSectionResizeMode(2, QHeaderView.Stretch)
        self.table.verticalHeader().setDefaultSectionSize(76)
        layout.addWidget(self.table)
        btns = QHBoxLayout()
        btns.addStretch()
        close_btn = QPushButton("Save & Close")
        close_btn.clicked.connect(self._apply_edits_and_close)
        btns.addWidget(close_btn)
        layout.addLayout(btns)
        self._populate()

    def _populate(self) -> None:
        self._row_refs = []
        for s in self.summaries:
            for r in s.line_results:
                row_idx = self.table.rowCount()
                self.table.insertRow(row_idx)
                self._row_refs.append((s, r))
                self.table.setItem(row_idx, 0, QTableWidgetItem(s.order.order_number))
                self.table.setItem(row_idx, 1, QTableWidgetItem(r.line.sku))
                self.table.setItem(row_idx, 2, QTableWidgetItem(r.line.description))
                img_lbl = QLabel()
                img_lbl.setAlignment(Qt.AlignCenter)
                if r.line.primary_photo_path and Path(r.line.primary_photo_path).exists():
                    img_lbl.setPixmap(QPixmap(r.line.primary_photo_path).scaled(68, 68, Qt.KeepAspectRatio, Qt.SmoothTransformation))
                else:
                    img_lbl.setText("No Photo")
                self.table.setCellWidget(row_idx, 3, img_lbl)
                combo = QComboBox()
                for ps in PhotoStatus: combo.addItem(ps.value, ps)
                combo.setCurrentText(r.line.photo_status.value)
                self.table.setCellWidget(row_idx, 4, combo)
                self.table.setItem(row_idx, 5, QTableWidgetItem(r.status.value))
                btn = QPushButton("Change Photo...")
                btn.clicked.connect(lambda checked=False, idx=row_idx: self._pick_photo(idx))
                self.table.setCellWidget(row_idx, 6, btn)

    def _pick_photo(self, row_idx: int) -> None:
        file_path, _ = QFileDialog.getOpenFileName(self, "Select Product Photo", "", "Images (*.png *.jpg *.jpeg)")
        if not file_path: return
        _, res = self._row_refs[row_idx]
        res.line.primary_photo_path = file_path
        res.line.photo_filenames = [Path(file_path).name]
        res.line.photo_status = PhotoStatus.VERIFIED
        self.table.cellWidget(row_idx, 3).setPixmap(QPixmap(file_path).scaled(68, 68, Qt.KeepAspectRatio, Qt.SmoothTransformation))
        self.table.cellWidget(row_idx, 4).setCurrentText(PhotoStatus.VERIFIED.value)

    def _apply_edits_and_close(self) -> None:
        for row_idx, (_, res) in enumerate(self._row_refs):
            res.line.sku = self.table.item(row_idx, 1).text().strip().upper()
            res.line.photo_status = self.table.cellWidget(row_idx, 4).currentData()
        self.accept()
`;

export const MAIN_WINDOW_PY = `from decimal import Decimal
import os
from pathlib import Path
from PySide6.QtCore import Qt
from PySide6.QtGui import QColor
from PySide6.QtWidgets import (
    QCheckBox, QDoubleSpinBox, QFileDialog, QFrame, QGridLayout, QHBoxLayout,
    QHeaderView, QLabel, QLineEdit, QMainWindow, QMessageBox, QProgressBar,
    QPushButton, QTabWidget, QTableWidget, QTableWidgetItem, QVBoxLayout, QWidget,
)
from app.config import AppConfig
from app.models import ValidationStatus
from app.pipeline import ProcessingPipeline
from app.ui.review_dialog import ManualReviewDialog
from app.ui.workers import BatchProcessWorker, ExportWorker


class MainWindow(QMainWindow):
    def __init__(self):
        super().__init__()
        self.config = AppConfig()
        self.pipeline = ProcessingPipeline(self.config)
        self.queued_pdfs: list[Path] = []
        self.current_summaries = []
        self.setWindowTitle("Coin Order PDF to Excel Converter & Price/Photo Validator")
        self.resize(1280, 820)
        self._build_ui()

    def _build_ui(self) -> None:
        central = QWidget()
        self.setCentralWidget(central)
        root = QVBoxLayout(central)
        self.tabs = QTabWidget()
        root.addWidget(self.tabs)
        w = QWidget()
        lay = QVBoxLayout(w)
        bar = QHBoxLayout()
        b_pl = QPushButton("1. Select Official Price List(s)...")
        b_pl.clicked.connect(self._select_price_lists)
        b_pdf = QPushButton("2. Import PDF Orders...")
        b_pdf.clicked.connect(self._select_pdfs)
        self.btn_run = QPushButton("3. Extract & Validate Orders")
        self.btn_run.clicked.connect(self._start_processing)
        self.btn_review = QPushButton("4. Review Photos / Matches")
        self.btn_review.setEnabled(False)
        self.btn_review.clicked.connect(self._open_review_dialog)
        self.btn_export = QPushButton("5. Export Excel Orders & Reports")
        self.btn_export.setEnabled(False)
        self.btn_export.clicked.connect(self._start_export)
        for btn in (b_pl, b_pdf, self.btn_run, self.btn_review, self.btn_export):
            bar.addWidget(btn)
        lay.addLayout(bar)
        self.preview_table = QTableWidget(0, 8)
        self.preview_table.setHorizontalHeaderLabels(["Order #", "SKU", "Description", "Qty", "PDF Price", "Official Price", "Photo Status", "Validation Status"])
        self.preview_table.horizontalHeader().setSectionResizeMode(2, QHeaderView.Stretch)
        lay.addWidget(self.preview_table)
        self.tabs.addTab(w, "Order Processing & Preview")

    def _select_price_lists(self) -> None:
        files, _ = QFileDialog.getOpenFileNames(self, "Select Official Price List(s)", "", "Excel/CSV/PDF (*.xlsx *.xls *.csv *.pdf)")
        if files:
            cnt = self.pipeline.load_price_lists([Path(f) for f in files])
            QMessageBox.information(self, "Loaded", f"Loaded {cnt} items.")

    def _select_pdfs(self) -> None:
        files, _ = QFileDialog.getOpenFileNames(self, "Import PDF Orders", "", "PDF Files (*.pdf)")
        if files:
            self.queued_pdfs.extend(Path(f) for f in files)

    def _start_processing(self) -> None:
        self.worker = BatchProcessWorker(self.pipeline, list(self.queued_pdfs))
        self.worker.finished_ok.connect(self._on_done)
        self.worker.start()

    def _on_done(self, summaries: list, skipped: list) -> None:
        self.current_summaries = summaries
        self.btn_review.setEnabled(bool(summaries))
        self.btn_export.setEnabled(bool(summaries))
        self.preview_table.setRowCount(0)
        for s in summaries:
            for r in s.line_results:
                idx = self.preview_table.rowCount()
                self.preview_table.insertRow(idx)
                for c, val in enumerate([s.order.order_number, r.line.sku, r.line.description, str(r.line.quantity or ""), str(r.line.unit_price or ""), str(r.official_price or ""), r.line.photo_status.value, r.status.value]):
                    self.preview_table.setItem(idx, c, QTableWidgetItem(val))

    def _open_review_dialog(self) -> None:
        dlg = ManualReviewDialog(self.current_summaries, self)
        if dlg.exec():
            self.current_summaries = self.pipeline.revalidate_summaries(self.current_summaries)

    def _start_export(self) -> None:
        self.exp_worker = ExportWorker(self.pipeline, self.current_summaries)
        self.exp_worker.finished_ok.connect(lambda o, r, p: QMessageBox.information(self, "Exported", f"Saved to {self.config.output_root}"))
        self.exp_worker.start()
`;
