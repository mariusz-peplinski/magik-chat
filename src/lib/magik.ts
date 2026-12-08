// Typed access to window.Magik, the optional behaviours of magik-design-system (js/magik.js,
// imported once in main.tsx). The package ships no TypeScript types, so the part we use is
// declared here.

interface MagikApi {
  init(root?: Element | null): MagikApi;
  dialog: {
    open(ref: Element, opener?: Element): HTMLDialogElement | null;
    close(ref: Element, value?: string): void;
  };
}

declare global {
  interface Window {
    Magik?: MagikApi;
  }
}

/** Sets up the parts of `el` that need drawing (spinners, ASCII figures); safe to call again. */
export function magikInit(el: Element | null): void {
  if (el) window.Magik?.init(el);
}

/** Opens a <dialog class="mg-dialog"> as a modal; Magik adds the fade, Escape and backdrop close. */
export function openDialog(d: HTMLDialogElement): void {
  if (d.open) return;
  if (window.Magik) window.Magik.dialog.open(d);
  else d.showModal();
}
