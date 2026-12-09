import type { CSSProperties } from "react";
import { useExplorePoster } from "./exploreReturn";
import { CoverPlaceholder } from "../components/ui/CoverPlaceholder";

export function ExploreCoverImage({
  src,
  position,
  eager,
  elementTiming,
  onSettled,
}: {
  src?: string;
  position?: CSSProperties["objectPosition"];
  eager?: boolean;
  elementTiming?: string;
  onSettled?: () => void;
}) {
  const { loaded, warm, ref, load, error } = useExplorePoster(src);
  return (
    <>
      {!loaded && <CoverPlaceholder fill />}
      {src && (
        <img
          {...(elementTiming && { elementtiming: elementTiming })}
          ref={ref}
          src={src}
          style={{ objectPosition: position, opacity: loaded ? undefined : 0 }}
          loading={eager || warm ? "eager" : "lazy"}
          fetchPriority={eager ? "high" : undefined}
          decoding={eager || warm ? "sync" : "async"}
          alt=""
          onLoad={() => {
            load();
            onSettled?.();
          }}
          onError={() => {
            error();
            onSettled?.();
          }}
        />
      )}
    </>
  );
}
