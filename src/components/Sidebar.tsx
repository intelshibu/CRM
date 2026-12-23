import {
  Building2,
  ClipboardList,
  CreditCard,
  Database,
  FileDown,
  FileText,
  FolderCheck,
  HandCoins,
  HardHat,
  Landmark,
  LayoutDashboard,
  LogOut,
  Package,
  Percent,
  ReceiptIndianRupee,
  Settings,
  ShieldCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import type { AppUser } from '../lib/authSession';
import { isClientRestrictedOperator } from '../lib/clientAccess';

export type NavSection =
  | 'overview'
  | 'work-orders'
  | 'invoices'
  | 'earnest-money'
  | 'security-deposit'
  | 'inventory'
  | 'labour'
  | 'vendors'
  | 'gst'
  | 'expenses'
  | 'petty-cash'
  | 'loans'
  | 'bank-accounts'
  | 'documents'
  | 'reports'
  | 'database'
  | 'settings';

interface SidebarProps {
  active: NavSection;
  onSelect: (section: NavSection) => void;
  user: AppUser;
  companyName: string;
  lowStockCount: number;
  sdDueCount: number;
  onSignOut: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: { id: NavSection; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'overview', label: 'Financial Overview', icon: LayoutDashboard },
  { id: 'work-orders', label: 'Work Orders & P.O.', icon: ClipboardList },
  { id: 'invoices', label: 'APDCL Invoices', icon: FileText },
  { id: 'earnest-money', label: 'Earnest Money (EMD)', icon: Landmark },
  { id: 'security-deposit', label: 'SD Money', icon: ShieldCheck },
  { id: 'inventory', label: 'Inventory Monitor', icon: Package },
  { id: 'labour', label: 'Labour Payments', icon: HardHat },
  { id: 'vendors', label: 'Vendor Ledger', icon: Users },
  { id: 'gst', label: 'GST Details', icon: Percent },
  { id: 'expenses', label: 'Project Expenses', icon: ReceiptIndianRupee },
  { id: 'petty-cash', label: 'Petty Cash', icon: Wallet },
  { id: 'loans', label: 'Loans & Repayments', icon: HandCoins },
  { id: 'bank-accounts', label: 'Bank Accounts', icon: CreditCard },
  { id: 'documents', label: 'Official Documents', icon: FolderCheck },
  { id: 'reports', label: 'PDF & Excel Reports', icon: FileDown },
  { id: 'database', label: 'Database Backup', icon: Database },
  { id: 'settings', label: 'Workspace Settings', icon: Settings },
];

export function Sidebar({
  active,
  onSelect,
  user,
  companyName,
  lowStockCount,
  sdDueCount,
  onSignOut,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const isAdmin = user.role === 'Administrator';
  const isRestrictedOperator = isClientRestrictedOperator(
    user.role,
    user.allowedClients,
    user.allowedBorrowers,
  );
  const visibleNavItems = isAdmin
    ? NAV_ITEMS
    : NAV_ITEMS.filter(
        (item) =>
          item.id !== 'database' &&
          item.id !== 'settings' &&
          !(isRestrictedOperator && item.id === 'documents'),
      );

  const navContent = (
    <div className="flex flex-col h-full bg-slate-900 text-slate-100 w-72 max-w-[85vw] lg:w-64 shrink-0 shadow-xl lg:shadow-none">
      <div className="px-4 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-full bg-white p-0.5 shrink-0 flex items-center justify-center shadow-sm">
            <img
              src="/assets/aistudio/logo_png_976eda32.png"
              alt="Shiv Enterprise ERP logo"
              className="w-full h-full object-contain rounded-full"
            />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold tracking-tight text-white leading-snug truncate">
              Shiv Enterprise ERP
            </div>
            <div className="flex items-center gap-1.5 text-xs text-slate-400 mt-0.5 truncate">
              <Building2 className="w-3.5 h-3.5 shrink-0 text-slate-400" />
              <span className="truncate">{companyName}</span>
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          className="lg:hidden p-2 text-slate-300 hover:text-white hover:bg-slate-800 rounded-md cursor-pointer shrink-0"
          aria-label="Close navigation"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav
        className="sidebar-scroll flex-1 px-3 py-3 space-y-1 overflow-y-auto overscroll-contain"
        aria-label="Primary navigation"
      >
        {visibleNavItems.map((item) => {
          const Icon = item.icon;
          const isActive = active === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelect(item.id);
                onCloseMobile();
              }}
              className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 text-sm font-medium rounded-md transition-colors cursor-pointer text-left ${
                isActive
                  ? 'bg-blue-700 text-white'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800/80'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon className="w-4 h-4 shrink-0" />
                <span className="whitespace-nowrap truncate">{item.label}</span>
              </span>
              {item.id === 'inventory' && lowStockCount > 0 && (
                <span className="font-mono tabular-nums text-xs font-semibold text-amber-400 shrink-0">
                  {lowStockCount} low
                </span>
              )}
              {item.id === 'security-deposit' && sdDueCount > 0 && (
                <span className="font-mono tabular-nums text-xs font-semibold text-amber-300 shrink-0">
                  {sdDueCount} due
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-4 pb-6 lg:pb-4 border-t border-slate-800 space-y-3 shrink-0">
        <div className="min-w-0">
          {user.fullName.trim() ? (
            <>
              <p className="text-xs font-semibold text-white truncate">{user.fullName.trim()}</p>
              <p className="text-xs text-slate-400 truncate">{user.email}</p>
            </>
          ) : (
            <>
              <p className="text-[11px] text-slate-400 truncate">Signed in as</p>
              <p className="text-xs font-semibold text-white truncate">{user.email}</p>
            </>
          )}
          <p className="text-[11px] text-slate-400 mt-0.5 truncate">
            {isAdmin
              ? 'Administrator · Full Access'
              : isRestrictedOperator
                ? `Operator · ${[
                    user.allowedClients.length > 0
                      ? `${user.allowedClients.length} ${user.allowedClients.length === 1 ? 'client' : 'clients'}`
                      : '',
                    user.allowedBorrowers.length > 0
                      ? `${user.allowedBorrowers.length} ${user.allowedBorrowers.length === 1 ? 'borrower' : 'borrowers'}`
                      : '',
                  ]
                    .filter(Boolean)
                    .join(', ')}`
                : 'Operator · View & Export'}
          </p>
        </div>
        <button
          type="button"
          onClick={onSignOut}
          className="w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-md transition-colors cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block h-screen sticky top-0">{navContent}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-[1px]" onClick={onCloseMobile} />
          <div className="relative z-10 h-[100dvh]">{navContent}</div>
        </div>
      )}
    </>
  );
}
