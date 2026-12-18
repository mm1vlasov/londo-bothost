import { NextResponse, type NextRequest } from "next/server";
import {
  currentInteractionHeaders,
  handleDiscordApplicationInteraction,
  isValidDiscordInteraction,
} from "@/lib/discord/application-form";

export async function POST(request: NextRequest): Promise<Response> {
  const signature = request.headers.get("x-signature-ed25519");
  const timestamp = request.headers.get("x-signature-timestamp");

  if (!currentInteractionHeaders(signature, timestamp)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const reader = request.body?.getReader();
  if (!reader) return NextResponse.json({ error: "Invalid interaction." }, { status: 400 });
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 256 * 1024) { await reader.cancel(); return NextResponse.json({ error: "Interaction too large." }, { status: 413 }); }
    chunks.push(value);
  }
  const rawBody = Buffer.concat(chunks).toString("utf8");
  if (!isValidDiscordInteraction(rawBody, signature, timestamp)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    return await handleDiscordApplicationInteraction(JSON.parse(rawBody));
  } catch {
    return NextResponse.json({ error: "Invalid interaction." }, { status: 400 });
  }
}
