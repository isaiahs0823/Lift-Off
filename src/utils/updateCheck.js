// Detects a newer deployed build without a dedicated version endpoint or any change to the
// build pipeline: fetch the live index.html (cache-busted) and compare the entry script it
// references against the one this exact page actually loaded. A page never re-fetches its own
// already-loaded module, so this is the one reliable signal that doesn't depend on any cache
// header behaving correctly.
export function extractEntryScriptSrc(html) {
  const match = html?.match(/<script[^>]+type="module"[^>]+src="([^"]+)"/);
  return match ? match[1] : null;
}

export async function checkForNewerBuild({ fetchImpl = fetch, currentEntrySrc } = {}) {
  if (!currentEntrySrc) return false;
  try {
    const res = await fetchImpl("/index.html", { cache: "no-store" });
    if (!res.ok) return false;
    const html = await res.text();
    const liveEntrySrc = extractEntryScriptSrc(html);
    return Boolean(liveEntrySrc && liveEntrySrc !== currentEntrySrc);
  } catch {
    return false; // offline or blocked — never claim an update exists on a failed check
  }
}

export function currentEntryScriptSrc(doc = document) {
  return doc.querySelector('script[type="module"][src]')?.getAttribute("src") ?? null;
}

// Wraps checkForNewerBuild() with the two safeguards a resume-triggered check needs on top of
// the existing periodic poll: de-duping (visibilitychange/pageshow/focus can all fire within
// milliseconds of each other on the same real "app came back to the foreground" moment — this
// must only ever cost one network request, not one per event) and throttling (repeatedly
// switching apps shouldn't repeatedly hit the network either). A check already in flight is
// reused rather than starting a second one; a completed check within minIntervalMs is skipped
// entirely rather than re-fetched. Returns a function with no arguments so it can be registered
// directly as an event listener callback or interval tick.
export function createForegroundUpdateChecker({ fetchImpl = fetch, currentEntrySrc, minIntervalMs = 15000, onResult } = {}) {
  let inFlight = null;
  let lastCheckedAt = 0;
  return function checkNow() {
    if (inFlight) return inFlight;
    if (Date.now() - lastCheckedAt < minIntervalMs) return Promise.resolve(undefined);
    inFlight = checkForNewerBuild({ fetchImpl, currentEntrySrc })
      .then((result) => {
        lastCheckedAt = Date.now();
        onResult?.(result);
        return result;
      })
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  };
}
