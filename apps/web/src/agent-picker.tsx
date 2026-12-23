import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject } from "react";
import { Button, Dialog, DialogTrigger, Popover } from "react-aria-components";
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

function ChoiceSummary({ profile, choice, named = false }: ChoiceSummaryProps) {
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

type PickerButtonProps = PickerProps & { named?: boolean; className: string };

export function AgentPickerButton({ named, className, ...picker }: PickerButtonProps) {
  const { profiles, choice, disabled } = picker;
  return (
    <DialogTrigger>
      <Button aria-label="Agent, model and effort" isDisabled={disabled} className={className}>
        <ChoiceSummary profile={profiles.find(({ id }) => id === choice.profileId)} choice={choice} named={named} />
      </Button>
      <Popover
        placement="bottom end"
        className="w-[min(33rem,calc(100vw-1.5rem))] overflow-y-auto rounded-2xl bg-float p-3 text-ink shadow-float transition duration-150 ease-snappy data-entering:scale-96 data-entering:opacity-0 data-exiting:scale-98 data-exiting:opacity-0"
      >
        <Dialog aria-label="Agent, model and effort" className="outline-none">
          {({ close }) => <AgentPicker {...picker} onDone={close} />}
        </Dialog>
      </Popover>
    </DialogTrigger>
  );
}

function AgentPicker({ profiles, choice, disabled = false, onChange, onDone }: PickerProps & { onDone(): void }) {
  const profile = profiles.find(({ id }) => id === choice.profileId);
  const now = Date.now();
  const scale = useMemo(
    () => effortScale(profiles.flatMap(({ models = [] }) => models), choice.effort),
    [profiles, choice.effort],
  );
  const mostModels = Math.max(1, ...profiles.map(({ models = [] }) => models.length));

  return (
    <div className="@container" style={{ "--picker-height": `${1.75 + mostModels * 2.25 + 1.75}rem` } as CSSProperties}>
      <div className="flex gap-4 p-0.5">
        <ProfileRail profiles={profiles} chosen={choice.profileId} now={now} disabled={disabled} onChange={onChange} />
        <div className="flex min-w-0 flex-1 flex-col @md:min-h-(--picker-height)">
          {profile && (
            <ModelGrid
              key={profile.id}
              label={profile.label}
              rows={gridRows(profile.models, choice)}
              scale={scale}
              disabled={disabled}
              onChange={(selection) => onChange({ profileId: profile.id, ...selection })}
              onDone={onDone}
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
    <div ref={rail} role="radiogroup" aria-label="Agent" aria-disabled={disabled} onKeyDown={onKeyDown} className="flex flex-col gap-1.5">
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
            className={`relative grid size-10 shrink-0 place-items-center rounded-full transition-colors ${isChosen ? "bg-point/25" : "enabled:hover:bg-point/15"} ${profile.signedOut ? "opacity-40 grayscale" : ""}`}
          >
            <UsageRing used={profile.signedOut ? undefined : used} chosen={isChosen} />
            <AgentLogo agent={profile.agent} size={18} />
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
      <circle cx="24" cy="24" r="22" className="stroke-point/30" />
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
  onDone(): void;
};

function ModelGrid({ label, rows, scale, disabled, onChange, onDone }: ModelGridProps) {
  const grid = useRef<HTMLDivElement>(null);
  const chosenRow = rows.find(({ chosen }) => chosen);
  const focusChosen = useFocusOnChange(grid, `${chosenRow?.model}/${chosenRow?.chosenLevel}`);
  const columns = scale.length > 0 ? "@md:grid-cols-[minmax(7rem,1fr)_minmax(0,var(--levels-width))]" : "";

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
      style={{ "--levels-width": `${scale.length * 3.75}rem` } as CSSProperties}
    >
      <div className={`grid items-center text-[13px] text-faint ${columns}`}>
        <span className="truncate leading-7 text-muted">{label}</span>
        <span aria-hidden="true" className="flex text-[11px]">
          {scale.map(({ id, label }) => (
            <span key={id} className={`flex-1 truncate text-center ${id === chosenRow?.chosenLevel ? "text-ink" : ""}`}>{label}</span>
          ))}
        </span>
      </div>
      {rows.map((row) => (
        <div key={row.model ?? ""} className={`grid items-center pb-1 @md:h-9 @md:pb-0 ${columns}`}>
          <button
            type="button"
            role="radio"
            aria-checked={row.chosen && row.chosenLevel === undefined}
            aria-label={`${row.label}, default effort`}
            title={row.resolvedModel ?? row.label}
            tabIndex={row.chosen && row.chosenLevel === undefined ? 0 : -1}
            disabled={disabled}
            onClick={() => {
              onChange({ model: row.model });
              if (row.levels.length === 0) onDone();
            }}
            className={`h-8 truncate rounded-lg text-left text-sm transition-colors hover:text-ink ${row.chosen ? "text-ink" : "text-muted"}`}
          >
            {row.label}
          </button>
          {row.levels.length > 0
            ? <EffortLine row={row} scale={scale} disabled={disabled} onChange={onChange} onDone={onDone} />
            : <span className="text-[13px] text-faint @md:pl-4.5">{row.note}</span>}
        </div>
      ))}
    </div>
  );
}

type EffortLineProps = Pick<ModelGridProps, "scale" | "disabled" | "onChange" | "onDone"> & { row: GridRow };

function EffortLine({ row, scale, disabled, onChange, onDone }: EffortLineProps) {
  const column = (level: string) => scale.findIndex(({ id }) => id === level);
  const center = (index: number) => ((index + 0.5) / scale.length) * 100;
  const first = column(row.levels[0]!);
  const last = column(row.levels.at(-1)!);
  const chosen = row.chosenLevel === undefined ? undefined : column(row.chosenLevel);
  return (
    <div className="relative h-8">
      <span className="absolute top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-point/35" style={{ left: `${center(first)}%`, width: `${center(last) - center(first)}%` }} />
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
            onClick={() => {
              onChange({ model: row.model, effort: level });
              onDone();
            }}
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
          className="pointer-events-none absolute top-1/2 min-w-13 -translate-1/2 rounded-full bg-accent px-2 text-center text-xs leading-6 font-semibold whitespace-nowrap text-on-accent motion-safe:transition-[left]"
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
