import type { MountContext, MountHandle } from "@opendesignai/contracts";
import monoFontUrl from "../../design-system/fonts/IBMPlexMono-Regular.woff2?url";
import italicFontUrl from "../../design-system/fonts/instrument-serif-latin-400-italic.woff2?url";
import serifFontUrl from "../../design-system/fonts/instrument-serif-latin-400-normal.woff2?url";
import { mount as mountMotion } from "../../../studio/src/motion/App";
import "./hosted-fonts.css";

function registerFonts(doc: Document) {
  const Font = doc.defaultView?.FontFace;
  if (!Font || !doc.fonts) return () => {};
  const faces = [
    new Font("OpenMotion IBM Plex Mono", `url(${JSON.stringify(monoFontUrl)})`, {
      display: "swap",
    }),
    new Font("OpenMotion Instrument Serif", `url(${JSON.stringify(serifFontUrl)})`, {
      display: "swap",
    }),
    new Font("OpenMotion Instrument Serif", `url(${JSON.stringify(italicFontUrl)})`, {
      display: "swap",
      style: "italic",
    }),
  ];
  for (const face of faces) doc.fonts.add(face);
  return () => {
    for (const face of faces) doc.fonts.delete(face);
  };
}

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
