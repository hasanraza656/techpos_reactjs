import { create } from "zustand";

/**
 * Cashier full screen: hides the app menus and, where the browser allows it,
 * its own tabs and address bar too.
 */
export const useFocusMode = create<{ on: boolean }>(() => ({ on: false }));

export function toggleFocusMode() {
  const on = !useFocusMode.getState().on;
  useFocusMode.setState({ on });
  // Best effort: iPhone Safari has no element full screen. If the user leaves
  // browser full screen with Esc, the menus stay hidden until they press Exit.
  const request = on
    ? document.documentElement.requestFullscreen?.()
    : document.fullscreenElement
      ? document.exitFullscreen()
      : undefined;
  void request?.catch(() => undefined);
}
