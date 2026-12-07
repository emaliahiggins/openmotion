import { Tooltip } from "../../components/ui/Tooltip";
import { useEffect, useState } from "react";
import { GitHubMark } from "../../../../packages/design-system/react/GitHubMark";
import { useI18n } from "@/shell/i18n";
import {
  createRepositoryStarsReader,
  GITHUB_REPOSITORY,
  readRepositoryStars,
} from "../runtime/githubRepository";
import styles from "./GitHubLink.module.css";

const readSessionStars = createRepositoryStarsReader(false);

export function GitHubLink({
  className = "",
  hosted = false,
}: { className?: string; hosted?: boolean } = {}) {
  const language = useI18n();
  return (
    <GitHubLinkView
      className={className}
      language={language}
      readStars={hosted ? readSessionStars : readRepositoryStars}
    />
  );
}

export function GitHubLinkView({
  className = "",
  language,
  readStars = readRepositoryStars,
}: {
  className?: string;
  language: Pick<ReturnType<typeof useI18n>, "t" | "formatNumber">;
  readStars?: () => Promise<number | null>;
}) {
  const { t, formatNumber } = language;
  const [stars, setStars] = useState<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      if (document.visibilityState === "hidden") return;
      void readStars().then((value) => {
        if (!cancelled && value !== null) setStars(value);
      });
    };
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [readStars]);
  const count =
    stars === null
      ? "10K"
      : new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(
          stars,
        );
  const label =
    stars === null
      ? t("OpenMotion on GitHub")
      : `${t("OpenMotion on GitHub")}, ${t("{count} GitHub stars", { count: formatNumber(stars) })}`;
  return (
    <Tooltip label={t("Star us on GitHub")} side="bottom">
      <a
        className={`${styles.link} motion-github-link ${className}`}
        href={GITHUB_REPOSITORY}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={label}
      >
        <GitHubMark />
        <span className={styles.count} aria-hidden="true">
          {count}
        </span>
      </a>
    </Tooltip>
  );
}
