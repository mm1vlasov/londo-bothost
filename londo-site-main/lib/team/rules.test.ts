import assert from "node:assert/strict";
import test from "node:test";
import {actions,developerId,eligibility,mayReview,reviewerId} from "./rules";
import {getEffectiveAccess} from "../permissions/rbac";

test("only chief reviews recruitment, owner reviews media, developer reviews both",()=>{
  const chief=reviewerId("recruit"),owner=reviewerId("media");
  for(const kind of ["recruit","media"] as const){
    assert.equal(mayReview(kind,[chief]),kind==="recruit");
    assert.equal(mayReview(kind,[owner]),kind==="media");
    assert.ok(mayReview(kind,[developerId()]));
    assert.ok(!mayReview(kind,[process.env.MEMPHIS_RECRUIT_ROLE_ID!]));
  }
});
test("Developer full access requires a fresh Discord observation and ends on removal",()=>{
  const user={discordId:"998899889988998899",role:"USER" as const};
  const access=(roleIds:string[],age=0)=>getEffectiveAccess({...user,accessSnapshot:{roleIds,observedAt:new Date(Date.now()-age)}});
  assert.equal(access([developerId()]),"FULL_ACCESS");
  assert.equal(access([developerId()],21*60000),"USER");
  assert.equal(access([]),"USER");
});
test("interview completion is required for recruit, media can skip it",()=>{
  assert.deepEqual(actions("recruit","NEW"),["REVIEW"]);
  assert.ok(!actions("recruit","REVIEW").includes("APPROVED"));
  assert.ok(!actions("recruit","CALL").includes("APPROVED"));
  assert.ok(actions("recruit","INTERVIEWED").includes("APPROVED"));
  assert.ok(actions("media","REVIEW").includes("APPROVED"));
  for(const state of ["APPROVED","REJECTED"]) assert.deepEqual(actions("media",state),[]);
});
test("both positions coexist, Londo minimum applies only to recruitment",t=>{
  const previous=process.env.MEDIA_ROLE_ID;
  t.after(()=>{if(previous===undefined)delete process.env.MEDIA_ROLE_ID;else process.env.MEDIA_ROLE_ID=previous;});
  process.env.MEDIA_ROLE_ID="999999999999999999";
  const family=[process.env.FAM_ROLE_ID!,process.env.MEMPHIS_ROLE_ID!];
  assert.ok(eligibility("media",[]));
  assert.ok(eligibility("recruit",[...family,process.env.YOUNG_LONDO_ROLE_ID!]));
  assert.equal(eligibility("recruit",[...family,process.env.LONDO_ROLE_ID!,process.env.MEDIA_ROLE_ID]),null);
  assert.equal(eligibility("media",[...family,process.env.MEMPHIS_RECRUIT_ROLE_ID!]),null);
  assert.ok(eligibility("media",[...family,process.env.MEDIA_ROLE_ID]));
});

test("Discord approval adds one role only, retains higher ranks, and retries safely",async t=>{
  const {grant}=await import("./grant");
  const env={...process.env};
  const original=globalThis.fetch;
  t.after(()=>{globalThis.fetch=original;process.env=env;});
  process.env.DISCORD_BOT_TOKEN="local-test";
  process.env.MEDIA_ROLE_ID="999999999999999999";
  const current=[process.env.FAM_ROLE_ID!,process.env.MEMPHIS_ROLE_ID!,process.env.ELITE_ROLE_ID!];
  const writes:string[]=[];
  globalThis.fetch=async(input,options)=>{
    const path=String(input);
    if(options?.method==="PUT"){
      const id=path.split("/").at(-1)!;
      writes.push(id);
      current.push(id);
      return new Response(null,{status:204});
    }
    if(options?.method) throw Error("Unexpected write");
    return Response.json(path.endsWith("/roles")?[process.env.MEDIA_ROLE_ID,process.env.MEMPHIS_RECRUIT_ROLE_ID].map(id=>({id,managed:false,permissions:"0"})):{roles:current});
  };
  await grant("recruit","111111111111111111");
  await grant("recruit","111111111111111111");
  await grant("media","111111111111111111");
  assert.deepEqual(writes,[process.env.MEMPHIS_RECRUIT_ROLE_ID,process.env.MEDIA_ROLE_ID]);
  current.splice(0,1);
  await assert.rejects(grant("media","111111111111111111"),/участники семьи/);
});
