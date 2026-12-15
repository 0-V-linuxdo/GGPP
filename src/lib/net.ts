declare const GM: any;

/** Cross-origin GET for text (theme CSS) via the userscript manager, falling back to fetch(). */
export async function fetchText(url: string, _withSession = false, timeoutMs = 30000): Promise<string> {
  if (typeof GM !== "undefined" && GM.xmlHttpRequest) {
    return new Promise((resolve, reject) =>
      GM.xmlHttpRequest({
        method: "GET",
        url,
        timeout: timeoutMs,
        onload: (r: any) => (r.status >= 200 && r.status < 300 ? resolve(r.responseText) : reject(new Error(`Failed to fetch (${r.status}).`))),
        onerror: () => reject(new Error("Network error.")),
        ontimeout: () => reject(new Error("Timed out.")),
      }),
    );
  }
  const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`Failed to fetch (${r.status}).`);
  return r.text();
}
