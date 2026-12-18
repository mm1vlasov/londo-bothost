import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { logError, logWarning } from "../utils/logger.js";
import type { SystemLogEvent } from "./siteLogs.js";
import type { MemberNotice } from "./welcome.js";
import { NoticeQueue, retryDelay, type NoticeDelivery } from "./noticeQueue.js";

export const LOG_BATCH_SIZE = 25;
type Row = { seq: number; event_id: string; payload: string };
type Deliveries = {
  site?: (events: SystemLogEvent[]) => Promise<boolean[]>;
  notice?: NoticeDelivery;
};

class DeliveryWorker {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  private stopped = false;
  private failures = 0;
  private requested = false;
  private scheduledAt = 0;
  private retryAt = 0;

  constructor(private readonly destination: "site" | "notice", private readonly deliver: () => Promise<number | null>) {}

  wake(delay = 25): void {
    if (this.stopped) return;
    if (this.running) { this.requested = true; return; }
    const now = Date.now();
    const at = Math.max(this.retryAt, now + delay);
    if (this.timer && this.scheduledAt <= at) return;
    if (this.timer) clearTimeout(this.timer);
    this.scheduledAt = at;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.requested = false;
      this.running = this.run();
    }, at - now);
    this.timer.unref();
  }

  private async run(): Promise<void> {
    let next: number | null = null;
    try {
      next = await this.deliver();
      this.retryAt = 0;
      this.failures = 0;
    } catch (error) {
      const retryAfter = error && typeof error === "object" && "retryAfterMs" in error ? Number(error.retryAfterMs) : 0;
      next = retryDelay(this.failures++, retryAfter);
      this.retryAt = Date.now() + next;
      logWarning(`[JOURNAL] ${this.destination} delivery pending. Retrying in ${Math.ceil(next / 1000)}s.`);
    } finally {
      this.running = null;
      if (this.requested) next = 0;
      if (next !== null) this.wake(next);
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.running;
  }
}

/** Each destination advances independently and acknowledges only durable, confirmed work. */
export class DiscordEventJournal {
  private readonly db: DatabaseSync;
  private readonly site: DeliveryWorker;
  private readonly notices: DeliveryWorker;
  private readonly queue: NoticeQueue | null;
  private noticesReady = false;

  constructor(path: string, private readonly deliver: Deliveries) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA busy_timeout = 2000;
      CREATE TABLE IF NOT EXISTS pending (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, destination TEXT NOT NULL, event_id TEXT NOT NULL, payload TEXT NOT NULL,
        attempted_at INTEGER, held INTEGER NOT NULL DEFAULT 0, UNIQUE(destination, event_id)
      );
      CREATE INDEX IF NOT EXISTS pending_delivery ON pending(destination, held, seq);
      CREATE TABLE IF NOT EXISTS notice_receipts (event_id TEXT PRIMARY KEY, confirmed_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS receipt_time ON notice_receipts(confirmed_at);
    `);
    this.site = new DeliveryWorker("site", () => this.sendSiteBatch());
    this.queue = deliver.notice ? new NoticeQueue(this.db, deliver.notice, action => this.transaction(action)) : null;
    this.notices = new DeliveryWorker("notice", () => this.queue?.deliverNext() ?? Promise.resolve(null));
    if (deliver.site) this.site.wake();
  }

  startNotices(): void {
    this.noticesReady = true;
    if (this.deliver.notice) this.notices.wake();
  }

  record(event: SystemLogEvent, notice?: MemberNotice): void {
    try {
      let wakeNotices = false;
      this.transaction(() => {
        if (this.deliver.site) {
          const payload = { ...event, occurredAt: event.occurredAt ?? new Date().toISOString() };
          this.db.prepare("INSERT OR IGNORE INTO pending(destination,event_id,payload) VALUES ('site',?,?)")
            .run(event.sourceEventId, JSON.stringify(payload));
        }
        if (this.queue && notice) wakeNotices = this.queue.enqueue(event.sourceEventId, notice);
      });
      if (this.deliver.site) this.site.wake();
      if (this.noticesReady && wakeNotices) this.notices.wake();
    } catch (error) {
      logError(`[JOURNAL] Could not store event ${event.sourceEventId}: ${error instanceof Error ? error.message : "storage error"}`);
    }
  }

  private transaction(action: () => void): void {
    this.db.exec("BEGIN IMMEDIATE");
    try { action(); this.db.exec("COMMIT"); }
    catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }

  private async sendSiteBatch(): Promise<number | null> {
    const rows = this.db.prepare("SELECT seq,event_id,payload FROM pending WHERE destination='site' AND held=0 ORDER BY seq LIMIT ?")
      .all(LOG_BATCH_SIZE) as Row[];
    if (!rows.length || !this.deliver.site) return null;
    const accepted = await this.deliver.site(rows.map(row => JSON.parse(row.payload) as SystemLogEvent));
    if (accepted.length !== rows.length) throw new Error("Incomplete site receipt.");
    this.transaction(() => {
      const remove = this.db.prepare("DELETE FROM pending WHERE seq=?");
      const hold = this.db.prepare("UPDATE pending SET held=1 WHERE seq=?");
      rows.forEach((row, index) => {
        if (accepted[index]) remove.run(row.seq);
        else {
          hold.run(row.seq);
          logWarning(`[JOURNAL] Site rejected event ${row.event_id}. Its original payload is retained locally.`);
        }
      });
    });
    return 0;
  }

  async close(): Promise<void> {
    await Promise.all([this.site.stop(), this.notices.stop()]);
    this.db.close();
  }
}
