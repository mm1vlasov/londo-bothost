import assert from "node:assert/strict";
import test from "node:test";
import { Collection, ComponentType, MessageFlags, type ChatInputCommandInteraction } from "discord.js";
import { createGuidePanel, publishGuide } from "./guide.js";

const config = {
  applicationChannelId: "111111111111111111", channelId: "222222222222222222",
  channels: { guestChat: null, navigation: "333333333333333333", news: null, videos: null, voiceGuest: null },
  messageId: null, ownerName: "SENTICEE",
  urls: { registration: "https://example.test/register", telegram: "https://example.test/telegram" },
};

function interaction(admin: boolean, channel: unknown, replies: Array<{ content: string }>): ChatInputCommandInteraction {
  return {
    client: { user: { id: "bot" } },
    guild: { channels: { fetch: async () => channel } },
    memberPermissions: { has: () => admin },
    deferReply: async () => undefined,
    editReply: async (content: string) => { replies.push({ content }); },
    reply: async (payload: { content: string }) => { replies.push(payload); },
  } as unknown as ChatInputCommandInteraction;
}

function componentsJson(panel: ReturnType<typeof createGuidePanel>) {
  return panel.components[0]?.toJSON();
}

test("guide panel is one Components V2 container with sections, accessories, media, and footer marker", () => {
  const panel = createGuidePanel(config, { logo: true, promo: true });
  const container = componentsJson(panel);
  const components = container?.components ?? [];
  const header = components[0];
  const usefulSections = components.filter((component) => component.type === ComponentType.Section).slice(1);

  assert.equal(panel.flags, MessageFlags.IsComponentsV2);
  assert.deepEqual(panel.embeds, []);
  assert.equal(panel.components.length, 1);
  assert.equal(container?.type, ComponentType.Container);
  assert.equal(container?.accent_color, undefined);
  assert.match(JSON.stringify(header), /## Путеводитель по серверу LONDO/);
  assert.equal(header?.type, ComponentType.Section);
  assert.match(JSON.stringify(header), /Путеводитель по серверу LONDO/);
  assert.match(JSON.stringify(header), /londo-guide-logo\.png/);
  assert.equal(components.filter((component) => component.type === ComponentType.Separator).length, 2);
  assert.match(JSON.stringify(components), /<#333333333333333333>/);
  assert.match(JSON.stringify(components), /<#111111111111111111>/);
  assert.equal(usefulSections.length, 3);
  assert.match(JSON.stringify(usefulSections[0]), /Подать заявку/);
  assert.match(JSON.stringify(usefulSections[1]), /Регистрация/);
  assert.doesNotMatch(JSON.stringify(components), /Памятка|законодательной базе/i);
  assert.ok(JSON.stringify(usefulSections[0]).includes("https://testlondo.bothost.tech/"));
  assert.match(JSON.stringify(usefulSections[2]), /Telegram/);
  assert.match(JSON.stringify(usefulSections[2]), /https:\/\/t\.me\/londofam/);
  assert.doesNotMatch(JSON.stringify(usefulSections[2]), /SENTICEE/);
  assert.equal(components.filter((component) => component.type === ComponentType.MediaGallery).length, 1);
  assert.match(JSON.stringify(components), /londo-promo\.png/);
  assert.match(JSON.stringify(components), /-# LONDO BOT/);
  assert.equal(panel.files.length, 2);
  assert.equal(components.filter((component) => component.type === ComponentType.ActionRow).length, 0);
});

test("guide keeps the family Telegram link while omitting other optional links and media", () => {
  const panel = createGuidePanel({
    ...config,
    applicationChannelId: null,
    channels: { guestChat: null, navigation: null, news: null, videos: null, voiceGuest: null },
    urls: { registration: null, telegram: null },
  }, { logo: false, promo: false });
  const container = componentsJson(panel);

  assert.equal(panel.files.length, 0);
  assert.equal(container?.components.filter((component) => component.type === ComponentType.MediaGallery).length, 0);
  assert.match(JSON.stringify(container), /https:\/\/t\.me\/londofam/);
  assert.doesNotMatch(JSON.stringify(container), /example\.test/);
  assert.match(JSON.stringify(container), /Разделы пока не настроены/);
});

test("setup-guide creates once, then edits its marked Components V2 message", async () => {
  let created = 0;
  let edited = 0;
  const replies: Array<{ content: string }> = [];
  const message = {
    id: "guide", author: { id: "bot" }, embeds: [], components: [{ content: "LONDO BOT Путеводитель по серверу LONDO" }],
    edit: async () => { edited += 1; },
  };
  const channel = {
    isSendable: () => true, isTextBased: () => true,
    messages: { fetch: async () => new Collection(created ? [[message.id, message]] : []) },
    send: async () => { created += 1; return { id: "new-guide" }; },
  };
  const request = interaction(true, channel, replies);

  await publishGuide(request, config, { logo: false, promo: false });
  await publishGuide(request, config, { logo: false, promo: false });

  assert.equal(created, 1);
  assert.equal(edited, 1);
  assert.match(replies[0]?.content ?? "", /опубликована/);
});

test("setup-guide replaces a legacy embed only when Components V2 conversion is rejected", async () => {
  let created = 0;
  let deleted = 0;
  const replies: Array<{ content: string }> = [];
  const legacy = {
    author: { id: "bot" },
    id: "legacy", embeds: [{ footer: { text: "LONDO BOT" }, title: "Путеводитель по серверу LONDO" }], components: [],
    edit: async () => { throw Object.assign(new Error("CannotConvertLegacyMessage"), { code: 50035 }); },
    delete: async () => { deleted += 1; },
  };
  const channel = {
    isSendable: () => true, isTextBased: () => true,
    messages: { fetch: async () => new Collection([[legacy.id, legacy]]) },
    send: async () => { created += 1; return { id: "replacement" }; },
  };

  await publishGuide(interaction(true, channel, replies), config, { logo: false, promo: false });

  assert.equal(deleted, 1);
  assert.equal(created, 1);
});

test("setup-guide denies non-admins, missing channels, and recreates deleted configured messages", async () => {
  const replies: Array<{ content: string }> = [];
  await publishGuide(interaction(false, null, replies), config, { logo: false, promo: false });
  await publishGuide(interaction(true, null, replies), { ...config, channelId: null }, { logo: false, promo: false });

  let created = 0;
  const channel = {
    isSendable: () => true, isTextBased: () => true,
    messages: { fetch: async (options: { message?: string }) => { if (options.message) throw Object.assign(new Error("Unknown Message"), { code: 10008 }); return new Collection(); } },
    send: async () => { created += 1; return { id: "replacement" }; },
  };
  await publishGuide(interaction(true, channel, replies), { ...config, messageId: "444444444444444444" }, { logo: false, promo: false });

  assert.match(replies[0]?.content ?? "", /только администраторам/);
  assert.match(replies[1]?.content ?? "", /не настроен/);
  assert.equal(created, 1);
});

test("a guide pointing at the leaderboard recovers its own guide and leaves the leaderboard alone", async () => {
  let boardWrites = 0, guideEdits = 0;
  const board = { id: "board", author: { id: "bot" }, embeds: [{ footer: { text: "Обновляется автоматически · LONDO" } }], components: [],
    edit: async () => { boardWrites++; }, delete: async () => { boardWrites++; } };
  const guide = { id: "guide", author: { id: "bot" }, embeds: [], components: [{ content: "LONDO BOT Путеводитель по серверу LONDO" }],
    edit: async () => { guideEdits++; } };
  const replies: Array<{ content: string }> = [];
  const channel = { isSendable: () => true, isTextBased: () => true,
    messages: { fetch: async (options: { message?: string }) => options.message ? board : new Collection([[guide.id, guide]]) },
    send: async () => assert.fail("guide already exists") };
  await publishGuide(interaction(true, channel, replies), { ...config, messageId: board.id }, { logo: false, promo: false });
  assert.match(replies[0].content, /опубликована/);
  assert.equal(boardWrites, 0); assert.equal(guideEdits, 1);
});

test("temporary edit or replacement send failure preserves the legacy guide", async () => {
  const replies: Array<{ content: string }> = [];
  let deletes = 0, sends = 0, editCode = 50013;
  const legacy = { id: "old", author: { id: "bot" }, embeds: [{ title: "Путеводитель по серверу LONDO", footer: { text: "LONDO BOT" } }], components: [],
    edit: async () => { throw Object.assign(new Error("edit"), { code: editCode }); }, delete: async () => { deletes++; } };
  const channel = { id: "guide-channel", isSendable: () => true, isTextBased: () => true,
    messages: { fetch: async (options: { message?: string }) => options.message ? legacy : new Collection([[legacy.id, legacy]]) },
    send: async () => { sends++; throw Error("network"); } };
  await publishGuide(interaction(true, channel, replies), { ...config, messageId: legacy.id }, { logo: false, promo: false });
  assert.equal(sends, 0);
  editCode = 50035;
  await publishGuide(interaction(true, channel, replies), { ...config, messageId: legacy.id }, { logo: false, promo: false });
  assert.equal(sends, 1); assert.equal(deletes, 0); assert.ok(replies.every(r => r.content.includes("Не удалось")));
});
