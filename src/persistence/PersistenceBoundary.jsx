import React, { Suspense, lazy, useEffect, useRef, useState } from "react";
import { activateEditor, createEditorSession, EDITOR_LOCK } from "./editorSession.js";
import { LOCAL_ONLY_PREVIEW, preparePreviewInitialization } from "./localPreview.js";

// App (including Supabase's auth client) is not imported until ownership is granted.
const EditorApp = lazy(() => import("../App.jsx"));
export default function PersistenceBoundary() {
  const [mode, setMode] = useState("opening"), [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState(null), [message, setMessage] = useState("");
  const [exported, setExported] = useState(false);
  const [backupConfirmed, setBackupConfirmed] = useState(false);
  const [exportError, setExportError] = useState("");
  const holder = useRef(null);
  const admitted = useRef(false);
  useEffect(() => {
    let disposed = false, release;
    if (!globalThis.isSecureContext || !navigator.locks?.request) { setMode("unavailable"); return; }
    navigator.locks.request(EDITOR_LOCK, { mode: "exclusive", ifAvailable: true }, async (lock) => {
      if (disposed) return;
      if (!lock) { setMode("readonly"); return; }
      let raw;
      try { raw = window.localStorage; }
      catch { raw = { getItem() { throw new Error("Saved storage is unavailable"); } }; }
      const session = createEditorSession(raw);
      session.initialize(preparePreviewInitialization);
      activateEditor(session);
      admitted.current = !session.snapshot().blocked;
      const off = session.subscribe(setStatus);
      const done = new Promise((resolve) => { release = resolve; });
      holder.current = { session, release: () => { session.revoke(); release(); } };
      const hide = () => {
        try { session.flush(); } catch { /* Last durable copies remain intact. */ }
        finally { holder.current.release(); setMode("released"); }
      };
      const show = (event) => { if (event.persisted) window.location.reload(); };
      const changed = (event) => {
        if (event.storageArea === raw) session.observe(event.key);
      };
      const unload = (event) => {
        try { session.prepareRelease(); } catch { event.preventDefault(); event.returnValue = ""; }
      };
      window.addEventListener("pagehide", hide);
      window.addEventListener("pageshow", show);
      window.addEventListener("beforeunload", unload);
      window.addEventListener("storage", changed);
      setMode("owner");
      await done;
      off();
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("beforeunload", unload);
      window.removeEventListener("storage", changed);
      // Keep pageshow fencing for BFCache restores: this realm must never regain ownership.
    }).catch((error) => { if (!disposed) { setMessage(error.message); setMode("unavailable"); } });
    return () => { disposed = true; if (release) { holder.current?.session.revoke(); release(); } };
  }, [attempt]);
  const relinquish = () => {
    try {
      holder.current.session.prepareRelease();
      holder.current.release(); setMode("released"); setMessage("");
    } catch (error) { setMessage(error.message); }
  };
  // link.click() on a blob URL is fire-and-forget: a canceled save dialog, a blocked popup, or
  // (notably on iOS Safari) a blob download that silently opens in a tab instead of saving one
  // all leave no error and no way for this code to detect that no real backup exists anywhere
  // but this tab. So this can only ever confirm the export was *attempted* without a synchronous
  // failure (quota, a disabled Blob API) — never that a copy actually reached the device. That's
  // exactly why continueAfterExport below also requires a separate, explicit human attestation
  // rather than inferring "safe to continue" from this alone.
  const exportRecovery = () => {
    try {
      const payload = holder.current?.session.recovery();
      const link = document.createElement("a"), url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }));
      link.href = url; link.download = "brk-persistence-recovery.json"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      setExported(true); setExportError("");
    } catch (error) { setExportError("Export failed — nothing was downloaded. Try again before continuing: " + error.message); }
  };
  // Reachable only after an export attempt that didn't synchronously fail AND the person has
  // explicitly checked that they verified the download — two independent signals, since neither
  // alone proves a real backup exists (see exportRecovery's comment). acknowledgeConflicts()
  // archives rather than deletes each record, so even a false positive here — the person checks
  // the box without really having a saved copy — cannot destroy the one durable copy of the
  // conflict; it only stops blocking future sessions. A record acknowledgeConflicts() couldn't
  // safely archive (write failure) is left in status.conflicts, so this tab reloads back into
  // the same blocked state for that one rather than silently losing it.
  const continueAfterExport = () => {
    try { holder.current?.session.acknowledgeConflicts(); } catch (error) { setMessage(error.message); return; }
    window.location.reload();
  };
  return <>
    {LOCAL_ONLY_PREVIEW && <p data-local-preview="true" className="bg-v5-surface text-v5-subtext px-4 py-2 text-xs">Local test preview · Synthetic data · Cloud sync off</p>}
    {mode === "owner" ? <>
      {status?.initialization === "failed" && <section className="p-6 space-y-3">
        <h1 className="text-xl font-bold">Initialization failed</h1>
        <p role="alert">Your saved data could not be opened safely. Editing and account synchronization are disabled. No data has been reset.</p>
        <button className="underline" onClick={exportRecovery}>Export original saved data</button>
        <button className="underline ml-4" onClick={() => window.location.reload()}>Reload to retry safely</button>
      </section>}
      <div className="bg-v5-surface text-v5-subtext px-4 py-2 text-xs flex flex-wrap items-center gap-3">
        <span role={status?.error ? "alert" : undefined}>{status?.error ? "Not saved — keep this tab open and retry or export recovery." : "Editing in this tab"}</span>
        <button onClick={relinquish} className="underline">Release editing</button>
        {status?.error && <button onClick={exportRecovery} className="underline">Export persistence recovery</button>}
        {message && <span role="alert">{message}</span>}
      </div>
      {status?.blocked && <p className="p-6" role="status">Read-only: saved copies need recovery review. Export them before reloading or resolving the conflict.</p>}
      {status?.conflicts?.length > 0 && <section className="p-6 space-y-2">
        <p className="text-sm">Once you've exported a copy above and confirmed it's saved, you can safely archive this recovery record and let editing start fresh. Nothing in your saved workout data is touched, and the record itself isn't deleted — only archived so it stops blocking new sessions.</p>
        {exportError && <p role="alert" className="text-xs">{exportError}</p>}
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" disabled={!exported} checked={backupConfirmed} onChange={(e) => setBackupConfirmed(e.target.checked)} />
          I've verified the downloaded backup file is actually saved on this device.
        </label>
        <button className="underline disabled:opacity-40 disabled:cursor-not-allowed" disabled={!exported || !backupConfirmed} onClick={continueAfterExport}>
          I've exported — continue safely
        </button>
        {!exported && <p className="text-xs text-v5-subtext">Export a copy first to enable this.</p>}
        {exported && !backupConfirmed && <p className="text-xs text-v5-subtext">Confirm the backup above to enable this.</p>}
      </section>}
      {/* min-w-0: a bare <fieldset> defaults to `min-width: min-content` in browsers (unlike a
          plain <div>, which shrinks to fit its parent normally) — without this, any wide
          intrinsic content anywhere inside the editor silently grows the fieldset past the real
          viewport width, which in turn expands the browser's layout viewport beyond the visual
          one. Every full-screen `fixed inset-0` modal in the app (Finish Workout, Switch
          Equipment, Replace Exercise, Skip Exercise) sizes itself off that expanded layout
          viewport, so its lower portion — including its buttons — can render outside the real
          tappable screen area. Purely a box-sizing fix: changes nothing visually when nothing
          overflows, only stops the fieldset from forcing extra width when something does.
          Confirmed via the sibling production port that this is a real, triggerable defect, not
          just a latent one — same fieldset, same fix. */}
      {admitted.current && <fieldset disabled={!!status?.blocked || !status?.active} className="min-w-0">
        <Suspense fallback={<p className="p-6">Opening your saved workout…</p>}><EditorApp /></Suspense>
      </fieldset>}
    </> : <main className="min-h-screen bg-v5-bg text-v5-text p-6 space-y-4">
      <h1 className="text-xl font-bold">{mode === "opening" ? "Opening BRK Fit" : "Read-only"}</h1>
      <p>{mode === "readonly" ? "BRK Fit is being edited in another tab. Use that tab, or release editing there first. This tab has not loaded an editable copy." : mode === "released" ? "Editing released. Saved changes are available to the next editor. Reload this tab to request editing again." : mode === "unavailable" ? "Safe editing coordination is unavailable. Use a supported browser in a secure context. Your saved data has not been changed." : "Checking safe editing access…"}</p>
      <p>Only saved changes transfer. No tab can force another editor to release its workout.</p>
      {message && <p role="alert">{message}</p>}
      {mode === "readonly" && <button className="underline" onClick={() => { setMode("opening"); setAttempt((n) => n + 1); }}>Enable editing</button>}
      {mode === "released" && <button className="underline" onClick={() => window.location.reload()}>Reload to edit</button>}
    </main>}
  </>;
}
