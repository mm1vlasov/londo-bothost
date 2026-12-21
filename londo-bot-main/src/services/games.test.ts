import test from "node:test";
import assert from "node:assert/strict";
import { flip, roll, playGame } from "./games.js";

test("both sides and optional predictions",()=>{
  assert.equal(flip(null,()=>0),"🪙 **Орёл**");
  assert.match(flip("Решка",()=>1),/Угадали!/);
  assert.match(flip("Орёл",()=>1),/Не угадали/);
});
test("dice roll independently, add up and reject invalid counts",()=>{
  let next=0;
  assert.equal(roll(2,limit=>next++ ? limit-1 : 0),"🎲 ⚀  ⚅\n1 + 6 = **7**");
  assert.match(roll(5,()=>5),/\*\*30\*\*/);
  for(const n of [0,1.5,6]) assert.throws(()=>roll(n),RangeError);
});

test("lost response retries the same bet and edits the deferred reply once",async t=>{
  const calls:string[]=[];
  const messages:string[]=[];
  t.mock.method(globalThis,"fetch",async (_url:URL,init:RequestInit)=>{
    calls.push(String(init.body));
    if(calls.length===1) throw Error("timeout");
    return Response.json({message:"Победа!"});
  });
  const command={
    commandName:"кости",id:"800000000000000001",user:{id:"800000000000000002"},
    options:{getInteger:(key:string)=>key==="ставка"?50:null},
    deferReply:async()=>messages.push("pending"),
    editReply:async(p:{content:string})=>messages.push(p.content),
  };
  await playGame(command as unknown as Parameters<typeof playGame>[0],{siteUrl:"https://site.invalid",apiSecret:"test"});
  assert.equal(calls.length,2);
  assert.equal(calls[0],calls[1]);
  assert.deepEqual(JSON.parse(calls[0]),{id:command.id,user:command.user.id,game:"dice",stake:50,count:2});
  assert.deepEqual(messages,["pending","Победа!"]);
});
