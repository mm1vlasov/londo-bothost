import type { ApplicationAnswers } from "./answers";

export type DraftAnswers = Omit<ApplicationAnswers, "gameNicknameStatic">;
export const emptyAnswers: DraftAnswers = { gameNickname: "", staticId: "", oocAge: "", joinReason: "", discoverySource: "", charactersScreenshotUrl: "" };
export type ApplicationDraft = { family: "" | "MEMPHIS"; step: number; answers: DraftAnswers; member: boolean; submissionKey: string; savedAt: number };
const lifetime = 24 * 60 * 60 * 1000;

export function isSubmissionKey(value: unknown): value is string {
  return typeof value === "string" && /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(value);
}

export function newSubmissionKey() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

export function parseDraft(raw: string | null): ApplicationDraft | null {
  if (!raw || raw.length > 16000) return null;
  try {
    const draft = JSON.parse(raw);
    if (!draft || !isSubmissionKey(draft.submissionKey) || (draft.family !== "" && draft.family !== "MEMPHIS")
      || !Number.isInteger(draft.step) || draft.step < 1 || draft.step > 5 || typeof draft.member !== "boolean"
      || !Number.isFinite(draft.savedAt) || draft.savedAt > Date.now() + 5000 || Date.now() - draft.savedAt > lifetime
      || !draft.answers || !Object.keys(emptyAnswers).every(key => typeof draft.answers[key] === "string")) return null;
    return draft;
  } catch { return null; }
}
