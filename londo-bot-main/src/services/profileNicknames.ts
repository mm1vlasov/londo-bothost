import type { Guild } from "discord.js";
import type { SiteLogConfig } from "../config/siteLogs.js";
import { logWarning } from "../utils/logger.js";
import { nicknameGuard } from "./nicknameGuard.js";

type Job = { userId: string; version: string; discordId: string; nickname: string | null };

export class ProfileNicknameSync {
  private timer?: NodeJS.Timeout;
  private after = "";
  private running = false;
  constructor(private guild: Guild, private config: SiteLogConfig) {}

  start() {
    void this.poll();
    this.timer = setInterval(() => void this.poll(), 30_000);
    this.timer.unref();
  }
  stop() { clearInterval(this.timer); }

  private async request(url: URL, body?: object) {
    const response = await fetch(url, {
      method: body ? "POST" : "GET", signal: AbortSignal.timeout(10_000),
      headers: { "content-type": "application/json", "x-londo-bot-secret": this.config.apiSecret },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) throw Error("Nickname queue unavailable");
    return response;
  }

  async poll() {
    if (this.running) return;
    this.running = true;
    try {
      const url = new URL("/api/internal/profile-nicknames", this.config.siteUrl);
      url.searchParams.set("after", this.after);
      const { jobs } = await (await this.request(url)).json() as { jobs: Job[] };
      for (const job of jobs) {
        try {
          const member = await this.guild.members.fetch({ user: job.discordId, force: true });
          if (member.nickname !== job.nickname) {
            await nicknameGuard.allowNicknameChange(member.id, () => member.setNickname(job.nickname, "LONDO profile update"));
          }
          await this.request(url, { userId: job.userId, version: job.version });
        } catch { logWarning("[PROFILE] Nickname synchronization will retry."); }
        this.after = job.userId;
      }
      if (jobs.length < 25) this.after = "";
    } catch { logWarning("[PROFILE] Nickname queue unavailable."); }
    finally { this.running = false; }
  }
}
