// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { AgentIntegrationBriefResponse } from "@paperclipai/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Render the company-aware Link as a plain anchor so no router is needed.
vi.mock("@/lib/router", () => ({
  Link: ({ to, children, ...rest }: { to: string; children: ReactNode }) => createElement("a", { href: to, ...rest }, children),
}));

import { i18n } from "../../../i18n";
import { PermissionBrief, splitRunBrief } from "./PermissionsRail";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The run text's two parts as the server writes them (permission summary, then the room rules). */
const PERMISSIONS =
  "## Yetkilerin\n\nPaperclip bu özeti her çalışmada yetkilerinden yeniden oluşturur.\n\n" +
  "- DigitalOcean (bağlı) · ortam değişkeni: DIGITALOCEAN_ACCESS_TOKEN";
const RULES =
  "## Odanın kalıcı kuralları\n\nPaperclip bu listeyi her çalışmada yeniden oluşturur.\n\n" +
  "### Teknoloji\n- Sunucu güncellemeleri izinli saat penceresinde yapılır.";

describe("splitRunBrief", () => {
  it("splits the run text at the room rules heading, and the parts joined give the text back", () => {
    const text = `${PERMISSIONS}\n\n${RULES}`;
    const parts = splitRunBrief(text);
    expect(parts).toEqual({ permissions: PERMISSIONS, roomRules: RULES, knowledge: null });
    expect(`${parts.permissions}\n\n${parts.roomRules}`).toBe(text);
    expect(splitRunBrief(PERMISSIONS)).toEqual({ permissions: PERMISSIONS, roomRules: null, knowledge: null });
    expect(splitRunBrief(RULES)).toEqual({ permissions: null, roomRules: RULES, knowledge: null });
  });

  it("splits the knowledge part off after the rules, and the parts joined give the text back", () => {
    const knowledge = "## Hafızan: sana verilen bilgiler ve öğütler\n\nPaperclip bu listeyi …\n\n- [Kampanya: Marka] ABD'de teklifi 2 $'ın üstüne çıkarma.";
    const text = `${PERMISSIONS}\n\n${RULES}\n\n${knowledge}`;
    const parts = splitRunBrief(text);
    expect(parts).toEqual({ permissions: PERMISSIONS, roomRules: RULES, knowledge });
    expect([parts.permissions, parts.roomRules, parts.knowledge].join("\n\n")).toBe(text);
    expect(splitRunBrief(knowledge)).toEqual({ permissions: null, roomRules: null, knowledge });
    expect(splitRunBrief(`${PERMISSIONS}\n\n${knowledge}`)).toEqual({ permissions: PERMISSIONS, roomRules: null, knowledge });
  });

  it("starts the rules at the last heading line, since the rules come last", () => {
    // A permission note that holds the heading on a line of its own stays in the summary.
    const permissions = `${PERMISSIONS}\n  Not: alıntı\n\n## Odanın kalıcı kuralları\nbitti.`;
    expect(splitRunBrief(`${permissions}\n\n${RULES}`)).toEqual({ permissions, roomRules: RULES, knowledge: null });
    // The heading inside a line is not the heading.
    expect(splitRunBrief(`${PERMISSIONS}\n- Bkz. ## Odanın kalıcı kuralları`).roomRules).toBeNull();
  });
});

describe("PermissionBrief", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    await i18n.changeLanguage("tr");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  async function renderBrief(text: string | null) {
    const brief: AgentIntegrationBriefResponse = {
      companyId: "company-1",
      agentId: "agent-1",
      agentName: "Test Ajanı",
      text,
      systems: text?.startsWith("## Yetkilerin") ? 1 : 0,
    };
    await act(async () => {
      root.render(<PermissionBrief brief={brief} isLoading={false} isError={false} />);
    });
  }

  const boxes = () => [...container.querySelectorAll("pre")];
  /** A box's name: the part label it points to. */
  const label = (box: Element) => document.getElementById(box.getAttribute("aria-labelledby") ?? "")?.textContent;

  it("shows each part in its own labelled, focusable box, holding the run text word for word", async () => {
    await renderBrief(`${PERMISSIONS}\n\n${RULES}`);

    expect(container.querySelector("h4")?.textContent).toBe("Ajanın her çalışmada aldığı özet");
    expect(boxes().map((box) => box.textContent)).toEqual([PERMISSIONS, RULES]);
    expect(boxes().map(label)).toEqual(["Yetki özeti", "Oda kuralları"]);
    for (const box of boxes()) {
      expect(box.getAttribute("role")).toBe("region");
      expect(box.getAttribute("tabindex")).toBe("0");
    }
    // The rules box sits right under the summary box, not hundreds of pixels down inside one box.
    expect(boxes()[1]!.className).toContain("max-h-64");
    const text = container.textContent ?? "";
    expect(text).toContain("şirkette odalar varsa, çalıştığı ve yönettiği odaların açık kuralları");
    expect(text).toContain("Kurallar odanın Kurallar sekmesinde değiştirilir.");
  });

  it("shows the rules alone for an agent with rules and no permission", async () => {
    await renderBrief(RULES);

    expect(boxes().map((box) => box.textContent)).toEqual([RULES]);
    expect(boxes().map(label)).toEqual(["Oda kuralları"]);
    expect(boxes()[0]!.className).toContain("max-h-96");
  });

  it("says plainly when nothing is added to the agent's runs", async () => {
    await renderBrief(null);

    expect(boxes()).toHaveLength(0);
    expect(container.textContent).toContain(
      "Bu ajanın yetkisi yok, uyacağı açık bir oda kuralı da yok; çalışmalarına bir şey eklenmez.",
    );
  });

  it("names the parts in English and says the agent gets the text in Turkish", async () => {
    await i18n.changeLanguage("en");
    await renderBrief(`${PERMISSIONS}\n\n${RULES}`);

    expect(boxes().map(label)).toEqual(["Permission summary", "Room rules"]);
    expect(container.textContent).toContain("The agent gets the text in Turkish. Rules go as they were written.");
    expect(container.textContent).toContain("the rules that are on in the rooms it works in or leads");
  });
});
