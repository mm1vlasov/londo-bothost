import type { SiteLogConfig } from "../config/siteLogs.js";
import { logWarning } from "../utils/logger.js";

const LOG_TIMEOUT_MS = 5_000;

export type SystemLogEvent = {
  actor?: { discordId: string; displayName: string; username: string };
  family?: "MEMPHIS" | null;
  metadata: Record<string, string | number | boolean | string[]>;
  discordChannelId?: string;
  serverId: string;
  sourceEventId: string;
  summary: string;
  target?: { discordId: string; displayName: string; username: string };
  type?: "APPLICATION_CREATED" | "APPLICATION_CALL_STARTED" | "APPLICATION_ACCEPTED" | "APPLICATION_REJECTED" | "MEMBER_JOINED" | "MEMBER_LEFT" | "SYSTEM_EVENT";
  occurredAt?: string;
};

type FetchImplementation = (input: string | URL, init?: RequestInit) => Promise<Response>;

function endpointFor(siteUrl: string): string {
  return new URL("/api/internal/logs", siteUrl).toString();
}

function logPayload(event: SystemLogEvent) {
  return {
    sourceEventId: event.sourceEventId,
    type: event.type ?? "SYSTEM_EVENT",
    family: event.family ?? null,
    serverId: event.serverId,
    summary: event.summary,
    result: "SUCCESS",
    metadata: event.metadata,
    actor: event.actor,
    target: event.target,
    discordChannelId: event.discordChannelId,
    occurredAt: event.occurredAt ?? new Date().toISOString(),
  };
}

function safeFailureReason(error: unknown): string {
  if (error instanceof DOMException && error.name === "AbortError") {
    return "timeout";
  }

  if (error instanceof Error) {
    return "network error";
  }

  return "unknown error";
}

/** Compatibility transport for a single event. The journal owns retries. */
export async function sendLogEvent(
  config: SiteLogConfig,
  event: SystemLogEvent,
  options: { fetchImplementation?: FetchImplementation; timeoutMs?: number } = {},
): Promise<boolean> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? LOG_TIMEOUT_MS);
  const fetchImplementation = options.fetchImplementation ?? globalThis.fetch;

  try {
    const response = await fetchImplementation(endpointFor(config.siteUrl), {
      body: JSON.stringify(logPayload(event)),
      headers: { "content-type": "application/json", "x-londo-bot-secret": config.apiSecret },
      method: "POST",
      signal: controller.signal,
    });

    if (!response.ok) {
      logWarning(`Site log delivery failed: HTTP ${response.status}.`);
      return false;
    }

    return true;
  } catch (error) {
    logWarning(`Site log delivery failed: ${safeFailureReason(error)}.`);
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

/** Results correspond to the original entries. Only an explicit validation rejection may be set aside. */
export async function sendLogBatch(config: SiteLogConfig, events: SystemLogEvent[], fetcher: FetchImplementation = fetch): Promise<boolean[]> {
  async function post(payload: unknown) {
    const response = await fetcher(endpointFor(config.siteUrl), {
      method: "POST", headers: { "content-type": "application/json", "x-londo-bot-secret": config.apiSecret },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 429 || response.status === 503) {
      const after = response.headers.get("retry-after");
      const duration = after && /^\d+(?:\.\d+)?$/.test(after) ? Number(after) * 1000 : Date.parse(after ?? "") - Date.now();
      throw Object.assign(new Error("Site temporarily unavailable."), { retryAfterMs: Math.min(2_147_000_000, Math.max(0, duration) || 0) });
    }
    return response;
  }
  const payloads = events.map(logPayload);
  const response = await post({ events: payloads });
  if (response.status === 413 || (response.status === 400 && (await response.json()).error === "type is required.")) {
    // Previous releases accept one object. A large batch can also be safely retried as individual records.
    const results = [];
    for (const payload of payloads) {
      const single = await post(payload);
      if (single.status === 400 || single.status === 413) { results.push(false); continue; }
      if (!single.ok || (await single.json()).accepted !== true) throw new Error("Missing single-event receipt.");
      results.push(true);
    }
    return results;
  }
  if (!response.ok) throw new Error("Site log delivery unavailable.");
  const { results } = await response.json() as { results?: Array<{ accepted?: boolean; sourceEventId?: string }> };
  if (!Array.isArray(results) || results.length !== events.length) throw new Error("Incomplete batch receipt.");
  return results.map((result, index) => {
    if (result?.accepted === false && result.sourceEventId === events[index].sourceEventId) return false;
    if (result?.accepted !== true || result.sourceEventId !== events[index].sourceEventId) throw new Error("Unconfirmed event.");
    return true;
  });
}
