import { File, Folder } from "lucide-react";
import type { NamedAgent, ProfileSummary } from "@urakle/protocol";
import { AgentLogo } from "./agent-logo.tsx";
import { agentSetup, insertAgent, type AgentSetup, type AgentToken } from "./agent-menu.ts";
import type { ChatFolders, ChatSkills } from "./chat-state.ts";
import { insertEntry, matchingEntries, type FileToken } from "./file-menu.ts";
import type { Draft } from "./message-draft.ts";
import { matchByName } from "./name-match.ts";
import { insertSkill, matchingSkills, type SkillToken } from "./skill-menu.ts";

export type ActiveToken = ({ kind: "skill" } & SkillToken) | ({ kind: "file" } & FileToken) | ({ kind: "agent" } & AgentToken);

type MenuItem = { key: string; label: string; description?: string; icon?: "file" | "folder"; setup?: AgentSetup };

export type Insertion = { draft: Draft; cursor: number };

type Menu = {
  label: string;
  items: MenuItem[];
  empty: string;
  note?: string;
  insert(index: number): Insertion;
};

export type MenuSources = {
  skills?: ChatSkills;
  files?: ChatFolders;
  agents?: readonly NamedAgent[];
  profiles?: readonly ProfileSummary[];
};

export function keyOf(token: ActiveToken, text: string): string {
  return `${token.kind}:${"start" in token ? token.start : 0}:${text.slice(0, token.end)}`;
}

export function buildMenu(
  token: ActiveToken,
  draft: Draft,
  { skills, files, agents = [], profiles = [] }: MenuSources,
): Menu {
  if (token.kind === "agent") {
    const found = matchByName(agents, token.query);
    return {
      label: "Agents",
      items: found.map((agent) => ({
        key: agent.id,
        label: `#${agent.name}`,
        description: agent.description,
        setup: agentSetup(agent, profiles),
      })),
      empty: "No agents found.",
      insert: (index) => insertAgent(draft, token, found[index]!),
    };
  }
  if (token.kind === "skill") {
    const found = matchingSkills(skills?.list ?? [], token.query);
    return {
      label: "Skills",
      items: found.map(({ name, invocation, description }) => ({ key: name, label: invocation.trim(), description })),
      empty: noSkillsText(skills),
      insert: (index) => insertSkill(draft, token, found[index]!),
    };
  }
  const listing = files?.[token.folder];
  const found = matchingEntries(listing?.entries ?? [], token.filter);
  return {
    label: "Files",
    items: found.map(({ name, kind }) => ({ key: name, label: kind === "folder" ? `${name}/` : name, icon: kind })),
    empty: listing === undefined ? "Loading…" : (listing.unavailable ?? "No files found."),
    note: listing?.truncated && "Only the first part of this folder is listed. Type to narrow it down.",
    insert: (index) => insertEntry(draft, token, found[index]!),
  };
}

function noSkillsText(skills: ChatSkills | undefined): string {
  if (skills?.loading) return "Loading…";
  return skills?.unavailable ? "Skills could not be listed for this agent." : "No skills found.";
}

type SuggestionMenuProps = {
  id: string;
  menu: Menu;
  active: number;
  onHover(index: number): void;
  onPick(index: number): void;
};

export function SuggestionMenu({ id, menu, active, onHover, onPick }: SuggestionMenuProps) {
  if (menu.items.length === 0) {
    return (
      <p role="status" className="pop absolute inset-x-0 bottom-full z-20 mb-2 rounded-2xl bg-float px-4 py-3 text-sm text-muted shadow-float">
        {menu.empty}
      </p>
    );
  }
  return (
    <div className="pop absolute inset-x-0 bottom-full z-20 mb-2 flex max-h-[min(18rem,var(--menu-room,18rem))] flex-col rounded-2xl bg-float p-1.5 shadow-float">
      <ul id={id} role="listbox" aria-label={menu.label} className="min-h-0 overflow-y-auto">
        {menu.items.map((item, index) => (
          <li
            key={item.key}
            id={`${id}-${index}`}
            role="option"
            aria-selected={index === active}
            className="flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 aria-selected:bg-lift/60"
            onMouseDown={(event) => event.preventDefault()}
            onMouseMove={() => index !== active && onHover(index)}
            onClick={() => onPick(index)}
          >
            {item.icon === "folder" && <Folder size={15} className="shrink-0 text-muted" aria-hidden />}
            {item.icon === "file" && <File size={15} className="shrink-0 text-muted" aria-hidden />}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2.5 text-sm">
                <span className={`truncate font-medium ${item.setup ? "max-w-3/4 shrink-0" : ""}`}>{item.label}</span>
                {item.setup && <Setup {...item.setup} />}
              </div>
              {item.description && <div className="truncate text-xs text-muted">{item.description}</div>}
            </div>
          </li>
        ))}
      </ul>
      {menu.note && <p className="px-3 pt-1 pb-1.5 text-xs text-muted">{menu.note}</p>}
    </div>
  );
}

function Setup({ profile, selection }: AgentSetup) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted">
      {profile && <AgentLogo agent={profile.agent} size={15} />}
      {profile && <span className="sr-only">{profile.label}</span>}
      <span className="truncate" title={selection}>{selection}</span>
    </span>
  );
}
