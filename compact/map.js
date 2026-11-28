import { PointTree } from "../point-tree.js";
import { readURL } from "../june-map/papers.js";
import { Papers } from "./paper.js";
const cap = (x, a, b) => Math.min(b, Math.max(a, x));
const fmt = (n) => n.toLocaleString("en-US");
export class Sky {
  constructor(index, rows, colors, events) {
    this.index = index;
    this.rows = rows;
    this.colors = colors;
    this.events = events;
    this.view = document.querySelector("#viewport");
    this.canvas = document.querySelector("#map");
    this.ctx = this.canvas.getContext("2d", { alpha: false });
    this.tip = document.querySelector("#map-tip");
    this.images = new Map();
    this.labels = new Map();
    this.papers = new Papers();
    this.regionHits = [];
    this.paperBuffer = null;
    this.pointers = new Map();
    this.filter = null;
    this.selected = null;
    this.plane = 0;
    this.zoom = 1;
    this.layers = { lean: true, paper: true, region: true };
    this.hits = [];
    this.viewVersion = 0;
    const sets = new Map();
    rows.forEach((r, i) => {
      if (!sets.has(r[6])) sets.set(r[6], []);
      sets.get(r[6]).push(i);
    });
    this.sets = sets;
    this.axes = [0, 1].map((p) => [
      Float64Array.from(rows, (r) => r[7 + p * 2]),
      Float64Array.from(rows, (r) => r[8 + p * 2]),
    ]);
    this.rebuild();
    this.reset();
    this.size();
    this.bind();
    this.observer = new ResizeObserver(() => this.size());
    this.observer.observe(this.view);
  }
  rebuild() {
    this.trees = this.axes.map(([x, y]) =>
      [...this.sets].map(([anchor, ids]) => [
        anchor,
        new PointTree(
          x,
          y,
          (i) => this.filter == null || this.rows[i][5] === this.filter,
          ids,
        ),
      ]),
    );
  }
  size() {
    this.w = this.view.clientWidth || 1;
    this.h = this.view.clientHeight || 1;
    this.dpr = Math.min(devicePixelRatio || 1, 3);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.changed();
  }
  get spec() {
    return this.index.maps[this.plane];
  }
  get unit() {
    const b = this.spec.world;
    return (
      Math.min(this.w / (b[2] - b[0]), this.h / (b[3] - b[1])) *
      0.96 *
      this.zoom
    );
  }
  screen(x, y) {
    return [
      (x - this.cx) * this.unit + this.w / 2,
      (this.cy - y) * this.unit + this.h / 2,
    ];
  }
  world(s, t) {
    return [
      this.cx + (s - this.w / 2) / this.unit,
      this.cy - (t - this.h / 2) / this.unit,
    ];
  }
  xy(i) {
    return this.axes[this.plane].map((axis) => axis[i]);
  }
  reset() {
    const b = this.spec.world;
    this.cx = (b[0] + b[2]) / 2;
    this.cy = (b[1] + b[3]) / 2;
    this.zoom = this.plane ? 1 : 1.45;
    this.changed();
  }
  setPlane(p, preserve = true) {
    if (p === this.plane) return;
    const old = this.plane;
    let anchor = null;
    if (preserve && this.zoom > 2) {
      let d = Infinity;
      for (const a of Object.values(this.index.anchors)) {
        const [x, y] = a.xy[old],
          dd = Math.hypot(x - this.cx, y - this.cy);
        if (dd < d) {
          anchor = a;
          d = dd;
        }
      }
    }
    const z = this.zoom;
    this.plane = p;
    this.reset();
    if (this.selected != null && preserve) {
      [this.cx, this.cy] = this.xy(this.selected);
      this.zoom = z;
    } else if (anchor) {
      [this.cx, this.cy] = anchor.xy[p];
      this.zoom = z;
    }
    this.changed();
  }
  setChapter(ch) {
    this.filter = ch;
    this.rebuild();
    this.changed();
  }
  focusRow(i) {
    this.selected = i;
    [this.cx, this.cy] = this.xy(i);
    this.zoom = Math.max(this.zoom, 17);
    this.changed();
  }
  focusAnchor(a) {
    [this.cx, this.cy] = this.index.anchors[a].xy[this.plane];
    this.zoom = Math.max(18, this.zoom * 1.8);
    this.changed();
  }
  zoomAt(factor, s = this.w / 2, t = this.h / 2) {
    const [x, y] = this.world(s, t);
    this.zoom = cap(this.zoom * factor, 0.65, 180000);
    const [xx, yy] = this.world(s, t);
    this.cx += x - xx;
    this.cy += y - yy;
    this.changed();
  }
  schedulePapers() {
    clearTimeout(this.paperTimer);
    this.paperBuffer = null;
    if (!this.layers.paper || !this.w || this.zoom < 42) return;
    const version = this.viewVersion,
      [left, top] = this.world(0, 0),
      [right, bottom] = this.world(this.w, this.h);
    this.paperTimer = setTimeout(async () => {
      try {
        const points = await this.papers.visible(this.plane, [
          left,
          bottom,
          right,
          top,
        ]);
        if (version === this.viewVersion && this.layers.paper) {
          this.paperBuffer = points;
          this.redraw();
        }
      } catch {
        /* Raster tiles remain available when a paper shard fails. */
      }
    }, 180);
  }
  changed() {
    this.viewVersion++;
    this.schedulePapers();
    if (this.tip) this.tip.hidden = true;
    this.redraw();
  }
  redraw() {
    if (!this.frame)
      this.frame = requestAnimationFrame(() => {
        this.frame = null;
        this.draw();
      });
  }
  image(z, x, y) {
    const url = this.spec.tiles
      .replace("{z}", z)
      .replace("{x}", x)
      .replace("{y}", y);
    let im = this.images.get(url);
    if (!im) {
      im = new Image();
      this.images.set(url, im);
      im.onload = () => this.redraw();
      im.src = url;
      if (this.images.size > 180)
        this.images.delete(this.images.keys().next().value);
    }
    return im;
  }
  tiles() {
    const b = this.spec.world,
      side = (b[2] - b[0]) * this.unit,
      [left, top] = this.screen(b[0], b[3]);
    const z = cap(
        Math.round(Math.log2(side / this.spec.tileSize)),
        0,
        this.spec.maxZoom,
      ),
      n = 2 ** z,
      w = side / n;
    this.image(0, 0, 0);
    for (
      let y = cap(Math.floor(-top / w), 0, n - 1);
      y <= cap(Math.floor((this.h - top) / w), 0, n - 1);
      y++
    )
      for (
        let x = cap(Math.floor(-left / w), 0, n - 1);
        x <= cap(Math.floor((this.w - left) / w), 0, n - 1);
        x++
      ) {
        let im = this.image(z, x, y),
          f = 1;
        for (let k = z - 1; !(im.complete && im.naturalWidth) && k >= 0; k--) {
          f *= 2;
          im = this.image(k, Math.floor(x / f), Math.floor(y / f));
        }
        if (!im.naturalWidth) continue;
        const s = im.naturalWidth / f,
          align = (v) => Math.round(v * this.dpr) / this.dpr;
        const dx = align(left + x * w),
          dy = align(top + y * w);
        this.ctx.drawImage(
          im,
          (x % f) * s,
          (y % f) * s,
          s,
          s,
          dx,
          dy,
          align(left + (x + 1) * w) - dx,
          align(top + (y + 1) * w) - dy,
        );
      }
  }
  regionLabels() {
    const depth = cap(
        Math.floor(Math.log2(Math.max(1, this.zoom)) * 0.85),
        0,
        this.spec.levels - 1,
      ),
      key = this.spec.key + "-" + depth;
    let entries = this.labels.get(key);
    if (!entries) {
      this.labels.set(key, []);
      readURL(
        new URL(`compact/data/labels-${key}.json.gz`, document.baseURI).href,
      )
        .then((rows) => {
          this.labels.set(key, rows);
          this.redraw();
        })
        .catch(() => this.labels.delete(key));
      return;
    }
    const ctx = this.ctx,
      seen = [];
    ctx.font = "500 " + (this.w < 480 ? 10 : 12) + "px system-ui";
    ctx.textAlign = "center";
    ctx.lineJoin = "round";
    for (const [name, x, y, ...tag] of entries) {
      const [sx, sy] = this.screen(x, y);
      if (sx < 20 || sy < 20 || sy > this.h - 15 || sx > this.w - 20) continue;
      const parts = name.split(" "),
        lines = [""];
      for (const word of parts) {
        if (lines.at(-1).length + word.length > 22 && lines.length < 2)
          lines.push("");
        lines[lines.length - 1] += (lines.at(-1) ? " " : "") + word;
      }
      if (lines[lines.length - 1].length > 34)
        lines[lines.length - 1] = lines.at(-1).slice(0, 31) + "…";
      const width = Math.max(...lines.map((v) => ctx.measureText(v).width)),
        r = [
          sx - width / 2 - 5,
          sy - 13,
          sx + width / 2 + 5,
          sy + 14 * lines.length,
        ];
      if (
        seen.some(
          (b) => b[0] < r[2] && b[2] > r[0] && b[1] < r[3] && b[3] > r[1],
        )
      )
        continue;
      seen.push(r);
      this.regionHits.push({ bounds: r, name, tag });
      ctx.lineWidth = 3;
      ctx.strokeStyle = "#122125da";
      ctx.fillStyle = "#dae6dd";
      lines.forEach((s, k) => {
        ctx.strokeText(s, sx, sy + k * 14);
        ctx.fillText(s, sx, sy + k * 14);
      });
    }
  }
  dot(x, y, r, color, selected = false) {
    const c = this.ctx;
    c.beginPath();
    c.arc(x, y, r, 0, 2 * Math.PI);
    c.fillStyle = color;
    c.fill();
    c.strokeStyle = "#132523";
    c.lineWidth = 1.25;
    c.stroke();
    if (selected) {
      c.beginPath();
      c.arc(x, y, r + 3, 0, Math.PI * 2);
      c.strokeStyle = "#fff";
      c.lineWidth = 2;
      c.stroke();
    }
  }
  chapterSplit(counts) {
    const chapters = this.index.chapters;
    const parts = chapters.map((chapter, i) => ({ chapter, count: counts[i] }))
      .filter(part => part.count > 0)
      .sort((a, b) => b.count - a.count)
      .map(({ chapter, count }) => `${fmt(count)} in Chapter ${chapter.numeral}`);
    parts.push(`${fmt(counts[chapters.length])} background`);
    return parts.join(", ");
  }
  draw() {
    if (!this.w) return;
    const c = this.ctx;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.fillStyle = "#101b21";
    c.fillRect(0, 0, this.w, this.h);
    if (this.layers.paper) {
      c.save();
      c.globalAlpha = this.layers.lean ? 0.45 : 1;
      if (this.paperBuffer?.length) {
        const size = Math.min(3.4, 1.4 + Math.log2(this.zoom / 42 + 1) * 0.22);
        const paths = new Map();
        for (const p of this.paperBuffer) {
          const [x, y] = this.screen(p.x, p.y);
          let path = paths.get(p.color);
          if (!path) {
            path = new Path2D();
            paths.set(p.color, path);
          }
          path.moveTo(x + size, y);
          path.arc(x, y, size, 0, Math.PI * 2);
        }
        for (const [color, path] of paths) {
          c.fillStyle = color;
          c.fill(path);
        }
      } else this.tiles();
      if (this.layers.lean) {
        c.globalCompositeOperation = "saturation";
        c.globalAlpha = 0.32;
        c.fillStyle = "#808080";
        c.fillRect(0, 0, this.w, this.h);
      }
      c.restore();
    }
    this.regionHits = [];
    this.view.dataset.paperPoints = String(this.paperBuffer?.length || 0);
    if (this.layers.region) this.regionLabels();
    this.hits = [];
    if (this.layers.lean) {
      const [left, top] = this.world(0, 0),
        [right, bottom] = this.world(this.w, this.h),
        bounds = [left, bottom, right, top];
      for (const [anchor, tree] of this.trees[this.plane])
        tree.visible(
          bounds,
          this.unit,
          this.zoom < 4 ? 28 : 14,
          (cell, members) => {
            const i = cell.anchor,
              [x, y] = this.screen(...this.xy(i));
            if (x < -11 || x > this.w + 11 || y < -11 || y > this.h + 11)
              return;
            const background = this.index.chapters.length;
            const counts = new Uint32Array(background + 1);
            for (const j of members) counts[this.rows[j][5]]++;
            let ch = background;
            for (let k = 0; k < background; k++) {
              if (counts[k] && (ch === background || counts[k] > counts[ch])) ch = k;
            }
            const n = members.length,
              r =
                n === 1
                  ? ch === background
                    ? 3.3
                    : 4.4
                  : Math.min(9, 4.2 + Math.log2(n) * 0.46);
            this.dot(x, y, r, this.colors[ch]);
            this.hits.push({ x, y, r, ch, i, anchor, ids: members, n, counts });
          },
        );
      if (
        this.selected != null &&
        (this.filter == null || this.rows[this.selected][5] === this.filter)
      ) {
        const i = this.selected,
          [x, y] = this.screen(...this.xy(i)),
          ch = this.rows[i][5];
        this.dot(x, y, ch === 8 ? 4 : 5, this.colors[ch], true);
        this.hits.push({
          x,
          y,
          r: 7,
          ch,
          i,
          anchor: this.rows[i][6],
          n: 1,
          ids: [i],
        });
      }
    }
    this.view.dataset.markers = String(this.hits.length);
    this.view.dataset.geometry = this.spec.key;
    document.querySelector("#scale").textContent =
      this.zoom.toLocaleString("en-US", { maximumFractionDigits: 1 }) + "×";
  }
  hit(x, y, nearest = false) {
    let best = null,
      dist = Infinity;
    for (let k = this.hits.length - 1; k >= 0; k--) {
      const h = this.hits[k],
        d = Math.hypot(h.x - x, h.y - y);
      if (d < dist && (nearest || d < h.r + 5)) {
        best = h;
        dist = d;
      }
    }
    return best;
  }
  async choose(x, y, nearest = false) {
    const h = this.hit(x, y, nearest);
    if (h) {
      if (h.n === 1 || nearest) this.events.select(h.i);
      else this.events.group(h);
      return;
    }
    const label = this.regionHits.find(
      ({ bounds: [l, t, r, b] }) => l <= x && x <= r && t <= y && y <= b,
    );
    if (label) {
      const v = this.viewVersion;
      try {
        const region = await this.papers.region(this.plane, label.tag);
        if (v === this.viewVersion) this.events.region(region);
      } catch {
        this.events.status("Region details could not be loaded.");
      }
      return;
    }
    if (!this.layers.paper) return;
    const [px, py] = this.world(x, y),
      seq = this.viewVersion;
    if (this.zoom < 4) return;
    try {
      const paper = await this.papers.near(this.plane, px, py, 12 / this.unit);
      if (paper && seq === this.viewVersion) this.events.paper(paper);
    } catch (e) {
      this.events.status("Paper details could not be loaded.");
    }
  }
  bind() {
    const el = this.canvas;
    const pos = (e) => {
      const r = el.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    el.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.zoomAt(Math.exp(-cap(e.deltaY, -160, 160) * 0.003), ...pos(e));
      },
      { passive: false },
    );
    el.addEventListener("dblclick", (e) => {
      this.zoomAt(2, ...pos(e));
    });
    el.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      el.setPointerCapture(e.pointerId);
      this.view.focus({ preventScroll: true });
      const pt = pos(e);
      this.pointers.set(e.pointerId, pt);
      if (this.pointers.size === 1) {
        this.start = pt;
        this.dragged = false;
      } else this.dragged = true;
    });
    el.addEventListener("pointermove", (e) => {
      const p = pos(e),
        old = this.pointers.get(e.pointerId);
      if (!old) {
        const h = this.hit(...p);
        this.tip.hidden = !h;
        if (h) {
          this.tip.textContent =
            h.n === 1
              ? this.events.name(h.i)
              : `${fmt(h.n)} declarations · ${this.chapterSplit(h.counts)} · ${this.index.anchors[h.anchor].topic}`;
          this.tip.style.left =
            cap(p[0] + 12, 3, Math.max(3, this.w - this.tip.offsetWidth - 4)) +
            "px";
          this.tip.style.top =
            cap(p[1] + 12, 3, this.h - this.tip.offsetHeight - 3) + "px";
        }
        return;
      }
      const previous = [...this.pointers.values()];
      this.pointers.set(e.pointerId, p);
      if (this.pointers.size === 2) {
        const now = [...this.pointers.values()],
          a = mid(...previous),
          b = mid(...now),
          d = (u, v) => Math.hypot(u[0] - v[0], u[1] - v[1]);
        this.cx -= (b[0] - a[0]) / this.unit;
        this.cy += (b[1] - a[1]) / this.unit;
        this.zoomAt(d(...now) / Math.max(1, d(...previous)), ...b);
      } else {
        if (Math.hypot(p[0] - this.start[0], p[1] - this.start[1]) > 3)
          this.dragged = true;
        if (this.dragged) {
          this.cx -= (p[0] - old[0]) / this.unit;
          this.cy += (p[1] - old[1]) / this.unit;
          this.changed();
        }
      }
    });
    const end = (e, cancel) => {
      if (!this.pointers.has(e.pointerId)) return;
      this.pointers.delete(e.pointerId);
      const p = pos(e);
      if (!cancel && !this.dragged && !this.pointers.size) this.choose(...p);
      if (this.pointers.size === 1) this.start = [...this.pointers.values()][0];
    };
    el.addEventListener("pointerup", (e) => end(e, false));
    el.addEventListener("pointercancel", (e) => end(e, true));
    el.addEventListener("pointerleave", () => (this.tip.hidden = true));
  }
}
