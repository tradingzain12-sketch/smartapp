import type {
  BusinessCategory,
  Product,
  StoreConfig,
  UdharRecord,
} from '../types';
import {
  evaluateProductStatus,
  getCategoryMeta,
  PHARMACY_COSMETIC_FORMS,
  resolveProductDepartment,
} from './inventoryIntelligence';
import { calculateEan13CheckDigit } from './barcodeGenerator';

export type ExcelCellValue = string | number | boolean | Date | null | undefined;
export type ExcelRow = ExcelCellValue[];

export interface ParsedExcelSheet {
  name: string;
  rows: ExcelRow[];
}

export interface ParsedWorkbook {
  fileName: string;
  fileType: 'xlsx' | 'csv' | 'xls_text';
  sheets: ParsedExcelSheet[];
}

export type ProductMappingField =
  | 'brandName'
  | 'genericName'
  | 'dosageForm'
  | 'department'
  | 'manufacturer'
  | 'ean13'
  | 'batchNumber'
  | 'expiryDate'
  | 'boxesOnHand'
  | 'totalUnitsOnHand'
  | 'stripsPerBox'
  | 'tabsPerStrip'
  | 'buyPrice'
  | 'retailPrice';

export type ProductColumnMapping = Partial<Record<ProductMappingField, number>>;

export type UdharMappingField =
  | 'customerName'
  | 'customerPhone'
  | 'totalAmount'
  | 'paidAmount'
  | 'balanceAmount'
  | 'itemsSummary'
  | 'notes'
  | 'invoiceNumber';

export type UdharColumnMapping = Partial<Record<UdharMappingField, number>>;

export interface ProductMigrationRow {
  rowNumber: number;
  action: 'create' | 'update';
  existingProductId?: string;
  productInput: Omit<Product, 'id' | 'ownerId' | 'storeId'>;
  mergedUpdate?: {
    id: string;
    boxesOnHand: number;
    totalUnitsOnHand: number;
    status: Product['status'];
    buyPrice: number;
    retailPrice: number;
    batchNumber: string;
    expiryDate: string;
    department?: string;
    ean13: string;
  };
}

export interface ProductMigrationPreview {
  validRows: ProductMigrationRow[];
  createCount: number;
  updateCount: number;
  skippedRows: Array<{ rowNumber: number; reason: string }>;
}

export interface UdharMigrationDraft {
  rowNumber: number;
  customerName: string;
  customerPhone: string;
  invoiceNumber: string;
  itemsSummary: string;
  totalAmount: number;
  paidAmount: number;
  balanceAmount: number;
  notes: string;
}

export interface UdharMigrationPreview {
  validRows: UdharMigrationDraft[];
  skippedRows: Array<{ rowNumber: number; reason: string }>;
}

export const PRODUCT_MAPPING_FIELDS: Array<{
  key: ProductMappingField;
  label: string;
  required?: boolean;
}> = [
  { key: 'brandName', label: 'Product / Medicine Name *', required: true },
  { key: 'retailPrice', label: 'Sale / Retail Price (MRP)' },
  { key: 'buyPrice', label: 'Purchase / Cost Price (Optional)' },
  { key: 'boxesOnHand', label: 'Stock Boxes / Packs Qty' },
  { key: 'totalUnitsOnHand', label: 'Total Loose Units / Tabs' },
  { key: 'stripsPerBox', label: 'Strips per Box' },
  { key: 'tabsPerStrip', label: 'Tabs / Units per Strip' },
  { key: 'expiryDate', label: 'Expiry Date (MM/YYYY)' },
  { key: 'batchNumber', label: 'Batch / Lot No' },
  { key: 'ean13', label: 'Barcode / EAN-13 / SKU' },
  { key: 'genericName', label: 'Generic / Formula / Salt' },
  { key: 'dosageForm', label: 'Form / Packing (Tab, Syrup, Cream)' },
  { key: 'department', label: 'Department (Medicines / Cosmetics)' },
  { key: 'manufacturer', label: 'Company / Manufacturer' },
];

export const UDHAR_MAPPING_FIELDS: Array<{
  key: UdharMappingField;
  label: string;
  required?: boolean;
}> = [
  { key: 'customerName', label: 'Customer Name *', required: true },
  { key: 'balanceAmount', label: 'Remaining Due / Balance (Baqi)' },
  { key: 'totalAmount', label: 'Total Bill Amount' },
  { key: 'paidAmount', label: 'Paid / Jama Amount' },
  { key: 'customerPhone', label: 'Phone / WhatsApp Number' },
  { key: 'itemsSummary', label: 'Items / Khata Details' },
  { key: 'invoiceNumber', label: 'Old Invoice / Slip No' },
  { key: 'notes', label: 'Notes / Remarks' },
];

const PRODUCT_HEADER_ALIASES: Record<ProductMappingField, string[]> = {
  brandName: [
    'brandname',
    'brand',
    'productname',
    'product',
    'medicinename',
    'medicine',
    'itemname',
    'item',
    'drugname',
    'drug',
    'particulars',
    'description',
    'name',
    'title',
  ],
  genericName: [
    'genericname',
    'generic',
    'formula',
    'salt',
    'composition',
    'ingredient',
    'ingredients',
    'subheading',
    'subtitle',
  ],
  dosageForm: [
    'dosageform',
    'dosage',
    'form',
    'packtype',
    'packing',
    'type',
    'category',
    'unittype',
  ],
  department: ['department', 'dept', 'section', 'session', 'division'],
  manufacturer: [
    'manufacturer',
    'company',
    'mfg',
    'supplier',
    'vendor',
    'distributor',
    'make',
  ],
  ean13: [
    'ean13',
    'ean',
    'barcode',
    'upc',
    'gtin',
    'sku',
    'itemcode',
    'productcode',
    'code',
    'scancode',
  ],
  batchNumber: ['batchnumber', 'batchno', 'batch', 'lotnumber', 'lotno', 'lot'],
  expiryDate: [
    'expirydate',
    'expiry',
    'expdate',
    'expdt',
    'exp',
    'validupto',
    'bestbefore',
  ],
  boxesOnHand: [
    'boxesonhand',
    'boxes',
    'box',
    'qty',
    'quantity',
    'stock',
    'closingstock',
    'closing',
    'balanceqty',
    'packs',
    'pack',
    'onhand',
  ],
  totalUnitsOnHand: [
    'totalunitsonhand',
    'totalunits',
    'totaltabs',
    'units',
    'looseunits',
    'loose',
    'pcs',
    'pieces',
    'tabs',
  ],
  stripsPerBox: ['stripsperbox', 'stripsbox', 'packsperbox', 'strips'],
  tabsPerStrip: [
    'tabsperstrip',
    'tabsstrip',
    'unitsperstrip',
    'pcsperpack',
    'packsize',
    'unitsperpack',
  ],
  buyPrice: [
    'buyprice',
    'costprice',
    'purchaseprice',
    'purchase',
    'cost',
    'buy',
    'buyrate',
    'tp',
    'tradeprice',
    'netrate',
    'wholesale',
  ],
  retailPrice: [
    'retailprice',
    'mrp',
    'saleprice',
    'sellingprice',
    'retail',
    'sale',
    'price',
    'rate',
    'unitprice',
    'boxprice',
  ],
};

const UDHAR_HEADER_ALIASES: Record<UdharMappingField, string[]> = {
  customerName: [
    'customername',
    'customer',
    'clientname',
    'client',
    'partyname',
    'party',
    'accountname',
    'person',
    'name',
  ],
  customerPhone: ['customerphone', 'phone', 'mobile', 'cell', 'whatsapp', 'contact', 'tel'],
  totalAmount: ['totalamount', 'totalbill', 'total', 'billamount', 'debit', 'udhar'],
  paidAmount: ['paidamount', 'paid', 'received', 'jama', 'advance', 'cashreceived'],
  balanceAmount: [
    'balanceamount',
    'balance',
    'remaining',
    'baqi',
    'due',
    'dues',
    'pending',
    'netdue',
    'receivable',
    'amount',
  ],
  itemsSummary: ['itemssummary', 'items', 'details', 'particulars', 'description', 'memo'],
  notes: ['notes', 'note', 'remarks', 'remark', 'comment'],
  invoiceNumber: ['invoicenumber', 'invoice', 'billno', 'invno', 'slipno', 'voucher'],
};

function normalizeHeaderToken(value: ExcelCellValue): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function cellToString(value: ExcelCellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const mm = String(value.getMonth() + 1).padStart(2, '0');
    const yyyy = value.getFullYear();
    return `${mm}/${yyyy}`;
  }
  return String(value).trim();
}

export function parseNumericCell(value: ExcelCellValue): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }
  const str = String(value ?? '').trim();
  if (!str) return 0;
  const withoutCommas = str.replace(/,/g, '');
  const match = withoutCommas.match(/-?\d+(?:\.\d+)?/);
  if (!match) return 0;
  const parsed = Number(match[0]);
  return Number.isFinite(parsed) ? parsed : 0;
}

const MONTH_NAMES: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

export function normalizeExcelExpiryDate(
  value: ExcelCellValue,
  fallbackExpiry = '12/2027',
): string {
  if (value === null || value === undefined) return fallbackExpiry;

  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const mm = String(value.getMonth() + 1).padStart(2, '0');
    return `${mm}/${value.getFullYear()}`.slice(0, 20);
  }

  // Excel serial date (between 20000 (~1954) and 90000 (~2146))
  if (typeof value === 'number' && Number.isFinite(value) && value >= 20000 && value <= 90000) {
    const utcMs = Math.round((value - 25569) * 86400 * 1000);
    const dt = new Date(utcMs);
    if (!Number.isNaN(dt.getTime())) {
      const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
      return `${mm}/${dt.getUTCFullYear()}`.slice(0, 20);
    }
  }

  const raw = String(value).trim();
  if (!raw) return fallbackExpiry;
  if (/^n\/?a$/i.test(raw) || /^none$/i.test(raw)) return 'N/A';

  // MM/YYYY or M-YYYY
  const mmYyyy = raw.match(/^(\d{1,2})[/-](\d{4})$/);
  if (mmYyyy) {
    const m = Math.min(12, Math.max(1, Number(mmYyyy[1])));
    return `${String(m).padStart(2, '0')}/${mmYyyy[2]}`;
  }

  // MM/YY or MM-YY
  const mmYy = raw.match(/^(\d{1,2})[/-](\d{2})$/);
  if (mmYy) {
    const m = Math.min(12, Math.max(1, Number(mmYy[1])));
    return `${String(m).padStart(2, '0')}/20${mmYy[2]}`;
  }

  // YYYY-MM-DD or YYYY/MM/DD
  const isoYmd = raw.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  if (isoYmd) {
    const m = Math.min(12, Math.max(1, Number(isoYmd[2])));
    return `${String(m).padStart(2, '0')}/${isoYmd[1]}`;
  }

  // DD-MM-YYYY or DD/MM/YYYY
  const dmy = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    const first = Number(dmy[1]);
    const second = Number(dmy[2]);
    const month = second <= 12 ? second : first <= 12 ? first : 12;
    return `${String(month).padStart(2, '0')}/${dmy[3]}`;
  }

  // YYYY-MM
  const ym = raw.match(/^(\d{4})[/-](\d{1,2})$/);
  if (ym) {
    const m = Math.min(12, Math.max(1, Number(ym[2])));
    return `${String(m).padStart(2, '0')}/${ym[1]}`;
  }

  // Mon-YYYY or Month YY (e.g. Aug-2027, Dec 28)
  const monYear = raw.match(/^([a-zA-Z]+)[-\s,/]+(\d{2,4})$/);
  if (monYear) {
    const mNum = MONTH_NAMES[monYear[1].toLowerCase()];
    if (mNum) {
      const yNum = monYear[2].length === 2 ? `20${monYear[2]}` : monYear[2];
      return `${String(mNum).padStart(2, '0')}/${yNum}`;
    }
  }

  return (raw.length >= 3 ? raw : fallbackExpiry).slice(0, 20);
}

/**
 * RFC-4180 compliant CSV / TSV / semicolon-delimited parser.
 */
export function parseDelimitedText(text: string): ExcelRow[] {
  const cleanText = text.replace(/^\uFEFF/, '');
  const firstLine = cleanText.split(/\r?\n/, 1)[0] || '';
  const tabCount = (firstLine.match(/\t/g) || []).length;
  const semiCount = (firstLine.match(/;/g) || []).length;
  const commaCount = (firstLine.match(/,/g) || []).length;

  let delimiter = ',';
  if (tabCount > commaCount && tabCount >= semiCount) delimiter = '\t';
  else if (semiCount > commaCount) delimiter = ';';

  const rows: ExcelRow[] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i += 1) {
    const ch = cleanText[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleanText[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (cleanText[i + 1] === '\n') i += 1;
      row.push(field.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field !== '' || row.length > 0) {
    row.push(field.trim());
    if (row.some((c) => c !== '')) rows.push(row);
  }

  return rows;
}

/**
 * Parses HTML <table> or SpreadsheetML XML (.xls exports from legacy billing software).
 */
export function parseLegacyTextSpreadsheet(rawText: string): ParsedExcelSheet[] | null {
  const trimmed = rawText.trim();
  const lower = trimmed.toLowerCase();

  if (lower.includes('<table') && lower.includes('<tr')) {
    if (typeof DOMParser !== 'undefined') {
      const doc = new DOMParser().parseFromString(trimmed, 'text/html');
      const tables = Array.from(doc.querySelectorAll('table'));
      if (tables.length > 0) {
        return tables.map((tbl, idx) => {
          const rows: ExcelRow[] = Array.from(tbl.querySelectorAll('tr'))
            .map((tr) =>
              Array.from(tr.querySelectorAll('th,td')).map((cell) =>
                (cell.textContent || '').replace(/\s+/g, ' ').trim(),
              ),
            )
            .filter((r) => r.some((c) => c !== ''));
          return { name: `Sheet ${idx + 1}`, rows };
        });
      }
    }
    const rowMatches = trimmed.match(/<tr[\s\S]*?<\/tr>/gi) || [];
    const rows: ExcelRow[] = rowMatches
      .map((trHtml) => {
        const cellMatches = trHtml.match(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi) || [];
        return cellMatches.map((c) =>
          c
            .replace(/<[^>]+>/g, ' ')
            .replace(/&nbsp;/gi, ' ')
            .replace(/&amp;/gi, '&')
            .replace(/\s+/g, ' ')
            .trim(),
        );
      })
      .filter((r) => r.some((c) => c !== ''));
    return rows.length > 0 ? [{ name: 'Sheet 1', rows }] : null;
  }

  if (lower.includes('<worksheet') || lower.includes('<ss:worksheet') || lower.includes('<row>')) {
    if (typeof DOMParser !== 'undefined') {
      const doc = new DOMParser().parseFromString(trimmed, 'application/xml');
      const worksheets = Array.from(doc.getElementsByTagName('Worksheet'));
      if (worksheets.length > 0) {
        return worksheets.map((ws, idx) => {
          const sheetName =
            ws.getAttribute('ss:Name') || ws.getAttribute('Name') || `Sheet ${idx + 1}`;
          const rowEls = Array.from(ws.getElementsByTagName('Row'));
          const rows: ExcelRow[] = rowEls
            .map((rEl) => {
              const cells: string[] = [];
              const cellEls = Array.from(rEl.getElementsByTagName('Cell'));
              for (const cEl of cellEls) {
                const idxAttr = cEl.getAttribute('ss:Index') || cEl.getAttribute('Index');
                if (idxAttr) {
                  const targetIdx = Math.max(0, Number(idxAttr) - 1);
                  while (cells.length < targetIdx) cells.push('');
                }
                const dataEl = cEl.getElementsByTagName('Data')[0];
                cells.push((dataEl?.textContent ?? cEl.textContent ?? '').trim());
              }
              return cells;
            })
            .filter((r) => r.some((c) => c !== ''));
          return { name: sheetName, rows };
        });
      }
    }
  }

  return null;
}

export async function parseSpreadsheetFile(file: File): Promise<ParsedWorkbook> {
  const fileName = file.name || 'pharmacy-sheet';
  const ext = fileName.split('.').pop()?.toLowerCase() || '';

  if (ext === 'csv' || ext === 'tsv' || ext === 'txt') {
    const text = await file.text();
    const rows = parseDelimitedText(text);
    return {
      fileName,
      fileType: 'csv',
      sheets: [{ name: 'CSV Sheet', rows }],
    };
  }

  if (ext === 'xls') {
    const buffer = await file.slice(0, 8).arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const isOle2 =
      bytes.length >= 4 &&
      bytes[0] === 0xd0 &&
      bytes[1] === 0xcf &&
      bytes[2] === 0x11 &&
      bytes[3] === 0xe0;

    if (!isOle2) {
      const text = await file.text();
      const parsedLegacy = parseLegacyTextSpreadsheet(text);
      if (parsedLegacy && parsedLegacy.some((s) => s.rows.length > 0)) {
        return {
          fileName,
          fileType: 'xls_text',
          sheets: parsedLegacy,
        };
      }
      const csvRows = parseDelimitedText(text);
      if (csvRows.length > 1) {
        return {
          fileName,
          fileType: 'csv',
          sheets: [{ name: 'Sheet 1', rows: csvRows }],
        };
      }
    }

    throw new Error(
      'Purani binary .xls file directly nahi parhi ja sakti. Excel mein isay "Save As -> .xlsx" ya ".csv" kar ke upload karein.',
    );
  }

  // Modern .xlsx / .xlsm via dynamic browser bundle
  const mod = await import('read-excel-file/browser');
  const readXlsxFile = mod.default;
  const rawSheets = await readXlsxFile(file);
  const sheets: ParsedExcelSheet[] = rawSheets
    .map((s) => ({
      name: s.sheet || 'Sheet',
      rows: (s.data || []).filter((r) => r.some((cell) => cell !== null && String(cell).trim() !== '')),
    }))
    .filter((s) => s.rows.length > 0);

  if (sheets.length === 0) {
    throw new Error('Is Excel file mein koi data rows nahi mili. Please sheet check karein.');
  }

  return {
    fileName,
    fileType: 'xlsx',
    sheets,
  };
}

/**
 * Finds the true column-header row (skips store title / print-date banner rows at top).
 */
export function detectHeaderRowIndex(rows: ExcelRow[]): number {
  if (rows.length === 0) return 0;

  const allKeywords = new Set<string>([
    ...Object.values(PRODUCT_HEADER_ALIASES).flat(),
    ...Object.values(UDHAR_HEADER_ALIASES).flat(),
  ]);

  let bestIdx = 0;
  let bestScore = -1;
  const limit = Math.min(rows.length, 10);

  for (let i = 0; i < limit; i += 1) {
    const row = rows[i];
    if (!row || row.length === 0) continue;
    let score = 0;
    let nonEmpty = 0;
    for (const cell of row) {
      const norm = normalizeHeaderToken(cell);
      if (!norm) continue;
      nonEmpty += 1;
      if (allKeywords.has(norm)) {
        score += 3;
      } else {
        for (const kw of allKeywords) {
          if (kw.length >= 4 && norm.includes(kw)) {
            score += 1;
            break;
          }
        }
      }
    }
    if (nonEmpty >= 2 && score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  return bestIdx;
}

export function detectSheetTargetMode(headers: string[]): 'products' | 'udhar' {
  let prodHits = 0;
  let udharHits = 0;
  const prodSet = new Set(Object.values(PRODUCT_HEADER_ALIASES).flat());
  const udharSet = new Set(Object.values(UDHAR_HEADER_ALIASES).flat());

  for (const h of headers) {
    const token = normalizeHeaderToken(h);
    if (!token) continue;
    if (prodSet.has(token)) prodHits += 1;
    if (udharSet.has(token)) udharHits += 1;
  }

  const hasCustomer = headers.some((h) => {
    const t = normalizeHeaderToken(h);
    return t.includes('customer') || t.includes('client') || t.includes('party') || t.includes('udhar') || t.includes('baqi');
  });

  if (hasCustomer && udharHits >= prodHits) return 'udhar';
  return 'products';
}

function autoMapColumns<F extends string>(
  headers: string[],
  aliases: Record<F, string[]>,
): Partial<Record<F, number>> {
  const result: Partial<Record<F, number>> = {};
  const usedCols = new Set<number>();
  const normalizedHeaders = headers.map((h) => normalizeHeaderToken(h));

  // Pass 1: exact alias matches (ordered by field specificity)
  (Object.keys(aliases) as F[]).forEach((field) => {
    const list = aliases[field];
    for (const alias of list) {
      const colIdx = normalizedHeaders.findIndex(
        (h, idx) => !usedCols.has(idx) && h === alias,
      );
      if (colIdx !== -1) {
        result[field] = colIdx;
        usedCols.add(colIdx);
        return;
      }
    }
  });

  // Pass 2: substring fallback for long descriptive headers
  (Object.keys(aliases) as F[]).forEach((field) => {
    if (result[field] !== undefined) return;
    const list = aliases[field];
    for (const alias of list) {
      if (alias.length < 4) continue;
      const colIdx = normalizedHeaders.findIndex(
        (h, idx) => !usedCols.has(idx) && h.includes(alias),
      );
      if (colIdx !== -1) {
        result[field] = colIdx;
        usedCols.add(colIdx);
        return;
      }
    }
  });

  return result;
}

export function autoMapProductColumns(headers: string[]): ProductColumnMapping {
  return autoMapColumns<ProductMappingField>(headers, PRODUCT_HEADER_ALIASES);
}

export function autoMapUdharColumns(headers: string[]): UdharColumnMapping {
  return autoMapColumns<UdharMappingField>(headers, UDHAR_HEADER_ALIASES);
}

function inferUnitLabelsForForm(
  form: string,
  category: BusinessCategory,
): { unitLabel: string; singleUnitName: string } {
  const lower = form.toLowerCase();
  if (lower.includes('cap')) return { unitLabel: 'Caps', singleUnitName: 'Cap' };
  if (lower.includes('tab')) return { unitLabel: 'Tabs', singleUnitName: 'Tab' };
  if (
    lower.includes('syrup') ||
    lower.includes('suspension') ||
    lower.includes('drop') ||
    lower.includes('serum') ||
    lower.includes('bottle') ||
    lower.includes('perfume') ||
    lower.includes('cleanser') ||
    lower.includes('face wash') ||
    lower.includes('beverage')
  ) {
    return { unitLabel: 'Bottles', singleUnitName: 'Bottle' };
  }
  if (lower.includes('inj') || lower.includes('vial')) {
    return { unitLabel: 'Vials', singleUnitName: 'Vial' };
  }
  if (lower.includes('cream') || lower.includes('ointment') || lower.includes('tube') || lower.includes('lotion') || lower.includes('sunblock')) {
    return { unitLabel: 'Tubes', singleUnitName: 'Tube' };
  }
  if (lower.includes('sachet')) return { unitLabel: 'Sachets', singleUnitName: 'Sachet' };
  const meta = getCategoryMeta(category);
  return {
    unitLabel: meta.unitLabel || 'Pcs',
    singleUnitName: meta.singleUnitName || 'Pc',
  };
}

function generateDeterministicExcelBarcode(rowNumber: number, seedPrefix: string): string {
  const digitsSeed = seedPrefix.replace(/\D/g, '').slice(-4).padStart(4, '1');
  const rowPad = String(rowNumber).padStart(5, '0').slice(-5);
  const base12 = `200${digitsSeed}${rowPad}`;
  return `${base12}${calculateEan13CheckDigit(base12)}`;
}

export function buildProductMigrationPreview(params: {
  rows: ExcelRow[];
  headerRowIndex: number;
  mapping: ProductColumnMapping;
  existingProducts: Product[];
  businessCategory: BusinessCategory;
  mergeDuplicates: boolean;
  defaultDepartment?: 'Medicines' | 'Cosmetics';
}): ProductMigrationPreview {
  const {
    rows,
    headerRowIndex,
    mapping,
    existingProducts,
    businessCategory,
    mergeDuplicates,
    defaultDepartment,
  } = params;

  const categoryMeta = getCategoryMeta(businessCategory);
  const isPharmacy = businessCategory === 'Pharmacy';

  const existingByEan = new Map<string, Product>();
  const existingByName = new Map<string, Product>();
  for (const p of existingProducts) {
    const cleanEan = p.ean13.trim().toLowerCase();
    if (cleanEan) existingByEan.set(cleanEan, p);
    const cleanName = p.brandName.trim().toLowerCase();
    if (cleanName) existingByName.set(cleanName, p);
  }

  // Also track newly staged SKUs inside the uploaded sheet to avoid creating duplicates
  const seenNamesInFile = new Map<string, ProductMigrationRow>();
  const seenEansInFile = new Map<string, ProductMigrationRow>();
  const uniquePrefix = String(Date.now()).slice(-4);

  const validRows: ProductMigrationRow[] = [];
  const skippedRows: Array<{ rowNumber: number; reason: string }> = [];
  let createCount = 0;
  let updateCount = 0;

  for (let i = headerRowIndex + 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (!row || row.every((c) => cellToString(c) === '')) continue;
    const rowNumber = i + 1;

    const rawBrand =
      mapping.brandName !== undefined ? cellToString(row[mapping.brandName]) : '';
    if (!rawBrand) {
      skippedRows.push({ rowNumber, reason: 'Missing Product / Medicine Name' });
      continue;
    }

    const brandName = rawBrand.slice(0, 120);
    const genericName =
      (mapping.genericName !== undefined
        ? cellToString(row[mapping.genericName])
        : '') || 'Standard';
    const rawForm =
      mapping.dosageForm !== undefined ? cellToString(row[mapping.dosageForm]) : '';
    const dosageForm = (rawForm || categoryMeta.defaultForm).slice(0, 60);
    const rawDept =
      mapping.department !== undefined ? cellToString(row[mapping.department]) : '';
    const manufacturer =
      ((mapping.manufacturer !== undefined
        ? cellToString(row[mapping.manufacturer])
        : '') || 'Supplier').slice(0, 80);
    const rawEan =
      mapping.ean13 !== undefined ? cellToString(row[mapping.ean13]) : '';
    const ean13 = (rawEan || generateDeterministicExcelBarcode(rowNumber, uniquePrefix)).slice(0, 32);
    const batchNumber =
      ((mapping.batchNumber !== undefined
        ? cellToString(row[mapping.batchNumber])
        : '') || 'EXCEL-01').slice(0, 40);
    const expiryDate = normalizeExcelExpiryDate(
      mapping.expiryDate !== undefined ? row[mapping.expiryDate] : undefined,
      categoryMeta.defaultExpiry || '12/2027',
    );

    const stripsPerBox = Math.max(
      1,
      Math.round(
        mapping.stripsPerBox !== undefined
          ? parseNumericCell(row[mapping.stripsPerBox]) || (isPharmacy ? 3 : 1)
          : isPharmacy && !PHARMACY_COSMETIC_FORMS.some((f) => f.toLowerCase() === dosageForm.toLowerCase())
            ? 3
            : 1,
      ),
    );
    const tabsPerStrip = Math.max(
      1,
      Math.round(
        mapping.tabsPerStrip !== undefined
          ? parseNumericCell(row[mapping.tabsPerStrip]) || (isPharmacy ? 10 : 1)
          : isPharmacy && !PHARMACY_COSMETIC_FORMS.some((f) => f.toLowerCase() === dosageForm.toLowerCase())
            ? 10
            : 1,
      ),
    );
    const unitsPerBox = Math.max(1, stripsPerBox * tabsPerStrip);

    const rawBoxes =
      mapping.boxesOnHand !== undefined ? parseNumericCell(row[mapping.boxesOnHand]) : 0;
    const rawTotalUnits =
      mapping.totalUnitsOnHand !== undefined
        ? parseNumericCell(row[mapping.totalUnitsOnHand])
        : 0;

    let boxesOnHand = Math.max(0, Math.round(rawBoxes));
    let totalUnitsOnHand = Math.max(0, Math.round(rawTotalUnits));

    if (totalUnitsOnHand <= 0 && boxesOnHand > 0) {
      totalUnitsOnHand = boxesOnHand * unitsPerBox;
    } else if (boxesOnHand <= 0 && totalUnitsOnHand > 0) {
      boxesOnHand = Math.floor(totalUnitsOnHand / unitsPerBox);
    }

    const buyPrice = Math.max(
      0,
      mapping.buyPrice !== undefined ? parseNumericCell(row[mapping.buyPrice]) : 0,
    );
    const retailPrice = Math.max(
      0,
      mapping.retailPrice !== undefined ? parseNumericCell(row[mapping.retailPrice]) : 0,
    );

    const inferredDept = isPharmacy
      ? rawDept.toLowerCase().includes('cosmetic')
        ? 'Cosmetics'
        : rawDept.toLowerCase().includes('med')
          ? 'Medicines'
          : resolveProductDepartment(
              { department: defaultDepartment, dosageForm, brandName, genericName },
              'Pharmacy',
            )
      : businessCategory === 'Cosmetics'
        ? 'Cosmetics'
        : undefined;

    const { unitLabel, singleUnitName } = inferUnitLabelsForForm(dosageForm, businessCategory);
    const status = evaluateProductStatus({
      expiryDate,
      boxesOnHand,
      totalUnitsOnHand,
      status: 'ok',
    });

    const productInput: Omit<Product, 'id' | 'ownerId' | 'storeId'> = {
      brandName,
      genericName: genericName.slice(0, 120),
      dosageForm,
      ...(inferredDept ? { department: inferredDept } : {}),
      manufacturer,
      ean13,
      batchNumber,
      expiryDate,
      status,
      boxesOnHand,
      stripsPerBox,
      tabsPerStrip,
      totalUnitsOnHand,
      unitLabel,
      singleUnitName,
      buyPrice,
      retailPrice,
    };

    const nameKey = brandName.toLowerCase();
    const eanKey = rawEan.trim().toLowerCase();
    const existingMatch =
      (eanKey ? existingByEan.get(eanKey) : undefined) || existingByName.get(nameKey);

    if (mergeDuplicates && existingMatch) {
      const exPkgUnits = Math.max(1, existingMatch.stripsPerBox * existingMatch.tabsPerStrip);
      const nextUnits = existingMatch.totalUnitsOnHand + totalUnitsOnHand;
      const nextBoxes = Math.max(0, Math.floor(nextUnits / exPkgUnits));
      const nextExpiry = expiryDate || existingMatch.expiryDate;
      const nextStatus = evaluateProductStatus({
        expiryDate: nextExpiry,
        boxesOnHand: nextBoxes,
        totalUnitsOnHand: nextUnits,
        status: 'ok',
      });

      const updateRow: ProductMigrationRow = {
        rowNumber,
        action: 'update',
        existingProductId: existingMatch.id,
        productInput,
        mergedUpdate: {
          id: existingMatch.id,
          boxesOnHand: nextBoxes,
          totalUnitsOnHand: nextUnits,
          status: nextStatus,
          buyPrice: buyPrice > 0 ? buyPrice : existingMatch.buyPrice,
          retailPrice: retailPrice > 0 ? retailPrice : existingMatch.retailPrice,
          batchNumber: batchNumber || existingMatch.batchNumber,
          expiryDate: nextExpiry,
          ...(inferredDept ? { department: inferredDept } : {}),
          ean13: rawEan.trim() ? ean13 : existingMatch.ean13,
        },
      };
      validRows.push(updateRow);
      updateCount += 1;
      continue;
    }

    const inFileMatch =
      (eanKey ? seenEansInFile.get(eanKey) : undefined) || seenNamesInFile.get(nameKey);
    if (mergeDuplicates && inFileMatch) {
      inFileMatch.productInput.totalUnitsOnHand += totalUnitsOnHand;
      inFileMatch.productInput.boxesOnHand = Math.max(
        0,
        Math.floor(
          inFileMatch.productInput.totalUnitsOnHand /
            Math.max(1, inFileMatch.productInput.stripsPerBox * inFileMatch.productInput.tabsPerStrip),
        ),
      );
      if (buyPrice > 0) inFileMatch.productInput.buyPrice = buyPrice;
      if (retailPrice > 0) inFileMatch.productInput.retailPrice = retailPrice;
      inFileMatch.productInput.status = evaluateProductStatus(inFileMatch.productInput);
      continue;
    }

    const createRow: ProductMigrationRow = {
      rowNumber,
      action: 'create',
      productInput,
    };
    validRows.push(createRow);
    seenNamesInFile.set(nameKey, createRow);
    if (eanKey) seenEansInFile.set(eanKey, createRow);
    createCount += 1;
  }

  return {
    validRows,
    createCount,
    updateCount,
    skippedRows,
  };
}

export function buildUdharMigrationPreview(params: {
  rows: ExcelRow[];
  headerRowIndex: number;
  mapping: UdharColumnMapping;
}): UdharMigrationPreview {
  const { rows, headerRowIndex, mapping } = params;
  const validRows: UdharMigrationDraft[] = [];
  const skippedRows: Array<{ rowNumber: number; reason: string }> = [];

  for (let i = headerRowIndex + 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (!row || row.every((c) => cellToString(c) === '')) continue;
    const rowNumber = i + 1;

    const customerName =
      mapping.customerName !== undefined ? cellToString(row[mapping.customerName]) : '';
    if (!customerName) {
      skippedRows.push({ rowNumber, reason: 'Missing Customer Name' });
      continue;
    }

    const rawTotal =
      mapping.totalAmount !== undefined ? parseNumericCell(row[mapping.totalAmount]) : 0;
    const rawPaid =
      mapping.paidAmount !== undefined ? parseNumericCell(row[mapping.paidAmount]) : 0;
    const rawBalance =
      mapping.balanceAmount !== undefined ? parseNumericCell(row[mapping.balanceAmount]) : 0;

    let totalAmount = Math.max(0, Math.round(rawTotal));
    let paidAmount = Math.max(0, Math.round(rawPaid));
    let balanceAmount = Math.max(0, Math.round(rawBalance));

    if (totalAmount <= 0 && balanceAmount > 0) {
      totalAmount = balanceAmount + paidAmount;
    } else if (balanceAmount <= 0 && totalAmount > 0) {
      balanceAmount = Math.max(0, totalAmount - paidAmount);
    }

    if (totalAmount <= 0 && balanceAmount <= 0) {
      skippedRows.push({ rowNumber, reason: 'Zero total & zero balance' });
      continue;
    }

    paidAmount = Math.min(totalAmount, paidAmount);
    balanceAmount = Math.max(0, totalAmount - paidAmount);

    const customerPhone =
      (mapping.customerPhone !== undefined ? cellToString(row[mapping.customerPhone]) : '').slice(0, 30);
    const itemsSummary =
      ((mapping.itemsSummary !== undefined ? cellToString(row[mapping.itemsSummary]) : '') ||
        'Imported from Excel Khata').slice(0, 500);
    const invoiceNumber =
      ((mapping.invoiceNumber !== undefined ? cellToString(row[mapping.invoiceNumber]) : '') ||
        `EXCEL-${rowNumber}`).slice(0, 40);
    const notes =
      ((mapping.notes !== undefined ? cellToString(row[mapping.notes]) : '') ||
        'Excel Migration Khata').slice(0, 240);

    validRows.push({
      rowNumber,
      customerName: customerName.slice(0, 100),
      customerPhone,
      invoiceNumber,
      itemsSummary,
      totalAmount,
      paidAmount,
      balanceAmount,
      notes,
    });
  }

  return { validRows, skippedRows };
}

export async function downloadPharmacyExcelTemplate(
  businessCategory: BusinessCategory,
): Promise<void> {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  const isPharmacy = businessCategory === 'Pharmacy';

  const productSheet = [
    [
      { value: 'Brand Name', fontWeight: 'bold' as const },
      { value: 'Generic / Formula', fontWeight: 'bold' as const },
      { value: 'Form', fontWeight: 'bold' as const },
      { value: 'Department', fontWeight: 'bold' as const },
      { value: 'Manufacturer', fontWeight: 'bold' as const },
      { value: 'Barcode / EAN-13', fontWeight: 'bold' as const },
      { value: 'Batch No', fontWeight: 'bold' as const },
      { value: 'Expiry (MM/YYYY)', fontWeight: 'bold' as const },
      { value: 'Boxes', fontWeight: 'bold' as const },
      { value: 'Strips/Box', fontWeight: 'bold' as const },
      { value: 'Tabs/Strip', fontWeight: 'bold' as const },
      { value: 'Buy Price', fontWeight: 'bold' as const },
      { value: 'Retail Price', fontWeight: 'bold' as const },
    ],
    ...(isPharmacy
      ? [
          [
            { value: 'Panadol 500mg' },
            { value: 'Paracetamol' },
            { value: 'Tablet' },
            { value: 'Medicines' },
            { value: 'GSK' },
            { value: '8964001012345' },
            { value: 'PN-401' },
            { value: '11/2028' },
            { value: 12 },
            { value: 20 },
            { value: 10 },
            { value: 490 },
            { value: 600 },
          ],
          [
            { value: 'Augmentin 625mg' },
            { value: 'Co-Amoxiclav' },
            { value: 'Tablet' },
            { value: 'Medicines' },
            { value: 'GSK' },
            { value: '8964001055678' },
            { value: 'AG-218' },
            { value: '09/2027' },
            { value: 8 },
            { value: 1 },
            { value: 6 },
            { value: 380 },
            { value: 460 },
          ],
          [
            { value: 'CeraVe Foaming Cleanser 236ml' },
            { value: 'Ceramides + Niacinamide' },
            { value: 'Face Wash / Cleanser' },
            { value: 'Cosmetics' },
            { value: 'CeraVe' },
            { value: '3337875597357' },
            { value: 'CV-881' },
            { value: '08/2028' },
            { value: 5 },
            { value: 1 },
            { value: 1 },
            { value: 3900 },
            { value: 4650 },
          ],
        ]
      : [
          [
            { value: getCategoryMeta(businessCategory).sampleItemPlaceholder.split('/')[0].trim() },
            { value: 'Standard Item' },
            { value: getCategoryMeta(businessCategory).defaultForm },
            { value: 'General' },
            { value: 'Main Supplier' },
            { value: '8964009000011' },
            { value: 'BT-101' },
            { value: getCategoryMeta(businessCategory).defaultExpiry || 'N/A' },
            { value: 10 },
            { value: 1 },
            { value: 1 },
            { value: getCategoryMeta(businessCategory).defaultBuyPrice },
            { value: getCategoryMeta(businessCategory).defaultRetailPrice },
          ],
        ]),
  ];

  const udharSheet = [
    [
      { value: 'Customer Name', fontWeight: 'bold' as const },
      { value: 'Phone', fontWeight: 'bold' as const },
      { value: 'Total Amount', fontWeight: 'bold' as const },
      { value: 'Paid Amount', fontWeight: 'bold' as const },
      { value: 'Balance Due', fontWeight: 'bold' as const },
      { value: 'Items / Details', fontWeight: 'bold' as const },
      { value: 'Notes', fontWeight: 'bold' as const },
    ],
    [
      { value: 'Haffan Ali' },
      { value: '03001234567' },
      { value: 15000 },
      { value: 5000 },
      { value: 10000 },
      { value: 'Monthly medicines & skin care khata' },
      { value: 'Promise to pay on 5th' },
    ],
  ];

  await writeXlsxFile([
    { sheet: 'Products Stock', data: productSheet },
    { sheet: 'Customer Udhar Khata', data: udharSheet },
  ]).toFile(`SMARTBIZ-${businessCategory}-Template.xlsx`);
}

export async function exportInventoryToExcel(params: {
  store: StoreConfig;
  products: Product[];
  udharRecords?: UdharRecord[];
}): Promise<void> {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  const { store, products, udharRecords = [] } = params;

  const prodRows = [
    [
      { value: 'Brand Name', fontWeight: 'bold' as const },
      { value: 'Generic / Formula', fontWeight: 'bold' as const },
      { value: 'Form', fontWeight: 'bold' as const },
      { value: 'Department', fontWeight: 'bold' as const },
      { value: 'Manufacturer', fontWeight: 'bold' as const },
      { value: 'Barcode / EAN-13', fontWeight: 'bold' as const },
      { value: 'Batch No', fontWeight: 'bold' as const },
      { value: 'Expiry', fontWeight: 'bold' as const },
      { value: 'Boxes', fontWeight: 'bold' as const },
      { value: 'Strips/Box', fontWeight: 'bold' as const },
      { value: 'Tabs/Strip', fontWeight: 'bold' as const },
      { value: 'Total Units', fontWeight: 'bold' as const },
      { value: 'Buy Price', fontWeight: 'bold' as const },
      { value: 'Retail Price', fontWeight: 'bold' as const },
      { value: 'Status', fontWeight: 'bold' as const },
    ],
    ...products.map((p) => [
      { value: p.brandName },
      { value: p.genericName },
      { value: p.dosageForm },
      { value: p.department || resolveProductDepartment(p, store.category) },
      { value: p.manufacturer },
      { value: p.ean13 },
      { value: p.batchNumber },
      { value: p.expiryDate },
      { value: p.boxesOnHand },
      { value: p.stripsPerBox },
      { value: p.tabsPerStrip },
      { value: p.totalUnitsOnHand },
      { value: p.buyPrice },
      { value: p.retailPrice },
      { value: evaluateProductStatus(p) },
    ]),
  ];

  const sheets = [{ sheet: 'Products Stock', data: prodRows }];

  if (udharRecords.length > 0) {
    const udharRows = [
      [
        { value: 'Udhar No', fontWeight: 'bold' as const },
        { value: 'Invoice No', fontWeight: 'bold' as const },
        { value: 'Customer Name', fontWeight: 'bold' as const },
        { value: 'Phone', fontWeight: 'bold' as const },
        { value: 'Total Amount', fontWeight: 'bold' as const },
        { value: 'Paid Amount', fontWeight: 'bold' as const },
        { value: 'Balance Due', fontWeight: 'bold' as const },
        { value: 'Status', fontWeight: 'bold' as const },
        { value: 'Items Summary', fontWeight: 'bold' as const },
        { value: 'Notes', fontWeight: 'bold' as const },
      ],
      ...udharRecords.map((u) => [
        { value: u.udharNumber },
        { value: u.invoiceNumber },
        { value: u.customerName },
        { value: u.customerPhone },
        { value: u.totalAmount },
        { value: u.paidAmount },
        { value: u.balanceAmount },
        { value: u.status },
        { value: u.itemsSummary },
        { value: u.notes },
      ]),
    ];
    sheets.push({ sheet: 'Customer Udhar Khata', data: udharRows });
  }

  const cleanStoreSlug = store.name.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '') || 'Store';
  await writeXlsxFile(sheets).toFile(
    `${cleanStoreSlug}-Backup-${new Date().toISOString().slice(0, 10)}.xlsx`,
  );
}
