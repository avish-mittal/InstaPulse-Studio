"use client";

import React, { useEffect, useLayoutEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  Bot,
  CalendarCheck2,
  Clapperboard,
  LayoutGrid,
  Menu,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from "lucide-react";

interface ShellProps {
  children: React.ReactNode;
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}

interface AccountMini {
  username: string;
  followers_count: number;
  auth_mode: string;
  profile_picture_url: string | null;
  last_synced_at: string | null;
}

let cachedAccountMemory: AccountMini | null = null;
const ACCOUNT_CACHE_KEY = "instapulse_cached_account_v1";

function readCachedAccount(): AccountMini | null {
  if (cachedAccountMemory) return cachedAccountMemory;
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(ACCOUNT_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AccountMini;
    if (parsed?.username) {
      cachedAccountMemory = parsed;
      return parsed;
    }
  } catch {
    // ignore storage read errors
  }
  return null;
}

function writeCachedAccount(next: AccountMini | null): void {
  cachedAccountMemory = next;
  if (typeof window === "undefined") return;
  try {
    if (next) {
      window.sessionStorage.setItem(ACCOUNT_CACHE_KEY, JSON.stringify(next));
    } else {
      window.sessionStorage.removeItem(ACCOUNT_CACHE_KEY);
    }
  } catch {
    // ignore storage write errors
  }
}

const NAV_ITEMS = [
  { href: "/", label: "Overview", icon: LayoutGrid },
  { href: "/manager", label: "AI Manager", icon: Bot },
  { href: "/studio", label: "Reel Studio", icon: Sparkles },
  { href: "/editor", label: "Video Editor", icon: Clapperboard },
  { href: "/calendar", label: "Queue & Publish", icon: CalendarCheck2 },
  { href: "/analytics", label: "Analytics", icon: BarChart3 },
  { href: "/settings", label: "Connections", icon: Settings },
];

export default function AppShell({ children, title, subtitle, actions }: ShellProps) {
  const pathname = usePathname();
  const [account, setAccount] = useState<AccountMini | null>(() => cachedAccountMemory);
  const [statusLoaded, setStatusLoaded] = useState<boolean>(() => Boolean(cachedAccountMemory));
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const loadStatus = async () => {
    try {
      const res = await fetch("/api/dashboard", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        const nextAcc = data.account || null;
        setAccount(nextAcc);
        writeCachedAccount(nextAcc);
      }
    } catch {
      // ignore initial load error
    } finally {
      setStatusLoaded(true);
    }
  };

  useLayoutEffect(() => {
    const cached = readCachedAccount();
    if (cached && !account) {
      setAccount(cached);
      setStatusLoaded(true);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
    setMobileNavOpen(false);
  }, [pathname]);

  useEffect(() => {
    const onSynced = (e: Event) => {
      const detail = (e as CustomEvent<{ account?: AccountMini | null }>).detail;
      if (detail && "account" in detail) {
        const nextAcc = detail.account || null;
        setAccount(nextAcc);
        writeCachedAccount(nextAcc);
        setStatusLoaded(true);
      } else {
        void loadStatus();
      }
    };
    window.addEventListener("instapulse:synced", onSynced);
    return () => window.removeEventListener("instapulse:synced", onSynced);
  }, []);

  const handleSync = async () => {
    setSyncing(true);
    setSyncMsg(null);
    try {
      const res = await fetch("/api/instagram/sync", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setSyncMsg(data.error || "Sync failed");
      } else {
        setSyncMsg(`Synced ${data.syncedMediaCount} posts`);
        const nextAcc = data.account || null;
        setAccount(nextAcc);
        writeCachedAccount(nextAcc);
        window.dispatchEvent(
          new CustomEvent("instapulse:synced", { detail: { account: nextAcc } })
        );
      }
    } catch {
      setSyncMsg("Network error");
    } finally {
      setSyncing(false);
    }
  };

  const sidebarContent = (
    <div className="flex h-full flex-col px-3.5 py-5">
      {/* Brand */}
      <div className="flex items-center justify-between px-2">
        <Link href="/" className="flex items-center gap-2.5">
          <img
            src="/icons/logo.png"
            alt="InstaPulse Studio Logo"
            className="h-8 w-8 rounded-lg object-cover ring-1 ring-white/15"
          />
          <div>
            <div className="text-sm font-semibold tracking-tight text-white">
              InstaPulse <span className="text-rose-400">Studio</span>
            </div>
            <div className="text-[11px] text-zinc-500">Creator Growth OS</div>
          </div>
        </Link>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.06] lg:hidden"
          aria-label="Close navigation"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Navigation */}
      <nav className="mt-7 flex-1 space-y-1">
        <div className="px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
          Workspace
        </div>
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`group flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors ${
                active
                  ? "bg-white/[0.08] text-white"
                  : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200"
              }`}
            >
              <Icon
                className={`h-4 w-4 transition-colors ${
                  active ? "text-rose-400" : "text-zinc-500 group-hover:text-zinc-300"
                }`}
              />
              <span className="flex-1">{item.label}</span>
              {active && <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />}
            </Link>
          );
        })}
      </nav>

      {/* Connected Account Card */}
      <div className="mt-4 space-y-3">
        <div className="rounded-xl border border-white/[0.08] bg-[#111115] p-3">
          {account ? (
            <div className="space-y-2.5">
              <div className="flex items-center gap-2.5">
                {account.profile_picture_url ? (
                  <img
                    src={account.profile_picture_url}
                    alt={account.username}
                    className="h-8 w-8 rounded-full object-cover ring-1 ring-white/15"
                  />
                ) : (
                  <div className="flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.06] text-zinc-300">
                    <Users className="h-3.5 w-3.5" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium text-white">
                    @{account.username}
                  </div>
                  <div className="tabular-nums text-[11px] text-zinc-400">
                    {account.followers_count.toLocaleString()} followers
                  </div>
                </div>
              </div>
              <div className="flex items-center justify-between border-t border-white/[0.06] pt-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] text-emerald-400">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  {account.auth_mode === "facebook_graph" ? "Graph API" : "Instagram API"}
                </span>
                <button
                  onClick={handleSync}
                  disabled={syncing}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-zinc-300 transition hover:bg-white/[0.06] hover:text-white disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${syncing ? "animate-spin" : ""}`} />
                  {syncing ? "Syncing" : "Sync"}
                </button>
              </div>
              {syncMsg && <div className="text-[11px] text-zinc-400">{syncMsg}</div>}
            </div>
          ) : !statusLoaded ? (
            <div className="space-y-2 py-1">
              <div className="h-3.5 w-28 animate-pulse rounded bg-white/[0.08]" />
              <div className="h-3 w-20 animate-pulse rounded bg-white/[0.05]" />
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-amber-300">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                Not Connected
              </div>
              <p className="text-[11px] leading-relaxed text-zinc-400">
                Link your Instagram Business or Creator account to sync real insights.
              </p>
              <Link
                href="/settings"
                className="block rounded-lg bg-rose-500 px-3 py-1.5 text-center text-xs font-medium text-white transition hover:bg-rose-600"
              >
                Connect Account
              </Link>
            </div>
          )}
        </div>

        {/* Policy Footer */}
        <div className="flex items-center gap-2 px-2 text-[11px] text-zinc-500">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-500/80" />
          <span>Approval-gated publishing</span>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#09090B] text-zinc-100">
      {/* Desktop Sidebar */}
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 border-r border-white/[0.08] bg-[#0D0D10] lg:block">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative z-10 h-full w-64 border-r border-white/[0.08] bg-[#0D0D10]">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <main className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] bg-[#09090B]/85 px-5 py-4 backdrop-blur-md lg:px-8">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="rounded-lg border border-white/[0.08] p-2 text-zinc-300 hover:bg-white/[0.06] lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div>
              <h1 className="text-lg font-semibold tracking-tight text-white">{title}</h1>
              {subtitle && <p className="text-xs text-zinc-400">{subtitle}</p>}
            </div>
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
        </header>

        <div className="mx-auto w-full max-w-[1360px] flex-1 px-5 py-6 lg:px-8 lg:py-7">
          {children}
        </div>
      </main>
    </div>
  );
}
