import { useEffect, useMemo, useState, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Eye, Edit2, Trash2, FileText, Search, ShoppingCart, Plus, Minus, Copy, Printer, Undo2, Zap, MessageCircle, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import logoImage from '@/assets/bambino-logo.jpg';
import { useVersion } from '@/contexts/VersionContext';
import { fetchSalesControl } from '@/hooks/use-sales-control';
import { Checkbox } from '@/components/ui/checkbox';
import { sendStockAlertTelegram } from '@/lib/telegramAlerts';
import { cn } from '@/lib/utils';
import QRScanner from '@/components/QRScanner';
import ItemDiscountControl from '@/components/ItemDiscountControl';
import {
  ItemDiscount,
  OrderDiscountsMap,
  getDescriptionMultiplier,
  calculateGrossItemTotal,
  calculateDiscountAmount,
  calculateNetItemTotal,
  calculateOrderTotals,
  formatDiscountLabel,
  loadOrderDiscounts,
  loadMultipleOrderDiscounts,
  saveOrderDiscounts,
  deleteOrderDiscounts,
} from '@/lib/orderDiscounts';
import {
  getCachedLogoBase64,
  generateQRCodeBase64,
  openOrderWhatsApp,
  buildSingleInvoiceBodyHtml,
  wrapInvoiceDocument,
  printInvoiceDocument,
} from '@/lib/invoiceUtils';
import {
  DeletedOrderSnapshot,
  saveDeletedOrderSnapshot,
  loadDeletedOrders,
  restoreDeletedOrder,
  permanentlyDeleteSnapshot,
} from '@/lib/deletedOrders';

const getActiveStaffName = (): string | null => {
  const staffStr = sessionStorage.getItem('bambino_staff') || sessionStorage.getItem('babyland_staff');
  if (staffStr) {
    try {
      const staff = JSON.parse(staffStr);
      if (staff?.name) return staff.name;
    } catch (e) {}
  }
  if (sessionStorage.getItem('bambino_admin') === 'true' || sessionStorage.getItem('babyland_admin') === 'true') {
    return 'الإدارة';
  }
  return null;
};


interface OrderItem {
  id: string;
  product_id: string;
  product_code: string;
  product_name: string;
  product_description: string | null;
  price: number;
  quantity: number;
}

interface OrderRefund {
  id: string;
  product_id: string | null;
  product_code: string;
  product_name: string;
  product_description: string | null;
  price: number;
  quantity: number;
}

interface Order {
  id: string;
  order_number: number;
  customer_name: string;
  shop_name: string | null;
  phone: string;
  address: string | null;
  branch?: string | null;
  delivery_date: string | null;
  shipping_company: string | null;
  deposit_method: string | null;
  deposit_amount: number;
  subtotal: number;
  total: number;
  status: string;
  created_at: string;
  extra_info: string | null;
  staff_member_id: string | null;
  staff_member_name: string | null;
  version_id?: string;
  items?: OrderItem[];
  refunds?: OrderRefund[];
}

const statusLabels: Record<string, string> = {
  pending: 'قيد الانتظار',
  confirmed: 'مؤكد',
  shipped: 'تم الشحن',
  delivered: 'تم التسليم',
  cancelled: 'ملغي',
};

const statusColors: Record<string, string> = {
  pending: 'bg-amber-100 text-amber-800',
  confirmed: 'bg-blue-100 text-blue-800',
  shipped: 'bg-purple-100 text-purple-800',
  delivered: 'bg-green-100 text-green-800',
  cancelled: 'bg-red-100 text-red-800',
};

// Calculate item gross total with description multiplier
const calculateItemTotal = (item: OrderItem): number => {
  return calculateGrossItemTotal(item);
};

const Orders = () => {
  const [searchParams] = useSearchParams();
  const { activeVersion } = useVersion();
  const [orders, setOrders] = useState<Order[]>([]);
  const [deletedOrders, setDeletedOrders] = useState<DeletedOrderSnapshot[]>([]);
  const [activeTab, setActiveTab] = useState<'active' | 'deleted'>('active');
  const [loadingDeleted, setLoadingDeleted] = useState(false);
  const [restoringOrderId, setRestoringOrderId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [selectedDiscounts, setSelectedDiscounts] = useState<OrderDiscountsMap>({});
  const [adminItemDrafts, setAdminItemDrafts] = useState<Record<string, number | string>>({});
  const [viewDialogOpen, setViewDialogOpen] = useState(false);
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [duplicateDialogOpen, setDuplicateDialogOpen] = useState(false);
  const [searchCode, setSearchCode] = useState(searchParams.get('search') || searchParams.get('order') || '');
  const [addProductCode, setAddProductCode] = useState('');
  const [addRefundCode, setAddRefundCode] = useState('');
  const [selectedOrderIds, setSelectedOrderIds] = useState<Set<string>>(new Set());
  const [visibleCount, setVisibleCount] = useState(30);
  const [autoPrintEnabled, setAutoPrintEnabled] = useState<boolean>(() => {
    return localStorage.getItem('expo_auto_print') === 'true';
  });
  const printedOrderIdsRef = useRef<Set<string>>(new Set());
  const handledEditOrderRef = useRef<string | null>(null);
  const realtimeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [duplicateCustomer, setDuplicateCustomer] = useState({
    customer_name: '',
    phone: '',
    shop_name: '',
    address: '',
    delivery_date: '',
    shipping_company: '',
    deposit_method: '',
    deposit_amount: 0,
    extra_info: '',
  });

  const toggleAutoPrint = () => {
    const next = !autoPrintEnabled;
    setAutoPrintEnabled(next);
    localStorage.setItem('expo_auto_print', String(next));
    if (next) {
      toast.success('تم تفعيل وضع المعرض (الطباعة التلقائية للطلبات)');
    } else {
      toast.info('تم إيقاف وضع المعرض (الطباعة التلقائية)');
    }
  };

  useEffect(() => {
    const q = searchParams.get('search') || searchParams.get('order') || '';
    setSearchCode(q);

    const editOrderId = searchParams.get('editOrder');
    if (editOrderId && orders.length > 0 && handledEditOrderRef.current !== editOrderId) {
      const isStaff = sessionStorage.getItem('bambino_staff') || sessionStorage.getItem('babyland_staff') || sessionStorage.getItem('bambino_admin') || sessionStorage.getItem('babyland_admin');
      if (!isStaff) {
        toast.error('عذراً، فتح الطلب للتعديل متاح فقط للموظفين المصرح لهم');
        return;
      }
      const matchingOrder = orders.find(o => o.id === editOrderId);
      if (matchingOrder) {
        handledEditOrderRef.current = editOrderId;
        handleEdit(matchingOrder);
      }
    }
  }, [searchParams, orders]);

  useEffect(() => {
    if (activeVersion) {
      loadOrders(true);
      loadDeletedOrdersList();

      const scheduleRefresh = () => {
        if (realtimeTimerRef.current) clearTimeout(realtimeTimerRef.current);
        realtimeTimerRef.current = setTimeout(() => {
          loadOrders(false);
        }, 400);
      };

      const channel = supabase
        .channel('orders-changes')
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'orders' }, async (payload) => {
          scheduleRefresh();
          const newOrder = payload.new as Order;
          if (newOrder && newOrder.id) {
            const isAutoPrintOn = localStorage.getItem('expo_auto_print') === 'true';
            if (isAutoPrintOn && !printedOrderIdsRef.current.has(newOrder.id)) {
              printedOrderIdsRef.current.add(newOrder.id);
              toast.success(`🖨️ طلب جديد #${newOrder.order_number} - جاري الطباعة تلقائياً...`);
              const [items, refunds, discounts] = await Promise.all([
                loadOrderItems(newOrder.id),
                loadOrderRefunds(newOrder.id),
                loadOrderDiscounts(newOrder.id),
              ]);
              generateInvoice({ ...newOrder, items, refunds }, discounts);
            }
          }
        })
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'orders' }, scheduleRefresh)
        .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'orders' }, scheduleRefresh)
        .subscribe();

      return () => {
        if (realtimeTimerRef.current) clearTimeout(realtimeTimerRef.current);
        supabase.removeChannel(channel);
      };
    }
  }, [activeVersion]);

  const loadOrders = async (showSpinner = true) => {
    if (!activeVersion) return;
    if (showSpinner) setLoading(true);
    const { data, error } = await supabase
      .from('orders')
      .select('*')
      .eq('version_id', activeVersion.id)
      .order('order_number', { ascending: false });

    if (error) {
      toast.error('فشل في تحميل الطلبات');
    } else {
      setOrders(data || []);
    }
    if (showSpinner) setLoading(false);
  };

  const loadDeletedOrdersList = async () => {
    if (!activeVersion) return;
    setLoadingDeleted(true);
    try {
      const list = await loadDeletedOrders(activeVersion.id);
      setDeletedOrders(list);
    } finally {
      setLoadingDeleted(false);
    }
  };

  const loadOrderItems = async (orderId: string) => {
    const { data } = await supabase
      .from('order_items')
      .select('*')
      .eq('order_id', orderId);
    return data || [];
  };

  const loadOrderRefunds = async (orderId: string): Promise<OrderRefund[]> => {
    const { data } = await supabase
      .from('order_refunds')
      .select('*')
      .eq('order_id', orderId);
    return (data || []) as OrderRefund[];
  };

  const syncOrderTotals = async (
    order: Order,
    items: OrderItem[],
    refunds: OrderRefund[],
    discounts: OrderDiscountsMap,
    overrideStaffName?: string | null
  ) => {
    const { netSubtotal, total } = calculateOrderTotals(items, discounts, refunds, order.deposit_amount);
    const updatedStaffName = overrideStaffName ?? (getActiveStaffName() || order.staff_member_name);
    await supabase
      .from('orders')
      .update({
        subtotal: netSubtotal,
        total,
        staff_member_name: updatedStaffName,
      })
      .eq('id', order.id);
    return { netSubtotal, total, updatedStaffName };
  };

  const handleView = async (order: Order) => {
    const [items, refunds, discounts] = await Promise.all([
      loadOrderItems(order.id),
      loadOrderRefunds(order.id),
      loadOrderDiscounts(order.id),
    ]);
    setSelectedDiscounts(discounts);
    setSelectedOrder({ ...order, items, refunds });
    setViewDialogOpen(true);
  };

  const handleEdit = async (order: Order) => {
    const [items, refunds, discounts] = await Promise.all([
      loadOrderItems(order.id),
      loadOrderRefunds(order.id),
      loadOrderDiscounts(order.id),
    ]);
    const drafts: Record<string, number | string> = {};
    items.forEach((item: any) => {
      drafts[item.id] = item.quantity;
    });
    setAdminItemDrafts(drafts);
    setSelectedDiscounts(discounts);
    setSelectedOrder({ ...order, items, refunds });
    setEditDialogOpen(true);
  };

  const handleSendWhatsApp = async (order: Order, preloadedDiscounts?: OrderDiscountsMap) => {
    let items = order.items;
    let refunds = order.refunds;
    let discounts = preloadedDiscounts;

    const tasks: Promise<any>[] = [];
    if (!items) tasks.push(loadOrderItems(order.id).then((d) => { items = d; }));
    if (!refunds) tasks.push(loadOrderRefunds(order.id).then((d) => { refunds = d; }));
    if (!discounts) tasks.push(loadOrderDiscounts(order.id).then((d) => { discounts = d; }));
    if (tasks.length > 0) await Promise.all(tasks);

    const opened = openOrderWhatsApp(order, items || [], refunds || [], discounts || {});
    if (!opened) {
      toast.error('رقم الهاتف المسجل في الطلب غير صالح للإرسال عبر واتساب');
    } else {
      toast.success(`جاري فتح محادثة واتساب للعميل ${order.customer_name}`);
    }
  };

  const handleUpdateItemDiscount = async (itemId: string, discount: ItemDiscount | null) => {
    if (!selectedOrder) return;
    const targetVersionId = activeVersion?.id || selectedOrder.version_id || '';
    const nextDiscounts: OrderDiscountsMap = { ...selectedDiscounts };
    if (discount && discount.value > 0) {
      nextDiscounts[itemId] = discount;
    } else {
      delete nextDiscounts[itemId];
    }

    try {
      await saveOrderDiscounts(selectedOrder.id, targetVersionId, nextDiscounts);
      setSelectedDiscounts(nextDiscounts);

      const items = selectedOrder.items || [];
      const refunds = selectedOrder.refunds || [];
      const { netSubtotal, total, updatedStaffName } = await syncOrderTotals(
        selectedOrder,
        items,
        refunds,
        nextDiscounts
      );

      setSelectedOrder({
        ...selectedOrder,
        subtotal: netSubtotal,
        total,
        staff_member_name: updatedStaffName,
      });
      toast.success(discount && discount.value > 0 ? 'تم تطبيق الخصم على المنتج' : 'تم إلغاء خصم المنتج');
      loadOrders(false);
    } catch (err) {
      console.error('Failed to save item discount:', err);
      toast.error('فشل في حفظ الخصم');
    }
  };

  const handleDuplicate = async (order: Order) => {
    const items = await loadOrderItems(order.id);
    setSelectedOrder({ ...order, items });
    setDuplicateCustomer({
      customer_name: '',
      phone: '',
      shop_name: '',
      address: '',
      delivery_date: '',
      shipping_company: '',
      deposit_method: '',
      deposit_amount: 0,
      extra_info: '',
    });
    setDuplicateDialogOpen(true);
  };

  const handleCreateDuplicateOrder = async () => {
    if (!selectedOrder || !selectedOrder.items || !duplicateCustomer.customer_name || !duplicateCustomer.phone) {
      toast.error('يرجى إدخال اسم العميل ورقم الهاتف');
      return;
    }

    if (!activeVersion) {
      toast.error('لا توجد نسخة نشطة');
      return;
    }

    // Calculate subtotal
    const subtotal = selectedOrder.items.reduce((sum, item) => sum + calculateItemTotal(item), 0);
    const total = subtotal - (duplicateCustomer.deposit_amount || 0);

    // Get next order number for this version
    const { data: nextOrderNum } = await supabase.rpc('get_next_order_number', { p_version_id: activeVersion.id });
    const orderNumber = nextOrderNum || 1;

    // Create new order
    const { data: newOrder, error: orderError } = await supabase
      .from('orders')
      .insert({
        customer_name: duplicateCustomer.customer_name,
        phone: duplicateCustomer.phone,
        shop_name: duplicateCustomer.shop_name || null,
        address: duplicateCustomer.address || null,
        delivery_date: duplicateCustomer.delivery_date || null,
        shipping_company: duplicateCustomer.shipping_company || null,
        deposit_method: duplicateCustomer.deposit_method || null,
        deposit_amount: duplicateCustomer.deposit_amount || 0,
        extra_info: duplicateCustomer.extra_info || null,
        subtotal,
        total,
        status: 'pending',
        version_id: activeVersion.id,
        order_number: orderNumber,
        staff_member_name: getActiveStaffName(),
      })
      .select()
      .single();

    if (orderError || !newOrder) {
      toast.error('فشل في إنشاء الطلب');
      return;
    }

    // Insert order items (this will trigger stock deduction via the trigger)
    const orderItemsToInsert = selectedOrder.items.map(item => ({
      order_id: newOrder.id,
      product_id: item.product_id,
      product_code: item.product_code,
      product_name: item.product_name,
      product_description: item.product_description,
      price: item.price,
      quantity: item.quantity,
      version_id: activeVersion.id,
    }));

    const { error: itemsError } = await supabase
      .from('order_items')
      .insert(orderItemsToInsert);

    if (itemsError) {
      toast.error('فشل في إضافة المنتجات للطلب');
      // Delete the order if items failed
      await supabase.from('orders').delete().eq('id', newOrder.id);
      return;
    }

    toast.success(`تم إنشاء طلب جديد رقم #${newOrder.order_number}`);
    setDuplicateDialogOpen(false);
    loadOrders();
  };

  const handleDelete = async (id: string) => {
    if (!confirm('هل أنت متأكد من نقل هذا الطلب إلى المحذوفة مؤخراً؟ (يمكنك استعادته لاحقاً)')) return;

    const orderToDelete = orders.find((o) => o.id === id);
    const targetVersionId = activeVersion?.id || orderToDelete?.version_id;
    if (!targetVersionId) {
      toast.error('لا توجد نسخة نشطة');
      return;
    }

    try {
      // Gather full snapshot so the order can be completely restored later
      const [orderRes, items, refunds, discounts, depositsRes] = await Promise.all([
        supabase.from('orders').select('*').eq('id', id).maybeSingle(),
        loadOrderItems(id),
        loadOrderRefunds(id),
        loadOrderDiscounts(id),
        supabase.from('deposits').select('*').eq('order_id', id),
      ]);

      if (orderRes.data) {
        await saveDeletedOrderSnapshot({
          id,
          deleted_at: new Date().toISOString(),
          version_id: orderRes.data.version_id || targetVersionId,
          order: orderRes.data,
          items,
          refunds,
          deposits: depositsRes.data || [],
          discounts,
        });
      }

      // Restore stock for all items
      for (const item of items) {
        const { data: product } = await supabase
          .from('products')
          .select('stock_quantity, description')
          .eq('id', item.product_id)
          .single();
        if (product) {
          const mult = getDescriptionMultiplier(item.product_description || product.description);
          await supabase
            .from('products')
            .update({ stock_quantity: product.stock_quantity + item.quantity * mult })
            .eq('id', item.product_id);
        }
      }

      // Clean up refund rows and saved item discounts linked to this order
      await Promise.all([
        supabase.from('order_refunds').delete().eq('order_id', id),
        deleteOrderDiscounts(id),
      ]);

      const { error } = await supabase.from('orders').delete().eq('id', id);
      if (error) {
        // Roll back snapshot if order delete failed
        await permanentlyDeleteSnapshot(id).catch(() => {});
        toast.error('فشل في حذف الطلب');
      } else {
        await supabase.rpc('reset_order_number_sequence');
        toast.success('تم نقل الطلب إلى المحذوفة مؤخراً');
        setSelectedOrderIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        await Promise.all([loadOrders(false), loadDeletedOrdersList()]);
      }
    } catch (err) {
      console.error('Failed to soft delete order:', err);
      toast.error('حدث خطأ أثناء حذف الطلب');
    }
  };

  const handleRestoreOrder = async (snapshot: DeletedOrderSnapshot) => {
    setRestoringOrderId(snapshot.id);
    try {
      await restoreDeletedOrder(snapshot);
      toast.success(`تم استعادة الطلب رقم #${snapshot.order.order_number} بنجاح`);
      await Promise.all([loadOrders(false), loadDeletedOrdersList()]);
    } catch (err: any) {
      console.error('Restore order error:', err);
      toast.error(err?.message || 'فشل في استعادة الطلب');
    } finally {
      setRestoringOrderId(null);
    }
  };

  const handlePermanentDelete = async (snapshot: DeletedOrderSnapshot) => {
    if (!confirm(`هل أنت متأكد من حذف الطلب رقم #${snapshot.order.order_number} نهائياً؟ لا يمكن التراجع عن هذا الإجراء.`)) return;
    try {
      await permanentlyDeleteSnapshot(snapshot.id);
      toast.success('تم حذف الطلب نهائياً');
      setDeletedOrders((prev) => prev.filter((d) => d.id !== snapshot.id));
    } catch (err) {
      console.error('Permanent delete error:', err);
      toast.error('فشل في الحذف النهائي');
    }
  };

  const handleEmptyDeletedOrders = async () => {
    if (deletedOrders.length === 0) return;
    if (!confirm(`هل أنت متأكد من حذف جميع الطلبات المحذوفة مؤخراً (${deletedOrders.length}) نهائياً؟`)) return;
    try {
      await Promise.all(deletedOrders.map((s) => permanentlyDeleteSnapshot(s.id)));
      setDeletedOrders([]);
      toast.success('تم تفريغ المحذوفة مؤخراً بنجاح');
    } catch (err) {
      console.error('Empty deleted orders error:', err);
      toast.error('فشل في تفريغ المحذوفة مؤخراً');
    }
  };

  const handleAddProductToOrder = async () => {
    if (!selectedOrder || !addProductCode.trim()) return;

    const targetVersionId = activeVersion?.id || selectedOrder.version_id;
    const { data: product, error: productError } = await supabase
      .from('products')
      .select('*')
      .eq('code', addProductCode.trim())
      .eq('version_id', targetVersionId)
      .maybeSingle();

    if (productError || !product) {
      toast.error('المنتج غير موجود');
      return;
    }

    const mult = getDescriptionMultiplier(product.description);
    const piecesToDeduct = 1 * mult;
    const newStockPieces = product.stock_quantity - piecesToDeduct;

    // Connect to sales instructions
    const salesControl = await fetchSalesControl(targetVersionId);
    if (salesControl.mode === 'stop_at_zero') {
      if (newStockPieces < 0) {
        toast.error(`هذا المنتج نفد من المخزون ولا يمكن إضافته (المتاح: ${product.stock_quantity} قطعة)`);
        return;
      }
    } else if (salesControl.mode === 'allow_negative') {
      const limit = typeof salesControl.negative_limit === 'number' ? salesControl.negative_limit : 0;
      if (newStockPieces < limit) {
        toast.error(`لا يمكن إضافة المنتج، الحد المسموح به في المخزون هو ${limit} قطعة (المتبقي سيكون ${newStockPieces} قطعة)`);
        return;
      }
    }

    // Insert item - database trigger deduct_stock_trigger deducts (1 * multiplier) automatically
    const { data: insertedItem, error } = await supabase
      .from('order_items')
      .insert({
        order_id: selectedOrder.id,
        product_id: product.id,
        product_code: product.code,
        product_name: product.name,
        product_description: product.description,
        price: product.price,
        quantity: 1,
        version_id: targetVersionId,
      })
      .select()
      .single();

    if (error) {
      toast.error('فشل في إضافة المنتج');
    } else {
      toast.success('تم إضافة المنتج');
      if (newStockPieces <= 10) {
        sendStockAlertTelegram({
          code: product.code,
          name: product.name,
          stock_quantity: newStockPieces,
        });
      }
      const items = await loadOrderItems(selectedOrder.id);
      
      const drafts: Record<string, number | string> = {};
      items.forEach((item: any) => {
        drafts[item.id] = item.quantity;
      });
      setAdminItemDrafts(drafts);

      setAddProductCode('');
      
      // Update order totals with discounts & description multiplier & record staff editor
      const { netSubtotal, total, updatedStaffName } = await syncOrderTotals(
        selectedOrder,
        items,
        selectedOrder.refunds || [],
        selectedDiscounts
      );
      
      setSelectedOrder({ ...selectedOrder, items, subtotal: netSubtotal, total, staff_member_name: updatedStaffName });
      loadOrders(false);
    }
  };

  const handleRemoveItem = async (itemId: string) => {
    if (!selectedOrder) return;

    // Get item to restore stock
    const itemToRemove = selectedOrder.items?.find(i => i.id === itemId);
    if (!itemToRemove) return;
    
    const { error } = await supabase.from('order_items').delete().eq('id', itemId);
    if (error) {
      toast.error('فشل في حذف المنتج');
    } else {
      // Restore stock by (quantity * multiplier)
      const { data: product } = await supabase.from('products').select('stock_quantity, description').eq('id', itemToRemove.product_id).single();
      if (product) {
        const mult = getDescriptionMultiplier(itemToRemove.product_description || product.description);
        await supabase.from('products').update({
          stock_quantity: product.stock_quantity + (itemToRemove.quantity * mult)
        }).eq('id', itemToRemove.product_id);
      }

      // Remove discount for deleted item if any
      let nextDiscounts = selectedDiscounts;
      if (selectedDiscounts[itemId]) {
        nextDiscounts = { ...selectedDiscounts };
        delete nextDiscounts[itemId];
        setSelectedDiscounts(nextDiscounts);
        await saveOrderDiscounts(selectedOrder.id, activeVersion?.id || selectedOrder.version_id || '', nextDiscounts);
      }
      
      const items = await loadOrderItems(selectedOrder.id);
      const drafts: Record<string, number | string> = {};
      items.forEach((item: any) => {
        drafts[item.id] = item.quantity;
      });
      setAdminItemDrafts(drafts);
      
      // Update order totals with discounts & description multiplier & record staff editor
      const { netSubtotal, total, updatedStaffName } = await syncOrderTotals(
        selectedOrder,
        items,
        selectedOrder.refunds || [],
        nextDiscounts
      );
      
      setSelectedOrder({ ...selectedOrder, items, subtotal: netSubtotal, total, staff_member_name: updatedStaffName });
      loadOrders(false);
    }
  };

  const handleUpdateItemQuantity = async (itemId: string, quantity: number) => {
    if (!selectedOrder || quantity < 1) {
      const cur = selectedOrder?.items?.find(i => i.id === itemId);
      if (cur) setAdminItemDrafts(prev => ({ ...prev, [itemId]: cur.quantity }));
      return false;
    }

    const currentItem = selectedOrder.items?.find(i => i.id === itemId);
    if (!currentItem) return false;
    if (quantity === currentItem.quantity) {
      setAdminItemDrafts(prev => ({ ...prev, [itemId]: quantity }));
      return true;
    }
    
    const { data: product, error: pErr } = await supabase.from('products').select('id, stock_quantity, description').eq('id', currentItem.product_id).single();
    if (pErr || !product) {
      toast.error('فشل في جلب بيانات المنتج من المخزون');
      setAdminItemDrafts(prev => ({ ...prev, [itemId]: currentItem.quantity }));
      return false;
    }

    const mult = getDescriptionMultiplier(currentItem.product_description || product.description);
    const diffUnits = quantity - currentItem.quantity;
    const diffPieces = diffUnits * mult;
    const newStockPieces = product.stock_quantity - diffPieces;

    // If increasing quantity, check sales instructions
    if (diffUnits > 0) {
      const targetVersionId = activeVersion?.id || selectedOrder.version_id;
      const salesControl = await fetchSalesControl(targetVersionId);
      
      if (salesControl.mode === 'stop_at_zero') {
        if (newStockPieces < 0) {
          toast.error(`المخزون غير كافٍ (المتاح: ${product.stock_quantity} قطعة، والمطلوب إضافته: ${diffPieces} قطعة)`);
          setAdminItemDrafts(prev => ({ ...prev, [itemId]: currentItem.quantity }));
          return false;
        }
      } else if (salesControl.mode === 'allow_negative') {
        const limit = typeof salesControl.negative_limit === 'number' ? salesControl.negative_limit : 0;
        if (newStockPieces < limit) {
          toast.error(`لا يمكن زيادة الكمية، الحد المسموح به في المخزون هو ${limit} قطعة (المتبقي سيكون ${newStockPieces} قطعة)`);
          setAdminItemDrafts(prev => ({ ...prev, [itemId]: currentItem.quantity }));
          return false;
        }
      }
    }

    // Update stock in database (normal negative stock without clamping!)
    const { error: stockErr } = await supabase.from('products').update({
      stock_quantity: newStockPieces
    }).eq('id', currentItem.product_id);

    if (stockErr) {
      toast.error('فشل في تحديث المخزون');
      setAdminItemDrafts(prev => ({ ...prev, [itemId]: currentItem.quantity }));
      return false;
    }

    const { error } = await supabase.from('order_items').update({ quantity }).eq('id', itemId);
    if (error) {
      toast.error('فشل في تحديث الكمية');
      // Rollback stock on failure
      await supabase.from('products').update({
        stock_quantity: product.stock_quantity
      }).eq('id', currentItem.product_id);
      setAdminItemDrafts(prev => ({ ...prev, [itemId]: currentItem.quantity }));
      return false;
    } else {
      const items = await loadOrderItems(selectedOrder.id);
      const drafts: Record<string, number | string> = {};
      items.forEach((item: any) => {
        drafts[item.id] = item.quantity;
      });
      setAdminItemDrafts(drafts);
      
      // Update order totals with discounts & description multiplier & record staff editor
      const { netSubtotal, total, updatedStaffName } = await syncOrderTotals(
        selectedOrder,
        items,
        selectedOrder.refunds || [],
        selectedDiscounts
      );
      
      setSelectedOrder({ ...selectedOrder, items, subtotal: netSubtotal, total, staff_member_name: updatedStaffName });
      toast.success('تم تحديث الكمية بنجاح');
      loadOrders(false);
      return true;
    }
  };

  const handleAddRefundToOrder = async () => {
    if (!selectedOrder || !addRefundCode.trim() || !activeVersion) return;

    const { data: product, error: productError } = await supabase
      .from('products')
      .select('*')
      .eq('code', addRefundCode.trim())
      .eq('version_id', activeVersion.id)
      .maybeSingle();

    if (productError || !product) {
      toast.error('المنتج غير موجود');
      return;
    }

    const { error } = await supabase.from('order_refunds').insert({
      order_id: selectedOrder.id,
      product_id: product.id,
      product_code: product.code,
      product_name: product.name,
      product_description: product.description,
      price: product.price,
      quantity: 1,
      version_id: activeVersion.id,
    });

    if (error) {
      toast.error('فشل في إضافة الاسترجاع');
      return;
    }

    toast.success('تم إضافة منتج الاسترجاع');
    const refunds = await loadOrderRefunds(selectedOrder.id);
    const items = selectedOrder.items || [];
    const { netSubtotal, total, updatedStaffName } = await syncOrderTotals(
      selectedOrder,
      items,
      refunds,
      selectedDiscounts
    );
    setSelectedOrder({ ...selectedOrder, refunds, subtotal: netSubtotal, total, staff_member_name: updatedStaffName });
    setAddRefundCode('');
    loadOrders(false);
  };

  const handleUpdateRefundQuantity = async (refundId: string, quantity: number) => {
    if (!selectedOrder || quantity < 1) return;
    const { error } = await supabase.from('order_refunds').update({ quantity }).eq('id', refundId);
    if (error) {
      toast.error('فشل في تحديث الكمية');
      return;
    }
    const refunds = await loadOrderRefunds(selectedOrder.id);
    const items = selectedOrder.items || [];
    const { netSubtotal, total } = await syncOrderTotals(
      selectedOrder,
      items,
      refunds,
      selectedDiscounts
    );
    setSelectedOrder({ ...selectedOrder, refunds, subtotal: netSubtotal, total });
    loadOrders(false);
  };

  const handleRemoveRefund = async (refundId: string) => {
    if (!selectedOrder) return;
    const { error } = await supabase.from('order_refunds').delete().eq('id', refundId);
    if (error) {
      toast.error('فشل في حذف الاسترجاع');
      return;
    }
    const refunds = await loadOrderRefunds(selectedOrder.id);
    const items = selectedOrder.items || [];
    const { netSubtotal, total } = await syncOrderTotals(
      selectedOrder,
      items,
      refunds,
      selectedDiscounts
    );
    setSelectedOrder({ ...selectedOrder, refunds, subtotal: netSubtotal, total });
    loadOrders(false);
  };

  const generateInvoice = async (order: Order, preloadedDiscounts?: OrderDiscountsMap) => {
    if (!order.items) return;

    const [refunds, discounts, logoBase64, qrCodeBase64] = await Promise.all([
      order.refunds ? Promise.resolve(order.refunds) : loadOrderRefunds(order.id),
      preloadedDiscounts ? Promise.resolve(preloadedDiscounts) : loadOrderDiscounts(order.id),
      getCachedLogoBase64(logoImage),
      generateQRCodeBase64(`${window.location.origin}/edit-order?id=${order.id}`),
    ]);

    const bodyHtml = buildSingleInvoiceBodyHtml(
      order,
      order.items,
      refunds,
      discounts,
      logoBase64,
      qrCodeBase64,
      false
    );
    const invoiceHtml = wrapInvoiceDocument(`فاتورة رقم ${order.order_number}`, bodyHtml);
    printInvoiceDocument(invoiceHtml);
  };

  const toggleOrderSelection = (orderId: string) => {
    setSelectedOrderIds(prev => {
      const next = new Set(prev);
      if (next.has(orderId)) next.delete(orderId);
      else next.add(orderId);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedOrderIds.size === filteredOrders.length) {
      setSelectedOrderIds(new Set());
    } else {
      setSelectedOrderIds(new Set(filteredOrders.map(o => o.id)));
    }
  };

  const handlePrintSelected = async () => {
    const ordersToPrint = filteredOrders.filter(o => selectedOrderIds.has(o.id));
    if (ordersToPrint.length === 0) {
      toast.error('اختر طلب واحد على الأقل');
      return;
    }

    const [logoBase64, discountsByOrder, ordersWithItems] = await Promise.all([
      getCachedLogoBase64(logoImage),
      loadMultipleOrderDiscounts(ordersToPrint.map(o => o.id)),
      Promise.all(
        ordersToPrint.map(async (order) => {
          const [items, refunds, qrCodeBase64] = await Promise.all([
            loadOrderItems(order.id),
            loadOrderRefunds(order.id),
            generateQRCodeBase64(`${window.location.origin}/edit-order?id=${order.id}`),
          ]);
          return { ...order, items, refunds, qrCodeBase64 };
        })
      ),
    ]);

    const allInvoicesHtml = ordersWithItems
      .map((order) =>
        buildSingleInvoiceBodyHtml(
          order,
          order.items,
          order.refunds || [],
          discountsByOrder[order.id] || {},
          logoBase64,
          order.qrCodeBase64,
          true
        )
      )
      .join('');

    printInvoiceDocument(wrapInvoiceDocument('طباعة فواتير', allInvoicesHtml));
  };

  const handleInvoiceScan = (scannedCode: string) => {
    const trimmed = scannedCode.trim();
    if (trimmed.includes('/edit-order') || trimmed.startsWith('BABYLAND_ORDER:') || trimmed.includes('editOrder=')) {
      let orderId = '';
      if (trimmed.includes('id=')) {
        orderId = trimmed.split('id=').pop()?.split('&')[0]?.trim() || '';
      } else if (trimmed.includes('editOrder=')) {
        orderId = trimmed.split('editOrder=').pop()?.split('&')[0]?.trim() || '';
      } else {
        orderId = trimmed.replace('BABYLAND_ORDER:', '').trim();
      }
      if (orderId) {
        const match = orders.find(o => o.id === orderId);
        if (match) {
          toast.success('تم مسح كود الفاتورة بنجاح. جاري فتح الطلب للتعديل...');
          handleEdit(match);
        } else {
          toast.error('لم يتم العثور على هذا الطلب في النسخة الحالية');
        }
      }
    } else {
      setSearchCode(trimmed);
    }
  };

  const filteredOrders = useMemo(() => {
    if (!searchCode.trim()) return orders;
    const q = searchCode.trim().toLowerCase();
    return orders.filter(
      (o) =>
        o.order_number.toString().includes(q) ||
        o.phone.includes(q) ||
        o.customer_name.toLowerCase().includes(q) ||
        (o.shop_name && o.shop_name.toLowerCase().includes(q))
    );
  }, [orders, searchCode]);

  const visibleOrders = useMemo(
    () => filteredOrders.slice(0, visibleCount),
    [filteredOrders, visibleCount]
  );

  const filteredDeletedOrders = useMemo(() => {
    if (!searchCode.trim()) return deletedOrders;
    const q = searchCode.trim().toLowerCase();
    return deletedOrders.filter(
      (s) =>
        String(s.order.order_number || '').includes(q) ||
        String(s.order.phone || '').includes(q) ||
        String(s.order.customer_name || '').toLowerCase().includes(q) ||
        (s.order.shop_name && String(s.order.shop_name).toLowerCase().includes(q))
    );
  }, [deletedOrders, searchCode]);

  if (!activeVersion) {
    return <div className="text-center py-12 text-muted-foreground">جاري التحميل...</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 bg-card p-4 rounded-xl border shadow-sm">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <ShoppingCart className="h-6 w-6 text-primary" />
            الطلبات
          </h1>
          <p className="text-xs text-muted-foreground mt-0.5">إدارة ومتابعة طلبات العملاء والطباعة</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {activeTab === 'active' && selectedOrderIds.size > 0 && (
            <Button onClick={handlePrintSelected} className="gap-2">
              <Printer className="h-4 w-4" />
              طباعة ({selectedOrderIds.size}) فاتورة
            </Button>
          )}
          {activeTab === 'deleted' && deletedOrders.length > 0 && (
            <Button variant="destructive" onClick={handleEmptyDeletedOrders} className="gap-2">
              <Trash2 className="h-4 w-4" />
              تفريغ المحذوفة مؤخراً ({deletedOrders.length})
            </Button>
          )}
        </div>
      </div>

      {/* Tabs: Active Orders vs Recently Deleted */}
      <div className="flex items-center gap-2 border-b pb-2">
        <Button
          variant={activeTab === 'active' ? 'default' : 'outline'}
          size="sm"
          onClick={() => setActiveTab('active')}
          className="gap-2"
        >
          <ShoppingCart className="h-4 w-4" />
          الطلبات الحالية
          <Badge variant="secondary" className="text-[10px] px-1.5 py-0 h-5">
            {orders.length}
          </Badge>
        </Button>
        <Button
          variant={activeTab === 'deleted' ? 'destructive' : 'outline'}
          size="sm"
          onClick={() => {
            setActiveTab('deleted');
            loadDeletedOrdersList();
          }}
          className="gap-2"
        >
          <Trash2 className="h-4 w-4" />
          المحذوفة مؤخراً
          <Badge
            variant={activeTab === 'deleted' ? 'secondary' : 'outline'}
            className="text-[10px] px-1.5 py-0 h-5"
          >
            {deletedOrders.length}
          </Badge>
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="بحث برقم الطلب أو الهاتف أو الاسم أو المحل..."
            value={searchCode}
            onChange={(e) => setSearchCode(e.target.value)}
            className="pr-10"
          />
        </div>
        {activeTab === 'active' && (
          <div className="w-full sm:w-auto">
            <QRScanner onScan={handleInvoiceScan} />
          </div>
        )}
      </div>

      {activeTab === 'deleted' ? (
        loadingDeleted ? (
          <div className="text-center py-12 text-muted-foreground">جاري التحميل...</div>
        ) : filteredDeletedOrders.length === 0 ? (
          <Card className="border-dashed">
            <CardContent className="flex flex-col items-center py-12">
              <Trash2 className="h-12 w-12 text-muted-foreground mb-4 opacity-50" />
              <p className="text-muted-foreground">لا توجد طلبات محذوفة مؤخراً</p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-4">
            {filteredDeletedOrders.map((snapshot) => {
              const ord = snapshot.order;
              const isRestoring = restoringOrderId === snapshot.id;
              return (
                <Card key={snapshot.id} className="border-destructive/30 bg-destructive/5">
                  <CardContent className="p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-4">
                        <div className="text-3xl font-bold text-destructive/80">#{ord.order_number}</div>
                        <div>
                          <p className="font-bold">{ord.customer_name}</p>
                          <p className="text-sm text-muted-foreground" dir="ltr">{ord.phone}</p>
                          <p className="text-xs text-muted-foreground">
                            📅 تاريخ الطلب: {new Date(ord.created_at).toLocaleDateString('ar-EG', { year: 'numeric', month: 'short', day: 'numeric' })}
                          </p>
                          <p className="text-xs text-destructive font-medium mt-0.5">
                            🗑️ تاريخ الحذف: {new Date(snapshot.deleted_at).toLocaleString('ar-EG', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-3">
                        <div className="text-left">
                          <Badge variant="outline" className="text-xs">
                            {snapshot.items?.length || 0} منتج
                          </Badge>
                          <p className="text-lg font-bold text-foreground mt-1">
                            {Number(ord.total || 0).toFixed(2)} ج.م
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={isRestoring}
                            onClick={() => handleRestoreOrder(snapshot)}
                            className="gap-1.5 border-emerald-600 text-emerald-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
                          >
                            <RotateCcw className="h-4 w-4" />
                            {isRestoring ? 'جاري الاستعادة...' : 'استعادة'}
                          </Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            disabled={isRestoring}
                            onClick={() => handlePermanentDelete(snapshot)}
                            className="gap-1.5"
                          >
                            <Trash2 className="h-4 w-4" />
                            حذف نهائي
                          </Button>
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )
      ) : loading ? (
        <div className="text-center py-12 text-muted-foreground">جاري التحميل...</div>
      ) : filteredOrders.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center py-12">
            <ShoppingCart className="h-12 w-12 text-muted-foreground mb-4" />
            <p className="text-muted-foreground">لا توجد طلبات</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center gap-2 mb-2">
            <Checkbox
              checked={selectedOrderIds.size === filteredOrders.length && filteredOrders.length > 0}
              onCheckedChange={toggleSelectAll}
            />
            <span className="text-sm text-muted-foreground">تحديد الكل</span>
          </div>
          {visibleOrders.map((order) => (
            <Card key={order.id} className={`hover:shadow-baby transition-shadow ${selectedOrderIds.has(order.id) ? 'ring-2 ring-primary' : ''}`}>
              <CardContent className="p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-4">
                    <Checkbox
                      checked={selectedOrderIds.has(order.id)}
                      onCheckedChange={() => toggleOrderSelection(order.id)}
                    />
                    <div className="text-3xl font-bold text-primary">#{order.order_number}</div>
                    <div>
                      <p className="font-bold">{order.customer_name}</p>
                      <p className="text-sm text-muted-foreground" dir="ltr">{order.phone}</p>
                      <p className="text-xs text-muted-foreground">
                        📅 {new Date(order.created_at).toLocaleDateString('ar-EG', { year: 'numeric', month: 'short', day: 'numeric' })}
                      </p>
                      {order.staff_member_name ? (
                        <Badge className="bg-purple-100 text-purple-800 mt-1">
                          👷 موظف: {order.staff_member_name}
                        </Badge>
                      ) : (
                        <Badge className="bg-blue-100 text-blue-800 mt-1">
                          👤 عميل
                        </Badge>
                      )}
                      {(() => {
                        const b = order.branch || (order.extra_info?.includes('نيلي') ? 'نيلي' : order.extra_info?.includes('العبور') ? 'العبور' : null);
                        return b ? (
                          <Badge className={cn("mt-1 mr-1", b === 'نيلي' ? "bg-blue-100 text-blue-800 border border-blue-200" : "bg-emerald-100 text-emerald-800 border border-emerald-200")}>
                            🏢 فرع: {b}
                          </Badge>
                        ) : null;
                      })()}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="text-left">
                      <Badge className={statusColors[order.status || 'pending'] || 'bg-amber-100 text-amber-800'}>
                        {statusLabels[order.status || 'pending'] || 'قيد الانتظار'}
                      </Badge>
                      <p className="text-lg font-bold text-primary mt-1">{(order.total || 0).toFixed(2)} ج.م</p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Button size="sm" variant="outline" onClick={() => handleView(order)} title="عرض الطلب">
                        <Eye className="h-4 w-4" />
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => handleEdit(order)} title="تعديل الطلب">
                        <Edit2 className="h-4 w-4" />
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => handleDuplicate(order)} title="نسخ الطلب">
                        <Copy className="h-4 w-4" />
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="border-green-500 text-green-600 hover:bg-green-50 dark:hover:bg-green-950/30"
                        onClick={() => handleSendWhatsApp(order)}
                        title="إرسال الفاتورة على واتساب"
                      >
                        <MessageCircle className="h-4 w-4" />
                      </Button>
                      <Button size="sm" variant="outline" onClick={async () => {
                        const [items, refunds, discounts] = await Promise.all([
                          loadOrderItems(order.id),
                          loadOrderRefunds(order.id),
                          loadOrderDiscounts(order.id),
                        ]);
                        generateInvoice({ ...order, items, refunds }, discounts);
                      }} title="طباعة الفاتورة">
                        <FileText className="h-4 w-4" />
                      </Button>
                      <Button size="sm" variant="outline" className="text-destructive" onClick={() => handleDelete(order.id)} title="حذف الطلب">
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
          {filteredOrders.length > visibleCount && (
            <div className="flex justify-center pt-2">
              <Button
                variant="outline"
                onClick={() => setVisibleCount((prev) => prev + 30)}
                className="gap-2"
              >
                عرض المزيد ({filteredOrders.length - visibleCount} طلب متبقي)
              </Button>
            </div>
          )}
        </div>
      )}

      {/* View Order Dialog */}
      <Dialog open={viewDialogOpen} onOpenChange={setViewDialogOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>طلب رقم #{selectedOrder?.order_number}</DialogTitle>
          </DialogHeader>
          {selectedOrder && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4 text-sm">
                <div><strong>العميل:</strong> {selectedOrder.customer_name}</div>
                <div><strong>الهاتف:</strong> {selectedOrder.phone}</div>
                {selectedOrder.shop_name && <div><strong>المحل:</strong> {selectedOrder.shop_name}</div>}
                {selectedOrder.address && <div><strong>العنوان:</strong> {selectedOrder.address}</div>}
                {selectedOrder.delivery_date && <div><strong>تاريخ التسليم:</strong> {selectedOrder.delivery_date}</div>}
                {selectedOrder.shipping_company && <div><strong>شركة الشحن:</strong> {selectedOrder.shipping_company}</div>}
              </div>
              <div className="border rounded-lg overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted">
                    <tr>
                      <th className="p-3 text-right">المنتج</th>
                      <th className="p-3 text-right">السعر</th>
                      <th className="p-3 text-right">الكمية</th>
                      <th className="p-3 text-right">الخصم</th>
                      <th className="p-3 text-right">الإجمالي</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedOrder.items?.map((item) => {
                      const gross = calculateGrossItemTotal(item);
                      const disc = selectedDiscounts[item.id];
                      const discAmt = calculateDiscountAmount(gross, disc);
                      const net = calculateNetItemTotal(item, disc);
                      return (
                        <tr key={item.id} className="border-t">
                          <td className="p-3">
                            <p className="font-medium">{item.product_name}</p>
                            <p className="text-xs text-muted-foreground">#{item.product_code}</p>
                          </td>
                          <td className="p-3">{item.price} ج.م</td>
                          <td className="p-3">{item.quantity}</td>
                          <td className="p-3 text-emerald-700 font-medium text-xs">
                            {discAmt > 0 && disc ? formatDiscountLabel(disc, gross) : '-'}
                          </td>
                          <td className="p-3">
                            {discAmt > 0 ? (
                              <div className="flex flex-col">
                                <span className="text-[11px] line-through text-muted-foreground">{gross.toFixed(2)} ج.م</span>
                                <span className="font-bold text-emerald-700">{net.toFixed(2)} ج.م</span>
                              </div>
                            ) : (
                              `${gross.toFixed(2)} ج.م`
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {selectedOrder.refunds && selectedOrder.refunds.length > 0 && (
                <div className="border rounded-lg overflow-hidden border-destructive/40">
                  <div className="bg-destructive/10 px-3 py-2 font-bold text-destructive text-sm">منتجات الاسترجاع</div>
                  <table className="w-full text-sm">
                    <thead className="bg-muted">
                      <tr>
                        <th className="p-3 text-right">المنتج</th>
                        <th className="p-3 text-right">السعر</th>
                        <th className="p-3 text-right">الكمية</th>
                        <th className="p-3 text-right">الإجمالي</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedOrder.refunds.map((r) => {
                        const rt = calculateItemTotal(r as unknown as OrderItem);
                        return (
                          <tr key={r.id} className="border-t">
                            <td className="p-3">
                              <p className="font-medium">{r.product_name}</p>
                              <p className="text-xs text-muted-foreground">#{r.product_code}</p>
                            </td>
                            <td className="p-3">{r.price} ج.م</td>
                            <td className="p-3">{r.quantity}</td>
                            <td className="p-3">{rt.toFixed(2)} ج.م</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="text-left space-y-1">
                {(() => {
                  const { grossSubtotal, totalDiscount, netSubtotal, refundTotal, total } = calculateOrderTotals(
                    selectedOrder.items || [],
                    selectedDiscounts,
                    selectedOrder.refunds || [],
                    selectedOrder.deposit_amount
                  );
                  return (
                    <>
                      {totalDiscount > 0 ? (
                        <>
                          <p>الإجمالي قبل الخصم: {grossSubtotal.toFixed(2)} ج.م</p>
                          <p className="text-emerald-700 font-bold">إجمالي الخصم: -{totalDiscount.toFixed(2)} ج.م</p>
                          <p>الصافي بعد الخصم: {netSubtotal.toFixed(2)} ج.م</p>
                        </>
                      ) : (
                        <p>الإجمالي الفرعي: {grossSubtotal.toFixed(2)} ج.م</p>
                      )}
                      {refundTotal > 0 && (
                        <p className="text-destructive">إجمالي الاسترجاع: -{refundTotal.toFixed(2)} ج.م</p>
                      )}
                      {selectedOrder.deposit_amount > 0 && (
                        <p className="text-secondary">العربون: -{selectedOrder.deposit_amount.toFixed(2)} ج.م</p>
                      )}
                      <p className="text-xl font-bold text-primary">المطلوب: {total.toFixed(2)} ج.م</p>
                    </>
                  );
                })()}
              </div>
              <div className="flex flex-wrap gap-2 pt-2 border-t">
                <Button
                  className="flex-1 gap-2"
                  onClick={() => generateInvoice(selectedOrder, selectedDiscounts)}
                >
                  <Printer className="h-4 w-4" />
                  طباعة الفاتورة
                </Button>
                <Button
                  variant="outline"
                  className="flex-1 gap-2 border-green-500 text-green-600 hover:bg-green-50 dark:hover:bg-green-950/30"
                  onClick={() => handleSendWhatsApp(selectedOrder, selectedDiscounts)}
                >
                  <MessageCircle className="h-4 w-4" />
                  إرسال على واتساب
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Duplicate Order Dialog */}
      <Dialog open={duplicateDialogOpen} onOpenChange={setDuplicateDialogOpen}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>نسخ طلب رقم #{selectedOrder?.order_number} لعميل جديد</DialogTitle>
          </DialogHeader>
          {selectedOrder && (
            <div className="space-y-6">
              {/* New Customer Information */}
              <div className="border rounded-lg p-4 space-y-4">
                <h3 className="font-bold text-lg border-b pb-2">معلومات العميل الجديد</h3>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="text-sm text-muted-foreground">اسم العميل *</label>
                    <Input
                      value={duplicateCustomer.customer_name}
                      onChange={(e) => setDuplicateCustomer({ ...duplicateCustomer, customer_name: e.target.value })}
                      placeholder="أدخل اسم العميل"
                    />
                  </div>
                  <div>
                    <label className="text-sm text-muted-foreground">رقم الهاتف *</label>
                    <Input
                      value={duplicateCustomer.phone}
                      onChange={(e) => setDuplicateCustomer({ ...duplicateCustomer, phone: e.target.value })}
                      placeholder="أدخل رقم الهاتف"
                      dir="ltr"
                    />
                  </div>
                  <div>
                    <label className="text-sm text-muted-foreground">اسم المحل</label>
                    <Input
                      value={duplicateCustomer.shop_name}
                      onChange={(e) => setDuplicateCustomer({ ...duplicateCustomer, shop_name: e.target.value })}
                      placeholder="أدخل اسم المحل"
                    />
                  </div>
                  <div>
                    <label className="text-sm text-muted-foreground">العنوان</label>
                    <Input
                      value={duplicateCustomer.address}
                      onChange={(e) => setDuplicateCustomer({ ...duplicateCustomer, address: e.target.value })}
                      placeholder="أدخل العنوان"
                    />
                  </div>
                  <div>
                    <label className="text-sm text-muted-foreground">تاريخ التسليم</label>
                    <Input
                      type="date"
                      value={duplicateCustomer.delivery_date}
                      onChange={(e) => setDuplicateCustomer({ ...duplicateCustomer, delivery_date: e.target.value })}
                      dir="ltr"
                    />
                  </div>
                  <div>
                    <label className="text-sm text-muted-foreground">شركة الشحن</label>
                    <Input
                      value={duplicateCustomer.shipping_company}
                      onChange={(e) => setDuplicateCustomer({ ...duplicateCustomer, shipping_company: e.target.value })}
                      placeholder="أدخل شركة الشحن"
                    />
                  </div>
                </div>
              </div>

              {/* Deposit Section */}
              <div className="border rounded-lg p-4 space-y-4">
                <h3 className="font-bold text-lg border-b pb-2">معلومات العربون</h3>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="text-sm text-muted-foreground">طريقة الدفع</label>
                    <select
                      className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background"
                      value={duplicateCustomer.deposit_method}
                      onChange={(e) => setDuplicateCustomer({ ...duplicateCustomer, deposit_method: e.target.value })}
                    >
                      <option value="">بدون عربون</option>
                      <option value="cash">كاش</option>
                      <option value="instapay">انستاباي</option>
                      <option value="vodafone_cash">فودافون كاش</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-sm text-muted-foreground">قيمة العربون</label>
                    <Input
                      type="number"
                      min="0"
                      value={duplicateCustomer.deposit_amount}
                      onChange={(e) => setDuplicateCustomer({ ...duplicateCustomer, deposit_amount: parseFloat(e.target.value) || 0 })}
                      dir="ltr"
                    />
                  </div>
                </div>
                <div>
                  <label className="text-sm text-muted-foreground">ملاحظات إضافية</label>
                  <Input
                    value={duplicateCustomer.extra_info}
                    onChange={(e) => setDuplicateCustomer({ ...duplicateCustomer, extra_info: e.target.value })}
                    placeholder="أي ملاحظات إضافية"
                  />
                </div>
              </div>

              {/* Products Preview */}
              <div className="border rounded-lg p-4 space-y-4">
                <h3 className="font-bold text-lg border-b pb-2">المنتجات (من الطلب الأصلي)</h3>
                <div className="border rounded-lg overflow-hidden">
                  <table className="w-full text-sm">
                    <thead className="bg-muted">
                      <tr>
                        <th className="p-3 text-right">المنتج</th>
                        <th className="p-3 text-right">السعر</th>
                        <th className="p-3 text-right">الكمية</th>
                        <th className="p-3 text-right">الإجمالي</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedOrder.items?.map((item) => {
                        const itemTotal = calculateItemTotal(item);
                        return (
                          <tr key={item.id} className="border-t">
                            <td className="p-3">
                              <p className="font-medium">{item.product_name}</p>
                              <p className="text-xs text-muted-foreground">#{item.product_code}</p>
                            </td>
                            <td className="p-3">{item.price} ج.م</td>
                            <td className="p-3">{item.quantity}</td>
                            <td className="p-3">{itemTotal.toFixed(2)} ج.م</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Totals */}
              <div className="text-left space-y-1 border-t pt-4">
                {(() => {
                  const calcSubtotal = selectedOrder.items?.reduce((sum, item) => sum + calculateItemTotal(item), 0) || 0;
                  const calcTotal = calcSubtotal - (duplicateCustomer.deposit_amount || 0);
                  return (
                    <>
                      <p>الإجمالي الفرعي: {calcSubtotal.toFixed(2)} ج.م</p>
                      {duplicateCustomer.deposit_amount > 0 && (
                        <p className="text-secondary">العربون: -{duplicateCustomer.deposit_amount.toFixed(2)} ج.م</p>
                      )}
                      <p className="text-xl font-bold text-primary">المطلوب: {calcTotal.toFixed(2)} ج.م</p>
                    </>
                  );
                })()}
              </div>

              <Button onClick={handleCreateDuplicateOrder} className="w-full gap-2">
                <Copy className="h-4 w-4" />
                إنشاء طلب جديد
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Edit Order Dialog */}
      <Dialog open={editDialogOpen} onOpenChange={setEditDialogOpen}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>تعديل طلب رقم #{selectedOrder?.order_number}</DialogTitle>
          </DialogHeader>
          {selectedOrder && (
            <div className="space-y-6">
              {/* Customer Information Section */}
              <div className="border rounded-lg p-4 space-y-4">
                <h3 className="font-bold text-lg border-b pb-2">معلومات العميل</h3>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="text-sm text-muted-foreground">اسم العميل</label>
                    <Input
                      value={selectedOrder.customer_name}
                      onChange={(e) => setSelectedOrder({ ...selectedOrder, customer_name: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="text-sm text-muted-foreground">رقم الهاتف</label>
                    <Input
                      value={selectedOrder.phone}
                      onChange={(e) => setSelectedOrder({ ...selectedOrder, phone: e.target.value })}
                      dir="ltr"
                    />
                  </div>
                  <div>
                    <label className="text-sm text-muted-foreground">اسم المحل</label>
                    <Input
                      value={selectedOrder.shop_name || ''}
                      onChange={(e) => setSelectedOrder({ ...selectedOrder, shop_name: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="text-sm text-muted-foreground">العنوان</label>
                    <Input
                      value={selectedOrder.address || ''}
                      onChange={(e) => setSelectedOrder({ ...selectedOrder, address: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="text-sm text-muted-foreground">تاريخ التسليم</label>
                    <Input
                      type="date"
                      value={selectedOrder.delivery_date || ''}
                      onChange={(e) => setSelectedOrder({ ...selectedOrder, delivery_date: e.target.value })}
                      dir="ltr"
                    />
                  </div>
                  <div>
                    <label className="text-sm text-muted-foreground">شركة الشحن</label>
                    <Input
                      value={selectedOrder.shipping_company || ''}
                      onChange={(e) => setSelectedOrder({ ...selectedOrder, shipping_company: e.target.value })}
                    />
                  </div>
                </div>
              </div>

              {/* Deposit Section */}
              <div className="border rounded-lg p-4 space-y-4">
                <h3 className="font-bold text-lg border-b pb-2">معلومات العربون</h3>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="text-sm text-muted-foreground">طريقة الدفع</label>
                    <select
                      className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background"
                      value={selectedOrder.deposit_method || ''}
                      onChange={(e) => setSelectedOrder({ ...selectedOrder, deposit_method: e.target.value || null })}
                    >
                      <option value="">بدون عربون</option>
                      <option value="cash">كاش</option>
                      <option value="instapay">انستاباي</option>
                      <option value="vodafone_cash">فودافون كاش</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-sm text-muted-foreground">قيمة العربون</label>
                    <Input
                      type="number"
                      min="0"
                      value={selectedOrder.deposit_amount}
                      onChange={(e) => setSelectedOrder({ ...selectedOrder, deposit_amount: parseFloat(e.target.value) || 0 })}
                      dir="ltr"
                    />
                  </div>
                </div>
                <Button 
                  variant="outline" 
                  className="w-full"
                  onClick={async () => {
                    const { netSubtotal, total } = calculateOrderTotals(
                      selectedOrder.items || [],
                      selectedDiscounts,
                      selectedOrder.refunds || [],
                      selectedOrder.deposit_amount
                    );
                    const activeStaff = getActiveStaffName();
                    const updatedStaffName = activeStaff || selectedOrder.staff_member_name;
                    
                    const { error } = await supabase.from('orders').update({
                      customer_name: selectedOrder.customer_name,
                      phone: selectedOrder.phone,
                      shop_name: selectedOrder.shop_name,
                      address: selectedOrder.address,
                      delivery_date: selectedOrder.delivery_date,
                      shipping_company: selectedOrder.shipping_company,
                      deposit_method: selectedOrder.deposit_method,
                      deposit_amount: selectedOrder.deposit_amount,
                      subtotal: netSubtotal,
                      total,
                      staff_member_name: updatedStaffName,
                    }).eq('id', selectedOrder.id);
                    
                    setSelectedOrder({ ...selectedOrder, subtotal: netSubtotal, total, staff_member_name: updatedStaffName });

                    if (error) {
                      toast.error('فشل في حفظ التعديلات');
                    } else {
                      // Update the deposits table as well
                      // First, check if a deposit exists for this order
                      const { data: existingDeposit } = await supabase
                        .from('deposits')
                        .select('id')
                        .eq('order_id', selectedOrder.id)
                        .maybeSingle();

                      if (selectedOrder.deposit_amount > 0 && selectedOrder.deposit_method) {
                        if (existingDeposit) {
                          // Update existing deposit
                          await supabase.from('deposits').update({
                            amount: selectedOrder.deposit_amount,
                            method: selectedOrder.deposit_method,
                            customer_name: selectedOrder.customer_name,
                            branch: selectedOrder.branch,
                          }).eq('order_id', selectedOrder.id);
                        } else {
                          // Create new deposit - need to get version_id from the order
                          const { data: orderVersion } = await supabase
                            .from('orders')
                            .select('version_id')
                            .eq('id', selectedOrder.id)
                            .single();
                          
                          if (orderVersion) {
                            await supabase.from('deposits').insert({
                              order_id: selectedOrder.id,
                              order_number: selectedOrder.order_number,
                              customer_name: selectedOrder.customer_name,
                              amount: selectedOrder.deposit_amount,
                              method: selectedOrder.deposit_method,
                              version_id: orderVersion.version_id,
                              branch: selectedOrder.branch,
                            });
                          }
                        }
                      } else if (existingDeposit) {
                        // Remove deposit if amount is 0 or no method selected
                        await supabase.from('deposits').delete().eq('order_id', selectedOrder.id);
                      }

                      toast.success('تم حفظ التعديلات');
                      loadOrders();
                    }
                  }}
                >
                  حفظ معلومات العميل والعربون
                </Button>
              </div>

              {/* Products Section */}
              <div className="border rounded-lg p-4 space-y-4">
                <h3 className="font-bold text-lg border-b pb-2">المنتجات</h3>
                <div className="flex gap-2">
                  <Input
                    placeholder="أدخل كود المنتج"
                    value={addProductCode}
                    onChange={(e) => setAddProductCode(e.target.value)}
                    dir="ltr"
                  />
                  <Button onClick={handleAddProductToOrder} className="gap-2">
                    <Plus className="h-4 w-4" />
                    إضافة
                  </Button>
                </div>
                <div className="border rounded-lg overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-muted">
                      <tr>
                        <th className="p-3 text-right">المنتج</th>
                        <th className="p-3 text-right">السعر</th>
                        <th className="p-3 text-right">الكمية</th>
                        <th className="p-3 text-right">خصم المنتج (ج.م / %)</th>
                        <th className="p-3 text-right">الإجمالي</th>
                        <th className="p-3 text-right">إجراءات</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedOrder.items?.map((item) => {
                        const gross = calculateGrossItemTotal(item);
                        const disc = selectedDiscounts[item.id];
                        const discAmt = calculateDiscountAmount(gross, disc);
                        const net = calculateNetItemTotal(item, disc);
                        return (
                          <tr key={item.id} className="border-t">
                            <td className="p-3">
                              <p className="font-medium">{item.product_name}</p>
                              <p className="text-xs text-muted-foreground">#{item.product_code}</p>
                            </td>
                            <td className="p-3 whitespace-nowrap">{item.price} ج.م</td>
                            <td className="p-3">
                              <div className="flex items-center gap-1">
                                <Button
                                  size="icon"
                                  variant="outline"
                                  className="h-8 w-8 text-primary font-bold"
                                  onClick={() => handleUpdateItemQuantity(item.id, item.quantity - 1)}
                                  disabled={item.quantity <= 1}
                                >
                                  <Minus className="h-3 w-3" />
                                </Button>
                                <Input
                                  type="number"
                                  min="1"
                                  value={adminItemDrafts[item.id] ?? item.quantity}
                                  onChange={(e) => setAdminItemDrafts(prev => ({ ...prev, [item.id]: e.target.value }))}
                                  onBlur={(e) => {
                                    const val = parseInt(e.target.value);
                                    if (!val || val < 1 || val === item.quantity) {
                                      setAdminItemDrafts(prev => ({ ...prev, [item.id]: item.quantity }));
                                      return;
                                    }
                                    handleUpdateItemQuantity(item.id, val);
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      (e.target as HTMLInputElement).blur();
                                    }
                                  }}
                                  className="w-16 h-8 text-center font-bold"
                                  dir="ltr"
                                />
                                <Button
                                  size="icon"
                                  variant="outline"
                                  className="h-8 w-8 text-primary font-bold"
                                  onClick={() => handleUpdateItemQuantity(item.id, item.quantity + 1)}
                                >
                                  <Plus className="h-3 w-3" />
                                </Button>
                              </div>
                            </td>
                            <td className="p-3">
                              <ItemDiscountControl
                                grossTotal={gross}
                                discount={disc}
                                onChange={(next) => handleUpdateItemDiscount(item.id, next)}
                              />
                            </td>
                            <td className="p-3 whitespace-nowrap">
                              {discAmt > 0 ? (
                                <div className="flex flex-col">
                                  <span className="text-[11px] line-through text-muted-foreground">{gross.toFixed(2)} ج.م</span>
                                  <span className="font-bold text-emerald-700 dark:text-emerald-400">{net.toFixed(2)} ج.م</span>
                                </div>
                              ) : (
                                <span className="font-bold">{gross.toFixed(2)} ج.م</span>
                              )}
                            </td>
                            <td className="p-3">
                              <Button size="sm" variant="ghost" className="text-destructive" onClick={() => handleRemoveItem(item.id)}>
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="text-left space-y-1 border-t pt-4">
                {(() => {
                  const { grossSubtotal, totalDiscount, netSubtotal, refundTotal, total } = calculateOrderTotals(
                    selectedOrder.items || [],
                    selectedDiscounts,
                    selectedOrder.refunds || [],
                    selectedOrder.deposit_amount
                  );
                  return (
                    <>
                      {totalDiscount > 0 ? (
                        <>
                          <p>الإجمالي قبل الخصم: {grossSubtotal.toFixed(2)} ج.م</p>
                          <p className="text-emerald-700 font-bold">إجمالي الخصم: -{totalDiscount.toFixed(2)} ج.م</p>
                          <p>الصافي بعد الخصم: {netSubtotal.toFixed(2)} ج.م</p>
                        </>
                      ) : (
                        <p>الإجمالي الفرعي: {grossSubtotal.toFixed(2)} ج.م</p>
                      )}
                      {refundTotal > 0 && (
                        <p className="text-destructive">إجمالي الاسترجاع: -{refundTotal.toFixed(2)} ج.م</p>
                      )}
                      {selectedOrder.deposit_amount > 0 && (
                        <p className="text-secondary">العربون: -{selectedOrder.deposit_amount.toFixed(2)} ج.م</p>
                      )}
                      <p className="text-xl font-bold text-primary">المطلوب: {total.toFixed(2)} ج.م</p>
                    </>
                  );
                })()}
              </div>

              <div className="flex flex-wrap gap-2 pt-2 border-t">
                <Button
                  className="flex-1 gap-2"
                  onClick={() => generateInvoice(selectedOrder, selectedDiscounts)}
                >
                  <Printer className="h-4 w-4" />
                  طباعة فاتورة جديدة
                </Button>
                <Button
                  variant="outline"
                  className="flex-1 gap-2 border-green-500 text-green-600 hover:bg-green-50 dark:hover:bg-green-950/30"
                  onClick={() => handleSendWhatsApp(selectedOrder, selectedDiscounts)}
                >
                  <MessageCircle className="h-4 w-4" />
                  إرسال الفاتورة على واتساب
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default Orders;
