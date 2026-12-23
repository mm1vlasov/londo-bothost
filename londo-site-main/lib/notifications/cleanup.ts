import { prisma } from "@/lib/db/prisma";
import { Prisma } from "@prisma/client";

type Job = {key:string; id:string; user:string; text:string|null; voice:string|null; channel:string|null; message:string|null};

// The deletion audit record doubles as a durable outbox. Match late card receipts separately.
export async function cleanupPage(after: string | null) {
  const jobs = await prisma.$queryRaw<Job[]>`
    WITH jobs AS (
      SELECT 'c_' || d.id AS key, d.target_id AS id, d.metadata->>'user' AS "user",
        d.metadata->>'text' AS text, d.metadata->>'voice' AS voice, NULL::text AS channel, NULL::text AS message
      FROM audit_logs d WHERE d.action='APPLICATION_DELETED' AND d.metadata->>'cleanup'='pending'
      UNION ALL
      SELECT 'm_' || a.id, d.target_id, d.metadata->>'user', NULL,NULL,r."channelId",r."messageId"
      FROM audit_logs d JOIN audit_logs a ON a.target_id=d.target_id AND a.action='APPLICATION_CREATED'
      JOIN application_notification_receipts r ON r."eventId"=a.id AND r.family='MEMPHIS'
      WHERE d.action='APPLICATION_DELETED' AND d.metadata->>'cleanup' IN ('pending','done')
        AND r.resolved_state IS DISTINCT FROM 'DELETED'
        AND r.resolved_state IS DISTINCT FROM 'FOREIGN_GUILD'
    ) SELECT * FROM jobs WHERE key > ${after ?? ""} ORDER BY key LIMIT 11`;
  return {cleanup:jobs.slice(0,10),cleanupCursor:jobs.length>10?jobs[9].key:null};
}

export async function confirmCleanup(key:unknown, outcome: "DELETED" | "FOREIGN_GUILD" = "DELETED") {
  if(typeof key!=="string" || !/^[cm]_[a-zA-Z0-9_-]{1,64}$/.test(key)) throw Error("Invalid cleanup key");
  if (outcome === "FOREIGN_GUILD" && !key.startsWith("m_")) throw Error("Expected card cleanup key");
  const id=key.slice(2);
  if(key.startsWith("c_")) {
    await prisma.$executeRaw(Prisma.sql`UPDATE audit_logs SET metadata=jsonb_set(metadata,'{cleanup}','"done"'::jsonb)
      WHERE id=${id} AND action='APPLICATION_DELETED' AND metadata->>'cleanup'='pending'`);
  } else {
    await prisma.$executeRaw`UPDATE application_notification_receipts r SET resolved_state=${outcome}
      FROM audit_logs a JOIN audit_logs d ON d.target_id=a.target_id AND d.action='APPLICATION_DELETED'
      WHERE r.resolved_state IS DISTINCT FROM 'DELETED' AND a.action='APPLICATION_CREATED' AND a.id=${id} AND r."eventId"=a.id AND r.family='MEMPHIS'
      AND d.metadata->>'cleanup' IN ('pending','done')`;
  }
  return {ok:true};
}
