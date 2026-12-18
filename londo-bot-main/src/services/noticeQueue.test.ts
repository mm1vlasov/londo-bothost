import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { GuildMember } from "discord.js";
import { DiscordEventJournal } from "./eventJournal.js";
import { membershipEvent } from "./gatewayLogs.js";

const firstChannel = "895000000000000001";
const secondChannel = "895000000000000002";
const at = Date.parse("2026-01-01T00:00:00.123Z");

function entry(i: number, channelId = firstChannel) {
  const member = {
    id: String(894000000000000000n + BigInt(i)), joinedTimestamp: at, displayName: "QA " + i,
    user: { username: "user" + i, bot: false }, guild: { id: "893000000000000007", name: "QA", memberCount: i + 1 },
  } as GuildMember;
  const { event, notice } = membershipEvent("join", member, { channelId, applicationChannelId: null }, at);
  assert.ok(notice);
  return { event, notice };
}

async function journalFile(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "famq-notice-channels-"));
  const path = join(dir, "journal.sqlite");
  const db = new DatabaseSync(path);
  let journal: DiscordEventJournal | undefined;
  async function close() { await journal?.close(); journal = undefined; }
  t.after(async () => {
    try { await close(); } finally { db.close(); await rm(dir, { recursive: true, force: true }); }
  });
  return {
    db, close,
    start(deliver: ConstructorParameters<typeof DiscordEventJournal>[1]) {
      assert.equal(journal, undefined);
      journal = new DiscordEventJournal(path, deliver);
      journal.startNotices();
      return journal;
    },
  };
}

async function until(check: () => boolean) {
  const end = Date.now() + 12_000;
  while (!check()) { if (Date.now() > end) assert.fail("Notice delivery timed out"); await sleep(10); }
}

test("a channel retry survives restart while a new channel drains 400 notices in order", async t => {
  const { db, close, start } = await journalFile(t);
  const old = [entry(0), entry(1)];
  const fresh = Array.from({ length: 400 }, (_, i) => entry(i + 2, secondChannel));
  const posted: string[] = [];
  const attempts: string[] = [];
  let siteCount = 0;
  let inFlight = 0;
  let peak = 0;
  const journal = start({
    site: async events => { siteCount += events.length; return events.map(() => true); },
    notice: async (notice, _previous, beforeSend) => {
      peak = Math.max(peak, ++inFlight);
      try {
        beforeSend();
        if (notice.channelId === firstChannel) {
          attempts.push(notice.eventId);
          throw { status: 429, rawError: { global: false, retry_after: 60 } };
        }
        await Promise.resolve();
        posted.push(notice.eventId);
      } finally { inFlight--; }
    },
  });
  for (const { event, notice } of old) journal.record(event, notice);
  const began = Date.now();
  const gate = db.prepare("SELECT retry_at FROM notice_channels WHERE channel_id=?");
  await until(() => Number(gate.get(firstChannel)?.retry_at) >= began + 60_000);
  for (const { event, notice } of fresh) journal.record(event, notice);
  await until(() => posted.length === 400 && siteCount === 402);
  assert.deepEqual(posted, fresh.map(row => row.notice.eventId));
  assert.deepEqual(attempts, [old[0].notice.eventId]);
  assert.equal(peak, 1);
  await close();
  assert.equal(db.prepare("SELECT count(*) n FROM pending WHERE attempted_at IS NULL").get()?.n, 2);
  const recovered: Array<[string, number | null]> = [];
  const retry = { notice: async (n: typeof old[0]["notice"], previous: number | null) => { recovered.push([n.eventId, previous]); } };
  start(retry);
  await sleep(80);
  await close();
  assert.deepEqual(recovered, []);
  db.prepare("UPDATE notice_channels SET retry_at=0 WHERE channel_id=?").run(firstChannel);
  start(retry);
  await until(() => recovered.length === 2);
  assert.deepEqual(recovered, old.map(row => [row.notice.eventId, null]));
});

test("a global Discord limit holds every channel across a restart while site receipts continue", async t => {
  const { db, close, start } = await journalFile(t);
  const a = entry(3), b = entry(4, secondChannel);
  const began = Date.now();
  const journal = start({ notice: async (_n, _previous, beforeSend) => {
    beforeSend();
    throw Object.assign(new Error("rate limited"), { name: "RateLimitError", global: true, retryAfter: 60_000 });
  } });
  journal.record(a.event, a.notice);
  await until(() => Number(db.prepare("SELECT retry_at FROM notice_channels WHERE channel_id='*'").get()?.retry_at) >= began + 60_000);
  await close();
  const posts: string[] = [];
  let acknowledged = 0;
  const deliver = {
    site: async () => { acknowledged++; return [true]; },
    notice: async (n: typeof a.notice) => { posts.push(n.eventId); },
  };
  start(deliver).record(b.event, b.notice);
  await until(() => acknowledged === 1);
  await sleep(60);
  await close();
  assert.deepEqual(posts, []);
  db.exec("UPDATE notice_channels SET retry_at=0");
  start(deliver);
  await until(() => posts.length === 2);
  assert.deepEqual(posts, [a.notice.eventId, b.notice.eventId]);
});

test("old journals preserve pending copies, history cursors, held notices and receipts through an upgrade", async t => {
  const { db, close, start } = await journalFile(t);
  db.exec(`
    CREATE TABLE pending (seq INTEGER PRIMARY KEY AUTOINCREMENT, destination TEXT NOT NULL, event_id TEXT NOT NULL,
      payload TEXT NOT NULL, attempted_at INTEGER, held INTEGER NOT NULL DEFAULT 0, UNIQUE(destination,event_id));
    CREATE TABLE notice_receipts (event_id TEXT PRIMARY KEY, confirmed_at INTEGER NOT NULL);
  `);
  const a = entry(10), held = entry(11), confirmed = entry(12), later = entry(13, secondChannel);
  const insert = db.prepare("INSERT INTO pending(destination,event_id,payload,attempted_at,held) VALUES (?,?,?,?,?)");
  insert.run("notice", a.notice.eventId, JSON.stringify(a.notice), at, 0);
  insert.run("site", a.notice.eventId, JSON.stringify(a.event), null, 0);
  insert.run("notice", held.notice.eventId, JSON.stringify(held.notice), null, 1);
  insert.run("notice", "unreadable", "{", null, 0);
  insert.run("notice", "missing-channel", "{}", null, 0);
  db.prepare("INSERT INTO notice_receipts VALUES (?,?)").run(confirmed.notice.eventId, Date.now());
  const posts: Array<[string, number | null]> = [];
  const site: string[] = [];
  const journal = start({
    notice: async (n, previous) => { posts.push([n.eventId, previous]); },
    site: async events => { site.push(...events.map(e => e.sourceEventId)); return events.map(() => true); },
  });
  journal.record(confirmed.event, confirmed.notice);
  await until(() => posts.length === 1 && site.length === 2);
  await close();
  assert.deepEqual(posts, [[a.notice.eventId, at]]);
  assert.deepEqual(site, [a.notice.eventId, confirmed.notice.eventId]);
  assert.deepEqual(db.prepare("SELECT event_id,held FROM pending ORDER BY seq").all().map(r => [r.event_id, r.held]),
    [[held.notice.eventId, 1], ["unreadable", 1], ["missing-channel", 1]]);
  // A previous bot version may enqueue work during a rollback, using only the original columns.
  insert.run("notice", later.notice.eventId, JSON.stringify(later.notice), null, 0);
  start({ notice: async (n, previous) => { posts.push([n.eventId, previous]); } });
  await until(() => posts.length === 2);
  assert.deepEqual(posts[1], [later.notice.eventId, null]);
});

test("Discord rejecting one outgoing embed retains its payload and releases the next notice in the same channel", async t => {
  const { db, start } = await journalFile(t);
  const a = entry(20), b = entry(21);
  const posts: string[] = [];
  const site: string[] = [];
  const journal = start({
    notice: async (n, _previous, beforeSend) => {
      beforeSend();
      if (n.eventId === a.notice.eventId) throw { status: 400, code: 50035 };
      posts.push(n.eventId);
    },
    site: async events => { site.push(...events.map(e => e.sourceEventId)); return events.map(() => true); },
  });
  for (const { event, notice } of [a, b]) journal.record(event, notice);
  await until(() => posts.length === 1 && site.length === 2);
  assert.deepEqual(posts, [b.notice.eventId]);
  assert.deepEqual(site, [a.notice.eventId, b.notice.eventId]);
  const retained = db.prepare("SELECT event_id,payload,held FROM pending").all();
  assert.deepEqual(retained.map(r => [r.event_id, JSON.parse(String(r.payload)), r.held]), [[a.notice.eventId, a.notice, 1]]);
  assert.deepEqual(db.prepare("SELECT event_id FROM notice_receipts").all().map(r => r.event_id), [b.notice.eventId]);
});

test("a failed history lookup keeps the original attempt and does not quarantine the outgoing notice", async t => {
  const { db, close, start } = await journalFile(t);
  const a = entry(30), b = entry(31);
  const journal = start({ notice: async (_n, _previous, beforeSend) => { beforeSend(); throw Error("response lost"); } });
  for (const { event, notice } of [a, b]) journal.record(event, notice);
  const first = db.prepare("SELECT attempted_at,held FROM pending WHERE event_id=?");
  const gate = db.prepare("SELECT failures FROM notice_channels WHERE channel_id=?");
  await until(() => gate.get(firstChannel)?.failures === 1);
  await close();
  const when = first.get(a.notice.eventId)?.attempted_at;
  assert.equal(typeof when, "number");
  db.exec("UPDATE notice_channels SET retry_at=0");
  start({ notice: async () => { throw { status: 400, code: 50035 }; } });
  await until(() => gate.get(firstChannel)?.failures === 2);
  await close();
  assert.equal(first.get(a.notice.eventId)?.held, 0);
  assert.equal(first.get(a.notice.eventId)?.attempted_at, when);
  db.exec("UPDATE notice_channels SET retry_at=0");
  const recovered: Array<[string, number | null]> = [];
  start({ notice: async (n, previous) => { recovered.push([n.eventId, previous]); } });
  await until(() => recovered.length === 2);
  assert.deepEqual(recovered, [[a.notice.eventId, when], [b.notice.eventId, null]]);
});
