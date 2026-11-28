import { PaperShards, readURL, readBytes } from "../june-map/papers.js";
import { indexPalette, paperPaletteTopic } from "../june-map/palette.js";
const root = (path) => new URL(path, document.baseURI).href;
const merc = (y) => (Math.asinh(Math.tan((y * Math.PI) / 180)) * 180) / Math.PI;
const cap = (x, a, b) => Math.min(b, Math.max(a, x));
export class Papers {
  constructor() {
    this.parts = new Map();
  }
  async originalShard(sh) {
    if (!this.parts.has(sh.path)) {
      this.parts.set(
        sh.path,
        readBytes(root("data/base/" + sh.path))
          .then((bytes) => new DataView(bytes))
          .catch((error) => {
            this.parts.delete(sh.path);
            throw error;
          }),
      );
      if (this.parts.size > 12)
        this.parts.delete(this.parts.keys().next().value);
    }
    return this.parts.get(sh.path);
  }
  async visible(plane, box) {
    if (plane === 1) {
      this.june ??= readURL(root("data/june-map/manifest.json")).then(
        (m) => new PaperShards(m.papers, m.world, m.categories),
      );
      this.palette ??= readURL(
        root("data/june-map/palettes/regions-v1/legend.json"),
      ).then(indexPalette);
      const [catalog, colors] = await Promise.all([this.june, this.palette]);
      const points = await catalog.inBox(box, 90000);
      for (const p of points)
        p.color = paperPaletteTopic(colors, p)?.color || "#bccbc0";
      return points;
    }
    this.previous ??= readURL(root("data/base/manifest.json"));
    const m = await this.previous,
      side = (m.world[2] - m.world[0]) / 2 ** m.points.tile_zoom;
    const tile = (v) => cap(Math.floor(v), 0, 2 ** m.points.tile_zoom - 1),
      x0 = tile((box[0] - m.world[0]) / side),
      x1 = tile((box[2] - m.world[0]) / side),
      y0 = tile((m.world[3] - box[3]) / side),
      y1 = tile((m.world[3] - box[1]) / side);
    const shards = m.points.shards.filter(
      (s) => s.x >= x0 && s.x <= x1 && s.y >= y0 && s.y <= y1,
    );
    const result = [];
    for (const sh of shards) {
      const v = await this.originalShard(sh);
      for (let o = 0; o < v.byteLength; o += m.points.record_bytes) {
        const x = v.getFloat64(o + 4, true);
        if (x < box[0] || x > box[2]) continue;
        const y = merc(v.getFloat64(o + 12, true));
        if (y < box[1] || y > box[3]) continue;
        const color =
          "#" +
          v
            .getUint32(o + 20, false)
            .toString(16)
            .padStart(8, "0")
            .slice(0, 6);
        result.push({ x, y, row: v.getUint32(o, true), color });
      }
    }
    return result;
  }
  async near(plane, x, y, radius) {
    const points = await this.visible(plane, [
      x - radius,
      y - radius,
      x + radius,
      y + radius,
    ]);
    let best = null,
      dist = radius;
    for (const p of points) {
      const d = Math.hypot(x - p.x, y - p.y);
      if (d < dist) {
        best = p;
        dist = d;
      }
    }
    if (!best || plane) return best;
    const m = await this.previous,
      n = m.paper_metadata.rows_per_shard,
      part = Math.floor(best.row / n);
    const rows = await readURL(
      root("data/base/" + m.paper_metadata.template.replace("{part}", part)),
    );
    const [id, title, category] = rows[best.row % n];
    return { ...best, id, title, category };
  }
  async region(plane, tag) {
    if (plane) {
      const details = await readURL(root("data/june-map/" + tag[1]));
      const r = details[tag[0]];
      return {
        label: r.label,
        count: r.count,
        samples: r.samples,
        summary:
          r.metadataStatus === "unique" ? r.metadata[0]?.summaries : null,
      };
    }
    this.regions ??= readURL(root("data/base/labels.json.gz")).then(
      (rows) => new Map(rows.map((r) => [r.id, r])),
    );
    const r = (await this.regions).get(tag[0]);
    return {
      label: r.label,
      count: r.member_count,
      samples: r.examples,
      summary: null,
    };
  }
}
