"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Role } from "@/lib/types";

export interface NavItem {
  href: string;
  label: string;
  icon: string;
}

// Role-scoped navigation — a teacher never sees admin links, a parent never
// sees teacher links. (RLS + API checks enforce the same rules server-side.)
// Exported so the mobile drawer (Topbar) shows exactly the same links.
export const NAV: Record<Role, NavItem[]> = {
  admin: [
    { href: "/admin", label: "Admin home", icon: "🏠" },
    { href: "/admin/accounts", label: "Accounts", icon: "👥" },
    { href: "/live", label: "Live classes", icon: "🔴" },
    { href: "/admin/teachers", label: "Teachers", icon: "👨‍🏫" },
    { href: "/admin/students", label: "Students", icon: "🧒" },
    { href: "/admin/classes", label: "Classes", icon: "📅" },
    { href: "/admin/change-requests", label: "Change requests", icon: "✉️" },
    { href: "/admin/attendance", label: "Attendance", icon: "✅" },
    { href: "/admin/audit", label: "Audit log", icon: "📋" },
    { href: "/admin/settings", label: "Settings", icon: "⚙️" },
    { href: "/admin/reports", label: "Reports", icon: "📄" },
    { href: "/admin/recordings", label: "Recordings", icon: "🎙️" },
    { href: "/library", label: "Library", icon: "📚" },
    { href: "/contacts", label: "Contacts", icon: "📇" },
    { href: "/admin/usage", label: "Usage", icon: "📊" },
    // My teaching (P0 #3): the admin teaches his own classes too — these
    // are the teacher pages, reached with the admin's teachers row
    // (migration 004). They show only the classes/students he teaches.
    { href: "/teacher/classes", label: "My teaching: classes", icon: "🎓" },
    { href: "/teacher/students", label: "My teaching: students", icon: "🧒" },
    { href: "/teacher/reports", label: "My teaching: reports", icon: "📄" },
  ],
  teacher: [
    { href: "/teacher", label: "My dashboard", icon: "🏠" },
    { href: "/teacher/classes", label: "My classes", icon: "📅" },
    { href: "/teacher/classes/new", label: "Schedule class", icon: "➕" },
    { href: "/teacher/students", label: "My students", icon: "🧒" },
    { href: "/teacher/students/new", label: "Add student", icon: "➕" },
    { href: "/teacher/change-requests", label: "Change requests", icon: "✉️" },
    { href: "/teacher/reports", label: "Reports", icon: "📄" },
    { href: "/library", label: "Library", icon: "📚" },
    { href: "/contacts", label: "Contacts", icon: "📇" },
  ],
  parent: [
    { href: "/parent", label: "My children", icon: "🏠" },
    { href: "/parent/classes", label: "Classes", icon: "📅" },
    { href: "/parent/reports", label: "Reports", icon: "📄" },
    { href: "/parent/change-requests", label: "Request a change", icon: "✉️" },
    { href: "/library", label: "Library", icon: "📚" },
    { href: "/contacts", label: "Contacts", icon: "📇" },
  ],
};

export default function Sidebar({ role, name }: { role: Role; name: string }) {
  const pathname = usePathname();
  const items = NAV[role];
  return (
    <aside className="hidden w-64 shrink-0 flex-col bg-emerald-950 text-emerald-50 md:flex">
      <Link href="/dashboard" className="flex items-center gap-3 px-5 py-5">
        <Image src="/logo.jpg" alt="QuranHub" width={44} height={44} className="rounded-full" />
        <div>
          <p className="font-bold leading-tight">QuranHub</p>
          <p className="text-xs text-emerald-300">Student &amp; Teacher Portal</p>
        </div>
      </Link>
      <nav className="flex-1 space-y-1 px-3">
        {items.map((item) => {
          const active = pathname === item.href || pathname.startsWith(item.href + "/");
          return (
            <Link
              key={item.href}
              href={item.href}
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
        <p className="mt-2">WhatsApp +1 917 722 5120</p>
      </div>
    </aside>
  );
}
