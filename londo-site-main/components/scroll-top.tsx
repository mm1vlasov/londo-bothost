"use client";

import { useEffect, useRef } from "react";

export function ScrollTop() {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    function update() {
      if (button.current) button.current.hidden = window.scrollY < 120;
    }
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);

  function scrollUp() {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: reduced ? "instant" : "smooth" });
  }

  return <button ref={button} hidden type="button" className="ld-scroll-top" onClick={scrollUp}>↑ Вверх</button>;
}
