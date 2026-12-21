import test from "node:test";
import assert from "node:assert/strict";
import {FAMILY_RANKS} from "../rank-appearance/catalog";
import {replacesHigherRank,eligibleFrom,canTakeRecruit,assertPromotionRoleAllowed,filterPromotionRoles,isPromotionRoleAllowed,promotionRoleAllowlist} from "./role-allowlist";

const memphis=promotionRoleAllowlist("MEMPHIS").map(role=>role.roleId);
const unavailableRole="legacy-family-role";
test("promotion role allowlist uses configured IDs and the established order",()=>{
 assert.deepEqual(promotionRoleAllowlist("MEMPHIS").map(r=>r.roleId),memphis);assert.deepEqual(promotionRoleAllowlist("MEMPHIS").map(r=>r.order),[1,2,3,4]);for(const id of memphis)assert.doesNotThrow(()=>assertPromotionRoleAllowed("MEMPHIS",id));
});
test("arbitrary IDs, other-family Recruit, Newbie and senior roles are denied",()=>{
 const denied=[FAMILY_RANKS.find(rank=>rank.key==="LEGEND")!.roleId,FAMILY_RANKS.find(rank=>rank.key==="NEWBIE")!.roleId,FAMILY_RANKS.find(rank=>rank.key==="OWNER")!.roleId,...FAMILY_RANKS.filter(rank=>rank.priority>=7&&rank.key!=="MEMPHIS_RECRUIT").map(rank=>rank.roleId),"800000000000000001","Main",null,unavailableRole];
 for(const id of denied){assert.equal(isPromotionRoleAllowed("MEMPHIS",id),false);assert.throws(()=>assertPromotionRoleAllowed("MEMPHIS",id));}
 for(const family of ["PHOENIX",undefined,"all","memphis",""])assert.deepEqual(promotionRoleAllowlist(family),[]);
});
test("picker ignores spoofed names and Discord hierarchy order, preserves safe subset",()=>{
 const roles=[...memphis,unavailableRole,"forged"].reverse().map((id,position)=>({id,name:id==="forged"?"Main":"Renamed role",position}));assert.deepEqual(filterPromotionRoles(roles,"MEMPHIS").map(r=>r.id),memphis);assert.deepEqual(filterPromotionRoles(roles,"PHOENIX"),[]);assert.equal(filterPromotionRoles(roles,"MEMPHIS")[0].name,"Renamed role");assert.deepEqual(filterPromotionRoles(roles.filter(r=>r.id!==memphis[0]),"MEMPHIS").map(r=>r.id),memphis.slice(1));
});

test("time limits and eligibility respect calendar months, base roles and manual appointments",()=>{
 const id=(key:string)=>FAMILY_RANKS.find(r=>r.key===key)!.roleId;
 assert.ok(replacesHigherRank(id("LONDO"),[id("MAIN")]));
 assert.ok(!replacesHigherRank(id("MEMPHIS_RECRUIT"),[id("MAIN")]));
 const joined=new Date("2026-01-31T12:00:00Z");
 assert.equal(eligibleFrom(id("MAIN"),joined).toISOString(),"2026-02-28T12:00:00.000Z");
 assert.equal(eligibleFrom(id("LONDO"),joined).toISOString(),"2026-02-07T12:00:00.000Z");
 assert.equal(canTakeRecruit([id("NEWBIE"),id("BABY_LONDO")]),false);
 assert.equal(canTakeRecruit([id("LONDO")]),true);
 assert.equal(canTakeRecruit([id("MAIN")]),true);
 for(const key of ["ELITE","LEGEND","MEMPHIS_CUR_RECRUIT","LONDEST_LONDO","YOUNG_LONDO"])assert.equal(isPromotionRoleAllowed("MEMPHIS",id(key)),false);
});
