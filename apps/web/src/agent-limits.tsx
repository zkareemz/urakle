import { useEffect, useState } from "react";
import { Gauge, X } from "lucide-react";
import { Dialog, DialogTrigger, Meter, Modal, ModalOverlay } from "react-aria-components";
import type { ProfileSummary, UsageWindow } from "@urakle/protocol";
import { AgentLogo } from "./agent-logo.tsx";
import { ActionButton } from "./ui.tsx";
import { currentPercent, highUsage, limitGroups, periodLabel, periodName } from "./usage.ts";

type LimitsProps = {
  profiles: ProfileSummary[];
  ready: boolean;
};

export function LimitsDrawer(props: LimitsProps) {
  return (
    <DialogTrigger>
      <ActionButton variant="icon" aria-label="Show agent limits">
        <Gauge size={18} strokeWidth={1.75} />
      </ActionButton>
      <ModalOverlay
        isDismissable
        className="fixed inset-0 z-10 flex justify-end bg-black/35 transition-opacity duration-150 data-entering:opacity-0 data-exiting:opacity-0"
      >
        <Modal className="h-full w-72 max-w-full bg-surface pl-7 shadow-float transition-transform duration-200 ease-out data-entering:translate-x-8 data-exiting:translate-x-8">
          <Dialog aria-label="Agent limits" className="h-full outline-none">
            {({ close }) => <AgentLimitsPanel {...props} onClose={close} drawer />}
          </Dialog>
        </Modal>
      </ModalOverlay>
    </DialogTrigger>
  );
}

function localTime(time: number) {
  return new Date(time).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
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
    <aside aria-label="Agent limits" className="flex h-full w-full shrink-0 flex-col pt-4 pr-7">
      <div className="flex h-8 shrink-0 items-center text-[13.5px] text-faint">
        <h2 className="flex-1">Limits</h2>
        <ActionButton variant="icon" className="-mr-2" aria-label="Hide agent limits" onPress={onClose}>
          {drawer ? <X size={18} strokeWidth={1.75} /> : <Gauge size={18} strokeWidth={1.75} />}
        </ActionButton>
      </div>
      <div className="mt-4 -mr-3 min-h-0 flex-1 space-y-4 overflow-y-auto pr-3 pb-4">
        {profiles.length === 0 && (
          <p className="text-[13px] text-faint">{ready ? "No agents available" : "Waiting for profiles…"}</p>
        )}
        {profiles.map(({ id, label, agent, limits, signedOut }) => (
          <section key={id} className="flex gap-2.75">
            <span className={`shrink-0 ${signedOut ? "opacity-40 grayscale" : ""}`}><AgentLogo agent={agent} size={18} /></span>
            <div className="min-w-0 flex-1">
              <h3
                className={`mb-1.5 text-[13.5px] leading-4.5 wrap-anywhere ${signedOut ? "text-muted" : ""}`}
                title={limits?.reportedAt === undefined ? undefined : `Updated ${localTime(limits.reportedAt)}`}
              >
                {label}
              </h3>
              {signedOut && <p className="text-[12.5px] leading-4.5 text-faint">Not signed in</p>}
              {!signedOut && limitGroups(limits).map(({ name, hourly, weekly }, index) => {
                const title = name ? `${label} ${name}` : label;
                return (
                  <div key={index} className="space-y-2 not-first-of-type:mt-3">
                    {name && <h4 className="text-[12.5px] text-muted wrap-anywhere">{name}</h4>}
                    <LimitRow
                      name={`${title} ${periodName(hourly?.hours)} limit used`}
                      period={periodLabel(hourly?.hours)}
                      usage={hourly}
                      now={now}
                    />
                    <LimitRow name={`${title} weekly limit used`} period="Week" usage={weekly} now={now} />
                  </div>
                );
              })}
              {!signedOut && limits?.refreshFailed && limits.reportedAt !== undefined && (
                <p className="mt-2 text-xs text-faint">Refresh failed. Last updated {localTime(limits.reportedAt)}.</p>
              )}
            </div>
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
  const value = currentPercent(usage, now);
  if (usage === undefined || value === undefined) {
    return (
      <div className="flex items-center justify-between text-[12.5px] leading-4.5 text-faint">
        <span>{period}</span><span>Unavailable</span>
      </div>
    );
  }
  const isHigh = value >= highUsage;
  const resets = usage.resetsAt === undefined ? undefined : `Resets ${localTime(usage.resetsAt)}`;
  return (
    <Meter aria-label={name} value={value} className="block text-[12.5px] leading-4.5 text-faint">
      <div className="flex items-center justify-between" title={resets}>
        <span>{period}</span>
        <span className={`tabular-nums ${isHigh ? "text-warning" : "text-muted"}`}>{value}%</span>
      </div>
      <div className="mt-0.75 h-0.75 overflow-hidden rounded-full bg-soft">
        <div
          className={`h-full rounded-full transition-[width] duration-500 ease-out ${isHigh ? "bg-warning" : "bg-muted"}`}
          style={{ width: `${Math.min(value, 100)}%` }}
        />
      </div>
      {resets && <p className={isHigh ? "mt-1 text-xs" : "sr-only"}>{resets}</p>}
    </Meter>
  );
}
