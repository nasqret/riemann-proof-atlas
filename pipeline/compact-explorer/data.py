"""Build a pinned declaration layer shared by two paper maps. All inputs are local."""

import argparse
import collections
import gzip
import hashlib
import json
import math
import re
import struct
from pathlib import Path


def read(path):
    return json.loads(
        gzip.decompress(path.read_bytes())
        if path.suffix == ".gz"
        else path.read_bytes()
    )


def write(path, value):
    data = json.dumps(
        value, ensure_ascii=False, separators=(",", ":"), allow_nan=False
    ).encode()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(
        gzip.compress(data, compresslevel=9, mtime=0)
        if path.suffix == ".gz"
        else data + b"\n"
    )


def native_positions(data, history):
    index = read(data / "lean/index.json")
    small = gzip.decompress((data / "context/points.bin.gz").read_bytes())
    context = {
        r: [x, y]
        for r, x, y in (
            struct.unpack_from("<Iff", small, offset)
            for offset in range(0, len(small), 24)
        )
    }
    positions = {}
    for _, old, row, theorem in history:
        if row is None:
            continue
        if theorem is None:
            if row in context:
                positions[old] = context[row]
            continue
        part, local = divmod(theorem, index["pointStride"])
        payload = gzip.decompress(
            (data / "lean" / index["pointFiles"][part]).read_bytes()
        )
        xy = struct.unpack_from("<ff", payload, local * index["pointBytes"])
        if all(map(math.isfinite, xy)):
            positions[old] = xy
    return positions


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ["site", "index", "census", "source", "report"]:
        parser.add_argument("--" + name, required=True, type=Path)
    parser.add_argument("--writeup-release", type=Path, help="Published write-up edition, commit and index SHA-256")
    args = parser.parse_args()
    data = args.site / "data"
    ext = data / "time-map/external"
    out = args.site / "compact/data"
    index_bytes = args.index.read_bytes()
    index_hash = hashlib.sha256(index_bytes).hexdigest()
    writeup = read(args.writeup_release) if args.writeup_release else None
    if writeup is not None:
        if (writeup.get("indexSHA256") != index_hash
                or not re.fullmatch(r"[0-9a-f]{40}", writeup.get("commit", ""))
                or type(writeup.get("edition")) is not int or writeup["edition"] < 1):
            parser.error("The declaration index or edition does not match the write-up release")
    d1 = json.loads(gzip.decompress(index_bytes) if args.index.suffix == ".gz" else index_bytes)
    source_index = read(ext / "index.json")
    census = read(args.census)
    snap = next(
        v
        for v in source_index["snapshots"]
        if v["edition"] == d1["artifact"]["edition"]
    )
    edition = ext / snap["edition"]
    pin = snap["sourcePin"]
    assert pin == d1["artifact"]["commit"] == census["artifact"]["commit"]
    ds = d1["declarations"]
    rows = {v["id"]: dict(v) for v in ds}
    census_by = {r["id"]: r for m in census["modules"] for r in m["declarations"]}
    assert rows.keys() == census_by.keys() and len(rows) == len(ds)
    modules = read(edition / "modules.json.gz")
    groups = read(ext / "groups.json.gz")
    anchors = source_index["anchors"]
    titles = {r["id"]: r for r in read(data / "june-map/lean-regions.json")["regions"]}
    files = {}
    for m in census["modules"]:
        content = (args.source / (m["module"].replace(".", "/") + ".lean")).read_bytes()
        assert hashlib.sha256(content).hexdigest() == m["file_sha256"]
        files[m["module"]] = content.decode().splitlines()
    cards = [
        r
        for f in sorted(
            (edition / "cards").glob("*.gz"), key=lambda p: int(p.name.split(".")[0])
        )
        for r in read(f)
    ]
    atlas_ids = []
    atlas_to_row = {}
    by_line = collections.defaultdict(list)
    rows_by_module = collections.defaultdict(list)
    why = {}
    different = []
    for id, r in rows.items():
        by_line[r["module"], r["line"]].append(id)
    for i, c in enumerate(cards):
        mod = modules[c[2]][:-5].replace("/", ".")
        id = f"{mod}:{c[7]}:{c[8]}"
        atlas_ids.append(id)
        rows_by_module[mod].append(i)
        if id in rows:
            atlas_to_row[i] = id
            why[i] = "exact selection"
            if c[0] != rows[id]["name"]:
                different.append([id, c[0], rows[id]["name"]])
    seen = set(atlas_to_row.values())
    initial_missing = set(rows) - seen
    for i, id in enumerate(atlas_ids):
        if i in atlas_to_row:
            continue
        c = cards[i]
        mod = id.rsplit(":", 2)[0]
        available = [k for k in by_line[mod, c[7]] if k not in seen]
        line = files[mod][c[7] - 1]
        if len(available) == 1:
            key = available[0]
            k = rows[key]["kind"]
            assert c[1] == k or ("class inductive" in line and c[1] == "class")
            assert c[1] in line
            atlas_to_row[i] = key
            seen.add(key)
            why[i] = "one source command, different selected token"
            continue
        assert not available and c[1] == "alias" and re.search(r"\balias\s+⟨", line), (
            id,
            available,
        )
        rows[id] = {
            "id": id,
            "name": line.strip().partition(" :=")[0],
            "kind": "alias",
            "module": mod,
            "line": c[7],
            "chapter": None,
            "unit": None,
            "unit_page": None,
            "notes": [],
            "proof": None,
            "source": f"src-{mod}.html#L{c[7]}",
        }
        atlas_to_row[i] = id
        why[i] = "atlas-only paired alias command"
    missing = sorted(initial_missing - seen)
    ns = len(cards)
    start = snap["startID"]
    natives = native_positions(data, read(edition / "history.json.gz"))
    anchor_idx = [groups[str(c[9])][2] for c in cards]
    totals = collections.Counter(anchor_idx)
    centers = [
        [
            [a["original"]["x"], a["original"]["projectedY"]],
            [a["june"]["x"], a["june"]["y"]],
        ]
        for a in anchors
    ]
    radii = [
        [
            min(
                cap,
                0.18
                * min(
                    (
                        math.dist(c[k], q[k])
                        for q in centers
                        if math.dist(c[k], q[k]) > 0
                    ),
                    default=math.inf,
                ),
            )
            for k, cap in enumerate((0.14, 0.5))
        ]
        for c in centers
    ]
    ranks = collections.Counter()
    ext_ranks = collections.Counter()
    geom = {}
    meta = {}
    legacy = {}
    more = []

    def coordinates(marker, rank, u):
        angle = 2.399963229728653 * rank + 1.2
        return [
            [
                round(x + radii[marker][k] * u * math.cos(angle), 10),
                round(y + radii[marker][k] * u * math.sin(angle), 10),
            ]
            for k, (x, y) in enumerate(centers[marker])
        ]

    for i, c in enumerate(cards):
        id = atlas_to_row[i]
        a = anchor_idx[i]
        rank = ranks[a]
        ranks[a] += 1
        xy = coordinates(a, rank, 0.62 + 0.36 * math.sqrt((rank + 0.5) / totals[a]))
        if start + i in natives:
            xy[0] = natives[start + i]
        geom[id] = [a, *xy[0], *xy[1]]
        legacy[start + i] = id
        meta[id] = [
            source_index["placementBases"][c[10]],
            list(dict.fromkeys(atlas_to_row[ref[0] - start] for ref in c[17])),
            c[3],
            max(c[3], c[5] - (c[6] == 1 and c[5] > c[3])),
        ]
    for id in missing:
        row = rows[id]
        mod = row["module"]
        line = row["line"]
        i = min(
            rows_by_module[mod], key=lambda i: (abs(cards[i][7] - line), cards[i][7], i)
        )
        a = anchor_idx[i]
        rank = ext_ranks[a]
        ext_ranks[a] += 1
        xy = coordinates(
            a, totals[a] + rank, 0.24 + 0.25 * ((rank * 0.61803398875 + 0.5) % 1)
        )
        geom[id] = [a, *xy[0], *xy[1]]
        bounds = census_by[id]["lines"]
        meta[id] = ["neighbouring command in the same source file", [], *bounds]
        more.append(
            {
                "id": id,
                "sourceLine": files[mod][line - 1],
                "neighbour": atlas_to_row[i],
                "anchor": anchors[a]["arxivId"],
            }
        )
    chapters = d1["chapters"]
    roman = [ch["numeral"] for ch in chapters]
    module_ids = {m: i for i, m in enumerate(sorted(files))}
    kinds = sorted({r["kind"] for r in rows.values()})
    ordered = list(rows)
    offsets = {id: i for i, id in enumerate(ordered)}
    neighbours = {r["id"]: r["neighbour"] for r in more}
    native_ids = {legacy[k] for k in natives}
    core = []
    details = []
    stride = 192
    for id in ordered:
        r = rows[id]
        m, line, col = id.rsplit(":", 2)
        basis, refs, first, last = meta[id]
        ch = roman.index(r["chapter"]) if r["chapter"] else 8
        core.append(
            [
                module_ids[m],
                int(line),
                int(col),
                r["name"],
                kinds.index(r["kind"]),
                ch,
                *geom[id],
            ]
        )
        details.append(
            [
                r["source"],
                r["unit_page"],
                r["proof"],
                r["notes"],
                basis,
                [offsets[k] for k in refs],
                first,
                last,
                *(
                    [{"neighbour": offsets[neighbours[id]]}]
                    if id in neighbours
                    else [{"native": True}]
                    if id in native_ids
                    else []
                ),
            ]
        )
    write(out / "points.json.gz", core)
    for i in range(0, len(details), stride):
        write(out / "cards" / f"{i // stride}.json.gz", details[i : i + stride])
    # A separate compatibility index is loaded only for an old numeric bookmark.
    write(out / "legacy.json.gz", {str(k): offsets[v] for k, v in legacy.items()})
    active = sorted(totals)
    root_ids = [r["id"] for r in ds if r["module"] == "Main"]
    root_labels = [
        "Classical Riemann hypothesis",
        "Nontrivial zeros of ζ",
        "Nonvanishing right of the critical line",
        "Dirichlet zeros in the open strip",
        "Zeros for primitive characters",
    ]
    assert len(root_ids) == len(root_labels)
    base = read(data / "base/manifest.json")
    june = read(data / "june-map/manifest.json")
    short = [
        "Final theorems",
        "Primes and zeros",
        "Fields and scales",
        "Twisted lattices",
        "Short forms",
        "Enough forms",
        "Integral forms",
        "Twists and lifting",
    ]
    assert len(short) == len(chapters)
    for ch, label in zip(chapters, short):
        ch["short"] = label
    anchor_meta = {
        str(i): {
            "paper": anchors[i]["arxivId"],
            "title": titles[anchors[i]["id"]]["papers"][0]["title"],
            "topic": titles[anchors[i]["id"]]["label"],
            "xy": centers[i],
        }
        for i in active
    }
    counts = {
        "directory": len(ds),
        "plotted": len(core),
        "commands": ns,
        "anchors": len(active),
        "proofs": sum(bool(r["proof"]) for r in ds),
        "inNotes": sum(bool(r["notes"]) for r in ds),
        "chapter": dict(collections.Counter(r["chapter"] or "background" for r in ds)),
    }
    stamp = {
        "artifact": d1["artifact"],
        "d1SHA256": index_hash,
        "browse": "https://nasqret.github.io/riemann-rev/writeup/browse/",
        "modules": list(module_ids),
        "kinds": kinds,
        "chapters": chapters,
        "counts": counts,
        "stride": stride,
        "anchors": anchor_meta,
        "roots": [
            [
                offsets[id],
                name,
                next(
                    n["href"]
                    for n in rows[id]["notes"]
                    if n["slug"] == "final-theorems"
                ),
            ]
            for id, name in zip(root_ids, root_labels)
        ],
    }
    if writeup is not None:
        stamp["writeup"] = writeup
    maps = []
    for key, manifest, world, count, tiles in [
        ("previous", base, base["world"], base["paper_count"], base["tiles"]),
        ("june", june, june["world"], june["paperCount"], june["tiles"]),
    ]:
        path = "base" if key == "previous" else "june-map"
        maps.append(
            {
                "key": key,
                "world": world,
                "count": count,
                "tiles": "data/" + path + "/" + tiles["template"],
                "maxZoom": tiles.get("maxZoom", tiles.get("max_zoom")),
                "tileSize": tiles.get("tileSize", tiles.get("tile_size")),
            }
        )
    stamp["maps"] = maps
    write(out / "index.json", stamp)
    old = read(data / "base/labels.json.gz")
    merc = lambda y: math.degrees(math.asinh(math.tan(math.radians(y))))
    prev = collections.defaultdict(list)
    for r in old:
        if r.get("named", True) and r.get("label"):
            prev[r["depth"]].append([r["label"], r["x"], merc(r["y"]), r["id"]])
    june_levels = read(data / "june-map/regions.json.gz")["levels"]
    for plane, levels in [
        ("previous", [prev[k] for k in sorted(prev)]),
        (
            "june",
            [
                [
                    [r["label"], r["x"], r["y"], r["key"], r["detail"]]
                    for r in level["regions"]
                ]
                for level in june_levels
            ],
        ),
    ]:
        for i, level in enumerate(levels):
            write(out / f"labels-{plane}-{i}.json.gz", level)
        maps[plane == "june"]["levels"] = len(levels)
    write(out / "index.json", stamp)
    report = {
        "pin": pin,
        "indexHash": stamp["d1SHA256"],
        "counts": counts,
        "join": dict(collections.Counter(why.values())),
        "atlasOnly": [
            {
                "id": atlas_to_row[i],
                "line": files[atlas_ids[i].rsplit(":", 2)[0]][c[7] - 1],
            }
            for i, c in enumerate(cards)
            if why[i].startswith("atlas-only")
        ],
        "d1Only": more,
        "secondary": [
            {
                "atlas": atlas_ids[i],
                "id": v,
                "line": files[v.rsplit(":", 2)[0]][cards[i][7] - 1],
            }
            for i, v in atlas_to_row.items()
            if why[i].startswith("one source")
        ],
        "differentNamesAtExactCoordinate": different,
        "nativeOriginal": sorted(natives),
        "unitlessNew": [
            r["id"] for r in ds if not r["unit"] and r["module"].startswith("New.")
        ],
        "matched": len(seen),
        "atlasOnlyCount": len(rows) - len(ds),
        "d1OnlyCount": len(missing),
    }
    write(args.report, report)
    print(
        json.dumps(
            {
                k: report[k]
                for k in [
                    "counts",
                    "join",
                    "matched",
                    "atlasOnlyCount",
                    "d1OnlyCount",
                    "nativeOriginal",
                ]
            }
        )
    )


if __name__ == "__main__":
    main()
