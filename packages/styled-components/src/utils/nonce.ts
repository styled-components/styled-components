declare let __webpack_nonce__: string;

/**
 * Resolve a CSP nonce from available sources (in priority order):
 * 1. <meta property="csp-nonce"> (Vite puts nonce in the `nonce` attr)
 * 2. <meta name="sc-nonce"> (SC convention, nonce in `content` attr)
 * 3. __webpack_nonce__ global (legacy)
 *
 * For Next.js/Remix, pass nonces explicitly via StyleSheetManager or
 * ServerStyleSheet instead;auto-detection doesn't apply to header-based nonces.
 */
let cached: string | undefined | false = false;

/** @internal Reset the nonce cache (for testing only). */
export function resetNonceCache() {
  cached = false;
}

export default function getNonce(): string | undefined {
  if (cached !== false) return cached;

  if (typeof document !== 'undefined') {
    const { head } = document;
    const meta =
      head.querySelector<HTMLMetaElement>('meta[property="csp-nonce"]') ||
      head.querySelector<HTMLMetaElement>('meta[name="sc-nonce"]');
    if (meta) return (cached = meta.nonce || meta.getAttribute('content') || undefined);
  }

  return (cached = typeof __webpack_nonce__ !== 'undefined' ? __webpack_nonce__ : undefined);
}
