export type PreviewKind = "html" | "svg";

/** The preview a code block offers, or null when it is not a page or an image. */
export function previewKind(language: string, code: string): PreviewKind | null {
  const name = language.toLowerCase();
  if (name === "html" || name === "svg") {
    return name;
  }
  const root = code.replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!doctype[^>]*>/gi, "");
  return name === "xml" && /^\s*<svg[\s>]/.test(root) ? "svg" : null;
}

// Always with the scheme: a page served over plain HTTP would otherwise also
// allow these hosts without encryption.
const CDN = [
  "https://cdn.jsdelivr.net",
  "https://cdnjs.cloudflare.com",
  "https://unpkg.com",
  "https://cdn.tailwindcss.com",
  "https://code.jquery.com",
  "https://cdn.plot.ly",
  "https://fonts.googleapis.com",
  "https://fonts.gstatic.com",
].join(" ");

const CSP = [
  "default-src 'none'",
  // Babel standalone and Vue's runtime compiler need 'unsafe-eval'.
  `script-src 'unsafe-inline' 'unsafe-eval' ${CDN}`,
  `style-src 'unsafe-inline' ${CDN}`,
  `font-src data: ${CDN}`,
  "img-src data: blob:",
  "media-src data: blob:",
  "connect-src 'none'",
  "form-action 'none'",
].join("; ");

// Two things a sandboxed srcdoc document lacks. Storage throws there, so pages
// get one in memory. A link resolves against the app's address, so following
// even `#section` would replace the preview: anchors scroll by script, all
// other links do nothing. The listener sits on `window` to run after the
// page's own ones.
const COMPAT_SCRIPT = `(()=>{
const proto={getItem(k){return Object.hasOwn(this,k)?this[k]:null},setItem(k,v){this[k]=String(v)},removeItem(k){delete this[k]},clear(){for(const k of Object.keys(this))delete this[k]},key(i){return Object.keys(this)[i]??null},get length(){return Object.keys(this).length}};
for(const n of ["localStorage","sessionStorage"])Object.defineProperty(window,n,{value:Object.create(proto)});
addEventListener("click",e=>{const a=e.target.closest?.("a[href]");if(!a||e.defaultPrevented)return;e.preventDefault();const h=a.getAttribute("href");if(h.startsWith("#")){location.hash=h;const el=document.querySelector(":target");if(el)el.scrollIntoView();else if(h==="#"||h==="#top")scrollTo(0,0)}});
})()`;

const SVG_STYLE =
  "<style>body{margin:0;height:100vh;display:grid;place-items:center}body>svg{max-width:100vw;max-height:100vh}</style>\n";

/** The `srcdoc` that runs `code`. The policy has to stay ahead of the code,
 * which could otherwise load or send anything before it applies. */
export function buildPreviewDocument(kind: PreviewKind, code: string): string {
  return `<!doctype html>
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<script>${COMPAT_SCRIPT}</script>
${kind === "svg" ? SVG_STYLE : ""}${code}`;
}
