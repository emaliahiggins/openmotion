import monoFontUrl from "../../design-system/fonts/IBMPlexMono-Regular.woff2?url";
import italicFontUrl from "../../design-system/fonts/instrument-serif-latin-400-italic.woff2?url";
import serifFontUrl from "../../design-system/fonts/instrument-serif-latin-400-normal.woff2?url";
import "./hosted-fonts.css";

export function registerFonts(doc: Document) {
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
