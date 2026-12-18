import test from "node:test";
import assert from "node:assert/strict";
import type { GuildMember } from "discord.js";
import { membershipEvent, roleHistoryEvent } from "./gatewayLogs.js";
import { completeGuildSnapshot } from "./rosterSync.js";

const guild = "871000000000000001", one = "872000000000000001", two = "872000000000000002";
function member(roleIds: string[], partial = false) {
  return { partial, joinedTimestamp: 1, id: "873000000000000001", guild: { id: guild, name: "QA" },
    displayName: "QA", user: { username: "qa" }, roles: { cache: new Map([guild, ...roleIds].map(id => [id, {}])) } } as GuildMember;
}
test("role history records assignment and removal, and ignores reordering or incomplete updates", () => {
  assert.deepEqual(roleHistoryEvent(member([one]), member([two, one]))?.metadata.discordRoleIds, [one, two]);
  assert.deepEqual(roleHistoryEvent(member([one]), member([]))?.metadata.discordRoleIds, []);
  assert.equal(roleHistoryEvent(member([one, two]), member([two, one])), null);
  assert.equal(roleHistoryEvent(member([one]), member([], true)), null);
});
test("departure retains the last visible roles, partial departures remain explicitly unknown", () => {
  const config = { applicationChannelId: null, channelId: null };
  assert.deepEqual(membershipEvent("leave", member([two]), config).event.metadata.discordRoleIds, [two]);
  const partial = membershipEvent("leave", member([], true), config).event.metadata;
  assert.equal(partial.roleSnapshotUnavailable, true);
  assert.equal(partial.discordRoleIds, undefined);
  assert.deepEqual(membershipEvent("join", member([]), config).event.metadata.discordRoleIds, []);
});
test("only a full guild fetch may replace previously saved roster and access roles", () => {
  const members = new Map([[one, { partial: false }], [two, { partial: false }]]);
  assert.ok(completeGuildSnapshot(members, 2));
  assert.equal(completeGuildSnapshot(members, 3), false);
  assert.equal(completeGuildSnapshot(members, 1), false);
  members.set(two, { partial: true });
  assert.equal(completeGuildSnapshot(members, 2), false);
  assert.equal(completeGuildSnapshot(new Map(), 0), false);
});
