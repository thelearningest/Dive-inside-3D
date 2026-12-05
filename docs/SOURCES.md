# Scientific Sources & Fact-Check Reference

Verified on 2026-12-05 for the **Dive inside** demo flow, second subject (gear pair), and stretch topic (Earth's seasons). Use this sheet to review tutor narration, Flash builder output, and the 3-minute demo video's "how we checked it" segment.

---

## 1. Human Circulation (`circulation()`)

**Primary source:** OpenStax *Anatomy and Physiology 2e*, Chapter 19 (*The Cardiovascular System: The Heart* — §19.1 *Heart Anatomy* and §19.3 *Cardiac Cycle*): https://openstax.org/books/anatomy-and-physiology-2e/pages/19-1-heart-anatomy

### Verified blood-flow sequence (double circuit)
1. **Body capillaries** — tissues consume oxygen and release carbon dioxide; blood becomes oxygen-poor.
2. **Vena cava** (superior and inferior venae cavae) — returns oxygen-poor blood from the body to the heart.
3. **Right atrium** — upper right receiving chamber for systemic venous blood.
4. *(Tricuspid / right atrioventricular valve)* — prevents backflow from the right ventricle into the right atrium.
5. **Right ventricle** — lower right pumping chamber; sends oxygen-poor blood into the pulmonary circuit.
6. *(Pulmonary semilunar valve)* — prevents backflow from the pulmonary trunk into the right ventricle.
7. **Pulmonary artery** (pulmonary trunk splitting into left and right pulmonary arteries) — carries **oxygen-poor** blood away from the heart to the lungs (the adult exception where an artery carries deoxygenated blood).
8. **Lungs (pulmonary capillaries)** — gas exchange across alveoli: CO₂ diffuses out to be exhaled and O₂ diffuses into the blood.
9. **Pulmonary veins** — four veins carrying **oxygen-rich** blood back to the heart (the adult exception where veins carry oxygenated blood).
10. **Left atrium** — upper left receiving chamber for oxygenated blood from the lungs.
11. *(Mitral / bicuspid / left atrioventricular valve)* — prevents backflow from the left ventricle into the left atrium.
12. **Left ventricle** — thickest-walled chamber; generates high pressure to pump oxygen-rich blood through the entire systemic circuit.
13. *(Aortic semilunar valve)* — prevents backflow from the aorta into the left ventricle.
14. **Aorta** — largest systemic artery; distributes oxygen-rich blood to systemic arteries and back to **body capillaries**.

### Structural context
- **Septum (interatrial & interventricular septum):** Muscular wall separating the right (oxygen-poor) and left (oxygen-rich) sides so blood does not mix.
- **Heartbeat order:** Both atria contract together first, pushing blood into the ventricles; then both ventricles contract together to eject blood into the pulmonary artery and aorta.

### Honest simplification note (for the tutor)
> `circulation()` shows a flat, simplified map so you can follow both loops at once: it leaves out the heart's one-way doors (valves) and uses blue vs. red blood cells to show blood with less oxygen vs. fresh oxygen (real blood is dark red, not bright blue).

---

## 2. Animal Cell vs. Real Heart Muscle Cell (`cell()`)

**Primary sources:**
- OpenStax *Anatomy and Physiology 2e*, §10.7 *Cardiac Muscle Tissue* & §19.2 *Cardiac Muscle and Electrical Activity*: https://openstax.org/books/anatomy-and-physiology-2e/pages/19-2-cardiac-muscle-and-electrical-activity
- OpenStax *Biology 2e*, §4.3 *Eukaryotic Cells*: https://openstax.org/books/biology-2e/pages/4-3-eukaryotic-cells

### Verified facts
- **Why a real heart muscle cell (cardiomyocyte) differs from a textbook animal cell:**
  - Cardiomyocytes are **striated** (organized into repeating contractile units called **sarcomeres**) and **branched**, forming an interlocked 3D network.
  - Adjacent cardiomyocytes connect end-to-end at **intercalated discs**, which contain **desmosomes** (mechanical anchors so cells don't pull apart during contraction) and **gap junctions** (electrical channels allowing ions to pass rapidly so the heart contracts as a coordinated syncytium).
  - Cardiomyocytes usually have **one central nucleus** (occasionally two) and are **densely packed with mitochondria** because the heart relies almost entirely on aerobic ATP production without fatiguing.
- **Key organelle roles in `cell()`:**
  - **Cell membrane:** Selective phospholipid bilayer controlling what enters and leaves the cell.
  - **Nucleus (and nucleolus):** Double-membrane compartment storing the cell's DNA; the nucleolus assembles ribosomal subunits.
  - **Mitochondria:** Power aerobic respiration to generate ATP.
  - **Endoplasmic reticulum (rough/smooth) & Golgi apparatus:** Synthesize, fold, modify, and package proteins and lipids.

### Capillary wall (rehearsed dive from `body capillaries`)
- **Source:** OpenStax *Anatomy and Physiology 2e*, §20.1 *Structure and Function of Blood Vessels*: https://openstax.org/books/anatomy-and-physiology-2e/pages/20-1-structure-and-function-of-blood-vessels
- A capillary wall is a single layer of endothelial cells on a basement membrane, so it is one cell thick. That thin wall is what lets oxygen, nutrients and carbon dioxide pass between the blood and the body's tissues.
- Endothelial cells are ordinary nucleated cells, so diving from the cell into its `nucleus` and then DNA stays accurate. Red blood cells have no nucleus, so a dive into DNA must never start from a red blood cell.

### Ready-to-say disclaimer copy (for Dive inside step 2)
> "Quick honesty check: this is a simplified animal cell so its inner parts are easy to see. A real heart muscle cell is branched, packed with tiny power packs called mitochondria for energy, and locked tightly to its neighbors so the whole heart squeezes together."

---

## 3. DNA Structure & Complementary Base Pairing (`dna()`)

**Primary source:** OpenStax *Biology 2e*, §14.2 *DNA Structure and Sequencing* and §14.3 *Basics of DNA Replication*: https://openstax.org/books/biology-2e/pages/14-2-dna-structure-and-sequencing

### Verified facts
- **Backbone:** Two antiparallel **sugar-phosphate backbones** (deoxyribose sugar + phosphate groups, running 5′→3′ and 3′→5′).
- **Complementary base pairing & hydrogen bonds:**
  - **Adenine (A)** (purine, double ring) pairs with **Thymine (T)** (pyrimidine, single ring) via **2 hydrogen bonds**.
  - **Guanine (G)** (purine, double ring) pairs with **Cytosine (C)** (pyrimidine, single ring) via **3 hydrogen bonds**.
- **Unzipping (`d.unzip()`):** During replication, helicase breaks the hydrogen bonds between paired bases so the two strands separate and each strand acts as a template for a new complementary strand.
- **Stage note:** Keep `dna()` sequences short (6–8 base pairs) or use `d.unzip()` so the base pairs stay visually clean and clickable.

---

## 4. DNA Nucleobases — Verified Canonical SMILES (`molecule({ smiles })`)

**Primary source:** PubChem Compound Database (canonical biologically predominant amino/lactam tautomers).  
**Parser check:** All four Kekulé SMILES below were verified directly against `public/draw-stage/stage-worker.js` (`parseSmiles` + `moleculeFrom` + VSEPR 3D coordinate builder) on 2026-12-05 — **0 warnings, 0 NaN coordinates, exact molecular formulas**.

| Base | Class | Formula | PubChem CID | Verified Kekulé SMILES (preferred for `molecule()`) | Atoms / Bonds in `stage-worker.js` | Aromatic equivalent |
|---|---|---|---|---|---|---|
| **Adenine (A)** | Purine | C₅H₅N₅ | [CID 190](https://pubchem.ncbi.nlm.nih.gov/compound/190) | `NC1=NC=NC2=C1N=CN2` | 15 atoms, 16 bonds (20 cyl) | `Nc1ncnc2[nH]cnc12` |
| **Thymine (T)** | Pyrimidine | C₅H₆N₂O₂ | [CID 1135](https://pubchem.ncbi.nlm.nih.gov/compound/1135) | `CC1=CNC(=O)NC1=O` | 15 atoms, 15 bonds (18 cyl) | — |
| **Guanine (G)** | Purine | C₅H₅N₅O | [CID 135398634](https://pubchem.ncbi.nlm.nih.gov/compound/135398634) | `C1=NC2=C(N1)C(=O)NC(=N2)N` | 16 atoms, 17 bonds (21 cyl) | `Nc1nc2[nH]cnc2c(=O)[nH]1` |
| **Cytosine (C)** | Pyrimidine | C₄H₅N₃O | [CID 597](https://pubchem.ncbi.nlm.nih.gov/compound/597) | `C1=C(NC(=O)N=C1)N` | 13 atoms, 13 bonds (16 cyl) | `Nc1cc[nH]c(=O)n1` |

> **Why Kekulé SMILES are preferred in OpenClicky's `molecule()`:** In `stage-worker.js`, lowercase aromatic bonds (`order = 1.5`) render every ring bond as a double cylinder, which makes fused purine rings look cluttered (26–28 cylinders). Explicit Kekulé SMILES (matching OpenClicky's own built-in `caffeine` entry) produce exact hydrogen counts and clean alternating single/double bonds (16–21 cylinders).

### Reference simple molecules (Phase 2 test & VSEPR checks)
Cross-checked from `reference/docs/prototype-decisions.md`:
- **Methane (CH₄):** 4 C–H single bonds, symmetric **tetrahedral** geometry, **~109.5°** H–C–H bond angles, nonpolar overall.  
  *Sources:* [OpenStax Chemistry 2e §7.6](https://openstax.org/books/chemistry-2e/pages/7-6-molecular-structure-and-polarity), [UT Austin VSEPR](https://mccord.cm.utexas.edu/courses/vsepr/tetrahedral.php).
- **Water (H₂O):** Bent geometry, **~104.5°** (two lone pairs on oxygen compress the H–O–H angle below 109.5°).
- **Carbon dioxide (CO₂):** Linear geometry, **180°**.

---

## 5. Second Subject & Stretch Facts (Mechanics & Astronomy)

Cross-checked against `reference/docs/prototype-decisions.md` (read 2026-12-04):

### External gear pair (`mechanism()`)
- **Reduction ratio:** `R = N_driven / N_driver` (driven teeth divided by driver teeth). Always state which convention is used (some texts define the reciprocal train value `N_driver / N_driven`).
- **Speed relationship:** Output angular speed magnitude `ω_out = ω_in / R = ω_in × (N_driver / N_driven)`. A smaller gear driving a larger gear slows speed down; a larger gear driving a smaller gear speeds it up.
- **Torque relationship:** Ideal output torque `τ_out = τ_in × R` (reduced in real systems by friction/efficiency). Speed and torque trade off inversely for constant power (`P = τ · ω`).
- **Direction of rotation:** Every external mesh **reverses** rotation direction when viewed from the same side (clockwise driver turns counter-clockwise driven gear).
- **Example check (60-tooth driver A → 30-tooth driven B):** `R = 30 / 60 = 0.5`, so gear B spins at **2×** gear A's speed in the **opposite** direction, with **½** the ideal torque. *(Note: the Harvey Mudd E11 slide 27 multiple-choice options contain a unit/calculation discrepancy at 100 rev/s & 5 W where exact ideal torque is `5 / (2π × 200) ≈ 0.00398 N·m`; use the power equation `P = 2π f τ` directly.)*
- **Sources:**
  - [Jönköping University, Applied Mechanics — Transmissions](https://mechanics.ju.se/MachineElements/transmissions.html)
  - [UC San Diego MAE 3 — Gear Ratios](https://mae3.eng.ucsd.edu/machine-design/gear-ratios)
  - [Purdue Hardware Store Science — Gear Practice Problems](https://www.purdue.edu/hardware-store-science/wp-content/uploads/2021/09/12.5b-Practice-Problems-Answer-Key.pdf#page=4)
  - [Harvey Mudd E11, Lecture 13 Slide 27](https://pages.hmc.edu/harris/class/e11/fall10/lecture13-motors.pdf#page=27)

### Earth's seasons (stretch)
- **Axial tilt (obliquity):** **~23.44° measured from the perpendicular** to Earth's orbital plane (equivalent to the angle between Earth's equatorial plane and its orbital plane — *not* 23.44° from the orbital plane itself).
- **Why seasons happen:** As Earth orbits the Sun with its axis pointing roughly toward Polaris, each hemisphere alternately tilts toward the Sun, receiving more direct sunlight (higher solar noon elevation `90° − |latitude − declination|`) and longer daylight hours.
- **Sources:**
  - [NASA Earth Fact Sheet](https://nssdc.gsfc.nasa.gov/planetary/factsheet/earthfact.html)
  - [NASA Space Place — Seasons](https://spaceplace.nasa.gov/seasons/en/)
  - [NOAA Solar Position Equations](https://gml.noaa.gov/grad/solcalc/solareqns.PDF)

---

## 6. Interactive Demo & Testing Questions

Use these exact questions to test Phase 2 (Flash builder), Phase 3 (Live voice), Phase 4 (clicks + Dive inside), and live rehearsal.

### A. Phase 2 quick smoke tests (typed input → Flash builder)
1. `"Show me methane"`  
   *Expect:* `molecule(..., { name: 'methane' })` — tetrahedral CH₄ with 4 C–H bonds at 109.5°, no misaligned rods.
2. `"Show me how blood moves through my body"`  
   *Expect:* `circulation(...)` — lungs, 4 chambers, body loop, moving blue→red blood cells, 10 clean non-duplicated labels.
3. `"Show me a gear pair where a big gear drives a small gear"`  
   *Expect:* `mechanism(...)` — meshing gears rotating in opposite directions, smaller gear spinning faster.
4. `"Show me an animal cell"`  
   *Expect:* `cell(...)` — cut-open cell building organelle by organelle with clickable labels (`nucleus`, `mitochondrion`, etc.).
5. `"Show me DNA unzipping to copy itself"`  
   *Expect:* `dna(...)` with a short sequence (6–8 bp) + `d.unzip()` showing complementary A–T and G–C pairs cleanly.
6. `"Show me an adenine molecule"`  
   *Expect:* `molecule(..., { smiles: 'NC1=NC=NC2=C1N=CN2' })` — crisp fused purine double ring (C₅H₅N₅).

### B. Main Demo Flow — "Dive inside" (4 levels, voice + clicks)

| Level | Say / type | Action on 3D model | Expected model & tutor behavior |
|---|---|---|---|
| **1. Body** | *"How does blood run through my vessels?"* | Drag to rotate; wait for final click checkpoint | `circulation()` builds & animates. Tutor narrates loop step by step, notes flat-schematic simplification, asks a click checkpoint (e.g., *"Click the tiny vessels where blood hands its oxygen to your body."*). |
| **1 → 2** | Click **`body capillaries`**, then ask: *"What's inside?"* | Click `body capillaries` | Tutor confirms (1–2 sentences), calls `build_model` for a cell from the capillary wall, builds `cell()`, says the wall is one cell thick so oxygen passes through, and that it is drawn as a simplified animal cell. |
| **1 → 2 (generality check)** | Click a different part, such as **`aorta`** or **`left ventricle`**, then ask: *"What's inside?"* | Click that part | The builder picks the real next scale for that part (a cell from the artery wall, or a heart muscle cell), with no scripted answer. |
| **2 → 3** | Click **`nucleus`**, then ask: *"What's inside?"* | Click `nucleus` | Tutor explains the nucleus holds DNA, calls `build_model` for DNA, builds short `dna()` and runs `d.unzip()`, explaining A–T (2 H-bonds) and G–C (3 H-bonds). |
| **3 → 4** | Click a **base** (e.g. **Adenine**), then ask: *"What is that made of?"* | Click base | Tutor names the base & its partner, calls `build_model` for its molecule, and builds `molecule({ smiles: 'NC1=NC=NC2=C1N=CN2' })` (or T/G/C SMILES). |

### C. Second Subject Demo (non-biology)
- **Ask:** *"Show me how a small gear driving a big gear trades speed for torque."*
- **Follow-up click:** Click the **smaller (driver) gear** → *"Why is this one spinning faster?"*
- **Follow-up question:** *"Why do they spin in opposite directions?"*

### D. Edge-case & Reliability Tests (Phases 3–4)
- **Click Q&A mid-exploration:** On `circulation()`, click `pulmonary artery` and check the tutor notes it is the artery that carries **oxygen-poor** blood to the lungs (1–2 sentences, no unwanted `build_model` call).
- **Barge-in / interrupt:** While the tutor is speaking step 2, hold to talk and say *"Wait, stop—what does the septum do?"* → verify audio flushes cleanly and tutor answers about the septum.
- **Wrong-part click on checkpoint:** When asked to click the chamber that pumps blood to the body (`left ventricle`), deliberately click `right atrium` → verify the tutor gently nudges without sounding harsh.
- **Loud-room typed backup:** Type `"Show me guanine"` in the bottom input → verify it builds `C1=NC2=C(N1)C(=O)NC(=N2)N` without needing the mic.
