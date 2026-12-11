import express from 'express';
import http from 'http';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { GoogleGenAI, Type } from '@google/genai';
import {
  calculateBillTotals,
  checkDiscountPermission,
  DEFAULT_DISCOUNT_POLICY,
  type DiscountPolicy,
} from './src/utils/posCalculations.ts';
import type { CartItem, UserRole } from './src/types.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=*');
    next();
  });
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'smartbiz-pos' });
  });

  // ---------------------------------------------------------------------------
  // Server-side Owner Admin Panel Auth (scrypt + timingSafeEqual + HMAC tokens)
  // ---------------------------------------------------------------------------
  const DATA_DIR = path.resolve(__dirname, '.data');
  const ADMIN_AUTH_FILE = path.join(DATA_DIR, 'admin-auth.json');
  const EPHEMERAL_SECRET = crypto.randomBytes(32);
  const TOKEN_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours
  const RATE_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
  const MAX_FAILURES = 8;

  type AdminHashRecord = {
    saltHex: string;
    hashHex: string;
    updatedAt: string;
  };
  const failedAttempts = new Map<string, { count: number; resetAt: number }>();

  function getSigningSecret(): Buffer {
    const envSecret = (process.env.ADMIN_SESSION_SECRET || '').trim();
    if (envSecret.length >= 16) {
      return crypto.createHash('sha256').update(envSecret).digest();
    }
    return EPHEMERAL_SECRET;
  }

  function normalizeStoreKey(raw: unknown): string {
    const cleaned = String(raw || '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 96);
    return cleaned || 'default-store';
  }

  function readAdminAuthMap(): Record<string, AdminHashRecord> {
    try {
      if (!fs.existsSync(ADMIN_AUTH_FILE)) return {};
      const raw = fs.readFileSync(ADMIN_AUTH_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, AdminHashRecord>) : {};
    } catch {
      return {};
    }
  }

  function writeAdminAuthMap(map: Record<string, AdminHashRecord>): void {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
    fs.writeFileSync(ADMIN_AUTH_FILE, JSON.stringify(map, null, 2), { mode: 0o600 });
  }

  function hashAdminPassword(password: string): AdminHashRecord {
    const salt = crypto.randomBytes(16);
    const derived = crypto.scryptSync(password, salt, 64);
    return {
      saltHex: salt.toString('hex'),
      hashHex: derived.toString('hex'),
      updatedAt: new Date().toISOString(),
    };
  }

  function verifyAdminPassword(password: string, record: AdminHashRecord): boolean {
    try {
      const salt = Buffer.from(record.saltHex, 'hex');
      const expected = Buffer.from(record.hashHex, 'hex');
      const actual = crypto.scryptSync(password, salt, 64);
      if (actual.length !== expected.length) return false;
      return crypto.timingSafeEqual(actual, expected);
    } catch {
      return false;
    }
  }

  function verifyEnvPasscode(candidate: string, envPasscode: string): boolean {
    const a = crypto.createHash('sha256').update(candidate).digest();
    const b = crypto.createHash('sha256').update(envPasscode).digest();
    return crypto.timingSafeEqual(a, b);
  }

  function issueAdminToken(storeKey: string): string {
    const payload = Buffer.from(
      JSON.stringify({
        storeId: storeKey,
        exp: Date.now() + TOKEN_TTL_MS,
        nonce: crypto.randomBytes(8).toString('hex'),
      }),
    ).toString('base64url');
    const sig = crypto.createHmac('sha256', getSigningSecret()).update(payload).digest('base64url');
    return `${payload}.${sig}`;
  }

  function verifyAdminToken(token: string, expectedStoreKey: string): boolean {
    const parts = token.split('.');
    if (parts.length !== 2) return false;
    const [payload, sig] = parts;
    try {
      const expectedSig = crypto
        .createHmac('sha256', getSigningSecret())
        .update(payload)
        .digest('base64url');
      const sigBuf = Buffer.from(sig);
      const expBuf = Buffer.from(expectedSig);
      if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
        return false;
      }
      const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
        storeId?: string;
        exp?: number;
      };
      return decoded.storeId === expectedStoreKey && typeof decoded.exp === 'number' && decoded.exp > Date.now();
    } catch {
      return false;
    }
  }

  function getRateKey(req: express.Request, storeKey: string): string {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    return `${storeKey}::${ip}`;
  }

  function isRateLimited(key: string): boolean {
    const entry = failedAttempts.get(key);
    if (!entry) return false;
    if (Date.now() > entry.resetAt) {
      failedAttempts.delete(key);
      return false;
    }
    return entry.count >= MAX_FAILURES;
  }

  function recordFailure(key: string): void {
    const now = Date.now();
    const cur = failedAttempts.get(key);
    if (!cur || now > cur.resetAt) {
      failedAttempts.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
    } else {
      cur.count += 1;
    }
  }

  app.get('/api/admin/status', (req, res) => {
    const storeKey = normalizeStoreKey(req.query.storeId);
    const envOverride = Boolean((process.env.ADMIN_PASSCODE || '').trim());
    const authMap = readAdminAuthMap();
    const configured = envOverride || Boolean(authMap[storeKey]);
    res.json({ configured, envOverride });
  });

  app.post('/api/admin/claim', (req, res) => {
    const body = (req.body || {}) as { storeId?: string; password?: string };
    const storeKey = normalizeStoreKey(body.storeId);
    const password = String(body.password || '');

    if ((process.env.ADMIN_PASSCODE || '').trim()) {
      res.status(409).json({ error: 'Owner passcode is managed by server environment configuration.' });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
      return;
    }

    const authMap = readAdminAuthMap();
    if (authMap[storeKey]) {
      res.status(409).json({ error: 'Owner password is already configured. Please unlock instead.' });
      return;
    }

    authMap[storeKey] = hashAdminPassword(password);
    writeAdminAuthMap(authMap);
    const token = issueAdminToken(storeKey);
    res.json({ token });
  });

  app.post('/api/admin/unlock', (req, res) => {
    const body = (req.body || {}) as { storeId?: string; password?: string };
    const storeKey = normalizeStoreKey(body.storeId);
    const password = String(body.password || '');
    const rateKey = getRateKey(req, storeKey);

    if (isRateLimited(rateKey)) {
      res.status(429).json({ error: 'Too many incorrect attempts. Please wait 5 minutes and try again.' });
      return;
    }

    if (!password || password.length > 128) {
      recordFailure(rateKey);
      res.status(401).json({ error: 'Invalid owner password.' });
      return;
    }

    const envPasscode = (process.env.ADMIN_PASSCODE || '').trim();
    if (envPasscode) {
      if (!verifyEnvPasscode(password, envPasscode)) {
        recordFailure(rateKey);
        res.status(401).json({ error: 'Incorrect owner password.' });
        return;
      }
      failedAttempts.delete(rateKey);
      res.json({ token: issueAdminToken(storeKey) });
      return;
    }

    const authMap = readAdminAuthMap();
    const record = authMap[storeKey];
    if (!record) {
      res.status(404).json({ error: 'Owner password has not been set up yet.' });
      return;
    }

    if (!verifyAdminPassword(password, record)) {
      recordFailure(rateKey);
      res.status(401).json({ error: 'Incorrect owner password.' });
      return;
    }

    failedAttempts.delete(rateKey);
    res.json({ token: issueAdminToken(storeKey) });
  });

  app.post('/api/admin/verify', (req, res) => {
    const authHeader = String(req.headers.authorization || '');
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const storeKey = normalizeStoreKey((req.body as { storeId?: string } | undefined)?.storeId || req.query.storeId);
    if (!token || !verifyAdminToken(token, storeKey)) {
      res.status(401).json({ valid: false });
      return;
    }
    res.json({ valid: true });
  });

  app.post('/api/admin/change-password', (req, res) => {
    const authHeader = String(req.headers.authorization || '');
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const body = (req.body || {}) as {
      storeId?: string;
      currentPassword?: string;
      newPassword?: string;
    };
    const storeKey = normalizeStoreKey(body.storeId);
    if (!token || !verifyAdminToken(token, storeKey)) {
      res.status(401).json({ error: 'Owner session expired. Please unlock again.' });
      return;
    }
    if ((process.env.ADMIN_PASSCODE || '').trim()) {
      res.status(409).json({ error: 'Passcode is controlled via server environment settings.' });
      return;
    }

    const currentPassword = String(body.currentPassword || '');
    const newPassword = String(body.newPassword || '');
    if (newPassword.length < 6 || newPassword.length > 128) {
      res.status(400).json({ error: 'New password must be between 6 and 128 characters.' });
      return;
    }

    const authMap = readAdminAuthMap();
    const record = authMap[storeKey];
    if (!record || !verifyAdminPassword(currentPassword, record)) {
      res.status(401).json({ error: 'Current owner password is incorrect.' });
      return;
    }

    authMap[storeKey] = hashAdminPassword(newPassword);
    writeAdminAuthMap(authMap);
    res.json({ token: issueAdminToken(storeKey) });
  });

  function isSafePublicUrl(rawUrl: string): boolean {
    try {
      const u = new URL(rawUrl);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
      const host = u.hostname.toLowerCase();
      if (
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host === '0.0.0.0' ||
        host === '::1' ||
        host === '[::1]' ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        /^10\./.test(host) ||
        /^192\.168\./.test(host) ||
        /^169\.254\./.test(host) ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
      ) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  async function fetchJsonWithTimeout(url: string, timeoutMs = 2500): Promise<unknown | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(url, { signal: controller.signal });
      if (!resp.ok) return null;
      return await resp.json();
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchPublicPageText(url: string, timeoutMs = 3000): Promise<string | null> {
    if (!isSafePublicUrl(url)) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      let currentUrl = url;
      let resp: Response | null = null;
      for (let hop = 0; hop < 3; hop += 1) {
        resp = await fetch(currentUrl, {
          signal: controller.signal,
          redirect: 'manual',
          headers: { Accept: 'application/json, text/plain, text/html' },
        });
        if (resp.status >= 300 && resp.status < 400) {
          const location = resp.headers.get('location');
          if (!location) return null;
          const nextUrl = new URL(location, currentUrl).toString();
          if (!isSafePublicUrl(nextUrl)) return null;
          currentUrl = nextUrl;
          continue;
        }
        break;
      }
      if (!resp || !resp.ok) return null;
      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      const raw = (await resp.text()).slice(0, 20000);
      if (contentType.includes('application/json')) {
        return raw;
      }
      // Strip scripts/styles and HTML tags cleanly
      return raw
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 12000);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function lookupPublicBarcode(code: string): Promise<{
    found: boolean;
    source?: string;
    brandName?: string;
    genericName?: string;
    manufacturer?: string;
  }> {
    const clean = code.replace(/[^0-9A-Za-z_-]/g, '').slice(0, 32);
    if (!clean) return { found: false };

    const off = (await fetchJsonWithTimeout(
      `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(clean)}.json`,
    )) as {
      status?: number;
      product?: {
        product_name?: string;
        generic_name?: string;
        brands?: string;
        quantity?: string;
      };
    } | null;

    if (off?.status === 1 && off.product?.product_name) {
      return {
        found: true,
        source: 'OpenFoodFacts',
        brandName: off.product.product_name.slice(0, 120),
        genericName: (off.product.generic_name || off.product.quantity || '').slice(0, 120),
        manufacturer: (off.product.brands || '').split(',')[0].trim().slice(0, 80),
      };
    }

    const obf = (await fetchJsonWithTimeout(
      `https://world.openbeautyfacts.org/api/v2/product/${encodeURIComponent(clean)}.json`,
    )) as {
      status?: number;
      product?: {
        product_name?: string;
        generic_name?: string;
        brands?: string;
      };
    } | null;

    if (obf?.status === 1 && obf.product?.product_name) {
      return {
        found: true,
        source: 'OpenBeautyFacts',
        brandName: obf.product.product_name.slice(0, 120),
        genericName: (obf.product.generic_name || '').slice(0, 120),
        manufacturer: (obf.product.brands || '').split(',')[0].trim().slice(0, 80),
      };
    }

    const upc = (await fetchJsonWithTimeout(
      `https://api.upcitemdb.com/prod/trial/lookup?upc=${encodeURIComponent(clean)}`,
    )) as {
      items?: Array<{
        title?: string;
        brand?: string;
        category?: string;
      }>;
    } | null;

    if (upc?.items && upc.items.length > 0 && upc.items[0].title) {
      const item = upc.items[0];
      return {
        found: true,
        source: 'UPCitemdb',
        brandName: String(item.title).slice(0, 120),
        genericName: String(item.category || '').slice(0, 120),
        manufacturer: String(item.brand || '').slice(0, 80),
      };
    }

    return { found: false };
  }

  function extractJsonObject(text: string): Record<string, unknown> | null {
    const trimmed = text.trim();
    const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace < 0 || lastBrace <= firstBrace) return null;
    try {
      const parsed = JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }

  app.get('/api/barcode/lookup/:code', async (req, res) => {
    try {
      const code = String(req.params.code || '').trim();
      const result = await lookupPublicBarcode(code);
      res.json(result);
    } catch {
      res.json({ found: false });
    }
  });

  app.post('/api/product/enrich', async (req, res) => {
    try {
      const { code, rawQrText, imageBase64, mimeType, category } = req.body as {
        code?: string;
        rawQrText?: string;
        imageBase64?: string;
        mimeType?: string;
        category?: string;
      };

      const cleanCode = String(code || '').trim();
      const qrText = String(rawQrText || '').trim();
      const storeCategory = String(category || 'Pharmacy').trim() || 'Pharmacy';

      let publicMatch: Awaited<ReturnType<typeof lookupPublicBarcode>> = { found: false };
      if (cleanCode && !imageBase64) {
        publicMatch = await lookupPublicBarcode(cleanCode);
      }

      if (!process.env.GEMINI_API_KEY) {
        res.json(publicMatch);
        return;
      }

      // If image of product pack/label is provided, use Gemini Vision structured schema
      if (imageBase64 && mimeType) {
        const visionResp = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: {
            parts: [
              { inlineData: { mimeType, data: imageBase64 } },
              {
                text: `You are a ${storeCategory} & retail product pack and barcode OCR assistant.
Read this product box/bottle/strip/barcode/QR photo and extract every visible detail accurately, especially the printed barcode digits (ean13 / UPC / GTIN) or QR text if shown.
Return empty string or 0 only if truly not visible/applicable.
For dosageForm pick the closest matching product type (e.g. Tablet, Capsule, Suspension, Cream, Drops, Cosmetic Item, Serum / Bottle, Supplement Jar, Grocery Pack, Apparel Item, Electronics Unit, Retail Unit).
For expiryDate use MM/YYYY format or "N/A" if the item has no expiry date.
For buyPrice extract ONLY if trade/purchase cost is explicitly printed; otherwise return 0 (never guess or estimate buyPrice).`,
              },
            ],
          },
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                found: { type: Type.BOOLEAN },
                brandName: { type: Type.STRING },
                genericName: { type: Type.STRING },
                dosageForm: { type: Type.STRING },
                manufacturer: { type: Type.STRING },
                ean13: { type: Type.STRING },
                batchNumber: { type: Type.STRING },
                expiryDate: { type: Type.STRING },
                stripsPerBox: { type: Type.NUMBER },
                tabsPerStrip: { type: Type.NUMBER },
                buyPrice: { type: Type.NUMBER },
                retailPrice: { type: Type.NUMBER },
              },
              required: [
                'found',
                'brandName',
                'genericName',
                'dosageForm',
                'manufacturer',
                'ean13',
                'batchNumber',
                'expiryDate',
                'stripsPerBox',
                'tabsPerStrip',
                'buyPrice',
                'retailPrice',
              ],
            },
          },
        });
        const visionRaw = (visionResp.text ?? '{}').trim();
        const parsed = extractJsonObject(visionRaw) ?? (JSON.parse(visionRaw || '{}') as Record<string, unknown>);
        res.json({ ...parsed, source: 'Gemini Pack OCR' });
        return;
      }

      // Resolve URL QR if present
      let fetchedUrlText = '';
      if (/^https?:\/\//i.test(qrText)) {
        const fetched = await fetchPublicPageText(qrText);
        if (fetched) {
          fetchedUrlText = fetched;
        }
      }

      // Use Gemini + Google Search grounding when looking up barcode/QR payload
      const contextLines = [
        cleanCode ? `Barcode / GTIN / EAN: ${cleanCode}` : '',
        qrText ? `Scanned QR / Code payload: ${qrText}` : '',
        publicMatch.found
          ? `Public barcode database hint: Brand="${publicMatch.brandName}", Generic="${publicMatch.genericName || ''}", Maker="${publicMatch.manufacturer || ''}"`
          : '',
        fetchedUrlText ? `QR URL Page Content:\n${fetchedUrlText}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      try {
        const searchResp = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: `You are a ${storeCategory} & retail barcode/QR lookup assistant for a POS store (PKR currency).
Analyze the scanned barcode/QR data below and identify the exact product (using web search when it's a real GTIN/EAN barcode or product URL).
Never invent fake batch/expiry numbers if not in the scanned QR itself — leave batchNumber and expiryDate as "" unless explicitly given in the QR.
If you find or recognize the product, set "found": true and fill brandName, genericName (active ingredient/variant/category), dosageForm (closest item form), manufacturer, ean13, stripsPerBox (integer, default 1 for bottles/packs/pieces), tabsPerStrip (integer, default 1 for bottles/packs/pieces), buyPrice (PKR number or 0), retailPrice (PKR number or 0).
If you cannot reliably identify the barcode/QR product, set "found": false.

${contextLines}

Respond ONLY with a valid JSON object matching:
{"found":boolean,"brandName":string,"genericName":string,"dosageForm":string,"manufacturer":string,"ean13":string,"batchNumber":string,"expiryDate":string,"stripsPerBox":number,"tabsPerStrip":number,"buyPrice":number,"retailPrice":number}`,
          config: {
            tools: [{ googleSearch: {} }],
          },
        });

        const extracted = extractJsonObject(searchResp.text ?? '');
        if (extracted) {
          if (!extracted.found && publicMatch.found) {
            res.json(publicMatch);
            return;
          }
          res.json({
            ...publicMatch,
            ...extracted,
            brandName: extracted.brandName || publicMatch.brandName || '',
            genericName: extracted.genericName || publicMatch.genericName || '',
            manufacturer: extracted.manufacturer || publicMatch.manufacturer || '',
            source: extracted.found ? 'AI Barcode & QR Lookup' : publicMatch.source,
          });
          return;
        }
      } catch (searchErr) {
        console.warn('Gemini search lookup fallback:', searchErr instanceof Error ? searchErr.message : searchErr);
      }

      // Structured fallback without search tool if search returned non-JSON or failed
      const fallbackResp = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Parse this scanned ${storeCategory} product QR or barcode data into structured fields. Do not fabricate unknown batch/expiry. Set found=true only if a brand/product name is present or confidently known.\n${contextLines}`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              found: { type: Type.BOOLEAN },
              brandName: { type: Type.STRING },
              genericName: { type: Type.STRING },
              dosageForm: { type: Type.STRING },
              manufacturer: { type: Type.STRING },
              ean13: { type: Type.STRING },
              batchNumber: { type: Type.STRING },
              expiryDate: { type: Type.STRING },
              stripsPerBox: { type: Type.NUMBER },
              tabsPerStrip: { type: Type.NUMBER },
              buyPrice: { type: Type.NUMBER },
              retailPrice: { type: Type.NUMBER },
            },
            required: ['found', 'brandName', 'genericName', 'dosageForm', 'manufacturer'],
          },
        },
      });
      const fallbackRaw = (fallbackResp.text ?? '{}').trim();
      const fallbackParsed =
        extractJsonObject(fallbackRaw) ?? (JSON.parse(fallbackRaw || '{}') as Record<string, unknown>);
      if (!fallbackParsed.found && publicMatch.found) {
        res.json(publicMatch);
        return;
      }
      res.json({ ...publicMatch, ...fallbackParsed });
    } catch (error) {
      console.error('Product enrich error:', error instanceof Error ? error.message : error);
      res.json({ found: false });
    }
  });

  app.post('/api/invoice/parse', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({
          error: 'GEMINI_API_KEY is not configured on the server.',
        });
        return;
      }

      const { imageBase64, mimeType, rawText, catalogNames } = req.body as {
        imageBase64?: string;
        mimeType?: string;
        rawText?: string;
        catalogNames?: string[];
      };

      if (!imageBase64 && !rawText) {
        res.status(400).json({ error: 'Provide an invoice image/file, QR payload, or text to extract.' });
        return;
      }

      let resolvedText = (rawText || '').trim();
      if (resolvedText && /^https?:\/\/\S+$/i.test(resolvedText)) {
        const fetchedUrlContent = await fetchPublicPageText(resolvedText);
        if (fetchedUrlContent) {
          resolvedText = `Invoice QR URL: ${resolvedText}\nFetched Invoice Content:\n${fetchedUrlContent}`;
        }
      }

      const catalogList = Array.isArray(catalogNames) && catalogNames.length > 0
        ? catalogNames.join(', ')
        : 'None yet (empty store catalog)';

      const prompt = `You are an expert pharmaceutical & retail purchase invoice OCR and QR extractor.
Extract the supplier name, invoice number, invoice date, printed total (numeric PKR value), and EVERY medicine/product line item so they can be automatically added to the store catalog & inventory.
Existing store catalog items: ${catalogList}.

For EACH line item extract:
- itemName: full brand name + strength/pack from the bill (e.g. "Augmentin 625mg Duo", "Calpol Syp 60ml").
- matchedCatalogName: exact matching name from Existing store catalog items if it's already in store, otherwise empty string "".
- genericName: active generic / salt ingredient (e.g. "Amoxicillin + Clavulanic Acid", "Paracetamol", "Omeprazole", "Cefixime"). Infer standard generic if medicine is known.
- dosageForm: one of "Tablet", "Capsule", "Suspension", "Injection", "Cream", "Drops".
- manufacturer: pharma manufacturer/company (e.g. "GSK", "Getz Pharma", "Sami Pharma", "Abbott", "Hilton Pharma").
- ean13: barcode/GTIN if visible on bill/QR, else "".
- stripsPerBox: integer strips/packs per box (1 for bottles/syrups/tubes/vials, typically 2, 3, 5, or 10 for tablets/capsules).
- tabsPerStrip: integer tablets/capsules per strip (1 for bottles/syrups/tubes/vials, typically 10 or 14 for tablets/capsules).
- boxes: integer box/pack quantity purchased (minimum 1).
- unitCost: numeric buy/trade price per box in PKR.
- discountPct: discount percentage on that line if printed, else 0.
- discountAmount: fixed discount amount in PKR on that line if printed, else 0.
- retailPrice: printed MRP/retail price per box in PKR (or ~20% markup over unitCost if MRP is not printed).
- batchNumber: exact batch/lot code printed on invoice, or "" if missing (NEVER invent fake batch codes).
- expiryDate: MM/YYYY format, or "" if missing (NEVER invent fake expiry dates).
- confidenceStatus: set "matched" whenever itemName, boxes (>=1), and unitCost (>0) are clearly extracted (EVEN IF it is a new medicine not in the existing catalog — so it is ready to auto-add to store!), set "check_qty" if quantity/cost/batch/expiry is ambiguous or missing, and "unmapped" only if itemName or unitCost is missing/0.
- note: concise summary e.g. "Amoxicillin · 5 Boxes × Rs. 310 · Batch #AG204".`;

      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
      if (imageBase64 && mimeType) {
        parts.push({
          inlineData: {
            mimeType,
            data: imageBase64,
          },
        });
      }
      if (resolvedText) {
        parts.push({ text: `Invoice text / QR payload:\n${resolvedText}` });
      }
      parts.push({ text: prompt });

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              supplierName: { type: Type.STRING },
              invoiceNumber: { type: Type.STRING },
              invoiceDate: { type: Type.STRING },
              printedTotal: { type: Type.NUMBER },
              lines: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    itemName: { type: Type.STRING },
                    matchedCatalogName: { type: Type.STRING },
                    genericName: { type: Type.STRING },
                    dosageForm: { type: Type.STRING },
                    manufacturer: { type: Type.STRING },
                    ean13: { type: Type.STRING },
                    stripsPerBox: { type: Type.NUMBER },
                    tabsPerStrip: { type: Type.NUMBER },
                    boxes: { type: Type.NUMBER },
                    unitCost: { type: Type.NUMBER },
                    discountPct: { type: Type.NUMBER },
                    discountAmount: { type: Type.NUMBER },
                    retailPrice: { type: Type.NUMBER },
                    batchNumber: { type: Type.STRING },
                    expiryDate: { type: Type.STRING },
                    confidenceStatus: { type: Type.STRING },
                    note: { type: Type.STRING },
                  },
                  required: [
                    'itemName',
                    'matchedCatalogName',
                    'genericName',
                    'dosageForm',
                    'manufacturer',
                    'ean13',
                    'stripsPerBox',
                    'tabsPerStrip',
                    'boxes',
                    'unitCost',
                    'discountPct',
                    'discountAmount',
                    'retailPrice',
                    'batchNumber',
                    'expiryDate',
                    'confidenceStatus',
                    'note',
                  ],
                },
              },
            },
            required: ['supplierName', 'invoiceNumber', 'invoiceDate', 'printedTotal', 'lines'],
          },
        },
      });

      const jsonText = (response.text ?? '{}').trim();
      const parsed = (extractJsonObject(jsonText) ?? JSON.parse(jsonText || '{}')) as {
        printedTotal?: number;
        lines?: Array<{ boxes?: number; unitCost?: number; discountAmount?: number; discountPct?: number }>;
      };
      const lines = Array.isArray(parsed.lines) ? parsed.lines : [];
      const recalculatedTotal = Math.round(
        lines.reduce((sum, l) => {
          const lineGross = Math.max(0, Number(l.boxes) || 0) * Math.max(0, Number(l.unitCost) || 0);
          const discAmt =
            Number(l.discountAmount) > 0
              ? Number(l.discountAmount)
              : Number(l.discountPct) > 0
                ? (lineGross * Math.min(100, Number(l.discountPct))) / 100
                : 0;
          return sum + Math.max(0, lineGross - Math.min(lineGross, discAmt));
        }, 0),
      );
      const printedTotal = Math.max(0, Number(parsed.printedTotal) || 0);
      const mismatchDelta = printedTotal > 0 ? Math.abs(printedTotal - recalculatedTotal) : 0;
      res.json({
        ...parsed,
        recalculatedTotal,
        totalMismatch: mismatchDelta > 1,
        mismatchDelta,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to parse invoice via Gemini API';
      console.error('Invoice parse error:', message);
      res.status(500).json({ error: message });
    }
  });

  // ---------------------------------------------------------------------------
  // AI Camera Inventory Entry (Multi-Photo: Front / Back / Barcode)
  // ---------------------------------------------------------------------------
  app.post('/api/product/ai-camera-entry', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({
          error: 'GEMINI_API_KEY is not configured on the server. Enter medicine details manually.',
        });
        return;
      }

      const body = (req.body || {}) as {
        category?: string;
        images?: Array<{ label?: string; imageBase64?: string; mimeType?: string }>;
      };
      const storeCategory = String(body.category || 'Pharmacy').trim() || 'Pharmacy';
      const rawImages = Array.isArray(body.images) ? body.images.slice(0, 3) : [];
      const validImages = rawImages.filter(
        (img) =>
          img &&
          typeof img.imageBase64 === 'string' &&
          img.imageBase64.length > 20 &&
          typeof img.mimeType === 'string' &&
          img.mimeType.startsWith('image/'),
      );

      if (validImages.length === 0) {
        res.status(400).json({ error: 'Provide at least one product packaging or barcode photograph.' });
        return;
      }

      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
      for (const img of validImages) {
        parts.push({
          text: `Photo angle: ${String(img.label || 'pack').slice(0, 24)}`,
        });
        parts.push({
          inlineData: {
            mimeType: img.mimeType!,
            data: img.imageBase64!,
          },
        });
      }

      parts.push({
        text: `You are a strict retail & ${storeCategory} OCR assistant inspecting product packaging photos (front box, back/label, and barcode).
Extract ONLY what is genuinely visible or standard for the exact visible brand:
- brandName: Brand/product name visible on pack (e.g., "Panadol", "CeraVe Cleanser", "Whey Protein"). Empty string "" if unreadable.
- genericName: Active ingredient / variant / flavor / category visible. Empty "" if unclear.
- strength: Strength / volume / weight / size e.g. "500mg", "236ml", "2kg", "XL". Empty "" if not printed.
- manufacturer: Company/manufacturer/brand owner name printed on pack. Empty "" if not visible.
- dosageForm: Closest product form (e.g., "Tablet", "Capsule", "Suspension", "Injection", "Cream", "Drops", "Cosmetic Item", "Serum / Bottle", "Supplement Jar", "Grocery Pack", "Apparel Item", "Electronics Unit", "Retail Unit").
- stripsPerBox: Integer number of inner packs/strips/units per box printed (0 if not readable or 1 for single pack/bottle).
- tabsPerStrip: Integer items/tablets per strip/pack printed (0 if not readable or 1 for single unit).
- printedMrp: Printed Maximum Retail Price / MRP in PKR as a number (0 if not printed/unreadable).
- buyPriceEstimate: Only if cost/TP is printed; otherwise 0 (do not fabricate).
- batchNumber: Exact printed Batch / Lot code ONLY. NEVER invent a fake batch number — return "" if obscured or missing!
- expiryDate: Exact printed Expiry in MM/YYYY format ONLY. NEVER invent a fake expiry date — return "" if obscured or missing!
- barcodeNumber: Exact printed EAN-13 / UPC / GTIN digits if readable, else "".
- unverifiedFields: Array of field names (from: "brandName", "genericName", "strength", "manufacturer", "stripsPerBox", "tabsPerStrip", "printedMrp", "batchNumber", "expiryDate", "barcodeNumber") that were missing, blurry, partially obscured, or uncertain.
- warnings: Array of short plain-English notes flagging any unreadable or missing critical fields (such as missing batch number, missing expiry date, or unreadable MRP).`,
      });

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              brandName: { type: Type.STRING },
              genericName: { type: Type.STRING },
              strength: { type: Type.STRING },
              manufacturer: { type: Type.STRING },
              dosageForm: { type: Type.STRING },
              stripsPerBox: { type: Type.NUMBER },
              tabsPerStrip: { type: Type.NUMBER },
              printedMrp: { type: Type.NUMBER },
              buyPriceEstimate: { type: Type.NUMBER },
              batchNumber: { type: Type.STRING },
              expiryDate: { type: Type.STRING },
              barcodeNumber: { type: Type.STRING },
              unverifiedFields: { type: Type.ARRAY, items: { type: Type.STRING } },
              warnings: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: [
              'brandName',
              'genericName',
              'strength',
              'manufacturer',
              'dosageForm',
              'stripsPerBox',
              'tabsPerStrip',
              'printedMrp',
              'buyPriceEstimate',
              'batchNumber',
              'expiryDate',
              'barcodeNumber',
              'unverifiedFields',
              'warnings',
            ],
          },
        },
      });

      const cameraRaw = (response.text ?? '{}').trim();
      const parsed = (extractJsonObject(cameraRaw) ?? JSON.parse(cameraRaw || '{}')) as Record<string, unknown>;
      const unverified = new Set<string>(
        Array.isArray(parsed.unverifiedFields) ? parsed.unverifiedFields.map(String) : [],
      );
      if (!String(parsed.batchNumber || '').trim()) unverified.add('batchNumber');
      if (!String(parsed.expiryDate || '').trim()) unverified.add('expiryDate');
      if (!(Number(parsed.printedMrp) > 0)) unverified.add('printedMrp');
      if (!String(parsed.brandName || '').trim()) unverified.add('brandName');

      res.json({
        ...parsed,
        unverifiedFields: Array.from(unverified),
        warnings: Array.isArray(parsed.warnings) ? parsed.warnings.map(String) : [],
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'AI camera extraction failed';
      console.error('AI camera entry error:', message);
      res.status(500).json({ error: message });
    }
  });

  // ---------------------------------------------------------------------------
  // Server-Side Sale & Discount Authorization Validator
  // ---------------------------------------------------------------------------
  app.post('/api/sales/validate', (req, res) => {
    try {
      const body = (req.body || {}) as {
        items?: CartItem[];
        invoiceDiscountMode?: 'pct' | 'rs';
        invoiceDiscountValue?: number;
        amountReceived?: number;
        role?: UserRole;
        policy?: Partial<DiscountPolicy>;
        managerOverridePin?: string;
      };

      const cart = Array.isArray(body.items) ? body.items : [];
      if (cart.length === 0) {
        res.status(400).json({ error: 'Cart cannot be empty.' });
        return;
      }

      const totals = calculateBillTotals({
        cart,
        invoiceDiscountMode: body.invoiceDiscountMode === 'rs' ? 'rs' : 'pct',
        invoiceDiscountValue: Math.max(0, Number(body.invoiceDiscountValue) || 0),
        amountReceived:
          body.amountReceived !== undefined ? Math.max(0, Number(body.amountReceived) || 0) : undefined,
      });

      const role: UserRole =
        body.role === 'Owner' || body.role === 'Manager' ? body.role : 'Cashier';
      const effectivePolicy: DiscountPolicy = {
        maxCashierPct:
          typeof body.policy?.maxCashierPct === 'number'
            ? Math.min(100, Math.max(0, body.policy.maxCashierPct))
            : DEFAULT_DISCOUNT_POLICY.maxCashierPct,
        maxManagerPct:
          typeof body.policy?.maxManagerPct === 'number'
            ? Math.min(100, Math.max(0, body.policy.maxManagerPct))
            : DEFAULT_DISCOUNT_POLICY.maxManagerPct,
        approvalPin:
          typeof body.policy?.approvalPin === 'string' && body.policy.approvalPin.trim()
            ? body.policy.approvalPin.trim()
            : DEFAULT_DISCOUNT_POLICY.approvalPin,
      };

      const perm = checkDiscountPermission({
        role,
        requestedDiscountPct: totals.effectiveDiscountPct,
        policy: effectivePolicy,
      });

      const pinMatches =
        Boolean(body.managerOverridePin) &&
        String(body.managerOverridePin).trim() === effectivePolicy.approvalPin;

      const authorized = perm.allowed || pinMatches;
      res.json({
        authorized,
        requiresApproval: perm.requiresApproval && !pinMatches,
        limitPct: perm.limitPct,
        totals,
      });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Invalid sale payload',
      });
    }
  });

  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err instanceof SyntaxError && 'body' in (err as unknown as Record<string, unknown>)) {
      res.status(400).json({ error: 'Invalid JSON request payload.' });
      return;
    }
    next(err);
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: hmrDisabled ? false : { server: httpServer },
        hmr: hmrDisabled ? false : { server: httpServer },
      },
      appType: 'spa',
    });

    if (hmrDisabled) {
      app.use('/@vite/client', async (req, res, next) => {
        try {
          const result = await vite.transformRequest(req.originalUrl || '/@vite/client');
          if (result?.code) {
            const patched = result.code
              .replace(
                'transport.connect(createHMRHandler(handleMessage));',
                '/* HMR disabled */',
              )
              .replace(
                'else throw new SendBeforeConnectError("send was called before connect");',
                'else return;',
              );
            res.type('application/javascript').send(patched);
            return;
          }
        } catch {
          // Fall through to Vite middleware on unexpected lookup format
        }
        next();
      });
    }

    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('sw.js') || filePath.endsWith('manifest.webmanifest')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      }),
    );
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API route not found.' });
        return;
      }
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`SMARTBIZ server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
