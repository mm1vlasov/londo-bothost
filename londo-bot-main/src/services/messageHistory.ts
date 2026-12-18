import { createHash } from "node:crypto";
import { PermissionFlagsBits, type Message, type TextBasedChannel } from "discord.js";
import { logWarning } from "../utils/logger.js";

export function discordErrorCode(error: unknown, code: number): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

export function panelNonce(panel: string, channelId: string): string {
  return createHash("sha256").update(panel + ":" + channelId).digest("hex").slice(0, 24);
}

async function searchHistory(channel: TextBasedChannel, authorId: string, since: number,
  matches: (message: Message) => boolean): Promise<Message | null> {
  let before: string | undefined;
  for (;;) {
    const page = await channel.messages.fetch({ limit: 100, before, cache: false });
    const match = page.find(message => message.author.id === authorId && matches(message));
    if (match) return match;
    if (page.size < 100) return null;
    const oldest = page.last();
    if (!oldest || oldest.id === before) throw new Error("Discord history cursor did not advance.");
    if (oldest.createdTimestamp < since) return null;
    before = oldest.id;
  }
}

/** Paginate to the start of the event so a lost receipt can be recovered after a restart. */
export async function findBotMessage(channel: TextBasedChannel, authorId: string, since: number,
  matches: (message: Message) => boolean): Promise<string | null> {
  return (await searchHistory(channel, authorId, since, matches))?.id ?? null;
}

/** Only an authoritative Unknown Message permits treating a saved ID as deleted. */
export async function findPanelMessage(channel: TextBasedChannel, authorId: string,
  messageIds: readonly (string | null)[], matches: (message: Message) => boolean): Promise<Message | null> {
  for (const id of new Set(messageIds)) {
    if (!id) continue;
    try {
      const message = await channel.messages.fetch({ message: id, force: true, cache: false });
      if (message.author.id === authorId && matches(message)) return message;
    } catch (error) {
      if (!discordErrorCode(error, 10008)) throw error;
    }
  }
  // Discord can return an empty list when the account cannot read the channel history.
  if ("permissionsFor" in channel && !channel.permissionsFor(authorId)?.has(PermissionFlagsBits.ReadMessageHistory)) {
    logWarning("[PANELS] Cannot look up the existing panel without Read Message History.");
    throw new Error("Channel history unavailable.");
  }
  return searchHistory(channel, authorId, 0, matches);
}
