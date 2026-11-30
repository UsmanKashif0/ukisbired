"use client";
/** The tab bar at the bottom of the screen (like a phone app). */
import Link from "next/link";
import { usePathname } from "next/navigation";

interface Tab {
  href: string;
  label: string;
  icon: string;
  exact?: boolean;
}

export function BottomNav({ showClasses }: { showClasses: boolean }) {
  const pathname = usePathname();
  const tabs: Tab[] = [
    { href: "/dashboard", label: "Today", icon: "☀", exact: true },
    { href: "/dashboard/week", label: "Week", icon: "▦" },
    { href: "/dashboard/bookings/new", label: "New", icon: "+" },
    ...(showClasses ? [{ href: "/dashboard/classes", label: "Classes", icon: "◎" }] : []),
    { href: "/dashboard/customers", label: "Customers", icon: "☺" },
  ];

  return (
    <nav className="fixed inset-x-0 bottom-0 z-20 print:hidden border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur">
      <ul className="mx-auto flex max-w-3xl">
        {tabs.map((tab) => {
          const active = tab.exact ? pathname === tab.href : pathname.startsWith(tab.href);
          const isNew = tab.label === "New";
          return (
            <li key={tab.href} className="flex-1">
              <Link
                href={tab.href}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs font-medium ${
                  active ? "text-teal-700" : "text-slate-500"
                }`}
              >
                <span
                  aria-hidden
                  className={
                    isNew
                      ? "flex h-8 w-8 items-center justify-center rounded-full bg-teal-700 text-xl leading-none text-white"
                      : "text-lg leading-none"
                  }
                >
                  {tab.icon}
                </span>
                {tab.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
