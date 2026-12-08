/**
 * Đồng bộ asset-version.js (browser) với token cache-bust + featured sync timestamp.
 *
 * Usage (Node):
 *   import { writeBrowserAssetVersion, syncAssetVersionFromCatalogFile } from "./sync-asset-version.js";
 *   await writeBrowserAssetVersion(catalog.updatedAt, { featuredSyncAt: catalog.featuredSyncAt });
 */
import { readFileSync, writeFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const ASSET_VERSION_PATH = resolve(ROOT, "asset-version.js");

function escapeForJsString(s) {
  return String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function normalizeOpts(opts) {
  if (typeof opts === "string") return { outPath: opts };
  return opts && typeof opts === "object" ? opts : {};
}

function parseFeaturedSyncAtFromSource(text) {
  const m = String(text || "").match(/FEATURED_SYNC_AT\s*=\s*"([^"]*)"/);
  return m ? m[1] : "";
}

async function readExistingFeaturedSyncAt(outPath) {
  try {
    return parseFeaturedSyncAtFromSource(await readFile(outPath, "utf8"));
  } catch {
    return "";
  }
}

function readExistingFeaturedSyncAtSync(outPath) {
  try {
    return parseFeaturedSyncAtFromSource(readFileSync(outPath, "utf8"));
  } catch {
    return "";
  }
}

function renderAssetVersionSource(version, featuredSyncAt) {
  const v = String(version || new Date().toISOString()).trim() || new Date().toISOString();
  const syncAt = String(featuredSyncAt || "").trim();
  const body =
    "/**\n" +
    " * Cache-bust token for static JSON (manhwa-catalog.json, data-json/*.json).\n" +
    " * Also exposes last featured:sync time for the reader Version dialog.\n" +
    " * Bump whenever catalog/content is published — see catalog/lib/sync-asset-version.js.\n" +
    " */\n" +
    "(function (global) {\n" +
    '  var VERSION = "' +
    escapeForJsString(v) +
    '";\n' +
    '  var FEATURED_SYNC_AT = "' +
    escapeForJsString(syncAt) +
    '";\n' +
    "\n" +
    "  function withVersion(url) {\n" +
    "    var v = VERSION || \"\";\n" +
    "    if (!v || !url) return url;\n" +
    "    try {\n" +
    "      var u = new URL(String(url), global.location.href);\n" +
    '      u.searchParams.set("v", v);\n' +
    "      return u.href;\n" +
    "    } catch (_) {\n" +
    "      var s = String(url);\n" +
    '      var sep = s.indexOf("?") >= 0 ? "&" : "?";\n' +
    '      return s + sep + "v=" + encodeURIComponent(v);\n' +
    "    }\n" +
    "  }\n" +
    "\n" +
    "  global.COMIC_HUB_ASSET_VERSION = VERSION;\n" +
    "  global.COMIC_HUB_FEATURED_SYNC_AT = FEATURED_SYNC_AT;\n" +
    "  global.ComicHubAssets = {\n" +
    "    version: function () {\n" +
    "      return VERSION;\n" +
    "    },\n" +
    "    featuredSyncAt: function () {\n" +
    "      return FEATURED_SYNC_AT || \"\";\n" +
    "    },\n" +
    "    withVersion: withVersion,\n" +
    "  };\n" +
    "})(typeof window !== \"undefined\" ? window : globalThis);\n";
  return { version: v, featuredSyncAt: syncAt, body };
}

/**
 * @param {string} version ISO timestamp or opaque token
 * @param {string|{ featuredSyncAt?: string, outPath?: string }} [opts]
 */
export function writeBrowserAssetVersionSync(version, opts) {
  const o = normalizeOpts(opts);
  const outPath = o.outPath || ASSET_VERSION_PATH;
  const featuredSyncAt =
    o.featuredSyncAt != null && String(o.featuredSyncAt).trim()
      ? String(o.featuredSyncAt).trim()
      : readExistingFeaturedSyncAtSync(outPath);
  const { version: v, body } = renderAssetVersionSource(version, featuredSyncAt);
  writeFileSync(outPath, body, "utf8");
  return v;
}

/**
 * @param {string} version ISO timestamp or opaque token
 * @param {string|{ featuredSyncAt?: string, outPath?: string }} [opts]
 */
export async function writeBrowserAssetVersion(version, opts) {
  const o = normalizeOpts(opts);
  const outPath = o.outPath || ASSET_VERSION_PATH;
  const featuredSyncAt =
    o.featuredSyncAt != null && String(o.featuredSyncAt).trim()
      ? String(o.featuredSyncAt).trim()
      : await readExistingFeaturedSyncAt(outPath);
  const { version: v, body } = renderAssetVersionSource(version, featuredSyncAt);
  await writeFile(outPath, body, "utf8");
  return v;
}

/**
 * @param {string} [catalogPath] relative to repo root or absolute
 */
export async function syncAssetVersionFromCatalogFile(catalogPath = "manhwa-catalog.json") {
  const abs = resolve(ROOT, catalogPath);
  const catalog = JSON.parse(await readFile(abs, "utf8"));
  const v = catalog && catalog.updatedAt ? String(catalog.updatedAt) : new Date().toISOString();
  const featuredSyncAt =
    catalog && catalog.featuredSyncAt ? String(catalog.featuredSyncAt) : "";
  await writeBrowserAssetVersion(v, { featuredSyncAt });
  return v;
}
