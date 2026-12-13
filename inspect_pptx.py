"""Read-only PowerPoint inventory. Python 3.9+, standard library only."""
import argparse
from collections import Counter
import json
import math
import posixpath
import re
import sys
from urllib.parse import unquote
from xml.etree import ElementTree as ET
from zipfile import BadZipFile, ZipFile

EMU = 12700  # per point
LIMITS = (
    "Slide-local objects in presentation order, including hidden slides. "
    "Direct sizes and fonts weighted by characters, text colors by run. "
    "Theme colors are unresolved. Bounds tolerance is 2 pt. "
    "Rotated, inherited or unsupported geometry may be skipped. "
    "No rendering, text-fit, overlap, source or external-link verification."
)


def tag(element):
    return element.tag.rsplit("}", 1)[-1]


def refs(element):
    for attr, value in element.attrib.items():
        if "/relationships}" in attr and value:
            yield value


def relationships(package, files, part):
    folder, name = posixpath.split(part)
    path = posixpath.join(folder, "_rels", name + ".rels")
    if path not in files:
        return {}
    result = {}
    for rel in ET.fromstring(package.read(path)):
        kind = rel.attrib["Type"].rsplit("/", 1)[-1]
        target = None  # Never open external targets
        if rel.get("TargetMode") != "External":
            raw = unquote(rel.attrib["Target"].split("#")[0])
            target = posixpath.normpath(posixpath.join(folder, raw)).lstrip("/")
        result[rel.attrib["Id"]] = (kind, target)
    return result


def broken(files, root, rels):
    ids = {rid for el in root.iter() for rid in refs(el)}
    return sum(
        rid not in rels or (rels[rid][1] is not None and rels[rid][1] not in files)
        for rid in ids
    )


def record_color(element, counts):
    for color in element.findall("{*}solidFill/*"):
        val = color.get("val", "")
        if tag(color) == "srgbClr" and re.fullmatch("[a-fA-F0-9]{6}", val):
            counts["#" + val.upper()] += 1
        elif tag(color) == "schemeClr" and re.fullmatch(r"[A-Za-z0-9]{2,16}", val):
            counts["theme/" + val] += 1


def style_stats(root, totals):
    sizes = Counter()
    for run in root.findall(".//{*}r"):
        n = len(run.findtext("{*}t", "").strip())
        props = run.find("{*}rPr")
        if not n or props is None:
            continue
        if props.get("sz"):
            sizes[int(props.get("sz")) / 100] += n
        for key in ("ea", "latin"):
            face = props.find("{*}" + key)
            if face is not None:
                font = face.get("typeface", "")
                if re.fullmatch(r"[\w .()+\-]{1,64}", font):
                    totals[key][font] += n
        record_color(props, totals["text_colors_by_run"])
    totals["pt"].update(sizes)
    for props in root.findall(".//{*}spPr"):
        record_color(props, totals["shape_fills"])
    return sizes


def geometry(node, axes):
    """Map local coordinates to slide EMUs. axes = (x0, y0, sx, sy)."""
    kind = tag(node)
    path = {"grpSp": "{*}grpSpPr/", "graphicFrame": ""}.get(kind, "{*}spPr/")
    xf = node.find(path + "{*}xfrm")
    if axes is None or xf is None or int(xf.get("rot", 0)) % 21600000:
        return None
    off, ext = xf.find("{*}off"), xf.find("{*}ext")
    if off is None or ext is None:
        return None
    x, y, sx, sy = axes
    x += sx * int(off.attrib["x"])
    y += sy * int(off.attrib["y"])
    w, h = sx * int(ext.attrib["cx"]), sy * int(ext.attrib["cy"])
    if kind != "grpSp":
        return min(x, x+w), min(y, y+h), max(x, x+w), max(y, y+h)
    co, ce = xf.find("{*}chOff"), xf.find("{*}chExt")
    if co is None or ce is None or not int(ce.attrib["cx"]) or not int(ce.attrib["cy"]):
        return None
    if xf.get("flipH") in ("1", "true"):
        x, w = x+w, -w
    if xf.get("flipV") in ("1", "true"):
        y, h = y+h, -h
    sx, sy = w / int(ce.attrib["cx"]), h / int(ce.attrib["cy"])
    return x - sx*int(co.attrib["x"]), y - sy*int(co.attrib["y"]), sx, sy


def bounds(tree, width, height):
    outside = skipped = 0
    largest = 0
    stack = [(tree, (0, 0, 1, 1))]
    while stack:
        parent, axes = stack.pop()
        for node in parent:
            kind = tag(node)
            if kind not in ("sp", "pic", "grpSp", "graphicFrame", "cxnSp"):
                continue
            box = geometry(node, axes)
            if kind == "grpSp":
                stack.append((node, box))
            elif box is None:
                skipped += 1
            else:
                x, y, r, b = box
                if max(-x, -y, r-width, b-height) > 2 * EMU:
                    outside += 1
                if kind == "pic":
                    area = max(0, min(width, r)-max(0, x)) * max(0, min(height, b)-max(0, y))
                    largest = max(largest, area / (width*height))
    return outside, skipped, largest


def connector_stats(tree):
    """Check slide-local references, not the rendered paths or inferred arrow semantics."""
    ids = Counter()
    for obj in tree.iter():
        if tag(obj) in ("sp", "pic", "cxnSp", "graphicFrame", "grpSp", "contentPart"):
            props = obj.find("*/{*}cNvPr")
            if props is not None and props.get("id"):
                ids[props.get("id")] += 1
    lines = tree.findall(".//{*}cxnSp")
    bound = loose = broken_count = 0
    for line in lines:
        ends = [line.find("{*}nvCxnSpPr/{*}cNvCxnSpPr/{*}" + key)
                for key in ("stCxn", "endCxn")]
        if any(e is not None and ids[e.get("id")] != 1 for e in ends):
            broken_count += 1
        elif any(e is None for e in ends):
            loose += 1
        else:
            bound += 1
    return dict(connectors=len(lines), attached=bound, free_lines=loose,
                broken_connectors=broken_count)


def inspect_pptx(source, min_pt=14):
    styles = {k: Counter() for k in ("pt", "ea", "latin", "text_colors_by_run", "shape_fills")}
    pages = []
    with ZipFile(source) as package:
        files = set(package.namelist())
        part = "ppt/presentation.xml"
        pres = ET.fromstring(package.read(part))
        size = pres.find("{*}sldSz").attrib
        w, h = int(size["cx"]), int(size["cy"])
        order = relationships(package, files, part)
        if min(w, h) <= 0:
            raise ValueError
        for i, item in enumerate(pres.findall("{*}sldIdLst/{*}sldId"), 1):
            part = order[next(refs(item))][1]
            slide = ET.fromstring(package.read(part))
            tree = slide.find("{*}cSld/{*}spTree")
            rels = relationships(package, files, part)
            missing = broken(files, slide, rels)
            notes = 0
            for kind, dest in rels.values():
                if kind == "notesSlide":
                    if dest not in files:
                        missing += 1
                        continue
                    for node in ET.fromstring(package.read(dest)).findall(".//{*}sp"):
                        ph = node.find(".//{*}ph")
                        if ph is None or ph.get("type") == "body":
                            notes += sum(len(t.text.strip()) for t in node.findall(".//{*}t") if t.text)
                elif kind == "chart" and dest in files:
                    chart = ET.fromstring(package.read(dest))
                    missing += broken(files, chart, relationships(package, files, dest))
            counts = Counter(tag(t) for t in tree.iter())
            chars = sum(len(t.text.strip()) for t in tree.findall(".//{*}t") if t.text)
            sizes = style_stats(tree, styles)
            outside, skipped, fraction = bounds(tree, w, h)
            pages.append(dict(
                page=i, hidden=slide.get("show") in ("0", "false"), chars=chars,
                tables=counts["tbl"], charts=counts["chart"], pictures=counts["pic"],
                groups=counts["grpSp"], notes_chars=notes,
                **connector_stats(tree),
                smallest_pt=min(sizes, default=None), small_chars=sum(n for pt, n in sizes.items() if pt < min_pt),
                outside=outside, skipped_geometry=skipped, broken_refs=missing,
                possible_flat_image=fraction >= .90 and chars <= 8 and not counts["chart"] and not counts["tbl"],
            ))
    if not pages:
        raise ValueError("No slides")
    return dict(canvas_pt=[w/EMU, h/EMU], min_pt=min_pt, pages=pages,
                top_styles={k: dict(c.most_common(8)) for k, c in styles.items()}, limits=LIMITS)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("deck")
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--min-pt", type=float, default=14, help="flag smaller explicit sizes (default 14)")
    args = parser.parse_args()
    if not math.isfinite(args.min_pt) or args.min_pt < 0:
        parser.error("--min-pt must be finite and nonnegative")
    try:
        report = inspect_pptx(args.deck, args.min_pt)
    except (OSError, BadZipFile, ET.ParseError, ValueError, KeyError, RuntimeError,
            TypeError, AttributeError, StopIteration, OverflowError):
        print("Could not read the deck. Check the file and its PPTX structure.", file=sys.stderr)
        return 2
    if args.json:
        print(json.dumps(report, ensure_ascii=True))
    else:
        if hasattr(sys.stdout, "reconfigure"):
            sys.stdout.reconfigure(errors="backslashreplace")
        print("Canvas (pt):", *report["canvas_pt"], " | small_chars below", args.min_pt, "pt")
        print(*report["pages"][0])
        for row in report["pages"]:
            print(*("-" if v is None else int(v) if isinstance(v, bool) else v for v in row.values()))
        for k, values in report["top_styles"].items():
            print(k, values)
        print(LIMITS)
    return 1 if any(p["broken_refs"] or p["broken_connectors"] for p in report["pages"]) else 0


if __name__ == "__main__":
    sys.exit(main())
