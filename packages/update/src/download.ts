const answerLimitMs = 10_000;
const downloadLimitMs = 10 * 60_000;

export function readText(url: string, get: typeof fetch): Promise<string> {
  return request(url, get, answerLimitMs, (response) => response.text());
}

export function readFile(url: string, get: typeof fetch): Promise<Buffer> {
  return request(url, get, downloadLimitMs, async (response) => Buffer.from(await response.arrayBuffer()));
}

export async function readRedirect(url: string, get: typeof fetch): Promise<string> {
  const signal = AbortSignal.timeout(answerLimitMs);
  const response = await explainFailure(url, get(url, { redirect: "manual", signal }));
  await response.body?.cancel();
  const target = response.headers.get("location");
  if (target === null) throw new Error(`${url} answered ${response.status} without a redirect`);
  return target;
}

async function request<Content>(
  url: string,
  get: typeof fetch,
  limitMs: number,
  read: (response: Response) => Promise<Content>,
): Promise<Content> {
  const response = await explainFailure(url, get(url, { signal: AbortSignal.timeout(limitMs) }));
  if (response.ok) return explainFailure(url, read(response));
  await response.body?.cancel();
  throw new Error(`${url} answered ${response.status}`);
}

async function explainFailure<Result>(url: string, connection: Promise<Result>): Promise<Result> {
  try {
    return await connection;
  } catch (error) {
    const { message, cause } = error as Error;
    const reason = cause instanceof Error && cause.message !== "" ? cause.message : message;
    throw new Error(`The connection to ${new URL(url).host} failed: ${reason}`);
  }
}
