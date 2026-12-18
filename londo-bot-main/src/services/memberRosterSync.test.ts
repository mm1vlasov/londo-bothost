import assert from "node:assert/strict";
import test from "node:test";
import type { GuildMember, PartialGuildMember } from "discord.js";
import type { SiteLogConfig } from "../config/siteLogs.js";
import { getMemberRosterSync } from "./members.js";
import { syncRosterMember } from "./memberRosterSync.js";
import { MemberSyncScheduler } from "./memberSyncScheduler.js";

const roles = { fam: "fam", memphis: "mem", phoenix: "phx" };
const config: SiteLogConfig = { apiSecret: "unit-test-value", siteUrl: "http://127.0.0.1:3000" };
function member(id = "926534588023590922", roleIds = ["fam", "mem", "phx"]): GuildMember {
  return { displayAvatarURL: () => "https://cdn.example/avatar.png", displayName: "Vafelion | 566", id, nickname: "Vafelion | 566", roles: { cache: new Map(roleIds.map((role) => [role, true])) }, user: { username: "vafelion" } } as unknown as GuildMember;
}

test("member sync projects independent active and inactive family memberships", () => {
  const payload = getMemberRosterSync(member(), roles);
  assert.equal(payload.gameNickname, "Vafelion");
  assert.equal(payload.staticId, "566");
  assert.deepEqual(payload.memberships.map(({ active, family }) => ({ active, family })), [{ active: true, family: "MEMPHIS" }]);
  assert.deepEqual(getMemberRosterSync(member("926534588023590922", ["mem"]), roles).memberships.map(({ active }) => active), [false]);
});

test("member sync retries a temporary site failure with one stable payload", async () => {
  let attempts = 0;
  let body = "";
  const result = await syncRosterMember(config, "111111111111111111", member(), roles, {
    observedAt: "2026-12-01T10:15:00.000Z",
    delay: async () => undefined,
    fetchImplementation: async (_url, init) => { attempts += 1; body = String(init?.body); return new Response(null, { status: attempts === 3 ? 200 : 503 }); },
  });
  assert.equal(result, true);
  assert.equal(attempts, 3);
  assert.equal(JSON.parse(body).observedAt, "2026-12-01T10:15:00.000Z");
  assert.equal(JSON.parse(body).memberships.length, 1);
});

test("member updates within the debounce window produce one final sync", async () => {
  const synced: string[] = [];
  const scheduler = new MemberSyncScheduler(async (value) => { synced.push(value.nickname ?? ""); }, 5);
  scheduler.schedule(member("926534588023590922", ["fam", "mem"]));
  const changed = member("926534588023590922", ["fam", "mem"]);
  Object.assign(changed, { nickname: "Vafelion2 | 777" });
  scheduler.schedule(changed);
  await new Promise((resolve) => setTimeout(resolve, 20));
  scheduler.dispose();
  assert.deepEqual(synced, ["Vafelion2 | 777"]);
});

test("leaving the guild cancels a queued roster update", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const synced: string[] = [];
  const scheduler = new MemberSyncScheduler(async m => { synced.push(m.id); });
  const m = member();
  scheduler.schedule(m);
  scheduler.cancel(m.id);
  t.mock.timers.tick(1_000);
  assert.deepEqual(synced, []);
});

test("a partial fetch from before departure cannot overwrite a rejoin", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const current = member();
  let resolve!: (member: GuildMember) => void;
  const fetchResult = new Promise<GuildMember>(done => { resolve = done; });
  const synced: GuildMember[] = [];
  const scheduler = new MemberSyncScheduler(async m => { synced.push(m); });
  scheduler.schedule({ id: current.id, partial: true, fetch: () => fetchResult } as PartialGuildMember);
  t.mock.timers.tick(1_000);
  scheduler.cancel(current.id);
  scheduler.schedule(current);
  resolve(member());
  await fetchResult;
  t.mock.timers.tick(1_000);
  assert.deepEqual(synced, [current]);
  assert.equal(synced[0], current);
});
