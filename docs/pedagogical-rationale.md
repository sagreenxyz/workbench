# Pedagogical rationale for knowledge spaces

A knowledge space records *what* depends on *what*. It doesn't say *why* the designer grouped concepts the way they did or put them in a particular order. This guide covers writing that "why" down, so that:
- the design can be reviewed and defended;
- learners see the shape of what they're learning, since Present mode shows the rationale as an advance organizer;
- an AI model that extends the map keeps to the same reasoning.

The worked example is the **Human Coagulation System** map (`knowledge-spaces/nursing/physiology/coagulation.json` in the Project). Review it first.

## The three levels

| Level | Field | Question it answers | Shown in Present mode |
|---|---|---|---|
| Whole map | `space.rationale` | What principle organizes the sections and their order? | Overview slide, "How it's organized" |
| Section | `groups[].rationale` | Why do these concepts belong together as one unit? | Section slide, "Why these belong together" |
| Section | `groups[].placement` | Why does this section come where it does? | Section slide, "Why it comes here" (or "Why we return to it here") |
| Concept | `items[].placement` | Why is this concept taught at this point? | Concept slide, "Why now" |

In Design mode, edit the map rationale in the side panel's overview. Select a section for its two fields, or a concept for its "Why it comes here" field. The Groups panel lists what's still missing, with a **Write the next one** link. While presenting, press **W** (or use the footer toggle) to show or hide the rationale, for example when presenting to learners rather than reviewing with colleagues.

## What good rationale says

**For a section (why together):** name the single idea, question, mechanism or decision that unifies the concepts, then say what learners gain from meeting them as one unit. Useful framings:
- *one mechanism or story:* the concepts are steps of one process ("how the platelet plug forms");
- *one schema:* the concepts are organized by a single mental model ("clotting as a balance of accelerators and brakes");
- *one task:* the concepts all serve one practical decision ("interpreting a coagulation panel");
- *a contrast set:* the concepts are easiest to tell apart side by side (bleeding versus clotting disorders).

**For placement (why here):** point to the prerequisites, meaning what earlier material makes this possible, and to what it sets up next. Name the sequencing principle you're using:

| Principle | Meaning | Typical wording |
|---|---|---|
| Prerequisite readiness (KST) | Taught once everything it requires is mastered: it's in the learner's outer fringe | "After X, because it acts on X" |
| Advance organizer (Ausubel) | A big-picture idea first, so details attach to it | "Opens with the goal that every later concept serves" |
| Follow the process | Teach in the order things happen | "The first thing that happens after injury" |
| Normal before abnormal; structure before function | Physiology before pathology; the system before its failures | "Disorders are failures of steps already learned" |
| Simple to complex (elaboration) | A simpler model first, then a refinement | "Classic pathways first, then the cell-based model" |
| Concrete to abstract | Observable ideas before abstract ones | "The most concrete part of the system" |
| Contrast pairs | Place similar ideas next to each other to sharpen the differences between them | "After heparin, to contrast a fast injected drug with a slow oral one" |
| Mirror an earlier order | Applied sections follow the same path as the theory | "Same order as the physiology" |
| Just in time | Introduce a concept right before it's used | "Right after heparins, so both prerequisites are fresh" |
| Capstone last | Put the most integrative concept at the end | "Draws on the whole lab panel, so it comes last" |
| Spiral revisit (Bruner) | Return to a topic at greater depth | "Why we return to it here" on a revisited section |
| Point of curiosity (digressions) | An aside goes where the question naturally arises | "Right after the factor list, where the gap prompts the question" |

**Be honest about choices.** Prerequisites force some orders. Others are design choices. When the map's links don't require an order, say so ("by choice rather than necessity") and give the reason. Reviewers need to know what they're free to change.

**Avoid:**
- vague phrases ("logical flow", "builds on prior knowledge") that don't name *which* knowledge;
- restating the concept's label;
- claims the links don't support. If the rationale says "needs X", the map should have that link, or a path through it.

**Length:** one or two sentences per concept, two or three per section, and a short paragraph for the whole map.

## Keeping it current

The rationale describes an order, so it can go stale when the order changes. After you apply an optimized sequence in Matrix mode, Workbench logs a reminder in Output to review the "why here" notes. The rationale also travels with the space through JSON export, **Export for AI** and import, and the AI prompts ask models to write and maintain it.

## Worked example: Human Coagulation System

### Review notes

Writing the rationale showed two ordering problems inside sections, and both have been fixed in the map:
- **Lab assessment** listed D-dimer before PT/INR and aPTT. It now runs platelet count → PT/INR → aPTT → D-dimer and fibrinogen, the same order as the physiology.
- **Bleeding & clotting disorders** listed hemophilia before von Willebrand disease. It now runs von Willebrand disease → hemophilia → thrombophilia → DIC: primary hemostasis, then the cascade, then the brakes, then the whole system.

Judgment calls for you to confirm or change:
1. **Labs as one block, or spread through the physiology?** The map teaches all four tests together so learners can compare them and map each one to the step it measures. The alternative is just in time: PT/INR right after the extrinsic pathway, aPTT after the intrinsic pathway. That shortens the gap between learning a step and testing it, as the Matrix (DSM) view will show, but it loses the side-by-side comparison.
2. **Drugs before disorders.** The prerequisites don't require this order (see the drugs section's placement). It's chosen so that learners know the drugs used to treat the disorders. Putting disorders before drugs would let treatment be motivated by disease.
3. **Classic pathways before the cell-based model.** This is simple to complex. Some curricula teach the cell-based model first and treat the extrinsic, intrinsic and common pathways as a description of the lab tests.
4. **Vascular spasm** sits in primary hemostasis but nothing depends on it. It could be shortened to a mention in the purpose of hemostasis.

### Organizing rationale (the whole map)

The map follows the order in which the body stops bleeding, then turns to how clinicians measure it, change it with drugs and recognize when it fails. Normal physiology comes first (platelet plug, then fibrin clot, then the brakes and clean-up), because every later test, drug and disorder is explained as a change to one of those steps. Labs come before drugs and disorders so learners can read the numbers used to monitor drugs and diagnose disease. Within the applied sections, topics follow the same path as the physiology (platelets, cascade, fibrinolysis), so each new idea attaches to a step learners already know.

### Section 1: Primary hemostasis

**Why these belong together:** These concepts tell one story: how the vessel wall and platelets seal an injury within minutes, before any clotting factor is involved. Taught as one unit, they give learners a complete, concrete first model of hemostasis (a temporary plug) that the cascade later reinforces.

**Why it comes here:** First, because it is the first thing that happens after injury and the most concrete part of the system. It needs no other section, and it supplies the exposed tissue factor and activated platelet surface that the cascade builds on.

| # | Concept | Requires | Why it comes here |
|---|---|---|---|
| 1 | Purpose of hemostasis | — | Opens the map as an advance organizer: the goal (stop bleeding at the injury, keep blood fluid everywhere else) that every later concept serves. |
| 2 | Vascular spasm | Purpose of hemostasis | The first and simplest response to injury. It needs only the purpose of hemostasis, and it buys time for everything that follows. |
| 3 | Endothelium: anti- vs procoagulant | Purpose of hemostasis | Comes before the platelet steps, because the switch from an anticoagulant to a procoagulant surface explains why platelets stick only where the vessel is damaged. |
| 4 | Platelet basics | Purpose of hemostasis | Learners need to know what platelets are and what they carry before following what they do in adhesion, activation and aggregation. |
| 5 | Platelet adhesion | Endothelium: anti- vs procoagulant, Platelet basics | The first platelet step. It joins two earlier ideas: the exposed collagen and von Willebrand factor of the injured wall, and the platelet's receptors. |
| 6 | Platelet activation & secretion | Platelet adhesion | Follows adhesion because binding is what triggers activation, and the ADP and thromboxane A2 released here are what recruit more platelets. |
| 7 | Platelet aggregation | Platelet activation & secretion | Closes the section with the finished platelet plug, the outcome the platelet steps build toward and the target of antiplatelet drugs later. |

### Section 2: Coagulation cascade

**Why these belong together:** Every concept here leads to one outcome: generating thrombin and turning fibrinogen into a stable fibrin mesh. Grouping the factors, vitamin K, the pathways, thrombin and fibrin lets learners hold the cascade as a single mechanism instead of a list of numbered proteins. It closes with the cell-based model, which ties the cascade back to platelets.

**Why it comes here:** Follows primary hemostasis because secondary hemostasis reinforces the platelet plug, and the extrinsic pathway starts with tissue factor from the injured vessel. It must come before regulation, labs and drugs, since each of those acts on, measures or blocks a step of the cascade.

| # | Concept | Requires | Why it comes here |
|---|---|---|---|
| 8 | Coagulation factors | Purpose of hemostasis | Opens the cascade by introducing the players (numbered factors, inactive precursors, enzymes), so the pathways read as interactions between known players. |
| 9 | Why there's no factor VI *(digression)* | Coagulation factors | An optional aside placed right after the factor list, where the gap in the numbering is most likely to prompt the question. |
| 10 | Horseshoe crab clotting *(digression)* | Coagulation factors | Optional comparative biology, placed with the factors because it shows the same cascade logic in another animal. |
| 11 | Vitamin K & calcium | Coagulation factors | Comes before the pathways because the vitamin K–dependent factors and calcium are needed for them to work. It also lays the groundwork for warfarin. |
| 12 | How vitamin K got its name *(digression)* | Vitamin K & calcium | Optional history, placed right after vitamin K while the term is fresh. |
| 13 | Extrinsic (tissue factor) pathway | Vitamin K & calcium, Endothelium: anti- vs procoagulant | The first pathway taught because it is how clotting actually starts in the body: tissue factor from the injured vessel meets factor VII. |
| 14 | Intrinsic (contact) pathway | Vitamin K & calcium | Taught second: in the body it mainly amplifies thrombin generation, and following the extrinsic pathway lets learners contrast the two triggers before they converge. |
| 15 | Common pathway | Extrinsic (tissue factor) pathway, Intrinsic (contact) pathway | Comes after both pathways because it is where they converge on factor X; the classic Y-shaped model is complete only here. |
| 16 | Thrombin's actions | Common pathway | The central product of the cascade, placed right after the pathway that makes it. Its several actions explain amplification and set up the regulators. |
| 17 | Fibrin formation & stabilization | Thrombin's actions | The end point of the cascade: thrombin turns fibrinogen into fibrin, and factor XIII stabilizes the mesh. |
| 18 | Cell-based model of coagulation | Thrombin's actions, Platelet aggregation | Placed last on purpose: learners master the simpler classic pathways first, then refine them into the more accurate cell-based model, which ties platelets and the cascade together. |

### Section 3: Regulation & fibrinolysis

**Why these belong together:** These are the system's brakes and clean-up: natural anticoagulants that keep clotting at the injury site, and fibrinolysis that removes the clot once it has done its job. Together they frame hemostasis as a balance between clotting and anticlotting forces, the model needed to reason about both bleeding and thrombosis.

**Why it comes here:** After the cascade, because each regulator acts on a cascade product (antithrombin on thrombin and factor Xa, protein C and S on factors Va and VIIIa, plasmin on fibrin): the brake makes sense only once the engine is known. Before drugs and disorders, because heparin works through antithrombin, warfarin lowers protein C, and thrombophilias are failures of these brakes.

| # | Concept | Requires | Why it comes here |
|---|---|---|---|
| 19 | Antithrombin | Thrombin's actions | The first brake, right after thrombin because it inactivates thrombin and factor Xa. It is also how heparin works, which comes later. |
| 20 | Protein C and protein S | Thrombin's actions | The second brake. It needs thrombin (bound to thrombomodulin) to switch on, and it explains warfarin's early clotting risk and some thrombophilias. |
| 21 | Tissue factor pathway inhibitor | Common pathway | Completes the brakes by shutting down the trigger (tissue factor with factor VIIa), so learners see regulation at the start of the cascade as well as the end. |
| 22 | Fibrinolysis | Fibrin formation & stabilization | Ends the physiology with clot breakdown. It needs fibrin, and it leads to D-dimer and to thrombolytic drugs. |

### Section 4: Lab assessment

**Why these belong together:** Each test is a window onto one part of the system: platelet count for primary hemostasis, PT/INR and aPTT for the cascade, D-dimer and fibrinogen for clot formation and breakdown. Grouping them lets learners tie each result to the step it measures, so results are interpreted rather than memorized as normal ranges. The tests follow the same order as the physiology.

**Why it comes here:** After all of the physiology, because a test means something only once the step it measures is understood. Before drugs and disorders, because heparin is monitored with aPTT, warfarin with PT/INR, HIT shows up as a falling platelet count, and DIC is recognized from the whole panel.

| # | Concept | Requires | Why it comes here |
|---|---|---|---|
| 23 | Platelet count | Platelet basics | Opens the labs with the test for primary hemostasis, following the same order as the physiology sections. |
| 24 | PT/INR | Common pathway | Tests the extrinsic and common pathways. It comes before aPTT to match the order the pathways were taught, and it is needed for warfarin. |
| 25 | aPTT | Common pathway | Tests the intrinsic and common pathways. Contrasting it with PT/INR lets learners locate a defect, and it sets up heparin monitoring and hemophilia. |
| 26 | D-dimer and fibrinogen | Fibrinolysis | Closes the labs with tests of clot formation and breakdown, mirroring fibrinolysis as the last physiology step. Both are needed to recognize DIC. |

### Section 5: Antithrombotic drugs

**Why these belong together:** Each drug class targets a step learners already know: antiplatelets act on aggregation, heparins, warfarin and DOACs on the cascade, and thrombolytics on fibrinolysis. Taught as one unit, in the same order as the physiology, pharmacology becomes an application of mechanism, and each class's bleeding risk and monitoring test follow from its target.

**Why it comes here:** After the labs, because anticoagulant dosing is adjusted by aPTT and PT/INR. Before the disorders by choice rather than necessity: no disorder concept requires a drug concept, but learners meet the disorders already knowing the drugs used to treat them.

| # | Concept | Requires | Why it comes here |
|---|---|---|---|
| 27 | Antiplatelet drugs | Platelet aggregation | First, because they act on the earliest step (platelet aggregation), so the drugs follow the same path as the physiology. |
| 28 | Heparins | Antithrombin, aPTT | The first anticoagulant, because its mechanism is antithrombin, just learned, and unfractionated heparin is monitored with aPTT. |
| 29 | Heparin-induced thrombocytopenia | Heparins, Platelet count | Right after heparins: a heparin complication recognized by a falling platelet count, so both prerequisites are fresh. |
| 30 | Warfarin | PT/INR, Protein C and protein S | Follows heparin to contrast a fast injected drug with a slow oral one. It builds on vitamin K, PT/INR monitoring and protein C, the reason for bridging with heparin. |
| 31 | Warfarin and sweet clover *(digression)* | Warfarin | Optional history right after warfarin; the story of its discovery reinforces the vitamin K mechanism. |
| 32 | Direct oral anticoagulants | Warfarin | After warfarin because DOACs are easiest to understand by contrast: fixed dosing, no routine INR monitoring, and a single direct target. |
| 33 | Thrombolytics | Fibrinolysis | The last drug class, matching fibrinolysis as the last physiology step. It is the only class that dissolves an existing clot rather than preventing one. |

### Section 6: Bleeding & clotting disorders

**Why these belong together:** Each disorder is a failure at a specific point in the system: defective adhesion (von Willebrand disease), a missing factor (hemophilia), weakened brakes (thrombophilia) or system-wide consumption (DIC). Studying them together lets learners contrast bleeding with clotting and practice reasoning from a lab pattern back to the broken step.

**Why it comes here:** Last, because it is the most integrative section: DIC alone draws on four lab tests and on the balance between clotting and fibrinolysis. Ending here turns the physiology, labs and drugs into clinical reasoning, which is the goal of the map.

| # | Concept | Requires | Why it comes here |
|---|---|---|---|
| 34 | von Willebrand disease | Platelet adhesion | The first disorder because it is a defect of primary hemostasis (platelet adhesion), matching the physiology order. It also sets up the contrast with hemophilia. |
| 35 | Hemophilia A and B | aPTT | A missing cascade factor, recognized by a prolonged aPTT. Placed after von Willebrand disease so learners can contrast skin and mucosal bleeding with deep joint and muscle bleeding. |
| 36 | Hemophilia in European royalty *(digression)* | Hemophilia A and B | Optional history right after hemophilia, illustrating X-linked inheritance. |
| 37 | Thrombosis & thrombophilia | Protein C and protein S, Antithrombin | Turns from bleeding to clotting: failures of the brakes (antithrombin, protein C and S) learned in the regulation section. |
| 38 | Disseminated intravascular coagulation | D-dimer and fibrinogen, PT/INR, aPTT, Platelet count | The capstone: clotting and bleeding at the same time, recognized only by combining the whole lab panel, so it comes last. |

