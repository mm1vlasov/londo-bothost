import type { DatabaseSync } from "node:sqlite";
import { logWarning } from "../utils/logger.js";
import type { MemberNotice } from "./welcome.js";

export type NoticeDelivery = (notice: MemberNotice, previousAttempt: number | null, beforeSend: () => void) => Promise<void>;
type Transaction = (action: () => void) => void;
type NoticeRow = { seq: number; event_id: string; payload: string; attempted_at: number | null; notice_channel: string; failures: number };
type DiscordFailure = { status?: number; code?: number; name?: string; global?: boolean; retryAfter?: number; rawError?: { global?: boolean; retry_after?: number } };
const GLOBAL = "*";

export function retryDelay(failures: number, minimum = 0): number {
  const backoff = Math.min(60_000, 1_000 * 2 ** Math.min(failures, 6));
  return Math.min(2_147_000_000, Math.max(backoff, Number.isFinite(minimum) ? minimum : 0));
}

/** One public send at a time, with FIFO ordering and durable retries for each channel. */
export class NoticeQueue {
  private nextCleanup = 0;

  constructor(private readonly db: DatabaseSync, private readonly send: NoticeDelivery, private readonly atomic: Transaction) {
    this.atomic(() => {
      if (db.prepare("SELECT 1 FROM pragma_table_xinfo('pending') WHERE name='notice_channel'").get()) return;
      db.exec(`
        ALTER TABLE pending ADD COLUMN notice_channel TEXT GENERATED ALWAYS AS (
          CASE WHEN destination='notice' AND json_valid(payload) THEN json_extract(payload,'$.channelId') END
        ) VIRTUAL;
        CREATE TABLE notice_channels (channel_id TEXT PRIMARY KEY, retry_at INTEGER NOT NULL DEFAULT 0, failures INTEGER NOT NULL DEFAULT 0);
      `);
      const held = db.prepare("UPDATE pending SET held=1 WHERE destination='notice' AND held=0 AND coalesce(notice_channel,'')=''").run();
      if (held.changes) logWarning(`[JOURNAL] Retained ${held.changes} unreadable notices for inspection.`);
      db.exec(`
        CREATE INDEX notice_channel_fifo ON pending(notice_channel,seq) WHERE destination='notice' AND held=0;
        INSERT INTO notice_channels(channel_id) SELECT DISTINCT notice_channel FROM pending WHERE destination='notice' AND held=0;
        CREATE TRIGGER register_notice_channel AFTER INSERT ON pending
        WHEN NEW.destination='notice' AND NEW.held=0 AND NEW.notice_channel IS NOT NULL
        BEGIN
          INSERT OR IGNORE INTO notice_channels(channel_id) VALUES (NEW.notice_channel);
        END;
      `);
    });
  }

  /** Called inside the same transaction that records the site's copy of the event. */
  enqueue(eventId: string, notice: MemberNotice): boolean {
    const added = this.db.prepare(`INSERT OR IGNORE INTO pending(destination,event_id,payload)
      SELECT 'notice',?,? WHERE NOT EXISTS (SELECT 1 FROM notice_receipts WHERE event_id=?)`)
      .run(eventId, JSON.stringify(notice), eventId);
    if (!added.changes) return false;
    const blocked = this.db.prepare("SELECT 1 FROM notice_channels WHERE channel_id IN (?,?) AND retry_at>? LIMIT 1")
      .get(notice.channelId, GLOBAL, Date.now());
    return !blocked;
  }

  async deliverNext(): Promise<number | null> {
    const now = Date.now();
    const global = this.db.prepare("SELECT retry_at FROM notice_channels WHERE channel_id=? AND retry_at>?").get(GLOBAL, now);
    if (global) return Number(global.retry_at) - now;
    // Look up the head of each eligible channel using the index, even when an old channel has a large backlog.
    const row = this.db.prepare(`SELECT p.seq,p.event_id,p.payload,p.attempted_at,p.notice_channel,c.failures
      FROM notice_channels c JOIN pending p ON p.seq=(
        SELECT q.seq FROM pending q WHERE q.notice_channel=c.channel_id AND q.destination='notice' AND q.held=0 ORDER BY q.seq LIMIT 1
      ) WHERE c.retry_at<=? ORDER BY p.seq LIMIT 1`).get(now) as NoticeRow | undefined;
    if (!row) {
      const next = this.db.prepare("SELECT min(retry_at) AS due FROM notice_channels WHERE retry_at>?").get(now);
      return next?.due == null ? null : Number(next.due) - now;
    }

    let startedPost = false;
    try {
      await this.send(JSON.parse(row.payload) as MemberNotice, row.attempted_at, () => {
        if (row.attempted_at === null) this.db.prepare("UPDATE pending SET attempted_at=? WHERE seq=?").run(Date.now(), row.seq);
        startedPost = true;
      });
    } catch (error) {
      this.failed(row, error, startedPost);
      return 0;
    }

    this.atomic(() => {
      const confirmedAt = Date.now();
      if (!this.db.prepare("DELETE FROM pending WHERE seq=?").run(row.seq).changes) return;
      this.db.prepare("INSERT OR REPLACE INTO notice_receipts(event_id,confirmed_at) VALUES (?,?)").run(row.event_id, confirmedAt);
      this.advance(row.notice_channel);
      if (confirmedAt >= this.nextCleanup) {
        this.db.prepare("DELETE FROM notice_receipts WHERE confirmed_at<?").run(confirmedAt - 7 * 86_400_000);
        this.nextCleanup = confirmedAt + 86_400_000;
      }
    });
    return 0;
  }

  private advance(channelId: string): void {
    const remaining = this.db.prepare("SELECT 1 FROM pending WHERE destination='notice' AND held=0 AND notice_channel=? LIMIT 1").get(channelId);
    if (remaining) this.db.prepare("UPDATE notice_channels SET retry_at=0, failures=0 WHERE channel_id=?").run(channelId);
    else this.db.prepare("DELETE FROM notice_channels WHERE channel_id=?").run(channelId);
  }

  private failed(row: NoticeRow, error: unknown, startedPost: boolean): void {
    const failure: DiscordFailure = error && typeof error === "object" ? error : {};
    const limited = failure.status === 429 || failure.name === "RateLimitError";
    const global = failure.status === 401 || (limited && (failure.global === true || failure.rawError?.global === true));
    const minimum = limited ? failure.retryAfter ?? Number(failure.rawError?.retry_after) * 1_000 : 0;
    const delay = retryDelay(row.failures, minimum);
    this.atomic(() => {
      const due = Date.now() + delay;
      if (global) this.db.prepare(`INSERT INTO notice_channels(channel_id,retry_at) VALUES (?,?)
        ON CONFLICT(channel_id) DO UPDATE SET retry_at=max(retry_at,excluded.retry_at)`).run(GLOBAL, due);
      if (!this.db.prepare("SELECT 1 FROM pending WHERE seq=? AND held=0").get(row.seq)) return;
      if (startedPost && failure.status === 400 && (failure.code === 50035 || failure.code === 50006)) {
        this.db.prepare("UPDATE pending SET held=1 WHERE seq=?").run(row.seq);
        this.advance(row.notice_channel);
        logWarning(`[JOURNAL] Discord rejected notice ${row.event_id} (code ${failure.code}). Payload retained locally.`);
        return;
      }
      if (startedPost && row.attempted_at === null && (limited || [400,401,403,404].includes(failure.status ?? 0))) {
        this.db.prepare("UPDATE pending SET attempted_at=NULL WHERE seq=?").run(row.seq);
      }
      this.db.prepare("UPDATE notice_channels SET retry_at=?, failures=failures+1 WHERE channel_id=?").run(due, row.notice_channel);
      logWarning(`[JOURNAL] Retrying notices for ${global ? "all Discord channels" : "channel " + row.notice_channel} in ${Math.ceil(delay / 1000)}s.`);
    });
  }
}
