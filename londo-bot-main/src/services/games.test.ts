import test from "node:test";
import assert from "node:assert/strict";
import { flip, roll } from "./games.js";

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
