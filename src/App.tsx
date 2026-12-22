import { lazy, Suspense } from "react";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { CartProvider } from "@/contexts/CartContext";
import { VersionProvider } from "@/contexts/VersionContext";

// Route-level code splitting: load each page only when visited
const Index = lazy(() => import("./pages/Index"));
const Checkout = lazy(() => import("./pages/Checkout"));
const AdminLogin = lazy(() => import("./pages/AdminLogin"));
const AdminDashboard = lazy(() => import("./pages/AdminDashboard"));
const Stats = lazy(() => import("./pages/admin/Stats"));
const Products = lazy(() => import("./pages/admin/Products"));
const ProductsAnalysis = lazy(() => import("./pages/admin/ProductsAnalysis"));
const Orders = lazy(() => import("./pages/admin/Orders"));
const Customers = lazy(() => import("./pages/admin/Customers"));
const Deposits = lazy(() => import("./pages/admin/Deposits"));
const SearchByCode = lazy(() => import("./pages/admin/SearchByCode"));
const CustomerExtraInfo = lazy(() => import("./pages/admin/CustomerExtraInfo"));
const StockAlerts = lazy(() => import("./pages/admin/StockAlerts"));
const StaffManagement = lazy(() => import("./pages/admin/StaffManagement"));
const Backup = lazy(() => import("./pages/admin/Backup"));
const SalesControl = lazy(() => import("./pages/admin/SalesControl"));
const DailyCustomers = lazy(() => import("./pages/admin/DailyCustomers"));
const QuickOrderEdit = lazy(() => import("./pages/QuickOrderEdit"));
const NotFound = lazy(() => import("./pages/NotFound"));

const PageLoader = () => (
  <div className="min-h-[50vh] flex items-center justify-center p-8" dir="rtl">
    <div className="flex flex-col items-center gap-3 text-muted-foreground">
      <div className="h-8 w-8 rounded-full border-2 border-primary border-t-transparent animate-spin" />
      <span className="text-sm font-medium">جاري التحميل...</span>
    </div>
  </div>
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

const App = () => (
  <QueryClientProvider client={queryClient}>
    <CartProvider>
      <VersionProvider>
        <TooltipProvider>
          <Toaster />
          <Sonner />
          <BrowserRouter>
            <Suspense fallback={<PageLoader />}>
              <Routes>
                <Route path="/" element={<Index />} />
                <Route path="/checkout" element={<Checkout />} />
                <Route path="/edit-order" element={<QuickOrderEdit />} />
                <Route path="/admin" element={<AdminLogin />} />
                <Route path="/admin/dashboard" element={<AdminDashboard />}>
                  <Route index element={<Stats />} />
                  <Route path="products" element={<Products />} />
                  <Route path="products-analysis" element={<ProductsAnalysis />} />
                  <Route path="orders" element={<Orders />} />
                  <Route path="customers" element={<Customers />} />
                  <Route path="daily-customers" element={<DailyCustomers />} />
                  <Route path="deposits" element={<Deposits />} />
                  <Route path="search-by-code" element={<SearchByCode />} />
                  <Route path="customer-extra-info" element={<CustomerExtraInfo />} />
                  <Route path="stock-alerts" element={<StockAlerts />} />
                  <Route path="staff" element={<StaffManagement />} />
                  <Route path="backup" element={<Backup />} />
                  <Route path="sales-control" element={<SalesControl />} />
                </Route>
                <Route path="*" element={<NotFound />} />
              </Routes>
            </Suspense>
          </BrowserRouter>
        </TooltipProvider>
      </VersionProvider>
    </CartProvider>
  </QueryClientProvider>
);

export default App;
