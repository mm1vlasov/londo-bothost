import assert from "node:assert/strict";
import test from "node:test";
import type {Guild,Interaction} from "discord.js";
import {Collection, MessageFlags} from "discord.js";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {applicationSiteUrl,createApplicationPanel,handleApplicationInteraction,ensureApplicationPanel,isApplicationPanelMessage} from "./applicationPanel.js";
import {applicationMembership,applicationMemberRoles} from "./applicationMembership.js";
import {validateApplicationAnswers} from "./applicationIntake.js";
test("application panel explains the joining process and links to the application form",()=>{const panel=createApplicationPanel("https://londo.example");assert.equal(panel.flags,MessageFlags.IsComponentsV2);const text=JSON.stringify(panel);assert.match(text,/https:\/\/londo.example\/apply/);assert.match(text,/Стань частью семьи LONDO/);assert.match(text,/Дождись ответа/);assert.match(text,/Заполнить анкету/);assert.ok(!text.includes("londo-application-panel"));assert.ok(!("embeds" in panel));});
test("application panel recognizer finds current V2 panels and ignores other authors or content",()=>{const panel=createApplicationPanel("https://londo.example");const message={author:{id:"bot"},embeds:[],components:panel.components} as unknown as import("discord.js").Message;assert.equal(isApplicationPanelMessage(message,"bot"),true);assert.equal(isApplicationPanelMessage(message,"other"),false);assert.equal(isApplicationPanelMessage({...message,components:[]},"bot"),false);});
test("invalid public URL never creates a broken Discord button",()=>{for(const url of ["","http://example.com","https://localhost","https://127.0.0.1"]){assert.equal(applicationSiteUrl(url),null);assert.throws(()=>createApplicationPanel(url));}});
test("local HTTP URLs are allowed only outside production",()=>{const old=process.env.NODE_ENV;try{process.env.NODE_ENV="development";assert.equal(applicationSiteUrl("http://localhost:3000"),"http://localhost:3000/apply");assert.equal(applicationSiteUrl("http://127.0.0.1:3000"),"http://127.0.0.1:3000/apply");assert.equal(applicationSiteUrl("http://192.168.1.2:3000"),null);process.env.NODE_ENV="production";assert.equal(applicationSiteUrl("http://localhost:3000"),null);}finally{if(old===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=old;}});
test("legacy select/button/open modal all return migration reply without submission",async()=>{
 const old=process.env.PUBLIC_SITE_URL;process.env.PUBLIC_SITE_URL="https://londo.example";
 try{for(const kind of ["select","button","modal"]){let reply:unknown;const i={isStringSelectMenu:()=>kind==="select",isButton:()=>kind==="button",isModalSubmit:()=>kind==="modal",customId:kind==="modal"?"londo:applications:modal:MEMPHIS":"londo:applications:family-select",reply:async(v:unknown)=>{reply=v;}};assert.equal(await handleApplicationInteraction(i as unknown as Interaction),true);assert.match(JSON.stringify(reply),/Подача заявок перенесена/);assert.match(JSON.stringify(reply),/https:\/\/londo.example\/apply/);}}finally{if(old===undefined)delete process.env.PUBLIC_SITE_URL;else process.env.PUBLIC_SITE_URL=old;}
});
test("missing URL skips publication including on repeated startup",async()=>{const old=process.env.PUBLIC_SITE_URL;delete process.env.PUBLIC_SITE_URL;try{const guild={} as Guild;assert.equal(await ensureApplicationPanel(guild,"channel"),null);assert.equal(await ensureApplicationPanel(guild,"channel"),null);}finally{if(old!==undefined)process.env.PUBLIC_SITE_URL=old;}});
test("membership does not require roles and distinguishes unknown member from outage",async()=>{
 for(const outcome of [null,10007,50013]){const guild={id:process.env.DISCORD_GUILD_ID!,members:{fetch:async()=>{if(outcome)throw {code:outcome};return {roles:[]};}}} as unknown as Guild;assert.deepEqual(await applicationMembership(guild,"123456789012345678"),{status:outcome===null?"MEMBER":outcome===10007?"NOT_MEMBER":"UNAVAILABLE"});}
});

test("application nickname is kept whole and limited to Discord's 32-character nickname size",()=>{
 const answers={gameNicknameStatic:"Londo Player | 123",oocAge:"20",joinReason:"Хочу вступить",discoverySource:"Discord",charactersScreenshotUrl:"https://example.com/characters.png"};
 assert.equal(validateApplicationAnswers(answers)?.gameNicknameStatic,answers.gameNicknameStatic);
 assert.equal(validateApplicationAnswers({...answers,gameNicknameStatic:"Н".repeat(33)}),null);
});

test("LONDO bot returns actual role IDs, excludes everyone, and never reads foreign guilds",async()=>{
 let calls=0;const guild={id:process.env.DISCORD_GUILD_ID!,members:{fetch:async()=>{calls++;return {roles:{cache:new Map([[process.env.DISCORD_GUILD_ID!,{}],[process.env.FAM_ROLE_ID!,{}]])}};}}} as unknown as Guild;
 assert.deepEqual(await applicationMemberRoles(guild,"123456789012345678"),{status:"MEMBER",roles:[process.env.FAM_ROLE_ID]});
 assert.deepEqual(await applicationMemberRoles({...guild,id:"other"} as Guild,"123456789012345678"),{status:"UNAVAILABLE"});assert.equal(calls,1);
 const failure={id:guild.id,members:{fetch:async()=>{throw {code:50001,status:403};}}} as unknown as Guild;
 assert.deepEqual(await applicationMemberRoles(failure,process.env.FAM_ROLE_ID!),{status:"UNAVAILABLE",code:50001,httpStatus:403});
});

test("a stale panel ID from the recruit bot recovers the main bot's panel without a second post", async () => {
  const dir = await mkdtemp(join(tmpdir(), "famq-panel-test-"));
  const state = join(dir, "panel.json");
  const previous = process.env.PUBLIC_SITE_URL;
  process.env.PUBLIC_SITE_URL = "https://famq.example";
  try {
    await writeFile(state, JSON.stringify({ "guild:channel": "foreign" }));
    const panel = createApplicationPanel();
    const edits: string[] = [];
    const message = (id: string, author: string) => ({ id, author: { id: author }, createdTimestamp: 1,
      embeds: [], components: panel.components, edit: async () => { edits.push(id); }, delete: () => assert.fail("unexpected removal") });
    const foreign = message("foreign", "recruit"), own = message("own", "main");
    const history = new Collection([[foreign.id, foreign], [own.id, own]]);
    const channel = { isTextBased: () => true, isSendable: () => true, messages: {
      fetch: async (key: { message?: string }) => key.message ? history.get(key.message) : history,
    }, send: () => assert.fail("unexpected replacement") };
    const guild = { id: "guild", client: { user: { id: "main" } }, channels: { fetch: async () => channel } } as unknown as Guild;
    assert.equal(await ensureApplicationPanel(guild, "channel", state), "own");
    assert.deepEqual(edits, ["own"]);
    assert.equal(JSON.parse(await readFile(state, "utf8"))["guild:channel"], "own");
  } finally {
    if (previous === undefined) delete process.env.PUBLIC_SITE_URL; else process.env.PUBLIC_SITE_URL = previous;
    await rm(dir, { recursive: true, force: true });
  }
});

test("application setup requires readable history and reuses one panel across concurrent calls and a retry", async () => {
  const dir = await mkdtemp(join(tmpdir(), "famq-panel-"));
  const previous = process.env.PUBLIC_SITE_URL;
  process.env.PUBLIC_SITE_URL = "https://famq.example";
  try {
    let readable = false, sends = 0, edits = 0;
    const panel = { id: "panel", author: { id: "main" }, createdTimestamp: 1, embeds: [],
      components: createApplicationPanel().components, edit: async () => { edits++; return panel; } };
    const channel = { isTextBased: () => true, isSendable: () => true, permissionsFor: () => ({ has: () => readable }),
      messages: { fetch: async (key: { message?: string }) => key.message ? panel : new Collection(sends ? [[panel.id, panel]] : []) },
      send: async (p: { nonce: string; enforceNonce: boolean }) => {
        assert.match(p.nonce, /^[a-f0-9]{24}$/); assert.ok(p.enforceNonce); sends++; return panel;
      } };
    const guild = { id: "guild", client: { user: { id: "main" } }, channels: { fetch: async () => channel } } as unknown as Guild;
    const publish = () => ensureApplicationPanel(guild, "channel", join(dir, "state.json"));
    await assert.rejects(publish(), /историю канала/);
    assert.equal(sends, 0);
    readable = true;
    assert.deepEqual(await Promise.all([publish(), publish()]), ["panel", "panel"]);
    assert.equal(await publish(), "panel");
    assert.deepEqual({ sends, edits }, { sends: 1, edits: 1 });
  } finally {
    if (previous === undefined) delete process.env.PUBLIC_SITE_URL; else process.env.PUBLIC_SITE_URL = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
