import { useSyncExternalStore } from "react";
import type { CSSProperties } from "react";

export const themes = [
  { id: "indigo", label: "Çivit ve Limon", background: "#100f29", accent: "#e8fd57" },
  { id: "north", label: "Kuzey Işıkları", background: "#091921", accent: "#51f3c4" },
  { id: "red", label: "Kızıl Gece", background: "#210e1a", accent: "#ff7661" },
  { id: "forest", label: "Orman ve Bakır", background: "#101d17", accent: "#f09b62" },
  { id: "ink", label: "Mürekkep ve Buz", background: "#0e1827", accent: "#76ddf3" },
  { id: "plum", label: "Erik ve Pembe", background: "#1b0d2b", accent: "#f571c8" },
] as const;

export type Theme = (typeof themes)[number];
const themeKey = "etut-theme";
const themeChange = "etut-theme-change";
let unsavedTheme: Theme | undefined;

function readTheme(): Theme {
  if (unsavedTheme) return unsavedTheme;
  try {
    return themes.find((choice) => choice.id === localStorage.getItem(themeKey)) ?? themes[0];
  } catch {
    return themes[0];
  }
}

export function writeTheme(theme: Theme) {
  try {
    localStorage.setItem(themeKey, theme.id);
    unsavedTheme = undefined;
  } catch {
    unsavedTheme = theme;
  }
  window.dispatchEvent(new Event(themeChange));
}

function subscribeToTheme(listener: () => void) {
  window.addEventListener(themeChange, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(themeChange, listener);
    window.removeEventListener("storage", listener);
  };
}

export function useEtutTheme() {
  return useSyncExternalStore(subscribeToTheme, readTheme, () => themes[0]);
}

export function themeStyle(theme: Theme) {
  return {
    "--et-tone": theme.background,
    "--et-accent": theme.accent,
  } as CSSProperties;
}
