import assert from "node:assert/strict";
import { prepareInterview, type Application } from "./applicationCall.js";
import { once } from "node:events";
import test from "node:test";
import { ChannelType, Collection, PermissionsBitField, type Guild, type OverwriteResolvable } from "discord.js";
import { startApplicationServer } from "./applicationServer.js";
import type { ApplicationConfig } from "../types/family.js";

test("HTTP interview retries recover partial channels, a lost invitation receipt and a bot restart", async () => {
  const ids = { guild: "850000000000000001", bot: "850000000000000002", member: "850000000000000003", staff: "850000000000000004", category: "850000000000000005" };
  const config: ApplicationConfig = { port: 0, applicationChannelId: "", callCategoryId: ids.category, staffRoleIds: { MEMPHIS: [ids.staff] }, acceptRoleIds: { MEMPHIS: [] } };
  type Rule = { id: string; allow: PermissionsBitField; deny: PermissionsBitField };
  type Payload = { embeds: { data: { footer?: { text: string } } }[] };
  type Room = { id: string; type: ChannelType; topic?: string; name: string; parentId: string; permissionOverwrites: { cache: Collection<string, Rule> }; createdTimestamp: number; send: (payload: Payload) => Promise<unknown>; messages: { fetch: () => Promise<Collection<string, unknown>> } };
  const rooms = new Collection<string, Room>();
  const messages = new Collection<string, unknown>();
  let failVoice = true, failMessage = true, createCount = 0, sends = 0;
  const guild = {
    roles: { everyone: { id: ids.guild }, fetch: async () => ({ id: ids.staff }) },
    members: { me: { id: ids.bot, permissions: { has: () => true } }, fetch: async () => ({ id: ids.member }) },
    channels: {
      fetch: async (id?: string) => id ? { id, type: ChannelType.GuildCategory } : rooms,
      create: async (body: { type: ChannelType; name: string; topic?: string; parent: string; permissionOverwrites: OverwriteResolvable[] }) => {
        createCount++;
        const rules = new Collection<string, Rule>();
        for (const raw of body.permissionOverwrites as { id: string; allow?: bigint[]; deny?: bigint[] }[]) {
          rules.set(raw.id, { id: raw.id, allow: new PermissionsBitField(raw.allow), deny: new PermissionsBitField(raw.deny) });
        }
        const id = String(850000000000000100n + BigInt(createCount));
        const room: Room = { id, type: body.type, name: body.name, topic: body.topic, parentId: body.parent, createdTimestamp: Date.now(),
          permissionOverwrites: { cache: rules }, messages: { fetch: async () => messages },
          send: async payload => {
            sends++;
            messages.set("message", { id: "message", author: { id: ids.bot }, embeds: payload.embeds.map(e => e.data), createdTimestamp: Date.now() });
            if (failMessage) { failMessage = false; throw Error("response lost after send"); }
            return { id: "message" };
          },
        };
        rooms.set(id, room);
        if (body.type === ChannelType.GuildVoice && failVoice) { failVoice = false; throw Error("response lost after create"); }
        return room;
      },
    },
  } as unknown as Guild;
  const app = { id: "qa-interview", family: "MEMPHIS", discordUserId: ids.member, discordUsername: "member", discordDisplayName: "Member", discordTextChannelId: null, discordVoiceChannelId: null };
  const secret = "fixture";
  async function withServer(run: (call: () => Promise<Response>) => Promise<void>) {
    const server = startApplicationServer(guild, config, { fam: ids.guild, memphis: ids.staff }, secret);
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    try {
      await run(() => fetch(`http://127.0.0.1:${address.port}/internal/applications/${app.id}/call`, {
        method: "POST", headers: { "x-londo-bot-secret": secret, "content-type": "application/json" }, body: JSON.stringify({ application: app }),
      }));
    } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
  }
  await withServer(async call => { assert.equal((await call()).status, 503); });
  assert.equal(rooms.size, 2);
  await withServer(async call => { assert.equal((await call()).status, 503); });
  await withServer(async call => {
    const responses = await Promise.all([call(), call()]);
    assert.ok(responses.every(response => response.ok));
    assert.deepEqual(await responses[0].json(), await responses[1].json());
  });
  assert.equal(createCount, 2);
  assert.equal(sends, 1);
  rooms.first()!.permissionOverwrites.cache.delete(ids.guild);
  await withServer(async call => { const r = await call(); assert.equal(r.status, 503); assert.equal((await r.json()).code, "CALL_CHANNEL_MISMATCH"); });
  assert.equal(sends, 1);
});

test("interview recovers old channels and a rejected embed without duplicate invitations", async () => {
  const app: Application = { id:"case12345", family:"MEMPHIS", discordUserId:"candidate", discordUsername:"alice",
    discordDisplayName:"Alice", discordTextChannelId:null, discordVoiceChannelId:null,
    answers:{oocAge:"20",joinReason:"friends",discoverySource:"friends",charactersScreenshotUrl:"https://test",gameNicknameStatic:"Alice | 123"} };
  const cache = new Collection(["guild","candidate","bot","staff"].map(id =>
    [id,{id,allow:{has:()=>id!=="guild"},deny:{has:()=>id==="guild"}}] as const));
  const common = {parentId:"category",createdTimestamp:1,permissionOverwrites:{cache},async setName(this:{name:string},name:string){this.name=name;}};
  const messages = new Collection<string,{id:string;content:string;author:{id:string};embeds:never[]}>();
  const text = {...common,id:"text",type:ChannelType.GuildText,name:"app-alice-12345",topic:"londo-application:"+app.id,
    messages:{fetch:async()=>messages},async send(payload:{content:string;embeds?:unknown[]}) {
      if(payload.embeds) throw {code:50035};
      messages.set(String(messages.size),{id:"receipt",content:payload.content,author:{id:"bot"},embeds:[]});
    }};
  const voice = {...common,id:"voice",type:ChannelType.GuildVoice,name:"call-alice-12345"};
  const guild = {members:{me:{id:"bot",permissions:{has:()=>true}},fetch:async()=>({id:"candidate"})},
    roles:{everyone:{id:"guild"},fetch:async()=>({})},
    channels:{fetch:async(id?:string)=>id?{type:ChannelType.GuildCategory,id}:[text,voice]}} as unknown as Guild;
  const config = {callCategoryId:"category",staffRoleIds:{MEMPHIS:["staff"]}} as unknown as ApplicationConfig;
  for(let i=0;i<2;i++) assert.deepEqual(await prepareInterview(guild,config,app),{textChannelId:"text",voiceChannelId:"voice"});
  assert.equal(text.name,"заявка-alice");
  assert.equal(voice.name,"Заявка alice");
  assert.equal(messages.size,1);
  assert.match(messages.first()!.content,/Alice \| 123/);
  assert.doesNotMatch(messages.first()!.content,/https:\/\/test/);
});
