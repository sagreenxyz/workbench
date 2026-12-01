# Knowledge spaces

Maps for the Workbench **Knowledge Spaces** app. Each file is one complete map: concepts, prerequisite links, teaching order, sections, teaching rationale, glossary and challenges (practice questions). These maps also appear under **Library** in the Knowledge Spaces sidebar (or **Open from Library…**, Alt+O); the app downloads a map from the site when you open it. The repo copy lives at `library/knowledge-spaces/` and mirrors this folder. You can also use **Import from JSON…**, or open a folder of maps from your computer under **Local folder**. Because each map keeps its id, opening a newer version of a file offers **Replace**.

## Layout

```
knowledge-spaces/
├── README.md                        this index
└── nursing/                         nursing education
    ├── endocrine/                   hormone-producing glands
    │   └── thyroid.json
    ├── hematology/                  blood cells and clotting
    │   ├── coagulation.json
    │   └── cbc.json
    ├── fluid-electrolytes-renal/    water, electrolytes and kidney function
    │   └── bmp.json
    └── respiratory-acid-base/       oxygenation and acid–base balance
        └── abg.json
```

Files are grouped first by discipline (`nursing/`), then by body system. A map goes in the folder for the system it's mainly about, even when it touches others (the BMP includes acid–base and glucose, but it's mostly fluid, electrolytes and kidney function). Add a new body-system folder when a map doesn't fit an existing one, for example `cardiovascular/` or `neurological/`. File names are short and lowercase; the full title is inside each file.

## Maps

| Map | Id | Sections | Concepts (core + digressions) | Glossary terms | Challenges |
|---|---|---|---|---|---|
| [Thyroid Disorders: Nursing Care](nursing/endocrine/thyroid.json) | `kst-thyroid-nursing` | 7 | 29 + 4 | 54 | 62 |
| [Human Coagulation System](nursing/hematology/coagulation.json) | `kst-human-coagulation` | 6 | 33 + 5 | 61 | 71 |
| [Nursing Care and the CBC](nursing/hematology/cbc.json) | `kst-cbc-nursing` | 6 | 31 + 4 | 57 | 66 |
| [Nursing Care and the BMP](nursing/fluid-electrolytes-renal/bmp.json) | `kst-bmp-nursing` | 7 | 31 + 4 | 67 | 66 |
| [Nursing Care and the ABG](nursing/respiratory-acid-base/abg.json) | `kst-abg-nursing` | 6 | 27 + 4 | 52 | 58 |

## Adding a map

1. Put the file in the folder for its discipline and body system.
2. Add a row to the table above.
3. Keep the map's `space.id` unchanged when you revise it, so re-importing replaces the old version.
4. Copy the file (and this README) to the same path under `library/knowledge-spaces/` in the Workbench repo, so it appears in the app's Library after the next deploy.
