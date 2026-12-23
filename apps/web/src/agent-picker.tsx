import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject } from "react";
import type { ModelSelection, ProfileSummary } from "@urakle/protocol";
import { AgentLogo } from "./agent-logo.tsx";
import { effortScale, gridRows, moveInGrid, type Direction, type EffortLevel, type GridRow } from "./model-grid.ts";
import { effortLabel, modelSelection } from "./model-selection.ts";
import { profileBadge } from "./profile-badge.ts";
import { highUsage, shortTermPercent, usageSentences } from "./usage.ts";

export type AgentChoice = ModelSelection & { profileId: string };

export function defaultChoice(profiles: ProfileSummary[]): AgentChoice {
  return { profileId: usableProfiles(profiles)[0]?.id ?? "" };
}

export function usableProfiles(profiles: ProfileSummary[]): ProfileSummary[] {
  return profiles.filter(({ signedOut }) => !signedOut);
}

type PickerProps = {
  profiles: ProfileSummary[];
  choice: AgentChoice;
  disabled?: boolean;
  onChange(choice: AgentChoice): void;
};

const directions: Record<string, Direction> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };

type ChoiceSummaryProps = { profile?: ProfileSummary; choice: AgentChoice; named?: boolean };

export function ChoiceSummary({ profile, choice, named = false }: ChoiceSummaryProps) {
  const { model, effort, modelOptions } = modelSelection(profile?.models, choice);
  if (!profile) return <span className="truncate text-muted">Choose an agent</span>;
  return (
    <>
      <AgentLogo agent={profile.agent} size={18} />
      <span className={named ? "truncate" : "sr-only"}>{profile.label}</span>
      <span className={`truncate ${named ? "text-muted" : ""}`}>{modelOptions.find(({ id }) => id === model)?.label ?? "Default model"}</span>
      <span className="shrink-0 text-faint">{effort === undefined ? "Default effort" : effortLabel(effort)}</span>
    </>
  );
}

export function AgentPicker({ profiles, choice, disabled = false, onChange }: PickerProps) {
  const profile = profiles.find(({ id }) => id === choice.profileId);
  const now = Date.now();
  const scale = useMemo(
    () => effortScale(profiles.flatMap(({ models = [] }) => models), choice.effort),
    [profiles, choice.effort],
  );
  const mostModels = Math.max(1, ...profiles.map(({ models = [] }) => models.length));

  return (
    <div className="@container" style={{ "--picker-height": `${1.875 + mostModels * 2.5 + 1.75}rem` } as CSSProperties}>
      <div className="flex gap-4 pt-4 pr-1 pb-1 pl-1.5 @md:gap-6">
        <ProfileRail profiles={profiles} chosen={choice.profileId} now={now} disabled={disabled} onChange={onChange} />
        <div className="flex min-w-0 flex-1 flex-col @lg:min-h-(--picker-height)">
          {profile && (
            <ModelGrid
              key={profile.id}
              label={profile.label}
              rows={gridRows(profile.models, choice)}
              scale={scale}
              disabled={disabled}
              onChange={(selection) => onChange({ profileId: profile.id, ...selection })}
            />
          )}
          <div role="status" className="mt-auto space-y-0.5 pt-2 text-[13px] leading-5 text-faint wrap-anywhere">
            {profile?.checkingModels && <p>Checking which models this agent offers…</p>}
            {profile?.modelsProblem !== undefined && <p>Could not check this agent’s models: {profile.modelsProblem}</p>}
            {profiles.filter(({ signedOut }) => signedOut).map(({ id, label }) => (
              <p key={id}>{label} is not signed in. Sign in with its CLI, using the profile’s config folder if it has one, then reload this page.</p>
            ))}
            {usageSentences(profile?.limits, now).map((sentence) => <p key={sentence}>{sentence}</p>)}
          </div>
        </div>
      </div>
    </div>
  );
}

type ProfileRailProps = {
  profiles: ProfileSummary[];
  chosen: string;
  now: number;
  disabled: boolean;
  onChange(choice: AgentChoice): void;
};

function ProfileRail({ profiles, chosen, now, disabled, onChange }: ProfileRailProps) {
  const rail = useRef<HTMLDivElement>(null);
  const focusChosen = useFocusOnChange(rail, chosen);
  const usable = usableProfiles(profiles);
  const index = usable.findIndex(({ id }) => id === chosen);

  const onKeyDown = (event: KeyboardEvent) => {
    const direction = directions[event.key];
    if (!direction) return;
    event.preventDefault();
    const next = usable[index + (direction === "up" || direction === "left" ? -1 : 1)];
    if (!next || disabled) return;
    focusChosen();
    onChange({ profileId: next.id });
  };

  return (
    <div ref={rail} role="radiogroup" aria-label="Agent" aria-disabled={disabled} onKeyDown={onKeyDown} className="flex flex-col gap-2">
      {profiles.map((profile) => {
        const isChosen = profile.id === chosen;
        const used = shortTermPercent(profile.limits, now);
        const badge = profileBadge(profile, profiles);
        const usage = used === undefined ? "" : `, ${used}% of its short-term limit used`;
        const note = profile.signedOut ? ", not signed in" : usage;
        return (
          <button
            key={profile.id}
            type="button"
            role="radio"
            aria-checked={isChosen}
            aria-label={`${profile.label}${note}`}
            title={`${profile.label}${note}`}
            tabIndex={isChosen || (index === -1 && profile === usable[0]) ? 0 : -1}
            disabled={disabled || profile.signedOut}
            onClick={() => !isChosen && onChange({ profileId: profile.id })}
            className={`relative grid size-12 shrink-0 place-items-center rounded-full transition-colors ${isChosen ? "bg-lift" : "enabled:hover:bg-lift/50"} ${profile.signedOut ? "opacity-40 grayscale" : ""}`}
          >
            <UsageRing used={profile.signedOut ? undefined : used} chosen={isChosen} />
            <AgentLogo agent={profile.agent} size={22} />
            {badge && (
              <span className="absolute -right-1 -bottom-0.5 rounded-md bg-ink px-1 text-[11px] leading-4 font-semibold text-surface">{badge}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

function UsageRing({ used, chosen }: { used?: number; chosen: boolean }) {
  const color = used !== undefined && used >= highUsage ? "stroke-warning" : chosen ? "stroke-accent" : "stroke-faint";
  return (
    <svg viewBox="0 0 48 48" fill="none" aria-hidden="true" className="absolute inset-0 -rotate-90" strokeWidth="2">
      <circle cx="24" cy="24" r="22" className="stroke-lift" />
      {used !== undefined && used > 0 && (
        <circle cx="24" cy="24" r="22" pathLength="100" strokeDasharray={`${Math.min(used, 100)} 100`} className={color} />
      )}
    </svg>
  );
}

type ModelGridProps = {
  label: string;
  rows: GridRow[];
  scale: EffortLevel[];
  disabled: boolean;
  onChange(selection: ModelSelection): void;
};

function ModelGrid({ label, rows, scale, disabled, onChange }: ModelGridProps) {
  const grid = useRef<HTMLDivElement>(null);
  const chosenRow = rows.find(({ chosen }) => chosen);
  const focusChosen = useFocusOnChange(grid, `${chosenRow?.model}/${chosenRow?.chosenLevel}`);
  const columns = scale.length > 0 ? "@lg:grid-cols-[minmax(7rem,1fr)_minmax(0,var(--levels-width))]" : "";

  const onKeyDown = (event: KeyboardEvent) => {
    const direction = directions[event.key];
    if (!direction) return;
    event.preventDefault();
    const next = moveInGrid(rows, direction);
    if (!next || disabled) return;
    focusChosen();
    onChange(next);
  };

  return (
    <div
      ref={grid}
      role="radiogroup"
      aria-label="Model and effort"
      aria-disabled={disabled}
      onKeyDown={onKeyDown}
      style={{ "--levels-width": `${scale.length * 5.25}rem` } as CSSProperties}
    >
      <div className={`grid items-center text-[13px] text-faint ${columns}`}>
        <span className="truncate text-sm leading-7.5 text-muted">{label}</span>
        <span aria-hidden="true" className="flex text-[11px] @lg:text-[13px]">
          {scale.map(({ id, label }) => (
            <span key={id} className={`flex-1 truncate text-center ${id === chosenRow?.chosenLevel ? "text-ink" : ""}`}>{label}</span>
          ))}
        </span>
      </div>
      {rows.map((row) => (
        <div key={row.model ?? ""} className={`grid items-center pb-2 @lg:h-10 @lg:pb-0 ${columns}`}>
          <button
            type="button"
            role="radio"
            aria-checked={row.chosen && row.chosenLevel === undefined}
            aria-label={`${row.label}, default effort`}
            title={row.resolvedModel ?? row.label}
            tabIndex={row.chosen && row.chosenLevel === undefined ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange({ model: row.model })}
            className={`h-9 truncate rounded-lg text-left text-[15px] transition-colors hover:text-ink @lg:h-10 ${row.chosen ? "text-ink" : "text-muted"}`}
          >
            {row.label}
          </button>
          {row.levels.length > 0
            ? <EffortLine row={row} scale={scale} disabled={disabled} onChange={onChange} />
            : <span className="text-[13px] text-faint @lg:pl-6.5">{row.note}</span>}
        </div>
      ))}
    </div>
  );
}

type EffortLineProps = Pick<ModelGridProps, "scale" | "disabled" | "onChange"> & { row: GridRow };

function EffortLine({ row, scale, disabled, onChange }: EffortLineProps) {
  const column = (level: string) => scale.findIndex(({ id }) => id === level);
  const center = (index: number) => ((index + 0.5) / scale.length) * 100;
  const first = column(row.levels[0]!);
  const last = column(row.levels.at(-1)!);
  const chosen = row.chosenLevel === undefined ? undefined : column(row.chosenLevel);
  return (
    <div className="relative h-8 @lg:h-10">
      <span className="absolute top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-lift" style={{ left: `${center(first)}%`, width: `${center(last) - center(first)}%` }} />
      <span
        className="absolute top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-accent motion-safe:transition-[width]"
        style={{ left: `${center(first)}%`, width: `${chosen === undefined ? 0 : center(chosen) - center(first)}%` }}
      />
      {row.levels.map((level) => {
        const index = column(level);
        const isChosen = index === chosen;
        const isBelow = chosen !== undefined && index < chosen;
        return (
          <button
            key={level}
            type="button"
            role="radio"
            aria-checked={isChosen}
            aria-label={`${row.label}, ${effortLabel(level)}`}
            title={effortLabel(level)}
            tabIndex={isChosen ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange({ model: row.model, effort: level })}
            className="group absolute inset-y-0 grid place-items-center rounded-full data-focus-visible:outline-none"
            style={{ left: `${(index / scale.length) * 100}%`, width: `${100 / scale.length}%` }}
          >
            <span className={`size-2 rounded-full motion-safe:transition ${isBelow ? "bg-accent" : "bg-point group-hover:bg-ink"} group-hover:scale-150`} />
          </button>
        );
      })}
      {chosen !== undefined && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 min-w-13 -translate-1/2 rounded-full bg-accent px-2 text-center text-xs leading-7 @lg:min-w-19 @lg:px-3 @lg:text-[13px] font-semibold whitespace-nowrap text-on-accent motion-safe:transition-[left]"
          style={{ left: `${center(chosen)}%` }}
        >
          {effortLabel(row.chosenLevel!)}
        </span>
      )}
    </div>
  );
}

function useFocusOnChange(container: RefObject<HTMLElement | null>, value: string) {
  const [requested, setRequested] = useState(0);
  useEffect(() => {
    if (requested > 0) container.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
  }, [container, requested, value]);
  return () => setRequested((count) => count + 1);
}
