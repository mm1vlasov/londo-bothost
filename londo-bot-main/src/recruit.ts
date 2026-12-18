import { Client, Events, GatewayIntentBits } from "discord.js";
import { config as loadEnv } from "dotenv";
import { handleRecruitEntry, recruitSettings, registerRecruitEntry } from "./services/recruitEntry.js";

loadEnv({ path: process.env.LONDO_ENV_FILE ?? ".testingenv" });
const settings = recruitSettings(process.env);
const token = process.env.DISCORD_RECRUIT_BOT_TOKEN?.trim();
if (!token) throw Error("Укажите DISCORD_RECRUIT_BOT_TOKEN.");
const client = new Client({ intents: [GatewayIntentBits.Guilds] });
let active = false;
client.once(Events.ClientReady, async ready => {
  try {
    if (ready.user.id !== settings.app) throw Error("Токен принадлежит другому приложению.");
    const guild = await ready.guilds.fetch(settings.guild);
    await registerRecruitEntry(guild, settings);
    active = true;
    console.info(`[Recruit] /famq-apply готова. Application ID ${ready.user.id}, Guild ID ${guild.id}.`);
  } catch (error) {
    console.error("[Recruit] Проверьте Application ID, установку в выбранный сервер и права на команды.", error instanceof Error ? error.name : "");
    process.exitCode = 1;
    await client.destroy();
  }
});
client.on(Events.InteractionCreate, interaction => {
  if (!active) return;
  void handleRecruitEntry(interaction, settings).catch(() => console.warn("[Recruit] Discord не подтвердил ответ на команду."));
});
for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => { void client.destroy(); });
await client.login(token);
