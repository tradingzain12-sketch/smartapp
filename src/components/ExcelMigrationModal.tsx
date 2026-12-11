import { useMemo, useRef, useState } from 'react';
import type { BusinessCategory, Product, StoreConfig, UdharRecord } from '../types';
import {
  autoMapProductColumns,
  autoMapUdharColumns,
  buildProductMigrationPreview,
  buildUdharMigrationPreview,
  cellToString,
  detectHeaderRowIndex,
  detectSheetTargetMode,
  downloadPharmacyExcelTemplate,
  exportInventoryToExcel,
  type ParsedWorkbook,
  parseSpreadsheetFile,
  PRODUCT_MAPPING_FIELDS,
  type ProductColumnMapping,
  type ProductMigrationRow,
  UDHAR_MAPPING_FIELDS,
  type UdharColumnMapping,
  type UdharMigrationDraft,
} from '../utils/excelMigration';

export interface BulkMigrationPayload {
  fileName: string;
  sheetName: string;
  products: ProductMigrationRow[];
  udharDrafts: UdharMigrationDraft[];
  onProgress?: (done: number, total: number) => void;
}

export interface BulkMigrationResult {
  addedProducts: number;
  updatedProducts: number;
  addedUdhar: number;
  syncedOnline: boolean;
}

interface ExcelMigrationModalProps {
  store: StoreConfig;
  businessCategory: BusinessCategory;
  existingProducts: Product[];
  existingUdhar?: UdharRecord[];
  onRunMigration: (payload: BulkMigrationPayload) => Promise<BulkMigrationResult>;
  onClose: () => void;
}

export function ExcelMigrationModal({
  store,
  businessCategory,
  existingProducts,
  existingUdhar = [],
  onRunMigration,
  onClose,
}: ExcelMigrationModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [workbook, setWorkbook] = useState<ParsedWorkbook | null>(null);
  const [selectedSheetIdx, setSelectedSheetIdx] = useState(0);
  const [headerRowIndex, setHeaderRowIndex] = useState(0);
  const [importMode, setImportMode] = useState<'products' | 'udhar'>('products');
  const [productMapping, setProductMapping] = useState<ProductColumnMapping>({});
  const [udharMapping, setUdharMapping] = useState<UdharColumnMapping>({});
  const [mergeDuplicates, setMergeDuplicates] = useState(true);
  const [defaultDepartment, setDefaultDepartment] = useState<'auto' | 'Medicines' | 'Cosmetics'>('auto');
  const [showColumnMapper, setShowColumnMapper] = useState(false);

  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [resultSummary, setResultSummary] = useState<BulkMigrationResult | null>(null);

  const isPharmacy = businessCategory === 'Pharmacy';

  const currentSheet = workbook?.sheets[selectedSheetIdx] ?? null;

  const headers = useMemo(() => {
    if (!currentSheet) return [];
    const headerRow = currentSheet.rows[headerRowIndex] || [];
    const maxCols = Math.max(
      headerRow.length,
      ...currentSheet.rows.slice(headerRowIndex, headerRowIndex + 10).map((r) => r.length),
    );
    return Array.from({ length: maxCols }, (_, idx) => {
      const label = cellToString(headerRow[idx]);
      return label || `Column ${idx + 1}`;
    });
  }, [currentSheet, headerRowIndex]);

  const applySheetAutoDetection = (sheetRows: ParsedWorkbook['sheets'][number]['rows'], rowIdxOverride?: number) => {
    const detectedRow = rowIdxOverride ?? detectHeaderRowIndex(sheetRows);
    setHeaderRowIndex(detectedRow);
    const headerCells = sheetRows[detectedRow] || [];
    const headerNames = headerCells.map((c, idx) => cellToString(c) || `Column ${idx + 1}`);
    const mode = detectSheetTargetMode(headerNames);
    setImportMode(mode);
    setProductMapping(autoMapProductColumns(headerNames));
    setUdharMapping(autoMapUdharColumns(headerNames));
  };

  const handleFileChange = async (file: File | undefined) => {
    if (!file) return;
    setParsing(true);
    setParseError(null);
    setResultSummary(null);
    try {
      const parsed = await parseSpreadsheetFile(file);
      setWorkbook(parsed);
      setSelectedSheetIdx(0);
      if (parsed.sheets[0]) {
        applySheetAutoDetection(parsed.sheets[0].rows);
      }
    } catch (err) {
      setWorkbook(null);
      setParseError(
        err instanceof Error
          ? err.message
          : 'Excel file read nahi ho saki. Please .xlsx ya .csv format check karein.',
      );
    } finally {
      setParsing(false);
    }
  };

  const handleSelectSheet = (idx: number) => {
    if (!workbook || !workbook.sheets[idx]) return;
    setSelectedSheetIdx(idx);
    applySheetAutoDetection(workbook.sheets[idx].rows);
  };

  const handleHeaderRowChange = (nextIdx: number) => {
    if (!currentSheet) return;
    const bounded = Math.max(0, Math.min(currentSheet.rows.length - 1, nextIdx));
    applySheetAutoDetection(currentSheet.rows, bounded);
  };

  const productPreview = useMemo(() => {
    if (!currentSheet || importMode !== 'products') return null;
    return buildProductMigrationPreview({
      rows: currentSheet.rows,
      headerRowIndex,
      mapping: productMapping,
      existingProducts,
      businessCategory,
      mergeDuplicates,
      defaultDepartment: defaultDepartment === 'auto' ? undefined : defaultDepartment,
    });
  }, [
    currentSheet,
    importMode,
    headerRowIndex,
    productMapping,
    existingProducts,
    businessCategory,
    mergeDuplicates,
    defaultDepartment,
  ]);

  const udharPreview = useMemo(() => {
    if (!currentSheet || importMode !== 'udhar') return null;
    return buildUdharMigrationPreview({
      rows: currentSheet.rows,
      headerRowIndex,
      mapping: udharMapping,
    });
  }, [currentSheet, importMode, headerRowIndex, udharMapping]);

  const readyCount =
    importMode === 'products'
      ? (productPreview?.validRows.length ?? 0)
      : (udharPreview?.validRows.length ?? 0);

  const handleConfirmImport = async () => {
    if (!workbook || !currentSheet || readyCount === 0 || importing) return;
    setImporting(true);
    setParseError(null);
    setProgress({ done: 0, total: readyCount });
    try {
      const res = await onRunMigration({
        fileName: workbook.fileName,
        sheetName: currentSheet.name,
        products: importMode === 'products' ? productPreview?.validRows ?? [] : [],
        udharDrafts: importMode === 'udhar' ? udharPreview?.validRows ?? [] : [],
        onProgress: (done, total) => setProgress({ done, total }),
      });
      setResultSummary(res);
    } catch (err) {
      setParseError(
        err instanceof Error
          ? err.message
          : 'Import save karte waqt masla aya. Please internet/permission check karein.',
      );
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-gutter-sm sm:p-gutter-md"
      role="dialog"
      aria-modal="true"
      aria-label="Shift Pharmacy from Excel"
    >
      <div className="w-full max-w-3xl max-h-[92vh] overflow-y-auto rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md">
        <header className="flex items-start justify-between gap-gutter-sm border-b border-light-outline-variant dark:border-dark-outline-variant pb-gutter-sm">
          <div>
            <h3 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
              Shift Whole Pharmacy from Excel
            </h3>
            <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Upload your existing Excel (.xlsx, .csv, .xls) to import medicines, cosmetics, stock, prices, expiry & Udhar Khata in one go.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Excel migration modal"
            className="min-w-10 min-h-10 rounded border border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-center shrink-0"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              close
            </span>
          </button>
        </header>

        {resultSummary ? (
          <section className="flex flex-col gap-gutter-md py-gutter-sm">
            <div className="rounded bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container p-gutter-md flex items-start gap-gutter-sm">
              <span className="material-symbols-outlined text-headline-md shrink-0" aria-hidden="true">
                check_circle
              </span>
              <div className="flex flex-col gap-1">
                <p className="font-title text-title-md">
                  Pharmacy Migration Complete!
                </p>
                <p className="font-body text-body-md">
                  {resultSummary.addedProducts > 0 && `${resultSummary.addedProducts} new items added · `}
                  {resultSummary.updatedProducts > 0 && `${resultSummary.updatedProducts} existing items restocked/updated · `}
                  {resultSummary.addedUdhar > 0 && `${resultSummary.addedUdhar} Udhar accounts imported · `}
                  {resultSummary.syncedOnline
                    ? 'Synced to cloud database.'
                    : 'Saved locally & will sync automatically.'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-gutter-sm">
              {workbook && workbook.sheets.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    setResultSummary(null);
                    const nextIdx = (selectedSheetIdx + 1) % workbook.sheets.length;
                    handleSelectSheet(nextIdx);
                  }}
                  className="min-h-11 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-md"
                >
                  Import Another Sheet ({workbook.sheets[(selectedSheetIdx + 1) % workbook.sheets.length]?.name})
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="min-h-11 px-gutter-lg rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-lg"
              >
                Done
              </button>
            </div>
          </section>
        ) : (
          <>
            {/* File Upload + Template + Backup Bar */}
            <section className="flex flex-col gap-gutter-sm">
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xlsm,.csv,.tsv,.txt,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  void handleFileChange(file);
                  e.target.value = '';
                }}
              />

              <div className="rounded border-2 border-dashed border-light-primary/50 dark:border-dark-primary/50 bg-light-surface-container-low dark:bg-dark-surface-container-low p-gutter-md flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-sm">
                <div className="min-w-0">
                  <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface truncate">
                    {workbook ? `Loaded: ${workbook.fileName}` : 'Choose your Pharmacy Excel / CSV file'}
                  </p>
                  <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {workbook
                      ? `${workbook.sheets.length} sheet(s) found · Smart auto-column matching active`
                      : 'Supports .xlsx, .csv, .tsv & software .xls exports (Products + Udhar Khata)'}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={parsing}
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-11 px-gutter-md rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-md inline-flex items-center justify-center gap-gutter-xs shrink-0"
                >
                  <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                    upload_file
                  </span>
                  <span>{parsing ? 'Reading File...' : workbook ? 'Change File' : 'Upload Excel / CSV'}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-gutter-xs">
                <button
                  type="button"
                  disabled={exporting}
                  onClick={async () => {
                    setExporting(true);
                    try {
                      await downloadPharmacyExcelTemplate(businessCategory);
                    } finally {
                      setExporting(false);
                    }
                  }}
                  className="min-h-10 px-gutter-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest font-label text-label-sm inline-flex items-center gap-1"
                >
                  <span className="material-symbols-outlined text-title-sm" aria-hidden="true">
                    download
                  </span>
                  <span>Download Sample Excel Template (.xlsx)</span>
                </button>

                {existingProducts.length > 0 && (
                  <button
                    type="button"
                    disabled={exporting}
                    onClick={async () => {
                      setExporting(true);
                      try {
                        await exportInventoryToExcel({
                          store,
                          products: existingProducts,
                          udharRecords: existingUdhar,
                        });
                      } finally {
                        setExporting(false);
                      }
                    }}
                    className="min-h-10 px-gutter-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest font-label text-label-sm inline-flex items-center gap-1"
                  >
                    <span className="material-symbols-outlined text-title-sm" aria-hidden="true">
                      table_view
                    </span>
                    <span>Export Current Stock ({existingProducts.length})</span>
                  </button>
                )}
              </div>

              {parseError && (
                <div
                  role="alert"
                  className="rounded bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container px-gutter-md py-gutter-sm font-body text-body-md"
                >
                  {parseError}
                </div>
              )}
            </section>

            {/* Sheet & Mapping Workspace */}
            {workbook && currentSheet && (
              <>
                <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-xs">
                  {workbook.sheets.length > 1 && (
                    <label className="flex flex-col gap-1">
                      <span className="font-label text-label-sm">Excel Sheet Tab</span>
                      <select
                        value={selectedSheetIdx}
                        onChange={(e) => handleSelectSheet(Number(e.target.value))}
                        className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
                      >
                        {workbook.sheets.map((s, idx) => (
                          <option key={`${s.name}-${idx}`} value={idx}>
                            {s.name} ({s.rows.length} rows)
                          </option>
                        ))}
                      </select>
                    </label>
                  )}

                  <label className="flex flex-col gap-1">
                    <span className="font-label text-label-sm">Import As</span>
                    <select
                      value={importMode}
                      onChange={(e) => setImportMode(e.target.value as 'products' | 'udhar')}
                      className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
                    >
                      <option value="products">Products & Stock Catalog</option>
                      <option value="udhar">Customer Udhar Khata</option>
                    </select>
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="font-label text-label-sm">Header Row</span>
                    <select
                      value={headerRowIndex}
                      onChange={(e) => handleHeaderRowChange(Number(e.target.value))}
                      className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
                    >
                      {currentSheet.rows.slice(0, 8).map((r, idx) => (
                        <option key={idx} value={idx}>
                          Row {idx + 1}: {r.slice(0, 3).map(cellToString).filter(Boolean).join(' · ') || 'Empty'}
                        </option>
                      ))}
                    </select>
                  </label>

                  {importMode === 'products' && isPharmacy && (
                    <label className="flex flex-col gap-1">
                      <span className="font-label text-label-sm">Department Routing</span>
                      <select
                        value={defaultDepartment}
                        onChange={(e) =>
                          setDefaultDepartment(e.target.value as 'auto' | 'Medicines' | 'Cosmetics')
                        }
                        className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
                      >
                        <option value="auto">Auto-Detect Medicines / Cosmetics</option>
                        <option value="Medicines">All Medicines</option>
                        <option value="Cosmetics">All Cosmetics Session</option>
                      </select>
                    </label>
                  )}
                </section>

                {/* Options + Column Mapper Toggle */}
                <section className="flex flex-wrap items-center justify-between gap-gutter-sm">
                  {importMode === 'products' ? (
                    <label className="inline-flex items-center gap-gutter-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={mergeDuplicates}
                        onChange={(e) => setMergeDuplicates(e.target.checked)}
                        className="w-4 h-4 accent-light-primary"
                      />
                      <span className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
                        Merge & restock existing matching barcodes/names
                      </span>
                    </label>
                  ) : (
                    <span className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Imports pending/partial Khata balances directly to your Udhar Ledger.
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={() => setShowColumnMapper((prev) => !prev)}
                    className="min-h-9 px-gutter-sm rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm inline-flex items-center gap-1"
                  >
                    <span className="material-symbols-outlined text-title-sm" aria-hidden="true">
                      tune
                    </span>
                    <span>{showColumnMapper ? 'Hide Column Mapping' : 'Adjust Column Mapping'}</span>
                  </button>
                </section>

                {/* Interactive Column Mapping */}
                {showColumnMapper && (
                  <section className="rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant p-gutter-sm grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-gutter-xs">
                    {importMode === 'products'
                      ? PRODUCT_MAPPING_FIELDS.map((field) => (
                          <label key={field.key} className="flex flex-col gap-1">
                            <span className="font-label text-label-sm">{field.label}</span>
                            <select
                              value={productMapping[field.key] ?? ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                setProductMapping((prev) => ({
                                  ...prev,
                                  [field.key]: val === '' ? undefined : Number(val),
                                }));
                              }}
                              className="min-h-9 px-gutter-xs rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
                            >
                              <option value="">-- Not Mapped --</option>
                              {headers.map((h, idx) => (
                                <option key={`${h}-${idx}`} value={idx}>
                                  {h}
                                </option>
                              ))}
                            </select>
                          </label>
                        ))
                      : UDHAR_MAPPING_FIELDS.map((field) => (
                          <label key={field.key} className="flex flex-col gap-1">
                            <span className="font-label text-label-sm">{field.label}</span>
                            <select
                              value={udharMapping[field.key] ?? ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                setUdharMapping((prev) => ({
                                  ...prev,
                                  [field.key]: val === '' ? undefined : Number(val),
                                }));
                              }}
                              className="min-h-9 px-gutter-xs rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
                            >
                              <option value="">-- Not Mapped --</option>
                              {headers.map((h, idx) => (
                                <option key={`${h}-${idx}`} value={idx}>
                                  {h}
                                </option>
                              ))}
                            </select>
                          </label>
                        ))}
                  </section>
                )}

                {/* Summary Metrics Strip */}
                {importMode === 'products' && productPreview && (
                  <section className="grid grid-cols-3 gap-gutter-xs">
                    <div className="rounded border border-light-outline-variant dark:border-dark-outline-variant p-gutter-sm">
                      <p className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        New Items
                      </p>
                      <p className="font-headline text-title-lg text-light-primary dark:text-dark-primary tabular-nums">
                        {productPreview.createCount}
                      </p>
                    </div>
                    <div className="rounded border border-light-outline-variant dark:border-dark-outline-variant p-gutter-sm">
                      <p className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        Restock / Merge
                      </p>
                      <p className="font-headline text-title-lg text-light-success dark:text-dark-success tabular-nums">
                        {productPreview.updateCount}
                      </p>
                    </div>
                    <div className="rounded border border-light-outline-variant dark:border-dark-outline-variant p-gutter-sm">
                      <p className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        Skipped Rows
                      </p>
                      <p className="font-headline text-title-lg text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">
                        {productPreview.skippedRows.length}
                      </p>
                    </div>
                  </section>
                )}

                {importMode === 'udhar' && udharPreview && (
                  <section className="grid grid-cols-2 gap-gutter-xs">
                    <div className="rounded border border-light-outline-variant dark:border-dark-outline-variant p-gutter-sm">
                      <p className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        Udhar Accounts Ready
                      </p>
                      <p className="font-headline text-title-lg text-light-primary dark:text-dark-primary tabular-nums">
                        {udharPreview.validRows.length}
                      </p>
                    </div>
                    <div className="rounded border border-light-outline-variant dark:border-dark-outline-variant p-gutter-sm">
                      <p className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        Skipped Rows
                      </p>
                      <p className="font-headline text-title-lg text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">
                        {udharPreview.skippedRows.length}
                      </p>
                    </div>
                  </section>
                )}

                {/* Preview Table */}
                <section className="rounded border border-light-outline-variant dark:border-dark-outline-variant overflow-x-auto">
                  {importMode === 'products' && productPreview ? (
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-light-surface-container-low dark:bg-dark-surface-container-low border-b border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm">
                          <th className="p-gutter-xs">Action</th>
                          <th className="p-gutter-xs">Product</th>
                          <th className="p-gutter-xs">Stock</th>
                          <th className="p-gutter-xs">Buy / Retail</th>
                          <th className="p-gutter-xs">Exp · Dept</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant font-body text-body-md">
                        {productPreview.validRows.slice(0, 8).map((item) => (
                          <tr key={`${item.rowNumber}-${item.productInput.brandName}`}>
                            <td className="p-gutter-xs font-label text-label-sm">
                              <span
                                className={
                                  item.action === 'update'
                                    ? 'text-light-success dark:text-dark-success'
                                    : 'text-light-primary dark:text-dark-primary'
                                }
                              >
                                {item.action === 'update' ? 'Restock' : 'New'}
                              </span>
                            </td>
                            <td className="p-gutter-xs">
                              <p className="font-title text-title-sm">{item.productInput.brandName}</p>
                              <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                {item.productInput.dosageForm} · {item.productInput.ean13}
                              </p>
                            </td>
                            <td className="p-gutter-xs font-mono text-mono-sm tabular-nums">
                              {item.productInput.boxesOnHand} box ({item.productInput.totalUnitsOnHand} {item.productInput.unitLabel})
                            </td>
                            <td className="p-gutter-xs font-mono text-mono-sm tabular-nums">
                              Rs. {Math.round(item.productInput.buyPrice)} / {Math.round(item.productInput.retailPrice)}
                            </td>
                            <td className="p-gutter-xs font-mono text-mono-sm">
                              {item.productInput.expiryDate}
                              {item.productInput.department ? ` · ${item.productInput.department}` : ''}
                            </td>
                          </tr>
                        ))}
                        {productPreview.validRows.length === 0 && (
                          <tr>
                            <td colSpan={5} className="p-gutter-md text-center text-light-on-surface-variant dark:text-dark-on-surface-variant">
                              No valid product rows mapped yet. Click "Adjust Column Mapping" to match Name & Price columns.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  ) : udharPreview ? (
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-light-surface-container-low dark:bg-dark-surface-container-low border-b border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm">
                          <th className="p-gutter-xs">Customer</th>
                          <th className="p-gutter-xs">Phone</th>
                          <th className="p-gutter-xs">Total</th>
                          <th className="p-gutter-xs">Paid</th>
                          <th className="p-gutter-xs">Balance Due</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant font-body text-body-md">
                        {udharPreview.validRows.slice(0, 8).map((row) => (
                          <tr key={`${row.rowNumber}-${row.customerName}`}>
                            <td className="p-gutter-xs font-title text-title-sm">{row.customerName}</td>
                            <td className="p-gutter-xs font-mono text-mono-sm">{row.customerPhone || '—'}</td>
                            <td className="p-gutter-xs font-mono text-mono-sm tabular-nums">Rs. {row.totalAmount.toLocaleString()}</td>
                            <td className="p-gutter-xs font-mono text-mono-sm tabular-nums">Rs. {row.paidAmount.toLocaleString()}</td>
                            <td className="p-gutter-xs font-mono text-mono-sm tabular-nums text-light-error dark:text-dark-error">
                              Rs. {row.balanceAmount.toLocaleString()}
                            </td>
                          </tr>
                        ))}
                        {udharPreview.validRows.length === 0 && (
                          <tr>
                            <td colSpan={5} className="p-gutter-md text-center text-light-on-surface-variant dark:text-dark-on-surface-variant">
                              No Udhar rows mapped. Click "Adjust Column Mapping" to map Customer Name & Balance Due.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  ) : null}
                </section>

                {importing && progress && (
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between font-mono text-mono-sm">
                      <span>Shifting records to SMARTBIZ...</span>
                      <span className="tabular-nums">
                        {progress.done} / {progress.total}
                      </span>
                    </div>
                    <div className="w-full h-2 rounded bg-light-surface-container-high dark:bg-dark-surface-container-high overflow-hidden">
                      <div
                        className="h-full bg-light-primary dark:bg-dark-primary transition-all"
                        style={{
                          width: `${Math.min(100, Math.round((progress.done / Math.max(1, progress.total)) * 100))}%`,
                        }}
                      />
                    </div>
                  </div>
                )}

                <footer className="flex flex-wrap items-center justify-between gap-gutter-sm pt-gutter-xs border-t border-light-outline-variant dark:border-dark-outline-variant">
                  <button
                    type="button"
                    disabled={importing}
                    onClick={onClose}
                    className="min-h-11 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-md"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={importing || readyCount === 0}
                    onClick={handleConfirmImport}
                    className="min-h-11 px-gutter-lg rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-lg disabled:opacity-50 inline-flex items-center gap-gutter-xs"
                  >
                    <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                      bolt
                    </span>
                    <span>
                      {importing
                        ? 'Importing...'
                        : `Shift to SMARTBIZ (${readyCount.toLocaleString()} ${importMode === 'products' ? 'Items' : 'Accounts'})`}
                    </span>
                  </button>
                </footer>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
