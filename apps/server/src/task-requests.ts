import type { IncomingMessage, RequestListener, ServerResponse } from "node:http";
import type { Tasks } from "./tasks.ts";

export const taskRequestPath = "/agent-tasks";

type TaskCommand =
  | { action: "list"; chatId: string }
  | { action: "run"; chatId: string; agent: string; task: string; fresh: boolean; continues?: string; wait: boolean }
  | { action: "wait"; chatId: string; taskIds: string[] };

const maxBodyBytes = 1024 * 1024;

export function serveTaskRequests(tasks: Tasks): RequestListener {
  return (request, response) => {
    void respond(tasks, request, response).catch((error: unknown) => {
      if (response.headersSent) return response.destroy();
      sendJson(response, 400, { error: error instanceof Error ? error.message : String(error) });
    });
  };
}

async function respond(tasks: Tasks, request: IncomingMessage, response: ServerResponse): Promise<void> {
  if (request.method !== "POST") return sendJson(response, 405, { error: "Use POST." });
  const command = readCommand(await readBody(request));
  if (command === undefined) return sendJson(response, 400, { error: "Unrecognized request." });
  const { chatId } = command;
  if (command.action === "list") return sendJson(response, 200, { output: tasks.list(chatId) });
  const taskIds = command.action === "wait" ? command.taskIds : [tasks.run(command)];
  if (command.action === "run" && !command.wait) {
    return sendJson(response, 200, { output: taskIds.map((id) => tasks.started(chatId, id)).join("\n") });
  }
  const connection = new AbortController();
  response.once("close", () => connection.abort());
  const output = await tasks.wait(chatId, taskIds, connection.signal);
  if (connection.signal.aborted) return;
  sendJson(response, 200, { output });
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maxBodyBytes) throw new Error("The task is too long.");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return undefined;
  }
}

function readCommand(value: unknown): TaskCommand | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { action, chatId, agent, task, fresh, continues, wait, taskIds } = value as Record<string, unknown>;
  if (typeof chatId !== "string") return undefined;
  if (action === "list") return { action, chatId };
  if (action === "run" && typeof agent === "string" && typeof task === "string") {
    if (continues !== undefined && typeof continues !== "string") return undefined;
    return { action, chatId, agent, task, fresh: fresh === true, continues, wait: wait !== false };
  }
  if (action === "wait" && Array.isArray(taskIds) && taskIds.length > 0 && taskIds.every((id) => typeof id === "string")) {
    return { action, chatId, taskIds };
  }
  return undefined;
}

function sendJson(response: ServerResponse, status: number, body: { output: string } | { error: string }): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(body));
}
