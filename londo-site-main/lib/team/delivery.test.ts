import test from "node:test";
import assert from "node:assert/strict";
import {prisma} from "../db/prisma";
import {channelName,dispatch} from "./delivery";
import {reviewerId,questions,labels} from "./rules";

for(const final of ["APPROVED","REJECTED"]) test("one private application message, DMs and immediate cleanup on "+final,async t=>{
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
  const row={createdAt:new Date(),id:"case",kind:"media",discordId:"111111111111111111",answers:questions.media,reviewer:"333333333333333333"};
  let state="NEW",dmFailed=false;
  Object.assign(eventStore,{
    findFirst:async()=>({application:row,id:state,status:state,createdAt:new Date()}),
    updateMany:async()=>({count:1}),
    update:async({data}:{data:{dmFailed:boolean}})=>{if(data.dmFailed!==undefined)dmFailed=data.dmFailed;}
  });
  Object.assign(appStore,{update:async({data}:{data:object})=>Object.assign(row,data)});
  const sent:string[]=[],types:number[]=[],deleted:string[]=[];
  let posted=0;
  globalThis.fetch=async(input,options)=>{
    const path=String(input);
    const body=JSON.parse(String(options?.body || "{}"));
    if(options?.method==="DELETE"){deleted.push(path.split("/").pop()!);return new Response(null,{status:204});}
    if(path.includes("/members/")) return Response.json({user:{username:"Player.Test"}});
    if(path.endsWith("/users/@me"))return Response.json({id:"bot"});
    if(path.endsWith("/users/@me/channels")) {
      assert.equal(body.recipient_id,row.discordId);
      return Response.json({id:"dm"});
    }
    if(path.endsWith("/channels") && !options?.method)return Response.json([{type:4,id:process.env.MEDIA_APPLICATION_CATEGORY_ID},{type:0,id:"chat"},{type:2,id:"voice"}]);
    if(path.endsWith("/channels")){
      assert.equal(body.parent_id,process.env.MEDIA_APPLICATION_CATEGORY_ID);
      assert.deepEqual(body.permission_overwrites[0],{id:process.env.DISCORD_GUILD_ID,type:0,deny:"1024"});
      const ids=body.permission_overwrites.map((o:{id:string})=>o.id);
      assert.ok(ids.includes(row.discordId) && ids.includes(reviewerId("media")) && !ids.includes(reviewerId("recruit")));
      assert.equal(body.name,"media-player-test");
      types.push(body.type);
      return Response.json({id:body.type===2?"voice":"chat"});
    }
    if(path.endsWith("/dm/messages")){
      sent.push(body.embeds[0].title);
      if(state==="REJECTED")return new Response("",{status:403});
    }else {
      assert.ok(path.endsWith("/chat/messages"));
      assert.equal(state,"CALL");
      assert.equal(body.embeds[0].fields.length,questions.media.length);
      posted++;
    }
    return Response.json({});
  };
  const states=["NEW","REVIEW","CALL",final];
  for(state of states){
    await dispatch(row.id);
    assert.equal(dmFailed,state==="REJECTED");
  }
  assert.deepEqual(types,[0,2]);
  assert.equal(posted,1);
  assert.deepEqual(deleted,["voice","chat"]);
  assert.deepEqual(sent,states.map(key=>"Медиа · "+labels[key]));
});

test("recruit room uses the Discord username",()=>assert.equal(channelName("recruit","hr1mz","42"),"recruit-hr1mz"));
