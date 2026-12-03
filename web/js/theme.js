// Light / dark mode. The first time, it follows the device; after that it remembers the choice.
const KEY = "pcm-theme";
const COLORS = { light: "#ffffff", dark: "#0f1522" }; // browser toolbar color on phones

export function currentTheme() {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

export function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem(KEY, theme); } catch { /* private mode: the choice just lasts this visit */ }
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", COLORS[theme]);
  window.dispatchEvent(new CustomEvent("themechange", { detail: theme })); // buttons repaint themselves
}

export const toggleTheme = () => { const next = currentTheme() === "dark" ? "light" : "dark"; setTheme(next); return next; };
