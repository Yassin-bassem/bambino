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
}

const CartContext = createContext<CartContextType | undefined>(undefined);

const CART_STORAGE_KEY = 'bambino_cart';
const CART_DISCOUNTS_STORAGE_KEY = 'bambino_cart_discounts';
const EXTRA_INFO_STORAGE_KEY = 'bambino_extra_info';

export const CartProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [items, setItems] = useState<CartItem[]>(() => {
    try {
      const stored = localStorage.getItem(CART_STORAGE_KEY) || localStorage.getItem('babyland_cart');
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  });
  const [itemDiscounts, setItemDiscounts] = useState<OrderDiscountsMap>(() => {
    try {
      const stored = localStorage.getItem(CART_DISCOUNTS_STORAGE_KEY);
      return stored ? JSON.parse(stored) : {};
    } catch {
      return {};
    }
  });
  const [extraInfo, setExtraInfo] = useState<string>(() => {
    try {
      return localStorage.getItem(EXTRA_INFO_STORAGE_KEY) || localStorage.getItem('babyland_extra_info') || '';
    } catch {
      return '';
    }
  });

  // Persist cart to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(items));
    } catch {
      // Ignore storage errors
    }
  }, [items]);

  // Persist cart item discounts to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(CART_DISCOUNTS_STORAGE_KEY, JSON.stringify(itemDiscounts));
    } catch {
      // Ignore storage errors
    }
  }, [itemDiscounts]);

  // Persist extraInfo to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(EXTRA_INFO_STORAGE_KEY, extraInfo);
    } catch {
      // Ignore storage errors
    }
  }, [extraInfo]);

  const setItemDiscount = useCallback((id: string, discount: ItemDiscount | null) => {
    setItemDiscounts(prev => {
      const next = { ...prev };
      if (discount && discount.value > 0) {
        next[id] = {
          type: discount.type === 'percent' ? 'percent' : 'amount',
          value: discount.type === 'percent' ? Math.min(100, discount.value) : discount.value,
        };
      } else {
        delete next[id];
      }
      return next;
    });
  }, []);

  const addItem = useCallback((product: Omit<CartItem, 'id' | 'quantity'>, quantity = 1) => {
    setItems(prev => {
      const existing = prev.find(item => item.productId === product.productId);
      if (existing) {
        return prev.map(item =>
          item.productId === product.productId
            ? { ...item, quantity: item.quantity + quantity }
            : item
        );
      }
      return [...prev, { ...product, id: crypto.randomUUID(), quantity }];
    });
  }, []);

  const removeItem = useCallback((id: string) => {
    setItems(prev => prev.filter(item => item.id !== id));
    setItemDiscounts(prev => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);

  const updateQuantity = useCallback((id: string, quantity: number) => {
    if (quantity <= 0) {
      removeItem(id);
      return;
    }
    setItems(prev =>
      prev.map(item => (item.id === id ? { ...item, quantity } : item))
    );
  }, [removeItem]);

  const clearCart = useCallback(() => {
    setItems([]);
    setItemDiscounts({});
    setExtraInfo('');
    try {
      localStorage.removeItem(CART_STORAGE_KEY);
      localStorage.removeItem(CART_DISCOUNTS_STORAGE_KEY);
      localStorage.removeItem(EXTRA_INFO_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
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
