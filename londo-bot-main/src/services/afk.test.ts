import test from "node:test";import assert from "node:assert/strict";import {Collection,DiscordAPIError,MessageFlags,type Guild,type TextChannel} from "discord.js";import {publishVacationPanel,afkModal,afkPanel,checkAfkRole,syncAfkRoles,AfkManager} from "./afk.js";
const roleId="123456789012345678",user="223456789012345678";const roles={fam:"fam",memphis:"memphis",phoenix:"phoenix"};
function fixture(){process.env.FAMILY_HOLIDAY_ROLE_ID=roleId;const cache=new Collection<string,unknown>([["fam",{}],["memphis",{}],["phoenix",{}]]);let grants=0,removals=0;const member={roles:{cache,add:async(id:string)=>{grants++;cache.set(id,{});},remove:async(id:string)=>{removals++;cache.delete(id);}}};const role={id:roleId,managed:false,editable:true,comparePositionTo:()=>-1};const guild={id:"guild",members:{fetch:async()=>member,fetchMe:async()=>({permissions:{has:()=>true},roles:{highest:{}}})},roles:{fetch:async()=>role}} as unknown as Guild;return{guild,member,cache,counts:()=>({grants,removals}),body:{discordUserId:user,known:[roleId],desired:[roleId],grants:[{family:"MEMPHIS" as const,roleId}]}};}
test("AFK panel offers Memphis approval actions and modal has bounded required fields",()=>{const panel=afkPanel();const json=JSON.stringify(panel);assert.equal(panel.flags,MessageFlags.IsComponentsV2);assert.equal(panel.components[0].toJSON().components.filter(c=>c.type===9).length,3);assert.match(json,/# Отпуск/);assert.doesNotMatch(json,/EmbedBuilder|Уйти в AFK/);for(const id of ["afk:apply","afk:list","afk:exit"])assert.ok(json.includes(id));const modal=afkModal("MEMPHIS").toJSON();assert.equal(modal.custom_id,"afk:submit:MEMPHIS");assert.equal(modal.title,"Заявка на отпуск");assert.ok(JSON.stringify(modal).includes("Срок / дата окончания"));assert.equal(modal.components.length,2);assert.match(JSON.stringify(modal),/1000/);});
test("approval role check rejects wrong family and unassignable roles",async()=>{const f=fixture();assert.equal((await checkAfkRole(f.guild,roles,user,"MEMPHIS")).code,"OK");f.cache.delete("memphis");assert.equal((await checkAfkRole(f.guild,roles,user,"MEMPHIS")).code,"WRONG_FAMILY");});
test("role grant is idempotent and shared role survives one family ending",async()=>{const f=fixture();await syncAfkRoles(f.guild,roles,f.body);await syncAfkRoles(f.guild,roles,f.body);assert.equal(f.counts().grants,1);await syncAfkRoles(f.guild,roles,{...f.body,grants:[]});assert.equal(f.counts().removals,0);await syncAfkRoles(f.guild,roles,{...f.body,desired:[],grants:[]});await syncAfkRoles(f.guild,roles,{...f.body,desired:[],grants:[]});assert.equal(f.counts().removals,1);});
test("failed or ambiguous grant compensates newly acquired role",async()=>{const f=fixture();f.member.roles.add=async id=>{f.cache.set(id,{});throw Error("lost response");};assert.equal((await syncAfkRoles(f.guild,roles,f.body)).code,"GRANT_FAILED");assert.equal(f.cache.has(roleId),false);});
test("unsafe role IDs cannot be injected through internal sync",async()=>{const f=fixture();await assert.rejects(syncAfkRoles(f.guild,roles,{...f.body,known:["fam"],desired:["fam"]}));});
test("restart/expiration worker resumes from site DB, tolerates failures",async()=>{const f=fixture();class Manager extends AfkManager{calls=0;override async request<T>():Promise<T>{this.calls++;return {} as T;}}const manager=new Manager(f.guild,{siteUrl:"http://localhost",apiSecret:"test"});manager.start();await new Promise(resolve=>setTimeout(resolve,10));manager.stop();assert.equal(manager.calls,1);await manager.tick();assert.equal(manager.calls,2);});

test("modal submission sends request only, duplicate error is ephemeral",async()=>{const f=fixture();const calls:object[]=[],replies:unknown[]=[];class Manager extends AfkManager{override async request<T>(body:object):Promise<T>{calls.push(body);return{message:"Заявка на отпуск отправлена на рассмотрение."} as T;}}const manager=new Manager(f.guild,{siteUrl:"http://localhost",apiSecret:"test"});const i={isChatInputCommand:()=>false,isButton:()=>false,isStringSelectMenu:()=>false,isModalSubmit:()=>true,customId:"afk:submit:MEMPHIS",guildId:"guild",user:{id:user},id:"333333333333333333",fields:{getTextInputValue:(key:string)=>key==="duration"?"60":"reason"},deferred:false,reply:async(value:unknown)=>{replies.push(value);},deferReply:async()=>{i.deferred=true;},editReply:async(value:unknown)=>{replies.push(value);}};await manager.handleInteraction(i as unknown as import("discord.js").Interaction);assert.equal((calls[0] as {operation:string}).operation,"SUBMIT");assert.equal(f.counts().grants,0);assert.match(String(replies[0]),/отправлена/);manager.request=async()=>{throw Error("У вас уже есть заявка на отпуск, ожидающая рассмотрения.");};await manager.handleInteraction(i as unknown as import("discord.js").Interaction);assert.match(JSON.stringify(replies.at(-1)),/ожидающая рассмотрения/);});
test("active list does not expose reasons; user exit uses own active family",async()=>{const f=fixture();const replies:unknown[]=[];let ended=false;class Manager extends AfkManager{override async request<T>(body:object):Promise<T>{if((body as {operation:string}).operation==="END"){ended=true;return{message:"Отпуск завершён. Роль отпуска снята."} as T;}return{families:["MEMPHIS"],ownFamilies:["MEMPHIS"],active:[{discordUserId:user,family:"MEMPHIS",endAt:new Date().toISOString(),identity:{displayName:"Player",gameNickname:null}}]} as T;}}const manager=new Manager(f.guild,{siteUrl:"http://localhost",apiSecret:"test"});const i={isChatInputCommand:()=>false,isButton:()=>true,isStringSelectMenu:()=>false,isModalSubmit:()=>false,customId:"afk:list",guildId:"guild",user:{id:user},deferred:true,deferReply:async()=>undefined,editReply:async(value:unknown)=>{replies.push(value);}};await manager.handleInteraction(i as unknown as import("discord.js").Interaction);assert.match(JSON.stringify(replies[0]),/Player/);assert.doesNotMatch(JSON.stringify(replies[0]),/reason|reviewer/);i.customId="afk:exit";await manager.handleInteraction(i as unknown as import("discord.js").Interaction);assert.equal(ended,true);assert.equal(replies.at(-1),"Отпуск завершён. Роль отпуска снята.");});


function panelFixture(legacy = false, rejectConversion = false) {
  type Payload = { components: unknown[]; flags: number; embeds?: unknown[]; content?: null };
  const messages = new Collection<string, {id:string;author:{id:string};embeds:{footer?:{text:string}}[];components:unknown[];flags:{has:(flag:number)=>boolean};edit:(payload:Payload)=>Promise<unknown>;delete:()=>Promise<unknown>}>();
  let sends=0, edits=0, deletes=0, failSend=false;let lastEdit:Payload|undefined;
  function message(id:string,isLegacy:boolean) {
    let v2=!isLegacy;
    const m={id,author:{id:"bot"},embeds:isLegacy?[{footer:{text:"londo-afk-approval"}}]:[],components:isLegacy?[]:afkPanel().components as unknown[],flags:{has:()=>v2},edit:async(payload:Payload)=>{edits++;lastEdit=payload;if(rejectConversion&&!v2)throw new DiscordAPIError({code:50035,message:"Invalid form body"},50035,400,"PATCH","https://discord.test",{});m.components=payload.components;m.embeds=[];v2=true;return m;},delete:async()=>{deletes++;messages.delete(id);}};
    messages.set(id,m);return m;
  }
  if(legacy)message("old",true);
  const channel={messages:{fetch:async()=>messages},send:async()=>{sends++;if(failSend)throw Error("Cannot send");return message("new"+sends,false);}} as unknown as TextChannel;
  return {channel,messages,counts:()=>({sends,edits,deletes}),lastEdit:()=>lastEdit,fail:()=>{failSend=true;}};
}
test("vacation setup creates once then edits the existing V2 panel",async()=>{const f=panelFixture();await publishVacationPanel(f.channel,"bot");await publishVacationPanel(f.channel,"bot");assert.deepEqual(f.counts(),{sends:1,edits:1,deletes:0});assert.equal(f.messages.size,1);});
test("legacy AFK embed upgrades in place with cleared embeds/content",async()=>{const f=panelFixture(true);await publishVacationPanel(f.channel,"bot");assert.deepEqual(f.counts(),{sends:0,edits:1,deletes:0});assert.deepEqual(f.lastEdit()?.embeds,[]);assert.equal(f.lastEdit()?.content,null);assert.equal(f.lastEdit()?.flags,MessageFlags.IsComponentsV2);});
test("legacy conversion fallback creates replacement before deleting old panel",async()=>{const f=panelFixture(true,true);await publishVacationPanel(f.channel,"bot");await publishVacationPanel(f.channel,"bot");assert.deepEqual(f.counts(),{sends:1,edits:2,deletes:1});assert.equal(f.messages.size,1);});
test("failed replacement send preserves the old panel",async()=>{const f=panelFixture(true,true);f.fail();await assert.rejects(publishVacationPanel(f.channel,"bot"));assert.equal(f.counts().deletes,0);assert.equal(f.messages.has("old"),true);});

test("vacation setup finds its panel beyond 200 newer messages and requires readable history before creating one", async () => {
  const existing = panelFixture(true);
  const older = existing.messages.get("old")!;
  const chatter = Array.from({ length: 200 }, (_, i) => ({ ...older, id: String(i), author: { id: "member" } }));
  const history = [...chatter, older];
  let readable = false;
  const pages: (string | undefined)[] = [];
  const channel = { ...existing.channel, id: "vacation", permissionsFor: () => ({ has: () => readable }),
    messages: { fetch: async ({ before }: { before?: string }) => {
      pages.push(before);
      const start = before ? history.findIndex(m => m.id === before) + 1 : 0;
      return new Collection(history.slice(start, start + 100).map(m => [m.id, m]));
    } },
  } as unknown as TextChannel;
  await assert.rejects(publishVacationPanel(channel, "bot"), /history/i);
  assert.deepEqual(pages, []);
  readable = true;
  await publishVacationPanel(channel, "bot");
  assert.deepEqual(pages, [undefined, "99", "199"]);
  assert.deepEqual(existing.counts(), { sends: 0, deletes: 0, edits: 1 });
});

test("an obsolete vacation button or mismatched control never ends an active leave", async () => {
  const f = fixture();
  const requests: string[] = [];
  class Manager extends AfkManager {
    override async request<T>(body: { operation: string }): Promise<T> {
      requests.push(body.operation);
      return { families: ["MEMPHIS"], ownFamilies: ["MEMPHIS"], active: [], message: "ended" } as T;
    }
  }
  const manager = new Manager(f.guild, { siteUrl: "http://localhost", apiSecret: "test" });
  for (const [kind, customId] of [["button", "afk:obsolete"], ["select", "afk:exit"], ["modal", "afk:submit:PHOENIX"]]) {
    const replies: unknown[] = [];
    const i = { guildId: "guild", user: { id: user }, customId, values: ["MEMPHIS"], fields: { getTextInputValue: () => "" },
      isChatInputCommand: () => false, isButton: () => kind === "button", isStringSelectMenu: () => kind === "select", isModalSubmit: () => kind === "modal",
      deferReply: async () => {}, editReply: async (value: unknown) => { replies.push(value); }, reply: async (value: unknown) => { replies.push(value); } };
    assert.equal(await manager.handleInteraction(i as unknown as import("discord.js").Interaction), true);
    assert.equal(replies.length, 1);
  }
  assert.deepEqual(requests, []);
});

test("400 active vacations fit in one private response with every participant in the attachment", async () => {
  const f = fixture();
  const active = Array.from({ length: 400 }, (_, i) => ({ family: "MEMPHIS", endAt: "2026-12-10T19:00:00Z", identity: { displayName: "Player" + i } }));
  class Manager extends AfkManager { override async request<T>() { return { families: ["MEMPHIS"], active } as T; } }
  let file = "", edits = 0, followups = 0;
  const i = { guildId: "guild", customId: "afk:list", user: { id: user }, isChatInputCommand: () => false,
    isButton: () => true, isStringSelectMenu: () => false, isModalSubmit: () => false, deferred: true,
    deferReply: async ({ flags }: { flags: number }) => assert.equal(flags, 64),
    editReply: async (v: { content: string; files?: { attachment: Buffer }[] }) => { edits++; assert.ok(v.content.length <= 2000); file = v.files?.[0].attachment.toString("utf8") ?? ""; },
    followUp: async () => { followups++; } };
  await new Manager(f.guild, { siteUrl: "http://localhost", apiSecret: "test" }).handleInteraction(i as unknown as import("discord.js").Interaction);
  assert.equal(edits, 1); assert.equal(followups, 0);
  assert.deepEqual([...file.matchAll(/Player\d+/g)].map(m => m[0]), active.map(a => a.identity.displayName));
  assert.match(file, /22:00/);
});

test("overlapping vacation setup calls share one search and publication", async () => {
  const f = panelFixture();
  await Promise.all(Array.from({ length: 20 }, () => publishVacationPanel(f.channel, "bot")));
  assert.deepEqual(f.counts(), { sends: 1, edits: 0, deletes: 0 });
  await publishVacationPanel(f.channel, "bot");
  assert.equal(f.counts().edits, 1);
});

test("vacation role distinguishes missing permissions, hierarchy and invalid configuration", async () => {
  const f = fixture();
  const role = await f.guild.roles.fetch(roleId);
  Object.assign(role!, {editable:false});
  assert.equal((await checkAfkRole(f.guild,roles,user,"MEMPHIS")).code,"ROLE_HIERARCHY");
  Object.assign(f.guild.members, {fetchMe:async()=>({permissions:{has:()=>false}})});
  assert.equal((await checkAfkRole(f.guild,roles,user,"MEMPHIS")).code,"ROLE_PERMISSION");
  const saved = process.env.MEMPHIS_HOLIDAY_ROLE_ID;
  try {
    process.env.MEMPHIS_HOLIDAY_ROLE_ID="bad";
    assert.equal((await checkAfkRole(f.guild,roles,user,"MEMPHIS")).code,"HOLIDAY_ROLE_NOT_CONFIGURED");
  } finally {
    if (saved === undefined) delete process.env.MEMPHIS_HOLIDAY_ROLE_ID;
    else process.env.MEMPHIS_HOLIDAY_ROLE_ID=saved;
  }
});
