import assert from "node:assert/strict";
import test from "node:test";
import type { Guild, GuildMember } from "discord.js";
import { VoiceTracker, voiceCandidates } from "./voiceTracker.js";

const roles = { fam: "fam", memphis: "mem", phoenix: "phx" };
function member(id: string, fam = true, overrides: Partial<{ selfMute: boolean; selfDeaf: boolean; serverMute: boolean; serverDeaf: boolean }> = {}): GuildMember { return { id, roles: { cache: new Map(fam ? [[roles.fam, true]] : []) }, voice: { selfMute: false, selfDeaf: false, serverMute: false, serverDeaf: false, ...overrides } } as unknown as GuildMember; }
function setup() { const calls: string[] = []; const tracker = new VoiceTracker({ reconcile: async (ids) => { calls.push(`reconcile:${ids.join(",")}`); }, start: async (id) => { calls.push(`start:${id}`); }, settle: async (id, active) => { calls.push(`settle:${id}:${active}`); } }, roles, { afkChannelId: "afk" }); return { calls, tracker }; }
const candidate = (m: GuildMember, count = 2, channelId = "voice") => ({ member: m, channelId, participantCount: count, mute: false, deaf: false });

test("valid join starts, solo pauses, and checkpoint settles", async () => {
  const { tracker, calls } = setup(); const a = member("a");
  await tracker.reconcile([candidate(a)]); await tracker.checkpoint(); await tracker.reconcile([candidate(a, 1)]);
  assert.deepEqual(calls, ["start:a", "settle:a:true", "settle:a:false"]);
});
test("mute, deaf, AFK, non-FAM, and dual membership never create duplicate timers", async () => {
  const { tracker, calls } = setup();
  await tracker.reconcile([candidate(member("mute", true, { selfMute: true })), candidate(member("deaf", true, { serverDeaf: true })), candidate(member("afk"), 2, "afk"), candidate(member("guest", false)), candidate(member("dual")), candidate(member("dual"))]);
  assert.deepEqual(calls, ["start:dual"]);
});
test("restart recovery starts current valid members without backdating", async () => {
  const { tracker, calls } = setup(); await tracker.reconcile([candidate(member("a")), candidate(member("b"))], true);
  assert.deepEqual(calls, ["reconcile:a,b"]);
});

test("gateway exits and checkpoints wait for an outstanding start", async () => {
  const events: string[] = [];
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const tracker = new VoiceTracker({ reconcile: async () => true, start: async () => { events.push("start"); await waiting; return true; },
    settle: async (_id, keep) => { events.push("settle:" + keep); return true; } }, roles, { afkChannelId: "afk" });
  const join = tracker.reconcile([candidate(member("a"))]);
  const checkpoint = tracker.checkpoint();
  const exit = tracker.reconcile([]);
  const afterExit = tracker.checkpoint();
  release(); await Promise.all([join, checkpoint, exit, afterExit]);
  assert.equal(tracker.activeCount, 0); assert.deepEqual(events, ["start", "settle:true", "settle:false"]);
});

test("unconfirmed voice delivery recovers current participants at the next checkpoint", async () => {
  const events: string[] = []; let available = false;
  const tracker = new VoiceTracker({
    reconcile: async ids => { events.push("recover:" + ids.join(",")); return available; },
    start: async id => { events.push("start:" + id); return available; },
    settle: async (id, keep) => { events.push("settle:" + id + ":" + keep); return available; },
  }, roles, { afkChannelId: "afk" });
  await tracker.reconcile([candidate(member("left"))]);
  assert.equal(tracker.activeCount, 0);
  await tracker.reconcile([candidate(member("stayed"))]); await tracker.checkpoint();
  available = true; await tracker.checkpoint(); await tracker.checkpoint();
  assert.equal(tracker.activeCount, 1);
  assert.deepEqual(events, ["start:left", "recover:stayed", "recover:stayed", "settle:stayed:true"]);
});

test("voice events count connected participants without walking the guild's offline members", async () => {
  const members = Array.from({ length: 40 }, (_, i) => member("m" + i));
  const states = members.map((m, i) => ({ member: m, channelId: i === 39 ? null : "c" + (i % 4), channel: {} as object | null, mute: false, deaf: false }));
  states[38] = { ...states[38], channel: null };
  const guild = { voiceStates: { cache: new Map(states.map(s => [s.member.id, s])) },
    get members() { throw Error("walked offline guild members"); } } as unknown as Guild;
  const candidates = voiceCandidates(guild);
  assert.equal(candidates.length, 38);
  for (const c of candidates) assert.equal(c.participantCount, candidates.filter(m => m.channelId === c.channelId).length);
});

test("a lost stop preserves time for uninterrupted participants and skips an uncertain rejoin", async () => {
  const calls: string[] = [];
  const tracker = new VoiceTracker({
    reconcile: async ids => { calls.push("recover:" + ids.join(",")); return true; },
    start: async () => true,
    settle: async (id, keep) => { calls.push("settle:" + id + ":" + keep); return keep; },
  }, roles, { afkChannelId: "afk" });
  const a=candidate(member("a")), b=candidate(member("b")), c=candidate(member("c"));
  await tracker.reconcile([a,b,c]); await tracker.reconcile([b,c]);
  await tracker.reconcile([b]); await tracker.reconcile([b,c]); await tracker.checkpoint();
  assert.deepEqual(calls, ["settle:a:false", "settle:b:true", "recover:b,c"]);
  assert.equal(tracker.activeCount,2);
});

test("a missed keep-active checkpoint retries the existing session without resetting its cursor", async () => {
  const calls: string[]=[]; let online=false;
  const tracker=new VoiceTracker({ reconcile:async()=>{ throw Error("unexpected recovery"); }, start:async()=>true,
    settle:async(id,keep)=>{ calls.push(id+":"+keep); return online; } }, roles, {afkChannelId:"afk"});
  await tracker.reconcile([candidate(member("stayed"))]); await tracker.checkpoint();
  online=true; await tracker.checkpoint(); await tracker.reconcile([]);
  assert.deepEqual(calls,["stayed:true","stayed:true","stayed:false"]); assert.equal(tracker.activeCount,0);
});
