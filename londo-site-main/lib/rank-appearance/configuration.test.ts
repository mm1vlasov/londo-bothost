import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("incomplete, malformed or duplicate rank IDs preserve basic sessions and suspend Discord role decisions", () => {
  // The catalog reads its environment at startup, just as the production server does.
  const verify = `
    const assert = require("node:assert/strict");
    const { FAMILY_RANKS, rankConfigurationError } = require("./lib/rank-appearance/catalog");
    const { resolveDiscordAccess } = require("./lib/access/resolver");
    const { getEligibleStaffRole } = require("./lib/access/discord-roles");
    const { sessionStaffState } = require("./lib/access/session-policy");
    const { promotionRoleAllowlist } = require("./lib/promotions/role-allowlist");
    assert.ok(rankConfigurationError);
    assert.deepEqual(FAMILY_RANKS, []);
    assert.deepEqual(promotionRoleAllowlist("MEMPHIS"), []);
    const roleIds = [process.env.DISCORD_RECRUIT_ROLE_IDS];
    assert.throws(() => resolveDiscordAccess(roleIds), { message: rankConfigurationError });
    assert.throws(() => getEligibleStaffRole(roleIds), { message: rankConfigurationError });
    const now = new Date();
    const session = {
      staffPinVerifiedAt: now, staffPinCredentialVersion: 1,
      user: { role: "RECRUIT", accessSnapshot: { roleIds, observedAt: now },
        staffAccessCredential: { pinSetAt: now, credentialVersion: 1 },
        staffAccessGrants: [{ role: "RECRUIT", memphisRole: "RECRUIT", phoenixRole: "USER" }] },
    };
    const state = sessionStaffState(session, false);
    assert.equal(state.role, "USER");
    assert.equal(state.familyAccess.MEMPHIS, "USER");
    assert.deepEqual(state.famqFamilies, []);
  `;
  for (const value of ["", "invalid", process.env.MAIN_ROLE_ID!]) {
    const result = spawnSync(process.execPath, ["--import", "tsx", "-e", verify], {
      cwd: fileURLToPath(new URL("../../", import.meta.url)),
      env: { ...process.env, OWNER_ROLE_ID: value },
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
  }
});
