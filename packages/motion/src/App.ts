import type { MountContext, MountHandle } from "@opendesignai/contracts";
import { mount as mountMotion } from "../../../studio/src/motion/App";
import { registerFonts } from "./fonts";

export async function mount(el: HTMLElement, ctx: MountContext): Promise<MountHandle> {
  const unregisterFonts = registerFonts(el.ownerDocument);
  try {
    const { ready, unmount } = mountMotion(el, ctx);
    await ready;
    return {
      async unmount() {
        try {
          await unmount();
        } finally {
          unregisterFonts();
        }
      },
    };
  } catch (error) {
    unregisterFonts();
    throw error;
  }
}
