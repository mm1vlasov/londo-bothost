import assert from "node:assert/strict";
import test from "node:test";
import type { SiteLogConfig } from "../config/siteLogs.js";
import { Collection, type Guild } from "discord.js";
import { setImmediate as immediate } from "node:timers/promises";
import { syncFamilyRoster, watchGuildRoster } from "./rosterSync.js";

const config: SiteLogConfig = { apiSecret: "unit-test-value", siteUrl: "http://127.0.0.1:3000" };

test("syncFamilyRoster posts a family-scoped rank snapshot", async () => {
  let request: { body?: string; headers?: Headers; method?: string; url?: string } = {};
  const result = await syncFamilyRoster(config, "111111111111111111", "MEMPHIS", [{
    avatarUrl: null,
    discordDisplayName: "Vaflya | 566",
    discordUserId: "926534588023590922",
    discordUsername: "vaflya2101",
    family: "MEMPHIS",
    gameNickname: "Vaflya",
    rank: { key: "MEMPHIS_HIGH_STAFF", label: "High Staff (MEM)", priority: 10, roleId: process.env.MEMPHIS_HIGH_STAFF_ROLE_ID! },
    staticId: "566",
  }], { fetchImplementation: async (url, init) => {
    request = { body: init?.body as string, headers: new Headers(init?.headers), method: init?.method, url: String(url) };
    return new Response(null, { status: 200 });
  } });

  assert.equal(result, true);
  assert.equal(request.url, "http://127.0.0.1:3000/api/internal/roster");
  assert.equal(request.method, "POST");
  assert.equal(request.headers?.get("x-londo-bot-secret"), "unit-test-value");
  const body = JSON.parse(request.body ?? "{}");
  assert.equal(body.family, "MEMPHIS");
  assert.equal(body.members[0].rankKey, "MEMPHIS_HIGH_STAFF");
  assert.equal(body.members[0].rankPriority, 10);
  assert.equal(body.members[0].gameNickname, "Vaflya");
  assert.equal(body.members[0].staticId, "566");
});

test("syncFamilyRoster logs the response detail when the site rejects a snapshot", async () => {
  const warnings: string[] = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));

  try {
    const result = await syncFamilyRoster(config, "111111111111111111", "MEMPHIS", [], {
      fetchImplementation: async () => new Response(JSON.stringify({ error: "Unable to persist roster snapshot.", detail: "P2021: table family_memberships does not exist." }), { status: 500 }),
    });

    assert.equal(result, false);
  } finally {
    console.warn = originalWarn;
  }

  assert.match(warnings.join(" "), /HTTP 500:.*family_memberships does not exist/);
});

test("roster retries timeouts and partial results, then polls complete snapshots one at a time", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const full = new Collection([["1", { partial: false }], ["2", { partial: false }]]);
  const partial = new Collection([["1", { partial: false }]]);
  let rejectFetch!: (error: Error) => void;
  const pending = new Promise<typeof full>((_, reject) => { rejectFetch = reject; });
  let finishWrite!: () => void;
  const writing = new Promise<void>(resolve => { finishWrite = resolve; });
  let requests = 0;
  const guild = {
    memberCount: 2,
    members: {
      async fetch() {
        requests++;
        if (requests === 1) return pending;
        return requests === 2 ? partial : full;
      },
    },
  } as unknown as Guild;
  const firstSnapshots: boolean[] = [];
  const stop = watchGuildRoster(guild, async (members, observedAt, first) => {
    assert.equal(members.size, 2);
    assert.ok(Number.isFinite(Date.parse(observedAt)));
    firstSnapshots.push(first);
    await writing;
  }, true);
  t.after(stop);
  t.mock.timers.tick(300_000);
  assert.equal(requests, 1);
  rejectFetch(Error("chunk timeout"));
  await immediate();
  t.mock.timers.tick(59_999);
  assert.equal(requests, 1);
  t.mock.timers.tick(1);
  await immediate();
  assert.equal(requests, 2);
  assert.deepEqual(firstSnapshots, []);
  t.mock.timers.tick(60_000);
  await immediate();
  assert.deepEqual(firstSnapshots, [true]);
  t.mock.timers.tick(600_000);
  assert.equal(requests, 3);
  finishWrite();
  await immediate();
  t.mock.timers.tick(300_000);
  await immediate();
  assert.deepEqual(firstSnapshots, [true, false]);
  stop();
  t.mock.timers.tick(300_000);
  assert.equal(requests, 4);
});

test("shutting down during a guild fetch discards its result and cancels further attempts", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const members = new Collection([["1", { partial: false }]]);
  let finishFetch!: (result: typeof members) => void;
  const pending = new Promise<typeof members>(resolve => { finishFetch = resolve; });
  let requests = 0;
  const guild = { memberCount: 1, members: { fetch() { requests++; return pending; } } } as unknown as Guild;
  let applied = 0;
  const stop = watchGuildRoster(guild, async () => { applied++; }, true);
  stop();
  finishFetch(members);
  await immediate();
  t.mock.timers.tick(300_000);
  assert.equal(applied, 0);
  assert.equal(requests, 1);
});

test("a standalone bot warms the guild cache once after its first complete fetch", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let requests = 0;
  const members = new Collection([["1", { partial: false }]]);
  const guild = { memberCount: 1, members: { async fetch() { requests++; return members; } } } as unknown as Guild;
  const reads: boolean[] = [];
  t.after(watchGuildRoster(guild, async (_members, _observedAt, first) => { reads.push(first); }, false));
  await immediate();
  t.mock.timers.tick(300_000);
  assert.equal(requests, 1);
  assert.deepEqual(reads, [true]);
});
