import assert from "node:assert/strict";
import test from "node:test";
import type { GuildMember } from "discord.js";
import { NICKNAME_GUARD_EXEMPT_ROLE_IDS } from "../config/nicknameGuard.js";
import type { NicknameActor } from "./nicknameAudit.js";
import { NicknameGuard } from "./nicknameGuard.js";

const roles = { fam: "111111111111111111", memphis: "222222222222222222", phoenix: "333333333333333333" };
const [owner, additionalExemption] = process.env.NICKNAME_GUARD_EXEMPT_ROLE_IDS!.split(",");
const recruitMem = process.env.MEMPHIS_RECRUIT_ROLE_ID!;
const newbie = process.env.NEWBIE_ROLE_ID!;
const targetId = "926534588023590922";
const botId = "999999999999999999";

function member(nickname: string | null, roleIds: string[], options: { id?: string; manageable?: boolean; setNickname?: (nickname: string | null) => Promise<unknown> } = {}): GuildMember {
  return { id: options.id ?? targetId, manageable: options.manageable ?? true, nickname, roles: { cache: new Map(roleIds.map((id) => [id, true])) }, setNickname: options.setNickname ?? (async () => undefined) } as unknown as GuildMember;
}
function actor(discordUserId: string, roleIds: string[] = []): () => Promise<NicknameActor> { return async () => ({ discordUserId, roleIds: new Set(roleIds) }); }
function guardWithLogs() {
  const warnings: string[] = []; const infos: string[] = [];
  return { guard: new NicknameGuard({ info: (message: unknown) => infos.push(String(message)), warn: (message: unknown) => warnings.push(String(message)) }), infos, warnings };
}

test("ordinary FAM member self edits are restored", async () => {
  for (const rank of [newbie, recruitMem]) {
    let restoredTo: string | null | undefined; const { guard } = guardWithLogs();
    await guard.handleUpdate(member("Vafelion | 566", [roles.fam, rank]), member("TEST", [roles.fam, rank], { setNickname: async (nickname) => { restoredTo = nickname; } }), roles, actor(targetId));
    assert.equal(restoredTo, "Vafelion | 566");
  }
});

test("Owner and explicitly exempt roles may self edit their nicknames", async () => {
  for (const exemption of [owner, additionalExemption]) {
    let calls = 0; const { guard } = guardWithLogs();
    await guard.handleUpdate(member("Old", [roles.fam, exemption]), member("New", [roles.fam, exemption], { setNickname: async () => { calls += 1; } }), roles, actor(targetId, [exemption]));
    assert.equal(calls, 0);
  }
  assert.equal(NICKNAME_GUARD_EXEMPT_ROLE_IDS.size, 2);
});

test("global Owner and configured exemption actor edits are allowed for either family", async () => {
  const ordinaryTarget = member("Old", [roles.fam, roles.phoenix, newbie]);
  for (const exemption of [owner, additionalExemption]) {
    let calls = 0; const { guard } = guardWithLogs();
    await guard.handleUpdate(ordinaryTarget, member("New", [roles.fam, roles.phoenix, newbie], { setNickname: async () => { calls += 1; } }), roles, actor(`actor-${exemption}`, [exemption]));
    assert.equal(calls, 0);
  }
});

test("non-FAM members are ignored and null nickname is restored", async () => {
  let calls = 0; const { guard } = guardWithLogs();
  await guard.handleUpdate(member("Old", [newbie]), member("New", [newbie], { setNickname: async () => { calls += 1; } }), roles, actor(targetId));
  assert.equal(calls, 0);
  let restoredTo: string | null | undefined;
  await guard.handleUpdate(member(null, [roles.fam, newbie]), member("New", [roles.fam, newbie], { setNickname: async (nickname) => { restoredTo = nickname; } }), roles, actor(targetId));
  assert.equal(restoredTo, null);
});

test("bot audit actor, bot bypass, and restore event guard prevent redundant updates", async () => {
  let calls = 0; const { guard } = guardWithLogs();
  await guard.handleUpdate(member("Old", [roles.fam, newbie]), member("Bot change", [roles.fam, newbie], { setNickname: async () => { calls += 1; } }), roles, actor(botId), botId);
  await guard.allowNicknameChange(targetId, async () => undefined);
  await guard.handleUpdate(member("Old", [roles.fam, newbie]), member("Future bot change", [roles.fam, newbie], { setNickname: async () => { calls += 1; } }), roles, actor(targetId));
  assert.equal(calls, 0);
  await guard.handleUpdate(member("Old", [roles.fam, newbie]), member("Attempt", [roles.fam, newbie], { setNickname: async () => { calls += 1; } }), roles, actor(targetId));
  await guard.handleUpdate(member("Attempt", [roles.fam, newbie]), member("Old", [roles.fam, newbie], { setNickname: async () => { calls += 1; } }), roles, actor(targetId));
  assert.equal(calls, 1);
});

test("unmanageable members and unavailable audit logs do not crash", async () => {
  const { guard, warnings } = guardWithLogs();
  await guard.handleUpdate(member("Old", [roles.fam, newbie]), member("Attempt", [roles.fam, newbie], { manageable: false }), roles, actor(targetId));
  await guard.handleUpdate(member("Old", [roles.fam, newbie]), member("Attempt", [roles.fam, newbie]), roles, async () => { throw new Error("unavailable"); });
  assert.equal(warnings.length, 2);
  assert.match(warnings[0] ?? "", /member is not manageable/);
  assert.match(warnings[1] ?? "", /Audit log lookup unavailable/);
});

test("owner edits survive without a separate exemption, including the guild owner", async () => {
  const { guard, infos } = guardWithLogs();
  NICKNAME_GUARD_EXEMPT_ROLE_IDS.delete(owner);
  try {
    for (const by of [actor("owner", [owner]), actor("deputy", [process.env.MEMPHIS_DEP_OWNER_ROLE_ID!]), async () => ({discordUserId:"creator", guildOwner:true,roleIds:new Set<string>()})]) {
      await guard.handleUpdate(member("Old", [roles.fam]),member("New", [roles.fam]),roles,by);
    }
    assert.equal(infos.length,0);
  } finally { NICKNAME_GUARD_EXEMPT_ROLE_IDS.add(owner); }
});

test("missing or unavailable audit evidence never triggers a blind restore", async()=>{
  const {guard}=guardWithLogs();
  let writes=0;
  const target=member("Owner edit",[roles.fam],{setNickname:async()=>{writes++;}});
  for(const lookup of [async()=>null,async()=>{throw Error("Discord unavailable");}]) {
    await guard.handleUpdate(member("Old",[roles.fam]),target,roles,lookup);
  }
  assert.equal(writes,0);
});

test("a late audit response cannot undo a newer edit", async()=>{
  const {guard}=guardWithLogs();
  let writes=0;
  const target=member("Attempt",[roles.fam],{setNickname:async()=>{writes++;}});
  await guard.handleUpdate(member("Old",[roles.fam]),target,roles,async()=>{
    Object.assign(target,{nickname:"Newer owner edit"});
    return {discordUserId:targetId, roleIds:new Set<string>()};
  });
  assert.equal(writes,0);
});
