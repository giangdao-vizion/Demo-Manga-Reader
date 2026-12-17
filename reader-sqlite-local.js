/* global initSqlJs */
(function () {
      const APP_NAME = "Comic Hub";
      const PARAM_CHAPTER = "c";
      const PARAM_CHAPTER_ALT = "chapter";
      const LS_LOAD_CONCURRENCY = "reader-load-concurrency";
      const LS_PREFETCH_AHEAD = "reader-prefetch-chapters-ahead";
      const LS_READ_CHAPTERS = "reader-read-chapters-v1";

      function readChaptersLoadMap() {
        try {
          const raw = localStorage.getItem(LS_READ_CHAPTERS);
          if (!raw) return {};
          const j = JSON.parse(raw);
          return j && typeof j === "object" && !Array.isArray(j) ? j : {};
        } catch {
          return {};
        }
      }

      function readChaptersSaveMap(map) {
        try {
          localStorage.setItem(LS_READ_CHAPTERS, JSON.stringify(map));
        } catch {
          /* quota / private mode */
        }
      }

      function readChaptersMarkRead(manifestKey, chapterNum) {
        const k = String(manifestKey || "").trim() || "_";
        const c = String(chapterNum);
        const map = readChaptersLoadMap();
        if (!map[k] || typeof map[k] !== "object") map[k] = Object.create(null);
        map[k][c] = Date.now();
        readChaptersSaveMap(map);
      }

      function readChaptersIsRead(manifestKey, chapterNum) {
        const k = String(manifestKey || "").trim() || "_";
        const c = String(chapterNum);
        const map = readChaptersLoadMap();
        const book = map[k];
        return !!(book && book[c]);
      }

      function refreshNavReadMarks() {
        if (!data) return;
        el.nav.querySelectorAll("button.chap").forEach((btn, i) => {
          const ch = data.chapters[i];
          if (!ch) return;
          const num = ch.chapter != null ? ch.chapter : i + 1;
          const has = readChaptersIsRead(manifestKey, num);
          const existing = btn.querySelector(".read-check");
          if (has && !existing) {
            const sp = document.createElement("span");
            sp.className = "read-check";
            sp.setAttribute("aria-hidden", "true");
            sp.textContent = "✓";
            btn.insertBefore(sp, btn.firstChild);
          } else if (!has && existing) {
            existing.remove();
          }
        });
      }

      function getLoadConcurrency() {
        const raw = localStorage.getItem(LS_LOAD_CONCURRENCY);
        const n = parseInt(raw, 10);
        if (n === 1 || n === 2 || n === 3 || n === 5) return n;
        return 3;
      }

      function setLoadConcurrency(n) {
        const v = n === 1 || n === 2 || n === 3 || n === 5 ? n : 3;
        localStorage.setItem(LS_LOAD_CONCURRENCY, String(v));
        return v;
      }

      function getPrefetchChaptersAhead() {
        const raw = localStorage.getItem(LS_PREFETCH_AHEAD);
        const n = parseInt(raw, 10);
        if (n === 0 || n === 1 || n === 2 || n === 3) return n;
        return 1;
      }

      function setPrefetchChaptersAhead(n) {
        const v = n === 0 || n === 1 || n === 2 || n === 3 ? n : 1;
        localStorage.setItem(LS_PREFETCH_AHEAD, String(v));
        return v;
      }

      function removeChapterProgressBar() {
        document.getElementById("chapterLoadProgress")?.remove();
        document.body.classList.remove("has-chapter-progress");
        document.documentElement.style.removeProperty("--chapter-progress-offset");
      }

      function syncChapterProgressBodyOffset() {
        const bar = document.getElementById("chapterLoadProgress");
        if (!bar || !document.body.classList.contains("has-chapter-progress")) {
          document.documentElement.style.removeProperty("--chapter-progress-offset");
          return;
        }
        const h = Math.ceil(bar.getBoundingClientRect().height);
        document.documentElement.style.setProperty("--chapter-progress-offset", h + "px");
      }

      window.addEventListener("resize", syncChapterProgressBodyOffset);
      window.addEventListener("orientationchange", syncChapterProgressBodyOffset);
      if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(syncChapterProgressBodyOffset);
      }

      const el = {
        nav: document.getElementById("chapterNav"),
        main: document.getElementById("main"),
        title: document.getElementById("appTitle"),
        meta: document.getElementById("appMeta"),
        placeholder: document.getElementById("placeholder"),
        concurrencySelect: document.getElementById("loadConcurrencySelect"),
        prefetchAheadSelect: document.getElementById("prefetchAheadSelect"),
        scrollTopBtn: document.getElementById("scrollTopBtn"),
        readScrollPercent: document.getElementById("readScrollPercent"),
      };

      let data = null;
      let activeIndex = -1;
      /** @type {unknown} */
      let sqlDb = null;
      let manifestKey = "";
      let sequentialToken = 0;

      const SCROLL_TOP_SHOW_AT = 120;

      function prefersReducedMotion() {
        return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      }

      /** Cuộn thực tế: có thể là main.reader hoặc document (trước khi khóa body). */
      function getReaderScrollY() {
        const doc = document.documentElement;
        const body = document.body;
        const winY =
          window.scrollY ?? window.pageYOffset ?? doc.scrollTop ?? body.scrollTop ?? 0;
        return Math.max(el.main.scrollTop || 0, winY);
      }

      /** % cuộn: so với document hoặc main — dùng nơi có vùng cuộn lớn hơn. */
      function getChapterViewScrollPercent() {
        const vh = window.innerHeight || 1;
        const docEl = document.documentElement;
        const docScroll =
          window.scrollY ?? window.pageYOffset ?? docEl.scrollTop ?? document.body.scrollTop ?? 0;
        const docTotal = Math.max(docEl.scrollHeight, document.body.scrollHeight);
        const docMax = Math.max(0, docTotal - vh);

        const main = el.main;
        const mainScroll = main.scrollTop || 0;
        const mainMax = Math.max(0, main.scrollHeight - main.clientHeight);

        const useMain = mainMax > docMax;
        const maxScroll = useMain ? mainMax : docMax;
        const scrollPos = useMain ? mainScroll : docScroll;
        if (maxScroll <= 0) return 100;
        const pct = (scrollPos / maxScroll) * 100;
        return Math.min(100, Math.max(0, Math.round(pct)));
      }

      let readScrollPercentRaf = 0;
      let readScrollPercentRetryTimer = 0;

      function syncReadScrollPercentCore() {
        if (!el.readScrollPercent) return;
        const inChapter =
          data != null &&
          activeIndex >= 0 &&
          el.main.querySelector(".pages") != null;
        if (!inChapter) {
          el.readScrollPercent.hidden = true;
          return;
        }
        el.readScrollPercent.hidden = false;
        el.readScrollPercent.textContent = getChapterViewScrollPercent() + "%";
      }

      function syncReadScrollPercent() {
        try {
          syncReadScrollPercentCore();
        } catch {
          if (readScrollPercentRetryTimer) return;
          readScrollPercentRetryTimer = window.setTimeout(function () {
            readScrollPercentRetryTimer = 0;
            try {
              syncReadScrollPercentCore();
            } catch {
              /* không ảnh hưởng đọc truyện */
            }
          }, 150);
        }
      }

      function scheduleReadScrollPercent() {
        if (readScrollPercentRaf) return;
        readScrollPercentRaf = requestAnimationFrame(function () {
          readScrollPercentRaf = 0;
          syncReadScrollPercent();
        });
      }

      function syncScrollTopBtnVisibility() {
        if (!el.scrollTopBtn) return;
        const show = getReaderScrollY() > SCROLL_TOP_SHOW_AT;
        el.scrollTopBtn.classList.toggle("is-visible", show);
        el.scrollTopBtn.setAttribute("aria-hidden", show ? "false" : "true");
        el.scrollTopBtn.tabIndex = show ? 0 : -1;
      }

      function onReaderScrollOrResize() {
        syncScrollTopBtnVisibility();
        scheduleReadScrollPercent();
      }

      function scrollReaderToTopSmooth() {
        const behavior = prefersReducedMotion() ? "auto" : "smooth";
        el.main.scrollTo({ top: 0, left: 0, behavior });
        window.scrollTo({ top: 0, left: 0, behavior });
        document.documentElement.scrollTop = 0;
        document.body.scrollTop = 0;
      }

      el.main.addEventListener("scroll", onReaderScrollOrResize, { passive: true });
      window.addEventListener("scroll", onReaderScrollOrResize, { passive: true });
      window.addEventListener("resize", onReaderScrollOrResize);
      if (el.scrollTopBtn) {
        el.scrollTopBtn.addEventListener("click", function () {
          scrollReaderToTopSmooth();
        });
      }
      onReaderScrollOrResize();

      if (typeof ResizeObserver !== "undefined") {
        new ResizeObserver(function () {
          scheduleReadScrollPercent();
        }).observe(el.main);
      }

      if (el.concurrencySelect) {
        el.concurrencySelect.value = String(getLoadConcurrency());
        el.concurrencySelect.addEventListener("change", function () {
          const v = setLoadConcurrency(parseInt(el.concurrencySelect.value, 10));
          el.concurrencySelect.value = String(v);
          if (data != null && activeIndex >= 0) {
            void setActive(activeIndex);
          }
        });
      }

      if (el.prefetchAheadSelect) {
        el.prefetchAheadSelect.value = String(getPrefetchChaptersAhead());
        el.prefetchAheadSelect.addEventListener("change", function () {
          const v = setPrefetchChaptersAhead(parseInt(el.prefetchAheadSelect.value, 10));
          el.prefetchAheadSelect.value = String(v);
          if (getPrefetchChaptersAhead() > 0 && isCurrentChapterViewFullyLoaded()) {
            prefetchFollowingChapterImages(activeIndex, sequentialToken);
          }
        });
      }

      function currentParams() {
        return new URLSearchParams(location.search);
      }

      function getChapterQueryNumber() {
        const p = currentParams();
        const raw = p.get(PARAM_CHAPTER) || p.get(PARAM_CHAPTER_ALT);
        if (raw == null || raw === "") return null;
        const n = parseInt(String(raw), 10);
        return Number.isFinite(n) ? n : null;
      }

      function getChapterFromHash() {
        const m = location.hash.match(/^#c(\d+)$/i);
        return m ? parseInt(m[1], 10) : null;
      }

      function syncUrl() {
        if (!data || activeIndex < 0) return;
        const ch = data.chapters[activeIndex];
        if (!ch || ch.chapter == null) return;
        const u = new URL(location.href);
        u.searchParams.set(PARAM_CHAPTER, String(ch.chapter));
        u.hash = "";
        const next = u.pathname + u.search;
        if (next !== location.pathname + location.search) {
          history.replaceState(null, "", next);
        }
      }

      function buildDataFromSqlDb(db, fileLabel) {
        const probe = db.exec(
          "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('chapters','chapter_images')"
        );
        const found = probe[0] ? probe[0].values.map((row) => row[0]) : [];
        if (!found.includes("chapters") || !found.includes("chapter_images")) {
          throw new Error(
            "File không phải DB bộ truyện (cần bảng chapters + chapter_images). Thường là catalog/db/series/ID.sqlite"
          );
        }
        const stmt = db.prepare(
          `SELECT id, chapter_num, title, image_count, fetch_ok, error_message
           FROM chapters ORDER BY chapter_num ASC`
        );
        const chapters = [];
        while (stmt.step()) {
          const r = stmt.getAsObject();
          chapters.push({
            _rowId: r.id,
            chapter: r.chapter_num,
            title: r.title || "Chapter " + r.chapter_num,
            total: r.image_count ?? 0,
            images: [],
            error:
              r.fetch_ok === 1
                ? null
                : r.error_message || (r.image_count > 0 ? null : "Chưa có ảnh hoặc lỗi"),
          });
        }
        stmt.free();
        if (chapters.length === 0) {
          throw new Error("Database không có dòng chapter.");
        }
        const nums = chapters.map((c) => c.chapter);
        const base = String(fileLabel || "series.sqlite").replace(/\\/g, "/");
        const shortName = base.includes("/") ? base.split("/").pop() : base;
        return {
          title: shortName.replace(/\.sqlite$/i, ""),
          fromChapter: Math.min(...nums),
          toChapter: Math.max(...nums),
          fetchedAt: null,
          chapters,
        };
      }

      async function ensureChapterImagesLoaded(index) {
        if (!sqlDb || !data || index < 0 || index >= data.chapters.length) return;
        const ch = data.chapters[index];
        if (Array.isArray(ch.images) && ch.images.length > 0) return;
        if (ch._loadPromise) return ch._loadPromise;
        ch._loadPromise = Promise.resolve()
          .then(() => {
            const stmt = sqlDb.prepare(
              `SELECT url FROM chapter_images WHERE chapter_id = ? ORDER BY sort_order ASC`
            );
            stmt.bind([ch._rowId]);
            const urls = [];
            while (stmt.step()) {
              const row = stmt.get();
              if (row && row[0]) urls.push(String(row[0]));
            }
            stmt.free();
            ch.images = urls;
            ch.total = urls.length;
          })
          .finally(() => {
            delete ch._loadPromise;
          });
        return ch._loadPromise;
      }

      function escapeHtml(s) {
        return String(s)
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;");
      }

      function bustUrl(src) {
        try {
          const u = new URL(src, location.href);
          u.searchParams.set("_r", String(Date.now()));
          return u.href;
        } catch {
          return src + (src.indexOf("?") >= 0 ? "&" : "?") + "_r=" + Date.now();
        }
      }

      function scrollReaderToTop() {
        el.main.scrollTop = 0;
        window.scrollTo({ top: 0, left: 0, behavior: "auto" });
        document.documentElement.scrollTop = 0;
        document.body.scrollTop = 0;
        onReaderScrollOrResize();
        requestAnimationFrame(function () {
          el.main.scrollTop = 0;
          window.scrollTo(0, 0);
          onReaderScrollOrResize();
        });
      }

      async function setActive(index) {
        if (!data || index < 0 || index >= data.chapters.length) return;
        activeIndex = index;
        const chOpen = data.chapters[index];
        const numOpen = chOpen.chapter != null ? chOpen.chapter : index + 1;
        readChaptersMarkRead(manifestKey, numOpen);
        let activeBtn = null;
        el.nav.querySelectorAll("button.chap").forEach((btn, i) => {
          btn.classList.toggle("active", i === index);
          if (i === index) activeBtn = btn;
        });

        sequentialToken += 1;
        const loadGen = sequentialToken;

        el.main.innerHTML =
          '<div class="empty glass">Đang tải chapter từ SQLite…</div>';

        try {
          await ensureChapterImagesLoaded(index);
        } catch (e) {
          if (loadGen !== sequentialToken) return;
          showMainError(e.message || String(e));
          syncUrl();
          refreshNavReadMarks();
          if (activeBtn) {
            activeBtn.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
          }
          return;
        }

        if (loadGen !== sequentialToken) return;
        renderChapter(loadGen);
        syncUrl();
        scrollReaderToTop();
        if (activeBtn) {
          activeBtn.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
        }
        refreshNavReadMarks();
      }

      function renderNav() {
        el.nav.innerHTML = "";
        const h2 = document.createElement("h2");
        h2.textContent = "Chương";
        el.nav.appendChild(h2);
        const rail = document.createElement("div");
        rail.className = "rail-inner";

        data.chapters.forEach((ch, i) => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "chap";
          if (ch.error) btn.classList.add("has-error");
          const num = ch.chapter != null ? ch.chapter : i + 1;
          const total = typeof ch.total === "number" ? ch.total : (ch.images || []).length;
          const check =
            readChaptersIsRead(manifestKey, num)
              ? '<span class="read-check" aria-hidden="true">✓</span>'
              : "";
          btn.innerHTML =
            check +
            '<span class="n">Ch.' +
            escapeHtml(String(num)) +
            '</span><span class="cnt">' +
            total +
            (ch.error ? " !" : "") +
            "</span>";
          btn.addEventListener("click", () => {
            void setActive(i);
          });
          rail.appendChild(btn);
        });
        el.nav.appendChild(rail);
      }

      /**
       * Tải trước ảnh chương kế (Image ngoài DOM) để vào HTTP cache; không bơm URL mới khi cancelToken !== sequentialToken.
       */
      function prefetchChapterImages(urls, cancelToken) {
        const list = [];
        for (let u = 0; u < urls.length; u++) {
          const s = urls[u];
          if (typeof s !== "string" || !s.trim()) continue;
          if (/^data:/i.test(s)) continue;
          list.push(s);
        }
        if (!list.length) return;
        const maxP = Math.max(1, Math.min(3, getLoadConcurrency()));
        let i = 0;
        let inflight = 0;
        function pump() {
          if (cancelToken !== sequentialToken) return;
          while (inflight < maxP && i < list.length) {
            const src = list[i++];
            inflight++;
            const im = new Image();
            im.referrerPolicy = "no-referrer";
            im.decoding = "async";
            function step() {
              if (cancelToken !== sequentialToken) return;
              inflight--;
              pump();
            }
            im.onload = step;
            im.onerror = step;
            im.src = src;
          }
        }
        pump();
      }

      /** Tải chapter kế từ API nếu cần, rồi prefetch ảnh vào cache. */
      function prefetchFollowingChapterImages(fromActiveIndex, cancelToken) {
        const k = getPrefetchChaptersAhead();
        if (k <= 0 || !data || fromActiveIndex < 0) return;
        void (async () => {
          for (let j = 1; j <= k; j++) {
            if (cancelToken !== sequentialToken) return;
            const idx = fromActiveIndex + j;
            if (idx >= data.chapters.length) break;
            try {
              await ensureChapterImagesLoaded(idx);
            } catch {
              /* bỏ qua prefetch lỗi */
            }
            if (cancelToken !== sequentialToken) return;
            const imgs = Array.isArray(data.chapters[idx].images)
              ? data.chapters[idx].images
              : [];
            prefetchChapterImages(imgs, cancelToken);
          }
        })();
      }

      function isCurrentChapterViewFullyLoaded() {
        if (!data || activeIndex < 0) return false;
        const slots = el.main.querySelectorAll(".page-slot");
        if (!slots.length) return false;
        for (let si = 0; si < slots.length; si++) {
          const s = slots[si];
          if (s.classList.contains("is-error")) return false;
          if (!s.querySelector("img.is-visible")) return false;
        }
        return true;
      }

      function renderChapter(token) {
        if (!data || activeIndex < 0 || activeIndex >= data.chapters.length) return;

        removeChapterProgressBar();

        const ch = data.chapters[activeIndex];
        const images = Array.isArray(ch.images) ? ch.images : [];
        const title = ch.title || "Chapter " + (ch.chapter ?? activeIndex + 1);

        el.main.innerHTML = "";

        const head = document.createElement("div");
        head.className = "chapter-head";
        const maxC = getLoadConcurrency();
        const modeLabel =
          maxC === 1
            ? "tuần tự (1 ảnh)"
            : "song song tối đa " + maxC + " ảnh";
        head.innerHTML =
          "<h2>" +
          escapeHtml(title) +
          "</h2><p>" +
          images.length +
          " trang · " +
          modeLabel +
          (ch.error ? " · " + escapeHtml(ch.error) : "") +
          "</p>";
        el.main.appendChild(head);

        if (images.length === 0) {
          removeChapterProgressBar();
          const empty = document.createElement("p");
          empty.className = "empty glass";
          empty.textContent = "Chapter không có ảnh.";
          el.main.appendChild(empty);
          return;
        }

        const progressWrap = document.createElement("div");
        progressWrap.id = "chapterLoadProgress";
        progressWrap.className = "chapter-load-progress is-loading";
        const progressInner = document.createElement("div");
        progressInner.className = "load-progress-inner";
        const track = document.createElement("div");
        track.className = "load-progress-track";
        const fill = document.createElement("div");
        fill.className = "load-progress-fill";
        const busy = document.createElement("div");
        busy.className = "load-progress-busy";
        const progressLabel = document.createElement("p");
        progressLabel.className = "load-progress-label";
        track.appendChild(fill);
        track.appendChild(busy);
        progressInner.appendChild(track);
        progressInner.appendChild(progressLabel);
        progressWrap.appendChild(progressInner);
        document.body.appendChild(progressWrap);
        document.body.classList.add("has-chapter-progress");
        syncChapterProgressBodyOffset();
        requestAnimationFrame(function () {
          syncChapterProgressBodyOffset();
        });

        const pages = document.createElement("div");
        pages.className = "pages";
        pages.style.touchAction = "pan-y";
        ["contextmenu", "dragstart", "selectstart"].forEach(function (evName) {
          pages.addEventListener(evName, function (ev) {
            ev.preventDefault();
          });
        });

        let nextSchedule = 0;
        let inFlight = 0;
        const completed = new Set();
        const settled = new Set();
        let prefetchNextStarted = false;

        function tryPrefetchNextChapterIfComplete() {
          if (prefetchNextStarted || token !== sequentialToken) return;
          const total = images.length;
          if (settled.size < total || inFlight > 0) return;
          if (getPrefetchChaptersAhead() <= 0) return;
          if (!data || activeIndex + 1 >= data.chapters.length) return;
          prefetchNextStarted = true;
          const cancelToken = sequentialToken;
          setTimeout(function () {
            if (cancelToken !== sequentialToken) return;
            prefetchFollowingChapterImages(activeIndex, cancelToken);
          }, 0);
        }

        function updateProgressUI() {
          const total = images.length;
          const done = completed.size;
          const settledCount = settled.size;
          const pct = total ? Math.min(100, (settledCount / total) * 100) : 0;
          fill.style.width = pct + "%";
          const anyErr = pages.querySelector(".page-slot.is-error") !== null;
          const stillGoing =
            inFlight > 0 || (nextSchedule < total && settledCount < total);

          if (settledCount >= total && inFlight === 0) {
            progressWrap.classList.remove("is-loading");
            if (anyErr) {
              progressLabel.textContent =
                "Đã " +
                done +
                " / " +
                total +
                " trang — có lỗi, bấm Tải lại tại trang đó";
            } else {
              progressLabel.textContent = "Đã tải xong " + total + " trang.";
            }
            tryPrefetchNextChapterIfComplete();
            return;
          }

          progressWrap.classList.toggle("is-loading", stillGoing);
          if (stillGoing) {
            progressLabel.textContent =
              "Đang tải · " +
              settledCount +
              " / " +
              total +
              " trang xong · tối đa " +
              maxC +
              " ảnh cùng lúc";
          }
        }

        function scheduleNext() {
          if (token !== sequentialToken) return;
          while (inFlight < maxC && nextSchedule < images.length) {
            const idx = nextSchedule++;
            startLoadAt(idx, images[idx]);
          }
          updateProgressUI();
        }

        function startLoadAt(index, imageUrl) {
          if (token !== sequentialToken) return;
          inFlight++;
          completed.delete(index);
          settled.delete(index);

          const slot = pages.children[index];
          if (!slot) {
            inFlight--;
            scheduleNext();
            return;
          }
          const errEl = slot.querySelector(".err");
          const shimmer = slot.querySelector(".shimmer");

          slot.classList.remove("is-error");
          if (shimmer) shimmer.style.display = "";

          const prevImg = slot.querySelector("img");
          if (prevImg) prevImg.remove();

          const img = document.createElement("img");
          img.alt = title + " — " + (index + 1);
          img.referrerPolicy = "no-referrer";
          img.decoding = "async";
          img.draggable = false;
          slot.insertBefore(img, errEl);

          img.onload = function () {
            if (token !== sequentialToken) return;
            inFlight--;
            completed.add(index);
            settled.add(index);
            if (shimmer) shimmer.style.display = "none";
            img.classList.add("is-visible");
            updateProgressUI();
            scheduleNext();
          };
          img.onerror = function () {
            if (token !== sequentialToken) return;
            inFlight--;
            settled.add(index);
            slot.classList.add("is-error");
            img.classList.remove("is-visible");
            if (shimmer) shimmer.style.display = "none";
            updateProgressUI();
            scheduleNext();
          };

          updateProgressUI();
          img.src = "";
          img.src = imageUrl;
        }

        images.forEach((src, idx) => {
          const slot = document.createElement("div");
          slot.className = "page-slot";
          slot.dataset.index = String(idx);

          const shimmer = document.createElement("div");
          shimmer.className = "shimmer";
          slot.appendChild(shimmer);

          const err = document.createElement("div");
          err.className = "err";
          err.innerHTML =
            "<span>Không tải được trang " + (idx + 1) + ".</span>";
          const retry = document.createElement("button");
          retry.type = "button";
          retry.textContent = "Tải lại ảnh này";
          err.appendChild(retry);
          slot.appendChild(err);

          retry.addEventListener("click", function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            startLoadAt(idx, bustUrl(images[idx]));
          });

          pages.appendChild(slot);
        });

        el.main.appendChild(pages);

        {
          const footer = document.createElement("div");
          footer.className = "chapter-footer glass";
          const nextBtn = document.createElement("button");
          nextBtn.type = "button";
          if (activeIndex < data.chapters.length - 1) {
            const nextCh = data.chapters[activeIndex + 1];
            const nn = nextCh.chapter != null ? nextCh.chapter : activeIndex + 2;
            nextBtn.textContent = "Chương tiếp — Ch." + nn;
            nextBtn.addEventListener("click", () => {
              void setActive(activeIndex + 1);
            });
          } else {
            nextBtn.textContent = "Quay về home";
            nextBtn.addEventListener("click", function () {
              if (window.ComicHubHistory && ComicHubHistory.clearAndNavigate) {
                ComicHubHistory.clearAndNavigate("home.html");
              } else {
                location.href = "home.html";
              }
            });
          }
          footer.appendChild(nextBtn);
          el.main.appendChild(footer);
        }

        nextSchedule = 0;
        inFlight = 0;
        completed.clear();
        settled.clear();
        scheduleNext();
      }

      function resolveStartChapter(j) {
        const q = getChapterQueryNumber();
        if (q != null) {
          const found = j.chapters.findIndex((c) => c.chapter === q);
          if (found >= 0) return found;
        }
        const h = getChapterFromHash();
        if (h != null) {
          const found = j.chapters.findIndex((c) => c.chapter === h);
          if (found >= 0) return found;
        }
        return 0;
      }

      async function applyData(j, fileLabel) {
        data = j;
        manifestKey = "local:" + String(fileLabel || j.title || "db");

        const from = j.fromChapter;
        const to = j.toChapter;
        const seriesTitle = j.title && String(j.title).trim();
        const chapterLabel =
          from != null && to != null ? "Ch." + from + " – " + to : "";
        el.title.textContent = seriesTitle || chapterLabel || APP_NAME;
        document.title = [seriesTitle, chapterLabel, APP_NAME + " · SQLite (local)"]
          .filter(Boolean)
          .join(" · ");

        const parts = [];
        if (j.fetchedAt) {
          parts.push(String(j.fetchedAt));
        }
        parts.push(j.chapters.length + " chương");
        parts.push("file · SQL.js");
        el.meta.textContent = parts.join(" · ");

        renderNav();
        await setActive(resolveStartChapter(j));
      }

      function showMainError(msg) {
        removeChapterProgressBar();
        el.main.innerHTML = '<div class="error-box glass">' + escapeHtml(msg) + "</div>";
        onReaderScrollOrResize();
      }

      let sqlJsCached = null;

      async function getSqlJs() {
        if (sqlJsCached) return sqlJsCached;
        if (typeof initSqlJs !== "function") {
          throw new Error(
            "Chưa có initSqlJs (sql.js). Kiểm tra thẻ script sql-wasm.js và mạng lần đầu để tải WASM."
          );
        }
        sqlJsCached = await initSqlJs({
          locateFile: (f) =>
            "https://cdn.jsdelivr.net/npm/sql.js@1.10.3/dist/" + f,
        });
        return sqlJsCached;
      }

      /**
       * @param {ArrayBuffer} buf
       * @param {string} label
       */
      async function openSqliteFromBuffer(buf, label) {
        const SQL = await getSqlJs();
        let db;
        try {
          db = new SQL.Database(new Uint8Array(buf));
        } catch (e) {
          throw new Error("Không mở được SQLite: " + (e.message || String(e)));
        }
        try {
          if (sqlDb) {
            try {
              sqlDb.close();
            } catch {
              /* ignore */
            }
          }
          sqlDb = db;
          const j = buildDataFromSqlDb(db, label);
          await applyData(j, label);
        } catch (e) {
          try {
            db.close();
          } catch {
            /* ignore */
          }
          sqlDb = null;
          throw e;
        }
      }

      async function openSqliteFile(file) {
        if (!file) return;
        try {
          removeChapterProgressBar();
          el.main.innerHTML = '<div class="empty glass">Đang mở SQLite trong trình duyệt…</div>';
          el.nav.innerHTML = "";
          const buf = await file.arrayBuffer();
          await openSqliteFromBuffer(buf, file.name);
        } catch (e) {
          showMainError(e.message || String(e));
        }
      }

      /**
       * Tải .sqlite qua HTTP (GitHub Pages / host tĩnh). Đường dẫn tương đối so với URL trang.
       */
      async function openSqliteFromRemotePath(relPath) {
        removeChapterProgressBar();
        el.main.innerHTML = '<div class="empty glass">Đang tải file SQLite…</div>';
        el.nav.innerHTML = "";
        const resolved = new URL(relPath, location.href).href;
        const res = await fetch(resolved, { cache: "no-store" });
        if (!res.ok) {
          throw new Error(
            "HTTP " +
              res.status +
              " — không tải được " +
              relPath +
              ". File phải nằm trên cùng site (cùng origin), ví dụ commit vào docs/ hoặc nhánh gh-pages."
          );
        }
        const buf = await res.arrayBuffer();
        const short = relPath.replace(/^.*\//, "") || "remote.sqlite";
        await openSqliteFromBuffer(buf, short);
      }

      let readerChromeBound = false;

      function bindReaderChrome() {
        if (readerChromeBound) return;
        readerChromeBound = true;

        const pick = document.getElementById("sqliteFilePick");
        if (pick) {
          pick.addEventListener("change", function (ev) {
            const f = ev.target.files && ev.target.files[0];
            if (f) void openSqliteFile(f);
            pick.value = "";
          });
        }

        const drop = el.main;
        ["dragenter", "dragover"].forEach((evt) => {
          drop.addEventListener(evt, function (e) {
            e.preventDefault();
            e.stopPropagation();
            drop.classList.add("sqlite-drag-hover");
          });
        });
        ["dragleave", "drop"].forEach((evt) => {
          drop.addEventListener(evt, function (e) {
            e.preventDefault();
            e.stopPropagation();
            drop.classList.remove("sqlite-drag-hover");
          });
        });
        drop.addEventListener("drop", function (e) {
          const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
          if (f && /\.(sqlite|db)$/i.test(f.name)) void openSqliteFile(f);
        });

        const btn = document.getElementById("sqliteFileBtn");
        if (btn && pick) {
          btn.addEventListener("click", function () {
            pick.click();
          });
        }
      }

      function showPlaceholderHelp() {
        removeChapterProgressBar();
        el.main.innerHTML = "";
        el.main.appendChild(el.placeholder);
        el.placeholder.innerHTML =
          "Chọn file <code>series/*.sqlite</code> hoặc kéo thả vào vùng đọc. " +
          "<strong>GitHub Pages:</strong> commit file <code>.sqlite</code> vào repo (vd. <code>docs/gh-pages/series.sqlite</code>), " +
          "rồi mở <code>?db=gh-pages/series.sqlite&amp;c=1</code> — đường dẫn tính từ URL trang hiện tại, cùng origin. " +
          "SQL.js tải WASM từ CDN lần đầu. " +
          '<a href="reader-sqlite.html">Comic Hub · SQLite (API)</a> · <a href="home.html">Comic Hub</a> · <a href="/">Catalog</a> (khi chạy <code>npm run catalog:view</code>)';
        onReaderScrollOrResize();
      }

      bindReaderChrome();

      const paramDb = currentParams().get("db");
      if (paramDb && paramDb.trim()) {
        void openSqliteFromRemotePath(paramDb.trim()).catch(function (e) {
          showMainError(e.message || String(e));
        });
      } else {
        showPlaceholderHelp();
      }
    })();