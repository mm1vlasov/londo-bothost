import test from "node:test";
import assert from "node:assert/strict";
import { Prisma } from "@prisma/client";
import { prisma } from "../db/prisma";
import { adjustCoins } from "./service";
import { canManageEconomy, parseHistory, parseOperation, type EconomyActor } from "./rules";
const actor:EconomyActor={id:"actor",discordId:"123456789012345678",displayName:"Admin",effectiveAccess:"FULL_ACCESS",status:"ACTIVE"};
const body={targetDiscordId:"234567890123456789",amount:"10.0001",reason:"  Correction  ",requestId:"test-request-123456"};
function fixture(initial="100",auditFails=false){
  const state={balance:new Prisma.Decimal(initial),ledger:[] as Record<string,unknown>[],audits:[] as Record<string,unknown>[]};let queue=Promise.resolve();
  const tx={$executeRaw:async()=>1,$queryRaw:async()=>[],discordIdentity:{findUnique:async()=>({displayName:"Player"})},user:{findUnique:async()=>null},voiceProfile:{findUniqueOrThrow:async()=>({balance:state.balance}),updateMany:async({where,data}:{where:{balance:{gte?:Prisma.Decimal;lte?:Prisma.Decimal}};data:{balance:{decrement?:Prisma.Decimal;increment?:Prisma.Decimal}}})=>{if(where.balance.gte&&state.balance.lt(where.balance.gte)||where.balance.lte&&state.balance.gt(where.balance.lte))return{count:0};state.balance=data.balance.increment?state.balance.plus(data.balance.increment):state.balance.minus(data.balance.decrement!);return{count:1};}},economyTransaction:{findUnique:async({where}:{where:{sourceId:string}})=>state.ledger.find(t=>t.sourceId===where.sourceId),create:async({data}:{data:Record<string,unknown>})=>{state.ledger.push(data);return data;}},auditLog:{create:async({data}:{data:Record<string,unknown>})=>{if(auditFails)throw Error("Audit unavailable");state.audits.push(data);return data;}}};
  const db={$transaction:async(fn:(t:typeof tx)=>Promise<unknown>)=>{const previous=queue;let release!:()=>void;queue=new Promise<void>(r=>release=r);await previous;const before={balance:state.balance,ledger:[...state.ledger],audits:[...state.audits]};try{return await fn(tx);}catch(e){Object.assign(state,before);throw e;}finally{release();}}}as unknown as typeof prisma;return{db,state};
}
test("FULL_ACCESS grants exact decimal coins and records ledger, actor, reason, target and audit",async()=>{const f=fixture();const result=await adjustCoins(actor,"GRANT",body,f.db);assert.equal(result.balance.toString(),"110.0001");assert.equal(f.state.ledger[0].type,"CREDIT");assert.equal(f.state.ledger[0].reason,"ADMIN_GRANT");assert.deepEqual(f.state.audits[0].metadata,{targetDiscordId:body.targetDiscordId,targetName:"Player",amount:"10.0001",reason:"Correction",actorDiscordId:actor.discordId,actorName:"Admin",transactionId:result.transaction.id,operation:"GRANT"});assert.equal(f.state.audits[0].action,"ECONOMY_ADMIN_GRANT");});
test("FULL_ACCESS debits shared coins; entire balance may be removed",async()=>{const f=fixture();const r=await adjustCoins(actor,"DEBIT",{...body,amount:"100"},f.db);assert.equal(r.balance.toString(),"0");assert.equal(f.state.ledger[0].reason,"ADMIN_DEBIT");assert.equal(f.state.audits[0].action,"ECONOMY_ADMIN_DEBIT");});
test("OWNER, HIGH_STAFF, DEP_OWNER, CURATOR, RECRUIT, USER and unauthenticated cannot grant or debit",async()=>{for(const user of [null,...["OWNER","HIGH_STAFF","DEP_OWNER","CURATOR","RECRUIT","USER"].map(effectiveAccess=>({...actor,effectiveAccess})),{...actor,status:"BANNED"}])for(const op of ["GRANT","DEBIT"]as const){const f=fixture();assert.equal(canManageEconomy(user),false);await assert.rejects(adjustCoins(user,op,body,f.db),{status:403});assert.equal(f.state.ledger.length,0);assert.equal(f.state.balance.toString(),"100");}});
test("invalid amount, target, reason and client balance are rejected",()=>{for(const amount of [0,-1,NaN,Infinity,"abc","1e5","0.00001","1000000.0001","999999999999999999",null])assert.throws(()=>parseOperation({...body,amount}));for(const patch of [{targetDiscordId:"x"},{reason:" "},{reason:"x".repeat(501)},{balance:1000},{requestId:"x"}])assert.throws(()=>parseOperation({...body,...patch}));assert.equal(parseOperation({...body,amount:1000000}).amount.toString(),"1000000");});
test("debit above balance and concurrent debits cannot make balance negative",async()=>{const f=fixture("10");const results=await Promise.allSettled([adjustCoins(actor,"DEBIT",{...body,amount:"8"},f.db),adjustCoins(actor,"DEBIT",{...body,amount:"8",requestId:"second-request-123"},f.db)]);assert.equal(results.filter(r=>r.status==="fulfilled").length,1);assert.equal(f.state.balance.toString(),"2");assert.equal(f.state.ledger.length,1);});
test("duplicate requests create only one ledger/audit entry; changed payload is rejected",async()=>{const f=fixture();const [a,b]=await Promise.all([adjustCoins(actor,"GRANT",body,f.db),adjustCoins(actor,"GRANT",body,f.db)]);assert.equal(a.transaction.id,b.transaction.id);assert.equal(f.state.ledger.length,1);assert.equal(f.state.audits.length,1);await assert.rejects(adjustCoins(actor,"DEBIT",body,f.db),{code:"IDEMPOTENCY_CONFLICT"});});
test("overflow and audit failure roll back all balance changes",async()=>{const f=fixture("9999999999999999.9999");await assert.rejects(adjustCoins(actor,"GRANT",body,f.db),{code:"BALANCE_LIMIT"});assert.equal(f.state.ledger.length,0);const g=fixture("100",true);await assert.rejects(adjustCoins(actor,"GRANT",body,g.db));assert.equal(g.state.balance.toString(),"100");assert.equal(g.state.ledger.length,0);});
test("history filters validate real dates, target, type and pagination",()=>{assert.equal(parseHistory(new URLSearchParams({date:"2026-09-07",operation:"GRANT",target:body.targetDiscordId})).page,1);for(const query of ["date=2026-02-31","operation=VOICE","target=abc","page=-1"])assert.throws(()=>parseHistory(new URLSearchParams(query)));});

test("a self-grant of 10000 ranks first without voice time only for active members", async (t) => {
  const { GET } = await import("../../app/api/internal/leaderboard/route");
  const { NextRequest } = await import("next/server");
  const previous = process.env.LONDO_BOT_TO_SITE_SECRET;
  process.env.LONDO_BOT_TO_SITE_SECRET = "leaderboard-test";
  t.after(() => {
    if (previous === undefined) delete process.env.LONDO_BOT_TO_SITE_SECRET;
    else process.env.LONDO_BOT_TO_SITE_SECRET = previous;
  });
  const f = fixture("0");
  await adjustCoins(actor, "GRANT", { ...body, targetDiscordId: actor.discordId, amount: "10000" }, f.db);
  const profiles = [
    { discordUserId: body.targetDiscordId, balance: new Prisma.Decimal(9999), totalVoiceSeconds: BigInt(100) },
    { discordUserId: actor.discordId, balance: f.state.balance, totalVoiceSeconds: BigInt(0) },
  ];
  let active = true;
  const members = prisma.familyMembership.findMany;
  const voices = prisma.voiceProfile.findMany;
  t.after(() => {
    prisma.familyMembership.findMany = members;
    prisma.voiceProfile.findMany = voices;
  });
  prisma.familyMembership.findMany = (async ({ where }: { where: { active: boolean } }) => {
    assert.equal(where.active, true);
    return active ? profiles : profiles.slice(0, 1);
  }) as unknown as typeof members;
  prisma.voiceProfile.findMany = (async ({ where }: { where: { discordUserId: { in: string[] } } }) =>
    profiles.filter(row => where.discordUserId.in.includes(row.discordUserId))) as unknown as typeof voices;
  const board = async () => (await GET(new NextRequest("http://localhost/api/internal/leaderboard", {
    headers: { "x-londo-bot-secret": "leaderboard-test" },
  }))).json();
  assert.deepEqual((await board()).coins[0], { discordUserId: actor.discordId, balance: "10000", totalVoiceSeconds: "0" });
  active = false;
  assert.equal((await board()).coins.length, 1);
});
