"""Build-time checks for the Plain (story) text:

  1. word budget   — all Plain reading text <= 2,500 words
  2. acronyms      — no all-caps token outside a [[glossary]] link (small allowlist)
  3. reading grade — Flesch-Kincaid per item (reported; target average <= 8)
  4. claims trace  — every number in an item appears in one of its cited sources
                     (or in its `derived` list), so plain copy can't drift from the evidence.

Source keys: project:<id> cited:<key> legacy:#<id> content:<file> geo:<file> manifest:<layer>
Usage: python tools/checks/plain_checks.py
"""
import html
import json
import pathlib
import re
import sys
from html.parser import HTMLParser

import yaml

ROOT = pathlib.Path(__file__).resolve().parents[2]
C = ROOT / "content"
TERM = re.compile(r"\[\[([a-z0-9_]+)(?:\|([^\]]+))?\]\]")
ALLOW = {"AI", "AWS", "WCPO", "TV", "US"}
BUDGET = 2500


def y(name):
    return yaml.safe_load((C / name).read_text(encoding="utf-8"))


TERMS = y("terms.yaml")["terms"]


def visible(s, keep_terms=True):
    s = TERM.sub(lambda m: m.group(2) or TERMS.get(m.group(1), {}).get("s") or TERMS.get(m.group(1), {}).get("t", ""), s or "")
    s = re.sub(r"<[^>]+>", " ", s)
    return re.sub(r"\s+", " ", html.unescape(s)).strip()


def no_terms(s):
    s = TERM.sub(" ", s or "")
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s))).strip()


class ById(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack, self.text = [], {}

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag in ("br", "img", "input", "meta", "link", "hr"):
            return
        self.stack.append(a.get("id"))
        if a.get("id"):
            self.text.setdefault(a["id"], [])

    def handle_endtag(self, tag):
        if self.stack and tag not in ("br", "img", "input", "meta", "link", "hr"):
            self.stack.pop()

    def handle_data(self, d):
        for i in self.stack:
            if i:
                self.text[i].append(d)


_legacy = None


def legacy_text(eid):
    global _legacy
    if _legacy is None:
        p = ById()
        p.feed((ROOT / "index.html").read_text(encoding="utf-8"))
        _legacy = {k: " ".join(v) for k, v in p.text.items()}
    return _legacy.get(eid)


LEGACY_SITE = {"trenton": "mila", "wilmington": "aws_wilmington", "piqua": "klondike", "newalbany": "meta_prometheus",
               "hamilton": "logistix_hamilton", "_trentonaws": "aws_trenton_area"}


def canon(key):
    """Accept v6.1-style keys ('#p-power', 'site:trenton') alongside the new ones."""
    if key.startswith("#"):
        return "legacy:" + key
    if key.startswith("site:"):
        return "project:" + LEGACY_SITE.get(key[5:], key[5:])
    return key


def source_text(key):
    kind, _, ref = canon(key).partition(":")
    if kind == "project":
        p = next((x for x in y("projects.yaml")["projects"] if x["id"] == ref), None)
        return yaml.safe_dump(p, allow_unicode=True) if p else None
    if kind == "cited":
        c = y("cited.yaml")["cited"].get(ref)
        return json.dumps(c, ensure_ascii=False) if c else None
    if kind == "legacy":
        return legacy_text(ref.lstrip("#"))
    if kind == "content":
        f = C / f"{ref}.yaml"
        return f.read_text(encoding="utf-8") if f.exists() else None
    if kind == "geo":
        f = ROOT / "src" / "data" / "geo" / f"{ref}.json"
        return f.read_text(encoding="utf-8") if f.exists() else None
    if kind == "manifest":
        m = json.loads((ROOT / "src" / "data" / "geo" / "manifest.json").read_text(encoding="utf-8"))
        return json.dumps(m["layers"].get(ref), ensure_ascii=False) if ref in m["layers"] else None
    return None


NUM = re.compile(r"\d+(?:,\d{3})*(?:\.\d+)?(?![A-Za-z])")


def norm(t):
    return re.sub(r"(\d),(\d{3})", r"\1\2", re.sub(r"(\d),(\d{3})", r"\1\2", t))


def syl(w):
    w = re.sub(r"[^a-z]", "", w.lower())
    if not w:
        return 0
    if len(w) <= 3:
        return 1
    w = re.sub(r"(?:[^laeiouy]es|ed|[^laeiouy]e)$", "", w)
    w = re.sub(r"^y", "", w)
    return max(1, len(re.findall(r"[aeiouy]{1,2}", w)))


def fk(t):
    sents = max(1, len(re.findall(r"[.!?]+(\s|$)", t)))
    words = [w for w in t.split() if re.search(r"[a-z]", w, re.I)]
    if not words:
        return 0
    return 0.39 * len(words) / sents + 11.8 * sum(syl(w) for w in words) / len(words) - 15.59


def items():
    st = y("story.yaml")
    out = []
    for ch in st["chapters"]:
        out.append({"id": "ch:" + ch["id"], "text": ch["title"] + ". " + ch["caption"], "src": ch.get("src", ""), "derived": ch.get("derived", [])})
        figs = (ch.get("scene") or {}).get("figures")
        if figs:  # numbers drawn in the scene must be stated in the caption
            cap = norm(visible(ch["caption"]))
            for k, v in figs.items():
                if str(v) not in cap:
                    out.append({"id": f"ch:{ch['id']}:scene", "error": f"scene figure {k}={v} is not stated in the caption"})
    ex = y("plain_legacy.yaml")["explain"]
    for q in ex["qa"]:
        out.append({"id": "qa:" + q["q"][:30], "text": q["q"] + " " + q["html"], "src": q.get("src", ""), "derived": q.get("derived", [])})
    r = ex["rate"]
    out.append({"id": "rate", "text": " ".join([r["html"], r["labels"]["std"], r["labels"]["avg"], r["labels"]["low"], r["disc"]]), "src": r["src"] + " content:rates", "derived": []})
    f = ex["follow"]
    out.append({"id": "follow", "text": " ".join(i[0] + ": " + i[1] for i in f["items"]) + " " + f["neutral"], "src": "legacy:#signals", "derived": []})
    for d in y("dates.yaml")["dates"]:
        out.append({"id": "date:" + d["show"], "text": d["what"], "src": (d.get("src") or "").replace("#", "legacy:#") if d.get("src", "").startswith("#") else d.get("src", ""), "derived": []})
    out.append({"id": "meta", "text": st["meta"]["title"] + ". " + st["meta"]["sub"] + " " + st["meta"]["who"], "src": "", "derived": []})
    return out


def main():
    problems, words, grades = [], 0, []
    for it in items():
        if "error" in it:
            problems.append(f"{it['id']}: {it['error']}")
            continue
        vis = visible(it["text"])
        words += len([w for w in vis.split() if re.search(r"[A-Za-z0-9]", w)])
        for tok in re.findall(r"\b[A-Z][A-Z0-9]{1,}\b", no_terms(it["text"])):
            if tok not in ALLOW:
                problems.append(f"{it['id']}: acronym '{tok}' outside a glossary link")
        g = fk(vis)
        grades.append((round(g, 1), it["id"]))
        nums = set(NUM.findall(norm(no_terms(it["text"]))))   # numbers inside glossary names (e.g. "HB 646") are names, not claims
        if not nums:
            continue
        src_txt = ""
        for key in (it["src"] or "").split():
            t = source_text(key)
            if t is None:
                problems.append(f"{it['id']}: source '{key}' not found")
            else:
                src_txt += " " + t
        src_txt = norm(src_txt)
        derived = {str(d).replace(",", "") for d in it.get("derived", [])}
        for n in sorted(nums):
            if n not in src_txt and n.replace(",", "") not in derived:
                problems.append(f"{it['id']}: number {n} not found in its sources ({it['src'] or 'none'})")
    avg = sum(g for g, _ in grades) / max(1, len(grades))
    print(f"Plain words: {words} (budget {BUDGET}) · average reading grade {avg:.1f} · hardest: {sorted(grades, reverse=True)[:3]}")
    if words > BUDGET:
        problems.append(f"word budget exceeded: {words} > {BUDGET}")
    if problems:
        print("PROBLEMS:")
        for p in problems:
            print("  -", p)
        sys.exit(1)
    print("OK: no unexplained acronyms; every number traces to a source.")


if __name__ == "__main__":
    main()
