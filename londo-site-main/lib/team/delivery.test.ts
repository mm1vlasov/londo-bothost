import test from "node:test";
import assert from "node:assert/strict";
import {prisma} from "../db/prisma";
import {dispatch} from "./delivery";
import {reviewerId,questions,labels} from "./rules";

test("private application rooms and applicant DMs follow every status",async t=>{
  const original=globalThis.fetch;
  const oldEnv=process.env;
  process.env={...oldEnv,DISCORD_BOT_TOKEN:"local-test",MEDIA_APPLICATION_CATEGORY_ID:"222222222222222222"};
  const eventStore=prisma.teamEvent,appStore=prisma.teamApplication;
  const originals=[eventStore.findFirst,eventStore.updateMany,eventStore.update,appStore.update];
  t.after(()=>{
    process.env=oldEnv;globalThis.fetch=original;
    Object.assign(eventStore,{findFirst:originals[0],updateMany:originals[1],update:originals[2]});
    Object.assign(appStore,{update:originals[3]});
  });
  const row={id:"case",kind:"media",discordId:"111111111111111111",answers:questions.media,reviewer:"333333333333333333"};
  let state="NEW",dmFailed=false;
  Object.assign(eventStore,{
    findFirst:async()=>({application:row,id:state,status:state,createdAt:new Date()}),
    updateMany:async()=>({count:1}),
    update:async({data}:{data:{dmFailed:boolean}})=>{dmFailed=data.dmFailed;}
  });
  Object.assign(appStore,{update:async({data}:{data:object})=>Object.assign(row,data)});
  const sent:string[]=[],types:number[]=[];
  globalThis.fetch=async(input,options)=>{
    const path=String(input);
    const body=JSON.parse(String(options?.body || "{}"));
    if(path.endsWith("/users/@me"))return Response.json({id:"bot"});
    if(path.endsWith("/users/@me/channels")) {
      assert.equal(body.recipient_id,row.discordId);
      return Response.json({id:"dm"});
    }
    if(path.endsWith("/channels") && !options?.method)return Response.json([{type:4,id:process.env.MEDIA_APPLICATION_CATEGORY_ID}]);
    if(path.endsWith("/channels")){
      assert.equal(body.parent_id,process.env.MEDIA_APPLICATION_CATEGORY_ID);
      assert.deepEqual(body.permission_overwrites[0],{id:process.env.DISCORD_GUILD_ID,type:0,deny:"1024"});
      const ids=body.permission_overwrites.map((o:{id:string})=>o.id);
      assert.ok(ids.includes(row.discordId) && ids.includes(reviewerId("media")) && !ids.includes(reviewerId("recruit")));
      types.push(body.type);
      return Response.json({id:body.type===2?"voice":"chat"});
    }
    if(path.endsWith("/dm/messages")){
      sent.push(body.embeds[0].title);
      if(state==="REJECTED")return new Response("",{status:403});
    }else assert.ok(path.endsWith("/chat/messages"));
    return Response.json({});
  };
  for(state of Object.keys(labels)){
    await dispatch(row.id);
    assert.equal(dmFailed,state==="REJECTED");
  }
  assert.deepEqual(types,[0,2]);
  assert.deepEqual(sent,Object.values(labels).map(label=>"Медиа · "+label));
});
