import assert from "node:assert/strict";
import test from "node:test";
import { findFreshNicknameActorId, resolveNicknameActor } from "./nicknameAudit.js";

const now = 1_000_000;
const entry = (overrides: Partial<{ changes: { key: string; new?: unknown }[] | null; createdTimestamp: number; executorId: string | null; targetId: string | null }> = {}) => ({ changes: [{ key: "nick" }], createdTimestamp: now - 500, executorId: "owner", targetId: "target", ...overrides });

test("fresh nickname audit entry resolves only the matching target", () => {
  assert.equal(findFreshNicknameActorId([entry()], "target", now), "owner");
  assert.equal(findFreshNicknameActorId([entry({ targetId: "other" }), entry({ changes: [{ key: "roles" }] })], "target", now), null);
});

test("stale audit entries are never used to authorize an actor", () => {
  assert.equal(findFreshNicknameActorId([entry({ createdTimestamp: now - 10_001 })], "target", now), null);
});

test("an earlier owner edit on the same target cannot authorize a different nickname",()=>{
  const edit = {...entry(),changes:[{key:"nick",new:"Owner edit"}]};
  assert.equal(findFreshNicknameActorId([edit],"target",now,"Owner edit"),"owner");
  assert.equal(findFreshNicknameActorId([edit],"target",now,"Another edit"),null);
});

test("guild owner does not depend on member fetch and role holders use fresh roles",async()=>{
  let calls=0;
  const guild={
    ownerId:"owner",
    fetchAuditLogs:async()=>({entries:[entry({createdTimestamp:Date.now(),changes:[{key:"nick",new:"Updated"}]})]}),
    members:{fetch:async(options:unknown)=>{
      calls++;
      assert.deepEqual(options,{user:"owner",force:true});
      return {id:"owner",roles:{cache:new Map([["role",true]])}};
    }}
  };
  const lookup=()=>resolveNicknameActor(guild as unknown as import("discord.js").Guild,"target","Updated");
  assert.equal((await lookup())?.guildOwner,true);
  assert.equal(calls,0);
  guild.ownerId="other";
  assert.ok((await lookup())?.roleIds.has("role"));
  assert.equal(calls,1);
});
