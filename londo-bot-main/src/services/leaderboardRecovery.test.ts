import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Collection, MessageFlags, PermissionFlagsBits, PermissionsBitField, type ChatInputCommandInteraction, type Guild } from "discord.js";
import { fetchLeaderboard, formatVoice, LeaderboardManager, setupLeaderboard } from "./leaderboard.js";
import { LEADERBOARD_FOOTER } from "./leaderboardMessage.js";

const site = { siteUrl: "http://127.0.0.1", apiSecret: "test" };
const row = { discordUserId: "880000000000000001", balance: "10.9876", totalVoiceSeconds: "182" };
const data = { coins: [row], voice: [row], generatedAt: "2026-11-24T00:00:00Z" };
const feed = async () => Response.json(data);
function message(id: string, author: string, footer: string) {
  return { id, author: { id: author }, embeds: [{ footer: { text: footer } }], createdTimestamp: Date.now(), edits: 0,
    async edit() { this.edits++; } };
}

function discord(messages: ReturnType<typeof message>[]) {
  const history: Array<string | undefined> = [];
  const sends: string[] = [];
  let loseResponse = false;
  let readError = false;
  const permissions = new PermissionsBitField(PermissionFlagsBits.ReadMessageHistory);
  const channel = { id: "channel", isTextBased: () => true, isSendable: () => true,
    permissionsFor: () => permissions,
    messages: { fetch: async (options: { message?: string; before?: string; cache?: boolean }) => {
      assert.equal(options.cache, false);
      if (readError) throw Object.assign(new Error("Unavailable"), { code: 50013 });
      if (options.message) {
        const found = messages.find(m => m.id === options.message);
        if (!found) throw Object.assign(new Error("Unknown Message"), { code: 10008 });
        return found;
      }
      history.push(options.before);
      if (!permissions.has(PermissionFlagsBits.ReadMessageHistory)) return new Collection();
      const start = options.before ? messages.findIndex(m => m.id === options.before) + 1 : 0;
      return new Collection(messages.slice(start, start + 100).map(m => [m.id, m]));
    }},
    send: async (payload: { nonce: string; enforceNonce: boolean }) => {
      assert.match(payload.nonce, /^[a-f0-9]{24}$/); assert.equal(payload.enforceNonce, true);
      sends.push(payload.nonce);
      const published = message("published", "bot", LEADERBOARD_FOOTER);
      messages.unshift(published);
      if (loseResponse) { loseResponse = false; throw new Error("Response lost"); }
      return published;
    }};
  const guild = { id: "guild", channels: { fetch: async () => channel }, client: { user: { id: "bot" } } } as unknown as Guild;
  return { guild, history, sends, permissions, failSend: () => { loseResponse = true; }, permitReads: (allowed: boolean) => { readError = !allowed; } };
}
const chatter = () => Array.from({ length: 240 }, (_, i) => message("chat-" + i, "member", ""));

test("a hidden message history cannot be mistaken for an empty leaderboard channel", async () => {
  const dir = await mkdtemp(join(tmpdir(), "leader-permissions-"));
  try {
    const original = message("original", "bot", LEADERBOARD_FOOTER);
    const api = discord([original]);
    const manager = new LeaderboardManager(api.guild, { channelId: "channel", messageId: null }, site, feed, 300_000, join(dir, "state.json"));
    api.permissions.remove(PermissionFlagsBits.ReadMessageHistory);
    assert.equal(await manager.refresh(true), false);
    assert.equal(api.sends.length, 0);
    api.permissions.add(PermissionFlagsBits.ReadMessageHistory);
    assert.equal(await manager.refresh(true), true);
    assert.equal(original.edits, 1);
    assert.equal(api.sends.length, 0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("finds the original leaderboard beyond 240 newer posts, ignores crossed IDs, and repairs its local cache", async () => {
  const dir = await mkdtemp(join(tmpdir(), "leader-recover-"));
  try {
    const path = join(dir, "state.json");
    const guide = message("guide", "bot", "LONDO BOT"), impostor = message("copy", "member", LEADERBOARD_FOOTER);
    const original = message("original", "bot", "londo-leaderboard-v1");
    const api = discord([guide, impostor, ...chatter(), original]);
    await writeFile(path, "{");
    const manager = new LeaderboardManager(api.guild, { channelId: "channel", messageId: guide.id }, site, feed, 300_000, path);
    const results = await Promise.all(Array.from({ length: 20 }, () => manager.refresh(true)));
    assert.ok(results.every(Boolean)); assert.equal(api.history.length, 3); assert.equal(original.edits, 1);
    assert.equal(guide.edits + impostor.edits, 0); assert.equal(api.sends.length, 0);
    assert.equal(JSON.parse(await readFile(path, "utf8"))["guild:channel"], original.id);
    const resumed = new LeaderboardManager(api.guild, { channelId: "channel", messageId: null }, site, feed, 300_000, path);
    api.permitReads(false); assert.equal(await resumed.refresh(true), false);
    api.permitReads(true); assert.equal(await resumed.refresh(true), true);
    assert.equal(api.history.length, 3); assert.equal(original.edits, 2); assert.equal(api.sends.length, 0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("lost send receipt survives restart and invalid data preserves the published message", async () => {
  const dir = await mkdtemp(join(tmpdir(), "leader-send-"));
  try {
    const messages: ReturnType<typeof message>[] = [];
    const api = discord(messages), path = join(dir, "state.json");
    const manager = (fetcher: typeof feed) => new LeaderboardManager(api.guild, { channelId: "channel", messageId: null }, site, fetcher, 300_000, path);
    api.failSend(); assert.equal(await manager(feed).refresh(true), false);
    const original = messages[0]; messages.unshift(...chatter());
    assert.equal(await manager(feed).refresh(true), true);
    assert.equal(await manager(async () => Response.json({ ...data, coins: [{ ...row, balance: "NaN" }] })).refresh(true), false);
    assert.equal(original.edits, 1); assert.equal(api.sends.length, 1);
    assert.equal(await fetchLeaderboard(site, async (_url, init) => {
      assert.ok(init?.signal instanceof AbortSignal);
      return Response.json({ ...data, voice: [{ ...row, totalVoiceSeconds: "5.5" }] });
    }), null);
    assert.equal(formatVoice("9223372036854775807"), "2562047788015215ч 30м");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("setup-leaderboard acknowledges the administrator before running the refresh", async () => {
  const events: string[] = [];
  const request = { memberPermissions: { has: () => true },
    deferReply: async (opts: { flags: number }) => { assert.equal(opts.flags, MessageFlags.Ephemeral); events.push("ack"); },
    editReply: async (content: string) => { assert.match(content, /обновлён/); events.push("done"); }
  } as unknown as ChatInputCommandInteraction;
  const manager = { refresh: async (force: boolean) => { assert.equal(force, true); events.push("refresh"); return true; } } as LeaderboardManager;
  await setupLeaderboard(request, manager);
  assert.deepEqual(events, ["ack", "refresh", "done"]);
});
