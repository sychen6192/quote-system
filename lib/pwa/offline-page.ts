// The offline fallback page (/offline.html). Pure: it must render with no
// network at all, so everything (CSS, script, icon) is inline and both
// languages ship in the markup; a head script picks one before first paint.
//
// Two cases share it: the device is offline, or it is online but the server
// does not answer (typically restarting after an update). The second one
// polls /api/health and reloads by itself, as no "online" event will come.
import { LOCALES, DEFAULT_LOCALE, type AppLocale } from "@/i18n/locales";
import { OFFLINE_URL } from "./sw-source";

export type OfflinePageText = {
  title: string;
  description: string;
  retry: string;
  checking: string;
  stillOffline: string;
  autoReload: string;
  tipDrafts: string;
  tipConnection: string;
  serverTitle: string;
  serverDescription: string;
  serverStill: string;
  serverAutoRetry: string;
};

/** How often the "server unreachable" variant probes /api/health. */
export const SERVER_POLL_MS = 10_000;

export type ColorPair = { background: string; foreground: string };

export type OfflinePageInput = {
  text: Record<AppLocale, OfflinePageText>;
  /** The brand name shown in each language. */
  names: Record<AppLocale, string>;
  /** Small PNG data URI of the app icon, or null. */
  iconDataUri: string | null;
  /** Primary button colours (CSS colour values) for each theme. */
  primary: { light: ColorPair; dark: ColorPair };
};

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);
}

/** Only colour syntax we generate ourselves (hex / hsl() with digits) reaches the CSS. */
export function safeCssColor(value: string, fallback: string): string {
  return /^(#[0-9a-fA-F]{3,8}|hsl\(\s*[\d.]+(deg)?\s+[\d.]+%\s+[\d.]+%\s*\))$/.test(value.trim())
    ? value.trim()
    : fallback;
}

// Lucide (https://lucide.dev, ISC License) paths.
const ICONS = {
  refresh:
    '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
} as const;

function svg(name: keyof typeof ICONS, className = "icon"): string {
  return `<svg class="${className}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
}

type TextKey = keyof OfflinePageText;

export function renderOfflinePage(input: OfflinePageInput): string {
  const both = (pick: (locale: AppLocale) => string) =>
    LOCALES.map((locale) => `<span lang="${locale}">${escapeHtml(pick(locale))}</span>`).join("");
  const t = (key: TextKey) => both((locale) => input.text[locale][key]);
  // Offline / server-unreachable wording; CSS shows the one for html[data-net].
  const v = (offline: string, server: string) =>
    `<span class="v-offline">${offline}</span><span class="v-server">${server}</span>`;
  const tv = (offline: TextKey, server: TextKey) => v(t(offline), t(server));

  const light = {
    bg: safeCssColor(input.primary.light.background, "#1d4ed8"),
    fg: safeCssColor(input.primary.light.foreground, "#ffffff"),
  };
  const dark = {
    bg: safeCssColor(input.primary.dark.background, "#4b8df8"),
    fg: safeCssColor(input.primary.dark.foreground, "#090e1a"),
  };

  const darkVars = `--bg:hsl(222 47% 4%);--card:hsl(221 39% 13%);--fg:hsl(210 40% 96%);--muted:hsl(215 20% 68%);--border:hsl(217 33% 21%);--warn:hsl(38 92% 56%);--primary:${dark.bg};--primary-fg:${dark.fg};--shadow:0 1px 2px hsl(0 0% 0% / .4),0 16px 40px -16px hsl(0 0% 0% / .6);color-scheme:dark;`;

  const titles = Object.fromEntries(
    LOCALES.map((locale) => {
      const { title, serverTitle } = input.text[locale];
      const name = input.names[locale];
      return [locale, { offline: `${title} · ${name}`, server: `${serverTitle} · ${name}` }];
    })
  );
  const titlesJson = JSON.stringify(titles).replace(/</g, "\\u003c");

  // Locale: the URL being opened (/zh-TW/…), then the app's cookie, then the
  // browser. Theme: next-themes' stored choice, then the system. Case:
  // navigator.onLine (true with a network but no server).
  const headScript = `(function(){var d=document.documentElement,l=${JSON.stringify(DEFAULT_LOCALE)},L=${JSON.stringify(LOCALES)},T=${titlesJson};try{var p=location.pathname.split("/")[1],c=(document.cookie.match(/(?:^|; )NEXT_LOCALE=([^;]+)/)||[])[1],n=(navigator.languages&&navigator.languages[0])||navigator.language||"";if(L.indexOf(p)>=0)l=p;else if(L.indexOf(c)>=0)l=c;else if(/^zh/i.test(n))l="zh-TW";}catch(e){}var k=navigator.onLine===false?"offline":"server";d.lang=l;d.setAttribute("data-net",k);document.title=(T[l]&&T[l][k])||document.title;try{var s=localStorage.getItem("theme");if(s==="dark"||s==="light")d.classList.add(s);}catch(e){}})();`;

  const bodyScript = `(function(){var d=document.documentElement,b=document.getElementById("retry"),s=document.getElementById("status"),T=${titlesJson};function go(){if(location.pathname===${JSON.stringify(OFFLINE_URL)})location.replace("/");else location.reload();}function probe(){return fetch("/api/health",{cache:"no-store"}).then(function(r){if(r.status>=500)throw new Error(String(r.status));});}function done(){b.removeAttribute("data-busy");b.removeAttribute("aria-busy");b.disabled=false;}function check(){if(b.hasAttribute("data-busy"))return;b.setAttribute("data-busy","");b.setAttribute("aria-busy","true");b.disabled=true;s.hidden=true;var t=Date.now();probe().then(go).catch(function(){setTimeout(function(){done();s.hidden=false;b.focus();},Math.max(0,700-(Date.now()-t)));});}function offline(){d.setAttribute("data-net","offline");var x=T[d.lang];if(x)document.title=x.offline;}b.addEventListener("click",check);window.addEventListener("online",go);window.addEventListener("offline",offline);setInterval(function(){if(d.getAttribute("data-net")==="server"&&!document.hidden&&!b.hasAttribute("data-busy"))probe().then(go,function(){});},${SERVER_POLL_MS});})();`;

  const icon = input.iconDataUri
    ? `<img class="brand-icon" src="${escapeHtml(input.iconDataUri)}" width="32" height="32" alt="">`
    : "";

  const localeHide = LOCALES.map(
    (locale) => `html[lang="${locale}"] [lang]:not([lang="${locale}"])`
  ).join(",");

  return `<!doctype html>
<html lang="${DEFAULT_LOCALE}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(titles[DEFAULT_LOCALE].offline)}</title>
<script>${headScript}</script>
<style>
:root{--bg:hsl(220 14% 94%);--card:#fff;--fg:hsl(222 47% 11%);--muted:hsl(220 9% 40%);--border:hsl(220 13% 89%);--warn:hsl(25 90% 35%);--primary:${light.bg};--primary-fg:${light.fg};--shadow:0 1px 2px hsl(222 47% 11% / .05),0 16px 40px -16px hsl(222 47% 11% / .18);color-scheme:light}
@media (prefers-color-scheme:dark){:root:not(.light){${darkVars}}}
:root.dark{${darkVars}}
${localeHide},html[data-net="server"] .v-offline,html:not([data-net="server"]) .v-server{display:none}
*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;text-size-adjust:100%}
body{margin:0;min-height:100vh;min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:max(24px,env(safe-area-inset-top)) max(16px,env(safe-area-inset-right)) max(24px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left));background:var(--bg);color:var(--fg);font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,"PingFang TC","Noto Sans TC","Microsoft JhengHei",sans-serif;-webkit-font-smoothing:antialiased}
main{width:100%;max-width:420px;background:var(--card);border:1px solid var(--border);border-radius:20px;box-shadow:var(--shadow);padding:28px 24px 24px;text-align:center}
@media (min-width:480px){main{padding:36px 36px 28px}}
.brand{display:flex;align-items:center;justify-content:center;gap:10px;min-height:32px;margin:0 0 28px;font-size:14px;font-weight:600;color:var(--muted)}
.brand-icon{width:32px;height:32px;flex:none;border-radius:8px;box-shadow:0 0 0 1px var(--border),0 1px 2px hsl(222 47% 11% / .06)}
.brand-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:260px}
h1{margin:0 0 8px;font-size:22px;line-height:1.3;font-weight:650;letter-spacing:-.01em;text-wrap:balance}
.lead{margin:0 auto 24px;max-width:34em;color:var(--muted);text-wrap:balance}
button{appearance:none;width:100%;min-height:46px;display:inline-flex;align-items:center;justify-content:center;gap:8px;border:0;border-radius:12px;background:var(--primary);color:var(--primary-fg);font:inherit;font-weight:600;cursor:pointer;transition:filter .15s,transform .15s}
button:hover{filter:brightness(1.06)}
button:active{transform:scale(.99)}
button:focus-visible{outline:2px solid var(--primary);outline-offset:3px}
button[disabled]{cursor:progress;opacity:.85}
button .icon{width:18px;height:18px}
button[data-busy] .icon{animation:spin 1s linear infinite}
button[data-busy] .idle,button:not([data-busy]) .busy{display:none}
@keyframes spin{to{transform:rotate(360deg)}}
.status{margin:12px 0 0;font-size:14px;font-weight:500;color:var(--warn);text-wrap:balance}
.status[hidden]{display:none}
.hint{margin:14px 0 0;font-size:13px;color:var(--muted);text-wrap:balance}
section{margin:24px 0 0;padding:20px 0 0;border-top:1px solid var(--border);text-align:left}
ul{margin:0;padding:0 0 0 20px;display:grid;gap:8px;font-size:14px;color:var(--muted)}
li{text-wrap:pretty}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
</style>
</head>
<body>
<main>
<div class="brand">${icon}<span class="brand-name">${both((locale) => input.names[locale])}</span></div>
<h1>${tv("title", "serverTitle")}</h1>
<p class="lead">${tv("description", "serverDescription")}</p>
<button id="retry" type="button">${svg("refresh")}<span class="idle">${t("retry")}</span><span class="busy">${t("checking")}</span></button>
<p id="status" class="status" role="status" aria-live="polite" hidden>${tv("stillOffline", "serverStill")}</p>
<p class="hint">${tv("autoReload", "serverAutoRetry")}</p>
<section>
<ul>
<li>${t("tipDrafts")}</li>
<li>${t("tipConnection")}</li>
</ul>
</section>
</main>
<script>${bodyScript}</script>
</body>
</html>
`;
}
