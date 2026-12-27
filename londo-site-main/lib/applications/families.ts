import type { Family } from "@prisma/client";

export const FAMILY_SLUGS = ["memphis"] as const;

export type FamilySlug = (typeof FAMILY_SLUGS)[number];

export const FAMILY_COPY: Partial<Record<Family, { description: string; slug: FamilySlug }>> = {
  MEMPHIS: {
    description: "Заявки в семью Londo на сервере Memphis: новые обращения, обзвон и история решений.",
    slug: "memphis",
  },
};

export function familyFromSlug(value: string): "MEMPHIS" | null {
  if (value === "memphis") {
    return "MEMPHIS";
  }

  return null;
}

export function familySlug(family: Family): FamilySlug {
  const copy = FAMILY_COPY[family];
  if (!copy) throw new Error("Сервер больше недоступен.");
  return copy.slug;
}

export function familyLabel(family: Family): string {
  return family === "MEMPHIS" ? "MEMPHIS" : "Сервер";
}
