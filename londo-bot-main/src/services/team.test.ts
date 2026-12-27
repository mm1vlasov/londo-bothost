import assert from "node:assert/strict";
import test from "node:test";
import {mediaPanel} from "./team.js";
test("media panel links to the media form only",()=>{
  const panel=mediaPanel("https://example.org");
  assert.equal(panel.embeds[0].data.title,"Медиа Londo");
  assert.match(JSON.stringify(panel.components),/promotions\/apply\?kind=media/);
  assert.throws(()=>mediaPanel("http://localhost"));
});
