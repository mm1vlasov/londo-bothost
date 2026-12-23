import assert from "node:assert/strict";
import test from "node:test";
import { Collection, type Guild } from "discord.js";
import { GiveawayManager, GiveawaySiteStore, buildGiveawayMessage, giveawayResult, selectGiveawayWinners, type GiveawayPayload } from "./giveaways.js";

const roles = { fam: "100000000000000001", memphis: "100000000000000002", phoenix: "100000000000000003" };
const giveaway: GiveawayPayload = {
  createdAt: new Date().toISOString(), description: "Быть участником семьи.", discordChannelId: "100000000000000004", discordMessageId: "100000000000000005", endsAt: new Date(Date.now() + 60_000).toISOString(), endedAt: null, family: "MEMPHIS", id: "giveaway-1", imageUrl: null, mentionRoleId: "FAM", organizerDiscordId: "100000000000000008", participantCount: 3, participants: [], prize: "VIP", requiredRoleId: null, status: "ACTIVE", winnerCount: 2, winners: [],
};

test("giveaway announcement uses a persistent join button and safe role mentions", () => {
  const message = buildGiveawayMessage(giveaway, roles);
  assert.deepEqual(message.allowedMentions.roles, [roles.fam]);
  assert.deepEqual(message.allowedMentions.parse, []);
  const component = message.components.at(-1)!.toJSON() as {components: unknown[]};
  assert.equal((component.components[0] as { custom_id?: string } | undefined)?.custom_id, "giveaway:join:giveaway-1");
});

test("ended cards disable entry and show only current winners", () => {
  const ended = {...giveaway, status:"ENDED" as const, winners:[
    {discordUserId:"100000000000000006",isRerolled:false,position:1},
    {discordUserId:"100000000000000007",isRerolled:true,position:2}]};
  const message = buildGiveawayMessage(ended,roles);
  assert.match(JSON.stringify(message.components.at(-1)), /"disabled":true/);
  const result = giveawayResult(ended,"https://discord.com/channels/1/2/3").embeds[0].toJSON();
  assert.equal(result.fields?.[1].value,"<@100000000000000006>");
  assert.match(result.fields?.[2].value ?? "",/Открыть сообщение/);
  assert.deepEqual(message.allowedMentions.users,[]);
});

test("FAM, NONE, and CUSTOM_ROLE publication modes use only their permitted role mentions", () => {
  assert.deepEqual(buildGiveawayMessage({ ...giveaway, mentionRoleId: "FAM" }, roles).allowedMentions.roles, [roles.fam]);
  assert.deepEqual(buildGiveawayMessage({ ...giveaway, mentionRoleId: null }, roles).allowedMentions.roles, []);
  assert.deepEqual(buildGiveawayMessage({ ...giveaway, mentionRoleId: "100000000000000099" }, roles).allowedMentions.roles, ["100000000000000099"]);
});

test("giveaway layout includes image before stats, conditions and creation time", () => {
  const g = {...giveaway,imageUrl:"https://example.com/image.jpg",description:"A".repeat(2000)};
  const json = JSON.stringify(buildGiveawayMessage(g,roles));
  assert.match(json,/РОЗЫГРЫШ: VIP.*image.jpg.*Участников:\*\* 3.*Условия участия.*Создано/);
  assert.match(JSON.stringify(buildGiveawayMessage({...g,status:"CANCELLED"},roles)),/Отменён/);
  const fields = giveawayResult(g,"https://example.org").embeds[0].toJSON().fields!;
  assert.equal(fields.slice(3,-1).map(f=>f.value).join(""),g.description);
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
  let attempts = 0, receipts = 0, sends = 0, edits = 0;
  const message = { url:"https://discord.com/channels/1/2/3", author: { id: "bot" }, edit: async () => { if (++attempts === 1) throw Error("temporary outage"); } };
  const results = new Collection<string,object>();
  const channel = {
    isTextBased: () => true, isSendable: () => true, permissionsFor:()=>({has:()=>true}),
    messages: { fetch: async (id:unknown) => typeof id === "object" ? results : id === "result" ? results.get("result") : message },
    send: async (payload:ReturnType<typeof giveawayResult>) => {
      sends++;
      results.set("result",{id:"result",author:message.author,embeds:payload.embeds.map(e=>e.toJSON()),edit:async()=>{edits++}});
      throw Error("lost send response");
    }
  };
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
  assert.equal(receipts, 0);
  await worker.poll();
  assert.equal(receipts, 1);
  assert.equal(sends, 1);
  assert.equal(edits, 1);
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
