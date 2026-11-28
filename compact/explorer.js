import { Sky } from "./map.js";
import { readURL, paperURL } from "../june-map/papers.js";
const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)];
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const local = (path) => new URL(path, document.baseURI).href;
const link = (u, t) => `<a href="${esc(u)}">${esc(t)}</a>`;
const fmt = (n) => n.toLocaleString("en-US");
const seq = new Map();
const cached = (n, f) => {
  if (!seq.has(n))
    seq.set(
      n,
      f().catch((e) => {
        seq.delete(n);
        throw e;
      }),
    );
  return seq.get(n);
};
function divider() {
  const space = $("#workspace"),
    bar = $("#divider"),
    key = "compact-explorer-map-width";
  let fraction = 0.66;
  try {
    const saved = Number(localStorage.getItem(key));
    if (saved > 0.2 && saved < 1) fraction = saved;
  } catch {}
  function apply(value, save = false) {
    if (matchMedia("(max-width:759px)").matches) return;
    const w = space.clientWidth,
      gap = bar.offsetWidth,
      min = Math.ceil(w * 0.35),
      max = Math.max(min, w - gap - 300),
      pixels = Math.max(min, Math.min(max, Math.round(value * w)));
    fraction = pixels / w;
    space.style.setProperty("--map-width", pixels + "px");
    bar.setAttribute("aria-valuenow", Math.round(fraction * 100));
    bar.setAttribute("aria-valuemin", Math.round((min / w) * 100));
    bar.setAttribute("aria-valuemax", Math.round((max / w) * 100));
    bar.setAttribute("aria-valuetext", `${pixels} pixels of map`);
    if (save)
      try {
        localStorage.setItem(key, String(fraction));
      } catch {}
  }
  const reset = () => apply(0.66, true);
  bar.addEventListener("dblclick", reset);
  bar.addEventListener("keydown", (e) => {
    const actions = {
      ArrowLeft: fraction - 24 / space.clientWidth,
      ArrowRight: fraction + 24 / space.clientWidth,
      Home: 0,
      End: 1,
      Enter: 0.66,
    };
    if (e.key in actions) {
      e.preventDefault();
      e.stopPropagation();
      apply(actions[e.key], true);
    }
  });
  bar.addEventListener("pointerdown", (e) => {
    if (e.button === 0) {
      bar.setPointerCapture(e.pointerId);
      bar.focus();
    }
  });
  bar.addEventListener("pointermove", (e) => {
    if (bar.hasPointerCapture(e.pointerId))
      apply(
        (e.clientX - space.getBoundingClientRect().left) / space.clientWidth,
        true,
      );
  });
  new ResizeObserver(() => apply(fraction)).observe(space);
}
async function start() {
  divider();
  const overview = $("#panel").innerHTML;
  const panel = $("#panel"),
    input = $("#search"),
    reader = $("#reader");
  const small = () => matchMedia("(max-width:759px)").matches;
  if (small()) $("#legend").open = false;
  const [ix, rows, release] = await Promise.all(
    [
      "compact/data/index.json",
      "compact/data/points.json.gz",
      "compact/release.json",
    ].map((path) => readURL(local(path))),
  );
  const base = ix.browse,
    pin = ix.artifact.commit,
    colors = release.colors;
  const stamp = $(".panel-section .buildstamp").outerHTML;
  const id = (i) => {
    const r = rows[i];
    return `${ix.modules[r[0]]}:${r[1]}:${r[2]}`;
  };
  const indexBy = new Map(rows.map((_, i) => [id(i), i]));
  const name = (i) => rows[i][3] || "Anonymous " + ix.kinds[rows[i][4]];
  const swatch = (ch) =>
    `<i class="swatch" style="--swatch:${colors[ch]}" aria-hidden="true"></i>`;
  const section = (head, html) =>
    `<section class="panel-section">${head ? `<h2>${esc(head)}</h2>` : ""}${html}${stamp}</section>`;
  const back =
    '<button class="back" data-action="overview">← Overview</button>';
  const status = (text) => {
    $("#status").textContent = text;
  };
  const rowButton = (i) =>
    `<button class="result" data-select="${i}">${swatch(rows[i][5])}<span>${esc(name(i))}</span></button>`;
  const list = (links) =>
    `<ul class="card-list">${links.map((l) => `<li>${l}</li>`).join("")}</ul>`;
  let selected = null,
    chapter = null,
    view = "overview",
    token = 0,
    pageSize = 32,
    routeToken = 0;
  const sky = new Sky(ix, rows, colors, {
    select: (i) => select(i),
    group: showGroup,
    paper: showPaper,
    region: showRegion,
    status,
    name,
  });
  function scrollPanel(fromMap = false) {
    if (small()) {
      if (fromMap) reader.scrollIntoView({ block: "start" });
    } else reader.scrollTop = 0;
  }
  function clearSearch() {
    input.value = "";
    pageSize = 32;
  }
  function overviewView() {
    delete panel.dataset.id;
    token++;
    view = "overview";
    selected = null;
    sky.selected = null;
    sky.redraw();
    clearSearch();
    panel.innerHTML = overview;
    scrollPanel();
  }
  function address(mode = "pushState") {
    const u = new URL(location.href);
    u.search = "";
    if (sky.plane) u.searchParams.set("map", "june");
    u.hash = selected == null ? "" : "decl=" + encodeURIComponent(id(selected));
    if (u.href !== location.href) history[mode](null, "", u);
  }
  function select(i, update = true, follow = true) {
    if (!Number.isInteger(i) || !rows[i]) return;
    clearSearch();
    if (chapter !== null && chapter !== rows[i][5]) filter(null);
    selected = i;
    view = "declaration";
    if (!sky.layers.lean) {
      sky.layers.lean = true;
      $("#lean-layer").checked = true;
    }
    sky.focusRow(i);
    if (update) address();
    showCard(i, follow);
  }
  async function showCard(i, follow) {
    const task = ++token,
      r = rows[i],
      title = name(i),
      module = ix.modules[r[0]],
      kind = ix.kinds[r[4]];
    const head = `${back}<h1 class="decl-title">${esc(title)}</h1><div class="meta">${esc(kind)} · ${esc(module)}:${r[1]}</div>`;
    panel.innerHTML = section("", head);
    scrollPanel(follow);
    const page = Math.floor(i / ix.stride);
    try {
      const d = (
        await cached("card" + page, () =>
          readURL(local(`compact/data/cards/${page}.json.gz`)),
        )
      )[i % ix.stride];
      if (task !== token) return;
      const [src, unit, proof, notes, basis, refs, first, last, placement] = d,
        ch = ix.chapters[r[5]],
        uncatalogued = i >= ix.counts.directory;
      let info = "";
      const refLink = (path, text) => link(new URL(path, base).href, text);
      if (ch)
        info += list([
          `${swatch(r[5])}${refLink(ch.href, "Chapter " + ch.numeral + " · " + ch.title)}`,
        ]);
      if (notes.length)
        info += list(
          notes.map((n) =>
            refLink(n.href, `${n.title} · ${n.label} · p. ${n.page}`),
          ),
        );
      else if (uncatalogued)
        info +=
          "<p>This paired alias command is omitted from the write-up index.</p>";
      else if (unit) info += "<p>Not stated in a note; see its unit.</p>";
      else if (module.startsWith("Lib."))
        info +=
          "<p>Background library (Lib), quoted by reference; not read in the write-up.</p>";
      else
        info +=
          "<p>No reading unit is assigned. See the Lean source below.</p>";
      const more = [];
      if (proof) more.push(refLink(proof, "Read the structured proof"));
      if (unit) more.push(refLink(unit, "Open its reading unit"));
      if (more.length) info += list(more);
      const git =
        "https://github.com/" +
        ix.artifact.repository +
        "/blob/" +
        pin +
        "/grh-compact/src/" +
        module.split(".").map(encodeURIComponent).join("/") +
        ".lean#L" +
        first +
        "-L" +
        last;
      const anchor = ix.anchors[r[6]],
        route = basis.replaceAll("-", " ");
      const anchorText =
        unit || uncatalogued
          ? link("https://arxiv.org/abs/" + anchor.paper, anchor.title)
          : esc(anchor.title);
      let evidence = "";
      if (placement?.neighbour != null) {
        const j = placement.neighbour;
        evidence = `<p class="dim">Position inherited from ${esc(name(j))}, ${esc(id(j))}.</p>`;
        if (unit)
          evidence += `<button class="back" data-select="${j}">Inspect the neighbouring declaration</button>`;
      } else if (placement?.native) {
        evidence =
          '<p class="dim">The previous overlay retains the original declaration coordinates. June Sky uses the shared paper.</p>';
      }
      const context = section(
        "Map placement",
        `<p>${esc(route)}. ${anchorText}</p>${evidence}`,
      );
      let references = "";
      if (unit && refs.length)
        references = section(
          "Source references",
          `<details><summary>${fmt(refs.length)} linked source names</summary><p class="dim">Each name has a unique source candidate in the file or its imports.</p>${refs.map(rowButton).join("")}</details>`,
        );
      panel.innerHTML =
        section("", head) +
        section("In the write-up", info) +
        section(
          "Lean",
          list([
            refLink(src, "Browse the source at line " + r[1]),
            link(
              git,
              "Open Lean source · " +
                pin.slice(0, 7) +
                " · " +
                (first === last
                  ? "line " + first
                  : "lines " + first + "–" + last),
            ),
          ]),
        ) +
        context +
        references;
      panel.dataset.id = id(i);
      status("Opened " + title);
    } catch (e) {
      if (task === token)
        panel.innerHTML = section(
          "",
          head +
            '<p>Declaration links could not be loaded.</p><button data-select="' +
            i +
            '">Try again</button>',
        );
    }
  }
  function filter(ch) {
    chapter = ch;
    sky.setChapter(ch);
    for (const b of $$("[data-ch]"))
      b.setAttribute("aria-pressed", String(Number(b.dataset.ch) === ch));
  }
  function setMap(p, update = true) {
    sky.setPlane(p);
    $("#map-label").textContent = p ? "June Sky" : "Previous overlay";
    for (const b of $$("[data-map]"))
      b.setAttribute(
        "aria-pressed",
        String(b.dataset.map === (p ? "june" : "previous")),
      );
    if (update) address();
  }
  function resultList(title, ids) {
    delete panel.dataset.id;
    panel.innerHTML = section(
      "",
      `${back}<h1>${esc(title)}</h1><p class="dim">${fmt(ids.length)} ${ids.length === 1 ? "declaration" : "declarations"}</p>${ids.slice(0, pageSize).map(rowButton).join("")}${ids.length > pageSize ? '<button class="more" data-action="more">Show more declarations</button>' : ""}`,
    );
  }
  let group;
  function renderGroup() {
    const a = ix.anchors[group.anchor];
    resultList(a.topic, group.ids);
    panel
      .querySelector("h1")
      .insertAdjacentHTML(
        "afterend",
        `<p class="dim">${esc(group.split)}</p><p>${link("https://arxiv.org/abs/" + a.paper, a.title)}</p><button class="back" data-zoom-anchor="${group.anchor}">Zoom to this paper</button>`,
      );
  }
  function showGroup(hit) {
    token++;
    clearSearch();
    selected = null;
    sky.selected = null;
    sky.redraw();
    address();
    view = "group";
    group = { anchor: hit.anchor, ids: Array.from(hit.ids), split: sky.chapterSplit(hit.counts) };
    renderGroup();
    scrollPanel(true);
  }
  function showRegion(r) {
    delete panel.dataset.id;
    token++;
    clearSearch();
    selected = null;
    sky.selected = null;
    sky.redraw();
    address();
    view = "region";
    const papers = (r.samples || []).filter((p) => paperURL(p.id));
    panel.innerHTML =
      section(
        "",
        back +
          `<h1>${esc(r.label)}</h1>${Number.isInteger(r.count) ? `<p class="meta">${fmt(r.count)} papers in this region</p>` : ""}${r.summary ? `<p>${esc(r.summary)}</p>` : ""}`,
      ) +
      (papers.length
        ? section(
            "Papers in this region",
            list(papers.map((p) => link(paperURL(p.id), p.title))),
          )
        : "");
    scrollPanel(true);
  }
  function showPaper(p) {
    delete panel.dataset.id;
    token++;
    clearSearch();
    selected = null;
    sky.selected = null;
    sky.redraw();
    address();
    view = "paper";
    panel.innerHTML = section(
      "",
      back +
        `<h1>${esc(p.title)}</h1><p class="meta">${esc(p.category || "arXiv paper")}</p>${paperURL(p.id) ? link(paperURL(p.id), "Open on arXiv · " + p.id) : ""}`,
    );
    scrollPanel(true);
  }
  function search() {
    const q = input.value.trim().toLocaleLowerCase();
    if (!q) {
      overviewView();
      address();
      return;
    }
    token++;
    view = "search";
    selected = null;
    sky.selected = null;
    sky.redraw();
    address("replaceState");
    const matches = [];
    for (let i = 0; i < rows.length; i++)
      if (
        name(i).toLocaleLowerCase().includes(q) ||
        id(i).toLocaleLowerCase().includes(q)
      )
        matches.push(i);
    resultList("Search results", matches);
    if (!matches.length)
      panel
        .querySelector(".panel-section")
        .insertAdjacentHTML(
          "beforeend",
          "<p>Try a shorter fragment of the Lean name.</p>",
        );
    status(matches.length + " matches");
  }
  input.addEventListener("input", () => {
    pageSize = 32;
    search();
  });
  panel.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.select != null) select(Number(b.dataset.select));
    else if (b.dataset.zoomAnchor != null) {
      sky.focusAnchor(Number(b.dataset.zoomAnchor));
      if (small()) sky.view.scrollIntoView();
    } else if (b.dataset.action === "overview") {
      overviewView();
      address();
    } else if (b.dataset.action === "more") {
      pageSize += 50;
      if (view === "search") search();
      else if (view === "group") renderGroup();
    }
  });
  for (const b of $$("[data-map]"))
    b.onclick = () => setMap(Number(b.dataset.map === "june"));
  for (const b of $$("[data-ch]"))
    b.onclick = () => {
      const i = Number(b.dataset.ch);
      filter(chapter === i ? null : i);
      if (
        selected != null &&
        chapter != null &&
        rows[selected][5] !== chapter
      ) {
        overviewView();
        address();
      }
      status(
        chapter == null
          ? "All chapters visible"
          : b.textContent + " highlighted",
      );
    };
  for (const k of ["lean", "paper", "region"])
    $("#" + k + "-layer").onchange = (e) => {
      sky.layers[k] = e.target.checked;
      sky.changed();
    };
  $("#zoom-in").onclick = () => sky.zoomAt(1.7);
  $("#zoom-out").onclick = () => sky.zoomAt(1 / 1.7);
  $("#fit").onclick = () => sky.reset();
  async function fullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await $("#workspace").requestFullscreen();
    } catch {
      status("Full screen is unavailable in this browser.");
    }
  }
  $("#fullscreen").onclick = fullscreen;
  document.addEventListener("fullscreenchange", () =>
    $("#fullscreen").setAttribute(
      "aria-label",
      document.fullscreenElement ? "Exit full screen" : "Full screen",
    ),
  );
  document.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
    if (["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName)) {
      if (e.key === "Escape") {
        input.blur();
        overviewView();
        address();
      }
      return;
    }
    const ops = {
      "/": () => {
        input.focus();
        input.select();
      },
      "+": () => sky.zoomAt(1.7),
      "=": () => sky.zoomAt(1.7),
      "-": () => sky.zoomAt(1 / 1.7),
      "−": () => sky.zoomAt(1 / 1.7),
      Home: () => sky.reset(),
      f: fullscreen,
      d: () => sky.choose(sky.w / 2, sky.h / 2, true),
    };
    const action = ops[e.key] || ops[e.key.toLowerCase()];
    if (action) {
      e.preventDefault();
      action();
    }
  });
  async function route() {
    const serial = ++routeToken;
    const u = new URL(location.href),
      h = new URLSearchParams(u.hash.slice(1));
    const snap = u.searchParams.get("snapshot"),
      edition = u.searchParams.get("edition"),
      known =
        snap &&
        ((snap.length >= 7 && pin.startsWith(snap)) ||
          snap === "sernau-compact-" + pin.slice(0, 12));
    const prior =
      (snap !== null && !known) ||
      (edition && edition !== "grh-compact") ||
      h.has("theorem") ||
      ["chapter", "component", "constant", "subject", "bundle"].some((k) =>
        h.has(k),
      ) ||
      u.hash === "#statement";
    $("#legacy-notice").hidden = !prior;
    setMap(Number(u.searchParams.get("map") === "june"), false);
    let i = prior ? undefined : indexBy.get(h.get("decl"));
    if (!prior && i === undefined && h.has("written")) {
      const legacy = await cached("legacy", () =>
        readURL(local("compact/data/legacy.json.gz")),
      );
      if (serial !== routeToken) return;
      i = legacy[h.get("written")];
      if (i === undefined) $("#legacy-notice").hidden = false;
    }
    if (i !== undefined) select(i, false, false);
    else {
      overviewView();
      sky.reset();
      if (!prior && h.has("decl"))
        status("Declaration not found in this edition.");
    }
    if (!prior && known) address("replaceState");
  }
  window.addEventListener("popstate", route);
  window.addEventListener("hashchange", route);
  await route();
  document.documentElement.dataset.ready = "true";
}
start().catch((e) => {
  console.error(e);
  $("#status").className = "";
  $("#status").textContent =
    "Map data could not be loaded. Reload the page to retry.";
});
