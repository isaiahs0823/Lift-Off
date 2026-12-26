import { describe, it, expect, vi } from "vitest";
import { extractEntryScriptSrc, checkForNewerBuild } from "../updateCheck.js";

// Regression for the consolidated sprint's Phase 2: updates reaching one deployment
// (brk-fit-isolated-preview) didn't reliably surface to the user's installed app, and a
// separate deployment (brk-fit-beginner-v2) was found 42 commits stale with no way for the app
// itself to ever notice. This never auto-refreshes — it only answers "is a newer build live."
describe("extractEntryScriptSrc", () => {
  it("extracts the module script's src regardless of attribute order", () => {
    const html = `<html><head><script type="module" crossorigin src="/assets/index-AV-VrymS.js"></script></head></html>`;
    expect(extractEntryScriptSrc(html)).toBe("/assets/index-AV-VrymS.js");
  });
  it("returns null when there is no module script", () => {
    expect(extractEntryScriptSrc("<html></html>")).toBeNull();
  });
  it("returns null for empty/missing input", () => {
    expect(extractEntryScriptSrc(null)).toBeNull();
    expect(extractEntryScriptSrc(undefined)).toBeNull();
  });
});

describe("checkForNewerBuild", () => {
  const htmlFor = (src) => `<script type="module" crossorigin src="${src}"></script>`;

  it("reports a newer build when the live entry script differs from the one this page loaded", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, text: () => Promise.resolve(htmlFor("/assets/index-NEW123.js")) });
    const result = await checkForNewerBuild({ fetchImpl, currentEntrySrc: "/assets/index-OLD999.js" });
    expect(result).toBe(true);
    expect(fetchImpl).toHaveBeenCalledWith("/index.html", { cache: "no-store" });
  });

  it("reports no update when the live entry script matches what this page already loaded", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, text: () => Promise.resolve(htmlFor("/assets/index-SAME111.js")) });
    const result = await checkForNewerBuild({ fetchImpl, currentEntrySrc: "/assets/index-SAME111.js" });
    expect(result).toBe(false);
  });

  it("never claims an update on a failed fetch (offline, blocked, non-200)", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: false });
    expect(await checkForNewerBuild({ fetchImpl, currentEntrySrc: "/assets/index-ANY.js" })).toBe(false);
  });

  it("never claims an update when the network call throws", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error("network down"));
    expect(await checkForNewerBuild({ fetchImpl, currentEntrySrc: "/assets/index-ANY.js" })).toBe(false);
  });

  it("does nothing without a known current entry script to compare against", async () => {
    const fetchImpl = vi.fn();
    expect(await checkForNewerBuild({ fetchImpl, currentEntrySrc: null })).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
