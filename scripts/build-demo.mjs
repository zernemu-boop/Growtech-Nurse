#!/usr/bin/env node
/**
 * Growtech Nurseries — demo builder.
 *
 * Produces two self-contained files, demo.html and demo-admin.html:
 *   - the real page markup, CSS and JS modules (no duplication)
 *   - js/api.js swapped for demo-src/demo-api.js (in-memory data + demo logins)
 *   - everything inlined into one file, so the demo runs from file://,
 *     inside a sandboxed iframe, or from any static host — no network needed.
 *
 * The modules are bundled with a tiny require() registry: each ES module is
 * wrapped in a function and its `import`/`export` statements are rewritten,
 * which keeps the demo byte-for-byte the same logic as the real app.
 *
 *   node scripts/build-demo.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(resolve(root, path), "utf8");

/* --------------------------------------------------------------- modules */
// id -> source file. `api` is the only production module replaced.
const MODULES = [
  { id: "ui", path: "js/ui.js" },
  { id: "dates", path: "js/dates.js" },
  { id: "validate", path: "js/validate.js" },
  { id: "csv", path: "js/csv.js" },
  { id: "api", path: "demo-src/demo-api.js" },
  { id: "auth", path: "js/auth.js" },
  { id: "records", path: "js/records.js" },
  { id: "admin", path: "js/admin.js" },
];

const IMPORT_RE = /^import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];?[ \t]*$/gm;
const REEXPORT_RE = /^export\s*\{([\s\S]*?)\}\s*from\s*["']([^"']+)["'];?[ \t]*$/gm;
const EXPORT_LIST_RE = /^export\s*\{([\s\S]*?)\};?[ \t]*$/gm;
const EXPORT_FN_RE = /^export\s+(async\s+function|function)\s+([\w$]+)/gm;
const EXPORT_VAR_RE = /^export\s+(const|let|var)\s+([\w$]+)/gm;

function moduleId(specifier) {
  if (!specifier.startsWith(".")) {
    throw new Error(`Demo bundle cannot include external module "${specifier}"`);
  }
  const id = specifier.replace(/^\.\//, "").replace(/\.js$/, "");
  if (!MODULES.some((module) => module.id === id)) {
    throw new Error(`Unknown module "${specifier}" — add it to MODULES in scripts/build-demo.mjs`);
  }
  return id;
}

function bindings(text) {
  return text
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => entry.replace(/\s+as\s+/, ": "));
}

/** Demo pages are demo.html / demo-admin.html, so page-to-page links change. */
const PAGE_REWRITES = [
  [/"index\.html"/g, '"demo.html"'],
  [/"admin\.html"/g, '"demo-admin.html"'],
  [/href="index\.html"/g, 'href="demo.html"'],
  [/href="admin\.html"/g, 'href="demo-admin.html"'],
];

function rewriteLinks(text) {
  return PAGE_REWRITES.reduce((result, [pattern, replacement]) => result.replace(pattern, replacement), text);
}

function transform(source, id) {
  const exported = new Set();

  // export { a, b } from "./x.js"  ->  const { a, b } = require("x")
  let code = rewriteLinks(source).replace(REEXPORT_RE, (_match, names, specifier) => {
    bindings(names).forEach((entry) => exported.add(entry.split(":").pop().trim()));
    return `const { ${bindings(names).join(", ")} } = require("${moduleId(specifier)}");`;
  });

  // import ... from "./x.js"
  code = code.replace(IMPORT_RE, (_match, clause, specifier) => {
    const dependency = `require("${moduleId(specifier)}")`;
    const text = clause.trim();

    const namespace = text.match(/^\*\s+as\s+([\w$]+)$/);
    if (namespace) return `const ${namespace[1]} = ${dependency};`;

    const named = text.match(/^\{([\s\S]*)\}$/);
    if (named) return `const { ${bindings(named[1]).join(", ")} } = ${dependency};`;

    return `const ${text} = ${dependency}.default;`;
  });

  // export { a, b };
  code = code.replace(EXPORT_LIST_RE, (_match, names) => {
    names
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean)
      .forEach((entry) => exported.add(entry));
    return "";
  });

  code = code.replace(EXPORT_FN_RE, (_match, kind, name) => {
    exported.add(name);
    return `${kind.replace(/\s+/g, " ")} ${name}`;
  });

  code = code.replace(EXPORT_VAR_RE, (_match, kind, name) => {
    exported.add(name);
    return `${kind} ${name}`;
  });

  if (/^\s*export\s/m.test(code)) {
    throw new Error(`Unhandled export syntax left in ${id}.js — update scripts/build-demo.mjs`);
  }

  const assignments = Array.from(exported)
    .map((name) => `  exports.${name} = ${name};`)
    .join("\n");

  return `__defs["${id}"] = function (exports, require) {\n${code}\n${assignments}\n};\n`;
}

function buildBundle(entryId) {
  const parts = MODULES.map(({ id, path }) => transform(read(path), id));
  return `(function () {
"use strict";
var __defs = {};
var __cache = {};
function __require(id) {
  if (__cache[id]) return __cache[id].exports;
  var definition = __defs[id];
  if (!definition) throw new Error("Unknown module: " + id);
  var module = { exports: {} };
  __cache[id] = module;
  definition(module.exports, __require);
  return module.exports;
}
${parts.join("\n")}
__require("${entryId}");
})();`;
}

/* ----------------------------------------------------------------- styles */
const dataUri = (path) => `data:font/woff2;base64,${readFileSync(resolve(root, path)).toString("base64")}`;

// A single-file demo cannot fetch css/fonts over file://, so the bundled
// typeface is inlined instead of dropped.
const STYLES = `${read("css/styles.css")}\n\n${read("css/print.css")}`.replace(
  /url\("fonts\/(poppins-\d+)\.woff2"\)/g,
  (_match, name) => `url("${dataUri(`css/fonts/${name}.woff2`)}")`
);

const DEMO_CSS = `
/* demo-only chrome (not part of the production stylesheet) */
.demo-banner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
  padding: var(--space-2) var(--space-4);
  background: #10261a;
  color: #eaf4ec;
  font-size: var(--text-sm);
}
.demo-banner strong { color: #b8f0c0; letter-spacing: 0.02em; }
.demo-banner .demo-links { margin-left: auto; display: flex; gap: var(--space-2); align-items: center; }
.demo-banner a {
  color: #ffffff;
  text-decoration: underline;
  text-underline-offset: 2px;
  min-height: 32px;
  display: inline-flex;
  align-items: center;
}
.demo-banner button {
  background: rgba(255, 255, 255, 0.14);
  color: #ffffff;
  border: 1px solid rgba(255, 255, 255, 0.3);
  border-radius: var(--radius-sm);
  padding: 4px 10px;
  min-height: 32px;
  font: inherit;
  font-size: var(--text-xs);
  cursor: pointer;
}
.demo-creds {
  margin-top: var(--space-4);
  padding: var(--space-3);
  border: 1px dashed var(--border-strong);
  border-radius: var(--radius-md);
  background: var(--green-50);
}
.demo-creds h2 { font-size: var(--text-sm); margin: 0 0 var(--space-2); }
.demo-creds .btn { flex: 1 1 auto; }
.demo-creds code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.9em;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 4px;
  padding: 1px 5px;
}
@media print { .demo-banner, .demo-creds { display: none !important; } }
`;

/* ------------------------------------------------------------------- pages */

const BANNER = (otherHref, otherLabel) => `
<div class="demo-banner no-print" role="note">
  <strong>DEMO</strong>
  <span>Sample data in memory — nothing is saved, and the database rules are simulated.</span>
  <span class="demo-links">
    <a href="${otherHref}">${otherLabel}</a>
    <a href="#" data-demo-reload>Restart demo</a>
  </span>
</div>`;

const CREDS = `
        <div class="demo-creds">
          <h2>Demo accounts</h2>
          <div class="btn-row">
            <button type="button" class="btn btn-sm" data-demo-login="admin">Sign in as admin</button>
            <button type="button" class="btn btn-sm" data-demo-login="staff">Sign in as staff</button>
          </div>
          <p class="text-xs muted" style="margin: var(--space-2) 0 0">
            <code>admin</code> / <code>staff</code> · password <code>growtech2026</code>.
            Staff can add records but cannot edit or delete them.
          </p>
        </div>`;

const DEMO_SCRIPT = (entryId) => `
<script>
${buildBundle(entryId).replace(/<\/script>/gi, "<\\/script>")}
</script>
<script>
/* Demo chrome: one-click accounts, and a submit shim.
   Preview panes (and file:// tabs) are often served inside
   <iframe sandbox="allow-scripts">, which blocks real form submission. Every
   submit is therefore replayed as a plain DOM event, which the page handles
   exactly as it would a real one. */
(function () {
  var password = "growtech2026";
  var replaying = false;

  function replay(form) {
    if (!form || replaying) return;
    if (!form.noValidate) {
      try {
        if (typeof form.reportValidity === "function" && !form.reportValidity()) return;
      } catch (error) {
        /* no constraint validation available: the page validates on its own */
      }
    }
    replaying = true;
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    replaying = false;
  }

  // A blocked frame swallows the submission before any submit event fires, so
  // the click (and Enter key) that would submit a form is replayed instead.
  document.addEventListener(
    "click",
    function (event) {
      var button = event.target && event.target.closest
        ? event.target.closest("button[type=submit], input[type=submit]")
        : null;
      if (!button || !button.form) return;
      event.preventDefault();
      replay(button.form);
    },
    true
  );

  document.addEventListener(
    "keydown",
    function (event) {
      if (event.key !== "Enter" || event.shiftKey) return;
      var target = event.target;
      if (!target || target.tagName !== "INPUT" || !target.form) return;
      event.preventDefault();
      replay(target.form);
    },
    true
  );

  document.addEventListener(
    "submit",
    function (event) {
      if (replaying) return;
      event.preventDefault();
      replay(event.target);
    },
    true
  );

  document.querySelectorAll("[data-demo-login]").forEach(function (button) {
    button.addEventListener("click", function () {
      var form = document.querySelector("[data-signin-form]");
      if (!form) return;
      form.elements.username.value = button.dataset.demoLogin;
      form.elements.password.value = password;
      replay(form);
    });
  });

  document.querySelectorAll("[data-demo-reload]").forEach(function (link) {
    link.addEventListener("click", function (event) {
      event.preventDefault();
      try {
        sessionStorage.clear();
      } catch (error) {
        /* nothing stored */
      }
      window.location.reload();
    });
  });
})();
</script>`;

function buildPage({ source, entryId, title, other }) {
  let html = rewriteLinks(read(source));

  // drop everything that would need a network or a build step
  html = html
    .replace(/\s*<link rel="preconnect"[^>]*>/g, "")
    .replace(/\s*<link rel="stylesheet" href="https:\/\/fonts[^>]*>/g, "")
    .replace(/\s*<link rel="stylesheet" href="css\/[^"]*">/g, "")
    .replace(/\s*<!-- runtime config first[\s\S]*?<\/script>/g, "")
    .replace(/\s*<script src="js\/config\.js"><\/script>/g, "")
    .replace(/\s*<script type="module" src="js\/[^"]*"><\/script>/g, "");

  html = html
    .replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`)
    .replace("</head>", `  <style>\n${STYLES}\n${DEMO_CSS}\n  </style>\n</head>`);

  html = html.replace(/(<body[^>]*>)/, `$1${BANNER(other.href, other.label)}`);

  // credentials block inside the sign-in card, right after the form
  const formEnd = "        </form>";
  if (!html.includes(formEnd)) throw new Error(`Sign-in form not found in ${source}`);
  html = html.replace(formEnd, `${formEnd}\n${CREDS}`);

  html = html.replace("</body>", `${DEMO_SCRIPT(entryId)}\n</body>`);

  return html;
}

/* -------------------------------------------------------------------- main */

const recordsPage = buildPage({
  source: "index.html",
  entryId: "records",
  title: "Growtech Nurseries — Tray Tracking (demo)",
  other: { href: "demo-admin.html", label: "Admin dashboard →" },
});

const adminPage = buildPage({
  source: "admin.html",
  entryId: "admin",
  title: "Growtech Nurseries — Admin (demo)",
  other: { href: "demo.html", label: "← Records" },
});

writeFileSync(resolve(root, "demo.html"), recordsPage, "utf8");
writeFileSync(resolve(root, "demo-admin.html"), adminPage, "utf8");

const kb = (path) => `${Math.round(readFileSync(resolve(root, path)).length / 1024)} kB`;
console.log(`Built demo.html (${kb("demo.html")}) and demo-admin.html (${kb("demo-admin.html")})`);
