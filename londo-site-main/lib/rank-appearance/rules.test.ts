import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {mkdtempSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {FAMILY_RANKS,FAMILY_RANK_ENV_NAMES} from "./catalog";
import {canManageRankColors,defaultRankColors,validateRankColors,getRankColor,DEFAULT_RANK_COLOR} from "./rules";

test("only active OWNER and FULL_ACCESS can manage colors",()=>{
 assert.equal(canManageRankColors({effectiveAccess:"FULL_ACCESS",status:"ACTIVE"}),true);
 assert.equal(canManageRankColors({effectiveAccess:"OWNER",status:"ACTIVE"}),true);
 for(const access of ["HIGH_STAFF","DEP_OWNER","CURATOR","RECRUIT","FAMQ","USER"])assert.equal(canManageRankColors({effectiveAccess:access,status:"ACTIVE"}),false);
 assert.equal(canManageRankColors({effectiveAccess:"FULL_ACCESS",status:"BANNED"}),false);assert.equal(canManageRankColors(null),false);
});
test("catalog contains each configured role exactly once",()=>{
 assert.equal(FAMILY_RANKS.length,FAMILY_RANK_ENV_NAMES.length);assert.equal(new Set(FAMILY_RANKS.map(r=>r.roleId)).size,FAMILY_RANKS.length);
 assert.ok(FAMILY_RANKS.every(rank=>rank.scopes.includes("MEMPHIS")));
});
test("HEX normalization applies to configured recruit ranks",()=>{
 const defaults=defaultRankColors(FAMILY_RANKS),recruit=FAMILY_RANKS.find(rank=>rank.key==="MEMPHIS_RECRUIT")!.roleId,colors=validateRankColors({...defaults,[recruit]:"#00c7a5"},FAMILY_RANKS);
 assert.equal(getRankColor(recruit,colors),"#00C7A5");
});
test("invalid HEX and CSS injection rejected",()=>{
 const defaults=defaultRankColors(FAMILY_RANKS);
 for(const color of ["red","123456","#fff","#12345678","rgb(1,2,3)","url(x)","var(--x)","expression(x)","#FFFFFF;display:none",null,{}])assert.throws(()=>validateRankColors({...defaults,[FAMILY_RANKS[0].roleId]:color},FAMILY_RANKS));
});
test("arbitrary ranks, unknown role IDs and rank metadata cannot be created",()=>{
 const defaults=defaultRankColors(FAMILY_RANKS);
 assert.throws(()=>validateRankColors({...defaults,unknown:"#FFFFFF"},FAMILY_RANKS));
 const colors:Record<string,unknown>={...defaults};delete colors[FAMILY_RANKS[0].roleId];colors.fake="#FFFFFF";assert.throws(()=>validateRankColors(colors,FAMILY_RANKS));
 assert.throws(()=>validateRankColors({...defaults,displayName:"New rank"},FAMILY_RANKS));
});
test("missing, unknown and corrupt appearance use fallback",()=>{
 for(const id of [null,undefined,"fake",FAMILY_RANKS[0].roleId])assert.equal(getRankColor(id),DEFAULT_RANK_COLOR);
 assert.equal(getRankColor(FAMILY_RANKS[0].roleId,{[FAMILY_RANKS[0].roleId]:"url(x)"}),DEFAULT_RANK_COLOR);
 assert.equal(getRankColor("unknown",{"unknown":"#12AB34"}),"#12AB34");
});

test("profile, public, preview and compact use mapped colors; rank privacy is preserved",()=>{
 const require=createRequire(import.meta.url),esbuild=require("esbuild"),dir=mkdtempSync(join(tmpdir(),"rank-render-"));
 try{
 esbuild.buildSync({stdin:{contents:`import React from 'react';import{renderToStaticMarkup}from'react-dom/server';import{ProfileView,ProfileCard}from'./components/profile/profile-view';import{profileProjection,defaultSettings}from'./lib/profile-customization/settings';export const render=(p,s,publicView=false,compact=false)=>{const props=publicView?profileProjection(p,s):{profile:p,settings:s};return renderToStaticMarkup(compact?<ProfileCard {...props} profileHref="/profile/test"/>:<ProfileView {...props}/>)};export{defaultSettings};`,loader:"tsx",resolveDir:process.cwd()},bundle:true,jsx:"automatic",platform:"node",format:"cjs",outfile:join(dir,"render.cjs"),loader:{".module.css":"local-css"},logLevel:"silent"});
 const {render,defaultSettings}=require(join(dir,"render.cjs"));
 const roleId=FAMILY_RANKS[0].roleId,p={displayName:"Member",avatarUrl:null,families:["MEMPHIS","PHOENIX"],ranks:["MEMPHIS · Owner","PHOENIX · Owner"],rankRoleIds:{"MEMPHIS · Owner":roleId,"PHOENIX · Owner":roleId},rankColors:{[roleId]:"#FF0000"}};
 for(const publicView of [true,false])for(const compact of [true,false]){const html=render(p,defaultSettings(),publicView,compact);assert.ok(html.includes(`data-rank-role="${roleId}" style="color:#FF0000`));assert.ok(!html.includes("\\n"));}
 const hidden=render(p,{...defaultSettings(),showRank:false},true,false);assert.ok(!hidden.includes('data-rank-role="'+roleId+'"'));assert.ok(!hidden.includes('color:#FF0000'));
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test("roster loads rank appearance once for 50 entries, with a shared role color",()=>{
 const require=createRequire(import.meta.url),esbuild=require("esbuild"),dir=mkdtempSync(join(tmpdir(),"rank-query-"));
 const mainRoleId=FAMILY_RANKS.find(rank=>rank.key==="MAIN")!.roleId;
 writeFileSync(join(dir,"empty.ts"),"export {};");
 writeFileSync(join(dir,"db.ts"),`export let count=0;export const prisma={rankAppearance:{findMany:async()=>{count++;return [{roleId:${JSON.stringify(mainRoleId)},color:'#F5B942'}]}},familyMembership:{findMany:async()=>Array.from({length:50},(_,i)=>({discordUserId:String(i),rankRoleId:${JSON.stringify(mainRoleId)},rankDisplayName:'Main',rankPriority:6,identity:{displayName:'Member',username:'member'}}))},familyApplication:{findMany:async()=>[{discordUserId:'0',answers:{staticId:'0042'}},{discordUserId:'1',answers:{staticId:'0043'}}]},afkSession:{findMany:async()=>[]},voiceProfile:{findMany:async()=>[]},profileCustomization:{findMany:async()=>[{user:{discordId:'1'},showStaticId:false}]},user:{findMany:async()=>[]}};`);
 return (async()=>{try{
 esbuild.buildSync({stdin:{contents:`export{getFamilyRoster}from'./lib/roster/data';export{count}from ${JSON.stringify(join(dir,"db.ts"))};`,resolveDir:process.cwd()},bundle:true,platform:"node",format:"cjs",outfile:join(dir,"roster.cjs"),alias:{"@/lib/db/prisma":join(dir,"db.ts"),"server-only":join(dir,"empty.ts")},logLevel:"silent"});
 const bundle=require(join(dir,"roster.cjs"));const rows=await bundle.getFamilyRoster("MEMPHIS");assert.equal(rows.length,50);assert.equal(rows.find((r:{discordUserId:string})=>r.discordUserId==="0").staticId,"0042");assert.equal(rows.find((r:{discordUserId:string})=>r.discordUserId==="1").staticId,null);assert.equal(bundle.count,1);assert.ok(rows.every((r:{rankColor:string})=>r.rankColor==="#F5B942"));
 }finally{rmSync(dir,{recursive:true,force:true});}})();
});
test("gradients accept exactly two hex stops and reject arbitrary CSS",()=>{
 const role=FAMILY_RANKS[0].roleId;
 assert.equal(getRankColor(role,{[role]:"#aabbcc,#ffdddd"}),"#AABBCC,#FFDDDD");
 for(const bad of ["#FFFFFF,url(x)","#FFFFFF,#FFFFFF,#FFFFFF"])assert.equal(getRankColor(role,{[role]:bad}),DEFAULT_RANK_COLOR);
});
test("family rank catalog orders Elite above Legend above Main",()=>{
 assert.deepEqual(FAMILY_RANKS.filter(r=>["MAIN","ELITE","LEGEND"].includes(r.key)).map(r=>r.key),["ELITE","LEGEND","MAIN"]);
});
