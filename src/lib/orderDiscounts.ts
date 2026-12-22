import { supabase } from '@/integrations/supabase/client';

export type DiscountType = 'amount' | 'percent';

export interface ItemDiscount {
  type: DiscountType;
  value: number;
}

export type OrderDiscountsMap = Record<string, ItemDiscount>;

export interface CalculableItem {
  id?: string;
  product_description?: string | null;
  price: number;
  quantity: number;
}

export const getOrderDiscountsKey = (orderId: string) => `order_discounts_${orderId}`;

export const getDescriptionMultiplier = (description: string | null | undefined): number => {
  if (!description) return 1;
  const match = description.match(/(\d+)\/(\d+)/);
  if (match) {
    const parsed = parseInt(match[2], 10);
    return parsed > 0 ? parsed : 1;
  }
  return 1;
};

export const calculateGrossItemTotal = (item: CalculableItem): number => {
  const multiplier = getDescriptionMultiplier(item.product_description);
  return (Number(item.price) || 0) * (Number(item.quantity) || 0) * multiplier;
};

export const calculateDiscountAmount = (grossTotal: number, discount?: ItemDiscount | null): number => {
  if (!discount || !discount.value || discount.value <= 0 || grossTotal <= 0) return 0;
  if (discount.type === 'percent') {
    const pct = Math.min(100, Math.max(0, Number(discount.value) || 0));
    return Math.min(grossTotal, (grossTotal * pct) / 100);
  }
  const amount = Math.max(0, Number(discount.value) || 0);
  return Math.min(grossTotal, amount);
};

export const calculateNetItemTotal = (item: CalculableItem, discount?: ItemDiscount | null): number => {
  const gross = calculateGrossItemTotal(item);
  const discountAmount = calculateDiscountAmount(gross, discount);
  return Math.max(0, gross - discountAmount);
};

export const formatDiscountLabel = (discount?: ItemDiscount | null, grossTotal?: number): string => {
  if (!discount || !discount.value || discount.value <= 0) return '';
  if (discount.type === 'percent') {
    const pct = Math.min(100, Math.max(0, Number(discount.value) || 0));
    if (typeof grossTotal === 'number') {
      const amt = calculateDiscountAmount(grossTotal, discount);
      return `${pct}% (-${amt.toFixed(2)} ج.م)`;
    }
    return `${pct}%`;
  }
  const amt = typeof grossTotal === 'number'
    ? calculateDiscountAmount(grossTotal, discount)
    : Number(discount.value) || 0;
  return `-${amt.toFixed(2)} ج.م`;
};

export const calculateOrderTotals = (
  items: CalculableItem[] = [],
  discounts: OrderDiscountsMap = {},
  refunds: CalculableItem[] = [],
  depositAmount: number = 0
) => {
  let grossSubtotal = 0;
  let totalDiscount = 0;

  for (const item of items) {
    const gross = calculateGrossItemTotal(item);
    const disc = item.id ? discounts[item.id] : undefined;
    const discAmt = calculateDiscountAmount(gross, disc);
    grossSubtotal += gross;
    totalDiscount += discAmt;
  }

  const netSubtotal = Math.max(0, grossSubtotal - totalDiscount);
  const refundTotal = refunds.reduce((sum, r) => sum + calculateGrossItemTotal(r), 0);
  const total = netSubtotal - refundTotal - (Number(depositAmount) || 0);

  return {
    grossSubtotal,
    totalDiscount,
    netSubtotal,
    refundTotal,
    total,
  };
};

export const cleanDiscountsMap = (discounts: OrderDiscountsMap): OrderDiscountsMap => {
  const cleaned: OrderDiscountsMap = {};
  for (const [itemId, disc] of Object.entries(discounts || {})) {
    if (!disc) continue;
    const val = Number(disc.value) || 0;
    if (val > 0) {
      cleaned[itemId] = {
        type: disc.type === 'percent' ? 'percent' : 'amount',
        value: disc.type === 'percent' ? Math.min(100, val) : val,
      };
    }
  }
  return cleaned;
};

export const loadOrderDiscounts = async (orderId: string): Promise<OrderDiscountsMap> => {
  if (!orderId) return {};
  try {
    const { data, error } = await supabase
      .from('app_settings')
      .select('value')
      .eq('key', getOrderDiscountsKey(orderId))
      .maybeSingle();

    if (error || !data?.value) return {};
    const parsed = JSON.parse(data.value);
    return parsed && typeof parsed === 'object' ? cleanDiscountsMap(parsed) : {};
  } catch (err) {
    console.error('Failed to load order discounts:', err);
    return {};
  }
};

export const loadMultipleOrderDiscounts = async (
  orderIds: string[]
): Promise<Record<string, OrderDiscountsMap>> => {
  const result: Record<string, OrderDiscountsMap> = {};
  if (!orderIds || orderIds.length === 0) return result;

  try {
    const keys = orderIds.map(getOrderDiscountsKey);
    const { data, error } = await supabase
      .from('app_settings')
      .select('key, value')
      .in('key', keys);

    if (error || !data) return result;
    for (const row of data) {
      const orderId = row.key.replace('order_discounts_', '');
      try {
        const parsed = JSON.parse(row.value);
        result[orderId] = parsed && typeof parsed === 'object' ? cleanDiscountsMap(parsed) : {};
      } catch {
        result[orderId] = {};
      }
    }
  } catch (err) {
    console.error('Failed to load batch order discounts:', err);
  }
  return result;
};

export const saveOrderDiscounts = async (
  orderId: string,
  versionId: string,
  discounts: OrderDiscountsMap
): Promise<void> => {
  if (!orderId || !versionId) return;
  const key = getOrderDiscountsKey(orderId);
  const cleaned = cleanDiscountsMap(discounts);

  const { data: existing } = await supabase
    .from('app_settings')
    .select('id')
    .eq('key', key)
    .maybeSingle();

  if (Object.keys(cleaned).length === 0) {
    if (existing?.id) {
      await supabase.from('app_settings').delete().eq('id', existing.id);
    }
    return;
  }

  const serialized = JSON.stringify(cleaned);
  if (existing?.id) {
    const { error } = await supabase
      .from('app_settings')
      .update({ value: serialized, updated_at: new Date().toISOString() })
      .eq('id', existing.id);
    if (error) throw error;
  } else {
    const { error } = await supabase.from('app_settings').insert({
      key,
      value: serialized,
      version_id: versionId,
    });
    if (error) throw error;
  }
};

export const deleteOrderDiscounts = async (orderId: string): Promise<void> => {
  if (!orderId) return;
  await supabase.from('app_settings').delete().eq('key', getOrderDiscountsKey(orderId));
};
