import test from "node:test";
import assert from "node:assert/strict";
import { canManageAfk } from "./policy";

for (const role of ["RECRUIT","CURATOR","HIGH_STAFF","DEP_OWNER","OWNER"] as const) {
  test(role+" can review Memphis vacations only with PIN and family grant",()=>{
    const user = {effectiveAccess:role,pinVerified:true,familyAccess:{MEMPHIS:role,PHOENIX:"USER" as const}};
    assert.ok(canManageAfk(user,"MEMPHIS"));
    assert.ok(!canManageAfk({...user,pinVerified:false},"MEMPHIS"));
    assert.ok(!canManageAfk({...user,familyAccess:undefined},"MEMPHIS"));
    assert.ok(!canManageAfk(user,"PHOENIX"));
  });
}
