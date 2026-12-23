import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, ComponentType, ContainerBuilder,
  MessageFlags, TextDisplayBuilder, type Guild,
} from "discord.js";
import { findPanelMessage, panelNonce } from "./messageHistory.js";

const url = "https://testlondo.bothost.tech/roulette";
const title = "### 🎡 Ежедневное колесо Londo";

export function roulettePanel() {
  const panel = new ContainerBuilder().setAccentColor(0xa855f7)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent([
      title,
      "Испытай удачу и получи случайную награду.",
      "",
      "Бесплатное вращение доступно **раз в 24 часа**.",
      "Дополнительное вращение — **25 монет** без ожидания.",
      "Монеты начисляются автоматически. Остальные призы выдаёт администрация.",
    ].join("\n")))
    .addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(url).setEmoji("🎡").setLabel("Открыть рулетку"),
    ));
  return { flags: MessageFlags.IsComponentsV2 as const, components: [panel], allowedMentions: { parse: [] as [] } };
}

export async function ensureRoulettePanel(guild: Guild, value?: string) {
  const id = value?.trim();
  if (!id) return;
  if (!/^\d{17,20}$/.test(id)) throw Error("ROULETTE_MESSAGE must be a Discord channel ID");
  const channel = await guild.channels.fetch(id);
  if (channel?.type !== ChannelType.GuildText) throw Error("ROULETTE_MESSAGE requires a text channel");
  const existing = await findPanelMessage(channel, guild.client.user.id, [], message =>
    message.components.some(component => component.type === ComponentType.Container &&
      component.components.some(item => item.type === ComponentType.TextDisplay && item.content.startsWith(title)) &&
      component.components.some(item => item.type === ComponentType.ActionRow &&
        item.components.some(button => button.type === ComponentType.Button && button.url === url))));
  const payload = roulettePanel();
  if (existing) await existing.edit(payload);
  else await channel.send({ ...payload, nonce: panelNonce("roulette", id), enforceNonce: true });
}
