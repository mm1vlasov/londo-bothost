"use client";

import { useEffect, useRef } from "react";

// Delegate to the existing control so form validation, routing and busy states stay intact.
export function FloatingReturn() {
  const ref = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const button = ref.current!;
    let target: HTMLElement | null = null;
    const visibility = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.target === target) button.hidden = entry.intersectionRatio >= 0.95;
      }
    }, { threshold: 0.95 });

    function sync() {
      const controls = Array.from(document.querySelectorAll<HTMLElement>("[data-return]"))
        .filter(control => control.getClientRects().length);
      const next = controls.findLast(control => control.dataset.return === "step") ?? controls.at(-1) ?? null;
      const disabled = !!next?.matches(":disabled");
      if (button.disabled !== disabled) button.disabled = disabled;
      if (next === target) return;
      visibility.disconnect();
      button.hidden = true;
      target = next;
      if (target) {
        button.title = target.textContent?.trim() ?? "";
        visibility.observe(target);
      }
    }

    const changes = new MutationObserver(sync);
    changes.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "data-return"] });
    window.addEventListener("resize", sync);
    button.onclick = () => target?.click();
    sync();
    return () => {
      changes.disconnect();
      visibility.disconnect();
      window.removeEventListener("resize", sync);
      button.onclick = null;
    };
  }, []);

  return <button hidden ref={ref} type="button" className="ld-floating-return">← Назад</button>;
}
