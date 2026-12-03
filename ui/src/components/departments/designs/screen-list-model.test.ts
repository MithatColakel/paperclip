import { describe, expect, it } from "vitest";
import {
  SCREEN_AREA_CHIPS_MAX,
  SCREEN_COMPACT_FROM,
  SCREEN_SEARCH_FROM,
  defaultScreenListView,
  filterScreens,
  screenAreaControl,
  screenListSearchable,
  screenTitle,
  scrollTopToReveal,
  searchFold,
} from "./screen-list-model";

const screen = (area: string, name: string, platform: string | null = "ios") => ({ area, name, platform });

describe("the screen list's search", () => {
  it("folds case, accents and the dotless i the Turkish way", () => {
    expect(searchFold("ÖDEME")).toBe("odeme");
    expect(searchFold("Şifre İzni")).toBe("sifre izni");
    expect(searchFold("INFO")).toBe("info");
    expect(searchFold("ılık")).toBe("ilik");
  });

  it("keeps the screens whose area, name or platform hold every word, in the list's order", () => {
    const screens = [
      screen("Paywall", "WATCH_ADS · iPad", "ipad"),
      screen("Paywall", "Kampanya"),
      screen("Ödeme", "Kart bilgisi"),
      screen("Ana", "Ana ekran", null),
    ];
    expect(filterScreens(screens, { area: null, query: "" })).toEqual(screens);
    expect(filterScreens(screens, { area: null, query: "paywall ipad" }).map((entry) => entry.name)).toEqual(["WATCH_ADS · iPad"]);
    expect(filterScreens(screens, { area: null, query: "  odeme " }).map((entry) => entry.name)).toEqual(["Kart bilgisi"]);
    expect(filterScreens(screens, { area: null, query: "watch_ads" }).map((entry) => entry.area)).toEqual(["Paywall"]);
    expect(filterScreens(screens, { area: "Paywall", query: "" }).map((entry) => entry.name)).toEqual(["WATCH_ADS · iPad", "Kampanya"]);
    expect(filterScreens(screens, { area: "Ana", query: "paywall" })).toEqual([]);
  });

  it("names a screen by its area and name, or its name when they are the same", () => {
    expect(screenTitle({ area: "Paywall", name: "WATCH_ADS · iPad" })).toBe("Paywall · WATCH_ADS · iPad");
    expect(screenTitle({ area: "Ana", name: "Ana" })).toBe("Ana");
    expect(screenTitle({ area: "", name: "Giriş" })).toBe("Giriş");
  });
});

describe("how long a list looks", () => {
  it("adds the search box from a dozen screens and starts as compact rows from two dozen", () => {
    expect(screenListSearchable(SCREEN_SEARCH_FROM - 1)).toBe(false);
    expect(screenListSearchable(SCREEN_SEARCH_FROM)).toBe(true);
    expect(defaultScreenListView(2)).toBe("grid");
    expect(defaultScreenListView(SCREEN_COMPACT_FROM - 1)).toBe("grid");
    expect(defaultScreenListView(SCREEN_COMPACT_FROM)).toBe("compact");
    expect(defaultScreenListView(96)).toBe("compact");
  });

  it("shows a few areas as chips and many in one select", () => {
    expect(screenAreaControl(2)).toBe("chips");
    expect(screenAreaControl(SCREEN_AREA_CHIPS_MAX)).toBe("chips");
    expect(screenAreaControl(SCREEN_AREA_CHIPS_MAX + 1)).toBe("select");
  });

  it("moves the list's own scroll only when the selected row is out of sight", () => {
    expect(scrollTopToReveal({ rowTop: 100, rowHeight: 40, scrollTop: 0, viewHeight: 600 })).toBeNull();
    expect(scrollTopToReveal({ rowTop: 2000, rowHeight: 40, scrollTop: 0, viewHeight: 600 })).toBe(1800);
    expect(scrollTopToReveal({ rowTop: 50, rowHeight: 40, scrollTop: 900, viewHeight: 600 })).toBe(0);
    // Nothing to scroll in a box that is not laid out (no height).
    expect(scrollTopToReveal({ rowTop: 2000, rowHeight: 40, scrollTop: 0, viewHeight: 0 })).toBeNull();
  });
});
