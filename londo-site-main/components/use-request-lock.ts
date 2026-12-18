"use client";

import { useRef, useState } from "react";

// Lock synchronously, before React renders the disabled control.
export function useRequestLock() {
  const locked = useRef(false);
  const last = useRef<{ key: string; time: number } | null>(null);
  const [busy, setBusy] = useState(false);

  function beginRequest(key?: string) {
    if (locked.current) return false;
    if (key) {
      // Ignore a double click even when the first response is very fast.
      const time = performance.now();
      if (last.current?.key === key && time - last.current.time < 450) return false;
      last.current = { key, time };
    }
    locked.current = true;
    setBusy(true);
    return true;
  }

  function endRequest() {
    locked.current = false;
    setBusy(false);
  }

  return [busy, beginRequest, endRequest] as const;
}
