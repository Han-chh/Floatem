import { motion } from "framer-motion";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getBackgroundActivityStatus, openBackgroundActivitySettings, saveSettings } from "../../hooks/usePlatform";
import { useI18n } from "../../lib/i18n";
import { getFloatemBridge, getSystemLanguageInfo, isNativeFloatemHost, type SystemLanguageInfo } from "../../lib/nativeBridge";
import type { AppLanguage } from "../../lib/models";
import { withTimeout } from "../../lib/withTimeout";
import { getPersistedSettingsSnapshot, useSettingsStore } from "../../store/settingsStore";
import { LanguageChoiceMenu } from "./LanguageChoiceMenu";

export function FirstRunDialogs() {
  const { t, language: displayLanguage } = useI18n();
  const isLoaded = useSettingsStore((state) => state.isLoaded);
  const completed = useSettingsStore((state) => state.hasCompletedFirstRunSetup);
  const seenHotkey = useSettingsStore((state) => state.hasSeenHotkeyHint);
  const [notifications, setNotifications] = useState(true);
  const [login, setLogin] = useState(true);
  const [languageChoice, setLanguageChoice] = useState<"auto" | AppLanguage>("auto");
  const [languageInfo, setLanguageInfo] = useState<SystemLanguageInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"save" | "background-settings" | null>(null);
  const [notificationStatus, setNotificationStatus] = useState<"pending" | "unavailable" | null>(null);
  const [needsBackgroundAccess, setNeedsBackgroundAccess] = useState(false);
  const pendingRef = useRef(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const stage = !completed ? "setup" : !seenHotkey ? "shortcut" : null;
  const isOpen = isNativeFloatemHost() && isLoaded && stage !== null;

  useEffect(() => {
    if (!isOpen || stage !== "setup") return;
    let cancelled = false;
    void withTimeout(getSystemLanguageInfo(), 3000, "System language lookup timed out.").then((info) => {
      if (!cancelled) setLanguageInfo(info);
    }).catch(() => {
      if (!cancelled) setLanguageInfo({ locale: null, recommendedLanguage: useSettingsStore.getState().language });
    });
    return () => { cancelled = true; };
  }, [isOpen, stage]);

  useEffect(() => {
    if (!isOpen) return;
    const root = document.getElementById("root");
    const previousAriaHidden = root?.getAttribute("aria-hidden") ?? null;
    const previousFocus = document.activeElement as HTMLElement | null;
    root?.setAttribute("aria-hidden", "true");
    panelRef.current?.querySelector<HTMLElement>("input, select, button")?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (panelRef.current?.querySelector('[role="listbox"]')) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      if (event.key !== "Tab") return;
      const controls = Array.from(panelRef.current?.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), select:not(:disabled)") ?? []);
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (!first) {
        event.preventDefault();
        panelRef.current?.focus();
      } else if (!panelRef.current?.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      if (previousAriaHidden === null) root?.removeAttribute("aria-hidden");
      else root?.setAttribute("aria-hidden", previousAriaHidden);
      window.removeEventListener("keydown", handleKeyDown, true);
      previousFocus?.focus();
    };
  }, [isOpen, stage]);

  useEffect(() => {
    if (!isOpen || stage !== "shortcut" || window.__FLOATEM_DEBUG_BUILD__) return;
    void getBackgroundActivityStatus().then((status) => setNeedsBackgroundAccess(!status.enabled)).catch(() => undefined);
  }, [isOpen, stage]);

  const apply = async () => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const language = languageChoice === "auto"
        ? languageInfo?.recommendedLanguage ?? useSettingsStore.getState().language
        : languageChoice;
      const next = {
        ...getPersistedSettingsSnapshot(),
        language,
        launchAtLogin: login,
        suppressLaunchAtLoginPrompt: true,
        suppressLanguageMismatchPrompt: true,
        hasSeenHelpEntryHint: true,
        hasCompletedFirstRunSetup: true,
        hasSeenHotkeyHint: false,
      };
      await withTimeout(saveSettings(next), 8000, t.firstRun.error);
      useSettingsStore.getState().hydrateSettings(next);
      if (notifications) {
        setNotificationStatus("pending");
        // macOS may leave authorization pending until the user acts on its notification.
        void requestNotificationPermission(language);
      }
    } catch (cause) {
      console.error("Floatem could not apply first-run settings.", cause);
      setError("save");
    } finally {
      pendingRef.current = false;
      setBusy(false);
    }
  };

  const requestNotificationPermission = async (language: AppLanguage) => {
    try {
      const request = getFloatemBridge().checkNotificationPermission?.({ language });
      const result = request ? await withTimeout(request, 15000, t.firstRun.notificationsUnavailable) : undefined;
      setNotificationStatus(result?.allowed ? null : "unavailable");
    } catch {
      setNotificationStatus("unavailable");
    }
  };

  const acknowledge = async () => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const next = { ...getPersistedSettingsSnapshot(), hasSeenHotkeyHint: true };
      await withTimeout(saveSettings(next), 8000, t.firstRun.shortcutError);
      useSettingsStore.getState().setHasSeenHotkeyHint(true);
    } catch (cause) {
      console.error("Floatem could not save the shortcut acknowledgement.", cause);
      setError("save");
    } finally {
      pendingRef.current = false;
      setBusy(false);
    }
  };

  if (!isOpen || typeof document === "undefined") return null;
  const options = [
    { title: t.firstRun.notifications, body: t.firstRun.notificationsBody, checked: notifications, set: setNotifications },
    { title: t.firstRun.login, body: t.firstRun.loginBody, checked: login, set: setLogin },
  ];
  let detectedLanguage = languageInfo ? t.firstRun.unknownLanguage : t.firstRun.detectingLanguage;
  if (languageInfo?.locale) {
    const locale = languageInfo.locale;
    try {
      const name = new Intl.DisplayNames([displayLanguage], { type: "language" }).of(locale.replace(/_/g, "-"));
      detectedLanguage = name && name !== locale ? `${name} · ${locale}` : locale;
    } catch {
      detectedLanguage = locale;
    }
  }
  const errorMessage = error === "background-settings"
    ? t.settings.backgroundActivityOpenSettingsFailed
    : stage === "setup" ? t.firstRun.error : t.firstRun.shortcutError;
  const waitingForLanguage = stage === "setup" && languageChoice === "auto" && !languageInfo;

  return createPortal(
    <div data-no-window-drag="true" className="floatem-modal-backdrop fixed inset-0 z-[130] flex items-center justify-center bg-[rgba(30,25,21,0.24)] p-3">
      <motion.div
        ref={panelRef}
        role="dialog"
        tabIndex={-1}
        aria-modal="true"
        aria-labelledby="first-run-title"
        aria-describedby="first-run-body"
        aria-busy={busy}
        className="floatem-dialog paper-panel relative flex max-h-[calc(100dvh-24px)] w-full max-w-[380px] flex-col overflow-hidden rounded-[24px] p-4 shadow-[0_24px_48px_rgba(30,25,21,0.18)]"
        initial={{ opacity: 0, y: 8, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.18 }}
      >
        <div className="paper-scroll min-h-0 overflow-y-auto">
          <h2 id="first-run-title" className="font-display text-[20px] text-[var(--brown-strong)]">
            {stage === "setup" ? t.firstRun.title : t.firstRun.shortcutTitle}
          </h2>
          <p id="first-run-body" className={`mt-1.5 text-[12px] leading-5 text-[var(--muted)] ${stage === "setup" ? "[@media(max-height:400px)]:hidden" : ""}`}>
            {stage === "setup" ? t.firstRun.body : t.firstRun.shortcutBody}
          </p>
          {stage === "setup" ? (
            <>
              <div className="my-3 divide-y divide-[var(--theme-border)] [@media(max-height:460px)]:my-2">
                {options.map((option) => (
                  <label key={option.title} className="flex cursor-pointer items-start gap-3 py-2.5 text-[13px] [@media(max-height:460px)]:py-1.5">
                    <input type="checkbox" checked={option.checked} disabled={busy} onChange={(event) => option.set(event.target.checked)} className="first-run-permission mt-0.5 h-4 w-4 shrink-0" />
                    <span>
                      <span className="font-semibold">{option.title}</span>
                      <span className="mt-0.5 block text-[11px] leading-4 text-[var(--muted)] [@media(max-height:460px)]:hidden">{option.body}</span>
                    </span>
                  </label>
                ))}
                <div className="py-2.5 text-[13px] [@media(max-height:460px)]:py-1.5">
                  <label htmlFor="first-run-language" className="font-semibold">{t.firstRun.language}</label>
                  <div id="first-run-language-details" className="mt-1 text-[11px] leading-4 text-[var(--muted)]">
                    <p aria-live="polite">{t.firstRun.detectedLanguage}: {detectedLanguage}</p>
                    <p>{t.firstRun.supportedLanguages}: 简体中文 · English</p>
                  </div>
                  <LanguageChoiceMenu
                    id="first-run-language"
                    label={t.firstRun.language}
                    describedBy="first-run-language-details"
                    value={languageChoice}
                    disabled={busy}
                    onChange={(value) => setLanguageChoice(value as "auto" | AppLanguage)}
                    options={[
                      { value: "auto", label: languageInfo ? t.firstRun.automaticLanguage(languageInfo.recommendedLanguage === "zh-CN" ? "简体中文" : "English") : t.firstRun.detectingLanguage },
                      { value: "zh-CN", label: "简体中文" },
                      { value: "en", label: "English" },
                    ]}
                  />
                </div>
              </div>
              <p className="text-[11px] leading-4 text-[var(--muted)] [@media(max-height:460px)]:text-[10px] [@media(max-height:460px)]:leading-3">{t.firstRun.systemNote}</p>
            </>
          ) : (
            <>
              <div className="my-4 flex items-center justify-center gap-2 text-[22px] font-semibold" aria-label="Shift + Space">
                <kbd className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-inset-start)] px-4 py-3">Shift</kbd>
                <span className="text-[var(--muted)]">+</span>
                <kbd className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-inset-start)] px-4 py-3">Space</kbd>
              </div>
              <p className="text-[12px] leading-5 text-[var(--muted)]">{t.firstRun.shortcutMore}</p>
              {window.__FLOATEM_DEBUG_BUILD__ ? <p className="mt-2 text-[11px] leading-4 text-[var(--muted)]">{t.firstRun.debugShortcut}</p> : null}
              {needsBackgroundAccess ? (
                <div className="mt-3 text-[11px] leading-4 text-[var(--muted)]">
                  <p>{t.firstRun.backgroundBody}</p>
                  <button type="button" className="paper-button mt-2 px-3 py-2" onClick={() => { void openBackgroundActivitySettings().catch(() => setError("background-settings")); }}>{t.backgroundActivityPrompt.openSettings}</button>
                </div>
              ) : null}
            </>
          )}
          {error ? <p role="alert" className="mt-3 text-[12px] leading-5 text-[rgb(150,68,52)]">{errorMessage}</p> : null}
        </div>
        {stage === "shortcut" && notificationStatus ? (
          <p role="status" className="mt-2 shrink-0 text-[11px] leading-4 text-[var(--muted)]">
            {notificationStatus === "pending" ? t.firstRun.notificationsPending : t.firstRun.notificationsUnavailable}
          </p>
        ) : null}
        <button type="button" disabled={busy || waitingForLanguage} className="paper-button paper-button-primary mt-4 w-full shrink-0 rounded-full px-4 py-2.5 text-[13px] font-semibold disabled:opacity-60 [@media(max-height:460px)]:mt-2" onClick={() => { void (stage === "setup" ? apply() : acknowledge()); }}>
          {busy ? t.firstRun.applying : stage === "setup" ? t.firstRun.continue : t.firstRun.done}
        </button>
      </motion.div>
    </div>,
    document.body,
  );
}
