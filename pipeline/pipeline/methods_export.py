"""METHODS.md -> web/public/data/methods.json (contract §8)."""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
REF_KEY = re.compile(r"\[([a-z0-9]+(?:;\s*[a-z0-9]+)*)\]")
DOI = re.compile(r"doi:(10\.\S+?)(?=\s|;|$)")
URL = re.compile(r"https?://\S+")


def ref_keys(text: str) -> list[str]:
    keys = []
    for m in REF_KEY.finditer(text):
        keys += [k.strip() for k in m.group(1).split(";")]
    return list(dict.fromkeys(keys))


def parse_refs(block: str) -> dict:
    refs = {}
    for line in block.splitlines():
        m = re.match(r"- \[([a-z0-9]+)\]\s*(.+)", line)
        if not m:
            continue
        body = m.group(2).strip()
        doi = DOI.search(body)
        url = URL.search(body)
        refs[m.group(1)] = {
            "citation": body,
            "url": url.group(0) if url else (f"https://doi.org/{doi.group(1)}" if doi else None),
            "doi": doi.group(1) if doi else None,
        }
    return refs


def parse_section(sid: str, body: str) -> dict:
    title = re.search(r"^## (.+)$", body, re.M).group(1).strip()
    latex = [m.strip() for m in re.findall(r"\$\$(.+?)\$\$", body, re.S)]
    params, assumptions, limitations = [], [], []
    for line in body.splitlines():
        cells = [c.strip() for c in line.strip().strip("|").split("|")] if line.startswith("|") else []
        if len(cells) == 3 and cells[0] not in ("Simbol",) and not set(cells[0]) <= set("- "):
            params.append({"symbol": cells[0], "desc": cells[1], "default": cells[2],
                           "unit": "", "source_ref": ", ".join(ref_keys(cells[2]))})
        elif line.startswith("- "):
            assumptions.append(line[2:].strip())
        elif re.match(r"\d+\. ", line) and sid == "limitations":
            limitations.append(re.sub(r"^\d+\. ", "", line).strip())
    return {"id": sid, "title": title, "latex": latex, "params": params,
            "assumptions": assumptions, "limitations": limitations, "refs": ref_keys(body)}


def export(md: str) -> dict:
    main, _, ref_block = md.partition("## Referensi")
    parts = re.split(r"<!-- id: (\w+) -->", main)[1:]
    sections = [parse_section(parts[i], parts[i + 1]) for i in range(0, len(parts), 2)]
    return {"sections": sections, "refs": parse_refs(ref_block)}


def main() -> None:
    out = ROOT / "web" / "public" / "data" / "methods.json"
    data = export((ROOT / "METHODS.md").read_text())
    out.write_text(json.dumps(data, ensure_ascii=False, indent=1))
    print(f"methods.json: {len(data['sections'])} sections, {len(data['refs'])} refs")


if __name__ == "__main__":
    main()
