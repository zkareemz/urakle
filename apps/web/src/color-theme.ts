import { attempt } from "./attempt.ts";

export type ThemeStorage = Pick<Storage, "getItem" | "setItem">;

export const colorThemes = [
  { id: "slate", label: "Slate" },
  { id: "stone", label: "Stone" },
  { id: "olive", label: "Olive" },
  { id: "mist", label: "Mist" },
] as const;

export type ColorTheme = (typeof colorThemes)[number]["id"];

export const defaultTheme: ColorTheme = "slate";
const themeKey = "urakle:color-theme";

export function loadTheme(storage: ThemeStorage | undefined): ColorTheme {
  const saved = attempt(() => storage?.getItem(themeKey));
  return colorThemes.find(({ id }) => id === saved)?.id ?? defaultTheme;
}

export function saveTheme(storage: ThemeStorage | undefined, theme: ColorTheme): void {
  attempt(() => storage?.setItem(themeKey, theme));
}

export function browserSettings(): ThemeStorage | undefined {
  return attempt(() => window.localStorage);
}

export function showTheme(theme: ColorTheme): void {
  document.documentElement.dataset.theme = theme;
}
