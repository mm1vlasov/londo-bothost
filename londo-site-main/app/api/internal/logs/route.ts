import { botToSiteSecret } from "@/lib/env/internal";
import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { recordBotLogs } from "@/lib/logs/store";
import { prisma } from "@/lib/db/prisma";
import { LogEventInputError, parseBotLogEvent } from "@/lib/logs/validation";

function authorized(request: NextRequest): boolean {
  const expected = botToSiteSecret();
  const value = request.headers.get("x-londo-bot-secret") ?? request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!expected || !value) return false;
  const expectedBuffer = Buffer.from(expected);
  const valueBuffer = Buffer.from(value);
  return expectedBuffer.length === valueBuffer.length && timingSafeEqual(expectedBuffer, valueBuffer);
}

export async function POST(request: NextRequest) {
  if (!botToSiteSecret()) return NextResponse.json({ error: "Log intake is not configured." }, { status: 503 });
  if (!authorized(request)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const chunks: Uint8Array[] = [];
  const reader = request.body?.getReader();
  if (!reader) return NextResponse.json({ error: "Missing request body." }, { status: 400 });
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 160 * 1024) { await reader.cancel(); return NextResponse.json({ error: "Payload is too large." }, { status: 413 }); }
    chunks.push(value);
  }
  const body = Buffer.concat(chunks).toString("utf8");
  let payload: unknown;
  try { payload = JSON.parse(body); } catch { return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 }); }
  try {
    if (payload && typeof payload === "object" && "events" in payload) {
      if (!Array.isArray(payload.events) || !payload.events.length || payload.events.length > 25) {
        return NextResponse.json({ error: "Expected 1 to 25 events." }, { status: 400 });
      }
      const valid = [];
      const results = [];
      for (const entry of payload.events) {
        try {
          const input = parseBotLogEvent(entry);
          valid.push(input);
          results.push({ sourceEventId: input.sourceEventId, accepted: true });
        } catch (error) {
          if (!(error instanceof LogEventInputError)) throw error;
          results.push({ sourceEventId: typeof entry?.sourceEventId === "string" ? entry.sourceEventId : null, accepted: false });
        }
      }
      await recordBotLogs(valid);
      return NextResponse.json({ results }, { status: 201 });
    }
    if (body.length > 32_768) return NextResponse.json({ error: "Payload is too large." }, { status: 413 });
    const input = parseBotLogEvent(payload);
    await recordBotLogs([input]);
    const event = await prisma.logEvent.findUniqueOrThrow({
      where: { source_sourceEventId: { source: "LONDO_BOT", sourceEventId: input.sourceEventId } }, select: { id: true },
    });
    return NextResponse.json({ id: event.id, accepted: true }, { status: 201 });
  } catch (error) {
    if (error instanceof LogEventInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ error: "Unable to record log event." }, { status: 503 });
  }
}
