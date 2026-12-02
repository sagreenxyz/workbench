"""Convert the D446 knowledge-unit inventory into one Knowledge Spaces map per chapter.

Each lecture becomes a section (group), each knowledge unit a concept (short name as the
label, full wording as the notes), prerequisites become links (redundant ones dropped), and
the teaching order follows the lectures. Short names come from labels/<book>-<ch>.txt
("L1.1<TAB or space>Name" per line). Output files have no coordinates; lay them out with
the app afterwards (layout.py).
"""
import json, re, heapq, pathlib, sys, collections

HERE = pathlib.Path(__file__).resolve().parent
SRC = HERE / "knowledge-units.json"
LABELS = HERE / "labels"
OUT = HERE / "raw"

def slug(s, words=5):
    w = re.sub(r"[^a-z0-9]+", " ", s.lower()).split()
    return "-".join(w[:words])

def load_labels(book, ch):
    f = LABELS / f"{book.lower()}-{ch}.txt"
    out = {}
    if f.exists():
        for line in f.read_text().splitlines():
            line = line.strip()
            if not line or line.startswith("#"): continue
            k, _, v = line.partition(" ")
            out[k.strip()] = v.strip()
    return out

def auto_label(text):
    t = re.split(r"[:;(]", text)[0].strip()
    w = t.split()
    return " ".join(w[:6]) if w else text[:40]

def kid(ku):  # "L1.2" -> "l1-2"
    return ku.lower().replace(".", "-")

def convert(ch, strict=False):
    book, num = ch["book"], ch["chapter"]
    labels = load_labels(book, num)
    kus = [(l, k) for l in ch["lectures"] for k in l["knowledge_units"]]
    known = {k["ku"] for _, k in kus}
    notes = []
    missing = [k["ku"] for _, k in kus if k["ku"] not in labels]
    if missing and strict:
        raise SystemExit(f"{book} {num}: no name for {missing[:8]}{'…' if len(missing) > 8 else ''}")
    extra = set(labels) - known
    if extra: notes.append(f"names for unknown units {sorted(extra)}")
    # Edges: drop dangling, then transitive reduction.
    adj = collections.defaultdict(set)
    for _, k in kus:
        for p in k["prerequisites"]:
            if p in known and p != k["ku"]: adj[p].add(k["ku"])
            elif p not in known: notes.append(f"dropped link to missing unit {p} (from {k['ku']})")
    def reach(u, skip):
        st = [x for x in adj[u] if x != skip]; seen = set()
        while st:
            x = st.pop()
            if x in seen: continue
            seen.add(x); st += adj[x]
        return seen
    red = [(u, v) for u in list(adj) for v in list(adj[u]) if v in reach(u, v)]
    for u, v in red: adj[u].discard(v)
    if red: notes.append(f"removed {len(red)} redundant link(s)")
    # Sequence: lecture order, kept wherever prerequisites allow (stable topological sort).
    order = {k["ku"]: i for i, (_, k) in enumerate(kus)}
    indeg = collections.Counter(v for u in adj for v in adj[u])
    heap = [(order[k], k) for k in order if indeg[k] == 0]; heapq.heapify(heap)
    seq = []
    while heap:
        _, u = heapq.heappop(heap); seq.append(u)
        for v in adj[u]:
            indeg[v] -= 1
            if indeg[v] == 0: heapq.heappush(heap, (order[v], v))
    assert len(seq) == len(order), "loop in prerequisites"
    moved = sum(1 for a, b in zip(seq, sorted(order, key=order.get)) if a != b)
    if moved: notes.append(f"teaching order adjusted for prerequisites ({moved} positions differ from lecture order)")
    # Labels: unique within the chapter.
    used = collections.Counter()
    items = []
    for l, k in kus:
        name = labels.get(k["ku"]) or auto_label(k["text"])
        base = name; n = 2
        while name.lower() in used:
            name = f"{base} ({n})"; n += 1
        used[name.lower()] += 1
        text = k["text"].strip()
        items.append({
            "id": kid(k["ku"]),
            "label": name,
            "group": f"l{l['lecture']}",
            "notes": f"{text}\n\nFocus: {k['group']}" if k.get("group") else text,
        })
    groups = [{"id": f"l{l['lecture']}", "label": l["title"]} for l in ch["lectures"]]
    doc = {
        "format": "workbench-knowledge-space", "version": 1,
        "space": {
            "id": f"kst-d446-{book.lower()}-{num}",
            "title": f"{book} Ch {num}: {ch['chapter_title']}",
            "description": (f"D446 Adult Health II, Section {ch['section']}: {ch['section_name']}. "
                            f"The knowledge units for {book} chapter {num}, {ch['chapter_title']}, in {len(ch['lectures'])} lectures "
                            f"(the sections of this map, in the order of the {l['location']['doc']}). Each concept's notes give the unit's full wording."),
            "orientation": "lr",
            "groups": groups,
            "items": items,
            "edges": [{"from": kid(u), "to": kid(v)} for u in sorted(adj, key=order.get) for v in sorted(adj[u], key=order.get)],
            "sequence": [kid(u) for u in seq],
        },
    }
    folder = f"{ch['section']:02d}-{slug(ch['section_name'].replace('/', ' '))}"
    name = f"{book.lower()}-{num:02d}-{slug(ch['chapter_title'], 4)}.json"
    return folder, name, doc, missing, notes

if __name__ == "__main__":
    data = json.loads(SRC.read_text())
    strict = "--strict" in sys.argv
    only = [a for a in sys.argv[1:] if not a.startswith("--")]
    OUT.mkdir(exist_ok=True)
    total_missing = 0
    for ch in data["chapters"]:
        key = f"{ch['book'].lower()}-{ch['chapter']}"
        if only and key not in only: continue
        folder, name, doc, missing, notes = convert(ch, strict)
        total_missing += len(missing)
        (OUT / folder).mkdir(exist_ok=True)
        (OUT / folder / name).write_text(json.dumps(doc, indent=2, ensure_ascii=False))
        print(f"{folder}/{name}: {len(doc['space']['items'])} concepts, {len(doc['space']['edges'])} links, {len(missing)} unnamed" + (f" · {'; '.join(notes)}" if notes else ""))
    print("unnamed total:", total_missing)
