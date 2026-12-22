import { useEffect, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { ShoppingCart, Save, ArrowRight, Plus, Minus, Trash2, CheckCircle2, User, Lock, KeyRound, Eye, EyeOff, Printer, MessageCircle } from 'lucide-react';
import logoImage from '@/assets/bambino-logo.jpg';
import { fetchSalesControl } from '@/hooks/use-sales-control';
import ItemDiscountControl from '@/components/ItemDiscountControl';
import {
  ItemDiscount,
  OrderDiscountsMap,
  getDescriptionMultiplier,
  calculateGrossItemTotal,
  calculateDiscountAmount,
  calculateNetItemTotal,
  calculateOrderTotals,
  loadOrderDiscounts,
  saveOrderDiscounts,
} from '@/lib/orderDiscounts';
import {
  getCachedLogoBase64,
  generateQRCodeBase64,
  openOrderWhatsApp,
  buildSingleInvoiceBodyHtml,
  wrapInvoiceDocument,
  printInvoiceDocument,
} from '@/lib/invoiceUtils';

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
  staff_member_name: string | null;
  version_id: string;
  items?: OrderItem[];
  refunds?: OrderRefund[];
}

const calculateItemTotal = (item: OrderItem): number => {
  return calculateGrossItemTotal(item);
};

const QuickOrderEdit = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const orderId = searchParams.get('id');

  const [order, setOrder] = useState<Order | null>(null);
  const [discounts, setDiscounts] = useState<OrderDiscountsMap>({});
  const [itemDrafts, setItemDrafts] = useState<Record<string, number | string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [addProductCode, setAddProductCode] = useState('');
  const [addRefundCode, setAddRefundCode] = useState('');
  const [editorName, setEditorName] = useState('');

  // Staff Authentication Guard State
  const [isStaffAuth, setIsStaffAuth] = useState(false);
  const [staffPin, setStaffPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);

  useEffect(() => {
    // Check existing staff or admin session
    const staffStr = sessionStorage.getItem('bambino_staff') || sessionStorage.getItem('babyland_staff');
    if (staffStr) {
      try {
        const staff = JSON.parse(staffStr);
        if (staff?.name) {
          setIsStaffAuth(true);
          setEditorName(staff.name);
        }
      } catch (e) {}
    } else if (sessionStorage.getItem('bambino_admin') === 'true' || sessionStorage.getItem('babyland_admin') === 'true') {
      setIsStaffAuth(true);
      setEditorName('الإدارة');
    }
  }, []);

  const handleStaffLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!staffPin.trim()) {
      toast.error('الرجاء إدخال الرمز السري للموظف');
      return;
    }

    setLoginLoading(true);

    try {
      // 1. Check in staff_members table
      const { data: staffData } = await supabase
        .from('staff_members')
        .select('*')
        .eq('password', staffPin.trim())
        .eq('is_active', true);

      if (staffData && staffData.length > 0) {
        const staffMember = staffData[0];
        const staffInfo = JSON.stringify({
          id: staffMember.id,
          name: staffMember.name,
          permissions: staffMember.permissions || [],
        });
        sessionStorage.setItem('bambino_staff', staffInfo);
        sessionStorage.setItem('babyland_staff', staffInfo);
        setIsStaffAuth(true);
        setEditorName(staffMember.name);
        toast.success(`أهلاً بك يا ${staffMember.name}`);
        setLoginLoading(false);
        return;
      }

      // 2. Fallback check for admin password
      const { data: adminSetting } = await supabase
        .from('app_settings')
        .select('value')
        .eq('key', 'admin_password')
        .maybeSingle();

      const expectedAdminPassword = adminSetting?.value || '5831';
      if (staffPin.trim() === expectedAdminPassword) {
        sessionStorage.setItem('bambino_admin', 'true');
        sessionStorage.setItem('babyland_admin', 'true');
        setIsStaffAuth(true);
        setEditorName('الإدارة');
        toast.success('تم التأكيد كإدارة المتجر');
        setLoginLoading(false);
        return;
      }

      toast.error('الرمز السري غير صحيح أو الحساب غير نشط');
    } catch (err) {
      console.error('Staff auth error:', err);
      toast.error('حدث خطأ أثناء التحقق من الرمز السري');
    } finally {
      setLoginLoading(false);
    }
  };

  const loadOrder = async () => {
    if (!orderId || !isStaffAuth) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const { data: orderData, error: orderError } = await supabase
        .from('orders')
        .select('*')
        .eq('id', orderId)
        .single();

      if (orderError || !orderData) {
        toast.error('لم يتم العثور على هذا الطلب');
        setLoading(false);
        return;
      }

      const [itemsRes, refundsRes, loadedDiscounts] = await Promise.all([
        supabase.from('order_items').select('*').eq('order_id', orderId),
        supabase.from('order_refunds').select('*').eq('order_id', orderId),
        loadOrderDiscounts(orderId),
      ]);

      const loadedOrder: Order = {
        ...orderData,
        items: itemsRes.data || [],
        refunds: (refundsRes.data || []) as OrderRefund[],
      };

      const drafts: Record<string, number | string> = {};
      (itemsRes.data || []).forEach((item: any) => {
        drafts[item.id] = item.quantity;
      });
      setItemDrafts(drafts);
      setDiscounts(loadedDiscounts);

      setOrder(loadedOrder);
      if (!editorName && loadedOrder.staff_member_name) {
        setEditorName(loadedOrder.staff_member_name);
      }
    } catch (err) {
      console.error('Error loading order for editing:', err);
      toast.error('حدث خطأ في تحميل الطلب');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isStaffAuth) {
      loadOrder();
    } else {
      setLoading(false);
    }
  }, [orderId, isStaffAuth]);

  const handleAddProduct = async () => {
    if (!order || !addProductCode.trim()) return;

    const { data: product, error } = await supabase
      .from('products')
      .select('*')
      .eq('code', addProductCode.trim())
      .eq('version_id', order.version_id)
      .maybeSingle();

    if (error || !product) {
      toast.error('المنتج غير موجود في هذه النسخة');
      return;
    }

    const mult = getDescriptionMultiplier(product.description);
    const piecesToDeduct = 1 * mult;
    const newStockPieces = product.stock_quantity - piecesToDeduct;

    // Connect to sales instructions
    const salesControl = await fetchSalesControl(order.version_id);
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
    const { data: insertedItem, error: insertErr } = await supabase
      .from('order_items')
      .insert({
        order_id: order.id,
        product_id: product.id,
        product_code: product.code,
        product_name: product.name,
        product_description: product.description,
        price: product.price,
        quantity: 1,
        version_id: order.version_id,
      })
      .select()
      .single();

    if (insertErr) {
      toast.error('فشل في إضافة المنتج');
    } else {
      toast.success(`تمت إضافة "${product.name}" للطلب`);
      setAddProductCode('');

      // Immediately sync orders subtotal & total with discounts
      const updatedItems = insertedItem ? [...(order.items || []), insertedItem] : (order.items || []);
      const { netSubtotal, total } = calculateOrderTotals(updatedItems, discounts, order.refunds || [], order.deposit_amount);
      const finalStaffName = editorName.trim() || order.staff_member_name || 'موظف مبيعات';

      await supabase.from('orders').update({
        subtotal: netSubtotal,
        total,
        staff_member_name: finalStaffName,
      }).eq('id', order.id);

      await loadOrder();
    }
  };

  const handleRemoveItem = async (itemId: string) => {
    if (!order) return;
    const itemToRemove = order.items?.find(i => i.id === itemId);
    if (!itemToRemove) return;

    const { error } = await supabase.from('order_items').delete().eq('id', itemId);
    if (error) {
      toast.error('فشل في حذف المنتج');
    } else {
      // Restore stock by (quantity * multiplier) pieces
      const { data: product } = await supabase
        .from('products')
        .select('stock_quantity, description')
        .eq('id', itemToRemove.product_id)
        .single();

      if (product) {
        const mult = getDescriptionMultiplier(itemToRemove.product_description || product.description);
        await supabase.from('products').update({
          stock_quantity: product.stock_quantity + (itemToRemove.quantity * mult)
        }).eq('id', itemToRemove.product_id);
      }

      // Remove discount for deleted item if present
      let nextDiscounts = discounts;
      if (discounts[itemId]) {
        nextDiscounts = { ...discounts };
        delete nextDiscounts[itemId];
        setDiscounts(nextDiscounts);
        await saveOrderDiscounts(order.id, order.version_id, nextDiscounts);
      }

      // Immediately sync orders subtotal & total with discounts
      const remainingItems = (order.items || []).filter(i => i.id !== itemId);
      const { netSubtotal, total } = calculateOrderTotals(remainingItems, nextDiscounts, order.refunds || [], order.deposit_amount);
      const finalStaffName = editorName.trim() || order.staff_member_name || 'موظف مبيعات';

      await supabase.from('orders').update({
        subtotal: netSubtotal,
        total,
        staff_member_name: finalStaffName,
      }).eq('id', order.id);

      toast.success('تم حذف المنتج من الطلب');
      await loadOrder();
    }
  };

  const handleUpdateItemDiscount = async (itemId: string, discount: ItemDiscount | null) => {
    if (!order) return;
    const nextDiscounts: OrderDiscountsMap = { ...discounts };
    if (discount && discount.value > 0) {
      nextDiscounts[itemId] = discount;
    } else {
      delete nextDiscounts[itemId];
    }

    try {
      await saveOrderDiscounts(order.id, order.version_id, nextDiscounts);
      setDiscounts(nextDiscounts);

      const { netSubtotal, total } = calculateOrderTotals(
        order.items || [],
        nextDiscounts,
        order.refunds || [],
        order.deposit_amount
      );
      const finalStaffName = editorName.trim() || order.staff_member_name || 'موظف مبيعات';

      await supabase.from('orders').update({
        subtotal: netSubtotal,
        total,
        staff_member_name: finalStaffName,
      }).eq('id', order.id);

      setOrder({ ...order, subtotal: netSubtotal, total, staff_member_name: finalStaffName });
      toast.success(discount && discount.value > 0 ? 'تم تطبيق الخصم على المنتج' : 'تم إلغاء خصم المنتج');
    } catch (err) {
      console.error('Failed to save discount:', err);
      toast.error('فشل في حفظ الخصم');
    }
  };

  const handlePrintInvoice = async () => {
    if (!order) return;
    const [logoBase64, qrCodeBase64] = await Promise.all([
      getCachedLogoBase64(logoImage),
      generateQRCodeBase64(`${window.location.origin}/edit-order?id=${order.id}`),
    ]);

    const bodyHtml = buildSingleInvoiceBodyHtml(
      order,
      order.items || [],
      order.refunds || [],
      discounts,
      logoBase64,
      qrCodeBase64,
      false
    );
    printInvoiceDocument(wrapInvoiceDocument(`فاتورة رقم ${order.order_number}`, bodyHtml));
  };

  const handleSendWhatsApp = () => {
    if (!order) return;
    const ok = openOrderWhatsApp(order, order.items || [], order.refunds || [], discounts);
    if (!ok) {
      toast.error('رقم الهاتف المسجل في الطلب غير صالح للإرسال عبر واتساب');
    } else {
      toast.success(`جاري فتح محادثة واتساب للعميل ${order.customer_name}`);
    }
  };

  const handleUpdateItemQuantity = async (itemId: string, newQuantity: number) => {
    if (!order || newQuantity < 1) {
      const cur = order?.items?.find(i => i.id === itemId);
      if (cur) setItemDrafts(prev => ({ ...prev, [itemId]: cur.quantity }));
      return false;
    }
    const currentItem = order.items?.find(i => i.id === itemId);
    if (!currentItem) return false;
    if (newQuantity === currentItem.quantity) {
      setItemDrafts(prev => ({ ...prev, [itemId]: newQuantity }));
      return true;
    }

    const { data: product, error: pErr } = await supabase
      .from('products')
      .select('id, stock_quantity, description')
      .eq('id', currentItem.product_id)
      .single();

    if (pErr || !product) {
      toast.error('فشل في جلب بيانات المنتج من المخزون');
      setItemDrafts(prev => ({ ...prev, [itemId]: currentItem.quantity }));
      return false;
    }

    const mult = getDescriptionMultiplier(currentItem.product_description || product.description);
    const diffUnits = newQuantity - currentItem.quantity;
    const diffPieces = diffUnits * mult;
    const newStockPieces = product.stock_quantity - diffPieces;

    // If increasing quantity, check sales instructions
    if (diffUnits > 0) {
      const salesControl = await fetchSalesControl(order.version_id);
      
      if (salesControl.mode === 'stop_at_zero') {
        if (newStockPieces < 0) {
          toast.error(`المخزون غير كافٍ (المتاح: ${product.stock_quantity} قطعة، والمطلوب إضافته: ${diffPieces} قطعة)`);
          setItemDrafts(prev => ({ ...prev, [itemId]: currentItem.quantity }));
          return false;
        }
      } else if (salesControl.mode === 'allow_negative') {
        const limit = typeof salesControl.negative_limit === 'number' ? salesControl.negative_limit : 0;
        if (newStockPieces < limit) {
          toast.error(`لا يمكن زيادة الكمية، الحد المسموح به في المخزون هو ${limit} قطعة (المتبقي سيكون ${newStockPieces} قطعة)`);
          setItemDrafts(prev => ({ ...prev, [itemId]: currentItem.quantity }));
          return false;
        }
      }
    }

    // Update product stock in database (normal negative stock without clamping!)
    const { error: stockErr } = await supabase
      .from('products')
      .update({ stock_quantity: newStockPieces })
      .eq('id', product.id);

    if (stockErr) {
      toast.error('فشل في تحديث المخزون');
      setItemDrafts(prev => ({ ...prev, [itemId]: currentItem.quantity }));
      return false;
    }

    // Update order item quantity in database
    const { error: itemErr } = await supabase
      .from('order_items')
      .update({ quantity: newQuantity })
      .eq('id', itemId);

    if (itemErr) {
      // Rollback stock
      await supabase.from('products').update({ stock_quantity: product.stock_quantity }).eq('id', product.id);
      toast.error('فشل في تحديث كمية الطلب');
      setItemDrafts(prev => ({ ...prev, [itemId]: currentItem.quantity }));
      return false;
    }

    // Update order subtotal & total with discounts
    const updatedItems = (order.items || []).map(i => i.id === itemId ? { ...i, quantity: newQuantity } : i);
    const { netSubtotal, total } = calculateOrderTotals(updatedItems, discounts, order.refunds || [], order.deposit_amount);
    const finalStaffName = editorName.trim() || order.staff_member_name || 'موظف مبيعات';

    await supabase.from('orders').update({
      subtotal: netSubtotal,
      total,
      staff_member_name: finalStaffName,
    }).eq('id', order.id);

    setItemDrafts(prev => ({ ...prev, [itemId]: newQuantity }));
    toast.success('تم تحديث الكمية بنجاح');
    await loadOrder();
    return true;
  };

  const handleAddRefund = async () => {
    if (!order || !addRefundCode.trim()) return;

    const { data: product, error } = await supabase
      .from('products')
      .select('*')
      .eq('code', addRefundCode.trim())
      .eq('version_id', order.version_id)
      .maybeSingle();

    if (error || !product) {
      toast.error('المنتج غير موجود');
      return;
    }

    const { error: insertErr } = await supabase.from('order_refunds').insert({
      order_id: order.id,
      product_id: product.id,
      product_code: product.code,
      product_name: product.name,
      product_description: product.description,
      price: product.price,
      quantity: 1,
      version_id: order.version_id,
    });

    if (insertErr) toast.error('فشل إضافة الاسترجاع');
    else {
      toast.success('تمت إضافة منتج الاسترجاع');
      setAddRefundCode('');
      loadOrder();
    }
  };

  const handleUpdateRefundQuantity = async (refundId: string, quantity: number) => {
    if (quantity < 1) return;
    const { error } = await supabase.from('order_refunds').update({ quantity }).eq('id', refundId);
    if (error) toast.error('فشل تحديث الكمية');
    else loadOrder();
  };

  const handleRemoveRefund = async (refundId: string) => {
    const { error } = await supabase.from('order_refunds').delete().eq('id', refundId);
    if (error) toast.error('فشل الحذف');
    else loadOrder();
  };

  const handleSaveChanges = async () => {
    if (!order) return;
    setSaving(true);

    const { netSubtotal, total } = calculateOrderTotals(
      order.items || [],
      discounts,
      order.refunds || [],
      order.deposit_amount
    );
    const finalStaffName = editorName.trim() || order.staff_member_name || 'موظف مبيعات';

    const { error } = await supabase.from('orders').update({
      customer_name: order.customer_name,
      phone: order.phone,
      shop_name: order.shop_name,
      address: order.address,
      delivery_date: order.delivery_date,
      shipping_company: order.shipping_company,
      deposit_method: order.deposit_method,
      deposit_amount: order.deposit_amount,
      subtotal: netSubtotal,
      total,
      staff_member_name: finalStaffName,
    }).eq('id', order.id);

    setSaving(false);
    if (error) {
      toast.error('فشل في حفظ التعديلات');
    } else {
      toast.success('تم حفظ تعديلات الطلب بنجاح');
      loadOrder();
    }
  };

  // 1. Staff Authentication Guard Screen (If NOT logged in as staff)
  if (!isStaffAuth) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-b from-baby-blue-light via-background to-baby-pink-light p-4" dir="rtl">
        <Card className="w-full max-w-md border-2 border-primary/20 shadow-baby-lg">
          <CardHeader className="text-center space-y-3">
            <img
              src={logoImage}
              alt="Bambino"
              className="w-20 h-20 mx-auto rounded-full shadow-baby"
            />
            <CardTitle className="text-xl font-black gradient-text flex items-center justify-center gap-2">
              <Lock className="h-5 w-5 text-primary" />
              التحقق من هوية الموظف
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              بيانات الفاتورة ومحتواها متاح للتعديل فقط للموظفين المصرح لهم. أدخل الرمز السري للموظف لتعديل الطلب.
            </p>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleStaffLogin} className="space-y-5">
              <div className="space-y-2">
                <label className="text-sm font-bold flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-primary" />
                  الرمز السري للموظف (4 أرقام)
                </label>
                <div className="relative">
                  <Input
                    type={showPin ? 'text' : 'password'}
                    value={staffPin}
                    onChange={(e) => setStaffPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                    placeholder="أدخل الرمز السري..."
                    className="pl-10 text-center font-bold tracking-widest text-lg"
                    dir="ltr"
                    inputMode="numeric"
                    autoFocus
                  />
                  <button
                    type="button"
                    onClick={() => setShowPin(!showPin)}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    {showPin ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <Button
                type="submit"
                disabled={loginLoading}
                className="w-full rounded-xl py-6 text-lg font-bold bg-gradient-to-l from-primary to-secondary shadow-pink btn-bounce"
              >
                {loginLoading ? 'جاري التحقق...' : 'تأكيد دخول الموظف لفتح الطلب'}
              </Button>

              <Button
                type="button"
                variant="outline"
                onClick={() => navigate('/')}
                className="w-full rounded-xl py-5 text-sm"
              >
                <ArrowRight className="h-4 w-4 ml-2" /> العودة للرئيسية
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    );
  }

  // 2. Loading State (When staff authenticated but loading order)
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background" dir="rtl">
        <p className="text-muted-foreground text-lg animate-pulse">جاري تحميل بيانات الطلب للموظف...</p>
      </div>
    );
  }

  // 3. Not Found State
  if (!order) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-background p-4 text-center space-y-4" dir="rtl">
        <ShoppingCart className="h-16 w-16 text-muted-foreground opacity-50" />
        <h2 className="text-xl font-bold">لم يتم العثور على الطلب</h2>
        <p className="text-muted-foreground text-sm">تأكد من صحة كود QR أو الرمز الممسوح</p>
        <Button onClick={() => navigate('/')} variant="outline" className="gap-2">
          <ArrowRight className="h-4 w-4" /> العودة للرئيسية
        </Button>
      </div>
    );
  }

  const { grossSubtotal, totalDiscount, netSubtotal, refundTotal: calcRefundTotal, total: calcTotal } = calculateOrderTotals(
    order.items || [],
    discounts,
    order.refunds || [],
    order.deposit_amount
  );

  return (
    <div className="min-h-screen bg-gradient-to-b from-baby-blue-light/50 via-background to-baby-pink-light/30 p-4 md:p-8" dir="rtl">
      <div className="max-w-3xl mx-auto space-y-6">
        
        {/* Top Header Card */}
        <div className="bg-card rounded-2xl p-6 border-2 border-primary/20 shadow-baby flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <img src={logoImage} alt="Bambino Logo" className="w-14 h-14 rounded-full shadow-sm" />
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-2xl font-extrabold gradient-text">تعديل طلب رقم #{order.order_number}</h1>
                <Badge className="bg-primary text-primary-foreground font-bold">تعديل موظف</Badge>
              </div>
              <p className="text-xs text-muted-foreground mt-1">صفحة مخصصة للموظفين لتعديل الطلب الممسوح فقط</p>
            </div>
          </div>
          <Button variant="outline" onClick={() => navigate('/')} size="sm" className="gap-2 rounded-xl">
            <ArrowRight className="h-4 w-4" /> الرئيسية
          </Button>
        </div>

        {/* Staff Editor Name Box */}
        <Card className="border-2 border-purple-500/20 bg-purple-50/30 dark:bg-purple-950/10">
          <CardContent className="p-4 flex items-center gap-3">
            <User className="h-5 w-5 text-purple-600" />
            <div className="flex-1">
              <label className="text-xs font-bold text-purple-900 dark:text-purple-300">اسم الموظف القائم بالتعديل:</label>
              <Input
                value={editorName}
                onChange={(e) => setEditorName(e.target.value)}
                placeholder="أدخل اسمك كـ موظف مبيعات"
                className="mt-1 bg-white dark:bg-background"
              />
            </div>
          </CardContent>
        </Card>

        {/* Customer Information Card */}
        <Card className="border shadow-sm">
          <CardHeader className="pb-3 border-b bg-muted/30">
            <CardTitle className="text-lg flex items-center gap-2">
              <User className="h-5 w-5 text-primary" />
              بيانات العميل والشحن
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-medium text-muted-foreground block mb-1">اسم العميل *</label>
                <Input
                  value={order.customer_name}
                  onChange={(e) => setOrder({ ...order, customer_name: e.target.value })}
                  placeholder="اسم العميل"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground block mb-1">رقم الهاتف *</label>
                <Input
                  value={order.phone}
                  onChange={(e) => setOrder({ ...order, phone: e.target.value })}
                  placeholder="رقم الهاتف"
                  dir="ltr"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground block mb-1">اسم المحل</label>
                <Input
                  value={order.shop_name || ''}
                  onChange={(e) => setOrder({ ...order, shop_name: e.target.value })}
                  placeholder="اسم المحل"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground block mb-1">العنوان التفصيلي</label>
                <Input
                  value={order.address || ''}
                  onChange={(e) => setOrder({ ...order, address: e.target.value })}
                  placeholder="العنوان والمحافظة"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground block mb-1">تاريخ التسليم</label>
                <Input
                  type="date"
                  value={order.delivery_date || ''}
                  onChange={(e) => setOrder({ ...order, delivery_date: e.target.value })}
                  dir="ltr"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground block mb-1">شركة الشحن</label>
                <Input
                  value={order.shipping_company || ''}
                  onChange={(e) => setOrder({ ...order, shipping_company: e.target.value })}
                  placeholder="اسم شركة التوصيل"
                />
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Deposit Information Card */}
        <Card className="border shadow-sm">
          <CardHeader className="pb-3 border-b bg-muted/30">
            <CardTitle className="text-lg flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-emerald-600" />
              معلومات العربون والدفع المقدم
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-medium text-muted-foreground block mb-1">طريقة الدفع</label>
                <select
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  value={order.deposit_method || ''}
                  onChange={(e) => setOrder({ ...order, deposit_method: e.target.value || null })}
                >
                  <option value="">بدون عربون</option>
                  <option value="cash">كاش</option>
                  <option value="instapay">انستاباي</option>
                  <option value="vodafone_cash">فودافون كاش</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground block mb-1">قيمة العربون المدفوع</label>
                <Input
                  type="number"
                  min="0"
                  value={order.deposit_amount}
                  onChange={(e) => setOrder({ ...order, deposit_amount: parseFloat(e.target.value) || 0 })}
                  dir="ltr"
                />
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Products Section */}
        <Card className="border shadow-sm">
          <CardHeader className="pb-3 border-b bg-muted/30">
            <CardTitle className="text-lg flex items-center gap-2">
              <ShoppingCart className="h-5 w-5 text-blue-600" />
              المنتجات المطلوبة
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 space-y-4">
            <div className="flex gap-2">
              <Input
                placeholder="أدخل كود المنتج لإضافته..."
                value={addProductCode}
                onChange={(e) => setAddProductCode(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), handleAddProduct())}
                dir="ltr"
              />
              <Button onClick={handleAddProduct} className="gap-2 bg-primary">
                <Plus className="h-4 w-4" /> إضافة
              </Button>
            </div>

            <div className="border rounded-xl overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted">
                  <tr>
                    <th className="p-3 text-right">المنتج</th>
                    <th className="p-3 text-right">السعر</th>
                    <th className="p-3 text-right">الكمية</th>
                    <th className="p-3 text-right">خصم المنتج (ج.م / %)</th>
                    <th className="p-3 text-right">الإجمالي</th>
                    <th className="p-3 text-right">حذف</th>
                  </tr>
                </thead>
                <tbody>
                  {order.items && order.items.length > 0 ? (
                    order.items.map((item) => {
                      const gross = calculateGrossItemTotal(item);
                      const disc = discounts[item.id];
                      const discAmt = calculateDiscountAmount(gross, disc);
                      const net = calculateNetItemTotal(item, disc);
                      return (
                        <tr key={item.id} className="border-t hover:bg-muted/20">
                          <td className="p-3">
                            <p className="font-bold">{item.product_name}</p>
                            <p className="text-xs text-muted-foreground">الكود: #{item.product_code}</p>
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
                                value={itemDrafts[item.id] ?? item.quantity}
                                onChange={(e) => setItemDrafts(prev => ({ ...prev, [item.id]: e.target.value }))}
                                onBlur={(e) => {
                                  const val = parseInt(e.target.value);
                                  if (!val || val < 1 || val === item.quantity) {
                                    setItemDrafts(prev => ({ ...prev, [item.id]: item.quantity }));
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
                              <span className="font-bold text-primary">{gross.toFixed(2)} ج.م</span>
                            )}
                          </td>
                          <td className="p-3">
                            <Button size="sm" variant="ghost" className="text-destructive hover:bg-destructive/10" onClick={() => handleRemoveItem(item.id)}>
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan={6} className="p-4 text-center text-muted-foreground">لا توجد منتجات في هذا الطلب</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        {/* Order Totals & Save Actions */}
        <Card className="border-2 border-primary/30 shadow-baby-lg bg-card">
          <CardContent className="p-6 space-y-4">
            <div className="space-y-2 border-b pb-4 text-left">
              {totalDiscount > 0 ? (
                <>
                  <p className="text-sm text-muted-foreground flex justify-between">
                    <span>الإجمالي قبل الخصم:</span>
                    <span className="font-bold">{grossSubtotal.toFixed(2)} ج.م</span>
                  </p>
                  <p className="text-sm text-emerald-700 dark:text-emerald-400 flex justify-between">
                    <span>إجمالي الخصم:</span>
                    <span className="font-bold">-{totalDiscount.toFixed(2)} ج.م</span>
                  </p>
                  <p className="text-sm text-muted-foreground flex justify-between">
                    <span>الصافي بعد الخصم:</span>
                    <span className="font-bold">{netSubtotal.toFixed(2)} ج.م</span>
                  </p>
                </>
              ) : (
                <p className="text-sm text-muted-foreground flex justify-between">
                  <span>الإجمالي الفرعي:</span>
                  <span className="font-bold">{grossSubtotal.toFixed(2)} ج.م</span>
                </p>
              )}
              {calcRefundTotal > 0 && (
                <p className="text-sm text-destructive flex justify-between">
                  <span>إجمالي الاسترجاع:</span>
                  <span className="font-bold">-{calcRefundTotal.toFixed(2)} ج.م</span>
                </p>
              )}
              {order.deposit_amount > 0 && (
                <p className="text-sm text-emerald-600 flex justify-between">
                  <span>العربون المدفوع:</span>
                  <span className="font-bold">-{order.deposit_amount.toFixed(2)} ج.م</span>
                </p>
              )}
              <p className="text-2xl font-black text-primary flex justify-between pt-2 border-t">
                <span>المطلوب نهائياً:</span>
                <span>{calcTotal.toFixed(2)} ج.م</span>
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Button
                type="button"
                variant="outline"
                onClick={handlePrintInvoice}
                className="py-6 text-base font-bold rounded-xl gap-2"
              >
                <Printer className="h-5 w-5" />
                طباعة فاتورة جديدة
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={handleSendWhatsApp}
                className="py-6 text-base font-bold rounded-xl gap-2 border-green-500 text-green-600 hover:bg-green-50 dark:hover:bg-green-950/30"
              >
                <MessageCircle className="h-5 w-5" />
                إرسال الفاتورة على واتساب
              </Button>
            </div>

            <Button
              onClick={handleSaveChanges}
              disabled={saving}
              className="w-full py-7 text-xl font-bold rounded-2xl bg-gradient-to-l from-primary to-secondary shadow-pink btn-bounce"
            >
              <Save className="h-6 w-6 ml-2" />
              {saving ? 'جاري حفظ التعديلات...' : 'حفظ التعديلات نهائياً'}
            </Button>
          </CardContent>
        </Card>

      </div>
    </div>
  );
};

export default QuickOrderEdit;
