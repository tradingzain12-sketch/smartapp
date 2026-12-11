/**
 * Real ISO/IEC 15417 Code 128B encoder + EAN-13 generator + Smart Pharmacy QR builder.
 * Every bar pattern matches the official ZXing Code128Reader symbol table (0..106)
 * so printed labels scan reliably on laser USB/Bluetooth scanners and phone cameras.
 */

const CODE128_PATTERNS: ReadonlyArray<readonly number[]> = [
  [2, 1, 2, 2, 2, 2], [2, 2, 2, 1, 2, 2], [2, 2, 2, 2, 2, 1], [1, 2, 1, 2, 2, 3],
  [1, 2, 1, 3, 2, 2], [1, 3, 1, 2, 2, 2], [1, 2, 2, 2, 1, 3], [1, 2, 2, 3, 1, 2],
  [1, 3, 2, 2, 1, 2], [2, 2, 1, 2, 1, 3], [2, 2, 1, 3, 1, 2], [2, 3, 1, 2, 1, 2],
  [1, 1, 2, 2, 3, 2], [1, 2, 2, 1, 3, 2], [1, 2, 2, 2, 3, 1], [1, 1, 3, 2, 2, 2],
  [1, 2, 3, 1, 2, 2], [1, 2, 3, 2, 2, 1], [2, 2, 3, 2, 1, 1], [2, 2, 1, 1, 3, 2],
  [2, 2, 1, 2, 3, 1], [2, 1, 3, 2, 1, 2], [2, 2, 3, 1, 1, 2], [3, 1, 2, 1, 3, 1],
  [3, 1, 1, 2, 2, 2], [3, 2, 1, 1, 2, 2], [3, 2, 1, 2, 2, 1], [3, 1, 2, 2, 1, 2],
  [3, 2, 2, 1, 1, 2], [3, 2, 2, 2, 1, 1], [2, 1, 2, 1, 2, 3], [2, 1, 2, 3, 2, 1],
  [2, 3, 2, 1, 2, 1], [1, 1, 1, 3, 2, 3], [1, 3, 1, 1, 2, 3], [1, 3, 1, 3, 2, 1],
  [1, 1, 2, 3, 1, 3], [1, 3, 2, 1, 1, 3], [1, 3, 2, 3, 1, 1], [2, 1, 1, 3, 1, 3],
  [2, 3, 1, 1, 1, 3], [2, 3, 1, 3, 1, 1], [1, 1, 2, 1, 3, 3], [1, 1, 2, 3, 3, 1],
  [1, 3, 2, 1, 3, 1], [1, 1, 3, 1, 2, 3], [1, 1, 3, 3, 2, 1], [1, 3, 3, 1, 2, 1],
  [3, 1, 3, 1, 2, 1], [2, 1, 1, 3, 3, 1], [2, 3, 1, 1, 3, 1], [2, 1, 3, 1, 1, 3],
  [2, 1, 3, 3, 1, 1], [2, 1, 3, 1, 3, 1], [3, 1, 1, 1, 2, 3], [3, 1, 1, 3, 2, 1],
  [3, 3, 1, 1, 2, 1], [3, 1, 2, 1, 1, 3], [3, 1, 2, 3, 1, 1], [3, 3, 2, 1, 1, 1],
  [3, 1, 4, 1, 1, 1], [2, 2, 1, 4, 1, 1], [4, 3, 1, 1, 1, 1], [1, 1, 1, 2, 2, 4],
  [1, 1, 1, 4, 2, 2], [1, 2, 1, 1, 2, 4], [1, 2, 1, 4, 2, 1], [1, 4, 1, 1, 2, 2],
  [1, 4, 1, 2, 2, 1], [1, 1, 2, 2, 1, 4], [1, 1, 2, 4, 1, 2], [1, 2, 2, 1, 1, 4],
  [1, 2, 2, 4, 1, 1], [1, 4, 2, 1, 1, 2], [1, 4, 2, 2, 1, 1], [2, 4, 1, 2, 1, 1],
  [2, 2, 1, 1, 1, 4], [4, 1, 3, 1, 1, 1], [2, 4, 1, 1, 1, 2], [1, 3, 4, 1, 1, 1],
  [1, 1, 1, 2, 4, 2], [1, 2, 1, 1, 4, 2], [1, 2, 1, 2, 4, 1], [1, 1, 4, 2, 1, 2],
  [1, 2, 4, 1, 1, 2], [1, 2, 4, 2, 1, 1], [4, 1, 1, 2, 1, 2], [4, 2, 1, 1, 1, 2],
  [4, 2, 1, 2, 1, 1], [2, 1, 2, 1, 4, 1], [2, 1, 4, 1, 2, 1], [4, 1, 2, 1, 2, 1],
  [1, 1, 1, 1, 4, 3], [1, 1, 1, 3, 4, 1], [1, 3, 1, 1, 4, 1], [1, 1, 4, 1, 1, 3],
  [1, 1, 4, 3, 1, 1], [4, 1, 1, 1, 1, 3], [4, 1, 1, 3, 1, 1], [1, 1, 3, 1, 4, 1],
  [1, 1, 4, 1, 3, 1], [3, 1, 1, 1, 4, 1], [4, 1, 1, 1, 3, 1], [2, 1, 1, 4, 1, 2],
  [2, 1, 1, 2, 1, 4], // 104: START B
  [2, 1, 1, 2, 3, 2], // 105: START C
  [2, 3, 3, 1, 1, 1, 2], // 106: STOP
];

const START_B_CODE = 104;
const STOP_CODE = 106;
const QUIET_ZONE_MODULES = 10;

export interface EncodedBarcode {
  normalizedValue: string;
  bars: Array<{ x: number; width: number }>;
  totalModules: number;
  checksumCode: number;
}

export function calculateEan13CheckDigit(first12Digits: string): string {
  const digits = first12Digits.replace(/\D/g, '').slice(0, 12).padStart(12, '0');
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    const n = Number(digits[i]);
    sum += i % 2 === 0 ? n : n * 3;
  }
  const mod = sum % 10;
  return String(mod === 0 ? 0 : 10 - mod);
}

/**
 * Generates a valid 13-digit internal store EAN-13 barcode using GS1 in-store prefix "200".
 */
export function generateInternalEan13(): string {
  const tsPart = String(Date.now()).slice(-6);
  const randPart = String(Math.floor(100 + Math.random() * 900));
  const base12 = `200${tsPart}${randPart}`;
  return `${base12}${calculateEan13CheckDigit(base12)}`;
}

export function generateShortInternalCode(): string {
  const suffix = String(Date.now()).slice(-4) + String(Math.floor(10 + Math.random() * 90));
  return `SB-${suffix}`;
}

/**
 * Encodes printable ASCII (32..126) into ISO/IEC 15417 Code 128B bars with 10-module quiet zones.
 */
export function encodeCode128B(rawText: string): EncodedBarcode {
  const filtered = Array.from(rawText.trim())
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 32 && code <= 126;
    })
    .join('')
    .slice(0, 48);

  const normalizedValue = filtered || generateShortInternalCode();

  const codes: number[] = [START_B_CODE];
  let weightedSum = START_B_CODE;

  for (let i = 0; i < normalizedValue.length; i += 1) {
    const sym = normalizedValue.charCodeAt(i) - 32;
    codes.push(sym);
    weightedSum += sym * (i + 1);
  }

  const checksumCode = weightedSum % 103;
  codes.push(checksumCode);
  codes.push(STOP_CODE);

  const bars: Array<{ x: number; width: number }> = [];
  let cursor = QUIET_ZONE_MODULES;

  for (const code of codes) {
    const pattern = CODE128_PATTERNS[code];
    for (let idx = 0; idx < pattern.length; idx += 1) {
      const width = pattern[idx];
      // Even indices in Code 128 patterns are dark bars; odd indices are white spaces
      if (idx % 2 === 0) {
        bars.push({ x: cursor, width });
      }
      cursor += width;
    }
  }

  const totalModules = cursor + QUIET_ZONE_MODULES;
  return {
    normalizedValue,
    bars,
    totalModules,
    checksumCode,
  };
}

export function buildSmartMedicineQrPayload(params: {
  brandName: string;
  genericName?: string;
  ean13: string;
  retailPrice: number;
  batchNumber?: string;
  expiryDate?: string;
  stripsPerBox?: number;
  tabsPerStrip?: number;
}): string {
  return JSON.stringify({
    brandName: params.brandName.trim(),
    ...(params.genericName?.trim() ? { genericName: params.genericName.trim() } : {}),
    ean13: params.ean13.trim(),
    retailPrice: Math.max(0, Math.round(params.retailPrice)),
    ...(params.batchNumber?.trim() ? { batchNumber: params.batchNumber.trim() } : {}),
    ...(params.expiryDate?.trim() ? { expiryDate: params.expiryDate.trim() } : {}),
    stripsPerBox: Math.max(1, Math.round(params.stripsPerBox || 1)),
    tabsPerStrip: Math.max(1, Math.round(params.tabsPerStrip || 1)),
  });
}
