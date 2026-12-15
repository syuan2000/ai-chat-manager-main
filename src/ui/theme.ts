/**
 * Matches our UI to the site's own light/dark theme. The site's theme setting is independent of the
 * OS setting (prefers-color-scheme), so we read the page's actual background color instead.
 */
const ATTR = "data-aicm-theme";
const CHECK_INTERVAL_MS = 1000;

let lastCheck = 0;

/** Parses rgb()/rgba() and color(srgb ...) into [r, g, b, alpha] with channels 0-255. */
function parseColor(color: string): [number, number, number, number] | null {
  const rgb = color.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)$/);
  if (rgb) return [+rgb[1], +rgb[2], +rgb[3], rgb[4] === undefined ? 1 : +rgb[4]];

  const srgb = color.match(/^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)$/);
  if (srgb) return [+srgb[1] * 255, +srgb[2] * 255, +srgb[3] * 255, srgb[4] === undefined ? 1 : +srgb[4]];

  return null;
}

function detectTheme(): "dark" | "light" {
  for (const el of [document.body, document.documentElement]) {
    const color = parseColor(getComputedStyle(el).backgroundColor);
    if (color && color[3] > 0.5) {
      const luminance = (0.2126 * color[0] + 0.7152 * color[1] + 0.0722 * color[2]) / 255;
      return luminance < 0.5 ? "dark" : "light";
    }
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function syncTheme(force = false) {
  const now = Date.now();
  if (!force && now - lastCheck < CHECK_INTERVAL_MS) return;
  lastCheck = now;

  const theme = detectTheme();
  if (document.documentElement.getAttribute(ATTR) !== theme) {
    document.documentElement.setAttribute(ATTR, theme);
  }
}
