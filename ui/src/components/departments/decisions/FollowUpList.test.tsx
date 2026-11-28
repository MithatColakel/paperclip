// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DecisionHistoryItem } from "@paperclipai/shared";
import { i18n } from "../../../i18n";
import { FollowUpList, FollowUpListError, FollowUpStatus } from "./FollowUpList";

vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({ selectedCompanyId: "company-1", selectedCompany: { id: "company-1", issuePrefix: "TES" } }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function row(id: string, idleHours: number, idle = idleHours > 24): DecisionHistoryItem {
  return {
    subjectKind: "interaction",
    subjectId: id,
    kind: "request_confirmation",
    question: `Soru ${id}?`,
    outcome: "approved",
    answeredAt: "2026-11-26T10:00:00.000Z",
    note: null,
    room: null,
    category: null,
    task: { id: `task-${id}`, identifier: `TES-${id}`, title: `Görev ${id}`, status: "todo", assignee: null },
    roomLead: null,
    lastActivityAt: null,
    idleHours,
    idle,
    waitReason: null,
    nextDecision: null,
    followUp: idle ? "idle" : "not_started",
  };
}

let container: HTMLDivElement;
let root: Root;

async function render(node: ReactNode) {
  // Task links open a quick look, which reads the query cache.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>{node}</MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

describe("FollowUpList", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("lists the open approved work with its state and task, five at first, all on request", async () => {
    const items = [row("1", 50), row("2", 40), row("3", 30), row("4", 10), row("5", 5), row("6", 1)];
    await render(<FollowUpList items={items} summary={{ openApproved: 6, idleOver24h: 3 }} />);
    expect(container.querySelector("h2")?.textContent).toBe("Takipte");
    expect(container.textContent).toContain("Açık iş: 6 · 24 saattir hareketsiz: 3");
    expect(container.querySelectorAll("li")).toHaveLength(5);
    const first = container.querySelector("li")!;
    expect(first.textContent).toContain("Soru 1?");
    expect(first.textContent).toContain("TES-1 · Görev 1");
    expect(first.textContent).toContain("Hareket yok");
    expect(first.textContent).toContain("50 sa");
    expect(first.querySelector("a")?.getAttribute("href")).toBe("/TES/decision-center/interaction/1");
    expect(first.querySelector("a[href='/TES/issues/TES-1']")?.textContent).toBe("Görevi aç");

    const more = [...container.querySelectorAll("button")].find((entry) => entry.textContent === "Hepsini göster (6)")!;
    expect(more.getAttribute("aria-expanded")).toBe("false");
    await act(async () => more.click());
    expect(container.querySelectorAll("li")).toHaveLength(6);
    expect(more.textContent).toBe("Daha az göster");
    expect(more.getAttribute("aria-expanded")).toBe("true");
  });

  it("says plainly when nothing approved is open", async () => {
    await render(<FollowUpList items={[]} summary={{ openApproved: 0, idleOver24h: 0 }} />);
    expect(container.textContent).toContain("Onayladığın açık iş yok.");
    expect(container.querySelector("li")).toBeNull();
  });

  it("shows a state without hours when the work moved within a day", async () => {
    await render(<FollowUpStatus item={{ followUp: "started", idle: false, idleHours: 3, waitReason: null, outcome: "approved" }} />);
    expect(container.textContent).toBe("İş başladı");
  });

  // Final review: a 500-character note made a 9-line bubble on a phone; it now shows two lines.
  it("shows a long wait reason in two lines, with the whole note in the tooltip and for screen readers", async () => {
    const reason = `Telefonda cihaz testi bekleniyor. ${"Test adımları uzun. ".repeat(20)}Son adım.`;
    await render(
      <FollowUpStatus item={{ followUp: "waiting", idle: false, idleHours: 3, waitReason: { kind: "device", note: reason }, outcome: "approved" }} />,
    );
    const chip = container.querySelector(".status-chip")!;
    // Cut only on screen: the whole note stays in the page.
    expect(chip.textContent).toContain("Son adım.");
    expect(chip.className).toContain("flex-wrap");
    // The readable label colour on light hues.
    expect(chip.className).toContain("status-chip-strong");
    expect(container.querySelector(".truncate")).toBeNull();
    const words = chip.querySelector("span")!;
    expect(words.className).toContain("whitespace-normal");
    expect(words.className).toContain("line-clamp-2");
    expect(words.getAttribute("title")).toContain("Son adım.");
  });

  it("names the window it follows, and shows its own failure with a retry", async () => {
    await render(<FollowUpList items={[]} summary={{ openApproved: 0, idleOver24h: 0 }} days={30} />);
    expect(container.textContent).toContain("Son 30 günde onayladığın ama henüz bitmeyen işler.");

    await act(async () => root.unmount());
    root = createRoot(container);
    const retry = vi.fn();
    await render(<FollowUpListError message="Sunucu yanıt vermedi" onRetry={retry} />);
    expect(container.querySelector("h2")?.textContent).toBe("Takipte");
    expect(container.querySelector("[role='alert']")?.textContent).toContain("Takipteki işler yüklenemedi. Sunucu yanıt vermedi");
    const button = [...container.querySelectorAll("button")].find((entry) => entry.textContent === "Yeniden dene")!;
    await act(async () => button.click());
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
