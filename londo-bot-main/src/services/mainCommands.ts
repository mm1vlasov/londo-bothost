import { games } from "./games.js";
import { ApplicationCommandOptionType, ApplicationCommandType, PermissionFlagsBits, type ChatInputApplicationCommandData, type Guild } from "discord.js";

import { logWarning } from "../utils/logger.js";

const userOption = { name: "user", description: "Discord участник", type: ApplicationCommandOptionType.User, required: true } as const;
const commands: ChatInputApplicationCommandData[] = [
  ...games,
  { name: "setup-applications", description: "Опубликовать или обновить панель заявок" },
  { name: "setup-leaderboard", description: "Создать или обновить лидерборд" },
  { name: "test-welcome", description: "Проверить welcome-сообщение" },
  { name: "setup-guide", description: "Опубликовать или обновить guide-панель" },
  { name: "setup-promotions", description: "Обновить панели повышений LONDO" },
  { name: "setup-afk", description: "Опубликовать панель Отпуск" },
  { name: "twitch-add", description: "Добавить Twitch-канал участника", options: [
    userOption, { name: "login", description: "Twitch login или URL", type: ApplicationCommandOptionType.String, required: true },
  ] },
  { name: "twitch-remove", description: "Удалить Twitch-канал участника", options: [userOption] },
  { name: "twitch-list", description: "Показать добавленные Twitch-каналы" },
  { name: "test-stream", description: "Отправить тестовый анонс стрима" },
];

export async function registerMainCommands(guild: Guild): Promise<void> {
  const existing = await guild.commands.fetch();
  for (const command of commands) {
    // Promotions also accepts active site owners who have no Discord Administrator permission.
    const data = { type: ApplicationCommandType.ChatInput as const, options: [], ...command,
      defaultMemberPermissions: command.name === "setup-promotions" || games.includes(command) ? null : PermissionFlagsBits.Administrator };
    const current = existing.find(item => item.type === data.type && item.name === data.name);
    try {
      if (!current) await guild.commands.create(data);
      else if (!current.equals(data, true)) await guild.commands.edit(current.id, data);
    } catch (error) {
      logWarning(`[Discord] Registration of /${command.name} failed: ${error instanceof Error ? error.name : "unknown error"}.`);
    }
  }
}
