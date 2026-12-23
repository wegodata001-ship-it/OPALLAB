"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  ClipboardList,
  Workflow,
  Package,
  Wallet,
  Truck,
  LogOut,
  Menu,
  X,
  Settings,
  Stethoscope,
  UserCircle,
  ClipboardClock,
  CalendarDays,
  Trash2,
  Calendar,
  Landmark,
  Home,
  Plus,
  Boxes,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useApp } from "@/providers/AppProvider";
import { LAB_INFO, USER_ROLE_LABELS } from "@/lib/constants/labels";
import { canAccessUser, isDoctorPortalUser, type AppModule } from "@/lib/permissions";
import { getUserRoles, isSystemAdminUser } from "@/lib/user-roles";
import { InventoryReminderBell } from "@/components/inventory/InventoryReminderCenter";
import { PendingOrderBell } from "@/components/orders/pending-order-bell";
import { canReviewDoctorOrders } from "@/lib/orders/order-approval";
import { useState } from "react";
import type { UserRole } from "@/lib/types";

interface NavItem {
  href: string;
  label: string;
  icon: React.ElementType;
  module: AppModule;
}

const navItems: NavItem[] = [
  { href: "/dashboard", label: "לוח בקרה", icon: LayoutDashboard, module: "dashboard" },
  { href: "/orders", label: "הזמנות", icon: ClipboardList, module: "orders" },
  { href: "/orders/pending", label: "הזמנות חדשות מרופאים", icon: ClipboardClock, module: "order-approval" },
  { href: "/calendar", label: "יומן מנהל", icon: Calendar, module: "calendar" },
  { href: "/orders/deleted", label: "הזמנות שנמחקו", icon: Trash2, module: "deleted-orders" },
  { href: "/workflow", label: "מעקב ייצור", icon: Workflow, module: "workflow" },
  { href: "/my-work", label: "העבודה שלי", icon: UserCircle, module: "my-work" },
  { href: "/my-attendance", label: "הנוכחות שלי", icon: CalendarDays, module: "my-attendance" },
  { href: "/attendance-management", label: "ניהול נוכחות", icon: ClipboardClock, module: "attendance-management" },
  { href: "/inventory", label: "מלאי", icon: Package, module: "inventory" },
  { href: "/accounts", label: "כרטסות", icon: Wallet, module: "accounts" },
  { href: "/finance", label: "כספים — הכנסות והוצאות", icon: Landmark, module: "finance" },
  { href: "/shipping", label: "אריזה ושילוח", icon: Truck, module: "shipping" },
  { href: "/portal", label: "פורטל רופא", icon: Stethoscope, module: "portal" },
  { href: "/settings", label: "הגדרות", icon: Settings, module: "settings" },
];

const doctorPortalNavItems: { href: string; label: string; icon: React.ElementType; exact?: boolean }[] = [
  { href: "/portal", label: "ראשי", icon: Home, exact: true },
  { href: "/portal/orders", label: "ההזמנות שלי", icon: ClipboardList },
  { href: "/portal/new", label: "הזמנה חדשה", icon: Plus },
  { href: "/portal/inventory", label: "המלאי שלי", icon: Boxes },
  { href: "/portal/ledger", label: "כרטסת ותשלומים", icon: Wallet },
];

const navLinkClass = (active: boolean) =>
  cn(
    "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-all",
    active
      ? "bg-opal-gold text-white font-medium shadow-md shadow-opal-gold/20"
      : "text-slate-300 hover:bg-white/5 hover:text-white"
  );

export function Sidebar() {
  const pathname = usePathname();
  const { currentUser, orders } = useApp();
  const pendingDoctorOrders = orders.filter((order) => order.status === "PENDING_APPROVAL").length;
  const [mobileOpen, setMobileOpen] = useState(false);

  if (!currentUser) return null;

  const filteredNav = navItems.filter((item) => canAccessUser(currentUser, item.module));
  const showDoctorPortalMenu = isDoctorPortalUser(currentUser);

  const NavContent = () => (
    <>
      <div className="flex items-center gap-3 px-4 py-5 border-b border-white/10">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-opal-gold shadow-lg shadow-opal-gold/20">
          <svg viewBox="0 0 24 24" className="h-6 w-6 text-white" fill="currentColor">
            <path d="M12 2C8.5 2 6 4.5 6 8c0 2 1 3.5 2.5 4.5C7 13.5 5 15.5 5 19h14c0-3.5-2-5.5-3.5-6.5C17 11.5 18 10 18 8c0-3.5-2.5-6-6-6zm0 2c2.2 0 4 1.8 4 4 0 1.5-.8 2.8-2 3.5-.5.3-1 1-1 2h-2c0-1-.5-1.7-1-2C8.8 10.8 8 9.5 8 8c0-2.2 1.8-4 4-4z" />
          </svg>
        </div>
        <div>
          <p className="font-bold text-white">{LAB_INFO.name}</p>
          <p className="text-[11px] text-slate-400">Dental Laboratory</p>
        </div>
      </div>

      <nav className="flex-1 py-4 px-3 space-y-0.5">
        {filteredNav.map((item) => {
          const Icon = item.icon;
          if (item.module === "portal" && showDoctorPortalMenu) {
            return (
              <div key={item.href} role="group" aria-labelledby="doctor-portal-nav-title" className="space-y-0.5">
                <p id="doctor-portal-nav-title" className="flex items-center gap-3 px-3 pb-1 pt-2 text-xs font-semibold text-opal-gold">
                  <Icon className="h-5 w-5 shrink-0" />
                  {item.label}
                </p>
                {doctorPortalNavItems.map((sub) => {
                  const SubIcon = sub.icon;
                  const subActive = sub.exact ? pathname === sub.href : pathname === sub.href || pathname.startsWith(sub.href + "/");
                  return (
                    <Link
                      key={sub.href}
                      href={sub.href}
                      onClick={() => setMobileOpen(false)}
                      aria-current={subActive ? "page" : undefined}
                      className={navLinkClass(subActive)}
                    >
                      <SubIcon className="h-5 w-5 shrink-0" />
                      {sub.label}
                    </Link>
                  );
                })}
              </div>
            );
          }
          const active =
            item.href === "/orders"
              ? pathname === "/orders" ||
                (pathname.startsWith("/orders/") && !pathname.startsWith("/orders/deleted") && !pathname.startsWith("/orders/pending"))
              : pathname === item.href || pathname.startsWith(item.href + "/");
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className={navLinkClass(active)}
            >
              <Icon className="h-5 w-5 shrink-0" />
              {item.label}
              {item.module === "order-approval" && pendingDoctorOrders > 0 ? (
                <span className="mr-auto rounded-full bg-red-600 px-1.5 text-[10px] font-bold text-white">{pendingDoctorOrders}</span>
              ) : null}
            </Link>
          );
        })}
      </nav>

      <div className="border-t border-white/10 p-4">
        <div className="rounded-xl bg-white/5 p-3">
          <p className="text-sm font-medium text-white truncate">{currentUser.name}</p>
          <p className="text-xs text-opal-gold">
            {getUserRoles(currentUser).map((r) => USER_ROLE_LABELS[r]).join(" · ")}
          </p>
        </div>
      </div>
    </>
  );

  return (
    <>
      <button
        onClick={() => setMobileOpen(true)}
        className="fixed top-4 right-4 z-50 flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white lg:hidden shadow-lg"
      >
        <Menu className="h-5 w-5" />
      </button>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/60" onClick={() => setMobileOpen(false)} />
          <aside className="absolute right-0 top-0 h-full w-64 bg-slate-900 flex flex-col">
            <button onClick={() => setMobileOpen(false)} className="absolute left-4 top-4 text-slate-400">
              <X className="h-5 w-5" />
            </button>
            <NavContent />
          </aside>
        </div>
      )}

      <aside className="hidden lg:flex lg:w-56 lg:flex-col lg:fixed lg:inset-y-0 lg:right-0 bg-slate-900">
        <NavContent />
      </aside>
    </>
  );
}

export function Header({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) {
  const { currentUser, logout } = useApp();
  const router = useRouter();

  const handleLogout = () => {
    logout();
    router.push("/");
  };

  return (
    <header className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 tracking-tight">{title}</h1>
        {description && <p className="text-slate-500 mt-0.5 text-sm">{description}</p>}
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        {currentUser && canReviewDoctorOrders(currentUser) && <PendingOrderBell />}
        {currentUser && isSystemAdminUser(currentUser) && <InventoryReminderBell />}
        {actions}
        {currentUser && (
          <span className="text-xs text-slate-400 hidden sm:inline">{currentUser.name}</span>
        )}
        <button
          onClick={handleLogout}
          className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600 hover:bg-slate-50"
        >
          <LogOut className="h-4 w-4" />
          יציאה
        </button>
      </div>
    </header>
  );
}
