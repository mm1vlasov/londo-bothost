"use client";

import { FloatingReturn } from "@/components/floating-return";
import { usePathname } from "next/navigation";
import { useRef, type MouseEvent, type ReactNode } from "react";
import { ServerArtwork } from "@/components/server-artwork";

/** Visual shell only: children retain their server-side data and access checks. */
export function SiteTheme({ children, guest = false }: { children: ReactNode; guest?: boolean }) {
  const pathname = usePathname();
  const lastLink = useRef<{ from: string; to: string; time: number } | null>(null);

  function preventRepeatNavigation(event: MouseEvent<HTMLDivElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (!(link instanceof HTMLAnchorElement) || link.origin !== location.origin ||
        link.target || link.hash || link.hasAttribute("download")) return;
    const from = location.href;
    const time = performance.now();
    const previous = lastLink.current;
    if (previous?.from === from && previous.to === link.href && time - previous.time < 1000) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    lastLink.current = { from, to: link.href, time };
  }

  const isolatedPreview = pathname === "/design-preview" || pathname?.startsWith("/design-preview/");

  if (isolatedPreview && !guest) return <>{children}</>;
  return <div onClickCapture={preventRepeatNavigation} className="londo-site-theme" data-guest={guest ? "true" : undefined}>
    <div className="londo-site-artwork" aria-hidden="true"><ServerArtwork /></div>
    <div className="londo-site-content">{children}</div>
    <FloatingReturn />
  </div>;
}
