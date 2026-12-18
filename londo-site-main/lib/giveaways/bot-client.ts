import "server-only";
import { botBaseUrl, siteToBotSecret } from "@/lib/env/internal";

const TIMEOUT_MS = 8_000;

export class GiveawayBotError extends Error {}

function endpoint(path: string): string {
  const base = botBaseUrl();
  if (!base) throw new GiveawayBotError("Интеграция LONDO Bot не настроена.");
  return new URL(path, base).toString();
}

function secret(): string {
  const value = siteToBotSecret();
  if (!value) throw new GiveawayBotError("Интеграция LONDO Bot не настроена.");
  return value;
}

export async function deleteGiveawayMessage(id: string, giveaway: object): Promise<void> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(endpoint(`/internal/giveaways/${id}/delete`), {
      method: "POST",
      headers: { "content-type": "application/json", "x-londo-bot-secret": secret() },
      body: JSON.stringify({ giveaway }), cache: "no-store", signal: controller.signal,
    });
    if (!response.ok) throw new GiveawayBotError("Discord не подтвердил удаление.");
  } finally { clearTimeout(timeout); }
}
