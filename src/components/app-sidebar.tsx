"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { FileText, FlaskConical, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { UserButton } from "@/components/user-button";
import { Gateway } from "@/components/gateway";

const nav = [
  { href: "/experiments/new", label: "New experiment", icon: Plus, exact: true },
  { href: "/experiments", label: "Experiments", icon: FlaskConical, exact: false },
];

export function AppSidebar({ email, model }: { email: string; model: string }) {
  const pathname = usePathname();

  return (
    <aside className="hidden md:flex md:w-60 shrink-0 flex-col border-r border-sidebar-border bg-sidebar/60 backdrop-blur-xl">
      <div className="flex h-14 items-center px-5 border-b border-sidebar-border">
        <span className="flex items-center gap-2 font-display text-lg leading-none">
          <Gateway size={18} /> Improvement agent
        </span>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1">
        {nav.map((item) => {
          const active = item.exact
            ? pathname === item.href
            : (pathname === item.href || pathname.startsWith(`${item.href}/`)) && pathname !== "/experiments/new";
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors",
                active
                  ? "bg-sidebar-accent text-sidebar-accent-foreground ring-1 ring-border"
                  : "text-sidebar-foreground/70 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
              )}
            >
              <Icon className="h-4 w-4" />
              {item.label}
            </Link>
          );
        })}

        {/* The submission note: a static page in public/note.html. */}
        <a
          href="/note.html"
          className="mt-4 flex gap-3 rounded-md border border-sidebar-border px-3 py-2 text-sm text-sidebar-foreground/70 transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
        >
          <FileText className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            <span className="block">Build notes</span>
            <span className="block text-[11px] leading-snug text-muted-foreground">
              Architecture, Jev, limitations, real vs. simulated
            </span>
          </span>
        </a>
      </nav>

      <div className="border-t border-sidebar-border p-3 space-y-3">
        <UserButton email={email} />
        <div className="px-2 text-[11px] text-muted-foreground">
          <div className="opacity-70">Main model</div>
          <div className="font-medium text-foreground/90 break-all">{model}</div>
        </div>
      </div>
    </aside>
  );
}
