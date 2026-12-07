import { Button } from "open-design-ui/button";
import { findTechniqueStudio } from "../../../shared/studio-catalog";
import { useI18n } from "@/shell/i18n";
import { RemixIcon } from "../icons/RemixIcons";
import { reportOpenGameMcpGuideClick } from "./gameTracking";
import type { McpClient } from "../motion/mcpClients";
import type { WorkspacePage } from "../motion/navigation/workspacePageRouting";
import { useCloudFeatureEnabled } from "../motion/runtime/cloudFeatures";

export function McpGameStudioLink({
  client,
  onRouteChange,
}: {
  client: McpClient;
  onRouteChange: (patch: Partial<WorkspacePage>) => void;
}) {
  const { t } = useI18n();
  const enabled = useCloudFeatureEnabled("gameStudio");
  const studio = findTechniqueStudio("game");
  if (!enabled || !studio) return null;

  return (
    <div className="om-mcp-hero-note">
      <Button
        variant="plain"
        className="om-text-link"
        onClick={() => {
          reportOpenGameMcpGuideClick("mcp_page", client === "chatgpt" ? undefined : client);
          onRouteChange({ specialty: studio, skills: false, templates: false, template: null });
        }}
      >
        <RemixIcon name="gamepad-line" size={15} aria-hidden="true" />
        <span>{t("Explore 274+ OpenGame templates")}</span>
        <RemixIcon name="arrow-right-s-line" size={14} aria-hidden="true" />
      </Button>
    </div>
  );
}
