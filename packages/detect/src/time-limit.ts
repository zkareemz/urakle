export type LookupLimits = { timeLimitMs?: number | undefined; cancelled?: AbortSignal | undefined };

const defaultTimeLimitMs = 15_000;

export async function withinTimeLimit<Result>(
  look: (cancelled: AbortSignal) => Promise<Result>,
  { timeLimitMs = defaultTimeLimitMs, cancelled }: LookupLimits,
): Promise<Result> {
  cancelled?.throwIfAborted();
  const waiting = new AbortController();
  const cancel = () => waiting.abort(cancelled?.reason);
  const timer = setTimeout(() => waiting.abort(new Error(timeoutReason(timeLimitMs))), timeLimitMs);
  cancelled?.addEventListener("abort", cancel, { once: true });
  const waitEnded = new Promise<never>((_resolve, reject) => {
    waiting.signal.addEventListener("abort", () => reject(waiting.signal.reason), { once: true });
  });
  try {
    return await Promise.race([waitEnded, look(waiting.signal)]);
  } finally {
    clearTimeout(timer);
    cancelled?.removeEventListener("abort", cancel);
  }
}

function timeoutReason(timeLimitMs: number): string {
  return `no answer after ${timeLimitMs / 1000} seconds (a drive may be slow or disconnected; restart urakle to try again)`;
}
