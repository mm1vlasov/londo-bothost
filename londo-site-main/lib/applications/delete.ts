"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { canAccessAdminPanel } from "@/lib/permissions/rbac";

export async function deleteApplication(kind: "join" | "vacation" | "promotion", id: string, version: string, tab?: string) {
  const user = await getCurrentUser();
  if (!user || !canAccessAdminPanel(user.effectiveAccess) || !user.pinVerified) return "Недостаточно прав.";
  if (!["join", "vacation", "promotion"].includes(kind) || typeof id !== "string" || !id || typeof version !== "string") return "Некорректная заявка.";
  const family = "MEMPHIS" as const;
  const targetType = {join:"FamilyApplication", vacation:"AfkApplication", promotion:"PromotionApplication"}[kind];
  if (kind === "join" && !Number.isFinite(Date.parse(version))) return "Некорректная дата заявки.";
  const promotionStatuses = ["PENDING","APPROVED","REJECTED","CANCELLED"] as const;
  const vacationStatuses = ["PENDING","REJECTED","CANCELLED"] as const;
  const deleted = await prisma.$transaction(async tx => {
    const where = { id, family };
    const channels = kind === "join" ? await tx.familyApplication.findUnique({
      where, select:{discordUserId:true,discordTextChannelId:true,discordVoiceChannelId:true}
    }) : null;
    const result = kind === "join"
      ? await tx.familyApplication.deleteMany({ where: { ...where, updatedAt: new Date(version), operationLock: null } })
      : kind === "promotion"
        ? await tx.promotionApplication.deleteMany({ where: { ...where, status: { in: promotionStatuses.filter(s=>s===version) } } })
        : await tx.afkApplication.deleteMany({ where: { ...where, status: { in: vacationStatuses.filter(s=>s===version) }, session: null } });
    if (!result.count) return false;
    await tx.auditLog.create({data:{actorId:user.id,action:"APPLICATION_DELETED",targetType,targetId:id,metadata:{family,kind,...(channels && {
      cleanup:channels.discordTextChannelId || channels.discordVoiceChannelId ? "pending" : "done",
      user:channels.discordUserId,text:channels.discordTextChannelId,voice:channels.discordVoiceChannelId
    })}}});
    return true;
  });
  if (!deleted) return "Заявка изменилась или уже обрабатывается. Обновите страницу.";
  const path = {join:"/applications/memphis", vacation:"/memphis/afk", promotion:"/memphis/promotions"}[kind];
  revalidatePath(path);
  if (kind === "join" && (tab === "new" || tab === "call" || tab === "history")) redirect(path + "?tab=" + tab);
  redirect(path);
}
