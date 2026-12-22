import { useEffect, useState } from 'react';
import { useNavigate, Link, Outlet, useLocation } from 'react-router-dom';
import { Package, ShoppingCart, Users, BarChart3, LogOut, Wallet, SearchCode, FileText, Menu, X, Bell, UserCog, Settings, DatabaseBackup, SlidersHorizontal, CalendarDays, TrendingUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import bambinoLogo from '@/assets/bambino-logo.jpg';
import VersionSelector from '@/components/VersionSelector';
import ChangePasswordDialog from '@/components/ChangePasswordDialog';

// Each nav item has a permission key
const allNavItems = [
  { path: '/admin/dashboard', label: 'الإحصائيات', icon: BarChart3, permission: 'stats' },
  { path: '/admin/dashboard/products', label: 'المنتجات', icon: Package, permission: 'products' },
  { path: '/admin/dashboard/products-analysis', label: 'تحليل المنتجات', icon: TrendingUp, permission: 'products' },
  { path: '/admin/dashboard/orders', label: 'الطلبات', icon: ShoppingCart, permission: 'orders' },
  { path: '/admin/dashboard/customers', label: 'العملاء', icon: Users, permission: 'customers' },
  { path: '/admin/dashboard/daily-customers', label: 'عملاء اليوم', icon: CalendarDays, permission: 'customers' },
  { path: '/admin/dashboard/deposits', label: 'العربون', icon: Wallet, permission: 'deposits' },
  { path: '/admin/dashboard/search-by-code', label: 'البحث بالكود', icon: SearchCode, permission: 'search' },
  { path: '/admin/dashboard/customer-extra-info', label: 'معلومات إضافية', icon: FileText, permission: 'extra_info' },
  { path: '/admin/dashboard/stock-alerts', label: 'تنبيهات المخزون', icon: Bell, permission: 'stock_alerts' },
  { path: '/admin/dashboard/staff', label: 'الموظفين', icon: UserCog, permission: 'staff' },
  { path: '/admin/dashboard/sales-control', label: 'التحكم في البيع', icon: SlidersHorizontal, permission: 'sales_control' },
  { path: '/admin/dashboard/backup', label: 'النسخ الاحتياطي', icon: DatabaseBackup, permission: 'backup' },
];

export const PERMISSION_LABELS: Record<string, string> = {
  stats: 'الإحصائيات',
  products: 'المنتجات',
  orders: 'الطلبات',
  customers: 'العملاء',
  deposits: 'العربون',
  search: 'البحث بالكود',
  extra_info: 'معلومات إضافية',
  stock_alerts: 'تنبيهات المخزون',
  staff: 'الموظفين',
  sales_control: 'التحكم في البيع',
  backup: 'النسخ الاحتياطي',
};

export const ALL_PERMISSIONS = Object.keys(PERMISSION_LABELS);

const AdminDashboard = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [isAuth, setIsAuth] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [isFullAdmin, setIsFullAdmin] = useState(false);
  const [navItems, setNavItems] = useState(allNavItems);
  const [showPasswordDialog, setShowPasswordDialog] = useState(false);

  useEffect(() => {
    const auth = sessionStorage.getItem('bambino_admin') || sessionStorage.getItem('babyland_admin');
    if (!auth) {
      navigate('/admin');
      return;
    }

    if (auth === 'true') {
      // Full admin
      setIsFullAdmin(true);
      setNavItems(allNavItems);
    } else if (auth === 'staff') {
      // Staff with permissions
      const staffData = sessionStorage.getItem('bambino_staff') || sessionStorage.getItem('babyland_staff');
      if (staffData) {
        const staff = JSON.parse(staffData);
        const permissions: string[] = staff.permissions || [];
        const filtered = allNavItems.filter(item => permissions.includes(item.permission));
        setNavItems(filtered);
      }
    }

    setIsAuth(true);

    // Defer auto-backup so it never blocks initial dashboard rendering or pulls jszip eagerly
    const timer = setTimeout(() => {
      import('@/lib/autoBackup')
        .then(({ maybeAutoDownloadBackup }) => maybeAutoDownloadBackup())
        .catch(() => {});
    }, 5000);

    return () => clearTimeout(timer);
  }, [navigate]);

  const handleLogout = () => {
    sessionStorage.removeItem('bambino_admin');
    sessionStorage.removeItem('babyland_admin');
    sessionStorage.removeItem('bambino_staff');
    sessionStorage.removeItem('babyland_staff');
    navigate('/admin');
  };

  if (!isAuth) return null;

  return (
    <div className="min-h-screen bg-background flex">
        <Button
          variant="ghost"
          size="icon"
          className="fixed top-3 right-3 z-50 lg:hidden"
          onClick={() => setSidebarOpen(!sidebarOpen)}
        >
          {sidebarOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </Button>

        {sidebarOpen && (
          <div
            className="fixed inset-0 bg-black/50 z-30 lg:hidden"
            onClick={() => setSidebarOpen(false)}
          />
        )}

        <aside className={`
          fixed lg:sticky top-0 h-screen z-40
          bg-card border-l border-border flex flex-col
          transition-all duration-300 ease-in-out
          ${sidebarOpen ? 'w-64 translate-x-0' : 'w-0 translate-x-full lg:w-16 lg:translate-x-0'}
          overflow-hidden
        `}>
          <div className="p-4 border-b border-border min-w-[256px] lg:min-w-0">
            <div className="flex items-center justify-between">
              <Link to="/" className="flex items-center gap-3">
                <img src={bambinoLogo} alt="Bambino" className="h-10 w-10 rounded-full flex-shrink-0 object-cover" />
                {sidebarOpen && <span className="font-bold gradient-text whitespace-nowrap">لوحة تحكم Bambino</span>}
              </Link>
              <Button
                variant="ghost"
                size="icon"
                className="hidden lg:flex flex-shrink-0"
                onClick={() => setSidebarOpen(!sidebarOpen)}
              >
                {sidebarOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
              </Button>
            </div>
          </div>

          {sidebarOpen && <VersionSelector />}
          
          <nav className="flex-1 p-4 space-y-2 min-w-[256px] lg:min-w-0 overflow-y-auto">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = location.pathname === item.path;
              return (
                <Link
                  key={item.path}
                  to={item.path}
                  onClick={() => {
                    if (window.innerWidth < 1024) setSidebarOpen(false);
                  }}
                  className={`flex items-center gap-3 px-4 py-3 rounded-xl transition-all ${
                    isActive
                      ? 'bg-primary text-primary-foreground shadow-baby font-semibold'
                      : 'hover:bg-muted text-muted-foreground hover:text-foreground'
                  }`}
                  title={!sidebarOpen ? item.label : undefined}
                >
                  <Icon className="h-5 w-5 flex-shrink-0" />
                  {sidebarOpen && <span className="font-medium whitespace-nowrap">{item.label}</span>}
                </Link>
              );
            })}
          </nav>

          <div className="p-4 border-t border-border min-w-[256px] lg:min-w-0 space-y-2">
            {isFullAdmin && (
              <Button
                variant="ghost"
                onClick={() => setShowPasswordDialog(true)}
                className={`w-full gap-3 ${sidebarOpen ? 'justify-start' : 'justify-center'}`}
                title={!sidebarOpen ? 'تغيير كلمة المرور' : undefined}
              >
                <Settings className="h-5 w-5 flex-shrink-0" />
                {sidebarOpen && <span>تغيير كلمة المرور</span>}
              </Button>
            )}
            <Button
              variant="ghost"
              onClick={handleLogout}
              className={`w-full gap-3 text-destructive hover:text-destructive hover:bg-destructive/10 ${sidebarOpen ? 'justify-start' : 'justify-center'}`}
              title={!sidebarOpen ? 'تسجيل الخروج' : undefined}
            >
              <LogOut className="h-5 w-5 flex-shrink-0" />
              {sidebarOpen && <span>تسجيل الخروج</span>}
            </Button>
          </div>
        </aside>

        <main className="flex-1 p-6 overflow-auto">
          <Outlet />
        </main>

        {isFullAdmin && (
          <ChangePasswordDialog open={showPasswordDialog} onOpenChange={setShowPasswordDialog} />
        )}
    </div>
  );
};

export default AdminDashboard;
