import assert from "node:assert/strict";
import test from "node:test";
import { AuditLogEvent, PermissionFlagsBits, REST, type Guild, type GuildAuditLogsEntry } from "discord.js";
import { FamilyExitHandler } from "./familyExit.js";

const roles = { fam: "fam", memphis: "memphis" };
const roleChange = (key: "$remove" | "$add", ...ids: string[]) => ({ key, new: ids.map(id => ({ id, name: id })) });

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

function fixture() {
  const event = {
    id: "event", createdTimestamp: Date.now() - 500, action: AuditLogEvent.MemberRoleUpdate,
    targetId: "member", executorId: "staff", executor: { bot: false }, changes: [roleChange("$remove", "fam")],
  };
  const requests: string[] = [];
  const kicks: string[] = [];
  const target = {
    id: "member", joinedTimestamp: event.createdTimestamp - 5000, user: { bot: false },
    partial: false, kickable: true, roles: { cache: new Set(["memphis", "rank"]), highest: {} },
    kick: async (reason: string) => { kicks.push(reason); },
  };
  const actor = {
    id: "staff", user: { bot: false }, roles: { highest: { comparePositionTo: () => 1 } },
    permissions: { has: (permission: bigint) => permission === PermissionFlagsBits.KickMembers },
  };
  const guild = {
    id: "guild", available: true, ownerId: "owner", client: { user: { id: "bot" }, rest: {
      delete: async (route: string, options: { reason: string; signal: AbortSignal }) => {
        assert.equal(route, "/guilds/guild/members/member");
        options.signal.throwIfAborted();
        await target.kick(options.reason);
      },
    } },
    roles: { cache: new Set(["memphis", "fam"]) }, members: {
      fetch: async ({ user, force, cache }: { user: string; force: boolean; cache: boolean }) => {
        assert.equal(force, true);
        assert.equal(cache, false);
        requests.push(user);
        if (user === actor.id) return actor;
        if (user === target.id) return target;
        throw Object.assign(Error(), { code: 10007 });
      },
    },
  };
  const handler = new FamilyExitHandler("guild", roles);
  const run = (entry = event) => handler.handle(entry as GuildAuditLogsEntry, guild as unknown as Guild);
  return { event, actor, target, guild, requests, kicks, handler, run };
}

test("moderator removing FAM from Memphis triggers one kick even with 400 duplicate deliveries", async () => {
  const f = fixture();
  await Promise.all(Array.from({ length: 400 }, f.run));
  await f.run();
  assert.deepEqual(f.requests, ["staff", "member"]);
  assert.deepEqual(f.kicks, ["Выход из семьи Londo на сервере Memphis. Запись журнала Discord event."]);
});

test("one audit entry may remove both membership roles", async () => {
  const f = fixture();
  f.target.roles.cache.delete("memphis");
  f.event.changes = [roleChange("$remove", "fam", "memphis")];
  await f.run();
  assert.equal(f.kicks.length, 1);
});

test("rank changes, Memphis alone, a family grant and automated rollbacks do not authorize a kick", async () => {
  for (const changes of [[roleChange("$remove", "rank")], [roleChange("$remove", "memphis")],
    [roleChange("$add", "fam")], [roleChange("$add", "memphis"), roleChange("$remove", "fam")]]) {
    const f = fixture();
    f.event.changes = changes;
    await f.run();
    assert.deepEqual(f.requests, []);
  }
  const f = fixture();
  f.event.executorId = "bot";
  await f.run();
  assert.deepEqual(f.requests, []);
  f.event.executorId = f.actor.id;
  f.actor.user.bot = true;
  await f.run();
  assert.deepEqual(f.kicks, []);
});

test("foreign guild, stale entry, unrelated action and self-removal are ignored", async () => {
  for (const change of [(f: Fixture) => { f.guild.id = "other"; }, (f: Fixture) => { f.event.createdTimestamp -= 180_000; },
    (f: Fixture) => { f.event.action = AuditLogEvent.MemberKick; }, (f: Fixture) => { f.event.targetId = f.actor.id; }]) {
    const f = fixture();
    change(f);
    await f.run();
    assert.deepEqual(f.requests, []);
  }
});

type Fixture = ReturnType<typeof fixture>;
test("fresh Discord membership, authorization and hierarchy are required", async () => {
  const changes: Array<(f: Fixture) => void> = [
    f => { f.target.roles.cache.add("fam"); }, f => { f.target.roles.cache.delete("memphis"); },
    f => { f.target.joinedTimestamp = f.event.createdTimestamp + 1; }, f => { f.target.partial = true; },
    f => { f.guild.roles.cache.delete("fam"); }, f => { f.target.user.bot = true; },
    f => { f.guild.ownerId = f.target.id; }, f => { f.target.kickable = false; },
    f => { f.actor.permissions.has = () => false; }, f => { f.actor.roles.highest.comparePositionTo = () => 0; },
  ];
  for (const change of changes) {
    const f = fixture();
    change(f);
    await f.run();
    assert.deepEqual(f.kicks, []);
  }
});

test("a departed member, unavailable Discord or a rejected kick causes no separate role edit", async () => {
  for (const code of [10007, 50013, 503]) {
    const f = fixture();
    const fetchMember = f.guild.members.fetch;
    f.guild.members.fetch = async options => {
      if (options.user === "member") throw Object.assign(Error(), { code });
      return fetchMember(options);
    };
    await f.run();
    assert.deepEqual(f.kicks, []);
  }
  const f = fixture();
  let attempts = 0;
  f.target.kick = async () => { attempts++; throw Object.assign(Error(), { code: 50013 }); };
  await f.run();
  assert.equal(attempts, 1);
  assert.deepEqual([...f.target.roles.cache], ["memphis", "rank"]);
});

test("a later FAM grant cancels a kick while an older member lookup is outstanding", async () => {
  const f = fixture();
  const fetchMember = f.guild.members.fetch;
  const started = deferred();
  const finish = deferred();
  f.guild.members.fetch = async options => {
    if (options.user === f.target.id) {
      started.resolve();
      await finish.promise;
    }
    return fetchMember(options);
  };
  const first = f.run();
  await started.promise;
  await f.run({ ...f.event, id: "newer", executorId: "bot", createdTimestamp: f.event.createdTimestamp + 1,
    changes: [roleChange("$add", "fam")] });
  finish.resolve();
  await first;
  assert.deepEqual(f.kicks, []);
});

test("an out-of-order human removal cannot override a newer automated removal", async () => {
  const f = fixture();
  await f.run({ ...f.event, id: "newer", executorId: "bot", createdTimestamp: f.event.createdTimestamp + 1 });
  await f.run();
  assert.deepEqual(f.requests, []);
  assert.deepEqual(f.kicks, []);
});

test("a later Memphis grant cannot qualify a former guest for an earlier removal", async () => {
  const f = fixture();
  await f.run({ ...f.event, id: "new-family", createdTimestamp: f.event.createdTimestamp + 1,
    changes: [roleChange("$add", "memphis")] });
  await f.run();
  assert.deepEqual(f.requests, []);
  assert.deepEqual(f.kicks, []);
});

test("a temporary lookup failure rechecks the moderator and member before a single kick", async () => {
  const f = fixture();
  const fetchMember = f.guild.members.fetch;
  let unavailable = true;
  f.guild.members.fetch = async options => {
    const member = await fetchMember(options);
    if (options.user === f.target.id && unavailable) {
      unavailable = false;
      throw Object.assign(Error(), { status: 503 });
    }
    return member;
  };
  await f.run();
  assert.deepEqual(f.requests, ["staff", "member", "staff", "member"]);
  assert.equal(f.kicks.length, 1);
});

test("revoked moderator permissions after HTTP 503 prevent the kick on recovery", async () => {
  const f = fixture();
  const fetchMember = f.guild.members.fetch;
  f.guild.members.fetch = async options => {
    const member = await fetchMember(options);
    if (options.user === f.target.id) {
      f.actor.permissions.has = () => false;
      throw Object.assign(Error(), { status: 503 });
    }
    return member;
  };
  await f.run();
  assert.deepEqual(f.requests, ["staff", "member", "staff"]);
  assert.deepEqual(f.kicks, []);
});

test("a guild membership change or shutdown cancels a queued REST deletion", async () => {
  for (const stop of [false, true]) {
    const f = fixture();
    const queued = deferred();
    const resume = deferred();
    const dispatch = f.guild.client.rest.delete;
    f.guild.client.rest.delete = async (route, options) => {
      queued.resolve();
      await resume.promise;
      await dispatch(route, options);
    };
    const processing = f.run();
    await queued.promise;
    if (stop) f.handler.stop();
    else f.handler.cancelPending(f.target.id);
    resume.resolve();
    await processing;
    await f.run();
    assert.deepEqual(f.kicks, []);
  }
});

test("an uncertain response to DELETE does not start another moderation decision", async () => {
  const f = fixture();
  let requests = 0;
  f.guild.client.rest.delete = async () => { requests++; throw Object.assign(Error(), { status: 503 }); };
  await f.run();
  await f.run();
  assert.equal(requests, 1);
  assert.deepEqual(f.requests, ["staff", "member"]);
});

test("discord.js drops a cancelled DELETE from its REST queue before transport", async () => {
  const f = fixture();
  const busy = deferred();
  const release = deferred();
  const queued = deferred();
  let wireRequests = 0;
  const rest = new REST({ makeRequest: async () => {
    wireRequests++;
    busy.resolve();
    await release.promise;
    return new Response(null, { status: 204 }) as Response & { body: null };
  } }).setToken("synthetic");
  const route = "/guilds/guild/members/member";
  const first = rest.delete(route);
  try {
    await busy.promise;
    f.guild.client.rest.delete = async (_route, options) => {
      const request = rest.delete(route, options);
      queued.resolve();
      await request;
    };
    const processing = f.run();
    await queued.promise;
    f.handler.cancelPending(f.target.id);
    release.resolve();
    await Promise.all([first, processing]);
    assert.equal(wireRequests, 1);
  } finally {
    release.resolve();
    rest.clearHashSweeper();
    rest.clearHandlerSweeper();
  }
});
