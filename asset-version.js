/**
 * Cache-bust token for static JSON (manhwa-catalog.json, data-json/*.json).
 * Also exposes last featured:sync time for the reader Version dialog.
 * Bump whenever catalog/content is published — see catalog/lib/sync-asset-version.js.
 */
(function (global) {
  var VERSION = "2026-12-10T00:05:48.184Z";
  var FEATURED_SYNC_AT = "2026-12-10T00:05:48.184Z";

  function withVersion(url) {
    var v = VERSION || "";
    if (!v || !url) return url;
    try {
      var u = new URL(String(url), global.location.href);
      u.searchParams.set("v", v);
      return u.href;
    } catch (_) {
      var s = String(url);
      var sep = s.indexOf("?") >= 0 ? "&" : "?";
      return s + sep + "v=" + encodeURIComponent(v);
    }
  }

  global.COMIC_HUB_ASSET_VERSION = VERSION;
  global.COMIC_HUB_FEATURED_SYNC_AT = FEATURED_SYNC_AT;
  global.ComicHubAssets = {
    version: function () {
      return VERSION;
    },
    featuredSyncAt: function () {
      return FEATURED_SYNC_AT || "";
    },
    withVersion: withVersion,
  };
})(typeof window !== "undefined" ? window : globalThis);
