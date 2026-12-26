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
