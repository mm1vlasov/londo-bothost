import { cleanupPage, confirmCleanup } from "@/lib/notifications/cleanup";
import type { NextRequest } from "next/server";
import { botAuthorized, noStore, unauthorized } from "@/lib/giveaways/internal";
import { claimReceipt, notificationPage, queue, receipt, resolutionReceipt } from "@/lib/notifications/service";
import { claimApplicationFromDiscord } from "@/lib/applications/claim";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (!botAuthorized(request)) return unauthorized();
  try {
    const body = await request.json();
    switch (body.operation) {
      case "QUEUE_PAGE":
        if (body.after != null && (typeof body.after !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(body.after))) return noStore({ error: "Некорректная страница." }, 400);
        if (body.cleanupAfter != null && (typeof body.cleanupAfter !== "string" || !/^[cm]_[a-zA-Z0-9_-]{1,64}$/.test(body.cleanupAfter))) return noStore({error:"Invalid cursor"},400);
        return noStore({...await notificationPage(body.after ?? null), ...await cleanupPage(body.cleanupAfter ?? null)});
      case "CLEANUP_FOREIGN_CARD": return noStore(await confirmCleanup(body.key, "FOREIGN_GUILD"));
      case "CLEANUP_ACK": return noStore(await confirmCleanup(body.key));
      case "QUEUE": return noStore(await queue());
      case "RECEIPT": return noStore(await receipt(body));
      case "RESOLUTION_RECEIPT": return noStore(await resolutionReceipt(body));
      case "CLAIM_RECEIPT": return noStore(await claimReceipt(body));
      case "CLAIM": return noStore(await claimApplicationFromDiscord(String(body.eventId), String(body.discordId)));
      default: return noStore({ error: "Неизвестная операция." }, 400);
    }
  } catch { return noStore({ error: "Не удалось выполнить операцию с уведомлением." }, 400); }
}
