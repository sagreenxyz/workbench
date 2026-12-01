import { nodeSize } from "./measure";
import { autoLayout, normalizeSequence, uid, type KsSpace } from "./model";

/** A small sample domain used the first time the app opens. Conceptual only. */
export function sampleSpace(): KsSpace {
  const items: [string, string, string][] = [
    ["metric", "Metric units", "Know the common units and how they relate: grams, milligrams, micrograms; liters and milliliters.\n\n- 1 g = 1000 mg\n- 1 mg = 1000 mcg\n- 1 L = 1000 mL"],
    ["fractions", "Fractions & decimals", "Move between fractions, decimals and percentages, and round correctly."],
    ["convert", "Unit conversion", "Convert a quantity from one unit to another by multiplying or dividing by the right factor."],
    ["ratio", "Ratio & proportion", "Set up and solve a proportion such as a : b = c : x."],
    ["labels", "Reading medication labels", "Find the drug name, strength (concentration) and form on a label."],
    ["dho", "Desired over have", "Use the formula: amount to give = (desired dose ÷ dose on hand) × quantity."],
    ["dimensional", "Dimensional analysis", "Chain conversion factors so the unwanted units cancel, leaving the units you need."],
    ["weight", "Weight-based dosing", "Calculate a dose from an ordered amount per kilogram of body weight."],
    ["reconstitute", "Reconstituting powders", "Add the stated diluent to a powdered drug and work out the resulting concentration."],
    ["ivrate", "IV flow rate (mL/hr)", "Find the hourly rate for an infusion pump from total volume and time."],
    ["ivdrip", "IV drip rate (gtt/min)", "For gravity tubing: drops per minute = volume (mL) × drop factor (gtt/mL) ÷ time (min)."],
    ["peds", "Safe dose range checks", "Compare an ordered dose with a reference range calculated from the patient's weight."],
    ["whymetric", "Why one unit system?", "A single decimal-based system makes conversions predictable and reduces errors.\n\n- Household and older apothecary units still turn up in home settings"],
    ["estimate", "Estimate before you calculate", "Ballpark the answer first, so a misplaced decimal point stands out when you check your result."],
  ];
  const digressions = new Set(["whymetric", "estimate"]);
  const edges: [string, string][] = [
    ["metric", "convert"],
    ["fractions", "convert"],
    ["fractions", "ratio"],
    ["convert", "dho"],
    ["labels", "dho"],
    ["ratio", "dho"],
    ["convert", "dimensional"],
    ["ratio", "dimensional"],
    ["dimensional", "weight"],
    ["dho", "weight"],
    ["dho", "reconstitute"],
    ["labels", "reconstitute"],
    ["dimensional", "ivrate"],
    ["ivrate", "ivdrip"],
    ["weight", "peds"],
    ["metric", "whymetric"],
    ["dho", "estimate"],
  ];
  const ids = new Map(items.map(([key]) => [key, uid()]));
  const space: KsSpace = {
    id: uid("s"),
    title: "Dosage Calculation Foundations",
    description: "A sample map of the skills that build toward medication dosage calculations.",
    items: items.map(([key, label, notes], i) => ({
      id: ids.get(key)!,
      label,
      notes,
      x: 0,
      y: i * 10,
      ...(digressions.has(key) ? { kind: "digression" as const } : {}),
    })),
    edges: edges.map(([a, b]) => ({ from: ids.get(a)!, to: ids.get(b)! })),
    sequence: [],
    updated: Date.now(),
  };
  autoLayout(space, { size: (it) => nodeSize(it.label) });
  space.sequence = normalizeSequence(space);
  return space;
}
