import { GitHubLinkView } from "../../motion/billing/GitHubLink";
import { useI18n } from "../i18n/I18n";

export function GitHubLink({ className = "" }: { className?: string } = {}) {
  return <GitHubLinkView className={className} language={useI18n()} />;
}
