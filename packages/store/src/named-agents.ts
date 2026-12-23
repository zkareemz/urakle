import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { NamedAgent, NamedAgentInput } from "@urakle/protocol";

type AgentRow = {
  id: string;
  name: string;
  profile_id: string;
  model: string | null;
  effort: string | null;
  description: string | null;
  instructions: string | null;
};

export type NamedAgents = {
  list(): NamedAgent[];
  save(agent: NamedAgentInput): NamedAgent;
  remove(agentId: string): void;
};

const agentColumns = "id, name, profile_id, model, effort, description, instructions";
const usableName = /^[a-z][a-z0-9_-]{0,39}$/;

export function createNamedAgents(db: DatabaseSync): NamedAgents {
  const selectAgents = db.prepare(`SELECT ${agentColumns} FROM named_agents ORDER BY name`);
  const selectIdByName = db.prepare("SELECT id FROM named_agents WHERE name = ?");
  const insertAgent = db.prepare(
    `INSERT INTO named_agents (name, profile_id, model, effort, description, instructions, id)
     VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING ${agentColumns}`,
  );
  const updateAgent = db.prepare(
    `UPDATE named_agents SET name = ?, profile_id = ?, model = ?, effort = ?, description = ?, instructions = ?
     WHERE id = ? RETURNING ${agentColumns}`,
  );
  const deleteAgent = db.prepare("DELETE FROM named_agents WHERE id = ?");

  return {
    list: () => selectAgents.all().map((row) => toAgent(row as AgentRow)),
    save({ id, name, profileId, model, effort, description, instructions }) {
      if (!usableName.test(name)) {
        throw new Error(
          "Choose a name that starts with a letter and has up to 40 lowercase letters, digits, hyphens or underscores.",
        );
      }
      const owner = selectIdByName.get(name)?.["id"];
      if (owner !== undefined && owner !== id) throw new Error(`An agent named "${name}" already exists.`);
      const values = [name, profileId, model ?? null, effort ?? null, filled(description), filled(instructions)];
      const row = id === undefined ? insertAgent.get(...values, randomUUID()) : updateAgent.get(...values, id);
      if (row === undefined) throw unknownAgent();
      return toAgent(row as AgentRow);
    },
    remove(agentId) {
      if (Number(deleteAgent.run(agentId).changes) === 0) throw unknownAgent();
    },
  };
}

function filled(text: string | undefined): string | null {
  const trimmed = text?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
}

function unknownAgent(): Error {
  return new Error("This agent no longer exists.");
}

function toAgent(row: AgentRow): NamedAgent {
  const agent: NamedAgent = { id: row.id, name: row.name, profileId: row.profile_id };
  if (row.model !== null) agent.model = row.model;
  if (row.effort !== null) agent.effort = row.effort;
  if (row.description !== null) agent.description = row.description;
  if (row.instructions !== null) agent.instructions = row.instructions;
  return agent;
}
