/**
 * One floating tooltip shared by all bar rows. It lives on <body> rather than inside each row
 * so the (scrollable) bar can't clip it.
 */
let tip: HTMLDivElement | null = null;

function ensureTip(): HTMLDivElement {
  if (!tip) {
    tip = document.createElement("div");
    tip.id = "aicm-tooltip";
    document.body.appendChild(tip);
  }
  return tip;
}

export function showTooltip(anchor: HTMLElement, text: string) {
  const el = ensureTip();
  el.textContent = text;

  const rect = anchor.getBoundingClientRect();
  el.style.top = `${rect.top + rect.height / 2}px`;
  el.style.right = `${document.documentElement.clientWidth - rect.left + 12}px`;
  el.classList.add("visible");
}

export function hideTooltip() {
  tip?.classList.remove("visible");
}
