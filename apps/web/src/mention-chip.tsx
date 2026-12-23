import { Bot, File, Zap } from "lucide-react";
import type { AgentSkill, NamedAgent, ProfileSummary } from "@urakle/protocol";
import { AgentLogo } from "./agent-logo.tsx";
import { agentSetup } from "./agent-menu.ts";
import { mentionOf, type Chip } from "./message-draft.ts";

export type MentionSources = {
  skills?: readonly AgentSkill[];
  agents?: readonly NamedAgent[];
  profiles?: readonly ProfileSummary[];
};

const icons = { file: File, agent: Bot, skill: Zap };

export function MentionChip({ chip, ...sources }: MentionSources & { chip: Chip }) {
  const { name, title, logo, setup } = labelOf(chip, sources);
  const Icon = icons[chip.kind];
  return (
    <span
      contentEditable={false}
      data-chip={chip.value}
      data-kind={chip.kind}
      title={title}
      className="relative mx-px mt-0.5 inline-block max-w-full truncate rounded-md bg-lift px-1.5 align-top text-[0.92em] leading-5 [&_:is(img,svg)]:mr-1 [&_:is(img,svg)]:inline [&_:is(img,svg)]:align-[-0.15em]"
    >
      <span className="sr-only">{mentionOf(chip)}</span>
      <span aria-hidden className="select-none">
        <Icon size={14} className="text-muted" />
        {logo && <AgentLogo agent={logo} size={14} />}
        <span className="font-medium">{name}</span>
        {setup && <span className="ml-1 text-muted">{setup}</span>}
      </span>
    </span>
  );
}

function labelOf({ kind, value }: Chip, { skills = [], agents = [], profiles = [] }: MentionSources) {
  if (kind === "file") return { name: value.split("/").filter(Boolean).at(-1) ?? value, title: value };
  if (kind === "skill") {
    const skill = skills.find(({ invocation }) => invocation.trimEnd() === value);
    return { name: skill?.name ?? value, title: skill?.description ?? value };
  }
  const agent = agents.find(({ name }) => name === value);
  if (!agent) return { name: value, title: value };
  const { profile, selection } = agentSetup(agent, profiles);
  if (!profile) return { name: value, title: selection };
  return { name: value, title: `${profile.label}, ${selection}`, logo: profile.agent, setup: selection };
}
