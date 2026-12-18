import assert from "node:assert/strict";
import test from "node:test";
import { Collection, type Guild } from "discord.js";
import { GiveawayManager, GiveawaySiteStore, buildGiveawayMessage, selectGiveawayWinners, type GiveawayPayload } from "./giveaways.js";

const roles = { fam: "100000000000000001", memphis: "100000000000000002", phoenix: "100000000000000003" };
const giveaway: GiveawayPayload = {
  createdAt: new Date().toISOString(), description: "Быть участником семьи.", discordChannelId: "100000000000000004", discordMessageId: "100000000000000005", endsAt: new Date(Date.now() + 60_000).toISOString(), endedAt: null, family: "MEMPHIS", id: "giveaway-1", imageUrl: null, mentionRoleId: "FAM", organizerDiscordId: "100000000000000008", participantCount: 3, participants: [], prize: "VIP", requiredRoleId: null, status: "ACTIVE", winnerCount: 2, winners: [],
};

test("giveaway announcement uses a persistent join button and safe role mentions", () => {
  const message = buildGiveawayMessage(giveaway, roles);
  assert.deepEqual(message.allowedMentions.roles, [roles.fam]);
  assert.deepEqual(message.allowedMentions.parse, []);
  const component = message.components[0].toJSON();
  assert.equal((component.components[0] as { custom_id?: string } | undefined)?.custom_id, "giveaway:join:giveaway-1");
});

test("finished giveaway removes the join button and allows only winners to be mentioned", () => {
  const message = buildGiveawayMessage({ ...giveaway, status: "ENDED", winners: [{ discordUserId: "100000000000000006", isRerolled: false, position: 1 }, { discordUserId: "100000000000000007", isRerolled: true, position: 2 }] }, roles);
  assert.equal(message.components.length, 0);
  assert.deepEqual(message.allowedMentions.users, ["100000000000000006"]);
});

test("FAM, NONE, and CUSTOM_ROLE publication modes use only their permitted role mentions", () => {
  assert.deepEqual(buildGiveawayMessage({ ...giveaway, mentionRoleId: "FAM" }, roles).allowedMentions.roles, [roles.fam]);
  assert.deepEqual(buildGiveawayMessage({ ...giveaway, mentionRoleId: null }, roles).allowedMentions.roles, []);
  assert.deepEqual(buildGiveawayMessage({ ...giveaway, mentionRoleId: "100000000000000099" }, roles).allowedMentions.roles, ["100000000000000099"]);
});

test("active, finished, and cancelled cards retain prize, participant, condition, and status information", () => {
  const active = buildGiveawayMessage(giveaway, roles).embeds[0].toJSON();
  assert.equal(active.title, "РОЗЫГРЫШ: VIP");
  assert.match(active.description ?? "", /Участников: 3/);
  assert.match(active.description ?? "", /Условия участия/);
  assert.doesNotMatch(active.footer?.text ?? "", /<t:/);
  const finished = buildGiveawayMessage({ ...giveaway, status: "ENDED", winners: [{ discordUserId: "100000000000000006", isRerolled: false, position: 1 }] }, roles).embeds[0].toJSON();
  assert.match(finished.description ?? "", /🔴 Завершён/);
  assert.match(finished.description ?? "", /Победители/);
  assert.match(finished.description ?? "", /100000000000000006/);
  const cancelled = buildGiveawayMessage({ ...giveaway, status: "CANCELLED" }, roles).embeds[0].toJSON();
  assert.match(cancelled.description ?? "", /⚫ Отменён/);
});

test("crypto winner selection is unique and handles fewer participants than winners", () => {
  const winners = selectGiveawayWinners(["a", "a", "b"], 4);
  assert.equal(new Set(winners).size, winners.length);
  assert.deepEqual(new Set(winners), new Set(["a", "b"]));
});

test("a new worker recovers the sent announcement after a lost publication receipt", async () => {
  const messages = new Collection<string, { id: string; author: { id: string }; components: { components: { customId: string }[] }[] }>();
  const messageId = "100000000000000009";
  const channel = {
    isTextBased: () => true, isSendable: () => true, permissionsFor: () => ({ has: () => true }),
    messages: { fetch: async () => messages },
    send: async (payload: { nonce: string; enforceNonce: boolean }) => {
      assert.equal(payload.enforceNonce, true);
      assert.equal(payload.nonce.length, 24);
      assert.equal(messages.size, 0, "duplicate announcement");
      messages.set(messageId, { id: messageId, author: { id: "bot" }, components: [{ components: [{ customId: `giveaway:join:${giveaway.id}` }] }] });
      return { id: messageId };
    },
  };
  const guild = { client: { user: { id: "bot" } }, members: { me: {} }, channels: { fetch: async () => channel } } as unknown as Guild;
  const pending = { ...giveaway, status: "PUBLISHING", discordMessageId: null };
  const config = { apiSecret: "fixture", siteUrl: "http://localhost" };
  let receipts = 0;
  const store = new GiveawaySiteStore(config, async (_url, init) => {
    if (!init?.body) return Response.json({ giveaways: [pending] });
    assert.deepEqual(JSON.parse(String(init.body)), { discordMessageId: messageId });
    return new Response(null, { status: ++receipts === 1 ? 503 : 200 });
  });
  await new GiveawayManager(guild, roles, config, { store }).poll();
  await new GiveawayManager(guild, roles, config, { store }).poll();
  assert.equal(receipts, 2);
  assert.equal(messages.size, 1);
});

test("a failed final Discord edit stays pending until the matching revision succeeds", async () => {
  let attempts = 0, receipts = 0;
  const message = { author: { id: "bot" }, edit: async () => { if (++attempts === 1) throw Error("temporary outage"); } };
  const channel = { isTextBased: () => true, isSendable: () => true, messages: { fetch: async () => message } };
  const guild = { client: { user: { id: "bot" } }, channels: { fetch: async () => channel } } as unknown as Guild;
  const config = { apiSecret: "fixture", siteUrl: "http://localhost" };
  const store = new GiveawaySiteStore(config, async (_url, init) => {
    if (!init?.body) return Response.json({ giveaways: [{ ...giveaway, status: "ENDED", discordPending: true, discordRevision: 4 }] });
    assert.deepEqual(JSON.parse(String(init.body)), { operation: "SYNCED", revision: 4 });
    receipts++;
    return Response.json({ ok: true });
  });
  const worker = new GiveawayManager(guild, roles, config, { store });
  await worker.poll();
  assert.equal(receipts, 0);
  await worker.poll();
  assert.equal(receipts, 1);
});

test("join acknowledges Discord before one targeted request and disables role mentions", async () => {
  const events: string[] = [];
  const config = { apiSecret: "test", siteUrl: "http://localhost" };
  const required = "100000000000000099";
  const store = new GiveawaySiteStore(config, async (url, init) => {
    events.push(new URL(url).pathname);
    assert.equal(init?.method, "POST");
    assert.deepEqual(JSON.parse(String(init.body)), {
      discordUserId: giveaway.organizerDiscordId, familyRoles: roles, roleIds: [roles.fam, roles.memphis],
    });
    return Response.json({ code: "MISSING_ROLE", requiredRoleId: required }, { status: 409 });
  });
  const button = {
    isButton: () => true, guildId: "guild", customId: "giveaway:join:giveaway-1",
    user: { id: giveaway.organizerDiscordId }, member: { roles: [roles.fam, roles.memphis] },
    deferReply: async () => { events.push("ack"); },
    editReply: async (reply: { content: string; allowedMentions: { parse: string[] } }) => {
      assert.match(reply.content, new RegExp(required));
      assert.deepEqual(reply.allowedMentions.parse, []);
      events.push("reply");
    },
  };
  const manager = new GiveawayManager({ id: "guild" } as Guild, roles, config, { store });
  assert.equal(await manager.handleInteraction(button as unknown as import("discord.js").Interaction), true);
  assert.deepEqual(events, ["ack", "/api/internal/giveaways/giveaway-1/enter", "reply"]);
});

test("giveaway worker advances past a failed card and wraps after the last page", async () => {
  const cursors: (string | null)[] = [];
  const config = { apiSecret: "test", siteUrl: "http://localhost" };
  const store = new GiveawaySiteStore(config, async url => {
    const request = new URL(url);
    assert.equal(request.pathname, "/api/internal/giveaways/queue");
    const after = request.searchParams.get("after");
    cursors.push(after);
    return Response.json(after
      ? { giveaways: [], nextCursor: null }
      : { giveaways: [{ ...giveaway, discordPending: true }], nextCursor: "giveaway-1" });
  });
  const guild = { channels: { fetch: async () => { throw Error("offline"); } } } as unknown as Guild;
  const manager = new GiveawayManager(guild, roles, config, { store });
  for (let i = 0; i < 3; i++) await manager.poll();
  assert.deepEqual(cursors, [null, "giveaway-1", null]);
});

test("a stale giveaway receipt cannot edit or delete the leaderboard", async () => {
  let writes = 0;
  const board = { embeds: [{ footer: { text: "londo-leaderboard-v1" } }], edit: async () => { writes++; }, delete: async () => { writes++; } };
  const channel = { isTextBased: () => true, isSendable: () => true, messages: { fetch: async () => board } };
  const manager = new GiveawayManager({ channels: { fetch: async () => channel } } as unknown as Guild, roles, { siteUrl: "http://127.0.0.1", apiSecret: "test" });
  await assert.rejects(manager.refresh(giveaway), /belongs to the leaderboard/);
  await assert.rejects(manager.deleteMessage(giveaway), /belongs to the leaderboard/);
  assert.equal(writes, 0);
});

test("refresh and deletion leave another installed bot's message intact", async () => {
  let writes = 0;
  const foreign = { author: { id: "recruit" }, embeds: [], edit: async () => { writes++; }, delete: async () => { writes++; } };
  const channel = { isTextBased: () => true, isSendable: () => true, messages: { fetch: async () => foreign } };
  const guild = { client: { user: { id: "main" } }, channels: { fetch: async () => channel } } as unknown as Guild;
  const manager = new GiveawayManager(guild, roles, { siteUrl: "http://localhost", apiSecret: "test" });
  await assert.rejects(manager.refresh(giveaway), /different Discord account/);
  await assert.rejects(manager.deleteMessage(giveaway), /different Discord account/);
  assert.equal(writes, 0);
});
