import { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  FileSpreadsheet,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  Plus,
  Loader2,
  Table as TableIcon,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';

export type ImportFieldKey =
  | 'code'
  | 'name'
  | 'price'
  | 'description'
  | 'stock_quantity'
  | 'low_stock_threshold'
  | 'category'
  | 'image_url';

export type ColumnMapping = Record<ImportFieldKey, number | null>;

export interface ParsedExcelRow {
  rowNum: number;
  code: string;
  name: string;
  price: number;
  description: string | null;
  stock_quantity: number;
  low_stock_threshold: number;
  category: string;
  image_url: string | null;
  isExisting: boolean;
  validationError?: string;
}

export interface ExcelImportPayload {
  rows: ParsedExcelRow[];
  totalRows: number;
  skippedEmptyRows: number;
  combinePriceWithSeries: boolean;
}

interface FieldDefinition {
  key: ImportFieldKey;
  label: string;
  required?: boolean;
  hint: string;
  keywords: string[];
}

const FIELD_DEFINITIONS: FieldDefinition[] = [
  {
    key: 'code',
    label: 'الكود / الباركود',
    required: true,
    hint: 'إجباري - يحدد المنتج ويستبدل القديم إذا كان نفس الكود موجوداً',
    keywords: ['الكود', 'كود', 'الباركود', 'باركود', 'رمز', 'رقم الصنف', 'code', 'barcode', 'sku', 'id'],
  },
  {
    key: 'name',
    label: 'اسم المنتج',
    required: true,
    hint: 'إجباري - اسم أو صنف المنتج',
    keywords: ['الاسم', 'اسم المنتج', 'اسم الصنف', 'اسم', 'الصنف', 'صنف', 'المنتج', 'منتج', 'name', 'title', 'product', 'item'],
  },
  {
    key: 'price',
    label: 'السعر',
    hint: 'اختياري - الافتراضي 0 إذا لم يُحدد',
    keywords: ['السعر', 'سعر البيع', 'سعر القطعة', 'سعر الثري', 'سعر', 'price', 'cost', 'amount'],
  },
  {
    key: 'stock_quantity',
    label: 'الكمية / المخزون',
    hint: 'اختياري - عدد القطع في المخزون (الافتراضي 0)',
    keywords: [
      'الكمية (قطع ليس ثريهات)',
      'قطع ليس ثريهات',
      'الكمية',
      'كمية',
      'المخزون',
      'مخزون',
      'الرصيد',
      'رصيد',
      'العدد',
      'عدد القطع',
      'stock',
      'quantity',
      'qty',
    ],
  },
  {
    key: 'description',
    label: 'الوصف / السعر على عدد الثري',
    hint: 'اختياري - مثل 780/5 أو عدد الثري فقط أو وصف نصي',
    keywords: ['السعر/عدد الثري', 'عدد الثري', 'الثري', 'ثري', 'سيرى', 'السيرى', 'الوصف', 'وصف', 'ملاحظات', 'description', 'desc', 'notes', 'pack'],
  },
  {
    key: 'category',
    label: 'التصنيف / المجموعة / المقاس',
    hint: 'اختياري - إذا كُتب يوضع في مجموعته، وإذا تُرك فارغاً يضاف بدون تصنيف',
    keywords: ['المجموعه', 'المجموعة', 'مجموعة', 'مجموعه', 'المقاس', 'مقاس', 'التصنيف', 'تصنيف', 'الفئة', 'فئة', 'القسم', 'قسم', 'group', 'size', 'category', 'cat', 'type'],
  },
  {
    key: 'low_stock_threshold',
    label: 'حد التنبيه',
    hint: 'اختياري - الافتراضي 10 قطع إذا لم يُحدد',
    keywords: ['حد التنبيه', 'التنبيه', 'تنبيه', 'الحد الأدنى', 'threshold', 'min_stock', 'alert'],
  },
  {
    key: 'image_url',
    label: 'رابط الصورة',
    hint: 'اختياري - رابط URL لصورة المنتج إن وجد',
    keywords: ['رابط الصورة', 'الصورة', 'صورة', 'image', 'image_url', 'img', 'photo', 'url'],
  },
];

const EMPTY_MAPPING: ColumnMapping = {
  code: null,
  name: null,
  price: null,
  description: null,
  stock_quantity: null,
  low_stock_threshold: null,
  category: null,
  image_url: null,
};

// Convert Arabic-Indic digits to Western digits
const normalizeDigits = (val: string): string => {
  return val
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
};

const parseSmartFloat = (val: any): number => {
  if (val === null || val === undefined) return 0;
  if (typeof val === 'number') return isFinite(val) ? val : 0;
  const normalized = normalizeDigits(String(val))
    .replace(/,/g, '')
    .replace(/٬/g, '')
    .replace(/٫/g, '.')
    .trim();
  const match = normalized.match(/-?\d+(\.\d+)?/);
  if (!match) return 0;
  const parsed = parseFloat(match[0]);
  return isFinite(parsed) ? parsed : 0;
};

const parseSmartInt = (val: any, fallback = 0): number => {
  if (val === null || val === undefined) return fallback;
  if (String(val).trim() === '') return fallback;
  const num = parseSmartFloat(val);
  return isFinite(num) ? Math.round(num) : fallback;
};

const cleanCellString = (val: any): string => {
  if (val === null || val === undefined) return '';
  return String(val).replace(/\s+/g, ' ').trim();
};

const cleanCodeString = (val: any): string => {
  if (val === null || val === undefined) return '';
  const str = normalizeDigits(String(val)).trim();
  // Remove trailing ".0" artifact from numeric Excel cells
  if (/^\d+\.0+$/.test(str)) {
    return str.replace(/\.0+$/, '');
  }
  return str;
};

const columnIndexToLetter = (index: number): string => {
  let letter = '';
  let n = index;
  while (n >= 0) {
    letter = String.fromCharCode((n % 26) + 65) + letter;
    n = Math.floor(n / 26) - 1;
  }
  return letter;
};

const normalizeHeaderForMatch = (header: string): string => {
  return header
    .trim()
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\s_\-]+/g, ' ');
};

const autoDetectHeaderRow = (matrix: any[][]): number => {
  const maxCheck = Math.min(matrix.length, 15);
  let bestRow = 0;
  let bestScore = -1;

  for (let r = 0; r < maxCheck; r++) {
    const row = matrix[r] || [];
    const nonEmpty = row.filter((c) => cleanCellString(c) !== '');
    if (nonEmpty.length === 0) continue;

    let score = nonEmpty.length;
    // Bonus if cells match known header keywords
    for (const cell of nonEmpty) {
      const norm = normalizeHeaderForMatch(cleanCellString(cell));
      const matchesAny = FIELD_DEFINITIONS.some((f) =>
        f.keywords.some((kw) => {
          const nkw = normalizeHeaderForMatch(kw);
          return norm === nkw || (nkw.length >= 3 && norm.includes(nkw));
        })
      );
      if (matchesAny) score += 5;
    }

    if (score > bestScore) {
      bestScore = score;
      bestRow = r;
    }
  }

  return bestRow;
};

const autoGuessMapping = (headers: string[], hasHeaderRow: boolean): ColumnMapping => {
  const mapping: ColumnMapping = { ...EMPTY_MAPPING };
  if (!hasHeaderRow) return mapping;

  const usedIndices = new Set<number>();

  // Pass 1: exact normalized match
  for (const field of FIELD_DEFINITIONS) {
    for (let idx = 0; idx < headers.length; idx++) {
      if (usedIndices.has(idx)) continue;
      const h = normalizeHeaderForMatch(headers[idx]);
      if (!h) continue;
      const exact = field.keywords.some((kw) => normalizeHeaderForMatch(kw) === h);
      if (exact) {
        mapping[field.key] = idx;
        usedIndices.add(idx);
        break;
      }
    }
  }

  // Pass 2: partial contains match for unmapped fields
  for (const field of FIELD_DEFINITIONS) {
    if (mapping[field.key] !== null) continue;
    for (let idx = 0; idx < headers.length; idx++) {
      if (usedIndices.has(idx)) continue;
      const h = normalizeHeaderForMatch(headers[idx]);
      if (!h) continue;
      const partial = field.keywords.some((kw) => {
        const nkw = normalizeHeaderForMatch(kw);
        return nkw.length >= 3 && (h.includes(nkw) || (h.length >= 3 && nkw.includes(h)));
      });
      if (partial) {
        mapping[field.key] = idx;
        usedIndices.add(idx);
        break;
      }
    }
  }

  return mapping;
};

interface ExcelImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workbook: XLSX.WorkBook | null;
  fileName: string;
  existingCodes: Set<string>;
  isImporting: boolean;
  importProgress: { current: number; total: number } | null;
  onConfirmImport: (payload: ExcelImportPayload) => void;
}

const ExcelImportDialog = ({
  open,
  onOpenChange,
  workbook,
  fileName,
  existingCodes,
  isImporting,
  importProgress,
  onConfirmImport,
}: ExcelImportDialogProps) => {
  const [selectedSheet, setSelectedSheet] = useState<string>('');
  const [headerRowIndex, setHeaderRowIndex] = useState<number>(0); // -1 means no header row
  const [mapping, setMapping] = useState<ColumnMapping>({ ...EMPTY_MAPPING });
  const [combinePriceWithSeries, setCombinePriceWithSeries] = useState<boolean>(true);

  const sheetNames = workbook?.SheetNames || [];

  // Initialize sheet when workbook changes
  useEffect(() => {
    if (workbook && workbook.SheetNames.length > 0) {
      setSelectedSheet(workbook.SheetNames[0]);
    } else {
      setSelectedSheet('');
      setMapping({ ...EMPTY_MAPPING });
    }
  }, [workbook]);

  // Extract raw 2D matrix from selected sheet
  const sheetMatrix = useMemo<any[][]>(() => {
    if (!workbook || !selectedSheet) return [];
    const ws = workbook.Sheets[selectedSheet];
    if (!ws) return [];
    return XLSX.utils.sheet_to_json<any[]>(ws, {
      header: 1,
      raw: false,
      defval: '',
    });
  }, [workbook, selectedSheet]);

  // Max column count across rows
  const maxCols = useMemo(() => {
    let max = 0;
    for (const row of sheetMatrix) {
      if (Array.isArray(row) && row.length > max) {
        max = row.length;
      }
    }
    return max;
  }, [sheetMatrix]);

  // Auto-detect header row whenever sheet changes
  useEffect(() => {
    if (sheetMatrix.length === 0) return;
    const detected = autoDetectHeaderRow(sheetMatrix);
    setHeaderRowIndex(detected);
  }, [sheetMatrix]);

  // Build column options (Letter + Header Name + Sample value)
  const columnOptions = useMemo(() => {
    const hasHeader = headerRowIndex >= 0 && headerRowIndex < sheetMatrix.length;
    const headerRow = hasHeader ? sheetMatrix[headerRowIndex] || [] : [];
    const dataStart = hasHeader ? headerRowIndex + 1 : 0;

    return Array.from({ length: maxCols }, (_, colIdx) => {
      const letter = columnIndexToLetter(colIdx);
      const headerText = cleanCellString(headerRow[colIdx]);
      // Find first non-empty sample value in this column
      let sample = '';
      for (let r = dataStart; r < Math.min(sheetMatrix.length, dataStart + 10); r++) {
        const val = cleanCellString(sheetMatrix[r]?.[colIdx]);
        if (val) {
          sample = val;
          break;
        }
      }
      return {
        index: colIdx,
        letter,
        headerText,
        sample,
        label: hasHeader && headerText
          ? `[${letter}] ${headerText}${sample ? `  (مثال: ${sample.slice(0, 22)})` : ''}`
          : `[عمود ${letter}]${sample ? `  (مثال: ${sample.slice(0, 25)})` : ' (فارغ)'}`,
      };
    });
  }, [sheetMatrix, headerRowIndex, maxCols]);

  // Auto-guess mapping when header row changes
  useEffect(() => {
    if (sheetMatrix.length === 0 || maxCols === 0) return;
    const hasHeader = headerRowIndex >= 0 && headerRowIndex < sheetMatrix.length;
    const headerRow = hasHeader ? sheetMatrix[headerRowIndex] || [] : [];
    const headers = Array.from({ length: maxCols }, (_, i) => cleanCellString(headerRow[i]));
    setMapping(autoGuessMapping(headers, hasHeader));
  }, [sheetMatrix, headerRowIndex, maxCols]);

  // Build parsed preview rows + stats
  const parsedResult = useMemo(() => {
    if (sheetMatrix.length === 0) {
      return {
        rows: [] as ParsedExcelRow[],
        skippedEmptyRows: 0,
        newCount: 0,
        replaceCount: 0,
        invalidCount: 0,
        uncategorizedCount: 0,
      };
    }

    const startRow = headerRowIndex >= 0 ? headerRowIndex + 1 : 0;
    const rows: ParsedExcelRow[] = [];
    let skippedEmptyRows = 0;
    let newCount = 0;
    let replaceCount = 0;
    let invalidCount = 0;
    let uncategorizedCount = 0;

    for (let r = startRow; r < sheetMatrix.length; r++) {
      const rawRow = sheetMatrix[r] || [];
      const isCompletelyEmpty = rawRow.every((c) => cleanCellString(c) === '');
      if (isCompletelyEmpty) {
        skippedEmptyRows++;
        continue;
      }

      const code = mapping.code !== null ? cleanCodeString(rawRow[mapping.code]) : '';
      const name = mapping.name !== null ? cleanCellString(rawRow[mapping.name]) : '';
      const price = mapping.price !== null ? parseSmartFloat(rawRow[mapping.price]) : 0;
      const stock_quantity = mapping.stock_quantity !== null ? parseSmartInt(rawRow[mapping.stock_quantity], 0) : 0;
      const low_stock_threshold =
        mapping.low_stock_threshold !== null ? parseSmartInt(rawRow[mapping.low_stock_threshold], 10) : 10;
      const category = mapping.category !== null ? cleanCellString(rawRow[mapping.category]) : '';
      const imageRaw = mapping.image_url !== null ? cleanCellString(rawRow[mapping.image_url]) : '';

      let description: string | null = null;
      if (mapping.description !== null) {
        const descRaw = cleanCellString(rawRow[mapping.description]);
        if (descRaw) {
          const descNormalized = normalizeDigits(descRaw);
          if (descRaw.includes('/')) {
            description = descRaw;
          } else if (combinePriceWithSeries && price > 0 && /^\d+(\.\d+)?$/.test(descNormalized)) {
            description = `${price}/${descNormalized}`;
          } else {
            description = descRaw;
          }
        }
      }

      let validationError: string | undefined;
      if (mapping.code !== null && !code) {
        validationError = 'كود المنتج مفقود';
      } else if (mapping.name !== null && !name) {
        validationError = 'اسم المنتج مفقود';
      }

      const isExisting = code ? existingCodes.has(code) : false;

      if (validationError) {
        invalidCount++;
      } else if (isExisting) {
        replaceCount++;
      } else if (code && name) {
        newCount++;
      }

      if (!validationError && !category) {
        uncategorizedCount++;
      }

      rows.push({
        rowNum: r + 1,
        code,
        name,
        price,
        description,
        stock_quantity,
        low_stock_threshold,
        category,
        image_url: imageRaw || null,
        isExisting,
        validationError,
      });
    }

    return {
      rows,
      skippedEmptyRows,
      newCount,
      replaceCount,
      invalidCount,
      uncategorizedCount,
    };
  }, [sheetMatrix, headerRowIndex, mapping, combinePriceWithSeries, existingCodes]);

  const canSubmit = mapping.code !== null && mapping.name !== null && parsedResult.rows.length > 0 && !isImporting;

  const headerRowOptions = useMemo(() => {
    const opts: { value: number; label: string }[] = [
      { value: -1, label: 'بدون صف عناوين (استخدم أسماء الأعمدة A, B, C...)' },
    ];
    const limit = Math.min(sheetMatrix.length, 15);
    for (let r = 0; r < limit; r++) {
      const row = sheetMatrix[r] || [];
      const preview = row
        .map((c) => cleanCellString(c))
        .filter(Boolean)
        .slice(0, 4)
        .join(' | ');
      if (preview) {
        opts.push({ value: r, label: `الصف ${r + 1}: ${preview.slice(0, 55)}` });
      }
    }
    return opts;
  }, [sheetMatrix]);

  const previewRows = parsedResult.rows.slice(0, 6);

  // Warn if same column is mapped to two different fields (excluding intentionally optional null)
  const duplicateColumnWarning = useMemo(() => {
    const counts = new Map<number, string[]>();
    for (const f of FIELD_DEFINITIONS) {
      const col = mapping[f.key];
      if (col !== null) {
        const list = counts.get(col) || [];
        list.push(f.label);
        counts.set(col, list);
      }
    }
    return Array.from(counts.entries())
      .filter(([, labels]) => labels.length > 1)
      .map(([colIdx, labels]) => `العمود [${columnIndexToLetter(colIdx)}] مستخدم لأكثر من حقل: (${labels.join('، ')})`);
  }, [mapping]);

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!isImporting) onOpenChange(v); }}>
      <DialogContent className="max-w-4xl max-h-[92vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg">
            <FileSpreadsheet className="h-5 w-5 text-emerald-600" />
            تحديد أعمدة ملف الإكسيل واستيراد المنتجات
          </DialogTitle>
          <DialogDescription className="text-xs">
            الملف: <strong className="text-foreground">{fileName}</strong> — يمكنك استيراد أي شكل شيت إكسيل عن طريق تحديد كل عمود يدوياً.
            إذا كان الكود موجوداً بالفعل في المنتجات سيتم حذف القديم وإضافة بيانات المنتج الجديد من الشيت.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto space-y-5 pr-1">
          {/* Sheet & Header Row selection */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3 rounded-lg border bg-muted/30">
            {sheetNames.length > 1 ? (
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">اختر الورقة (Sheet):</Label>
                <select
                  value={selectedSheet}
                  onChange={(e) => setSelectedSheet(e.target.value)}
                  disabled={isImporting}
                  className="w-full h-9 px-2.5 rounded-md border border-input bg-background text-xs"
                >
                  {sheetNames.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">ورقة العمل (Sheet):</Label>
                <div className="h-9 px-2.5 flex items-center rounded-md border bg-background text-xs text-muted-foreground">
                  {selectedSheet || '-'} ({sheetMatrix.length} صف)
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <Label className="text-xs font-bold">صف عناوين الأعمدة:</Label>
              <select
                value={headerRowIndex}
                onChange={(e) => setHeaderRowIndex(Number(e.target.value))}
                disabled={isImporting}
                className="w-full h-9 px-2.5 rounded-md border border-input bg-background text-xs"
              >
                {headerRowOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Column Mapping Grid */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <h3 className="text-sm font-bold flex items-center gap-1.5">
                <TableIcon className="h-4 w-4 text-primary" />
                ربط أعمدة الشيت ببيانات المنتج
              </h3>
              <span className="text-[11px] text-muted-foreground">
                الحقول بعلامة <span className="text-destructive font-bold">*</span> إجبارية فقط، والباقي اختياري
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {FIELD_DEFINITIONS.map((field) => {
                const isSelected = mapping[field.key] !== null;
                const isMissingRequired = field.required && !isSelected;
                return (
                  <div
                    key={field.key}
                    className={`p-2.5 rounded-lg border space-y-1.5 transition-colors ${
                      isMissingRequired
                        ? 'border-rose-300 bg-rose-50/40 dark:bg-rose-950/10'
                        : isSelected
                        ? 'border-emerald-300 bg-emerald-50/30 dark:bg-emerald-950/10'
                        : 'border-border bg-background'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <Label className="text-xs font-bold flex items-center gap-1">
                        {field.label}
                        {field.required ? (
                          <span className="text-destructive">*</span>
                        ) : (
                          <Badge variant="outline" className="text-[9px] px-1 py-0 h-4 font-normal">
                            اختياري
                          </Badge>
                        )}
                      </Label>
                      {isSelected && (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                      )}
                    </div>

                    <select
                      value={mapping[field.key] === null ? '' : String(mapping[field.key])}
                      onChange={(e) => {
                        const val = e.target.value;
                        setMapping((prev) => ({
                          ...prev,
                          [field.key]: val === '' ? null : Number(val),
                        }));
                      }}
                      disabled={isImporting}
                      className="w-full h-9 px-2.5 rounded-md border border-input bg-background text-xs"
                    >
                      <option value="">
                        {field.key === 'category'
                          ? '-- بدون تصنيف (تخطي المجموعة) --'
                          : field.required
                          ? '-- اختر العمود المناسب من الشيت --'
                          : '-- غير موجود / تجاهل --'}
                      </option>
                      {columnOptions.map((col) => (
                        <option key={col.index} value={col.index}>
                          {col.label}
                        </option>
                      ))}
                    </select>

                    <p className="text-[10px] text-muted-foreground leading-tight">
                      {field.hint}
                    </p>
                  </div>
                );
              })}
            </div>

            {mapping.description !== null && (
              <label className="flex items-center gap-2 text-xs bg-muted/40 p-2 rounded-md border cursor-pointer">
                <input
                  type="checkbox"
                  checked={combinePriceWithSeries}
                  onChange={(e) => setCombinePriceWithSeries(e.target.checked)}
                  disabled={isImporting}
                  className="rounded border-input"
                />
                <span>
                  دمج عمود الوصف/عدد الثري مع السعر تلقائياً (مثال: إذا كان السعر 780 والوصف 5 يصبح <strong>780/5</strong>)
                </span>
              </label>
            )}

            {duplicateColumnWarning.length > 0 && (
              <div className="p-2.5 rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/20 text-amber-800 dark:text-amber-300 text-xs flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  {duplicateColumnWarning.map((w, i) => (
                    <p key={i}>{w}</p>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Summary Stats */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
            <div className="rounded-lg border p-2 bg-muted/30">
              <p className="text-[10px] text-muted-foreground">إجمالي الصفوف</p>
              <p className="text-lg font-bold">{parsedResult.rows.length}</p>
            </div>
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 dark:bg-emerald-950/20 p-2">
              <p className="text-[10px] text-emerald-700 dark:text-emerald-400">منتجات جديدة</p>
              <p className="text-lg font-bold text-emerald-700 dark:text-emerald-400">{parsedResult.newCount}</p>
            </div>
            <div className="rounded-lg border border-amber-200 bg-amber-50/60 dark:bg-amber-950/20 p-2">
              <p className="text-[10px] text-amber-700 dark:text-amber-400">سيتم استبدالها</p>
              <p className="text-lg font-bold text-amber-700 dark:text-amber-400">{parsedResult.replaceCount}</p>
            </div>
            <div className="rounded-lg border p-2 bg-muted/30">
              <p className="text-[10px] text-muted-foreground">بدون تصنيف</p>
              <p className="text-lg font-bold">{parsedResult.uncategorizedCount}</p>
            </div>
          </div>

          {/* Live Preview Table */}
          {previewRows.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold">معاينة البيانات قبل الاستيراد (أول {previewRows.length} صفوف):</span>
                {parsedResult.invalidCount > 0 && (
                  <span className="text-rose-600 font-medium">
                    صفوف بها بيانات ناقصة: {parsedResult.invalidCount}
                  </span>
                )}
              </div>
              <div className="border rounded-lg overflow-x-auto">
                <table className="w-full text-xs text-right border-collapse whitespace-nowrap">
                  <thead className="bg-muted">
                    <tr>
                      <th className="p-2 border-b">صف</th>
                      <th className="p-2 border-b">الحالة</th>
                      <th className="p-2 border-b">الكود</th>
                      <th className="p-2 border-b">الاسم</th>
                      <th className="p-2 border-b">السعر</th>
                      <th className="p-2 border-b">الكمية</th>
                      <th className="p-2 border-b">الوصف</th>
                      <th className="p-2 border-b">التصنيف</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewRows.map((row) => (
                      <tr key={row.rowNum} className="border-b last:border-b-0 hover:bg-muted/30">
                        <td className="p-2 font-mono text-muted-foreground">{row.rowNum}</td>
                        <td className="p-2">
                          {row.validationError ? (
                            <Badge variant="destructive" className="text-[10px] px-1.5 py-0 h-5">
                              {row.validationError}
                            </Badge>
                          ) : row.isExisting ? (
                            <Badge className="text-[10px] px-1.5 py-0 h-5 bg-amber-500 hover:bg-amber-600 gap-1">
                              <RefreshCw className="h-2.5 w-2.5" /> استبدال
                            </Badge>
                          ) : (
                            <Badge className="text-[10px] px-1.5 py-0 h-5 bg-emerald-600 hover:bg-emerald-700 gap-1">
                              <Plus className="h-2.5 w-2.5" /> جديد
                            </Badge>
                          )}
                        </td>
                        <td className="p-2 font-mono">{row.code || '-'}</td>
                        <td className="p-2 max-w-[180px] truncate">{row.name || '-'}</td>
                        <td className="p-2 font-mono">{row.price}</td>
                        <td className="p-2 font-mono">{row.stock_quantity}</td>
                        <td className="p-2 max-w-[120px] truncate text-muted-foreground">{row.description || '-'}</td>
                        <td className="p-2">
                          {row.category ? (
                            <Badge variant="secondary" className="text-[10px] px-1.5 py-0 h-5 font-normal">
                              {row.category}
                            </Badge>
                          ) : (
                            <span className="text-muted-foreground text-[11px]">بدون تصنيف</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {parsedResult.rows.length > previewRows.length && (
                <p className="text-[11px] text-muted-foreground text-center">
                  ... و {parsedResult.rows.length - previewRows.length} صف إضافي سيتم استيرادهم بنفس الترتيب
                </p>
              )}
            </div>
          )}

          {parsedResult.replaceCount > 0 && (
            <div className="p-2.5 rounded-lg border border-amber-300 bg-amber-50/70 dark:bg-amber-950/20 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
              <RefreshCw className="h-4 w-4 shrink-0" />
              <span>
                يوجد <strong>{parsedResult.replaceCount}</strong> منتج بنفس الكود موجود مسبقاً: سيتم حذف المنتج القديم واستبداله بالبيانات الجديدة من الشيت.
                (إذا كان المنتج مرتبطاً بطلبات سابقة سيتم تحديث بياناته كاملة للحفاظ على سجل الطلبات.)
              </span>
            </div>
          )}

          {isImporting && importProgress && (
            <div className="p-3 rounded-lg border bg-primary/5 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-medium">
                <span className="flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin text-primary" />
                  جاري استيراد المنتجات...
                </span>
                <span className="font-mono">
                  {importProgress.current} / {importProgress.total}
                </span>
              </div>
              <div className="w-full h-2 bg-muted rounded-full overflow-hidden">
                <div
                  className="h-full bg-primary transition-all duration-150"
                  style={{
                    width: `${importProgress.total > 0 ? (importProgress.current / importProgress.total) * 100 : 0}%`,
                  }}
                />
              </div>
            </div>
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-2 border-t pt-3">
          <Button
            type="button"
            variant="outline"
            disabled={isImporting}
            onClick={() => onOpenChange(false)}
          >
            إلغاء
          </Button>
          <Button
            type="button"
            disabled={!canSubmit}
            className="gap-2 bg-emerald-600 hover:bg-emerald-700 text-white"
            onClick={() =>
              onConfirmImport({
                rows: parsedResult.rows,
                totalRows: parsedResult.rows.length,
                skippedEmptyRows: parsedResult.skippedEmptyRows,
                combinePriceWithSeries,
              })
            }
          >
            {isImporting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                جاري الاستيراد...
              </>
            ) : (
              <>
                <FileSpreadsheet className="h-4 w-4" />
                استيراد {parsedResult.rows.length} صف الآن
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default ExcelImportDialog;
