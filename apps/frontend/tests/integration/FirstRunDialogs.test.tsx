import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FirstRunDialogs } from "../../src/components/layout/FirstRunDialogs";
import { saveSettings } from "../../src/hooks/usePlatform";
import { getFloatemBridge, getSystemLanguageInfo } from "../../src/lib/nativeBridge";
import { getPersistedSettingsSnapshot, useSettingsStore } from "../../src/store/settingsStore";

vi.mock("../../src/hooks/usePlatform", () => ({
  saveSettings: vi.fn(async () => {}),
  getBackgroundActivityStatus: vi.fn(async () => ({ enabled: true })),
  openBackgroundActivitySettings: vi.fn(async () => {}),
}));
vi.mock("../../src/lib/nativeBridge", () => ({
  isNativeFloatemHost: () => true,
  getSystemLanguageInfo: vi.fn(async () => ({ locale: "en-US", recommendedLanguage: "en" })),
  getFloatemBridge: vi.fn(),
}));

describe("first-run setup", () => {
  const checkNotificationPermission = vi.fn(async () => ({ allowed: true }));
  const waitForRecommendation = async () => {
    await waitFor(() => expect(screen.getByRole("combobox")).toHaveTextContent("Automatic (recommended: English)"));
  };
  const chooseLanguage = (name: string) => {
    fireEvent.click(screen.getByRole("combobox"));
    fireEvent.click(screen.getByRole("option", { name }));
  };
  beforeEach(() => {
    vi.clearAllMocks();
    checkNotificationPermission.mockResolvedValue({ allowed: true });
    vi.mocked(getSystemLanguageInfo).mockResolvedValue({ locale: "en-US", recommendedLanguage: "en" });
    vi.mocked(saveSettings).mockResolvedValue();
    vi.mocked(getFloatemBridge).mockReturnValue({ checkNotificationPermission } as unknown as ReturnType<typeof getFloatemBridge>);
    useSettingsStore.getState().hydrateSettings({ language: "en" });
  });

  it("waits for confirmation, applies the checked defaults, then requires a separate shortcut acknowledgement", async () => {
    const view = render(<FirstRunDialogs />);
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
    screen.getAllByRole("checkbox").forEach((checkbox) => expect(checkbox).toBeChecked());
    expect(checkNotificationPermission).not.toHaveBeenCalled();
    expect(saveSettings).not.toHaveBeenCalled();
    expect(await screen.findByText(/en-US/)).toHaveTextContent("English");
    expect(screen.getByText("Supported languages: 简体中文 · English")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "App language" })).toHaveTextContent("Automatic (recommended: English)");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "Set up Floatem" })).toBeInTheDocument();

    await waitForRecommendation();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("dialog", { name: "Bring Floatem back anytime" })).toBeInTheDocument();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(checkNotificationPermission).toHaveBeenCalledWith({ language: "en" });
    expect(saveSettings).toHaveBeenCalledWith(expect.objectContaining({ launchAtLogin: true, hasCompletedFirstRunSetup: true, hasSeenHotkeyHint: false }));
    expect(screen.getByLabelText("Shift + Space")).toBeInTheDocument();
    expect(useSettingsStore.getState().hasSeenHotkeyHint).toBe(false);

    // Closing the app between steps must resume the shortcut prompt.
    const persisted = getPersistedSettingsSnapshot();
    view.unmount();
    useSettingsStore.getState().hydrateSettings(persisted);
    render(<FirstRunDialogs />);
    fireEvent.click(screen.getByRole("button", { name: "Got it, start using Floatem" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(useSettingsStore.getState().hasSeenHotkeyHint).toBe(true);
  });

  it("lets users finish while macOS is still waiting for notification permission", async () => {
    let resolvePermission!: (value: { allowed: boolean }) => void;
    checkNotificationPermission.mockImplementationOnce(() => new Promise((resolve) => { resolvePermission = resolve; }));
    render(<FirstRunDialogs />);
    await waitForRecommendation();

    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("dialog", { name: "Bring Floatem back anytime" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("If macOS shows a Floatem notification prompt");
    expect(vi.mocked(saveSettings).mock.invocationCallOrder[0]).toBeLessThan(checkNotificationPermission.mock.invocationCallOrder[0]);
    fireEvent.click(screen.getByRole("button", { name: "Got it, start using Floatem" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(useSettingsStore.getState().hasSeenHotkeyHint).toBe(true);

    await act(async () => resolvePermission({ allowed: false }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(checkNotificationPermission).toHaveBeenCalledOnce();
  });

  it.each([
    ["declines the prompt", () => Promise.resolve({ allowed: false })],
    ["fails to request permission", () => Promise.reject(new Error("Notification service unavailable"))],
  ])("guides users to System Settings when macOS %s", async (_, request) => {
    checkNotificationPermission.mockImplementationOnce(request);
    render(<FirstRunDialogs />);
    await waitForRecommendation();

    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText(/System Settings → Notifications → Floatem/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Got it, start using Floatem" })).toBeEnabled();
  });

  it("offers a retry when saving setup never responds", async () => {
    render(<FirstRunDialogs />);
    await waitForRecommendation();
    vi.mocked(saveSettings).mockImplementationOnce(() => new Promise(() => {}));
    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      expect(screen.getByRole("button", { name: "Applying…" })).toBeDisabled();
      await act(async () => vi.advanceTimersByTimeAsync(8000));
      expect(screen.getByRole("alert")).toHaveTextContent("Try again");
      expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
      expect(checkNotificationPermission).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }

    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("dialog", { name: "Bring Floatem back anytime" })).toBeInTheDocument();
  });

  it("honors unchecked options and keeps the chosen app language", async () => {
    useSettingsStore.getState().hydrateSettings({ language: "zh-CN" });
    render(<FirstRunDialogs />);
    screen.getAllByRole("checkbox").forEach((checkbox) => fireEvent.click(checkbox));
    chooseLanguage("简体中文");
    fireEvent.click(screen.getByRole("button", { name: "继续" }));
    await screen.findByRole("dialog", { name: "随时唤起 Floatem" });
    expect(checkNotificationPermission).not.toHaveBeenCalled();
    expect(getSystemLanguageInfo).toHaveBeenCalledOnce();
    expect(saveSettings).toHaveBeenCalledWith(expect.objectContaining({ launchAtLogin: false, language: "zh-CN" }));
  });

  it("keeps setup open on a save failure and allows retrying without double submission", async () => {
    let rejectSave!: (error: Error) => void;
    vi.mocked(saveSettings).mockImplementationOnce(() => new Promise((_, reject) => { rejectSave = reject; }));
    render(<FirstRunDialogs />);
    await waitForRecommendation();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(saveSettings).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "Applying…" })).toBeDisabled();
    fireEvent.keyDown(window, { key: "Tab" });
    expect(screen.getByRole("dialog")).toHaveFocus();
    await act(async () => rejectSave(new Error("Login item registration failed")));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(useSettingsStore.getState().hasCompletedFirstRunSetup).toBe(false);
    await waitForRecommendation();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByRole("dialog", { name: "Bring Floatem back anytime" });
  });

  it("does not onboard existing users or repeat completed prompts after rehydration", () => {
    useSettingsStore.getState().hydrateSettings({ hasSeenHelpEntryHint: true, launchAtLogin: false });
    const view = render(<FirstRunDialogs />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    act(() => useSettingsStore.getState().restoreDefaults());
    view.rerender(<FirstRunDialogs />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(saveSettings).not.toHaveBeenCalled();
    expect(getSystemLanguageInfo).not.toHaveBeenCalled();
  });

  it("shows an unsupported system locale accurately and recommends an available language", async () => {
    vi.mocked(getSystemLanguageInfo).mockResolvedValue({ locale: "fr-FR", recommendedLanguage: "en" });
    render(<FirstRunDialogs />);
    expect(await screen.findByText(/fr-FR/)).toHaveTextContent("French");
    fireEvent.click(screen.getByRole("combobox"));
    expect(screen.getByRole("option", { name: "Automatic (recommended: English)" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "简体中文" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "English" })).toBeInTheDocument();
  });

  it("does not overwrite a manual selection when language detection finishes later", async () => {
    let resolveDetection!: (info: { locale: string; recommendedLanguage: "zh-CN" }) => void;
    vi.mocked(getSystemLanguageInfo).mockReturnValue(new Promise((resolve) => { resolveDetection = resolve; }));
    render(<FirstRunDialogs />);
    const select = screen.getByRole("combobox", { name: "App language" });
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    chooseLanguage("English");
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
    await act(async () => resolveDetection({ locale: "zh-Hans-CN", recommendedLanguage: "zh-CN" }));
    expect(select).toHaveTextContent("English");
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByRole("dialog", { name: "Bring Floatem back anytime" });
    expect(saveSettings).toHaveBeenCalledWith(expect.objectContaining({ language: "en" }));
  });

  it("lets users choose a language when system detection fails", async () => {
    vi.mocked(getSystemLanguageInfo).mockRejectedValue(new Error("Detection unavailable"));
    render(<FirstRunDialogs />);
    await screen.findByText(/Could not detect the system language/);
    chooseLanguage("简体中文");
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByRole("dialog", { name: "随时唤起 Floatem" });
    expect(checkNotificationPermission).toHaveBeenCalledWith({ language: "zh-CN" });
    expect(saveSettings).toHaveBeenCalledWith(expect.objectContaining({ language: "zh-CN" }));
  });

  it("uses the custom menu with keyboard selection and Escape without dismissing setup", async () => {
    render(<FirstRunDialogs />);
    await waitForRecommendation();
    expect(document.querySelector("select")).toBeNull();
    const trigger = screen.getByRole("combobox", { name: "App language" });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    expect(screen.getByRole("listbox", { name: "App language" })).toBeInTheDocument();
    fireEvent.keyDown(trigger, { key: "End" });
    fireEvent.keyDown(trigger, { key: "Enter" });
    expect(trigger).toHaveTextContent("English");
    expect(trigger).toHaveFocus();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    fireEvent.click(trigger);
    fireEvent.keyDown(trigger, { key: "Escape" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Set up Floatem" })).toBeInTheDocument();

    fireEvent.click(trigger);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Continue" }));
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });
});
