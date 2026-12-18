import type { Message } from "discord.js";

export const LEADERBOARD_FOOTER = "Обновляется автоматически · LONDO";

export function isLeaderboardMessage(message: Pick<Message, "embeds">): boolean {
  return message.embeds?.some(embed => embed.footer?.text === LEADERBOARD_FOOTER || embed.footer?.text === "londo-leaderboard-v1") === true;
}

/** Older stored panel IDs can refer to another message owned by this same bot. */
export function assertNotLeaderboard(message: Pick<Message, "embeds">) {
  if (isLeaderboardMessage(message)) throw new Error("Saved message ID belongs to the leaderboard.");
}
