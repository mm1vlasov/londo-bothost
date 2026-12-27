import { test } from "node:test";
import assert from "node:assert/strict";
import type { RosterEntry } from "./data";
import { selectRoster, nextRosterSort, DEFAULT_SORT, compareDecimal, ROSTER_COLUMNS } from "./table";
const row = (id: string, nickname: string, overrides: Partial<RosterEntry> = {}): RosterEntry => ({ discordUserId: id, gameNickname: nickname, discordDisplayName: nickname, username: nickname, birthday: null, profileId: id, staticId: null, rankDisplayName: null, rankPriority: null, totalVoiceSeconds: BigInt(0), balance: "0", ...overrides });
const a = row("1", "Vafelion", {staticId:"288125", rankDisplayName:"Londo", rankPriority:4, rankRoleId:"test-londo", balance:"2004053.7296", totalVoiceSeconds:BigInt(6720)});
const b = row("2", "Other", {staticId:"566", rankDisplayName:"Young Londo", rankPriority:3, balance:"3.7296"});
test("partial case-insensitive search across names, static, Discord and rank", () => {
  for (const q of ["vaf", " VAF ", "881", "1"]) assert.deepEqual(selectRoster([a,b],q).map(r=>r.discordUserId),[a.discordUserId]);
  assert.equal(selectRoster([a,b],"lon").length,2);
  assert.equal(selectRoster([a,b],"566")[0],b);
  assert.equal(selectRoster([a,b],"missing").length,0);
});
test("canonical hierarchy follows synchronized priority; unranked last in both directions", () => {
  const ranks=[["Owner",13],["Developer",12],["Chief Recruit",11],["Dep. Owner",10],["High Staff",9],["Elite",8],["Legend",7],["Recruit",6],["Main",5],["Londo",4],["Young Londo",3],["Baby Londo",2],["Newbie",1]] as const;
  const rows=ranks.map(([label,priority],i)=>row(String(i+1),label,{rankRoleId:`role-${i}`,rankDisplayName:label,rankPriority:priority}));
  const unranked=row("999","AAA");
  for(const direction of ["asc","desc"] as const){
    const result=selectRoster([unranked,...rows.reverse()],"",{key:"rank",direction});
    assert.equal(result.at(-1),unranked);
    const priorities=result.slice(0,-1).map(r=>r.rankPriority!);
    assert.deepEqual(priorities,[...priorities].sort((a,b)=>direction==="desc"?b-a:a-b));
  }
  assert.equal(selectRoster(rows,"")[0].rankDisplayName,"Owner");
});
test("numeric static, raw voice seconds, exact decimal balances and snowflakes",()=>{
  for(const key of ["static","voice","coins"] as const) assert.equal(selectRoster([b,a],"",{key,direction:"desc"})[0],a);
  assert.equal(selectRoster([a,b],"",{key:"discord",direction:"desc"})[0],b);
  assert.equal(compareDecimal("9007199254740993.0001","9007199254740993.0000"),1);
  assert.equal(compareDecimal("1e+21","999999999999999999999"),1);
  assert.equal(compareDecimal("-0.01","0"),-1);
  for(const direction of ["asc","desc"] as const) assert.equal(selectRoster([row("1","AAA"),a,b],"",{key:"static",direction}).at(-1)?.discordUserId,"1");
});
test("each header toggles direction and new name sort starts ascending",()=>{
  for(const {key} of ROSTER_COLUMNS){ const first=nextRosterSort({key:key==="name"?"rank":"name",direction:"asc"},key); assert.equal(first.direction,key==="name"?"asc":"desc"); assert.notEqual(nextRosterSort(first,key).direction,first.direction); }
  assert.equal(nextRosterSort(DEFAULT_SORT,"rank").direction,"asc");
});
test("ties resolve by nickname then exact Discord ID regardless of polling order",()=>{
  const rows=[row("9007199254740993","Same"),row("9007199254740992","Same"),row("4","Alpha")];
  for(const direction of ["asc","desc"] as const) assert.deepEqual(selectRoster(rows,"",{key:"coins",direction}).map(r=>r.discordUserId),["4","9007199254740992","9007199254740993"]);
  assert.deepEqual(selectRoster(rows,""),selectRoster([...rows].reverse(),""));
});
test("rank sorting uses synchronized priority for roles outside the legacy ID catalog",()=>{
  const owner=row("11","Owner",{rankRoleId:"111111111111111111",rankDisplayName:"Owner",rankPriority:12});
  const deputy=row("12","Deputy",{rankRoleId:"222222222222222222",rankDisplayName:"Dep. Owner",rankPriority:10});
  const rankless=row("13","No rank");
  assert.deepEqual(selectRoster([deputy,rankless,owner],"",{key:"rank",direction:"desc"}),[owner,deputy,rankless]);
});
test("search and selected sort remain applicable to refreshed data without mutating roster",()=>{
  const rows=[b,a], copy=[...rows], sort={key:"coins",direction:"desc"} as const;
  assert.equal(selectRoster(rows,"lon",sort)[0],a);
  assert.deepEqual(rows,copy);
  const updated={...b,balance:"3000000"};
  assert.equal(selectRoster([a,updated],"lon",sort)[0],updated);
});

test("custom alphanumeric statics sort naturally and hidden balances stay last", () => {
  const first = row("4","A",{staticId:"RP2",balance:null}), second = row("5","B",{staticId:"RP10",balance:"2"});
  assert.deepEqual(selectRoster([second,first],"",{key:"static",direction:"asc"}),[first,second]);
  for (const direction of ["asc","desc"] as const) assert.deepEqual(selectRoster([first,second],"",{key:"coins",direction}),[second,first]);
});
