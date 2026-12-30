"use client";

import { useEffect } from "react";

async function cacheLoadedAssets() {
  if (!("caches" in window)) return;
  const cache = await caches.open("rally-ride-v1");
  const urls = new Set<string>([window.location.href, "/"]);
  for (const node of document.querySelectorAll("script[src], link[href]")) {
    const href =
      node instanceof HTMLScriptElement
        ? node.src
        : node instanceof HTMLLinkElement
          ? node.href
          : "";
    if (href && href.startsWith(window.location.origin)) urls.add(href);
  }
  await Promise.all(
    [...urls].map(async (url) => {
      try {
        const response = await fetch(url, { credentials: "same-origin" });
        if (response.ok) await cache.put(url, response);
      } catch {
        // Offline or blocked — the service worker keeps whatever it already has.
      }
    }),
  );
}

export function ServiceWorkerRegister() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    let cancelled = false;
    void (async () => {
      try {
        await navigator.serviceWorker.register("/sw.js");
        await navigator.serviceWorker.ready;
        if (!cancelled) await cacheLoadedAssets();
      } catch {
        // Private mode or unsupported — the ride still works online.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  return null;
}
