"""Assemble the compact explorer into a checked-out public Pages tree."""

import argparse
import html
import json
import re
import shutil
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
FRONTEND = HERE if (HERE / "explorer.js").is_file() else HERE.parents[1] / "compact"
PUBLIC = "https://nasqret.github.io/riemann-rev/"
BROWSE = PUBLIC + "writeup/browse/"
COMMIT = "https://github.com/nasqret/riemann-proof-atlas/commit/"
PROOF = [
    ("Summary and overview (PDF)", "writeup/chapters/front-matter.pdf"),
    ("What is proved: the five theorems", "writeup/browse/note-final-theorems.html"),
    ("The eight chapters", "#chapters"),
    ("Browse the proof", "writeup/browse/"),
    ("The handout (PDF)", "writeup/handout.pdf"),
    (
        "The reading edition, without Lean links (PDF)",
        "writeup/reading/reading-handout.pdf",
    ),
    ("Every edition", "writeup/#editions"),
]
COLORS = [
    "#FFFFFF",
    "#F0E442",
    "#D55E00",
    "#0072B2",
    "#E69F00",
    "#56B4E9",
    "#009E73",
    "#CC79A7",
    "#7C8288",
]
es = html.escape


def link(href, label):
    return '<a href="' + es(href, quote=True) + '">' + es(label) + "</a>"


def nav(prefix=""):
    def menu(label, links):
        return (
            f'<details class="navmenu"><summary>{label}</summary><div class="menuitems">'
            + "".join(link(u, t) for t, u in links)
            + "</div></details>"
        )

    proof = menu("Proof", [(label, PUBLIC + url) for label, url in PROOF])
    atlas = menu(
        "Atlas",
        [
            ("History", prefix + "daily.html"),
            ("Method and sources", prefix + "notes.html"),
        ],
    )
    return f'<header class="compact-header"><div><a class="brand" href="{prefix}index.html"><i aria-hidden="true">ζ</i><span>Riemann proof atlas</span></a><nav aria-label="Atlas navigation" class="compact-nav">{link(prefix + "index.html", "Explorer")}{link(BROWSE, "The write-up")}{proof}{atlas}</nav></div></header>'


def history_descriptions(data, pins, coverage):
    editions = json.loads((data / "editions/index.json").read_bytes())
    descriptions = {r["commit"]: r["description"] for r in editions["editions"]}
    proposals = json.loads((data / "daily/index.json").read_bytes())["proposals"]
    for proposal in proposals.values():
        descriptions[proposal["head"]] = proposal["title"] + "."
        descriptions[proposal["base"]] = "Comparison base for the proposal to " + proposal["title"][:1].lower() + proposal["title"][1:] + "."
    rows = {r["pin"]: r for r in pins["snapshots"]}

    def compare(pin, previous, reference):
        delta = coverage[pin]["written"] - coverage[previous]["written"]
        if not delta:
            return f"The same number of written commands as {reference}."
        direction = "fewer" if delta < 0 else "more"
        return f"{abs(delta):,} {direction} written commands than {reference}."

    for family in ("daily", "readable"):
        track = pins["tracks"][family]
        for previous, pin in zip(track, track[1:]):
            ref = f"the {rows[previous]['day']} capture ({previous[:7]})"
            descriptions.setdefault(pin, compare(pin, previous, ref))
    daily = {r["day"]: r["pin"] for r in pins["days"]}
    for pin, row in rows.items():
        if row["kind"] == "capture":
            descriptions[pin] = compare(pin, daily[row["day"]], "the later snapshot that day")
    descriptions[pins["tracks"]["readable"][0]] = "The readable source tree entered the community register."
    for pin in pins["tracks"]["sernau"]:
        row = rows[pin]
        if row["edition"] == "grh-compact":
            descriptions[pin] = "The condensed source tree became a separate map edition. " + compare(
                pin, pins["tracks"]["sernau"][0], "the readable tree at the same commit")
        else:
            descriptions[pin] = "The readable Sernau source tree entered the atlas alongside its condensed edition."
    return descriptions


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--site", type=Path, required=True)
    ap.add_argument("--revision", required=True)
    ap.add_argument("--date", required=True)
    ap.add_argument("--baseline", required=True)
    a = ap.parse_args()
    site = a.site
    rev = a.revision
    date = a.date
    assert re.fullmatch("[0-9a-f]{40}", rev) and re.fullmatch(r"\d{4}-\d\d-\d\d", date)
    ix = json.loads((site / "compact/data/index.json").read_text())
    lean = ix["artifact"]["commit"]
    tree = (
        "https://github.com/"
        + ix["artifact"]["repository"]
        + "/tree/"
        + lean
        + "/grh-compact/src"
    )
    counts = ix["counts"]
    writeup = ix.get("writeup")
    index_link = link(BROWSE + "declarations.json", "Declaration index")
    if writeup:
        pinned = f"https://github.com/nasqret/riemann-rev/blob/{writeup['commit']}/writeup/browse/declarations.json"
        index_link = link(pinned, f"Declaration index · write-up edition {writeup['edition']}")
    stamp = f'<small class="buildstamp"><time datetime="{date}">{date}</time> · {link(COMMIT + rev, rev[:7])}</small>'

    def foot(p=""):
        return f'<footer class="compact-foot"><div>{link(p + "notes.html", "Method and sources")}<span>·</span>{link(tree, "Lean source · " + lean[:7])}</div>{stamp}</footer>'

    def page(title, body, extra="", kind="article-page"):
        return f'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#15262b"><title>{es(title)} · Riemann proof atlas</title><link rel="icon" href="compact/mark.svg"><link rel="stylesheet" href="compact/explorer.css"><script type="module" src="compact/nav.js"></script>{extra}</head><body class="compact-body {kind}"><a class="skip-compact" href="#main">Skip to content</a>{nav()}{body}{foot()}</body></html>\n'

    def put(path, content):
        (site / path).write_text(content)

    def read_old(path):
        return subprocess.check_output(
            ["git", "-C", str(site), "show", a.baseline + ":" + path], text=True
        )

    for filename in [
        "explorer.js",
        "map.js",
        "paper.js",
        "explorer.css",
        "nav.js",
        "mark.svg",
    ]:
        src, dest = FRONTEND / filename, site / "compact" / filename
        if src.resolve() != dest.resolve():
            shutil.copyfile(src, dest)
    release_info = {"date": date, "revision": rev, "code": lean, "colors": COLORS}
    if writeup:
        release_info["writeup"] = writeup
    put("compact/release.json", json.dumps(release_info) + "\n")
    legend = "".join(
        f'<button data-ch="{i}" aria-pressed="false"><i class="swatch" style="--swatch:{color}"></i><span>{es(ch)}</span></button>'
        for i, (color, ch) in enumerate(
            zip(
                COLORS,
                [c["numeral"] + " · " + c["short"] for c in ix["chapters"]]
                + ["Background (quoted results)"],
            )
        )
    )
    roots = "".join(
        f'<li><a href="{BROWSE + es(href)}">{es(label)}</a><button class="locate" data-select="{i}" title="Locate {es(label)} on map" aria-label="Locate {es(label)} on map">⌖</button></li>'
        for i, label, href in ix["roots"]
    )
    chs = "".join(
        f'<li><i class="swatch" style="--swatch:{COLORS[i]}"></i><a href="{BROWSE + c["href"]}"><b>{c["numeral"]}</b> {es(c["title"])}</a></li>'
        for i, c in enumerate(ix["chapters"])
    )
    overview = f'<section class="panel-section"><h1>The condensed proof</h1><p class="deck">Explore the Lean declarations on two maps of mathematics, then follow an argument into the write-up.</p><div class="stats"><div><strong>{counts["directory"]:,}</strong>indexed declarations</div><div><strong>{len(ix["chapters"])}</strong>chapters</div></div><a class="writeup" href="{BROWSE}"><strong>Read the write-up <span aria-hidden="true">↗</span></strong><small>Each note of the condensed proof beside its structured proofs and its Lean lines.</small></a>{stamp}</section><section class="panel-section"><h2>The final theorems</h2><ul class="roots">{roots}</ul>{stamp}</section><section class="panel-section"><h2>Chapters</h2><ul class="chapter-list">{chs}</ul>{stamp}</section>'
    body = f'''<main id="main" tabindex="-1" class="explorer"><div id="legacy-notice" role="status" hidden>This link points to an earlier version of the code; the atlas now shows the condensed proof. {link("daily.html", "History")}</div><div class="workspace" id="workspace"><section class="map-column" aria-label="Map of mathematics"><div class="map-top"><div class="map-switch" role="group" aria-label="Map background"><button data-map="previous" aria-pressed="true">Previous overlay</button><button data-map="june" aria-pressed="false">June Sky</button></div><details id="layers" class="layer-menu"><summary>Layers</summary><div><label><input id="lean-layer" type="checkbox" checked> Lean declarations</label><label><input id="paper-layer" type="checkbox" checked> Papers</label><label><input id="region-layer" type="checkbox" checked> Region names</label></div></details></div><div id="viewport" tabindex="0" role="region" aria-label="Interactive mathematics map. Drag to pan, use plus or minus to zoom, D to inspect the nearest declaration."><canvas id="map" aria-hidden="true"></canvas><div class="map-caption"><span class="live-dot"></span><span id="map-label">Previous overlay</span></div><div class="map-tools"><button id="zoom-in" aria-label="Zoom in" title="Zoom in (+)">+</button><button id="zoom-out" aria-label="Zoom out" title="Zoom out (−)">−</button><button id="fit" aria-label="Fit map" title="Fit map (Home)">⌖</button><button id="fullscreen" aria-label="Full screen" title="Full screen (F)">⛶</button></div><div id="map-tip" role="tooltip" hidden></div><details id="legend" class="legend" open><summary>Chapters on the map</summary><div>{legend}</div></details><div class="scale" id="scale"></div></div><div class="map-credits"><a href="{tree}">Lean source: lsernau/grh-lean · grh-compact · {lean[:7]}</a><span>arXiv · Leland McInnes</span></div></section><div id="divider" tabindex="0" role="separator" aria-label="Resize map and reading panel" aria-orientation="vertical" aria-controls="viewport reader"></div><aside id="reader" aria-label="Proof explorer"><div class="search-bar"><label for="search">Search declarations</label><div><span aria-hidden="true">⌕</span><input id="search" type="search" placeholder="Search Lean names" autocomplete="off"><kbd>/</kbd></div></div><div id="panel">{overview}</div></aside></div><p id="status" class="sr" role="status"></p><noscript><p>The interactive map requires JavaScript. {link(BROWSE, "Browse the proof, the Lean source and the final theorems")}.</p></noscript></main>'''
    put(
        "index.html",
        page(
            "Explorer",
            body,
            '<script type="module" src="compact/explorer.js"></script>',
            "explorer-page",
        ),
    )

    def redirect(file, target, script=""):
        code = (
            f'<script>{script}</script><noscript><meta http-equiv="refresh" content="0;url={target}"></noscript>'
            if script
            else f'<meta http-equiv="refresh" content="0;url={target}">'
        )
        put(
            file,
            '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex,follow">'
            + code
            + "<title>Riemann proof atlas</title></head><body>"
            + link(target, "Continue to the proof atlas")
            + "</body></html>\n",
        )

    redirect(
        "june-map.html",
        "index.html?map=june",
        "const u=new URL('index.html',location.href);u.search=location.search;u.searchParams.set('map','june');u.hash=location.hash;location.replace(u.href)",
    )
    redirect("editions.html", "daily.html")
    redirect("structured.html", "daily.html")
    pins = json.loads((site / "data/time-map/pins.json").read_bytes())
    release = json.loads((site / "data/time-map/release.json").read_bytes())
    source_counts = release["sourceCoverage"]
    changes = history_descriptions(site / "data", pins, source_counts)
    tbl = []
    for row in sorted(pins["snapshots"], key=lambda r: (r["day"], r["committedAt"])):
        p = row["pin"]
        ext = row.get("kind") == "external"
        repo = ix["artifact"]["repository"] if ext else pins["repository"]
        sha = row.get("sourcePin", p)
        n = source_counts.get(p, {}).get(
            "written", row.get("counts", {}).get("written")
        )
        url = f"https://github.com/{repo}/tree/{sha}" + (
            "/" + row["edition"] + "/src" if ext else "/src"
        )
        label = row["label"]
        if label.startswith(row["day"]):
            label = ("Readable edition" if row["family"] == "readable" else "Daily snapshot") + label[len(row["day"]):]
        tbl.append(
            f"<tr><td>{es(row['day'])}</td><td>{es(label)}</td><td>{es(changes[p])}</td><td>{link(url, sha[:8])}</td><td>{format(n, ',') if n is not None else '—'}</td></tr>"
        )

    def article(title, lead, sections):
        return (
            f'<main id="main" class="article"><a class="return" href="index.html">← Explorer</a><h1>{title}</h1><p class="deck">{lead}</p>{stamp}'
            + "".join(
                f"<section><h2>{h}</h2>{content}{stamp}</section>"
                for h, content in sections
            )
            + "</main>"
        )

    baseline_day = next(r["day"] for r in pins["snapshots"] if r["pin"] == pins["baseline"])
    milestones = [
        ("b83186fc", "The archive on the first map", f"The first explorer placed declarations from the {baseline_day} submission on the original arXiv map. Readers could follow a point to its Lean source and use the surrounding papers to identify the subject."),
        ("af2a8e5d", "Daily snapshots and source editions", "As the community removed unused declarations and shortened proofs, the atlas recorded the code at successive commits. Daily comparisons tracked removals and edits. Separate editions let readers inspect a proposed simplification alongside the code from which it started."),
        ("2e8667e6", "June Sky", "A second embedding arranged arXiv titles and abstracts on a new map. Papers shared by the two embeddings gave the Lean declarations common reference points, so that readers could switch backgrounds and follow the same argument."),
        ("63416f8c", "The readable and compact editions", "The atlas added both of Sernau’s Lean source trees. The trees share a Git commit and have distinct source paths. Each has its own declaration register and map links."),
        (rev, "The condensed proof and its write-up", "Both maps now open on the compact tree. Group colours identify the best-represented chapter among their assigned declarations. Selecting a declaration opens its source lines and links to its available statement, structured proof and PDF passage."),
    ]
    timeline = []
    for commit, title, description in milestones:
        full, day = subprocess.check_output(["git", "-C", str(site), "show", "-s", "--format=%H%n%as", commit], text=True).splitlines()
        timeline.append(f'<li><strong>{es(title)}</strong><p>{es(description)}</p>{link(COMMIT + full, day + " · " + full[:7])}</li>')
    history = f'<p>Each row identifies a source tree. The table distinguishes merged work, proposals and earlier captures on the same day. The totals count written commands in each recorded tree.</p><div class="table-scroll"><table><thead><tr><th>Date</th><th>Recorded edition</th><th>What changed</th><th>Source</th><th>Written commands</th></tr></thead><tbody>{"".join(tbl)}</tbody></table></div>'
    put(
        "daily.html",
        page(
            "History",
            article(
                "History",
                "Follow the source from the original submission through the community revisions to the condensed proof.",
                [
                    ("How the atlas changed", '<ol class="atlas-history">' + "".join(timeline) + "</ol>"),
                    ("Source editions", history),
                    (
                        "The current atlas",
                        f"<p>Both backgrounds now open the condensed code at {link(tree, lean[:7])}. The write-up indexes {counts['directory']:,} declarations. The plot also retains the paired alias commands recorded by the earlier atlas.</p><p>{link('data/time-map/pins.json', 'Edition register')} · {link('data/time-map/release.json', 'Historical release data')}</p>",
                    ),
                ],
            ),
        ),
    )
    old, june = ix["maps"]
    method = [
        (
            "Previous overlay",
            f"<p>Leland McInnes’s original map arranges {old['count']:,} arXiv papers by subject. The atlas retains the paper coordinates and the north-up projection. A declaration linked to a paper appears at a stable position near it. Where an original declaration position survives, the previous overlay retains it.</p><p>{link('https://lmcinnes.github.io/datamapplot_examples/arXiv/', 'The original arXiv map')} · {link('data/base/manifest.json', 'Map data and attribution')}</p>",
        ),
        (
            "June Sky",
            f"<p>McInnes supplied a separate embedding of {june['count']:,} title-and-abstract records using F2LLM-v2-8B. The fitted UMAP coordinates determine the paper positions. Toponymy supplies the region names, and the colours of the paper background follow those regions. A shared arXiv identifier locates the same reference paper on both maps.</p><p>{link('data/june-map/manifest.json', 'Model and coordinate provenance')} · {link('data/june-map/palettes/regions-v1/legend.json', 'Paper colours')} · {link('https://github.com/TutteInstitute/toponymy', 'Toponymy')}</p>",
        ),
        (
            "Where declarations sit",
            f"<p>The explorer combines {counts['commands']:,} earlier plotted commands with the {counts['directory']:,} declarations in the write-up index. Its {counts['plotted']:,} entries share {counts['anchors']} reference papers. Types, explicit source identifiers, neighbouring source declarations and imported modules provide different kinds of placement evidence. Each card names its basis. A subject position helps locate related material; a source reference can be inspected in the code.</p><p>The eight chapter colours follow the write-up. Grey marks background or uncatalogued commands. A group takes the colour of its most frequent assigned chapter. Ties use chapter order. A group is grey when all its declarations are background. Hover over a group or open it to see the counts. Zoom separates individual declarations. Their display offsets stay fixed in world coordinates.</p><p>{index_link} · {link(tree, 'Pinned Lean source')} · {link('data/time-map/external/verification.json', 'Earlier placement audit')}</p>",
        ),
        (
            "Credits and licences",
            f"<p>McInnes supplied the two paper maps. arXiv releases its metadata under CC0. Paper texts retain their individual licences. The pinned earlier map repository declares no separate licence; June Sky uses contributor-supplied fitted coordinates and labels. The compact Lean source carries the Apache License 2.0 and its attribution notices. The linked write-up carries its own publication notices.</p><p>{link('https://info.arxiv.org/help/license/index.html', 'arXiv licensing')} · {link('data/time-map/external/LICENSE.txt', 'Lean source licence')} · {link('data/time-map/external/grh-compact-NOTICE.txt', 'Compact edition notice')} · {link('data/time-map/external/grh-compact-ATTRIBUTION.md.txt', 'Source attributions')} · {link(BROWSE + 'about.html', 'Write-up credits and licences')}</p>",
        ),
    ]
    put(
        "notes.html",
        page(
            "Method and sources",
            article(
                "Method and sources",
                "How a piece of Lean acquires a position, a chapter colour and a link to its mathematical statement.",
                method,
            ),
        ),
    )
    put(
        "README.md",
        f"""# Riemann proof atlas

Explore the condensed Lean proof over two maps of arXiv papers. Search for a declaration or select a dot to find its exact Lean lines, the mathematical statement in the write-up and its available structured proof.

[Explore the atlas](https://nasqret.github.io/riemann-proof-atlas/) · [June Sky](https://nasqret.github.io/riemann-proof-atlas/?map=june) · [Browse the write-up]({BROWSE})

| Reading resource | Coverage |
|---|---:|
| Declarations in the write-up index | {counts["directory"]:,} |
| Entries visible on both maps, including additional alias commands | {counts["plotted"]:,} |
| Declarations with a note statement | {counts["inNotes"]:,} |
| Declarations with a structured proof | {counts["proofs"]:,} |

The two backgrounds share chapter colours, search, and declaration links. Select a chapter in the map key to highlight it. Use the divider to give the reader more room. A reference paper locates a piece of mathematics by subject. A declaration card identifies the evidence for its position.

[Final statements]({BROWSE}note-final-theorems.html) · [History](https://nasqret.github.io/riemann-proof-atlas/daily.html) · [Method, sources and licences](https://nasqret.github.io/riemann-proof-atlas/notes.html) · [Pinned Lean source]({tree}) · [File checksums](SHA256SUMS)
""",
    )
    for file, p in [
        ("rubinstein.html", ""),
        ("companion/index.html", "../"),
        ("film/index.html", ""),
    ]:
        s = read_old(file)
        s = re.sub(
            r'<link rel="stylesheet" href="[^"]*navigation/menus\.[^"]+"><script type="module" src="[^"]*navigation/menus\.[^"]+"></script>',
            "",
            s,
        )
        s = s.replace(
            "</head>",
            f'<link rel="stylesheet" href="{p}compact/explorer.css"><script type="module" src="{p}compact/nav.js"></script></head>',
        )
        s = re.sub(r'<header class="atlas-shell">.*?</header>', "", s, flags=re.S)
        banner = (
            '<aside class="earlier">Earlier material. For the condensed proof, '
            + link(BROWSE, "read the write-up on riemann-rev")
            + ".</aside>"
        )
        s = re.sub(r"(<body\b[^>]*>)", lambda m: m[0] + nav(p) + banner, s, count=1)
        s = re.sub(r'<footer class="site-colophon">.*?</footer>', "", s, flags=re.S)
        s = s.replace("</body>", foot(p) + "</body>")
        put(file, s)


if __name__ == "__main__":
    main()
