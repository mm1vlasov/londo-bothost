import assert from "node:assert/strict";
import test from "node:test";
import { emptyAnswers, isSubmissionKey, newSubmissionKey, parseDraft } from "./draft";

test("a tab draft preserves the submission key and ignores expired or malformed data", () => {
  const draft = { family: "MEMPHIS", step: 5, member: true, answers: { ...emptyAnswers, gameNickname: "North Test" }, submissionKey: newSubmissionKey(), savedAt: Date.now() };
  assert.ok(isSubmissionKey(draft.submissionKey));
  assert.deepEqual(parseDraft(JSON.stringify(draft)), draft);
  for (const changed of [{ step: 12 }, { submissionKey: "" }, { savedAt: Date.now() - 86400001 }, { answers: {} }]) {
    assert.equal(parseDraft(JSON.stringify({ ...draft, ...changed })), null);
  }
  assert.equal(parseDraft("{"), null);
});
