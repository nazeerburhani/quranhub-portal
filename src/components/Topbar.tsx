// Top bar: page title, signed-in name, sign out — and, on small screens, the
// hamburger menu. The desktop Sidebar is `hidden md:flex`, so without this
// drawer a phone had NO way to reach any section at all (that is why the
// owner, on his phone, saw only two or three things). The drawer lists the
// exact same role-scoped links as the Sidebar (NAV map), so every role sees
// its own sections on mobile.
"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createClientBrowser } from "@/lib/supabase-browser";
import type { Role } from "@/lib/types";
import { NAV } from "./Sidebar";

export default function Topbar({ title, name, role }: { title: string; name: string; role: Role }) {
  const router = useRouter();
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const items = NAV[role];

  async function signOut() {
    const supabase = createClientBrowser();
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  }

  return (
    <>
      <header className="sticky top-0 z-10 flex items-center justify-between border-b border-emerald-100 bg-white/90 px-4 py-3 backdrop-blur sm:px-6">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label="Open menu"
            aria-expanded={menuOpen}
            className="rounded-xl border border-slate-300 px-3 py-1.5 text-lg font-bold leading-none text-slate-700 hover:bg-slate-50 md:hidden"
          >
            ☰
          </button>
          <h1 className="truncate text-lg font-bold text-slate-900">{title}</h1>
        </div>
        <div className="flex items-center gap-3">
          <span className="hidden text-sm text-slate-600 sm:inline">{name}</span>
          <button
            onClick={signOut}
            className="rounded-xl border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Sign out
          </button>
        </div>
      </header>

      {menuOpen ? (
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-label="Menu">
          <button
            type="button"
            aria-label="Close menu"
            onClick={() => setMenuOpen(false)}
            className="absolute inset-0 bg-slate-900/50"
          />
          <div className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-emerald-950 text-emerald-50 shadow-xl">
            <div className="flex items-center justify-between px-5 py-4">
              <p className="font-bold">QuranHub Portal</p>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                aria-label="Close menu"
                className="rounded-lg px-2 py-1 text-xl leading-none text-emerald-100 hover:bg-emerald-900"
              >
                ✕
              </button>
            </div>
            <nav className="flex-1 space-y-1 overflow-y-auto px-3">
              {items.map((item) => {
                const active = pathname === item.href || pathname.startsWith(item.href + "/");
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMenuOpen(false)}
                    className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium ${
                      active ? "bg-emerald-800 text-white" : "text-emerald-100 hover:bg-emerald-900"
                    }`}
                  >
                    <span aria-hidden>{item.icon}</span>
                    {item.label}
                  </Link>
                );
              })}
            </nav>
            <div className="px-5 py-4 text-xs text-emerald-300">
              <p>{name}</p>
              <p className="capitalize">{role} account</p>
              <Link
                href="/settings/password"
                onClick={() => setMenuOpen(false)}
                className="mt-2 inline-block font-semibold text-emerald-100 underline"
              >
                Change password
              </Link>
              <p className="mt-2">WhatsApp +1 917 722 5120</p>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
