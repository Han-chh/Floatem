import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useMemo, useState } from "react";
import { buildHelpDialogContent, type HelpSection } from "../../content/helpContent";
import { useI18n } from "../../lib/i18n";
import { getFloatemBridge, isNativeFloatemHost } from "../../lib/nativeBridge";
import { useSettingsStore } from "../../store/settingsStore";
import {
  ChevronRightIcon,
  CircleHelpIcon,
  KeyboardIcon,
  ListChecksIcon,
  NotebookPenIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  XIcon,
} from "../icons/AppIcons";

type HelpDialogProps = {
  isOpen: boolean;
  onClose: () => void;
  onStartInteractiveGuide: () => void;
};

const SECTION_ICON_MAP: Record<HelpSection["id"], typeof SparklesIcon> = {
  overview: SparklesIcon,
  notes: NotebookPenIcon,
  todos: ListChecksIcon,
  floating: SparklesIcon,
  settings: SlidersHorizontalIcon,
  shortcuts: KeyboardIcon,
};

export function HelpDialog({ isOpen, onClose, onStartInteractiveGuide }: HelpDialogProps) {
  const { language, t } = useI18n();
  const configuredHotkey = useSettingsStore((state) => state.hotkey);
  const registeredHotkey = useSettingsStore((state) => state.hotkeyRegistrationState?.shortcut);
  const hotkey = registeredHotkey || configuredHotkey;
  const defaultOpenSection = useSettingsStore((state) => state.defaultOpenSection);
  const timeZone = useSettingsStore((state) => state.timeZone);
  const timeFormat = useSettingsStore((state) => state.timeFormat);
  const transitionStyle = useSettingsStore((state) => state.transitionStyle);
  const animationSpeed = useSettingsStore((state) => state.animationSpeed);
  const enableReminderSound = useSettingsStore((state) => state.enableReminderSound);
  const platform = getFloatemBridge().platform;
  const content = useMemo(
    () =>
      buildHelpDialogContent({
        appName: t.app.appName,
        defaultSectionLabel:
          defaultOpenSection === "notes"
            ? t.settings.openNotesOnHotkey
            : defaultOpenSection === "todos"
              ? t.settings.openTodosOnHotkey
              : t.settings.openLastStoredSection,
        hotkey,
        isNativeHost: isNativeFloatemHost(),
        language,
        motionLabel: `${t.settings.tabTransitionStyle}: ${
          transitionStyle === "lift"
            ? t.settings.transitionLift
            : transitionStyle === "slide"
              ? t.settings.transitionSlide
              : t.settings.transitionPage
        } · ${t.settings.switchSpeed}: ${
          animationSpeed === "rapid"
            ? t.settings.switchSpeedFast
            : animationSpeed === "slow"
              ? t.settings.switchSpeedSlow
              : t.settings.switchSpeedMediate
        }`,
        platform,
        reminderSoundLabel: enableReminderSound ? t.settings.reminderSoundTitle : t.settings.reminderMutedMeta,
        timeFormatLabel: timeFormat === "12h" ? t.settings.timeFormat12Body : t.settings.timeFormat24Body,
        timeZoneLabel: timeZone,
      }),
    [
      animationSpeed,
      defaultOpenSection,
      enableReminderSound,
      hotkey,
      language,
      platform,
      t,
      timeFormat,
      timeZone,
      transitionStyle,
    ],
  );
  const [detailSectionId, setDetailSectionId] = useState<HelpSection["id"] | null>(null);
  const detailSection = content.sections.find((section) => section.id === detailSectionId) ?? null;
  const detailArticle = detailSection?.articles[0] ?? null;

  useEffect(() => {
    if (!isOpen || typeof window === "undefined") {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }

      if (detailSectionId) {
        setDetailSectionId(null);
        return;
      }

      onClose();
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [detailSectionId, isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) {
      setDetailSectionId(null);
    }
  }, [isOpen]);

  return (
    <AnimatePresence>
      {isOpen ? (
        <motion.div
          data-no-window-drag="true"
          className="floatem-modal-backdrop fixed inset-0 z-[95] flex items-center justify-center bg-[rgba(30,25,21,0.24)] px-4 py-5"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={content.title}
            className="floatem-dialog paper-panel relative flex max-h-[calc(100dvh-1.5rem)] w-full max-w-[960px] flex-col overflow-hidden rounded-[28px] p-3 shadow-[0_30px_64px_rgba(30,25,21,0.24)]"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.985, y: 8 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            onClick={(event) => event.stopPropagation()}
          >
            <div
              data-testid="help-scroll-region"
              className="paper-scroll relative flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1"
            >
              <div className="border-b border-[var(--theme-border)] px-1 pb-4 pt-1">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <span className="status-chip" data-tone="neutral">
                      <CircleHelpIcon size={11} />
                      {content.heroBadge}
                    </span>
                    <p className="mt-3 font-display text-[24px] font-semibold tracking-[-0.04em] text-[var(--brown-strong)]">
                      {content.title}
                    </p>
                    <p className="mt-2 max-w-[62ch] text-[12px] leading-6 text-[var(--muted)]">{content.subtitle}</p>
                    <motion.button
                      type="button"
                      className="paper-button paper-button-primary mt-3 inline-flex items-center gap-2 px-3 py-2 text-[12px] font-semibold"
                      whileHover={{ y: -1.5, scale: 1.01 }}
                      whileTap={{ scale: 0.98 }}
                      onClick={onStartInteractiveGuide}
                    >
                      <SparklesIcon size={14} />
                      {content.interactiveGuide.action}
                    </motion.button>
                    <p className="mt-2 max-w-[62ch] text-[11px] leading-5 text-[var(--muted)]">{content.interactiveGuide.body}</p>
                  </div>
                  <motion.button
                    type="button"
                    aria-label={t.common.close}
                    data-tooltip={t.common.close}
                    data-no-window-drag="true"
                    className="paper-icon-button inline-flex h-9 w-9 min-h-0 min-w-0 shrink-0 rounded-[12px]"
                    whileHover={{ y: -1.5, scale: 1.03 }}
                    whileTap={{ scale: 0.97 }}
                    onClick={onClose}
                  >
                    <XIcon size={14} />
                  </motion.button>
                </div>
              </div>

              <div className="divide-y divide-[var(--theme-border)]">
                {content.sections.map((section) => {
                  const Icon = SECTION_ICON_MAP[section.id];
                  return (
                    <button
                      key={section.id}
                      type="button"
                      aria-label={section.title}
                      className="dialog-help-row"
                      onClick={() => setDetailSectionId(section.id)}
                    >
                      <span className="dialog-symbol"><Icon size={16} /></span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13px] font-semibold text-[var(--dark-text)]">{section.title}</span>
                        <span className="mt-1 block text-[11px] leading-5 text-[var(--muted)]">{section.summary}</span>
                      </span>
                      <ChevronRightIcon size={14} />
                    </button>
                  );
                })}
              </div>
            </div>

            <AnimatePresence>
              {detailSection && detailArticle ? (
                <motion.div
                  className="absolute inset-0 z-10 flex items-center justify-center bg-[rgba(30,25,21,0.16)] px-5 py-6"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  onClick={() => setDetailSectionId(null)}
                >
                  <motion.div
                    role="dialog"
                    aria-modal="true"
                    aria-label={detailArticle.title}
                    className="floatem-dialog paper-panel relative flex max-h-[calc(100dvh-4rem)] w-full max-w-[680px] flex-col overflow-y-auto rounded-[26px] p-3 shadow-[0_28px_56px_rgba(30,25,21,0.22)]"
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.985, y: 8 }}
                    transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                    onClick={(event) => event.stopPropagation()}
                  >
                    <div className="rounded-[22px] border border-[rgba(213,198,180,0.76)] bg-[linear-gradient(135deg,rgba(255,255,255,0.96),rgba(245,248,255,0.92)_52%,rgba(255,245,238,0.94))] px-4 py-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="mt-1 font-display text-[23px] font-semibold tracking-[-0.04em] text-[var(--brown-strong)]">
                            {detailArticle.title}
                          </p>
                          <p className="mt-2 text-[12.5px] leading-6 text-[var(--muted)]">{detailArticle.summary}</p>
                        </div>
                        <motion.button
                          type="button"
                          aria-label={t.common.close}
                          data-tooltip={t.common.close}
                          className="paper-icon-button inline-flex h-9 w-9 min-h-0 min-w-0 shrink-0 rounded-[12px]"
                          whileHover={{ y: -1.5, scale: 1.03 }}
                          whileTap={{ scale: 0.97 }}
                          onClick={() => setDetailSectionId(null)}
                        >
                          <XIcon size={14} />
                        </motion.button>
                      </div>
                    </div>

                    <div className="mt-3 space-y-3 pb-1">
                      {detailArticle.groups.map((group, index) => (
                        <motion.section
                          key={group.id}
                          className="dialog-section"
                          initial={{ opacity: 0, y: 8 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ duration: 0.18, delay: index * 0.03 }}
                        >
                          <p className="text-[11px] font-bold uppercase tracking-[0.1em] text-[var(--muted)]">{group.title}</p>
                          <div className="mt-3 space-y-2.5">
                            {group.items.map((item) => (
                              <div key={item} className="grid grid-cols-[10px_minmax(0,1fr)] items-start gap-3">
                                <span className="mt-[9px] h-1 w-1 rounded-full bg-[var(--muted)]" />
                                <p className="text-[12.5px] leading-6 text-[var(--dark-text)]">{item}</p>
                              </div>
                            ))}
                          </div>
                        </motion.section>
                      ))}
                    </div>
                  </motion.div>
                </motion.div>
              ) : null}
            </AnimatePresence>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
