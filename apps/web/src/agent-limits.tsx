import { useEffect, useState } from "react";
import { CalendarDays, Clock3, Gauge, PanelRightClose, X } from "lucide-react";
import { Dialog, DialogTrigger, Meter, Modal, ModalOverlay } from "react-aria-components";
import type { AgentLimits, LimitWindows, ProfileSummary, UsageWindow } from "@urakle/protocol";
import { AgentLogo } from "./agent-logo.tsx";
import { ActionButton } from "./ui.tsx";

type LimitsProps = {
  profiles: ProfileSummary[];
  ready: boolean;
};

export function LimitsDrawer(props: LimitsProps) {
  return (
    <DialogTrigger>
      <ActionButton variant="icon" aria-label="Show agent limits" className="ml-auto">
        <Gauge size={19} />
      </ActionButton>
      <ModalOverlay isDismissable className="fixed inset-0 z-10 flex justify-end bg-black/25">
        <Modal className="h-full w-80 max-w-full bg-surface shadow-xl">
          <Dialog aria-label="Agent limits" className="h-full outline-none">
            {({ close }) => <AgentLimitsPanel {...props} onClose={close} drawer />}
          </Dialog>
        </Modal>
      </ModalOverlay>
    </DialogTrigger>
  );
}

function limitGroups(limits?: AgentLimits): (LimitWindows & { name?: string })[] {
  return limits?.groups?.length ? limits.groups : [limits ?? {}];
}

function localTime(time: number) {
  return new Date(time).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
}

function shortPeriod(hours?: number) {
  if (!hours) return "Short-term";
  if (hours === 1) return "Hourly";
  return Number.isInteger(hours) ? `${hours}-hour` : `${Math.round(hours * 60)}-minute`;
}

export function AgentLimitsPanel({ profiles, ready, onClose, drawer }: LimitsProps & { onClose(): void; drawer?: boolean }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const expirations = profiles.flatMap(({ limits }) =>
      limitGroups(limits).flatMap(({ hourly, weekly }) => [hourly?.resetsAt, weekly?.resetsAt]),
    );
    const next = Math.min(...expirations.filter((time): time is number => time !== undefined && time > now));
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(next - Date.now(), 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [profiles, now]);

  return (
    <aside aria-label="Agent limits" className="flex h-full w-full shrink-0 flex-col border-l border-line bg-surface">
      <div className="flex h-16 shrink-0 items-center gap-2.5 border-b border-line px-5">
        <Gauge size={18} className="text-muted" />
        <h2 className="flex-1 text-[15px] font-semibold tracking-tight">Agent limits</h2>
        <ActionButton variant="icon" aria-label="Hide agent limits" onPress={onClose}>
          {drawer ? <X size={18} /> : <PanelRightClose size={18} />}
        </ActionButton>
      </div>
      <div className="min-h-0 flex-1 divide-y divide-line overflow-y-auto px-5">
        {profiles.length === 0 && (
          <p className="py-6 text-sm text-muted">{ready ? "No agents available" : "Waiting for profiles…"}</p>
        )}
        {profiles.map(({ id, label, agent, limits }) => (
          <section key={id} className="space-y-4 py-5">
            <h3 className="flex items-center gap-2.5 text-sm font-semibold wrap-anywhere">
              <AgentLogo agent={agent} size={26} />{label}
            </h3>
            {limitGroups(limits).map(({ name, hourly, weekly }, index) => {
              const title = name ? `${label} ${name}` : label;
              return (
                <div key={index} className="space-y-3">
                  {name && <h4 className="text-xs font-medium wrap-anywhere">{name}</h4>}
                  <LimitRow name={title} period={shortPeriod(hourly?.hours)} usage={hourly} now={now} />
                  <LimitRow name={title} period="Weekly" usage={weekly} now={now} />
                </div>
              );
            })}
            {limits?.reportedAt && (
              <p className="text-[11px] text-muted">
                {limits.refreshFailed ? "Refresh failed · Last updated" : "Updated"} {localTime(limits.reportedAt)}
              </p>
            )}
          </section>
        ))}
      </div>
    </aside>
  );
}

type LimitRowProps = {
  name: string;
  period: string;
  usage?: UsageWindow;
  now: number;
};

function LimitRow({ name, period, usage, now }: LimitRowProps) {
  const Icon = period === "Weekly" ? CalendarDays : Clock3;
  const label = <span className="flex items-center gap-1.5 text-muted"><Icon size={14} />{period}</span>;
  if (!usage || (usage.resetsAt !== undefined && usage.resetsAt <= now)) {
    return (
      <div className="flex items-center justify-between text-xs text-muted">
        {label}<span>Unavailable</span>
      </div>
    );
  }
  const value = Math.round(usage.usedPercent);
  const color = value >= 100 ? "bg-danger" : value >= 80 ? "bg-accent" : "bg-success";
  return (
    <Meter aria-label={`${name} ${period} limit used`} value={value} className="space-y-2 text-xs">
      <div className="flex items-center justify-between">
        {label}
        <span className="font-medium tabular-nums">{value}% used</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-hover">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${value}%` }} />
      </div>
      {usage.resetsAt !== undefined && (
        <p className="text-[11px] text-muted">
          Resets {localTime(usage.resetsAt)}
        </p>
      )}
    </Meter>
  );
}
