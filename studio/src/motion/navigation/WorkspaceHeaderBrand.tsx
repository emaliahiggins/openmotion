import { Button } from "open-design-ui/button";
import { BrandLogo } from "../../../../packages/design-system/react/BrandLogo";
import { brand } from "../../../../packages/design-system/index.js";
import { Tooltip } from "../../components/ui/Tooltip";
import { useI18n } from "@/shell/i18n";
import { preloadWorkspacePage } from "../router/lazyPages";

export function WorkspaceHeaderBrand({
  atExploreHome,
  openHome,
}: {
  atExploreHome: boolean;
  openHome: () => void;
}) {
  const { t } = useI18n();
  const homeHint = atExploreHome ? undefined : t("Back to Explore");
  return (
    <Tooltip label={homeHint} side="bottom">
      <Button
        variant="plain"
        type="button"
        className="om-nav-item om-app-brand"
        onPointerEnter={() => preloadWorkspacePage("explore")}
        onFocus={() => preloadWorkspacePage("explore")}
        onClick={openHome}
        aria-label={homeHint ? `${brand.editorName} · ${homeHint}` : brand.editorName}
      >
        <BrandLogo variant="editor" compact />
      </Button>
    </Tooltip>
  );
}
