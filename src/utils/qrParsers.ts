export interface ParsedProductQr {
  raw: string;
  isStructuredQr: boolean;
  ean13?: string;
  brandName?: string;
  genericName?: string;
  dosageForm?: string;
  manufacturer?: string;
  batchNumber?: string;
  expiryDate?: string;
  stripsPerBox?: number;
  tabsPerStrip?: number;
  boxesOnHand?: number;
  buyPrice?: number;
  retailPrice?: number;
}

export interface ParsedInvoiceQrLine {
  itemName: string;
  genericName?: string;
  dosageForm?: string;
  manufacturer?: string;
  ean13?: string;
  stripsPerBox?: number;
  tabsPerStrip?: number;
  boxes: number;
  unitCost: number;
  retailPrice?: number;
  batchNumber?: string;
  expiryDate?: string;
}

export interface ParsedInvoiceQr {
  kind: 'json_invoice' | 'url' | 'text';
  raw: string;
  supplierName?: string;
  invoiceNumber?: string;
  invoiceDate?: string;
  printedTotal?: number;
  lines?: ParsedInvoiceQrLine[];
}

export function normalizeExpiryDate(input?: string | null): string | undefined {
  if (!input) return undefined;
  const s = String(input).trim();
  if (!s) return undefined;

  // MM/YYYY or MM-YYYY
  const mmyyyy = s.match(/^(\d{1,2})[/\-](\d{4})$/);
  if (mmyyyy) {
    const mm = mmyyyy[1].padStart(2, '0');
    return `${mm}/${mmyyyy[2]}`;
  }

  // MM/YY or MM-YY
  const mmyy = s.match(/^(\d{1,2})[/\-](\d{2})$/);
  if (mmyy) {
    const mm = mmyy[1].padStart(2, '0');
    return `${mm}/20${mmyy[2]}`;
  }

  // YYYY-MM-DD or YYYY/MM/DD or YYYY-MM
  const yyyymm = s.match(/^(\d{4})[/\-](\d{1,2})(?:[/\-]\d{1,2})?$/);
  if (yyyymm) {
    const mm = yyyymm[2].padStart(2, '0');
    return `${mm}/${yyyymm[1]}`;
  }

  // GS1 YYMMDD (6 digits)
  const gs1 = s.match(/^(\d{2})(\d{2})(\d{2})$/);
  if (gs1) {
    const yy = gs1[1];
    const mm = gs1[2];
    if (Number(mm) >= 1 && Number(mm) <= 12) {
      return `${mm}/20${yy}`;
    }
  }

  return s;
}

export function normalizeDosageForm(input?: string | null): string | undefined {
  if (!input) return undefined;
  const s = String(input).trim().toLowerCase();
  if (!s) return undefined;
  if (s.includes('cap')) return 'Capsule';
  if (s.includes('syp') || s.includes('syrup') || s.includes('susp') || s.includes('liq') || s.includes('oral')) {
    return 'Suspension';
  }
  if (s.includes('inj') || s.includes('vial') || s.includes('amp')) return 'Injection';
  if (s.includes('cream') || s.includes('oint') || s.includes('gel')) return 'Cream';
  if (s.includes('drop')) return 'Drops';
  if (s.includes('tab') || s.includes('pill')) return 'Tablet';
  return input.trim().slice(0, 32);
}

export function normalizeGtinToEan13(gtin?: string | null): string | undefined {
  if (!gtin) return undefined;
  const digits = String(gtin).replace(/\D/g, '');
  if (!digits) return undefined;
  if (digits.length === 14 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return digits;
}

function toPositiveNumber(val: unknown): number | undefined {
  if (val === undefined || val === null || val === '') return undefined;
  const n = Number(String(val).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function parseGs1String(raw: string): ParsedProductQr | null {
  const cleaned = raw.trim();
  const result: ParsedProductQr = { raw, isStructuredQr: false };

  // Format 1: Parenthesized GS1 like (01)08964001029384(17)271231(10)BT102
  if (/\(01\)|\(10\)|\(17\)/.test(cleaned)) {
    const tokenRegex = /\((\d{2,4})\)([^()]+)/g;
    let match: RegExpExecArray | null;
    while ((match = tokenRegex.exec(cleaned)) !== null) {
      const ai = match[1];
      const val = match[2].trim();
      if (ai === '01' || ai === '02') {
        result.ean13 = normalizeGtinToEan13(val);
        result.isStructuredQr = true;
      } else if (ai === '17' || ai === '15') {
        result.expiryDate = normalizeExpiryDate(val.slice(0, 6));
        result.isStructuredQr = true;
      } else if (ai === '10') {
        result.batchNumber = val.slice(0, 32);
        result.isStructuredQr = true;
      } else if (ai === '30' || ai === '37') {
        result.boxesOnHand = toPositiveNumber(val);
        result.isStructuredQr = true;
      }
    }
    if (result.isStructuredQr) return result;
  }

  // Format 2: Unparenthesized GS1 starting with 01 + 14 digits (optional FNC1 \u001d separators)
  const stripped = cleaned.replace(/^\]d2|^\]C1/i, '');
  if (/^01\d{14}/.test(stripped) && stripped.length > 16) {
    let idx = 0;
    while (idx < stripped.length) {
      if (stripped[idx] === '\u001d') {
        idx += 1;
        continue;
      }
      const ai2 = stripped.slice(idx, idx + 2);
      if (ai2 === '01' && idx + 16 <= stripped.length) {
        result.ean13 = normalizeGtinToEan13(stripped.slice(idx + 2, idx + 16));
        result.isStructuredQr = true;
        idx += 16;
      } else if ((ai2 === '17' || ai2 === '15' || ai2 === '11') && idx + 8 <= stripped.length) {
        if (ai2 === '17' || ai2 === '15') {
          result.expiryDate = normalizeExpiryDate(stripped.slice(idx + 2, idx + 8));
        }
        result.isStructuredQr = true;
        idx += 8;
      } else if (ai2 === '10' || ai2 === '21') {
        const rest = stripped.slice(idx + 2);
        const fncIdx = rest.indexOf('\u001d');
        const value = fncIdx >= 0 ? rest.slice(0, fncIdx) : rest;
        if (ai2 === '10' && value) {
          result.batchNumber = value.slice(0, 32);
        }
        result.isStructuredQr = true;
        idx += 2 + value.length + (fncIdx >= 0 ? 1 : 0);
      } else {
        break;
      }
    }
    if (result.isStructuredQr) return result;
  }

  return null;
}

export function parseProductQrPayload(rawInput: string): ParsedProductQr {
  const raw = rawInput.trim();
  if (!raw) {
    return { raw: '', isStructuredQr: false };
  }

  // 1. JSON QR payload
  if (raw.startsWith('{') && raw.endsWith('}')) {
    try {
      const obj = JSON.parse(raw) as Record<string, unknown>;
      const brandName = String(
        obj.brandName ?? obj.brand ?? obj.name ?? obj.productName ?? obj.title ?? obj.medicine ?? obj.itemName ?? '',
      ).trim();
      const genericName = String(
        obj.genericName ?? obj.generic ?? obj.composition ?? obj.salt ?? obj.formula ?? '',
      ).trim();
      const manufacturer = String(
        obj.manufacturer ?? obj.company ?? obj.mfg ?? obj.maker ?? '',
      ).trim();
      const dosageForm = normalizeDosageForm(
        String(obj.dosageForm ?? obj.form ?? obj.type ?? ''),
      );
      const ean13 =
        normalizeGtinToEan13(
          String(obj.ean13 ?? obj.gtin ?? obj.barcode ?? obj.ean ?? obj.upc ?? ''),
        ) ||
        (obj.sku || obj.code ? String(obj.sku ?? obj.code).trim() : undefined);
      const batchNumber = String(obj.batchNumber ?? obj.batch ?? obj.lot ?? obj.lotNumber ?? '').trim();
      const expiryDate = normalizeExpiryDate(String(obj.expiryDate ?? obj.expiry ?? obj.exp ?? ''));

      return {
        raw,
        isStructuredQr: true,
        ...(brandName ? { brandName } : {}),
        ...(genericName ? { genericName } : {}),
        ...(dosageForm ? { dosageForm } : {}),
        ...(manufacturer ? { manufacturer } : {}),
        ...(ean13 ? { ean13 } : {}),
        ...(batchNumber ? { batchNumber } : {}),
        ...(expiryDate ? { expiryDate } : {}),
        stripsPerBox: toPositiveNumber(obj.stripsPerBox ?? obj.strips),
        tabsPerStrip: toPositiveNumber(obj.tabsPerStrip ?? obj.tabs ?? obj.packSize),
        boxesOnHand: toPositiveNumber(obj.boxesOnHand ?? obj.boxes ?? obj.qty),
        buyPrice: toPositiveNumber(obj.buyPrice ?? obj.cost ?? obj.tp ?? obj.unitCost),
        retailPrice: toPositiveNumber(obj.retailPrice ?? obj.mrp ?? obj.retail ?? obj.price),
      };
    } catch {
      // fall through to other formats
    }
  }

  // 2. GS1 DataMatrix / GS1-128 / GS1 QR
  const gs1 = parseGs1String(raw);
  if (gs1) {
    return gs1;
  }

  // 3. Key-value text QR (multiline, pipe, or semicolon separated)
  if (/[:=]/.test(raw) && !/^https?:\/\//i.test(raw)) {
    const segments = raw.split(/[\n|;]+/).map((s) => s.trim()).filter(Boolean);
    const kv: Record<string, string> = {};
    for (const seg of segments) {
      const m = seg.match(/^([a-zA-Z0-9 _-]+?)\s*[:=]\s*(.+)$/);
      if (m) {
        kv[m[1].trim().toLowerCase()] = m[2].trim();
      }
    }
    if (Object.keys(kv).length >= 2) {
      const brandName =
        kv.brand || kv['brand name'] || kv.name || kv.product || kv.medicine || kv.item;
      const genericName = kv.generic || kv['generic name'] || kv.salt || kv.formula || kv.composition;
      const manufacturer = kv.manufacturer || kv.company || kv.mfg || kv.maker;
      const dosageForm = normalizeDosageForm(kv.form || kv.dosage || kv.type);
      const ean13 = normalizeGtinToEan13(kv.ean || kv.ean13 || kv.gtin || kv.barcode || kv.upc);
      const batchNumber = kv.batch || kv['batch #'] || kv['batch no'] || kv.lot;
      const expiryDate = normalizeExpiryDate(kv.exp || kv.expiry || kv['expiry date']);

      return {
        raw,
        isStructuredQr: true,
        ...(brandName ? { brandName } : {}),
        ...(genericName ? { genericName } : {}),
        ...(dosageForm ? { dosageForm } : {}),
        ...(manufacturer ? { manufacturer } : {}),
        ...(ean13 ? { ean13 } : {}),
        ...(batchNumber ? { batchNumber } : {}),
        ...(expiryDate ? { expiryDate } : {}),
        stripsPerBox: toPositiveNumber(kv.strips || kv['strips/box']),
        tabsPerStrip: toPositiveNumber(kv.tabs || kv['tabs/strip']),
        boxesOnHand: toPositiveNumber(kv.boxes || kv.qty),
        buyPrice: toPositiveNumber(kv.buy || kv.cost || kv.tp || kv['buy price']),
        retailPrice: toPositiveNumber(kv.mrp || kv.retail || kv.price || kv['retail price']),
      };
    }
  }

  // 4. Plain barcode / GTIN / URL
  const isUrl = /^https?:\/\//i.test(raw);
  const digitsOnly = raw.replace(/\D/g, '');
  const ean13 = !isUrl && digitsOnly.length >= 8 && digitsOnly.length <= 14 && digitsOnly.length === raw.length
    ? normalizeGtinToEan13(digitsOnly)
    : !isUrl
      ? raw.slice(0, 64)
      : undefined;

  return {
    raw,
    isStructuredQr: isUrl || raw.length > 24,
    ...(ean13 ? { ean13 } : {}),
  };
}

export function parseInvoiceQrPayload(rawInput: string): ParsedInvoiceQr {
  const raw = rawInput.trim();
  if (!raw) {
    return { kind: 'text', raw: '' };
  }

  if (raw.startsWith('{') && raw.endsWith('}')) {
    try {
      const obj = JSON.parse(raw) as Record<string, unknown>;
      const rawLines = Array.isArray(obj.lines)
        ? obj.lines
        : Array.isArray(obj.items)
          ? obj.items
          : Array.isArray(obj.medicines)
            ? obj.medicines
            : null;

      if (rawLines && rawLines.length > 0) {
        const lines: ParsedInvoiceQrLine[] = rawLines
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .map((item, idx) => ({
            itemName: String(
              item.itemName ?? item.brandName ?? item.name ?? item.medicine ?? `Item ${idx + 1}`,
            ).trim(),
            genericName: item.genericName || item.generic ? String(item.genericName ?? item.generic).trim() : undefined,
            dosageForm: normalizeDosageForm(String(item.dosageForm ?? item.form ?? '')),
            manufacturer: item.manufacturer || item.company ? String(item.manufacturer ?? item.company).trim() : undefined,
            ean13: normalizeGtinToEan13(String(item.ean13 ?? item.barcode ?? item.gtin ?? '')),
            stripsPerBox: toPositiveNumber(item.stripsPerBox ?? item.strips),
            tabsPerStrip: toPositiveNumber(item.tabsPerStrip ?? item.tabs),
            boxes: toPositiveNumber(item.boxes ?? item.qty ?? item.quantity) || 1,
            unitCost: toPositiveNumber(item.unitCost ?? item.cost ?? item.buyPrice ?? item.rate ?? item.tp) || 0,
            retailPrice: toPositiveNumber(item.retailPrice ?? item.mrp ?? item.retail),
            batchNumber: String(item.batchNumber ?? item.batch ?? item.lot ?? '').trim() || undefined,
            expiryDate: normalizeExpiryDate(String(item.expiryDate ?? item.expiry ?? item.exp ?? '')),
          }));

        return {
          kind: 'json_invoice',
          raw,
          supplierName: String(obj.supplierName ?? obj.supplier ?? obj.vendor ?? obj.distributor ?? '').trim() || undefined,
          invoiceNumber: String(obj.invoiceNumber ?? obj.invNo ?? obj.billNo ?? obj.id ?? '').trim() || undefined,
          invoiceDate: String(obj.invoiceDate ?? obj.date ?? '').trim() || undefined,
          printedTotal: toPositiveNumber(obj.printedTotal ?? obj.total ?? obj.netTotal ?? obj.amount),
          lines,
        };
      }
    } catch {
      // fall through
    }
  }

  if (/^https?:\/\//i.test(raw)) {
    return { kind: 'url', raw };
  }

  return { kind: 'text', raw };
}
