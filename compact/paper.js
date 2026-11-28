import { PaperShards, readURL, readBytes } from "../june-map/papers.js";
const root = (path) => new URL(path, document.baseURI).href;
const merc = (y) => (Math.asinh(Math.tan((y * Math.PI) / 180)) * 180) / Math.PI;
const cap = (x, a, b) => Math.min(b, Math.max(a, x));
// Shards load only after a reader inspects the papers in a small neighbourhood.
export class Papers {
  constructor() {
    this.parts = new Map();
  }
  async near(plane, x, y, radius) {
    if (plane === 1) {
      this.june ??= readURL(root("data/june-map/manifest.json")).then(
        (m) => new PaperShards(m.papers, m.world, m.categories),
      );
      const catalog = await this.june;
      return this.nearest(
        await catalog.inBox(
          [x - radius, y - radius, x + radius, y + radius],
          80000,
        ),
        x,
        y,
        radius,
      );
    }
    this.previous ??= readURL(root("data/base/manifest.json"));
    const m = await this.previous;
    const side = (m.world[2] - m.world[0]) / 2 ** m.points.tile_zoom,
      tile = (v) => cap(Math.floor(v), 0, 2 ** m.points.tile_zoom - 1);
    const x0 = tile((x - radius - m.world[0]) / side),
      x1 = tile((x + radius - m.world[0]) / side),
      y0 = tile((m.world[3] - y - radius) / side),
      y1 = tile((m.world[3] - y + radius) / side);
    let best = null,
      dist = radius;
    for (const sh of m.points.shards.filter(
      (s) => s.x >= x0 && s.x <= x1 && s.y >= y0 && s.y <= y1,
    )) {
      if (!this.parts.has(sh.path)) {
        this.parts.set(
          sh.path,
          readBytes(root("data/base/" + sh.path))
            .then((bytes) => new DataView(bytes))
            .catch((e) => {
              this.parts.delete(sh.path);
              throw e;
            }),
        );
        if (this.parts.size > 12)
          this.parts.delete(this.parts.keys().next().value);
      }
      const v = await this.parts.get(sh.path);
      for (let o = 0; o < v.byteLength; o += m.points.record_bytes) {
        const px = v.getFloat64(o + 4, true);
        if (Math.abs(px - x) > dist) continue;
        const py = merc(v.getFloat64(o + 12, true)),
          d = Math.hypot(px - x, py - y);
        if (d < dist) {
          dist = d;
          best = { row: v.getUint32(o, true), x: px, y: py };
        }
      }
    }
    if (!best) return null;
    const n = m.paper_metadata.rows_per_shard,
      part = Math.floor(best.row / n);
    const rows = await readURL(
      root("data/base/" + m.paper_metadata.template.replace("{part}", part)),
    );
    const [id, title, category] = rows[best.row % n];
    return { ...best, id, title, category };
  }
  nearest(rows, x, y, radius) {
    let best = null,
      dist = radius;
    for (const p of rows) {
      const d = Math.hypot(x - p.x, y - p.y);
      if (d < dist) {
        best = p;
        dist = d;
      }
    }
    return best;
  }
}
