import type { NextRequest } from "next/server";
import { participation } from "../participation";

export const dynamic = "force-dynamic";

export function POST(request: NextRequest, context: RouteContext<"/api/internal/giveaways/[id]/leave">) {
  return participation(request, context, false);
}
