"use client";

import Image from "next/image";
import { useState } from "react";

export function RecruiterAvatar({ url }: { url: string | null }) {
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-full bg-accent/10 text-accent-soft ring-1 ring-accent/25">
      {url && url !== failed && url.startsWith("https://cdn.discordapp.com/") ? (
        <Image src={url} width={40} height={40} alt="" unoptimized className="size-full object-cover" onError={() => setFailed(url)} />
      ) : (
        <svg viewBox="0 0 24 24" className="size-6" stroke="currentColor" fill="none" strokeWidth="1.6">
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21a8 8 0 0 1 16 0" />
        </svg>
      )}
    </span>
  );
}
