import React, { createContext, useContext, useState, useCallback, useEffect } from 'react';
import {
  ItemDiscount,
  OrderDiscountsMap,
  calculateGrossItemTotal,
  calculateDiscountAmount,
} from '@/lib/orderDiscounts';

export interface CartItem {
  id: string;
  productId: string;
  code: string;
  name: string;
  description: string;
  price: number;
  quantity: number;
  imageUrl?: string;
}

export interface CheckoutFormDraft {
  name: string;
  shopName: string;
  phone: string;
  address: string;
  branch: string;
  deliveryDate: string;
  shippingCompany: string;
  depositMethod: string;
  depositAmount: number;
}

export const DEFAULT_CHECKOUT_FORM: CheckoutFormDraft = {
  name: '',
  shopName: '',
  phone: '',
  address: '',
  branch: '',
  deliveryDate: '',
  shippingCompany: '',
  depositMethod: 'cash',
  depositAmount: 0,
};

// Extract multiplier from description like "250/10" -> 10
export const getDescriptionMultiplier = (description?: string | null): number => {
  if (!description) return 1;
  const match = description.match(/\/(\d+)/);
  if (match) {
    const val = parseInt(match[1], 10);
    return !isNaN(val) && val > 0 ? val : 1;
  }
  return 1;
};

// Calculate item gross total with description multiplier
export const calculateItemTotal = (item: CartItem): number => {
  const multiplier = getDescriptionMultiplier(item.description);
  return item.price * item.quantity * multiplier;
};

const generateItemId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `item_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
};

// Resilient storage helpers: always read/write localStorage AND mirror to sessionStorage
const readStoredValue = (keys: string[]): string | null => {
  for (const key of keys) {
    try {
      const val = localStorage.getItem(key);
      if (val !== null) return val;
    } catch {
      // ignore
    }
    try {
      const val = sessionStorage.getItem(key);
      if (val !== null) return val;
    } catch {
      // ignore
    }
  }
  return null;
};

const writeStoredValue = (key: string, value: string): void => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore quota / privacy errors
  }
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // ignore
  }
};

const removeStoredValue = (key: string): void => {
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore
  }
  try {
    sessionStorage.removeItem(key);
  } catch {
    // ignore
  }
};

const readStoredJson = <T,>(keys: string[], fallback: T): T => {
  const raw = readStoredValue(keys);
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed !== null && parsed !== undefined ? (parsed as T) : fallback;
  } catch {
    return fallback;
  }
};

const CART_STORAGE_KEY = 'bambino_cart';
const CART_DISCOUNTS_STORAGE_KEY = 'bambino_cart_discounts';
const EXTRA_INFO_STORAGE_KEY = 'bambino_extra_info';
const CHECKOUT_DRAFT_STORAGE_KEY = 'bambino_checkout_draft';
const CHECKOUT_OLD_CUSTOMER_KEY = 'bambino_checkout_is_old_customer';

interface CartContextType {
  items: CartItem[];
  itemDiscounts: OrderDiscountsMap;
  setItemDiscount: (id: string, discount: ItemDiscount | null) => void;
  addItem: (product: Omit<CartItem, 'id' | 'quantity'>, quantity?: number) => void;
  removeItem: (id: string) => void;
  updateQuantity: (id: string, quantity: number) => void;
  clearCart: () => void;
  totalItems: number;
  grossSubtotal: number;
  totalDiscount: number;
  subtotal: number;
  extraInfo: string;
  setExtraInfo: (info: string) => void;
  checkoutDraft: CheckoutFormDraft;
  setCheckoutDraft: React.Dispatch<React.SetStateAction<CheckoutFormDraft>>;
  isOldCustomerDraft: boolean;
  setIsOldCustomerDraft: (val: boolean) => void;
}

const CartContext = createContext<CartContextType | undefined>(undefined);

export const CartProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [items, setItems] = useState<CartItem[]>(() => {
    const parsed = readStoredJson<CartItem[]>([CART_STORAGE_KEY, 'babyland_cart'], []);
    return Array.isArray(parsed) ? parsed : [];
  });

  const [itemDiscounts, setItemDiscounts] = useState<OrderDiscountsMap>(() => {
    const parsed = readStoredJson<OrderDiscountsMap>([CART_DISCOUNTS_STORAGE_KEY], {});
    return parsed && typeof parsed === 'object' ? parsed : {};
  });

  const [extraInfo, setExtraInfoState] = useState<string>(() => {
    return readStoredValue([EXTRA_INFO_STORAGE_KEY, 'babyland_extra_info']) || '';
  });

  const [checkoutDraft, setCheckoutDraftState] = useState<CheckoutFormDraft>(() => {
    const parsed = readStoredJson<Partial<CheckoutFormDraft>>([CHECKOUT_DRAFT_STORAGE_KEY], {});
    return {
      ...DEFAULT_CHECKOUT_FORM,
      ...(parsed && typeof parsed === 'object' ? parsed : {}),
    };
  });

  const [isOldCustomerDraft, setIsOldCustomerDraftState] = useState<boolean>(() => {
    return readStoredValue([CHECKOUT_OLD_CUSTOMER_KEY]) === 'true';
  });

  // Sync across tabs if the user opens another tab of the site
  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key === CART_STORAGE_KEY && e.newValue !== null) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (Array.isArray(parsed)) setItems(parsed);
        } catch {
          // ignore
        }
      } else if (e.key === CART_DISCOUNTS_STORAGE_KEY && e.newValue !== null) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (parsed && typeof parsed === 'object') setItemDiscounts(parsed);
        } catch {
          // ignore
        }
      } else if (e.key === EXTRA_INFO_STORAGE_KEY && e.newValue !== null) {
        setExtraInfoState(e.newValue);
      } else if (e.key === CHECKOUT_DRAFT_STORAGE_KEY && e.newValue !== null) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (parsed && typeof parsed === 'object') {
            setCheckoutDraftState({ ...DEFAULT_CHECKOUT_FORM, ...parsed });
          }
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  // Extra safety persist on state changes
  useEffect(() => {
    writeStoredValue(CART_STORAGE_KEY, JSON.stringify(items));
  }, [items]);

  useEffect(() => {
    writeStoredValue(CART_DISCOUNTS_STORAGE_KEY, JSON.stringify(itemDiscounts));
  }, [itemDiscounts]);

  useEffect(() => {
    writeStoredValue(EXTRA_INFO_STORAGE_KEY, extraInfo);
  }, [extraInfo]);

  useEffect(() => {
    writeStoredValue(CHECKOUT_DRAFT_STORAGE_KEY, JSON.stringify(checkoutDraft));
  }, [checkoutDraft]);

  useEffect(() => {
    writeStoredValue(CHECKOUT_OLD_CUSTOMER_KEY, String(isOldCustomerDraft));
  }, [isOldCustomerDraft]);

  // Write-through setters guarantee zero data loss even on instant page refresh
  const setExtraInfo = useCallback((info: string) => {
    writeStoredValue(EXTRA_INFO_STORAGE_KEY, info);
    setExtraInfoState(info);
  }, []);

  const setCheckoutDraft: React.Dispatch<React.SetStateAction<CheckoutFormDraft>> = useCallback(
    (action) => {
      setCheckoutDraftState((prev) => {
        const next = typeof action === 'function' ? action(prev) : action;
        writeStoredValue(CHECKOUT_DRAFT_STORAGE_KEY, JSON.stringify(next));
        return next;
      });
    },
    []
  );

  const setIsOldCustomerDraft = useCallback((val: boolean) => {
    writeStoredValue(CHECKOUT_OLD_CUSTOMER_KEY, String(val));
    setIsOldCustomerDraftState(val);
  }, []);

  const setItemDiscount = useCallback((id: string, discount: ItemDiscount | null) => {
    setItemDiscounts((prev) => {
      const next = { ...prev };
      if (discount && discount.value > 0) {
        next[id] = {
          type: discount.type === 'percent' ? 'percent' : 'amount',
          value: discount.type === 'percent' ? Math.min(100, discount.value) : discount.value,
        };
      } else {
        delete next[id];
      }
      writeStoredValue(CART_DISCOUNTS_STORAGE_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const addItem = useCallback((product: Omit<CartItem, 'id' | 'quantity'>, quantity = 1) => {
    setItems((prev) => {
      const existing = prev.find((item) => item.productId === product.productId);
      const next = existing
        ? prev.map((item) =>
            item.productId === product.productId
              ? { ...item, quantity: item.quantity + quantity }
              : item
          )
        : [...prev, { ...product, id: generateItemId(), quantity }];
      writeStoredValue(CART_STORAGE_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const removeItem = useCallback((id: string) => {
    setItems((prev) => {
      const next = prev.filter((item) => item.id !== id);
      writeStoredValue(CART_STORAGE_KEY, JSON.stringify(next));
      return next;
    });
    setItemDiscounts((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      writeStoredValue(CART_DISCOUNTS_STORAGE_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const updateQuantity = useCallback(
    (id: string, quantity: number) => {
      if (quantity <= 0) {
        removeItem(id);
        return;
      }
      setItems((prev) => {
        const next = prev.map((item) => (item.id === id ? { ...item, quantity } : item));
        writeStoredValue(CART_STORAGE_KEY, JSON.stringify(next));
        return next;
      });
    },
    [removeItem]
  );

  const clearCart = useCallback(() => {
    setItems([]);
    setItemDiscounts({});
    setExtraInfoState('');
    setCheckoutDraftState({ ...DEFAULT_CHECKOUT_FORM });
    setIsOldCustomerDraftState(false);
    removeStoredValue(CART_STORAGE_KEY);
    removeStoredValue('babyland_cart');
    removeStoredValue(CART_DISCOUNTS_STORAGE_KEY);
    removeStoredValue(EXTRA_INFO_STORAGE_KEY);
    removeStoredValue('babyland_extra_info');
    removeStoredValue(CHECKOUT_DRAFT_STORAGE_KEY);
    removeStoredValue(CHECKOUT_OLD_CUSTOMER_KEY);
  }, []);

  const totalItems = items.reduce((sum, item) => sum + item.quantity, 0);
  const grossSubtotal = items.reduce(
    (sum, item) =>
      sum +
      calculateGrossItemTotal({
        price: item.price,
        quantity: item.quantity,
        product_description: item.description,
      }),
    0
  );
  const totalDiscount = items.reduce((sum, item) => {
    const gross = calculateGrossItemTotal({
      price: item.price,
      quantity: item.quantity,
      product_description: item.description,
    });
    return sum + calculateDiscountAmount(gross, itemDiscounts[item.id]);
  }, 0);
  const subtotal = Math.max(0, grossSubtotal - totalDiscount);

  return (
    <CartContext.Provider
      value={{
        items,
        itemDiscounts,
        setItemDiscount,
        addItem,
        removeItem,
        updateQuantity,
        clearCart,
        totalItems,
        grossSubtotal,
        totalDiscount,
        subtotal,
        extraInfo,
        setExtraInfo,
        checkoutDraft,
        setCheckoutDraft,
        isOldCustomerDraft,
        setIsOldCustomerDraft,
      }}
    >
      {children}
    </CartContext.Provider>
  );
};

export const useCart = () => {
  const context = useContext(CartContext);
  if (!context) {
    throw new Error('useCart must be used within a CartProvider');
  }
  return context;
};
