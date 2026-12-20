interface NearbyItem { index: number; text: string; promptStar: boolean; reply?: string }
let popover: HTMLElement | null = null;
let timer: number | undefined;
export function cancelHideNearby() { window.clearTimeout(timer); }
export function hideNearby() { cancelHideNearby(); if (popover) popover.hidden = true; }
export function scheduleHideNearby() { cancelHideNearby(); timer = window.setTimeout(() => { if (!popover?.contains(document.activeElement)) hideNearby(); }, 260); }
export function showNearby(anchor: HTMLElement, items: NearbyItem[], selected: number, total: number, jump: (index: number, role: "user" | "assistant") => void) {
  cancelHideNearby();
  if (!popover) {
    popover = document.createElement("div"); popover.id = "aicm-nearby";
    popover.setAttribute("role", "group"); popover.setAttribute("aria-label", "Nearby prompts");
    popover.addEventListener("pointerenter", cancelHideNearby);
    popover.addEventListener("pointerleave", scheduleHideNearby);
    popover.addEventListener("focusout", scheduleHideNearby);
  }
  // Keep the interactive preview next to the rail in the keyboard tab order.
  if (popover.parentElement !== anchor) anchor.append(popover);
  const header = document.createElement("div"); header.className = "aicm-nearby-heading"; header.textContent = `Nearby prompts · ${selected + 1}/${total}`;
  const children: HTMLElement[] = [header];
  for (const item of items) {
    const group = document.createElement("div"); group.className = "aicm-nearby-group"; group.classList.toggle("is-selected", item.index === selected);
    const b = document.createElement("button"); b.type = "button"; b.className = "aicm-nearby-item";
    
    b.textContent = `${item.index + 1}. ${item.promptStar ? "★ " : ""}${item.text}`;
    b.addEventListener("click", () => jump(item.index, "user")); group.append(b);
    if (item.reply) {
      const reply = document.createElement("button"); reply.type = "button"; reply.className = "aicm-nearby-reply";
      reply.textContent = `★ Reply: ${item.reply}`; reply.addEventListener("click", () => jump(item.index, "assistant")); group.append(reply);
    }
    children.push(group);
  }
  popover.replaceChildren(...children); popover.hidden = false;
}
