// Bound the suppression to an overlay gesture. A deliberate tap on an input
// cancels it immediately, so normal typing and keyboard navigation still work.
let until = 0;
let installed = false;
const editable = (target: EventTarget | null): target is HTMLElement => target instanceof HTMLElement && target.matches("textarea,input,[contenteditable='true']");
export function guardMusicOverlayFocus(): void {
  if (typeof document === "undefined") return;
  until = Date.now() + 650;
  if (!installed) {
    installed = true;
    document.addEventListener("pointerdown", event => { if (editable(event.target)) until = 0; }, true);
    document.addEventListener("keydown", event => { if (event.key === "Tab") until = 0; }, true);
    document.addEventListener("focusin", event => { if (Date.now() < until && editable(event.target)) event.target.blur(); }, true);
  }
  if (editable(document.activeElement)) document.activeElement.blur();
}
export function stopMusicOverlayEvent(event: { preventDefault: () => void; stopPropagation: () => void }): void {
  event.preventDefault(); event.stopPropagation(); guardMusicOverlayFocus();
}
