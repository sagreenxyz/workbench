# D446 Adult Health II: knowledge units → Library maps

`knowledge-units.json` is the course's knowledge-unit inventory (51 Lewis and Lilley chapters, 369 lectures, 2,263 units), with the Study Notes document and tab ids removed. `convert.py` turns each chapter into one Knowledge Spaces map:

- each lecture becomes a section, in lecture order;
- each knowledge unit becomes a concept: a short name (from `labels/<book>-<chapter>.txt`) as its label, and the unit's full wording plus its focus tag as its notes;
- prerequisites become links (one link to a missing unit is dropped, and links already implied by others are removed);
- the teaching order follows the lectures, adjusted only where a prerequisite comes later.

To rebuild after changing the source or a name:

```sh
cd tools/d446
python3 convert.py --strict            # writes raw/ (no coordinates); --strict fails on a missing name
npm --prefix ../.. run build
python3 layout.py ../../dist/index.html raw ../../library/knowledge-spaces/courses/d446-adult-health-ii
```

`layout.py` loads each map into the built app, which lays it out, and exports it with coordinates (it needs Playwright and Chrome). Map ids are `kst-d446-<book>-<chapter>`, so a rebuilt map replaces the old one when it's opened again.
