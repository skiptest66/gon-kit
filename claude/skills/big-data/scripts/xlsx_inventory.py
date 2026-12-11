#!/usr/bin/env python3
"""Inventory an .xlsx/.xlsm workbook without dumping cell data.

Lists sheets and used ranges, Excel Tables, defined names, pivot tables, charts
(with series ranges), formula statistics, and "golden" formula cells with their
cached values for regression tests. Standard library only.

Usage: xlsx_inventory.py FILE [--json] [--golden N]
"""
import json
import posixpath
import re
import sys
import zipfile
import xml.etree.ElementTree as ET
from collections import Counter

NS = {
    "m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
    "rel": "http://schemas.openxmlformats.org/package/2006/relationships",
    "c": "http://schemas.openxmlformats.org/drawingml/2006/chart",
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
}
R_ID = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
M = "{%s}" % NS["m"]
FUNC_RE = re.compile(r"([A-Z][A-Z0-9.]*)\(")
GOLDEN_FUNCS = ("SUM", "SUBTOTAL", "SUMIFS", "SUMIF", "AVERAGE", "AVERAGEIFS", "COUNT", "COUNTIFS", "GETPIVOTDATA", "SUMPRODUCT")


def rels(z, part):
    """Relationships of a part: {rId: (absolute target, type)}."""
    base, name = posixpath.split(part)
    rel_path = posixpath.join(base, "_rels", name + ".rels")
    if rel_path not in z.namelist():
        return {}
    out = {}
    for r in ET.fromstring(z.read(rel_path)).findall("rel:Relationship", NS):
        if r.get("TargetMode") == "External":
            continue
        target = r.get("Target", "")
        full = target.lstrip("/") if target.startswith("/") else posixpath.normpath(posixpath.join(base, target))
        out[r.get("Id")] = (full, r.get("Type", "").rsplit("/", 1)[-1])
    return out


def texts(el, path):
    return "".join(t.text or "" for t in el.iterfind(path, NS)).strip()


def chart_info(z, part):
    root = ET.fromstring(z.read(part))
    title = texts(root, ".//c:title//a:t")
    charts = []
    plot = root.find(".//c:plotArea", NS)
    for kind in list(plot) if plot is not None else []:
        tag = kind.tag.split("}")[-1]
        if not tag.endswith("Chart"):
            continue
        bar_dir = kind.find("c:barDir", NS)
        series = []
        for ser in kind.findall("c:ser", NS):
            def ref(*paths):
                for p in paths:
                    f = ser.find(p, NS)
                    if f is not None and f.text:
                        return f.text
                return None
            series.append({
                "name": ref("c:tx//c:f") or texts(ser, "c:tx//c:v") or None,
                "categories": ref("c:cat//c:f", "c:xVal//c:f"),
                "values": ref("c:val//c:f", "c:yVal//c:f"),
            })
        charts.append({"type": tag + (f" ({bar_dir.get('val')})" if bar_dir is not None else ""), "series": series})
    return {"title": title or None, "plots": charts}


def pivot_info(z, part):
    root = ET.fromstring(z.read(part))
    loc = root.find("m:location", NS)
    info = {"name": root.get("name"), "location": loc.get("ref") if loc is not None else None}
    field_names, source = [], None
    for target, kind in rels(z, part).values():
        if kind == "pivotCacheDefinition" and target in z.namelist():
            cache = ET.fromstring(z.read(target))
            ws = cache.find(".//m:worksheetSource", NS)
            if ws is not None:
                source = f"{ws.get('sheet') or ''}!{ws.get('ref') or ''}" if ws.get("ref") else ws.get("name")
            field_names = [f.get("name") for f in cache.iterfind(".//m:cacheFields/m:cacheField", NS)]

    def names(path):
        out = []
        for f in root.iterfind(path, NS):
            x = int(f.get("x", "-1"))
            out.append("Σ values" if x == -2 else (field_names[x] if 0 <= x < len(field_names) else f"#{x}"))
        return out

    info["source"] = source
    info["rows"] = names("m:rowFields/m:field")
    info["columns"] = names("m:colFields/m:field")
    info["values"] = [
        f"{d.get('name') or field_names[int(d.get('fld', 0))]} ({d.get('subtotal', 'sum')})"
        for d in root.iterfind("m:dataFields/m:dataField", NS)
    ]
    info["filters"] = [field_names[int(p.get("fld"))] for p in root.iterfind("m:pageFields/m:pageField", NS)
                       if p.get("fld") and int(p.get("fld")) < len(field_names)]
    return info


def scan_sheet(z, part, golden_pool):
    """Stream the sheet XML: used range, row count, formula stats, golden candidates."""
    dims, rows, formulas, funcs = None, 0, 0, Counter()
    with z.open(part) as fh:
        for _, el in ET.iterparse(fh, events=("end",)):
            tag = el.tag
            if tag == M + "dimension":
                dims = el.get("ref")
            elif tag == M + "row":
                rows += 1
                el.clear()
            elif tag == M + "c":
                f = el.find(M + "f")
                if f is not None:
                    formulas += 1
                    text = f.text or ""
                    found = FUNC_RE.findall(text)
                    funcs.update(found)
                    v = el.find(M + "v")
                    if text and v is not None and el.get("t") in (None, "n") and len(golden_pool) < 2000 \
                            and any(fn in GOLDEN_FUNCS for fn in found):
                        golden_pool.append((el.get("r"), text, v.text))
    return dims, rows, formulas, funcs


def inventory(path, golden_n):
    z = zipfile.ZipFile(path)
    wb = ET.fromstring(z.read("xl/workbook.xml"))
    wb_rels = rels(z, "xl/workbook.xml")
    result = {"file": path, "sheets": [], "defined_names": [], "golden": []}
    for dn in wb.iterfind("m:definedNames/m:definedName", NS):
        if not dn.get("name", "").startswith("_xlnm"):
            result["defined_names"].append({"name": dn.get("name"), "ref": dn.text})

    pools = []
    for s in wb.iterfind("m:sheets/m:sheet", NS):
        name = s.get("name")
        target = wb_rels.get(s.get(R_ID), (None, None))[0]
        sheet = {"name": name, "state": s.get("state", "visible"), "tables": [], "pivots": [], "charts": []}
        result["sheets"].append(sheet)
        if not target or target not in z.namelist():
            sheet["kind"] = "chartsheet/other"
            continue
        pool = []
        dims, rows, formulas, funcs = scan_sheet(z, target, pool)
        pools.append((name, pool))
        sheet.update({"used_range": dims, "rows": rows, "formulas": formulas,
                      "top_functions": funcs.most_common(6)})
        for rel_target, kind in rels(z, target).values():
            if rel_target not in z.namelist():
                continue
            if kind == "table":
                t = ET.fromstring(z.read(rel_target))
                cols = []
                for c in t.iterfind("m:tableColumns/m:tableColumn", NS):
                    calc = c.find("m:calculatedColumnFormula", NS)
                    cols.append(c.get("name") + (f" = {calc.text}" if calc is not None and calc.text else ""))
                sheet["tables"].append({"name": t.get("displayName") or t.get("name"), "ref": t.get("ref"), "columns": cols})
            elif kind == "pivotTable":
                sheet["pivots"].append(pivot_info(z, rel_target))
            elif kind == "drawing":
                for chart_target, ckind in rels(z, rel_target).values():
                    if ckind == "chart" and chart_target in z.namelist():
                        sheet["charts"].append(chart_info(z, chart_target))

    # Spread golden cells across sheets.
    per_sheet = max(1, golden_n // max(1, len([p for p in pools if p[1]])))
    for name, pool in pools:
        step = max(1, len(pool) // per_sheet) if pool else 1
        for ref, formula, value in pool[::step][:per_sheet]:
            result["golden"].append({"cell": f"{name}!{ref}", "formula": "=" + formula, "cached": value})
    result["golden"] = result["golden"][:golden_n]
    return result


def fmt(r):
    lines = [f"Workbook: {r['file']}"]
    for s in r["sheets"]:
        if "used_range" not in s:
            lines.append(f'Sheet "{s["name"]}" ({s.get("kind")})')
            continue
        funcs = ", ".join(f"{k} {v}" for k, v in s["top_functions"])
        hidden = "" if s["state"] == "visible" else f" [{s['state']}]"
        lines.append(f'Sheet "{s["name"]}"{hidden} {s["used_range"]} · {s["rows"]:,} rows · formulas {s["formulas"]:,}'
                     + (f" ({funcs})" if funcs else ""))
        for t in s["tables"]:
            lines.append(f"  Table {t['name']} {t['ref']}: {', '.join(t['columns'])}")
        for p in s["pivots"]:
            lines.append(f"  Pivot {p['name']} at {p['location']} ← {p['source']} | rows: {', '.join(p['rows']) or '-'}"
                         f" | cols: {', '.join(p['columns']) or '-'} | values: {', '.join(p['values']) or '-'}"
                         + (f" | filters: {', '.join(p['filters'])}" if p["filters"] else ""))
        for c in s["charts"]:
            for plot in c["plots"]:
                lines.append(f"  Chart \"{c['title'] or '(untitled)'}\" {plot['type']}")
                for ser in plot["series"]:
                    lines.append(f"    series {ser['name'] or '?'}: values {ser['values']} · categories {ser['categories']}")
    if r["defined_names"]:
        lines.append("Defined names: " + "; ".join(f"{d['name']} = {d['ref']}" for d in r["defined_names"][:30]))
    if r["golden"]:
        lines.append("Golden cells (cached values):")
        lines += [f"  {g['cell']} = {g['cached']}  ← {g['formula'][:120]}" for g in r["golden"]]
    return "\n".join(lines)


def main(argv):
    if not argv or argv[0] in ("-h", "--help"):
        print(__doc__)
        return 0
    golden = 12
    if "--golden" in argv:
        golden = int(argv[argv.index("--golden") + 1])
    r = inventory(argv[0], golden)
    print(json.dumps(r, indent=1, ensure_ascii=False) if "--json" in argv else fmt(r))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
