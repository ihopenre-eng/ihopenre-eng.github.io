// 별포 BYEOLPO — core/probe.js
// "Does this URL exist?" without console noise.
//
// A failed request made from the page (fetch, XHR, import()) is always logged by the browser
// as a console error, and during development most real system modules do not exist yet. The
// same HEAD request made from a Worker is not reported on the page's console, so the loader
// probes through a short-lived worker and only imports what is really there.

const WORKER_SOURCE = `
self.onmessage = async (e) => {
  const urls = e.data;
  const out = await Promise.all(urls.map(async (u) => {
    try {
      const r = await fetch(u, { method: 'HEAD', cache: 'no-store' });
      if (r.ok) return true;
      if (r.status === 405 || r.status === 501) {
        // Server without HEAD support: fall back to a ranged GET.
        const g = await fetch(u, { method: 'GET', headers: { Range: 'bytes=0-0' }, cache: 'no-store' });
        return g.ok;
      }
      return false;
    } catch (err) {
      return false;
    }
  }));
  self.postMessage(out);
};
`;

const PROBE_TIMEOUT_MS = 8000;

/**
 * Check which absolute URLs exist.
 * Browser: quiet worker probe (falls back to assuming "exists" if workers are unavailable, so a
 * genuinely missing file then fails loudly at import time). Node: file URLs are checked on disk.
 * @param {string[]} urls absolute URLs
 * @returns {Promise<boolean[]>}
 */
export async function probeUrls(urls) {
  if (urls.length === 0) return [];
  if (typeof window === 'undefined' || typeof Worker === 'undefined') {
    return probeNode(urls);
  }
  let worker = null;
  let blobUrl = null;
  try {
    blobUrl = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' }));
    worker = new Worker(blobUrl);
    const result = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('probe timeout')), PROBE_TIMEOUT_MS);
      worker.onmessage = (e) => {
        clearTimeout(timer);
        resolve(e.data);
      };
      worker.onerror = (e) => {
        clearTimeout(timer);
        if (e && e.preventDefault) e.preventDefault();
        reject(new Error('probe worker error'));
      };
      worker.postMessage(urls);
    });
    return result;
  } catch (err) {
    // No worker (CSP, file://, very old browser): let the import itself be the test.
    return urls.map(() => true);
  } finally {
    if (worker) worker.terminate();
    if (blobUrl) URL.revokeObjectURL(blobUrl);
  }
}

/** @param {string[]} urls @returns {Promise<boolean[]>} */
async function probeNode(urls) {
  try {
    const fs = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    return urls.map((u) => {
      try {
        return u.startsWith('file:') ? fs.existsSync(fileURLToPath(u)) : true;
      } catch (e) {
        return false;
      }
    });
  } catch (e) {
    return urls.map(() => true);
  }
}

/**
 * @param {string} url absolute URL
 * @returns {Promise<boolean>}
 */
export function probeUrl(url) {
  return probeUrls([url]).then((r) => r[0]);
}

export default probeUrls;
