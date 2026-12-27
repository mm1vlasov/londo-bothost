import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { Collection, type Guild, type GuildMember, type VoiceState } from "discord.js";
import { DiscordEventJournal } from "./eventJournal.js";
import { loadLeaveConfig } from "../config/discord.js";
import { sendLogBatch } from "./siteLogs.js";
import { membershipEvent, voiceChannelEvent } from "./gatewayLogs.js";
import { deliverMemberNotice } from "./welcome.js";
import { GatewayAccessSync, type AccessObservation } from "./accessSync.js";

const site = { siteUrl: "http://localhost", apiSecret: "local" };
const config = { channelId: "890000000000000001", applicationChannelId: null };
const time = Date.parse("2026-01-01T00:00:00Z");
const member = (i: number) => ({
  id: String(891000000000000000n + BigInt(i)), joinedTimestamp: time - 5000,
  displayName: "Участник " + i, user: { username: "test" + i, bot: false }, guild: { id: "890000000000000002", name: "QA", memberCount: i + 1 },
}) as GuildMember;

async function until(check: () => boolean) {
  const end = Date.now() + 8_000;
  while (!check()) { if (Date.now() > end) assert.fail("Delivery timed out"); await sleep(5); }
}

test("400 guild events persist through an outage and restart, drain in FIFO batches, and isolate rejected entries", async () => {
  const dir = await mkdtemp(join(tmpdir(), "famq-gateway-"));
  const path = join(dir, "events.sqlite");
  let journal: DiscordEventJournal | undefined;
  try {
    let attempts = 0;
    journal = new DiscordEventJournal(path, { site: async () => { attempts++; throw Error("offline"); } });
    const events = Array.from({length: 200}, (_,i) => member(i)).flatMap(m =>
      [membershipEvent("join",m,config,time), membershipEvent("leave",m,config,time+1)].map(x => x.event));
    for (const event of events) journal.record(event);
    journal.record(events[0]);
    await until(() => attempts === 1);
    await journal.close();
    const seen: string[] = [];
    let busy = 0, peak = 0;
    const batches: number[] = [];
    journal = new DiscordEventJournal(path, { site: async events => {
      peak = Math.max(peak, ++busy);
      await sleep(2); busy--;
      batches.push(events.length); seen.push(...events.map(e=>e.sourceEventId));
      return events.map(e=>e.sourceEventId !== "invalid");
    } });
    const bad = { ...events[0], sourceEventId: "invalid" }, last = { ...bad, sourceEventId: "last" };
    journal.record(bad); journal.record(last);
    await until(() => seen.length === 402);
    await journal.close(); journal = undefined;
    assert.deepEqual(seen, [...events,bad,last].map(e=>e.sourceEventId));
    assert.equal(peak, 1); assert.deepEqual(batches,[...Array(16).fill(25), 2]);
    const db = new DatabaseSync(path);
    try { assert.deepEqual(db.prepare("SELECT event_id,held FROM pending").all().map(r=>[r.event_id,r.held]), [["invalid",1]]); }
    finally { db.close(); }
  } finally { await journal?.close(); await rm(dir,{recursive:true,force:true}); }
});

test("Discord and site receipts are independent across a lost send response and restart", async () => {
  const dir = await mkdtemp(join(tmpdir(), "famq-notice-"));
  const path = join(dir, "events.sqlite");
  const {event,notice} = membershipEvent("join",member(0),config,time);
  let posts = 0, siteEvents = 0, recovered = 0;
  let journal = new DiscordEventJournal(path,{
    site: async events => {siteEvents += events.length;return events.map(()=>true);},
    notice: async (_n, previous, beforeSend) => {assert.equal(previous,null);beforeSend();posts++;throw Error("receipt lost");},
  });
  try {
    journal.startNotices(); journal.record(event,notice);
    await until(()=>posts===1 && siteEvents===1); await journal.close();
    journal = new DiscordEventJournal(path,{
      site: async events => {siteEvents+=events.length;return events.map(()=>true);},
      notice: async (_n, previous) => {assert.ok(previous);recovered++;},
    });
    journal.startNotices(); await until(()=>recovered===1);
    journal.record(event,notice); await until(()=>siteEvents===2);
    assert.equal(posts,1); assert.equal(recovered,1);
  } finally { await journal.close(); await rm(dir,{recursive:true,force:true}); }
});

test("welcome retry finds the original after 240 newer messages with the event-time member count", async () => {
  const at = time + 123;
  const {notice} = membershipEvent("leave",member(42),config,at);
  assert.ok(notice);
  let sent=0,pages=0;
  const messages: Array<{id:string;author:{id:string};createdTimestamp:number;embeds:unknown[]}>=[];
  const channel={id:config.channelId,isTextBased:()=>true,isSendable:()=>true,permissionsFor:()=>({has:()=>true}),
    send:async (payload:{embeds:Array<{toJSON(): {description:string;timestamp:string}}> ; enforceNonce:boolean;nonce:string})=>{
      const embed=payload.embeds[0].toJSON();assert.match(embed.description,/Всего участников — 43/);
      assert.equal(embed.timestamp,notice.occurredAt);assert.equal(payload.enforceNonce,true);assert.equal(payload.nonce.length,24);
      const received = { ...embed, timestamp: embed.timestamp.replace("Z", "000+00:00") };
      messages.push({id:"original",author:{id:"bot"},createdTimestamp:at,embeds:[received]});sent++;
    },messages:{fetch:async({before}:{before?:string})=>{
      pages++;const start=before?messages.findIndex(m=>m.id===before)+1:0;
      return new Collection(messages.slice(start,start+100).map(m=>[m.id,m]));
    }}};
  const guild={client:{user:{id:"bot"}},channels:{fetch:async()=>channel}} as unknown as Guild;
  await deliverMemberNotice(guild,notice,null,()=>{});
  messages.unshift(...Array.from({length:240},(_,i)=>({id:String(i),author:{id:"other"},createdTimestamp:time+1000,embeds:[]})));
  await deliverMemberNotice(guild,notice,at,()=>assert.fail("unnecessary send"));
  assert.equal(sent,1);assert.equal(pages,3);
});

test("similar history entries cannot confirm a different bot notice", async () => {
  const { notice } = membershipEvent("leave", member(42), config, time + 123);
  assert.ok(notice);
  let original = { description: "", timestamp: "" };
  let posts = 0;
  const channel = {
    isTextBased: () => true, isSendable: () => true, permissionsFor: () => ({ has: () => true }),
    send: async (body: { embeds: Array<{ toJSON(): typeof original }> }) => { original = body.embeds[0].toJSON(); posts++; },
    messages: { fetch: async () => new Collection([
      ["other author", { author: { id: "other" }, embeds: [original] }],
      ["other instant", { author: { id: "bot" }, embeds: [{ ...original, timestamp: new Date(time + 124).toISOString() }] }],
      ["other event", { author: { id: "bot" }, embeds: [{ ...original, description: "другой участник" }] }],
    ]) },
  };
  const guild = { client: { user: { id: "bot" } }, channels: { fetch: async () => channel } } as unknown as Guild;
  await deliverMemberNotice(guild, notice, null, () => {});
  await deliverMemberNotice(guild, notice, time, () => {});
  assert.equal(posts, 2);
});

test("channel changes create one voice log each and mute-only events create none", () => {
  const m=member(1);
  const state=(channelId:string|null)=>({id:m.id,member:m,guild:m.guild,channelId}) as VoiceState;
  const a=state(null),b=state("890000000000000007"),c=state("890000000000000008");
  assert.deepEqual([voiceChannelEvent(a,b),voiceChannelEvent(b,c),voiceChannelEvent(c,a)].map(e=>e?.metadata.event),["VOICE_JOINED","VOICE_MOVED","VOICE_LEFT"]);
  assert.equal(voiceChannelEvent(b,b),null);
});

test("site accepts only corresponding acknowledgements and can talk to a single-event server during upgrade", async () => {
  const event=membershipEvent("join",member(1),config,time).event;
  await assert.rejects(sendLogBatch(site,[event],async()=>Response.json({results:[{sourceEventId:"other",accepted:true}]})));
  await assert.rejects(sendLogBatch(site,[event],async()=>new Response(null,{status:429,headers:{"Retry-After":"2"}})),{retryAfterMs:2000});
  const seen:unknown[]=[];
  assert.deepEqual(await sendLogBatch(site,[event],async(_url,init)=>{
    const body=JSON.parse(String(init?.body));seen.push(body);
    if(body.events)return Response.json({error:"type is required."},{status:400});
    return Response.json({accepted:true,id:"stored"},{status:201});
  }),[true]);assert.equal(seen.length,2);
});

test("bursty access updates preserve each final revocation with one in-flight request and bounded batches", async () => {
  const batches:AccessObservation[][]=[];let busy=0,peak=0;
  const scheduler=new GatewayAccessSync(async batch=>{
    peak=Math.max(peak,++busy);await sleep(2);batches.push(batch);busy--;return true;
  });
  try {
    const observedAt=new Date().toISOString();
    for(let i=0;i<200;i++){
      const base={discordId:member(i).id,trigger:"ROLE_UPDATE" as const,observedAt};
      scheduler.add({...base,roleIds:["role"]});scheduler.add({...base,roleIds:[]});
    }
    await until(()=>batches.flat().length===200);
    assert.equal(peak,1);assert.deepEqual(batches.map(b=>b.length),[50,50,50,50]);
    assert.ok(batches.flat().every(item=>!item.roleIds.length));
  } finally {scheduler.stop();}
});

test("access uses the last of several same-millisecond changes while the preceding request is in flight", async () => {
  let finish!: () => void;
  const blocked = new Promise<void>(resolve => { finish = resolve; });
  const sent: AccessObservation[] = [];
  const scheduler = new GatewayAccessSync(async batch => {
    sent.push(...batch);
    if (sent.length === 1) await blocked;
    return true;
  });
  try {
    const snapshot = { discordId: member(7).id, observedAt: new Date().toISOString(), trigger: "ROLE_UPDATE" as const };
    scheduler.add({ ...snapshot, roleIds: ["initial"] });
    await until(() => sent.length === 1);
    scheduler.add({ ...snapshot, roleIds: ["temporary"] });
    scheduler.add({ ...snapshot, roleIds: [] });
    finish(); await until(() => sent.length === 2);
    assert.deepEqual(sent[1].roleIds, []);
    assert.ok(sent[1].observedAt > sent[0].observedAt);
  } finally { finish(); scheduler.stop(); }
});

test("leave notices use a separate channel even without welcomes and ignore bots", (t) => {
  const previous = process.env.LEAVE_DISCORD_IDCHANNEL;
  t.after(() => {
    if (previous === undefined) delete process.env.LEAVE_DISCORD_IDCHANNEL;
    else process.env.LEAVE_DISCORD_IDCHANNEL = previous;
  });
  const user = member(42);
  const noWelcome = { ...config, channelId: null };
  process.env.LEAVE_DISCORD_IDCHANNEL = "1585680048227356672";
  for (const welcome of [config, noWelcome]) {
    const leave = loadLeaveConfig(welcome);
    assert.equal(membershipEvent("leave", user, leave).notice?.channelId, "1585680048227356672");
    assert.equal(membershipEvent("join", user, welcome).notice?.channelId, welcome.channelId ?? undefined);
  }
  const bot = member(43);
  Object.assign(bot.user, { bot: true });
  assert.equal(membershipEvent("leave", bot, loadLeaveConfig(config)).notice, undefined);
  delete process.env.LEAVE_DISCORD_IDCHANNEL;
  assert.equal(loadLeaveConfig(config).channelId, config.channelId);
  assert.equal(loadLeaveConfig(noWelcome).channelId, null);
});
