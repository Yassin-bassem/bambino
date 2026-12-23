import { useEffect, useState } from 'react';
import { Percent, X, Check } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import {
  DiscountType,
  ItemDiscount,
  calculateDiscountAmount,
} from '@/lib/orderDiscounts';

interface ItemDiscountControlProps {
  grossTotal: number;
  discount?: ItemDiscount | null;
  onChange: (next: ItemDiscount | null) => Promise<void> | void;
  disabled?: boolean;
  /** When true, updates immediately on every keystroke (ideal for local cart state). */
  live?: boolean;
}

const ItemDiscountControl = ({
  grossTotal,
  discount,
  onChange,
  disabled = false,
  live = false,
}: ItemDiscountControlProps) => {
  const [type, setType] = useState<DiscountType>(discount?.type || 'amount');
  const [draft, setDraft] = useState<string>(discount?.value ? String(discount.value) : '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setType(discount?.type || 'amount');
    setDraft(discount?.value ? String(discount.value) : '');
  }, [discount?.type, discount?.value]);

  const parsedDraft = parseFloat(draft);
  const hasValidDraft = !isNaN(parsedDraft) && parsedDraft > 0;
  const activeValue = discount?.value || 0;
  const isDirty =
    (hasValidDraft ? (type === 'percent' ? Math.min(100, parsedDraft) : parsedDraft) : 0) !== activeValue ||
    (hasValidDraft && type !== (discount?.type || 'amount'));

  const commit = async (nextType: DiscountType, rawValue: string) => {
    const val = parseFloat(rawValue);
    if (!rawValue.trim() || isNaN(val) || val <= 0) {
      if (discount) {
        setSaving(true);
        try {
          await onChange(null);
        } finally {
          setSaving(false);
        }
      }
      setDraft('');
      return;
    }

    const clamped = nextType === 'percent' ? Math.min(100, val) : Math.min(grossTotal, val);
    setDraft(String(clamped));
    setSaving(true);
    try {
      await onChange({ type: nextType, value: clamped });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleType = async (nextType: DiscountType) => {
    if (nextType === type || disabled) return;
    setType(nextType);
    const val = parseFloat(draft);
    if (!isNaN(val) && val > 0) {
      await commit(nextType, draft);
    }
  };

  const handleClear = async () => {
    setDraft('');
    if (discount) {
      setSaving(true);
      try {
        await onChange(null);
      } finally {
        setSaving(false);
      }
    }
  };

  const previewDiscount = discount ? calculateDiscountAmount(grossTotal, discount) : 0;

  return (
    <div className="flex flex-col gap-1 min-w-[140px]">
      <div className="flex items-center gap-1">
        <div className="flex rounded-md border border-input overflow-hidden shrink-0 h-8">
          <button
            type="button"
            disabled={disabled || saving}
            onClick={() => handleToggleType('amount')}
            title="خصم بمبلغ ثابت (ج.م)"
            className={`px-1.5 text-[10px] font-bold transition-colors ${type === 'amount'
                ? 'bg-emerald-600 text-white'
                : 'bg-background text-muted-foreground hover:bg-muted'
              }`}
          >
            ج.م
          </button>
          <button
            type="button"
            disabled={disabled || saving}
            onClick={() => handleToggleType('percent')}
            title="خصم بنسبة مئوية (%)"
            className={`px-1.5 text-[10px] font-bold transition-colors flex items-center ${type === 'percent'
                ? 'bg-emerald-600 text-white'
                : 'bg-background text-muted-foreground hover:bg-muted'
              }`}
          >
            <Percent className="h-2.5 w-2.5" />
          </button>
        </div>

        <Input
          type="number"
          min="0"
          max={type === 'percent' ? 100 : undefined}
          step="any"
          placeholder="0"
          value={draft}
          disabled={disabled || saving}
          onChange={(e) => {
            const raw = e.target.value;
            setDraft(raw);
            if (live) {
              const val = parseFloat(raw);
              if (!raw.trim() || isNaN(val) || val <= 0) {
                onChange(null);
              } else {
                const clamped = type === 'percent' ? Math.min(100, val) : Math.min(grossTotal, val);
                onChange({ type, value: clamped });
              }
            }
          }}
          onBlur={() => {
            if (!live && isDirty) commit(type, draft);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (!live) commit(type, draft);
              (e.target as HTMLInputElement).blur();
            }
          }}
          className="h-8 w-16 text-center text-xs px-1 font-bold"
          dir="ltr"
        />

        {!live && isDirty ? (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            disabled={disabled || saving}
            onClick={() => commit(type, draft)}
            className="h-7 w-7 text-emerald-600 hover:bg-emerald-50 shrink-0"
            title="تطبيق الخصم"
          >
            <Check className="h-3.5 w-3.5" />
          </Button>
        ) : discount && discount.value > 0 ? (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            disabled={disabled || saving}
            onClick={handleClear}
            className="h-7 w-7 text-muted-foreground hover:text-destructive shrink-0"
            title="إزالة الخصم"
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        ) : null}
      </div>

      {previewDiscount > 0 && (
        <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
          خصم: -{previewDiscount.toFixed(2)} ج.م
        </span>
      )}
    </div>
  );
};

export default ItemDiscountControl;
