import { ActionRowBuilder, ApplicationCommandType, ButtonBuilder, ButtonStyle, MessageFlags, type Guild, type Interaction } from "discord.js";
import { applicationSiteUrl } from "./applicationPanel.js";

export const RECRUIT_COMMAND = "famq-apply";
const description = "Подать заявку в семью LONDO";
const idPattern = /^\d{17,20}$/;
type Env = Record<string, string | undefined>;

export function recruitSettings(env: Env) {
  const main = env.DISCORD_MAIN_APPLICATION_ID?.trim();
  const app = env.DISCORD_RECRUIT_APPLICATION_ID?.trim();
  const guild = env.DISCORD_GUILD_ID?.trim();
  const url = applicationSiteUrl(env.PUBLIC_SITE_URL);
  if (!main || !idPattern.test(main) || !app || !idPattern.test(app) || main === app) {
    throw Error("Укажите разные DISCORD_MAIN_APPLICATION_ID и DISCORD_RECRUIT_APPLICATION_ID.");
  }
  if (!guild || !idPattern.test(guild)) throw Error("Проверьте DISCORD_GUILD_ID.");
  if (!url || !url.startsWith("https://")) throw Error("Для кнопки Discord нужен публичный HTTPS-адрес PUBLIC_SITE_URL.");
  return { app, guild, url };
}

export async function registerRecruitEntry(guild: Guild, config: ReturnType<typeof recruitSettings>) {
  if (guild.id !== config.guild || guild.client.user.id !== config.app) throw Error("Неверный сервер или приложение рекрутинга.");
  const commands = await guild.commands.fetch();
  const current = commands.find(command => command.type === ApplicationCommandType.ChatInput && command.name === RECRUIT_COMMAND);
  if (current) {
    if (current.description !== description || current.options.length) throw Error("Имя /famq-apply уже занято другой командой этого приложения.");
    return;
  }
  await guild.commands.create({ type: ApplicationCommandType.ChatInput, name: RECRUIT_COMMAND, description });
}

export async function handleRecruitEntry(interaction: Interaction, config: ReturnType<typeof recruitSettings>) {
  if (interaction.applicationId !== config.app || interaction.guildId !== config.guild ||
      !interaction.isChatInputCommand() || interaction.commandName !== RECRUIT_COMMAND) return false;
  const button = new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Заполнить заявку").setURL(config.url);
  await interaction.reply({ flags: MessageFlags.Ephemeral, content: "Войди на сайт через Discord, чтобы заполнить заявку в семью Londo на сервере Memphis.",
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(button)], allowedMentions: { parse: [] } });
  return true;
}
