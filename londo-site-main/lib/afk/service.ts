import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { afkBot, notifyAfk, type AfkNotification } from "./bot";
import { afkEnd, afkReason } from "./validation";
type Tx=Prisma.TransactionClient;
type Dependencies={db:typeof prisma;bot:typeof afkBot;notify?:typeof notifyAfk};
type ActiveFamily="MEMPHIS";
const defaults:Dependencies={db:prisma,bot:afkBot,notify:notifyAfk};
async function lock(tx:Tx,user:string){await tx.$queryRawUnsafe('SELECT discord_user_id FROM discord_identities WHERE discord_user_id = $1 FOR UPDATE',user);}
async function member(tx:Tx,user:string,family:ActiveFamily){const row=await tx.familyMembership.findUnique({where:{discordUserId_family:{discordUserId:user,family}}});if(!row?.active)throw Error("WRONG_FAMILY");}
async function audit(tx:Tx,action:string,id:string,metadata:Prisma.InputJsonObject={}){await tx.auditLog.create({data:{action,targetType:"AfkApplication",targetId:id,metadata}});}
async function sendAfkNotification(d:Dependencies,event:AfkNotification){if(!d.notify)return;try{await d.notify(event);}catch{/* A closed DM must not roll back a successful AFK operation. */}}
export async function submitAfk(user:string,family:ActiveFamily,reason:unknown,duration:unknown,requestKey:string,d=defaults){const now=new Date(),policy=await d.db.familyNotificationSettings.findUnique({where:{family}}),end=afkEnd(duration,now,policy?.vacationMaxHours??168),text=afkReason(reason);return d.db.$transaction(async tx=>{await lock(tx,user);await member(tx,user,family);const retry=await tx.afkApplication.findUnique({where:{requestKey}});if(retry){if(retry.discordUserId!==user||retry.family!==family)throw Error("INVALID_STATE");return retry;}const existing=await tx.afkApplication.findFirst({where:{discordUserId:user,family,status:{in:["PENDING","APPROVING","APPROVED"]}}});if(existing)throw Error(existing.status==="PENDING"?"DUPLICATE_PENDING":"ALREADY_AFK");const app=await tx.afkApplication.create({data:{requestKey,discordUserId:user,family,reason:text,requestedStartAt:now,requestedEndAt:end}});await audit(tx,"AFK_APPLICATION_CREATED",app.id,{family,discordUserId:user});return app;});}
export async function reviewAfk(id:string,family:ActiveFamily,reviewer:string,operation:"approve"|"reject",reason:unknown,d=defaults){const identity=await d.db.afkApplication.findUniqueOrThrow({where:{id,family}});const check=operation==="approve" && identity.status==="PENDING"
  ? await d.bot<{code:string;roleId:string}>("check",{discordUserId:identity.discordUserId,family}).catch(()=>null)
  : null;
 let shouldNotifyApproval=false;const app=await d.db.$transaction(async tx=>{await lock(tx,identity.discordUserId);const app=await tx.afkApplication.findUniqueOrThrow({where:{id,family}});if(operation==="approve"&&["APPROVING","APPROVED"].includes(app.status))return app;if(app.status!=="PENDING")throw Error("INVALID_STATE");if(operation==="reject"){const updated=await tx.afkApplication.update({where:{id},data:{status:"REJECTED",reviewedAt:new Date(),reviewedByDiscordId:reviewer,rejectionReason:afkReason(reason)}});await audit(tx,"AFK_APPLICATION_REJECTED",id,{family,reviewer});return updated;}shouldNotifyApproval=true;await member(tx,app.discordUserId,family);if(app.requestedEndAt<=new Date())throw Error("EXPIRED");const active=await tx.afkSession.findFirst({where:{discordUserId:app.discordUserId,family,status:{in:["GRANTING","ACTIVE","ENDING"]}}});if(active)throw Error("ALREADY_AFK");if(!check)throw Error("BOT_UNAVAILABLE");if(check.code!=="OK"||!check.roleId)throw Error(check.code==="OK"?"ROLE_UNAVAILABLE":check.code);await tx.afkSession.upsert({where:{applicationId:id},create:{applicationId:id,discordUserId:app.discordUserId,family,discordRoleId:check.roleId,endAt:app.requestedEndAt},update:{status:"GRANTING",discordRoleId:check.roleId,endAt:app.requestedEndAt,lastError:null,endedAt:null}});return tx.afkApplication.update({where:{id},data:{status:"APPROVING",reviewedByDiscordId:reviewer,reviewedAt:new Date(),rejectionReason:null}});},{timeout:20000});if(operation==="reject"){await sendAfkNotification(d,{type:"REJECTED",discordUserId:app.discordUserId,family,requestedStartAt:app.requestedStartAt.toISOString(),requestedEndAt:app.requestedEndAt.toISOString(),reviewerId:reviewer,reason:app.rejectionReason});}else{await reconcileAfk(app.discordUserId,d);const approved=await d.db.afkApplication.findUniqueOrThrow({where:{id}});if(shouldNotifyApproval&&approved.status==="APPROVED"){await sendAfkNotification(d,{type:"APPROVED",discordUserId:approved.discordUserId,family,requestedStartAt:approved.requestedStartAt.toISOString(),requestedEndAt:approved.requestedEndAt.toISOString(),startedAt:approved.approvedAt?.toISOString(),reviewerId:approved.reviewedByDiscordId});}return approved;}return app;}

export async function endAfk(user:string,family:ActiveFamily,actor:string|null=null,d=defaults,applicationId?:string){await d.db.$transaction(async tx=>{await lock(tx,user);const session=await tx.afkSession.findFirst({where:{discordUserId:user,family,...(applicationId?{applicationId}:{}),status:{in:["ACTIVE","GRANTING","ENDING"]}}});if(!session)return;await tx.afkSession.update({where:{id:session.id},data:{status:"ENDING",endReason:actor?"STAFF":"USER",endedByDiscordId:actor||user}});});await reconcileAfk(user,d);}

const pendingStates = ["ACTIVE", "GRANTING", "ENDING", "FAILED"] as const;
const syncLeaseMs = 60_000;
const sessionRows = (tx: Tx, user: string) => tx.afkSession.findMany({
  where: { discordUserId: user, family: "MEMPHIS", status: { in: [...pendingStates] } },
  include: { application: true }, orderBy: { id: "asc" },
});
type Rows = Awaited<ReturnType<typeof sessionRows>>;
function roleIntent(rows: Rows) {
  return JSON.stringify(rows.map(row => [row.id, row.status, row.discordRoleId, row.endReason, row.endAt.getTime()]));
}
async function prepareSync(tx: Tx, user: string, token: string) {
  await lock(tx, user);
  const now = new Date();
  const lease = await tx.discordIdentity.updateMany({
    where: { discordUserId: user, OR: [{ afkSyncToken: null }, { afkSyncUntil: { lte: now } }] },
    data: { afkSyncToken: token, afkSyncUntil: new Date(now.getTime() + syncLeaseMs) },
  });
  if (!lease.count) return null;
  await tx.afkSession.updateMany({ where: { discordUserId: user, family: "MEMPHIS", status: { in: ["ACTIVE","GRANTING"] }, endAt: { lte: now } },
    data: { status: "ENDING", endReason: "EXPIRED" } });
  const membership = await tx.familyMembership.findUnique({ where: { discordUserId_family: { discordUserId: user, family: "MEMPHIS" } } });
  if (!membership?.active) await tx.afkSession.updateMany({
    where: { discordUserId: user, family: "MEMPHIS", status: { in: ["GRANTING","ACTIVE"] } },
    data: { status: "ENDING", endReason: "MEMBERSHIP_REMOVED" },
  });
  const rows = await sessionRows(tx, user);
  if (!rows.length) await releaseLease(tx, user, token);
  return rows;
}
function releaseLease(tx: Tx, user: string, token: string) {
  return tx.discordIdentity.updateMany({ where: { discordUserId: user, afkSyncToken: token },
    data: { afkSyncToken: null, afkSyncUntil: null } });
}
async function recordSync(tx: Tx, rows: Rows, code: string, desired: string[]) {
  const now = new Date();
  const notifications: AfkNotification[] = [];
  for (const row of rows) {
    const id = row.applicationId;
    if (code === "GRANT_FAILED") {
      if (row.status !== "GRANTING") continue;
      await tx.afkSession.update({ where: { id: row.id }, data: { status: "FAILED", lastError: "Не удалось выдать роль." } });
      await tx.afkApplication.update({ where: { id }, data: { status: "PENDING" } });
      await audit(tx, "AFK_ROLE_GRANT_FAILED", id, { family: row.family });
    } else if (row.status === "FAILED") {
      await tx.afkSession.update({ where: { id: row.id }, data: { status: "ENDED", endedAt: now, endReason: "GRANT_FAILED" } });
    } else if (row.status === "GRANTING") {
      await tx.afkSession.update({ where: { id: row.id }, data: { status: "ACTIVE", startAt: now, lastError: null } });
      await tx.afkApplication.update({ where: { id }, data: { status: "APPROVED", approvedAt: now } });
      for (const event of ["AFK_APPLICATION_APPROVED","AFK_STARTED","AFK_ROLE_GRANTED"]) {
        await audit(tx, event, id, { family: row.family, reviewer: row.application.reviewedByDiscordId });
      }
    } else if (row.status === "ENDING") {
      await tx.afkSession.update({ where: { id: row.id }, data: { status: "ENDED", endedAt: now, lastError: null } });
      await tx.afkApplication.update({ where: { id }, data: { status: row.application.approvedAt ? "ENDED" : "CANCELLED", endedAt: now } });
      await audit(tx, row.endReason === "EXPIRED" ? "AFK_ENDED" : "AFK_ENDED_EARLY", id, { family: row.family, reason: row.endReason, actor: row.endedByDiscordId });
      if (!desired.includes(row.discordRoleId)) await audit(tx, "AFK_ROLE_REMOVED", id, { family: row.family });
      if (row.application.approvedAt) notifications.push({
        type: row.endReason === "EXPIRED" ? "ENDED" : "ENDED_EARLY", discordUserId: row.discordUserId, family: "MEMPHIS",
        requestedStartAt: row.application.requestedStartAt.toISOString(), requestedEndAt: row.application.requestedEndAt.toISOString(),
        startedAt: row.startAt?.toISOString(), endedAt: now.toISOString(), endedById: row.endedByDiscordId,
      });
    }
  }
  return notifications;
}

/** The lease survives a worker restart. All external operations happen between committed transactions. */
export async function reconcileAfk(user: string, d = defaults): Promise<void> {
  const token = randomUUID();
  try {
    const rows = await d.db.$transaction(tx => prepareSync(tx, user, token));
    if (!rows?.length) return;
    const desired = [...new Set(rows.filter(r => r.status === "ACTIVE" || r.status === "GRANTING").map(r => r.discordRoleId))];
    const known = [...new Set(rows.map(r => r.discordRoleId))];
    const grants = rows.filter(r => r.status === "GRANTING").map(r => ({ family: r.family, roleId: r.discordRoleId }));
    const { code } = await d.bot<{code:string}>("sync", { discordUserId: user, desired, known, grants });
    if (code !== "OK" && code !== "GRANT_FAILED") throw Error("BOT_UNAVAILABLE");
    const result = await d.db.$transaction(async tx => {
      await lock(tx, user);
      if (!(await releaseLease(tx, user, token)).count) return [];
      if (roleIntent(await sessionRows(tx, user)) !== roleIntent(rows)) return null;
      if (rows.some(r => (r.status === "GRANTING" || r.status === "ACTIVE") && r.endAt <= new Date())) return null;
      if (grants.length && !(await tx.familyMembership.findUnique({ where: { discordUserId_family: { discordUserId: user, family: "MEMPHIS" } } }))?.active) return null;
      return recordSync(tx, rows, code, desired);
    });
    if (!result) return reconcileAfk(user, d);
    for (const event of result) await sendAfkNotification(d, event);
  } catch {
    await d.db.$transaction(async tx => {
      if (!(await releaseLease(tx, user, token)).count) return;
      await tx.afkSession.updateMany({ where: { discordUserId: user, family: "MEMPHIS", status: { in: ["GRANTING", "ENDING"] } },
        data: { lastError: "Discord недоступен. Операция будет повторена автоматически." } });
    });
  }
}
export async function tickAfk(d=defaults){const rows=await d.db.afkSession.findMany({where:{family:"MEMPHIS",OR:[{status:{in:["GRANTING","ENDING","FAILED"]}},{status:"ACTIVE",endAt:{lte:new Date()}}]},select:{discordUserId:true},distinct:["discordUserId"]});for(const row of rows)await reconcileAfk(row.discordUserId,d);await d.db.afkApplication.updateMany({where:{family:"MEMPHIS",status:"PENDING",requestedEndAt:{lte:new Date()}},data:{status:"CANCELLED",endedAt:new Date()}});}
export function listAfk(family:ActiveFamily,tab:string,search="",status?:string){const statuses=tab==="pending"?["PENDING","APPROVING"]:tab==="active"?["APPROVED"]:["REJECTED","CANCELLED","ENDED"];return prisma.afkApplication.findMany({where:{family,status:{in:statuses.filter(s=>!status||s===status) as Prisma.EnumAfkApplicationStatusFilter["in"]},...(search?{OR:[{discordUserId:{contains:search}},{identity:{displayName:{contains:search,mode:"insensitive"}}},{identity:{gameNickname:{contains:search,mode:"insensitive"}}}]}:{})},include:{identity:true,reviewer:{select:{displayName:true}},session:true},orderBy:{createdAt:"desc"},take:300});}

export async function loadAfkPage(family:ActiveFamily,tab:string,search?:string,status?:string){const applications=await listAfk(family,tab,search,status);return {applications,readAt:Date.now()};}
