# Knowledge spaces

Maps for the Workbench **Knowledge Spaces** app. Each file is one complete map: concepts, prerequisite links, teaching order, sections, teaching rationale, glossary and challenges (practice questions). These maps also appear under **Library** in the Knowledge Spaces sidebar (or **Open from Library…**, Alt+O); the app downloads a map from the site when you open it. The repo copy lives at `library/knowledge-spaces/` and mirrors this folder. You can also use **Import from JSON…**, or open a folder of maps from your computer under **Local folder**. Because each map keeps its id, opening a newer version of a file offers **Replace**.

## Layout

```
knowledge-spaces/
├── README.md                        this index
├── nursing/                         nursing education, by topic
│   ├── endocrine/                   hormone-producing glands
│   │   └── thyroid.json
│   ├── hematology/                  blood cells and clotting
│   │   ├── coagulation.json
│   │   └── cbc.json
│   ├── fluid-electrolytes-renal/    water, electrolytes and kidney function
│   │   └── bmp.json
│   └── respiratory-acid-base/       oxygenation and acid–base balance
│       └── abg.json
└── courses/                         maps that follow a course's syllabus
    └── d446-adult-health-ii/        D446 Adult Health II: one map per assigned chapter
        ├── 01-perioperative/        e.g. lewis-18-preoperative-care.json
        ├── 02-cardiovascular/
        ├── 03-endocrine/
        ├── 04-hematologic-oncologic/
        ├── 05-musculoskeletal/
        ├── 06-neurological/
        └── 07-renal/
```

Topic maps are grouped first by discipline (`nursing/`), then by body system. A map goes in the folder for the system it's mainly about, even when it touches others (the BMP includes acid–base and glucose, but it's mostly fluid, electrolytes and kidney function). Add a new body-system folder when a map doesn't fit an existing one, for example `cardiovascular/` or `neurological/`. File names are short and lowercase; the full title is inside each file. Course maps go under `courses/<course>/`, in the course's own sections and order (`<book>-<chapter>-<title>.json`), because they follow a syllabus rather than a topic; a topic map and a course chapter can cover the same ground.

## Maps

### Nursing topics

| Map | Id | Sections | Concepts (core + digressions) | Glossary terms | Challenges |
|---|---|---|---|---|---|
| [Thyroid Disorders: Nursing Care](nursing/endocrine/thyroid.json) | `kst-thyroid-nursing` | 7 | 29 + 4 | 54 | 62 |
| [Human Coagulation System](nursing/hematology/coagulation.json) | `kst-human-coagulation` | 6 | 33 + 5 | 61 | 71 |
| [Nursing Care and the CBC](nursing/hematology/cbc.json) | `kst-cbc-nursing` | 6 | 31 + 4 | 57 | 66 |
| [Nursing Care and the BMP](nursing/fluid-electrolytes-renal/bmp.json) | `kst-bmp-nursing` | 7 | 31 + 4 | 67 | 66 |
| [Nursing Care and the ABG](nursing/respiratory-acid-base/abg.json) | `kst-abg-nursing` | 6 | 27 + 4 | 52 | 58 |

## D446 Adult Health II

One map per assigned Lewis and Lilley chapter, built from the course's knowledge-unit inventory (2,263 units). Each lecture is a section, each knowledge unit a concept with a short name (its full wording is in the notes), and the unit prerequisites are the links. These maps don't have pedagogical rationale, glossaries or challenges yet. Lilley Ch 28 (Diuretic Drugs) is also assigned in Section 7 (Renal) but appears once, under Cardiovascular. The source and the converter are in `tools/d446/` in the Workbench repo. These 51 maps are kept only in the repo (`library/knowledge-spaces/courses/`), not copied into the claude.ai Project, because of their size; open them from the app's Library.

### Section 1: Perioperative

| Map | Id | Lectures | Concepts |
|---|---|---|---|
| [Lewis Ch 18: Preoperative Care](courses/d446-adult-health-ii/01-perioperative/lewis-18-preoperative-care.json) | `kst-d446-lewis-18` | 8 | 46 |
| [Lewis Ch 19: Intraoperative Care](courses/d446-adult-health-ii/01-perioperative/lewis-19-intraoperative-care.json) | `kst-d446-lewis-19` | 8 | 41 |
| [Lewis Ch 20: Postoperative Care](courses/d446-adult-health-ii/01-perioperative/lewis-20-postoperative-care.json) | `kst-d446-lewis-20` | 6 | 41 |
| [Lilley Ch 11: General and Local Anesthetics](courses/d446-adult-health-ii/01-perioperative/lilley-11-general-and-local-anesthetics.json) | `kst-d446-lilley-11` | 6 | 38 |

### Section 2: Cardiovascular

| Map | Id | Lectures | Concepts |
|---|---|---|---|
| [Lewis Ch 35: Assessment: Cardiovascular System](courses/d446-adult-health-ii/02-cardiovascular/lewis-35-assessment-cardiovascular-system.json) | `kst-d446-lewis-35` | 11 | 95 |
| [Lewis Ch 36: Hypertension](courses/d446-adult-health-ii/02-cardiovascular/lewis-36-hypertension.json) | `kst-d446-lewis-36` | 8 | 62 |
| [Lewis Ch 37: Coronary Artery Disease and Acute Coronary Syndrome](courses/d446-adult-health-ii/02-cardiovascular/lewis-37-coronary-artery-disease-and.json) | `kst-d446-lewis-37` | 14 | 91 |
| [Lewis Ch 38: Heart Failure](courses/d446-adult-health-ii/02-cardiovascular/lewis-38-heart-failure.json) | `kst-d446-lewis-38` | 15 | 75 |
| [Lewis Ch 40: Inflammatory and Structural Heart Disorders](courses/d446-adult-health-ii/02-cardiovascular/lewis-40-inflammatory-and-structural-heart.json) | `kst-d446-lewis-40` | 7 | 42 |
| [Lewis Ch 41: Vascular Disorders](courses/d446-adult-health-ii/02-cardiovascular/lewis-41-vascular-disorders.json) | `kst-d446-lewis-41` | 7 | 36 |
| [Lilley Ch 22: Antihypertensive Drugs](courses/d446-adult-health-ii/02-cardiovascular/lilley-22-antihypertensive-drugs.json) | `kst-d446-lilley-22` | 3 | 32 |
| [Lilley Ch 23: Antianginal Drugs](courses/d446-adult-health-ii/02-cardiovascular/lilley-23-antianginal-drugs.json) | `kst-d446-lilley-23` | 3 | 30 |
| [Lilley Ch 24: Heart Failure Drugs](courses/d446-adult-health-ii/02-cardiovascular/lilley-24-heart-failure-drugs.json) | `kst-d446-lilley-24` | 2 | 23 |
| [Lilley Ch 26: Coagulation Modifier Drugs](courses/d446-adult-health-ii/02-cardiovascular/lilley-26-coagulation-modifier-drugs.json) | `kst-d446-lilley-26` | 3 | 30 |
| [Lilley Ch 27: Antilipemic Drugs](courses/d446-adult-health-ii/02-cardiovascular/lilley-27-antilipemic-drugs.json) | `kst-d446-lilley-27` | 2 | 21 |
| [Lilley Ch 28: Diuretic Drugs](courses/d446-adult-health-ii/02-cardiovascular/lilley-28-diuretic-drugs.json) | `kst-d446-lilley-28` | 2 | 20 |

### Section 3: Endocrine

| Map | Id | Lectures | Concepts |
|---|---|---|---|
| [Lewis Ch 52: Assessment: Endocrine System](courses/d446-adult-health-ii/03-endocrine/lewis-52-assessment-endocrine-system.json) | `kst-d446-lewis-52` | 7 | 46 |
| [Lewis Ch 53: Diabetes](courses/d446-adult-health-ii/03-endocrine/lewis-53-diabetes.json) | `kst-d446-lewis-53` | 12 | 103 |
| [Lewis Ch 54: Endocrine Problems](courses/d446-adult-health-ii/03-endocrine/lewis-54-endocrine-problems.json) | `kst-d446-lewis-54` | 10 | 76 |
| [Lilley Ch 30: Pituitary Drugs](courses/d446-adult-health-ii/03-endocrine/lilley-30-pituitary-drugs.json) | `kst-d446-lilley-30` | 1 | 10 |
| [Lilley Ch 31: Thyroid and Antithyroid Drugs](courses/d446-adult-health-ii/03-endocrine/lilley-31-thyroid-and-antithyroid-drugs.json) | `kst-d446-lilley-31` | 1 | 10 |
| [Lilley Ch 32: Antidiabetic Drugs](courses/d446-adult-health-ii/03-endocrine/lilley-32-antidiabetic-drugs.json) | `kst-d446-lilley-32` | 7 | 52 |
| [Lilley Ch 33: Adrenal Drugs](courses/d446-adult-health-ii/03-endocrine/lilley-33-adrenal-drugs.json) | `kst-d446-lilley-33` | 7 | 39 |

### Section 4: Hematologic/Oncologic

| Map | Id | Lectures | Concepts |
|---|---|---|---|
| [Lewis Ch 16: Cancer](courses/d446-adult-health-ii/04-hematologic-oncologic/lewis-16-cancer.json) | `kst-d446-lewis-16` | 8 | 51 |
| [Lewis Ch 33: Assessment: Hematologic System](courses/d446-adult-health-ii/04-hematologic-oncologic/lewis-33-assessment-hematologic-system.json) | `kst-d446-lewis-33` | 9 | 47 |
| [Lewis Ch 34: Hematologic Problems](courses/d446-adult-health-ii/04-hematologic-oncologic/lewis-34-hematologic-problems.json) | `kst-d446-lewis-34` | 9 | 66 |
| [Lilley Ch 45: Antineoplastic Drugs Part 1: Cancer Overview and Cell Cycle-Specific Drugs](courses/d446-adult-health-ii/04-hematologic-oncologic/lilley-45-antineoplastic-drugs-part-1.json) | `kst-d446-lilley-45` | 8 | 46 |
| [Lilley Ch 46: Antineoplastic Drugs Part 2: Cell Cycle-Nonspecific and Miscellaneous Drugs](courses/d446-adult-health-ii/04-hematologic-oncologic/lilley-46-antineoplastic-drugs-part-2.json) | `kst-d446-lilley-46` | 7 | 32 |
| [Lilley Ch 54: Anemia Drugs](courses/d446-adult-health-ii/04-hematologic-oncologic/lilley-54-anemia-drugs.json) | `kst-d446-lilley-54` | 6 | 30 |

### Section 5: Musculoskeletal

| Map | Id | Lectures | Concepts |
|---|---|---|---|
| [Lewis Ch 66: Assessment: Musculoskeletal System](courses/d446-adult-health-ii/05-musculoskeletal/lewis-66-assessment-musculoskeletal-system.json) | `kst-d446-lewis-66` | 9 | 39 |
| [Lewis Ch 67: Musculoskeletal Trauma and Orthopedic Surgery](courses/d446-adult-health-ii/05-musculoskeletal/lewis-67-musculoskeletal-trauma-and-orthopedic.json) | `kst-d446-lewis-67` | 8 | 47 |
| [Lewis Ch 68: Musculoskeletal Problems](courses/d446-adult-health-ii/05-musculoskeletal/lewis-68-musculoskeletal-problems.json) | `kst-d446-lewis-68` | 9 | 41 |
| [Lewis Ch 69: Arthritis and Connective Tissue Diseases](courses/d446-adult-health-ii/05-musculoskeletal/lewis-69-arthritis-and-connective-tissue.json) | `kst-d446-lewis-69` | 9 | 47 |
| [Lilley Ch 10: Analgesic Drugs](courses/d446-adult-health-ii/05-musculoskeletal/lilley-10-analgesic-drugs.json) | `kst-d446-lilley-10` | 9 | 43 |
| [Lilley Ch 12: Central Nervous System Depressants and Muscle Relaxants](courses/d446-adult-health-ii/05-musculoskeletal/lilley-12-central-nervous-system-depressants.json) | `kst-d446-lilley-12` | 8 | 31 |
| [Lilley Ch 44: Antiinflammatory and Antigout Drugs](courses/d446-adult-health-ii/05-musculoskeletal/lilley-44-antiinflammatory-and-antigout-drugs.json) | `kst-d446-lilley-44` | 7 | 31 |
| [Lilley Ch 47: Biologic Response-Modifying and Antirheumatic Drugs](courses/d446-adult-health-ii/05-musculoskeletal/lilley-47-biologic-response-modifying-and.json) | `kst-d446-lilley-47` | 8 | 35 |

### Section 6: Neurological

| Map | Id | Lectures | Concepts |
|---|---|---|---|
| [Lewis Ch 60: Assessment: Nervous System](courses/d446-adult-health-ii/06-neurological/lewis-60-assessment-nervous-system.json) | `kst-d446-lewis-60` | 7 | 42 |
| [Lewis Ch 62: Stroke](courses/d446-adult-health-ii/06-neurological/lewis-62-stroke.json) | `kst-d446-lewis-62` | 9 | 60 |
| [Lewis Ch 63: Chronic Neurologic Problems](courses/d446-adult-health-ii/06-neurological/lewis-63-chronic-neurologic-problems.json) | `kst-d446-lewis-63` | 9 | 65 |
| [Lewis Ch 64: Dementia and Delirium](courses/d446-adult-health-ii/06-neurological/lewis-64-dementia-and-delirium.json) | `kst-d446-lewis-64` | 7 | 43 |
| [Lewis Ch 65: Spinal Cord and Peripheral Nerve Problems](courses/d446-adult-health-ii/06-neurological/lewis-65-spinal-cord-and-peripheral.json) | `kst-d446-lewis-65` | 11 | 64 |
| [Lilley Ch 13: Central Nervous System Stimulants and Related Drugs](courses/d446-adult-health-ii/06-neurological/lilley-13-central-nervous-system-stimulants.json) | `kst-d446-lilley-13` | 7 | 35 |
| [Lilley Ch 14: Antiepileptic Drugs](courses/d446-adult-health-ii/06-neurological/lilley-14-antiepileptic-drugs.json) | `kst-d446-lilley-14` | 8 | 44 |
| [Lilley Ch 15: Antiparkinson Drugs](courses/d446-adult-health-ii/06-neurological/lilley-15-antiparkinson-drugs.json) | `kst-d446-lilley-15` | 8 | 42 |
| [Lilley Ch 18: Adrenergic Drugs](courses/d446-adult-health-ii/06-neurological/lilley-18-adrenergic-drugs.json) | `kst-d446-lilley-18` | 5 | 30 |
| [Lilley Ch 19: Adrenergic-Blocking Drugs](courses/d446-adult-health-ii/06-neurological/lilley-19-adrenergic-blocking-drugs.json) | `kst-d446-lilley-19` | 5 | 25 |
| [Lilley Ch 20: Cholinergic Drugs](courses/d446-adult-health-ii/06-neurological/lilley-20-cholinergic-drugs.json) | `kst-d446-lilley-20` | 5 | 28 |
| [Lilley Ch 21: Cholinergic-Blocking Drugs](courses/d446-adult-health-ii/06-neurological/lilley-21-cholinergic-blocking-drugs.json) | `kst-d446-lilley-21` | 5 | 24 |

### Section 7: Renal

| Map | Id | Lectures | Concepts |
|---|---|---|---|
| [Lewis Ch 50: Renal and Urologic Problems](courses/d446-adult-health-ii/07-renal/lewis-50-renal-and-urologic-problems.json) | `kst-d446-lewis-50` | 11 | 63 |
| [Lewis Ch 51: Acute Kidney Injury and Chronic Kidney Disease](courses/d446-adult-health-ii/07-renal/lewis-51-acute-kidney-injury-and.json) | `kst-d446-lewis-51` | 8 | 53 |

## Adding a map

1. Put the file in the folder for its discipline and body system.
2. Add a row to the table above.
3. Keep the map's `space.id` unchanged when you revise it, so re-importing replaces the old version.
4. Copy the file (and this README) to the same path under `library/knowledge-spaces/` in the Workbench repo, so it appears in the app's Library after the next deploy.
