import JSZip from 'jszip';
import { triggerBlobDownload } from './excelExporter';
import {
  EXCEL_EXPORTER_PY,
  MAIN_WINDOW_PY,
  PDF_EXTRACTOR_PY,
  PIPELINE_PY,
  REVIEW_DIALOG_PY,
  WORKERS_PY,
} from './windowsKitSources';

const REQUIREMENTS_TXT = `PySide6>=6.8.0
PyMuPDF>=1.25.0
pdfplumber>=0.11.4
Pillow>=11.0.0
openpyxl>=3.1.5
pandas>=2.2.3
pytesseract>=0.3.13
pyinstaller>=6.12.0
`;

const BUILD_BAT = `@echo off
setlocal
cd /d "%~dp0"
echo ============================================================
echo   Coin Order Validator - Windows EXE and Installer Builder
echo ============================================================
python --version >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Python 3.11+ is required on PATH. Download from https://www.python.org/downloads/
  pause
  exit /b 1
)

if not exist ".venv\\Scripts\\python.exe" (
  echo Creating virtual environment...
  python -m venv .venv
  if errorlevel 1 (
    echo [ERROR] Failed to create .venv virtual environment.
    pause
    exit /b 1
  )
)

echo Upgrading pip...
".venv\\Scripts\\python.exe" -m pip install --upgrade pip

echo Installing Python dependencies...
".venv\\Scripts\\python.exe" -m pip install -r requirements.txt
if errorlevel 1 (
  echo [ERROR] Dependency installation failed.
  pause
  exit /b 1
)

echo Building standalone Windows executable via PyInstaller...
".venv\\Scripts\\python.exe" -m PyInstaller build_exe.spec --clean --noconfirm
if errorlevel 1 (
  echo [ERROR] PyInstaller build failed.
  pause
  exit /b 1
)

echo Standalone EXE created at: dist\\CoinOrderValidator\\CoinOrderValidator.exe

set "ISCC_PATH=%ProgramFiles(x86)%\\Inno Setup 6\\ISCC.exe"
if not exist "%ISCC_PATH%" set "ISCC_PATH=%ProgramFiles%\\Inno Setup 6\\ISCC.exe"

if exist "%ISCC_PATH%" (
  echo Compiling Windows Installer via Inno Setup 6...
  "%ISCC_PATH%" installer.iss
  echo Installer created in dist_installer\\CoinOrderValidator_Setup_v1.0.0.exe
) else (
  echo [INFO] Inno Setup 6 not found. Install Inno Setup 6 and run: iscc installer.iss
)

pause
`;

const BUILD_SPEC = `# -*- mode: python ; coding: utf-8 -*-

a = Analysis(
    ['main.py'],
    pathex=[],
    binaries=[],
    datas=[],
    hiddenimports=['openpyxl.cell._writer', 'pytesseract'],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name='CoinOrderValidator',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    console=False,
    disable_windowed_traceback=False,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=True,
    upx_exclude=[],
    name='CoinOrderValidator',
)
`;

const INSTALLER_ISS = `[Setup]
AppName=Coin Order Validator
AppVersion=1.0.0
AppPublisher=Italdizayn Operations
DefaultDirName={autopf}\\CoinOrderValidator
DefaultGroupName=Coin Order Validator
UninstallDisplayIcon={app}\\CoinOrderValidator.exe
OutputDir=dist_installer
OutputBaseFilename=CoinOrderValidator_Setup_v1.0.0
Compression=lzma2
SolidCompression=yes
ArchitecturesInstallIn64BitMode=x64compatible

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
Source: "dist\\CoinOrderValidator\\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\\Coin Order Validator"; Filename: "{app}\\CoinOrderValidator.exe"
Name: "{group}\\Uninstall Coin Order Validator"; Filename: "{uninstallexe}"
Name: "{autodesktop}\\Coin Order Validator"; Filename: "{app}\\CoinOrderValidator.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\\CoinOrderValidator.exe"; Description: "{cm:LaunchProgram,Coin Order Validator}"; Flags: nowait postinstall skipifsilent
`;

const MAIN_PY = `import sys
from PySide6.QtWidgets import QApplication
from app.ui.main_window import MainWindow


def main() -> None:
    app = QApplication(sys.argv)
    app.setStyle("Fusion")
    win = MainWindow()
    win.show()
    sys.exit(app.exec())


if __name__ == "__main__":
    main()
`;

const README_MD = `# Coin Order Validator — Windows Desktop Build Kit

## Prerequisites on Windows 10/11
1. Install Python 3.11+ (64-bit) with "Add Python to PATH" checked.
2. (Optional, for scanned PDFs) Install Tesseract OCR to C:\\Program Files\\Tesseract-OCR\\tesseract.exe.
3. Install Inno Setup 6 (https://jrsoftware.org/isinfo.php) to build the Setup .exe installer.

## One-Click Build
Double-click \`build_installer.bat\` in this folder.
- Standalone app output: \`dist\\CoinOrderValidator\\CoinOrderValidator.exe\`
- Windows Setup installer output: \`dist_installer\\CoinOrderValidator_Setup_v1.0.0.exe\`
`;

const APP_INIT_PY = `"""Coin Order PDF to Excel Converter & Validator Package."""
__version__ = "1.0.0"
`;

const CONFIG_PY = `from dataclasses import dataclass, field
from decimal import Decimal
from pathlib import Path
import os


def default_app_data_dir() -> Path:
    base = Path(os.environ.get("LOCALAPPDATA", Path.home()))
    path = base / "CoinOrderValidator"
    path.mkdir(parents=True, exist_ok=True)
    return path


@dataclass
class AppConfig:
    output_root: Path = field(default_factory=lambda: Path.home() / "Documents" / "CoinOrderValidator_Output")
    photos_dir: Path = field(default_factory=lambda: Path.home() / "Documents" / "CoinOrderValidator_Output" / "Product_Photos")
    price_list_paths: list[Path] = field(default_factory=list)
    rounding_tolerance: Decimal = Decimal("0.02")
    fuzzy_match_threshold: float = 0.85
    allow_duplicate_processing: bool = False
    overwrite_existing: bool = False
    tesseract_cmd: str = r"C:\\Program Files\\Tesseract-OCR\\tesseract.exe"
    db_path: Path = field(default_factory=lambda: default_app_data_dir() / "history.db")

    @property
    def converted_orders_dir(self) -> Path:
        return self.output_root / "Converted_Orders"

    @property
    def validation_reports_dir(self) -> Path:
        return self.output_root / "Validation_Reports"

    @property
    def processing_logs_dir(self) -> Path:
        return self.output_root / "Processing_Logs"

    def ensure_directories(self) -> None:
        self.converted_orders_dir.mkdir(parents=True, exist_ok=True)
        self.validation_reports_dir.mkdir(parents=True, exist_ok=True)
        self.processing_logs_dir.mkdir(parents=True, exist_ok=True)
        self.photos_dir.mkdir(parents=True, exist_ok=True)
`;

const MODELS_PY = `from dataclasses import dataclass, field
from decimal import Decimal
from enum import Enum
from typing import Optional


class ValidationStatus(str, Enum):
    VERIFIED = "Verified"
    DISCREPANCY = "Discrepancy Found"
    MANUAL_REVIEW = "Requires Manual Review"
    UNMATCHED = "Unmatched Product"
    NOT_APPLICABLE = "N/A"


class PhotoStatus(str, Enum):
    VERIFIED = "Verified"
    UNCERTAIN = "Uncertain - Manual Review"
    MISSING = "Missing"
    MULTIPLE = "Multiple Photos"


@dataclass
class PriceListItem:
    style_code: str
    description: str
    additional_description: str = ""
    department: str = ""
    function: str = ""
    retail_price: Optional[Decimal] = None
    kit_qty: Optional[Decimal] = None
    reference_qty: Optional[Decimal] = None
    article_code: str = ""
    catalogue: str = ""
    catalogue_name: str = ""
    material: str = ""
    made_in: str = ""


@dataclass
class ExtractedPhoto:
    sku: str
    image_path: str
    filename: str
    source_pdf: str
    page_number: int
    bbox: tuple[float, float, float, float]
    image_hash: str
    status: PhotoStatus = PhotoStatus.VERIFIED
    notes: str = ""


@dataclass
class OrderLine:
    row_index: int
    source_pdf: str
    page_number: int
    department: str
    function: str
    sku: str
    description: str
    quantity: Optional[Decimal]
    uom: str
    unit_price: Optional[Decimal]
    line_total: Optional[Decimal]
    colour_info: str = ""
    discount: Optional[Decimal] = None
    vat: Optional[Decimal] = None
    extraction_uncertain: bool = False
    extraction_notes: str = ""
    primary_photo_path: Optional[str] = None
    photo_filenames: list[str] = field(default_factory=list)
    photo_status: PhotoStatus = PhotoStatus.MISSING


@dataclass
class SummaryLine:
    department: str
    function: str
    quantity: Decimal
    value: Decimal


@dataclass
class OrderDocument:
    source_pdf: str
    file_hash: str
    order_number: str = ""
    order_date: str = ""
    agent: str = ""
    customer_name: str = ""
    customer_code: str = ""
    destination_place: str = ""
    collection_name: str = ""
    stated_total_qty: Optional[Decimal] = None
    stated_total_value: Optional[Decimal] = None
    stated_discount: Optional[Decimal] = None
    stated_vat: Optional[Decimal] = None
    summary_breakdown: list[SummaryLine] = field(default_factory=list)
    lines: list[OrderLine] = field(default_factory=list)
    photos: list[ExtractedPhoto] = field(default_factory=list)
    used_ocr: bool = False
    extraction_warnings: list[str] = field(default_factory=list)


@dataclass
class LineValidationResult:
    source_pdf: str
    order_number: str
    line: OrderLine
    matched_item: Optional[PriceListItem]
    match_method: str
    match_confidence: float
    official_price: Optional[Decimal]
    price_difference: Optional[Decimal]
    expected_line_total: Optional[Decimal]
    arithmetic_expected_total: Optional[Decimal]
    arithmetic_error: Optional[Decimal]
    quantity_discrepancy: str
    has_price_discrepancy: bool = False
    has_quantity_discrepancy: bool = False
    has_calculation_error: bool = False
    is_unmatched: bool = False
    status: ValidationStatus = ValidationStatus.VERIFIED
    explanation: str = "OK"


@dataclass
class OrderValidationSummary:
    order: OrderDocument
    line_results: list[LineValidationResult] = field(default_factory=list)
    calculated_total_qty: Decimal = Decimal("0")
    calculated_total_value: Decimal = Decimal("0")
    qty_header_diff: Optional[Decimal] = None
    value_header_diff: Optional[Decimal] = None
    total_discrepancy_value: Decimal = Decimal("0")
    price_discrepancy_count: int = 0
    quantity_discrepancy_count: int = 0
    unmatched_count: int = 0
    calculation_error_count: int = 0
    manual_review_count: int = 0
    overall_status: ValidationStatus = ValidationStatus.VERIFIED
    order_level_errors: list[str] = field(default_factory=list)
`;

const DATABASE_PY = `import sqlite3
from datetime import datetime
from pathlib import Path
from typing import Optional


class HistoryDatabase:
    def __init__(self, db_path: Path):
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS processing_history (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    filename TEXT NOT NULL,
                    file_hash TEXT NOT NULL,
                    order_number TEXT,
                    processed_at TEXT NOT NULL,
                    conversion_status TEXT NOT NULL,
                    validation_status TEXT NOT NULL,
                    discrepancy_count INTEGER NOT NULL DEFAULT 0,
                    order_excel_path TEXT,
                    validation_report_path TEXT,
                    photo_library_path TEXT
                );
                CREATE TABLE IF NOT EXISTS photo_mappings (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    source_pdf TEXT NOT NULL,
                    sku TEXT NOT NULL,
                    image_filename TEXT NOT NULL,
                    image_path TEXT NOT NULL,
                    image_hash TEXT NOT NULL,
                    verification_status TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                """
            )

    def is_duplicate_file(self, file_hash: str) -> Optional[sqlite3.Row]:
        with self._connect() as conn:
            return conn.execute(
                "SELECT * FROM processing_history WHERE file_hash = ? ORDER BY id DESC LIMIT 1",
                (file_hash,),
            ).fetchone()

    def add_history_entry(
        self, filename: str, file_hash: str, order_number: str,
        conversion_status: str, validation_status: str, discrepancy_count: int,
        order_excel_path: str, validation_report_path: str, photo_library_path: str,
    ) -> int:
        with self._connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO processing_history (
                    filename, file_hash, order_number, processed_at,
                    conversion_status, validation_status, discrepancy_count,
                    order_excel_path, validation_report_path, photo_library_path
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    filename, file_hash, order_number,
                    datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                    conversion_status, validation_status, discrepancy_count,
                    order_excel_path, validation_report_path, photo_library_path,
                ),
            )
            return cur.lastrowid

    def get_history(self, limit: int = 500) -> list[dict]:
        with self._connect() as conn:
            rows = conn.execute("SELECT * FROM processing_history ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
            return [dict(r) for r in rows]

    def save_photo_mappings(self, mappings: list[tuple[str, str, str, str, str, str]]) -> None:
        now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        with self._connect() as conn:
            conn.executemany(
                """
                INSERT INTO photo_mappings (
                    source_pdf, sku, image_filename, image_path, image_hash, verification_status, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                [(a, b, c, d, e, f, now) for (a, b, c, d, e, f) in mappings],
            )
`;

const PRICE_LIST_PY = `from pathlib import Path
from typing import Optional
import re
import fitz
import pandas as pd
from app.models import PriceListItem
from app.pdf_extractor import normalize_sku, parse_decimal_safe


class OfficialPriceList:
    def __init__(self) -> None:
        self.by_sku: dict[str, PriceListItem] = {}
        self.by_article: dict[str, PriceListItem] = {}
        self.all_items: list[PriceListItem] = []
        self.loaded_files: list[str] = []

    def load_files(self, paths: list[Path]) -> None:
        self.by_sku.clear()
        self.by_article.clear()
        self.all_items.clear()
        self.loaded_files.clear()
        for path in paths:
            suffix = path.suffix.lower()
            if suffix in (".xlsx", ".xls", ".xlsm"):
                self._ingest_dataframe(pd.read_excel(path, dtype=str))
            elif suffix == ".csv":
                self._ingest_dataframe(pd.read_csv(path, dtype=str))
            elif suffix == ".pdf":
                self._load_pdf(path)
            else:
                raise ValueError(f"Unsupported price list format: {path.name}")
            self.loaded_files.append(str(path))

    def _ingest_dataframe(self, df: pd.DataFrame) -> None:
        col_map = {str(c).strip().lower(): c for c in df.columns}
        def get_col(*aliases: str) -> Optional[str]:
            for a in aliases:
                if a.lower() in col_map:
                    return col_map[a.lower()]
            return None
        c_sku = get_col("Style Code", "Product Code", "SKU", "Models", "Code")
        c_desc = get_col("Style Description", "Description", "Product Name")
        c_price = get_col("Retail Price", "Official Price", "Unit Price", "Price")
        c_kit = get_col("Kit Q.ty", "Kit Qty", "Pack Qty")
        c_qty = get_col("Quantity", "Ref Quantity", "Reference Qty")
        c_art = get_col("Article Code")
        if not c_sku or not c_price:
            raise ValueError("Price list file must contain Style Code/SKU and Retail Price/Price columns.")
        for _, row in df.iterrows():
            raw_sku = str(row.get(c_sku, "") or "").strip()
            if not raw_sku or raw_sku.lower() == "nan":
                continue
            sku = normalize_sku(raw_sku)
            desc = str(row.get(c_desc, "") or "").strip() if c_desc else ""
            item = PriceListItem(
                style_code=sku,
                description="" if desc.lower() == "nan" else desc,
                retail_price=parse_decimal_safe(str(row.get(c_price, "") or "")),
                kit_qty=parse_decimal_safe(str(row.get(c_kit, "") or "")) if c_kit else None,
                reference_qty=parse_decimal_safe(str(row.get(c_qty, "") or "")) if c_qty else None,
                article_code="" if not c_art or pd.isna(row.get(c_art)) else str(row.get(c_art)).strip(),
            )
            self.by_sku[sku] = item
            if item.article_code:
                self.by_article[item.article_code] = item
            self.all_items.append(item)

    def _load_pdf(self, path: Path) -> None:
        pdf = fitz.open(path)
        try:
            pattern = re.compile(r"([A-Z]\\s*\\d{6,8}-\\d{3,5})\\s+(.+?)\\s+(\\d[\\d.,]*\\.\\d{2})\\b")
            for page in pdf:
                for line in page.get_text("text").splitlines():
                    m = pattern.search(line)
                    if m:
                        sku = normalize_sku(m.group(1))
                        item = PriceListItem(style_code=sku, description=m.group(2).strip(), retail_price=parse_decimal_safe(m.group(3)))
                        self.by_sku[sku] = item
                        self.all_items.append(item)
        finally:
            pdf.close()
`;

const VALIDATOR_PY = `from decimal import Decimal, ROUND_HALF_UP
from difflib import SequenceMatcher
from typing import Optional
from app.models import (
    LineValidationResult, OrderDocument, OrderLine,
    OrderValidationSummary, PhotoStatus, PriceListItem, ValidationStatus,
)
from app.pdf_extractor import normalize_sku
from app.price_list_loader import OfficialPriceList


def q2(val: Decimal) -> Decimal:
    return val.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


class OrderValidator:
    def __init__(self, price_list: OfficialPriceList, rounding_tolerance: Decimal = Decimal("0.02"), fuzzy_threshold: float = 0.85):
        self.price_list = price_list
        self.tol = rounding_tolerance
        self.fuzzy_threshold = fuzzy_threshold

    def validate(self, order: OrderDocument) -> OrderValidationSummary:
        summary = OrderValidationSummary(order=order)
        calc_qty = Decimal("0")
        calc_val = Decimal("0")
        for line in order.lines:
            res = self._validate_line(order.order_number, line)
            summary.line_results.append(res)
            if line.quantity is not None:
                calc_qty += line.quantity
            if line.line_total is not None:
                calc_val += line.line_total
            if res.has_price_discrepancy:
                summary.price_discrepancy_count += 1
            if res.has_quantity_discrepancy:
                summary.quantity_discrepancy_count += 1
            if res.is_unmatched:
                summary.unmatched_count += 1
            if res.has_calculation_error:
                summary.calculation_error_count += 1
            if res.status == ValidationStatus.MANUAL_REVIEW:
                summary.manual_review_count += 1
            if res.price_difference is not None and line.quantity is not None and res.has_price_discrepancy:
                summary.total_discrepancy_value += abs(res.price_difference * line.quantity)
            elif res.arithmetic_error is not None and res.has_calculation_error:
                summary.total_discrepancy_value += abs(res.arithmetic_error)
        summary.calculated_total_qty = calc_qty
        summary.calculated_total_value = q2(calc_val)
        if order.stated_total_qty is not None:
            summary.qty_header_diff = calc_qty - order.stated_total_qty
            if abs(summary.qty_header_diff) > Decimal("0"):
                summary.order_level_errors.append(f"Order total quantity mismatch: Extracted sum {calc_qty} vs Document Total {order.stated_total_qty}")
        if order.stated_total_value is not None:
            summary.value_header_diff = q2(calc_val - order.stated_total_value)
            if abs(summary.value_header_diff) > self.tol:
                summary.order_level_errors.append(f"Order total value mismatch: Extracted sum {summary.calculated_total_value} vs Document Total {order.stated_total_value}")
                summary.total_discrepancy_value += abs(summary.value_header_diff)
        if summary.price_discrepancy_count or summary.quantity_discrepancy_count or summary.calculation_error_count or summary.unmatched_count or summary.order_level_errors:
            summary.overall_status = ValidationStatus.DISCREPANCY
        elif summary.manual_review_count:
            summary.overall_status = ValidationStatus.MANUAL_REVIEW
        else:
            summary.overall_status = ValidationStatus.VERIFIED
        return summary

    def _find_match(self, line: OrderLine) -> tuple[Optional[PriceListItem], str, float]:
        sku = normalize_sku(line.sku)
        if sku and sku in self.price_list.by_sku:
            return self.price_list.by_sku[sku], "Exact SKU", 1.0
        if sku and sku in self.price_list.by_article:
            return self.price_list.by_article[sku], "Article Code", 1.0
        best_item, best_ratio = None, 0.0
        if line.description:
            target = line.description.upper().strip()
            for item in self.price_list.all_items:
                ratio = SequenceMatcher(None, target, item.description.upper().strip()).ratio()
                if ratio > best_ratio:
                    best_ratio, best_item = ratio, item
            if best_item and best_ratio >= self.fuzzy_threshold:
                return best_item, "Fuzzy Description", best_ratio
        return None, "Unmatched", 0.0

    def _validate_line(self, order_number: str, line: OrderLine) -> LineValidationResult:
        matched, method, conf = self._find_match(line)
        issues, qty_issues = [], []
        is_unmatched = matched is None
        if is_unmatched:
            issues.append("Product SKU not found in official price list")
        elif method == "Fuzzy Description":
            issues.append(f"SKU not found; matched tentatively by description ({conf:.0%}) - manual confirmation required")
        official_price = matched.retail_price if matched else None
        price_diff = expected_line_total = arith_expected = arith_err = None
        has_price_disc = has_qty_disc = has_calc_err = False
        if official_price is not None and line.unit_price is not None:
            price_diff = q2(line.unit_price - official_price)
            if abs(price_diff) > self.tol:
                has_price_disc = True
                issues.append(f"Unit price {line.unit_price} differs by {price_diff} from official price {official_price}")
        if official_price is not None and line.quantity is not None:
            expected_line_total = q2(official_price * line.quantity)
        if line.quantity is not None and line.unit_price is not None:
            arith_expected = q2(line.quantity * line.unit_price)
            if line.line_total is not None:
                arith_err = q2(line.line_total - arith_expected)
                if abs(arith_err) > self.tol:
                    has_calc_err = True
                    issues.append(f"Line arithmetic error: {line.quantity} x {line.unit_price} = {arith_expected}, PDF states {line.line_total}")
        else:
            has_calc_err = True
            issues.append("Missing quantity or unit price for line calculation")
        if line.quantity is None or line.quantity <= 0:
            has_qty_disc = True
            qty_issues.append("Missing or non-positive ordered quantity")
        elif matched is not None:
            if matched.kit_qty and matched.kit_qty > 0 and line.quantity % matched.kit_qty != 0:
                has_qty_disc = True
                qty_issues.append(f"Ordered qty {line.quantity} is not a multiple of Kit Q.ty ({matched.kit_qty})")
            if matched.reference_qty is not None and line.quantity != matched.reference_qty:
                has_qty_disc = True
                qty_issues.append(f"Ordered qty ({line.quantity}) differs from catalog Reference Qty ({matched.reference_qty})")
        issues.extend(qty_issues)
        if line.extraction_uncertain:
            issues.append(f"Extraction uncertain: {line.extraction_notes}")
        if line.photo_status in (PhotoStatus.MISSING, PhotoStatus.UNCERTAIN):
            issues.append(f"Photo status: {line.photo_status.value}")
        if is_unmatched:
            status = ValidationStatus.UNMATCHED
        elif has_price_disc or has_qty_disc or has_calc_err:
            status = ValidationStatus.DISCREPANCY
        elif method == "Fuzzy Description" or line.extraction_uncertain or line.photo_status == PhotoStatus.UNCERTAIN:
            status = ValidationStatus.MANUAL_REVIEW
        else:
            status = ValidationStatus.VERIFIED
        return LineValidationResult(
            source_pdf=line.source_pdf, order_number=order_number, line=line, matched_item=matched,
            match_method=method, match_confidence=conf, official_price=official_price, price_difference=price_diff,
            expected_line_total=expected_line_total, arithmetic_expected_total=arith_expected, arithmetic_error=arith_err,
            quantity_discrepancy="; ".join(qty_issues) if qty_issues else "None",
            has_price_discrepancy=has_price_disc, has_quantity_discrepancy=has_qty_disc,
            has_calculation_error=has_calc_err, is_unmatched=is_unmatched, status=status,
            explanation="; ".join(issues) if issues else "Verified",
        )
`;

export async function downloadWindowsBuildKitZip(): Promise<void> {
  const zip = new JSZip();
  zip.file('README.md', README_MD);
  zip.file('requirements.txt', REQUIREMENTS_TXT);
  zip.file('build_installer.bat', BUILD_BAT);
  zip.file('build_exe.spec', BUILD_SPEC);
  zip.file('installer.iss', INSTALLER_ISS);
  zip.file('main.py', MAIN_PY);

  const appDir = zip.folder('app');
  appDir?.file('__init__.py', APP_INIT_PY);
  appDir?.file('config.py', CONFIG_PY);
  appDir?.file('models.py', MODELS_PY);
  appDir?.file('database.py', DATABASE_PY);
  appDir?.file('pdf_extractor.py', PDF_EXTRACTOR_PY);
  appDir?.file('price_list_loader.py', PRICE_LIST_PY);
  appDir?.file('validator.py', VALIDATOR_PY);
  appDir?.file('excel_exporter.py', EXCEL_EXPORTER_PY);
  appDir?.file('pipeline.py', PIPELINE_PY);

  const uiDir = appDir?.folder('ui');
  uiDir?.file('__init__.py', '"""PySide6 UI Package."""\n');
  uiDir?.file('workers.py', WORKERS_PY);
  uiDir?.file('review_dialog.py', REVIEW_DIALOG_PY);
  uiDir?.file('main_window.py', MAIN_WINDOW_PY);

  const blob = await zip.generateAsync({ type: 'blob' });
  triggerBlobDownload(blob, 'CoinOrderValidator_Windows_Build_Kit.zip');
}
