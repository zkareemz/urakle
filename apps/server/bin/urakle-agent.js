#!/usr/bin/env node
import { Agent, request } from "node:http";

const usage = `Usage: urakle-agent.js --server <url> --chat <id> <command>
  list                             list the named agents and the earlier tasks of the chat
  run <name> [options] [task]      give an agent a task; without [task] it is read from standard input
      --image <name>               give it this image of the chat; repeat it for more images
      --continue <taskId>          continue the work of that earlier task, with its memory
      --new                        start without memory of earlier tasks
      --no-wait                    do not wait for the result
  wait <taskId>...                 wait for the results of tasks`;

try {
  console.log(await send(await readCommand(process.argv.slice(2))));
} catch (error) {
  console.error(`urakle-agent error: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}

async function readCommand(args) {
  const [serverFlag, server, chatFlag, chatId, action, ...rest] = args;
  if (serverFlag !== "--server" || chatFlag !== "--chat" || !server || !chatId) throw new Error(usage);
  if (action === "list") return { server, body: { chatId, action } };
  if (action === "wait" && rest.length > 0) return { server, body: { chatId, action, taskIds: rest } };
  if (action !== "run" || !rest[0]) throw new Error(usage);
  const [name, ...words] = rest;
  const options = readOptions(words);
  const task = words.length > 0 ? words.join(" ") : await readStandardInput();
  const agent = name.replace(/^#/, "");
  return { server, body: { chatId, action, agent, task, ...options } };
}

function readOptions(words) {
  const options = { fresh: false, continues: undefined, images: [], wait: true };
  while (["--new", "--no-wait", "--continue", "--image"].includes(words[0])) {
    const option = words.shift();
    if (option === "--new") options.fresh = true;
    if (option === "--no-wait") options.wait = false;
    if (option === "--continue") options.continues = requiredValue(words);
    if (option === "--image") options.images.push(requiredValue(words));
  }
  return options;
}

function requiredValue(words) {
  const value = words.shift();
  if (!value) throw new Error(usage);
  return value;
}

async function readStandardInput() {
  if (process.stdin.isTTY) throw new Error(usage);
  process.stdin.setEncoding("utf8");
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  return text;
}

function send({ server, body }) {
  return new Promise((resolve, reject) => {
    const options = { method: "POST", agent: new Agent(), headers: { "content-type": "application/json" } };
    const call = request(new URL("/agent-tasks", server), options, async (response) => {
      try {
        response.setEncoding("utf8");
        let text = "";
        for await (const chunk of response) text += chunk;
        const answer = JSON.parse(text);
        if (response.statusCode === 200) resolve(answer.output);
        else reject(new Error(answer.error));
      } catch (error) {
        reject(error);
      }
    });
    call.on("error", (error) => reject(new Error(`Could not reach urakle at ${server}: ${error.message}`)));
    call.end(JSON.stringify(body));
  });
}
