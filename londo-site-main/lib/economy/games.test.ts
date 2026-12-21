import test from "node:test";
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { outcome, parseBet, playBet } from "./games";

const coin={game:"coin",guess:"Орёл",stake:100,user:"800000000000000001",id:"800000000000000002"} as const;
test("bets reject invalid amounts, sides and dice counts",()=>{
  for(const stake of [0,-1,0.2,"5",10001]) assert.equal(parseBet({...coin,stake}),null);
  assert.equal(parseBet({...coin,guess:null}),null);
  assert.equal(parseBet({...coin,game:"dice",count:6}),null);
  assert.equal(outcome(coin,()=>0).delta,100);
  assert.equal(outcome(coin,()=>1).delta,-100);
  for(const [a,b,delta] of [[5,0,100],[0,5,-100],[2,2,0]]) {
    const dice=[a,a,b,b];
    assert.equal(outcome({...coin,game:"dice",count:2},()=>dice.shift()!).delta,delta);
  }
});

const datasourceUrl=process.env.LONDO_TEST_DATABASE_URL;
test("one settlement per interaction, concurrent spending, draw and payout",{skip:!datasourceUrl},async()=>{
  const db=new PrismaClient({datasourceUrl});
  const user="77"+Date.now()+randomInt(1000,9999);
  const bet={...coin,user,id:user};
  await db.voiceProfile.create({data:{discordUserId:user,balance:"100.25"}});
  const balance=async()=>(await db.voiceProfile.findUniqueOrThrow({where:{discordUserId:user}})).balance.toString();
  try {
    let rolls=0;
    const results=await Promise.all(Array.from({length:5},()=>playBet(bet,db,()=>{rolls++;return 0;})));
    assert.equal(rolls,1);
    assert.ok(results.every(r=>r.message===results[0].message));
    assert.equal(await balance(),"200.25");
    assert.ok((await playBet({...bet,stake:1},db)).error);
    const losses=await Promise.all(["1","2"].map(n=>playBet({...bet,id:user+n,stake:150},db,()=>1)));
    assert.equal(losses.filter(r=>r.error).length,1);
    assert.equal(await balance(),"50.25");
    await playBet({...bet,id:user+"3",stake:50,game:"dice",count:2},db,()=>3);
    assert.equal(await balance(),"50.25");
    assert.equal(await db.economyTransaction.count({where:{discordUserId:user}}),5);
  } finally {
    await db.voiceProfile.delete({where:{discordUserId:user}});
    await db.$disconnect();
  }
});
