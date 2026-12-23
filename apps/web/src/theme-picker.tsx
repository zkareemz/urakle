import { useState } from "react";
import { Radio, RadioGroup } from "react-aria-components";
import { browserSettings, colorThemes, loadTheme, saveTheme, showTheme, type ColorTheme } from "./color-theme.ts";

export function ThemePicker({ labelledBy }: { labelledBy: string }) {
  const [theme, setTheme] = useState(() => loadTheme(browserSettings()));

  const choose = (chosen: ColorTheme) => {
    setTheme(chosen);
    saveTheme(browserSettings(), chosen);
    showTheme(chosen);
  };

  return (
    <RadioGroup
      aria-labelledby={labelledBy}
      orientation="horizontal"
      value={theme}
      onChange={(value) => choose(value as ColorTheme)}
      className="mt-7 grid grid-cols-2 gap-3 sm:grid-cols-4"
    >
      {colorThemes.map(({ id, label }) => (
        <Radio
          key={id}
          value={id}
          className="group cursor-pointer rounded-2xl text-center text-[14.5px] leading-6 text-muted transition-colors data-hovered:text-ink data-selected:text-ink"
        >
          <span
            data-theme={id}
            aria-hidden="true"
            className="mb-1.5 flex h-16 items-center justify-center gap-2 rounded-2xl bg-[light-dark(var(--base-100),var(--base-800))] outline-offset-2 outline-accent group-data-selected:outline-2"
          >
            <span className="size-5 rounded-full bg-[light-dark(var(--base-300),var(--base-600))]" />
            <span className="size-5 rounded-full bg-(--base-500)" />
            <span className="size-5 rounded-full bg-[light-dark(var(--base-800),var(--base-300))]" />
          </span>
          {label}
        </Radio>
      ))}
    </RadioGroup>
  );
}
