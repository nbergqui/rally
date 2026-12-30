"use client";

import { useEffect, useId, useRef, useState } from "react";
import { cacheClearMessage, type CacheClearResult } from "../lib/cache-clear";

export function CacheClearControl({
  onClear,
}: {
  onClear: () => Promise<CacheClearResult>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CacheClearResult | null>(null);
  const running = useRef(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const promptId = useId();

  useEffect(() => {
    if (confirming) cancelRef.current?.focus();
  }, [confirming]);

  function cancel() {
    setConfirming(false);
    requestAnimationFrame(() => triggerRef.current?.focus());
  }

  async function confirm() {
    if (running.current) return;
    running.current = true;
    setConfirming(false);
    setBusy(true);
    setResult(null);
    try {
      setResult(await onClear());
    } catch {
      setResult({ kind: "clear-failed" });
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  const failed = result != null && result.kind !== "cleared";

  return (
    <section className="mt-6 flex flex-col items-start gap-3 border-t border-neutral-300 pt-4 pb-4">
      {confirming ? (
        <div
          role="group"
          aria-labelledby={promptId}
          className="w-full space-y-3 rounded-lg border border-red-700 p-3"
          onKeyDown={(event) => {
            if (event.key === "Escape") cancel();
          }}
        >
          <p id={promptId} className="text-base">
            Delete all cached drive times for every leg? This ride&apos;s drive
            times will be fetched again from Azure Maps.
          </p>
          <div className="flex flex-wrap gap-3">
            <button
              ref={cancelRef}
              type="button"
              className="min-h-11 border border-neutral-400 px-4 text-lg"
              onClick={cancel}
            >
              Cancel
            </button>
            <button
              type="button"
              className="min-h-11 border border-red-700 bg-red-700 px-4 text-lg text-white"
              onClick={() => void confirm()}
            >
              Yes, clear cache
            </button>
          </div>
        </div>
      ) : (
        <button
          ref={triggerRef}
          type="button"
          className="min-h-11 border border-red-700 px-4 text-lg text-red-700 disabled:opacity-40"
          disabled={busy}
          onClick={() => {
            setResult(null);
            setConfirming(true);
          }}
        >
          {busy ? "Clearing directions cache…" : "Clear directions cache"}
        </button>
      )}
      <p
        role={failed ? "alert" : "status"}
        className={
          result
            ? `text-base ${failed ? "text-red-600" : "text-green-700"}`
            : "sr-only"
        }
      >
        {result ? cacheClearMessage(result) : ""}
      </p>
    </section>
  );
}
