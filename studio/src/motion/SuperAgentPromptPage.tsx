import { Button } from 'open-design-ui/button';
import { useState } from 'react';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { useToast } from '../hooks/useToast';
import { useI18n, useRouteDocumentTitle } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { GameAgentLaunchModal } from './game/GameAgentLaunchModal';
import { reportOpenGameMcpGuideClick } from './game/gameTracking';
import './superAgentPromptPage.css';

/**
 * Static Super Agent placeholder. Cloud Super Agent is not live yet, so the page says so in one line
 * and offers one primary path (connect the visitor's own AI tool) plus a quiet way into Game Studio.
 * It intentionally does NOT ship the desktop Super Agent runtime.
 */
export function SuperAgentPromptPage({
  onOpenGameStudio,
  onOpenAccountTokens,
}: {
  onOpenGameStudio: () => void;
  onOpenAccountTokens: () => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [modalOpen, setModalOpen] = useState(false);
  useRouteDocumentTitle(`${t('Super Agent')} — OpenDesign`);

  const openMcpModal = () => {
    reportOpenGameMcpGuideClick('super_agent_prompt');
    setModalOpen(true);
  };

  return (
    <main className="om-superagent-prompt-page" data-testid="superagent-local-mcp-prompt">
      <section className="om-superagent-prompt-card" aria-labelledby="superagent-prompt-title">
        <h1 id="superagent-prompt-title">{t('Super Agent is coming soon')}</h1>

        <p className="om-superagent-prompt-lead">
          {t('Until then, connect OpenDesign to the AI tool you already use, such as Codex, Claude Code or Cursor, and start making games with 274+ templates and free assets.')}
        </p>

        <div className="om-superagent-prompt-actions">
          <Button
            type="button"
            variant="ghost"
            className="om-button h-auto"
            data-primary
            data-testid="superagent-configure-mcp-btn"
            onClick={openMcpModal}
          >
            <RemixIcon name="plug-line" size={16} />
            <span>{t('Connect my AI tool')}</span>
          </Button>
          <Button
            type="button"
            variant="plain"
            className="om-nav-item"
            data-testid="superagent-go-studio-btn"
            onClick={onOpenGameStudio}
          >
            <span>{t('Browse game templates first')}</span>
            <RemixIcon name="arrow-right-s-line" size={15} />
          </Button>
        </div>
      </section>

      {modalOpen && (
        <GameAgentLaunchModal
          target={{ kind: 'connect', entrySource: 'super_agent_prompt' }}
          onClose={() => setModalOpen(false)}
          onOpenAccountTokens={() => {
            setModalOpen(false);
            onOpenAccountTokens();
          }}
          onNotify={(message, tone) => toast.showToast(message, tone, 'feedback')}
        />
      )}

      <StudioToastViewport {...toast} />
    </main>
  );
}
