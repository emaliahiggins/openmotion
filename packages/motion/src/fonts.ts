import { faces } from "virtual:openmotion-hosted-fonts";

export function registerFonts(doc: Document) {
  const Font = doc.defaultView?.FontFace;
  if (!Font || !doc.fonts) return () => {};
  const registered = faces.map(
    ({ family, url, descriptors }) => new Font(family, `url(${JSON.stringify(url)})`, descriptors),
  );
  for (const face of registered) doc.fonts.add(face);
  return () => {
    for (const face of registered) doc.fonts.delete(face);
  };
}
