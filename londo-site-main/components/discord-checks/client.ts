export class ApplyRequestError extends Error {
  constructor(message: string, readonly code?: string) { super(message); }
}

export async function applyRequest<T>(body: object): Promise<T> {
  let response: Response;
  try {
    response = await fetch("/api/apply", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(body), ...("operation" in body && ["MEMBERSHIP", "SUBMIT"].includes(String(body.operation)) && { signal: AbortSignal.timeout(45_000) }),
    });
  } catch {
    throw new ApplyRequestError("Связь с сайтом прервалась. Попробуй повторить действие.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    const fallback = response.status === 401 ? "Войди в Discord на сайте ещё раз." : "Не удалось подтвердить результат. Попробуй ещё раз.";
    throw new ApplyRequestError(data?.error || fallback, data?.code);
  }
  return data as T;
}
