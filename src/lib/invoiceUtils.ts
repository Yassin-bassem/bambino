import QRCode from 'qrcode';
import { silentPrintHtml } from '@/lib/silentPrint';
import {
  OrderDiscountsMap,
  calculateGrossItemTotal,
  calculateDiscountAmount,
  calculateNetItemTotal,
  calculateOrderTotals,
  formatDiscountLabel,
  getDescriptionMultiplier,
} from '@/lib/orderDiscounts';

export interface InvoiceOrderItem {
  id: string;
  product_id?: string | null;
  product_code: string;
  product_name: string;
  product_description: string | null;
  price: number;
  quantity: number;
}

export interface InvoiceOrder {
  id: string;
  order_number: number;
  customer_name: string;
  shop_name?: string | null;
  phone: string;
  address?: string | null;
  branch?: string | null;
  delivery_date?: string | null;
  shipping_company?: string | null;
  deposit_method?: string | null;
  deposit_amount: number;
  status?: string;
  created_at: string;
  extra_info?: string | null;
  staff_member_name?: string | null;
}

const depositMethodLabel = (method?: string | null): string => {
  if (method === 'instapay') return 'InstaPay';
  if (method === 'vodafone_cash') return 'فودافون كاش';
  if (method === 'cash') return 'كاش';
  return method || '';
};

// Module-level logo cache so printing never re-encodes the logo on canvas repeatedly
const logoCache = new Map<string, string>();
export const getCachedLogoBase64 = (logoSrc: string): Promise<string> => {
  const cached = logoCache.get(logoSrc);
  if (cached) return Promise.resolve(cached);

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        ctx?.drawImage(img, 0, 0);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
        logoCache.set(logoSrc, dataUrl);
        resolve(dataUrl);
      } catch {
        resolve('');
      }
    };
    img.onerror = () => resolve('');
    img.src = logoSrc;
  });
};

export const generateQRCodeBase64 = async (text: string): Promise<string> => {
  try {
    return await QRCode.toDataURL(text, { margin: 1, width: 140 });
  } catch (err) {
    console.error('Failed to generate QR code:', err);
    return '';
  }
};

export const normalizeWhatsAppPhone = (rawPhone: string): string => {
  if (!rawPhone) return '';
  // Convert Arabic-Indic digits to Western digits
  const normalized = rawPhone
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));

  let digits = normalized.replace(/\D/g, '');
  if (!digits) return '';

  // Remove leading international prefix 00
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }

  // Egyptian numbers: 01xxxxxxxxx (11 digits) -> 201xxxxxxxxx
  if (digits.length === 11 && digits.startsWith('01')) {
    return '2' + digits;
  }
  // Egyptian numbers without leading 0: 1xxxxxxxxx (10 digits starting with 10/11/12/15)
  if (digits.length === 10 && /^1[0125]/.test(digits)) {
    return '20' + digits;
  }
  // Already starts with country code 20
  if (digits.startsWith('20')) {
    return digits;
  }
  // Other local 0-prefixed number fallback -> assume Egypt
  if (digits.startsWith('0')) {
    return '20' + digits.slice(1);
  }
  return digits;
};

export const buildWhatsAppInvoiceText = (
  order: InvoiceOrder,
  items: InvoiceOrderItem[],
  refunds: InvoiceOrderItem[] = [],
  discounts: OrderDiscountsMap = {}
): string => {
  const { grossSubtotal, totalDiscount, netSubtotal, refundTotal, total } = calculateOrderTotals(
    items,
    discounts,
    refunds,
    order.deposit_amount
  );

  let text = `🧸 *Bambino - فاتورة رقم ${order.order_number}*\n\n`;
  text += `👤 *العميل:* ${order.customer_name}\n`;
  if (order.shop_name) text += `🏪 *المحل:* ${order.shop_name}\n`;
  text += `📞 *الهاتف:* ${order.phone}\n`;
  if (order.address) text += `📍 *العنوان:* ${order.address}\n`;
  text += `📅 *التاريخ:* ${new Date(order.created_at).toLocaleDateString('ar-EG')}\n`;
  if (order.delivery_date) text += `🚚 *تاريخ التسليم:* ${order.delivery_date}\n`;
  if (order.shipping_company) text += `📦 *شركة الشحن:* ${order.shipping_company}\n`;
  if (order.staff_member_name) text += `👷 *البائع:* ${order.staff_member_name}\n`;
  if (order.extra_info) text += `📝 *ملاحظات:* ${order.extra_info}\n`;

  text += `\n━━━━━━━━━━━━━━━━\n`;
  text += `📦 *المنتجات:*\n\n`;

  const sortedItems = [...items].sort((a, b) =>
    a.product_code.localeCompare(b.product_code, undefined, { numeric: true })
  );

  sortedItems.forEach((item, idx) => {
    const mult = getDescriptionMultiplier(item.product_description);
    const displayQty = mult > 1 ? item.quantity * mult : item.quantity;
    const gross = calculateGrossItemTotal(item);
    const disc = discounts[item.id];
    const discAmt = calculateDiscountAmount(gross, disc);
    const net = calculateNetItemTotal(item, disc);

    text += `${idx + 1}. ${item.product_name}\n`;
    text += `   الكود: ${item.product_code}\n`;
    text += `   السعر: ${item.price} ج.م | الكمية: ${displayQty}\n`;
    if (discAmt > 0 && disc) {
      text += `   قبل الخصم: ${gross.toFixed(2)} ج.م\n`;
      text += `   🏷️ خصم: ${formatDiscountLabel(disc, gross)}\n`;
      text += `   بعد الخصم: ${net.toFixed(2)} ج.م\n\n`;
    } else {
      text += `   الإجمالي: ${gross.toFixed(2)} ج.م\n\n`;
    }
  });

  if (refunds.length > 0) {
    text += `━━━━━━━━━━━━━━━━\n`;
    text += `↩️ *منتجات الاسترجاع:*\n\n`;
    refunds.forEach((r, idx) => {
      const mult = getDescriptionMultiplier(r.product_description);
      const displayQty = mult > 1 ? r.quantity * mult : r.quantity;
      const rt = calculateGrossItemTotal(r);
      text += `${idx + 1}. ${r.product_name} (#${r.product_code}) - كمية: ${displayQty} (-${rt.toFixed(2)} ج.م)\n`;
    });
    text += `\n`;
  }

  text += `━━━━━━━━━━━━━━━━\n`;
  if (totalDiscount > 0) {
    text += `💰 *الإجمالي قبل الخصم:* ${grossSubtotal.toFixed(2)} ج.م\n`;
    text += `🏷️ *إجمالي الخصم:* -${totalDiscount.toFixed(2)} ج.م\n`;
    text += `💵 *الصافي بعد الخصم:* ${netSubtotal.toFixed(2)} ج.م\n`;
  } else {
    text += `💰 *الإجمالي الفرعي:* ${grossSubtotal.toFixed(2)} ج.م\n`;
  }
  if (refundTotal > 0) {
    text += `↩️ *إجمالي الاسترجاع:* -${refundTotal.toFixed(2)} ج.م\n`;
  }
  if (order.deposit_amount > 0) {
    const label = depositMethodLabel(order.deposit_method);
    text += `💵 *العربون${label ? ` (${label})` : ''}:* -${order.deposit_amount.toFixed(2)} ج.م\n`;
  }
  text += `✅ *المطلوب:* ${total.toFixed(2)} ج.م\n\n`;
  text += `🏭 *الإدارة والمصنع:*\nالعنوان: الإسماعيلية، منطقة ٢٤ أكتوبر، قطعة هـ.\nالتليفون والواتساب: 01124744442 - 01050215553\nالتليفون الأرضي: 0643201988\n\n`;
  text += `🏢 *معرض القاهرة:*\nالعنوان: العبور، الحي التاسع، تقاطع شارع 110 مع شارع 100، مدخل رقم A4.\nالتليفون: 01050215552\n\n`;
  text += `شكراً لتعاملكم مع Bambino 🎀`;

  return text;
};

export const openOrderWhatsApp = (
  order: InvoiceOrder,
  items: InvoiceOrderItem[],
  refunds: InvoiceOrderItem[] = [],
  discounts: OrderDiscountsMap = {}
): boolean => {
  const phone = normalizeWhatsAppPhone(order.phone);
  if (!phone || phone.length < 8) return false;
  const text = buildWhatsAppInvoiceText(order, items, refunds, discounts);
  const url = `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
  window.open(url, '_blank', 'noopener,noreferrer');
  return true;
};

export const buildSingleInvoiceBodyHtml = (
  order: InvoiceOrder,
  items: InvoiceOrderItem[],
  refunds: InvoiceOrderItem[] = [],
  discounts: OrderDiscountsMap = {},
  logoBase64 = '',
  qrCodeBase64 = '',
  pageBreak = false
): string => {
  const { grossSubtotal, totalDiscount, netSubtotal, refundTotal, total } = calculateOrderTotals(
    items,
    discounts,
    refunds,
    order.deposit_amount
  );

  const hasAnyDiscount = totalDiscount > 0;
  const sortedItems = [...items].sort((a, b) =>
    a.product_code.localeCompare(b.product_code, undefined, { numeric: true })
  );

  const rowsHtml = sortedItems
    .map((item) => {
      const mult = getDescriptionMultiplier(item.product_description);
      const displayQty = mult > 1 ? item.quantity * mult : item.quantity;
      const gross = calculateGrossItemTotal(item);
      const disc = discounts[item.id];
      const discAmt = calculateDiscountAmount(gross, disc);
      const net = calculateNetItemTotal(item, disc);

      return `
        <tr>
          <td>${item.product_code}</td>
          <td>${item.product_name}</td>
          <td>${item.price} ج.م</td>
          <td>${displayQty}</td>
          ${
            hasAnyDiscount
              ? `<td style="color:${discAmt > 0 ? '#15803d' : '#888'};font-weight:${discAmt > 0 ? 'bold' : 'normal'};">
                  ${discAmt > 0 && disc ? formatDiscountLabel(disc, gross) : '-'}
                </td>`
              : ''
          }
          <td>
            ${
              discAmt > 0
                ? `<span style="text-decoration:line-through;color:#888;font-size:0.88em;margin-left:4px;">${gross.toFixed(2)}</span><strong>${net.toFixed(2)} ج.م</strong>`
                : `${gross.toFixed(2)} ج.م`
            }
          </td>
        </tr>
      `;
    })
    .join('');

  const refundsHtml =
    refunds.length > 0
      ? `
      <h3 style="color:#dc2626;margin:8px 0 4px;font-size:12px;">منتجات الاسترجاع</h3>
      <table>
        <thead>
          <tr>
            <th>الكود</th>
            <th>المنتج</th>
            <th>السعر</th>
            <th>الكمية</th>
            <th>الإجمالي</th>
          </tr>
        </thead>
        <tbody>
          ${[...refunds]
            .sort((a, b) => a.product_code.localeCompare(b.product_code, undefined, { numeric: true }))
            .map((r) => {
              const m = getDescriptionMultiplier(r.product_description);
              const dq = m > 1 ? r.quantity * m : r.quantity;
              const rt = calculateGrossItemTotal(r);
              return `
                <tr>
                  <td>${r.product_code}</td>
                  <td>${r.product_name}</td>
                  <td>${r.price} ج.م</td>
                  <td>${dq}</td>
                  <td>${rt.toFixed(2)} ج.م</td>
                </tr>
              `;
            })
            .join('')}
        </tbody>
      </table>
    `
      : '';

  const depositLabel = depositMethodLabel(order.deposit_method);

  return `
    <div style="${pageBreak ? 'page-break-after: always; padding: 10px;' : ''}">
      <div class="header" style="display:flex;justify-content:space-between;align-items:center;border-bottom:1.5px solid #822c2d;padding-bottom:8px;margin-bottom:10px;">
        <div class="header-brand">
          ${logoBase64 ? `<img src="${logoBase64}" alt="Logo" style="max-height:55px;width:auto;object-fit:contain;" />` : ''}
        </div>
        <div class="header-title" style="text-align:center;flex:1;">
          <h2 style="margin:0;font-size:16px;color:#822c2d;font-weight:bold;">فاتورة رقم ${order.order_number}</h2>
        </div>
        <div class="header-qr" style="text-align:center;">
          ${qrCodeBase64 ? `<img src="${qrCodeBase64}" alt="QR Code" style="width:75px;height:75px;border:1px solid #ccc;padding:2px;border-radius:4px;background:#fff;" />` : ''}
        </div>
      </div>
      <div class="info-grid" style="display:grid;grid-template-columns:1fr 1fr;gap:4px 15px;margin-bottom:10px;background:#faf5f5;padding:8px 10px;border-radius:6px;border:1px solid #ebdada;">
        <div>
          <p style="margin:2px 0;font-size:11px;"><strong>العميل:</strong> ${order.customer_name}</p>
          ${order.shop_name ? `<p style="margin:2px 0;font-size:11px;"><strong>المحل:</strong> ${order.shop_name}</p>` : ''}
          <p style="margin:2px 0;font-size:11px;"><strong>الهاتف:</strong> ${order.phone}</p>
          ${order.address ? `<p style="margin:2px 0;font-size:11px;"><strong>العنوان:</strong> ${order.address}</p>` : ''}
        </div>
        <div>
          <p style="margin:2px 0;font-size:11px;"><strong>التاريخ:</strong> ${new Date(order.created_at).toLocaleDateString('ar-EG')}</p>
          ${order.delivery_date ? `<p style="margin:2px 0;font-size:11px;"><strong>تاريخ التسليم:</strong> ${order.delivery_date}</p>` : ''}
          ${order.shipping_company ? `<p style="margin:2px 0;font-size:11px;"><strong>شركة الشحن:</strong> ${order.shipping_company}</p>` : ''}
          ${order.staff_member_name ? `<p style="margin:2px 0;font-size:11px;"><strong>البائع:</strong> ${order.staff_member_name}</p>` : ''}
          ${order.extra_info ? `<p style="margin:2px 0;font-size:11px;"><strong>ملاحظات:</strong> ${order.extra_info}</p>` : ''}
        </div>
      </div>
      <table>
        <thead>
          <tr>
            <th>الكود</th>
            <th>المنتج</th>
            <th>السعر</th>
            <th>الكمية</th>
            ${hasAnyDiscount ? '<th>الخصم</th>' : ''}
            <th>${hasAnyDiscount ? 'الصافي' : 'الإجمالي'}</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>
      ${refundsHtml}
      <div class="totals" style="text-align:left;margin-top:6px;font-size:11px;">
        ${
          hasAnyDiscount
            ? `
              <p style="margin:2px 0;">الإجمالي قبل الخصم: ${grossSubtotal.toFixed(2)} ج.م</p>
              <p style="margin:2px 0;color:#15803d;font-weight:bold;">إجمالي الخصم: -${totalDiscount.toFixed(2)} ج.م</p>
              <p style="margin:2px 0;">الصافي بعد الخصم: ${netSubtotal.toFixed(2)} ج.م</p>
            `
            : `<p style="margin:2px 0;">الإجمالي الفرعي: ${grossSubtotal.toFixed(2)} ج.م</p>`
        }
        ${refundTotal > 0 ? `<p style="color:#dc2626;margin:2px 0;">إجمالي الاسترجاع: -${refundTotal.toFixed(2)} ج.م</p>` : ''}
        ${order.deposit_amount > 0 ? `<p style="margin:2px 0;">العربون${depositLabel ? ` (${depositLabel})` : ''}: -${order.deposit_amount.toFixed(2)} ج.م</p>` : ''}
        <p class="total" style="font-size:1.15em;font-weight:bold;color:#822c2d;margin:2px 0;">المطلوب: ${total.toFixed(2)} ج.م</p>
      </div>
      <div class="footer" style="margin-top:15px;padding-top:10px;border-top:2px solid #822c2d;font-size:11px;color:#222;">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;text-align:right;margin-bottom:8px;">
          <div style="background:#faf5f5;padding:8px 10px;border-radius:6px;border:1px solid #ebdada;">
            <p style="margin:0 0 4px;font-weight:bold;color:#822c2d;font-size:11.5px;">🏭 الإدارة والمصنع</p>
            <p style="margin:2px 0;"><strong>العنوان:</strong> الإسماعيلية، منطقة ٢٤ أكتوبر، قطعة هـ.</p>
            <p style="margin:2px 0;"><strong>التليفون والواتساب:</strong> <span dir="ltr">01124744442</span> - <span dir="ltr">01050215553</span></p>
            <p style="margin:2px 0;"><strong>التليفون الأرضي:</strong> <span dir="ltr">0643201988</span></p>
          </div>
          <div style="background:#faf5f5;padding:8px 10px;border-radius:6px;border:1px solid #ebdada;">
            <p style="margin:0 0 4px;font-weight:bold;color:#822c2d;font-size:11.5px;">🏢 معرض القاهرة</p>
            <p style="margin:2px 0;"><strong>العنوان:</strong> العبور، الحي التاسع، تقاطع شارع 110 مع شارع 100، مدخل رقم A4.</p>
            <p style="margin:2px 0;"><strong>التليفون:</strong> <span dir="ltr">01050215552</span></p>
          </div>
        </div>
        <p style="margin:4px 0 0;font-weight:bold;color:#822c2d;text-align:center;">شكراً لتعاملكم مع Bambino 🎀</p>
      </div>
    </div>
  `;
};

export const wrapInvoiceDocument = (title: string, bodyHtml: string): string => `
  <!DOCTYPE html>
  <html dir="rtl" lang="ar">
  <head>
    <meta charset="UTF-8">
    <title>${title}</title>
    <style>
      body { font-family: 'Cairo', Arial, sans-serif; padding: 10px; margin: 0; direction: rtl; font-size: 12px; line-height: 1.3; color: #222; }
      table { width: 100%; border-collapse: collapse; margin-bottom: 10px; }
      th, td { border: 1px solid #ddd; padding: 4px 6px; text-align: right; font-size: 11px; }
      th { background: #822c2d; color: white; font-weight: bold; padding: 5px 6px; }
      tr:nth-child(even) { background-color: #fafafa; }
      @media print {
        body { padding: 4px; font-size: 11px; }
        .info-grid { background: none; border: 1px solid #ddd; }
        div[style*="page-break-after"]:last-child { page-break-after: avoid; }
        @page { margin: 5mm; }
      }
    </style>
  </head>
  <body>
    ${bodyHtml}
  </body>
  </html>
`;

export const printInvoiceDocument = (invoiceHtml: string) => {
  const isMobile = /Android|iPhone|iPad|iPod|webOS|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
  if (!isMobile) {
    silentPrintHtml(invoiceHtml);
    return;
  }

  const mobileHtml = invoiceHtml.replace(
    '</body>',
    `
      <div id="mobile-invoice-overlay" style="position:fixed;bottom:0;left:0;right:0;display:flex;gap:10px;padding:12px;background:#fff;border-top:2px solid #000;z-index:10000;justify-content:center;">
        <button onclick="window.print()" style="flex:1;max-width:200px;padding:12px;font-size:16px;font-weight:bold;background:#2563eb;color:#fff;border:none;border-radius:8px;cursor:pointer;">🖨️ طباعة</button>
        <button onclick="window.close()" style="flex:1;max-width:200px;padding:12px;font-size:16px;font-weight:bold;background:#ef4444;color:#fff;border:none;border-radius:8px;cursor:pointer;">✕ إغلاق</button>
      </div>
    </body>`
  );

  const blob = new Blob([mobileHtml], { type: 'text/html' });
  const url = URL.createObjectURL(blob);
  const newTab = window.open(url, '_blank');
  if (!newTab) {
    window.location.href = url;
  }
  setTimeout(() => URL.revokeObjectURL(url), 60000);
};
