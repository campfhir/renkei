/**
 * why: a plain effect in a client component would run after first paint: the
 * page would flash light, then flip to dark a frame later, every load. So this
 * is an inline, synchronous script, the very first thing `app/(app)/layout.tsx`
 * returns, with nothing visible painted ahead of it.
 *
 * why: it duplicates the key format and resolution logic in `lib/theme.ts`
 * rather than importing it. An inline script can't import a module, and this
 * one is deliberately as small as it can be.
 *
 * why: reads localStorage only. It runs before hydration, before this layout's
 * server-fetched preference can reach the browser in any other way.
 * theme-sync.tsx corrects a stale or absent local cache against that preference
 * right after hydration; the one-frame gap only shows up the first time a
 * person's preference reaches a browser that's never seen it.
 *
 * vendor: only a full page load runs it. A `<script>` React inserts on a
 * client-side mount of this layout never executes, and neither does one React
 * rebuilt after recovering from a hydration error. So this script is the
 * no-flash fast path, and theme-sync.tsx (which applies the mode in force on
 * mount, unconditionally) is what guarantees the attribute exists.
 */
export default function ThemeScript() {
  const script = `(function(){try{var k="renkei:theme";var m=localStorage.getItem(k);if(m!=="light"&&m!=="dark"&&m!=="auto")m="auto";var resolved=m==="auto"?(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"):m;document.documentElement.setAttribute("data-theme",resolved);}catch(e){}})();`;
  return <script dangerouslySetInnerHTML={{ __html: script }} />;
}
