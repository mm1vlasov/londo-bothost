import test from "node:test";
import assert from "node:assert/strict";
import { ChannelType, Collection, type Guild } from "discord.js";
import { ApplicationNotifications, notificationMessage } from "./notifications.js";

const channels = { MEMPHIS: "800000000000000001" };
const items = ["MEMPHIS" as const].flatMap((family) => ["join", "promotion", "vacation"].map((kind) => ({ eventId: family + kind, family, channelId: channels[family], roleId: null, title: family + kind, path: `/${family.toLowerCase()}/`, userId: "800000000000000010" })));

test("notification is an embed with a claim link and no exposed internal event IDs", () => {
  const payload = notificationMessage({ ...items[0], kindLabel: "Заявка", roleId: "800000000000000099" }, "https://londo.test");
  assert.deepEqual(payload.allowedMentions, { parse: [], roles: ["800000000000000099"], users: [] });
  assert.match(payload.content, /<@&800000000000000099>/);
  assert.equal((payload.components[0].components[0].data as { label?: string }).label, "Открыть заявку");
  assert.equal((payload.components[0].components[0].data as { url?: string }).url, "https://londo.test/memphis/?claim=1");
  assert.doesNotMatch(JSON.stringify(payload), /Ссылка на заявку|londo-notification:/);
  assert.throws(() => notificationMessage({ ...items[0], path: "https://other.test" }, "https://londo.test"));
});

test("claimed notification edits the original message into a work-in-progress embed", () => {
  const payload = notificationMessage({ ...items[0], claim: { reviewerId: "800000000000000099", reviewerName: "Иван Рекрутов" } }, "https://londo.test");
  assert.match(payload.content, /<@800000000000000099>/);
  assert.match(payload.embeds[0].data.title ?? "", /В работе/);
  assert.deepEqual(payload.components, []);
  assert.deepEqual(payload.allowedMentions, { parse: [], roles: [], users: ["800000000000000099"] });
});

test("resolved notification edits the original message into a decision embed", () => {
  const payload = notificationMessage({ ...items[0], resolution: { status: "REJECTED", reviewerId: "800000000000000099", reviewerName: "Иван Рекрутов", reason: "Недостаточно данных", resolvedAt: "2026-10-16T10:00:00.000Z" } }, "https://londo.test");
  assert.match(payload.content, /<@800000000000000099>/);
  assert.match(payload.embeds[0].data.title ?? "", /Рассмотрено/);
  assert.match(JSON.stringify(payload.embeds[0].data.fields), /Недостаточно данных/);
  assert.deepEqual(payload.components, []);
});

test("Memphis notifications preserve the configured channel and retries recover sent messages", async () => {
  const sent: { family: string; content: string }[] = [], ack: string[] = [];
  const channelMap = new Map(Object.entries(channels).map(([family, id]) => { const messages = new Collection<string, { id: string; content: string; nonce: string; author: { id: string } }>(); return [id, { id, type: ChannelType.GuildText, permissionsFor: () => ({ has: () => true }), messages: { fetch: async () => messages }, send: async (payload: { content: string; nonce: string }) => { assert.ok(payload.content.includes(family)); const message = { id: String(sent.length + 1), content: payload.content, nonce: payload.nonce, author: { id: "bot" } }; messages.set(message.id, message); sent.push({ family, content: payload.content }); return message; } }]; }));
  const guild = { id: "guild", client: { user: { id: "bot" } }, members: { fetchMe: async () => ({}) }, channels: { fetch: async (id: string) => channelMap.get(id) } } as unknown as Guild;
  class Manager extends ApplicationNotifications { override async request<T>(body: object): Promise<T> { const value = body as { operation: string; eventId: string; family: string; channelId: string }; if (value.operation === "QUEUE_PAGE") return { items, nextCursor: null } as T; assert.equal(value.channelId, channels[value.family as keyof typeof channels]); ack.push(value.eventId); return {} as T; } }
  const manager = new Manager(guild, { siteUrl: "https://londo.test", apiSecret: "test" });
  await Promise.all([manager.tick(), manager.tick()]);
  assert.equal(sent.length, 3); await manager.tick(); assert.equal(sent.length, 3); assert.equal(ack.length, 6);
});

test("recruit links use the configured public site while the worker reads its internal API", async () => {
  const previous = process.env.PUBLIC_SITE_URL;
  process.env.PUBLIC_SITE_URL = "https://family.example";
  const item = { ...items[0], eventId: "event-1", kindLabel: "Заявка", path: "/applications/memphis/app-1", createdAt: new Date().toISOString() };
  let sentUrl = "", sends = 0;
  const messages = new Collection<string, { id: string; author: { id: string }; embeds: { url: string }[]; components: []; createdTimestamp: number }>();
  const channel = {
    type: ChannelType.GuildText, id: item.channelId, permissionsFor: () => ({ has: () => true }),
    messages: { fetch: async () => messages },
    send: async (payload: ReturnType<typeof notificationMessage>) => {
      sentUrl = (payload.components[0].components[0].data as { url: string }).url;
      sends++;
      messages.set("card", { id: "card", author: { id: "bot" }, embeds: [{ url: payload.embeds[0].data.url! }], components: [], createdTimestamp: Date.now() });
      return { id: "card" };
    },
  };
  class Manager extends ApplicationNotifications {
    receipts = 0;
    override async request<T>(body: { operation: string }): Promise<T> {
      if (body.operation === "QUEUE_PAGE") return { items: [item], nextCursor: null } as T;
      assert.equal(body.operation, "RECEIPT");
      if (++this.receipts === 1) throw Error("receipt lost");
      return {} as T;
    }
  }
  try {
    const guild = { client: { user: { id: "bot" } }, members: { fetchMe: async () => ({}) }, channels: { fetch: async () => channel } } as unknown as Guild;
    const worker = new Manager(guild, { siteUrl: "http://127.0.0.1:3000", apiSecret: "test" });
    await worker.tick();
    await worker.tick();
    assert.equal(sentUrl, "https://family.example/applications/memphis/app-1?claim=1");
    assert.equal(sends, 1);
    assert.equal(worker.receipts, 2);
  } finally {
    if (previous === undefined) delete process.env.PUBLIC_SITE_URL; else process.env.PUBLIC_SITE_URL = previous;
  }
});

test("a stale notification receipt cannot turn the leaderboard into an application decision", async () => {
  const writes: string[] = [];
  const board = { id: "board", embeds: [{ footer: { text: "Обновляется автоматически · LONDO" } }], edit: async () => { writes.push("edit"); } };
  const channel = { id: channels.MEMPHIS, type: ChannelType.GuildText, permissionsFor: () => ({ has: () => true }), messages: { fetch: async () => board } };
  const guild = { members: { fetchMe: async () => ({}) }, channels: { fetch: async () => channel } } as unknown as Guild;
  class Notifications extends ApplicationNotifications {
    override async request<T>(body: object): Promise<T> {
      const operation = (body as { operation: string }).operation;
      if (operation === "QUEUE_PAGE") return { items: [{ ...items[0], mode: "UPDATE", messageId: board.id, resolution: { status: "REJECTED" } }], nextCursor: null } as T;
      writes.push(operation); return {} as T;
    }
  }
  await new Notifications(guild, { siteUrl: "https://londo.test", apiSecret: "test" }).tick();
  assert.deepEqual(writes, []);
});

test("deleted join removes only its channels and verified recruiter card, retries permission errors",async()=>{
 const deleted:string[]=[], ack:string[]=[];
 const job={id:"app12",user:items[0].userId,text:"text",voice:"voice",channel:"staff",message:"card"};
 const common={permissionsFor:()=>({has:()=>true})};
 let deny=true;
 const card={author:{id:"bot"},embeds:[{url:"https://site.test/applications/memphis/app12",fields:[{name:"Участник",value:"<@"+job.user+">"}]}],delete:async()=>{if(deny)throw {code:50013};deleted.push("card");}};
 const guild={client:{user:{id:"bot"}},members:{me:{permissions:{has:()=>true}}},channels:{fetch:async(id:string)=>{
   if(deleted.includes(id))return null;
   if(id==="text")return {...common,type:ChannelType.GuildText,topic:"londo-application:app12",delete:async()=>deleted.push(id)};
   if(id==="voice")return {...common,type:ChannelType.GuildVoice,parentId:"category",permissionOverwrites:{cache:new Set([job.user])},delete:async()=>deleted.push(id)};
   return {type:ChannelType.GuildText,messages:{fetch:async()=>card}};
 }}} as unknown as Guild;
 class Manager extends ApplicationNotifications {
   override async request<T>(body:{operation:string;key?:string}):Promise<T>{
     if(body.operation==="CLEANUP_ACK")ack.push(body.key!);
     return {items:[],nextCursor:null,cleanup:["c_app","m_event"].filter(key=>!ack.includes(key)).map(key=>({...job,key}))} as T;
   }
 }
 const worker=new Manager(guild,{siteUrl:"https://site.test",apiSecret:"test"},"category");
 await worker.tick();
 assert.deepEqual(deleted,["text","voice"]);
 assert.deepEqual(ack,["c_app"]);
 deny=false;
 card.author.id="someone-else";
 await worker.tick();
 assert.deepEqual(deleted,["text","voice"]);
 card.author.id="bot";
 await worker.tick();
 assert.deepEqual(deleted,["text","voice","card"]);
 assert.deepEqual(ack,["c_app","m_event"]);
});

test("foreign guild cards are skipped separately, transient fetch errors remain pending", async () => {
  const calls: object[] = [];
  let code = "ECONNRESET";
  const guild = {channels:{fetch:async () => { throw Object.assign(new Error(), {code}); }}} as unknown as Guild;
  class Worker extends ApplicationNotifications {
    override async request<T>(body: {operation:string}): Promise<T> {
      if (body.operation === "QUEUE_PAGE") return {items:[], nextCursor:null,
        cleanup:[{key:"m_event",id:"app",channel:"channel",message:"card"}]} as T;
      calls.push(body);
      return {} as T;
    }
  }
  const worker = new Worker(guild,{siteUrl:"https://site.test",apiSecret:"test"});
  await worker.tick();
  assert.deepEqual(calls, []);
  code = "GuildChannelUnowned";
  await worker.tick();
  assert.deepEqual(calls, [{operation:"CLEANUP_FOREIGN_CARD",key:"m_event"}]);
});
