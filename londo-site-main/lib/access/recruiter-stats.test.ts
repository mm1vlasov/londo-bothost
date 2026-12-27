import test from "node:test";
import assert from "node:assert/strict";
import { recruitersOnly } from "../recruiter-stats/roles";

test("recruiter statistics check all Discord roles, regardless of primary rank", async () => {
  const recruit = process.env.MEMPHIS_RECRUIT_ROLE_ID!;
  const chief = process.env.MEMPHIS_CUR_RECRUIT_ROLE_ID!;
  const owner = process.env.OWNER_ROLE_ID!;
  const rows = [[owner], [owner, chief], [recruit], [chief, recruit], []].map((roleIds, i) => ({
    discordId: String(i), accessSnapshot: { roleIds, observedAt: new Date() }
  }));
  assert.deepEqual(await recruitersOnly(rows, async () => []), rows.slice(1, 4));
});

test("missing and expired role snapshots require Discord confirmation", async () => {
  const role = process.env.MEMPHIS_RECRUIT_ROLE_ID!;
  const rows = [
    { discordId: "1", accessSnapshot: null },
    { discordId: "2", accessSnapshot: { roleIds: [role], observedAt: new Date(0) } },
    { discordId: "3", accessSnapshot: null },
  ];
  assert.deepEqual(await recruitersOnly(rows, async id => {
    if (id === "3") throw Error("Discord unavailable");
    return id === "1" ? [role] : [];
  }), [rows[0]]);
});
