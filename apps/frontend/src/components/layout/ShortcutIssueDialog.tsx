import { useState } from "react";
import { createPortal } from "react-dom";
import type { HotkeyRegistrationState } from "@floatem/native-bridge";
import { openBackgroundActivitySettings } from "../../hooks/usePlatform";
import { useI18n } from "../../lib/i18n";

export function ShortcutIssueDialog({ state, onDismiss, onOpenSettings }: {
  state: HotkeyRegistrationState;
  onDismiss: () => void;
  onOpenSettings: () => void;
}) {
  const { t } = useI18n();
  const [failed, setFailed] = useState(false);
  const needsApproval = state.registration === "approvalRequired";
  const openSettings = async () => {
    if (!needsApproval) {
      onOpenSettings();
      return;
    }
    try {
      await openBackgroundActivitySettings();
      onDismiss();
    } catch {
      setFailed(true);
    }
  };

  return createPortal(
    <div data-no-window-drag="true" className="floatem-modal-backdrop fixed inset-0 z-[140] flex items-center justify-center p-4">
      <div role="alertdialog" aria-modal="true" aria-labelledby="shortcut-issue-title" aria-describedby="shortcut-issue-body" className="floatem-dialog paper-panel w-full max-w-[380px] p-4">
        <h2 id="shortcut-issue-title" className="font-display">{t.shortcutIssue.title}</h2>
        <p id="shortcut-issue-body" className="mt-2 text-[12px] leading-5 text-[var(--muted)]">
          {needsApproval ? t.shortcutIssue.approvalBody : t.shortcutIssue.body}
        </p>
        {failed ? <p role="alert" className="mt-2 text-[12px] text-[rgb(150,68,52)]">{t.settings.backgroundActivityOpenSettingsFailed}</p> : null}
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button type="button" className="paper-button" onClick={onDismiss}>{t.common.close}</button>
          <button type="button" className="paper-button paper-button-primary" autoFocus onClick={() => { void openSettings(); }}>
            {needsApproval ? t.backgroundActivityPrompt.openSettings : t.app.settings}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
