import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { extractEntryScriptSrc, checkForNewerBuild, createForegroundUpdateChecker } from "../updateCheck.js";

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

// Regression for the Dec-29 "update detection on app resume" repair: visibilitychange/pageshow/
// focus can all fire within milliseconds of the same real foreground event, and repeatedly
// switching apps shouldn't repeatedly hit the network either — this must never turn into one
// fetch per listener per resume, or an unbounded fetch rate under rapid app-switching.
describe("createForegroundUpdateChecker", () => {
  const htmlFor = (src) => `<script type="module" crossorigin src="${src}"></script>`;

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("de-dupes overlapping calls into a single in-flight network request", async () => {
    let resolveFetch;
    const fetchImpl = vi.fn(() => new Promise((resolve) => { resolveFetch = resolve; }));
    const onResult = vi.fn();
    const checkNow = createForegroundUpdateChecker({ fetchImpl, currentEntrySrc: "/assets/index-OLD.js", onResult });

    const p1 = checkNow();
    const p2 = checkNow(); // simulates visibilitychange + focus firing together
    const p3 = checkNow(); // simulates pageshow firing a moment later, still before the first resolves
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    resolveFetch({ ok: true, text: () => Promise.resolve(htmlFor("/assets/index-OLD.js")) });
    await Promise.all([p1, p2, p3]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(onResult).toHaveBeenCalledTimes(1);
  });

  it("throttles repeated calls within minIntervalMs to at most one real check", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, text: () => Promise.resolve(htmlFor("/assets/index-OLD.js")) });
    const onResult = vi.fn();
    const checkNow = createForegroundUpdateChecker({ fetchImpl, currentEntrySrc: "/assets/index-OLD.js", minIntervalMs: 15000, onResult });

    await checkNow();
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    await checkNow(); // immediately again — simulates rapid app-switching
    await checkNow();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(onResult).toHaveBeenCalledTimes(1);
  });

  it("allows a new check once minIntervalMs has genuinely elapsed", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, text: () => Promise.resolve(htmlFor("/assets/index-OLD.js")) });
    const checkNow = createForegroundUpdateChecker({ fetchImpl, currentEntrySrc: "/assets/index-OLD.js", minIntervalMs: 15000 });

    await checkNow();
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(15001);
    await checkNow();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("still reports true when a genuinely newer build is found via a foreground-triggered check", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, text: () => Promise.resolve(htmlFor("/assets/index-NEW.js")) });
    const onResult = vi.fn();
    const checkNow = createForegroundUpdateChecker({ fetchImpl, currentEntrySrc: "/assets/index-OLD.js", onResult });
    await checkNow();
    expect(onResult).toHaveBeenCalledWith(true);
  });

  it("never throws and still calls onResult(false) when offline/the network call fails", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error("offline"));
    const onResult = vi.fn();
    const checkNow = createForegroundUpdateChecker({ fetchImpl, currentEntrySrc: "/assets/index-OLD.js", onResult });
    await expect(checkNow()).resolves.toBe(false);
    expect(onResult).toHaveBeenCalledWith(false);
  });
});
