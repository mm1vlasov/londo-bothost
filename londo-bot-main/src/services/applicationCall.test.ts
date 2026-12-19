import { test } from "node:test";
import assert from "node:assert/strict";
import { ChannelType, Collection, type Guild } from "discord.js";
import { prepareInterview, type Application } from "./applicationCall.js";
import type { ApplicationConfig } from "../types/family.js";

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
