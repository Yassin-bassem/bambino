import { supabase } from '@/integrations/supabase/client';
import { OrderDiscountsMap, deleteOrderDiscounts, saveOrderDiscounts } from '@/lib/orderDiscounts';

export interface DeletedOrderSnapshot {
  id: string;
  deleted_at: string;
  version_id: string;
  order: Record<string, any>;
  items: Record<string, any>[];
  refunds: Record<string, any>[];
  deposits: Record<string, any>[];
  discounts: OrderDiscountsMap;
}

const DELETED_ORDER_PREFIX = 'deleted_order_';
export const getDeletedOrderKey = (orderId: string) => `${DELETED_ORDER_PREFIX}${orderId}`;

export const saveDeletedOrderSnapshot = async (snapshot: DeletedOrderSnapshot): Promise<void> => {
  const key = getDeletedOrderKey(snapshot.id);
  const serialized = JSON.stringify(snapshot);

  const { data: existing } = await supabase
    .from('app_settings')
    .select('id')
    .eq('key', key)
    .maybeSingle();

  if (existing?.id) {
    const { error } = await supabase
      .from('app_settings')
      .update({
        value: serialized,
        version_id: snapshot.version_id,
        updated_at: new Date().toISOString(),
      })
      .eq('id', existing.id);
    if (error) throw error;
  } else {
    const { error } = await supabase.from('app_settings').insert({
      key,
      value: serialized,
      version_id: snapshot.version_id,
    });
    if (error) throw error;
  }
};

export const loadDeletedOrders = async (versionId: string): Promise<DeletedOrderSnapshot[]> => {
  if (!versionId) return [];
  const { data, error } = await supabase
    .from('app_settings')
    .select('key, value')
    .eq('version_id', versionId)
    .like('key', `${DELETED_ORDER_PREFIX}%`);

  if (error || !data) {
    if (error) console.error('Failed to load deleted orders:', error);
    return [];
  }

  const snapshots: DeletedOrderSnapshot[] = [];
  for (const row of data) {
    try {
      const parsed = JSON.parse(row.value) as DeletedOrderSnapshot;
      if (parsed && parsed.id && parsed.order) {
        snapshots.push(parsed);
      }
    } catch {
      // Ignore malformed rows
    }
  }

  return snapshots.sort(
    (a, b) => new Date(b.deleted_at).getTime() - new Date(a.deleted_at).getTime()
  );
};

export const permanentlyDeleteSnapshot = async (orderId: string): Promise<void> => {
  const { error } = await supabase
    .from('app_settings')
    .delete()
    .eq('key', getDeletedOrderKey(orderId));
  if (error) throw error;
  await deleteOrderDiscounts(orderId);
};

export const restoreDeletedOrder = async (snapshot: DeletedOrderSnapshot): Promise<void> => {
  const orderRow = { ...snapshot.order };
  const targetVersionId = snapshot.version_id || orderRow.version_id;

  // 1. Re-insert the order row (fallback without branch column if schema lacks it)
  let { error: orderError } = await supabase.from('orders').insert(orderRow as any);
  if (orderError && (orderError.message?.includes('branch') || orderError.code === '42703')) {
    delete orderRow.branch;
    const retry = await supabase.from('orders').insert(orderRow as any);
    orderError = retry.error;
  }
  if (orderError) throw orderError;

  // 2. Re-insert order_items (database trigger automatically re-deducts stock)
  if (snapshot.items && snapshot.items.length > 0) {
    const { error: itemsError } = await supabase
      .from('order_items')
      .insert(snapshot.items as any[]);
    if (itemsError) {
      // Roll back order insert if items fail
      await supabase.from('orders').delete().eq('id', snapshot.id);
      throw itemsError;
    }
  }

  // 3. Re-insert order_refunds if any
  if (snapshot.refunds && snapshot.refunds.length > 0) {
    await supabase.from('order_refunds').insert(snapshot.refunds as any[]);
  }

  // 4. Re-insert deposits if any
  if (snapshot.deposits && snapshot.deposits.length > 0) {
    const cleanDeposits = snapshot.deposits.map((d) => {
      const copy = { ...d };
      return copy;
    });
    let { error: depErr } = await supabase.from('deposits').insert(cleanDeposits as any[]);
    if (depErr && (depErr.message?.includes('branch') || depErr.code === '42703')) {
      const noBranch = cleanDeposits.map(({ branch, ...rest }) => rest);
      await supabase.from('deposits').insert(noBranch as any[]);
    }
  }

  // 5. Restore saved item discounts if any
  if (snapshot.discounts && Object.keys(snapshot.discounts).length > 0 && targetVersionId) {
    await saveOrderDiscounts(snapshot.id, targetVersionId, snapshot.discounts);
  }

  // 6. Remove snapshot from recently deleted and sync order sequence
  await supabase.from('app_settings').delete().eq('key', getDeletedOrderKey(snapshot.id));
  await supabase.rpc('reset_order_number_sequence');
};
