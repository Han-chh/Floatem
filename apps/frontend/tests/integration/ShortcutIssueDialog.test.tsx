import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ShortcutIssueDialog } from "../../src/components/layout/ShortcutIssueDialog";
import { openBackgroundActivitySettings } from "../../src/hooks/usePlatform";
import { useSettingsStore } from "../../src/store/settingsStore";

vi.mock("../../src/hooks/usePlatform", () => ({ openBackgroundActivitySettings: vi.fn(async () => {}) }));

describe("ShortcutIssueDialog", () => {
  it("offers the app settings for a shortcut conflict without exposing service diagnostics", () => {
    useSettingsStore.getState().hydrateSettings({ language: "en" });
    const onOpenSettings = vi.fn();
    render(<ShortcutIssueDialog state={{ shortcut: "Shift+Space", registration: "conflict", message: "internal XPC diagnostic" }} onDismiss={vi.fn()} onOpenSettings={onOpenSettings} />);
    expect(screen.getByRole("alertdialog", { name: "Shortcut unavailable" })).toHaveClass("floatem-dialog");
    expect(screen.queryByText("internal XPC diagnostic")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(onOpenSettings).toHaveBeenCalledOnce();
  });

  it("opens background settings when approval is needed and then dismisses", async () => {
    useSettingsStore.getState().hydrateSettings({ language: "en" });
    const onDismiss = vi.fn();
    render(<ShortcutIssueDialog state={{ shortcut: "Shift+Space", registration: "approvalRequired" }} onDismiss={onDismiss} onOpenSettings={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Open System Settings" }));
    await waitFor(() => expect(onDismiss).toHaveBeenCalledOnce());
    expect(openBackgroundActivitySettings).toHaveBeenCalledOnce();
  });
});
