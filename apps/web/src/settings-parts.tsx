import { useState, type ReactNode } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { ActionButton, field } from "./ui.tsx";

export const formRow = "grid gap-x-4 gap-y-1.5 @lg:grid-cols-[7rem_minmax(0,1fr)]";
export const formLabel = "text-[14.5px] leading-[22px] text-muted @lg:pt-2.25";
export const textField = `${field} text-[14.5px] outline-none placeholder:text-faint`;

export function Note({ children }: { children: ReactNode }) {
  return <p className="mt-1.5 text-[13px] leading-[19px] text-faint">{children}</p>;
}

type SettingsSectionProps = {
  id: string;
  title: string;
  description: string;
  add?: { label: string; disabled: boolean; onPress(): void };
  children: ReactNode;
};

export function SettingsSection({ id, title, description, add, children }: SettingsSectionProps) {
  return (
    <section aria-labelledby={id} className="mx-auto max-w-3xl px-4 pt-3 pb-12 sm:px-6">
      <div className="flex flex-wrap items-start gap-x-6 gap-y-4">
        <div className="min-w-60 flex-1">
          <h1 id={id} className="text-[28px] leading-tight font-semibold tracking-[-0.03em]">{title}</h1>
          <p className="mt-1.5 max-w-[31.5rem] text-[15px] leading-[23px] text-muted">{description}</p>
        </div>
        {add && (
          <ActionButton variant="secondary" className="h-9.5! pl-3!" isDisabled={add.disabled} onPress={add.onPress}>
            <Plus size={17} strokeWidth={1.75} />{add.label}
          </ActionButton>
        )}
      </div>
      {children}
    </section>
  );
}

type RowActionsProps = { name: string; disabled: boolean; onEdit(): void; onDelete(): void };

export function RowActions({ name, disabled, onEdit, onDelete }: RowActionsProps) {
  const [confirming, setConfirming] = useState(false);
  if (confirming) {
    return (
      <div className="enter flex gap-1.5">
        <ActionButton autoFocus variant="quiet" className="h-8!" onPress={() => setConfirming(false)}>Keep</ActionButton>
        <ActionButton variant="danger" className="h-8!" isDisabled={disabled} onPress={onDelete}>Delete</ActionButton>
      </div>
    );
  }
  return (
    <div className="-mr-2 flex gap-2">
      <ActionButton variant="icon" aria-label={`Edit ${name}`} isDisabled={disabled} onPress={onEdit}>
        <Pencil size={16} strokeWidth={1.75} />
      </ActionButton>
      <ActionButton
        variant="icon"
        aria-label={`Delete ${name}`}
        isDisabled={disabled}
        className="data-hovered:text-danger"
        onPress={() => setConfirming(true)}
      >
        <Trash2 size={16} strokeWidth={1.75} />
      </ActionButton>
    </div>
  );
}
