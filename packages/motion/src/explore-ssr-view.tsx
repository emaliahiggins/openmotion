import type { JsonValue } from "@opendesignai/contracts";
import { exploreCards } from "./explore-ssr-data";

export function View({ data }: { data: JsonValue }) {
  return (
    <div data-om-explore-ssr>
      <style>{`
        [data-om-explore-ssr] { padding: 24px; }
        [data-om-explore-ssr] > ul {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(min(100%, 216px), 1fr));
          gap: 16px;
          margin: 0;
          padding: 0;
          list-style: none;
        }
        [data-om-explore-ssr] img {
          display: block;
          width: 100%;
          height: auto;
          aspect-ratio: 16 / 9;
          border-radius: 8px;
          object-fit: cover;
        }
      `}</style>
      <ul>
        {exploreCards(data).map(({ id, title, poster }, index) => (
          <li key={id}>
            <a href={`/motion/explore?template=${encodeURIComponent(id)}`}>
              {poster && (
                <img
                  src={poster}
                  width={640}
                  height={360}
                  alt=""
                  fetchPriority={index === 0 ? "high" : "auto"}
                  loading={index === 0 ? "eager" : "lazy"}
                />
              )}
              {title}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
