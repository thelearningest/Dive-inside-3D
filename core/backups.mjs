// Dive inside — Verified 503/429 backup step programs.
//
// Always call real Gemini Flash first. Only if Flash fails with a transient
// 429/503/500 (after retry) do we fall back to a matching verified step
// program grounded in docs/SOURCES.md so live demos never stall on stage.

const CIRCULATION_BACKUP = `step(1); // The pump
say('This simplified diagram starts with the heart, a four-chamber pump split down the middle by the septum so both sides stay separate.');
const fh = Math.round(H * 0.66), fw = Math.min(Math.round(W * 0.72), Math.round(fh * 1.28)), x = Math.round((W - fw) / 2), y = Math.round(H * 0.08);
const c = circulation(x, y, fw, fh, { labels: false, beat: 62, lap: 11, cells: 6 });
c.part('lungs').hide({ secs: 0.05 });
c.part('vena cava').hide({ secs: 0.05 });
c.part('pulmonary artery').hide({ secs: 0.05 });
c.part('lung capillaries').hide({ secs: 0.05 });
c.part('pulmonary veins').hide({ secs: 0.05 });
c.part('aorta').hide({ secs: 0.05 });
c.part('body capillaries').hide({ secs: 0.05 });
c.part('oxygen-poor blood').hide({ secs: 0.05 });
c.part('oxygen-rich blood').hide({ secs: 0.05 });
c.label('right ventricle', 'right ventricle');
c.label('left ventricle', 'left ventricle');
step(2); // Return trip to the lungs
say('Used blood returns from the body through the vena cava, and the right ventricle pumps it up the pulmonary artery to the lungs for fresh oxygen.');
c.part('vena cava').show();
c.part('body capillaries').show();
c.part('pulmonary artery').show();
c.part('lungs').show();
c.part('lung capillaries').show();
c.part('oxygen-poor blood').show();
c.label('vena cava', 'vena cava');
c.label('pulmonary artery', 'pulmonary artery');
c.label('lungs', 'lungs');
step(3); // High-pressure body loop
say('Fresh oxygen-rich blood returns through the pulmonary veins and the left ventricle pushes it out the aorta to your whole body. Next, click the left ventricle to dive inside a cell.');
c.part('pulmonary veins').show();
c.part('aorta').show();
c.part('oxygen-rich blood').show();
c.label('pulmonary veins', 'pulmonary veins');
c.label('aorta', 'aorta');
c.label('body', 'body');`;

const ANIMAL_CELL_BACKUP = `step(1); // Cut-open shell
say('Quick honesty check: this is a simplified animal cell so its parts are clear, wrapped in an outer membrane that controls what enters and leaves.');
const fh = Math.round(H * 0.66), fw = Math.min(Math.round(W * 0.72), Math.round(fh * 1.28)), x = Math.round((W - fw) / 2), y = Math.round(H * 0.08);
const cl = cell(x, y, fw, fh, { type: 'animal', labels: false });
cl.part('nucleus').hide({ secs: 0.05 });
cl.part('nucleolus').hide({ secs: 0.05 });
cl.part('rough ER').hide({ secs: 0.05 });
cl.part('smooth ER').hide({ secs: 0.05 });
cl.part('Golgi body').hide({ secs: 0.05 });
cl.part('mitochondrion').hide({ secs: 0.05 });
cl.part('lysosome').hide({ secs: 0.05 });
cl.part('vesicle').hide({ secs: 0.05 });
cl.part('ribosomes').hide({ secs: 0.05 });
cl.part('centrioles').hide({ secs: 0.05 });
cl.label('membrane', 'membrane');
step(2); // The control center
say('Inside sits the nucleus, storing the cell DNA instructions, with the dense nucleolus tucked at its center.');
cl.part('nucleus').show();
cl.part('nucleolus').show();
cl.label('nucleus', 'nucleus');
cl.label('nucleolus', 'nucleolus');
step(3); // Power and assembly
say('Real heart muscle cells pack in many mitochondria for steady energy, alongside the rough ER and Golgi body. Next, click the nucleus to zoom inside DNA.');
cl.part('mitochondrion').show();
cl.part('rough ER').show();
cl.part('smooth ER').show();
cl.part('Golgi body').show();
cl.part('lysosome').show();
cl.part('vesicle').show();
cl.part('ribosomes').show();
cl.part('centrioles').show();
cl.label('mitochondrion', 'mitochondrion');
cl.label('rough ER', 'rough ER');
cl.label('Golgi body', 'Golgi body');`;

const DNA_BACKUP = `step(1); // A short double helix
say('Zooming inside the nucleus, we look at a short 8-base stretch of DNA so the twisted double backbone and paired rungs stay easy to see.');
const fh = Math.round(H * 0.66), fw = Math.min(Math.round(W * 0.72), Math.round(fh * 1.28)), x = Math.round((W - fw) / 2), y = Math.round(H * 0.08);
const d = dna(x, y, fw, fh, { sequence: 'ATGCGTAC', labels: false });
d.label('backbone', 'backbone');
d.label('A', 'adenine');
d.label('T', 'thymine');
step(2); // Unzipping the strands
say('To read or copy the code, the helix untwists and unzips down the middle, exposing each base along the two strands.');
d.unzip();
d.label('G', 'guanine');
d.label('C', 'cytosine');
step(3); // Matching new partners
say('Free bases snap in by matching pairs, adenine with thymine and guanine with cytosine, building two identical strands. Next, click adenine to inspect its 3D atoms.');
d.copy();
d.label('new', 'new strand');`;

function makeBaseBackup(name, smiles, partner, bonds, ringDesc) {
  return `step(1); // ${name} ring structure
say('Zooming into a single ${name.toLowerCase()} base shows its true 3D bond angles, built around a flat ${ringDesc} of carbon and nitrogen atoms.');
const fh = Math.round(H * 0.66), fw = Math.min(Math.round(W * 0.72), Math.round(fh * 1.28)), x = Math.round((W - fw) / 2), y = Math.round(H * 0.08);
const m = molecule(x, y, fw, fh, { smiles: '${smiles}', labels: false });
m.label('C', 'carbon');
m.label('N', 'nitrogen');
step(2); // The bonding edge
say('Turning to the outer nitrogen and hydrogen atoms shows the edge that forms ${bonds} hydrogen bonds with ${partner} across the DNA ladder. Next, try asking about ${partner} to see its matching shape.');
m.label('H', 'hydrogen');
m.view({ tilt: 18, turn: 24, zoom: 1.2 });`;
}

const ADENINE_BACKUP = makeBaseBackup(
  'Adenine',
  'NC1=NC=NC2=C1N=CN2',
  'thymine',
  'two',
  'double purine ring',
);
const THYMINE_BACKUP = makeBaseBackup(
  'Thymine',
  'CC1=CNC(=O)NC1=O',
  'adenine',
  'two',
  'single pyrimidine ring',
);
const GUANINE_BACKUP = makeBaseBackup(
  'Guanine',
  'C1=NC2=C(N1)C(=O)NC(=N2)N',
  'cytosine',
  'three',
  'double purine ring',
);
const CYTOSINE_BACKUP = makeBaseBackup(
  'Cytosine',
  'C1=C(NC(=O)N=C1)N',
  'guanine',
  'three',
  'single pyrimidine ring',
);

const METHANE_BACKUP = `step(1); // Central carbon and four hydrogens
say('Methane has one carbon atom bonded to four hydrogen atoms in a balanced 3D tetrahedron, not a flat cross.');
const fh = Math.round(H * 0.66), fw = Math.min(Math.round(W * 0.72), Math.round(fh * 1.28)), x = Math.round((W - fw) / 2), y = Math.round(H * 0.08);
const m = molecule(x, y, fw, fh, { name: 'methane', labels: false });
m.label('C', 'carbon');
m.label('H', 'hydrogen');
step(2); // Equal 109.5-degree spacing
say('Every bond pushes away from its neighbors equally, locking each hydrogen-carbon-hydrogen angle to about 109.5 degrees.');
m.view({ tilt: 22, turn: 35, zoom: 1.18 });`;

const GEAR_PAIR_BACKUP = `step(1); // The fast driver gear
say('Start with one small 12-tooth driver gear spinning quickly: it delivers high speed, but only a small amount of turning force.');
const fh = Math.round(H * 0.66), fw = Math.min(Math.round(W * 0.72), Math.round(fh * 1.28)), x = Math.round((W - fw) / 2), y = Math.round(H * 0.08);
const m = mechanism(x, y, fw, fh, { speed: 24, parts: [{ gear: 'driver', teeth: 12, color: 'orange' }, { gear: 'driven', teeth: 36, meshes: 'driver', color: 'blue' }] });
m.part('driven').hide({ secs: 0.05 });
m.label('driver', 'driver gear');
step(2); // Trading speed for torque
say('Meshing a larger 36-tooth driven gear cuts the speed to one third while multiplying the ideal turning force by three.');
m.part('driven').show();
m.label('driven', 'driven gear');
step(3); // Slow-motion close look
say('Slowing the gears down lets you see each tooth push the next so the gears spin in opposite directions. Next, try asking how a lever lifts a heavy rock.');
m.tempo(0.35);
m.view({ tilt: 8, turn: -10, zoom: 1.4 });`;

export function matchBackupProgram(topic, context = '') {
  const combined = `${String(topic || '')} ${String(context || '')}`.toLowerCase();

  // Nucleobases (check before DNA so "adenine base inside DNA" resolves to Adenine molecule!)
  if (/\badenine\b/.test(combined)) return { key: 'adenine', code: ADENINE_BACKUP };
  if (/\bthymine\b/.test(combined)) return { key: 'thymine', code: THYMINE_BACKUP };
  if (/\bguanine\b/.test(combined)) return { key: 'guanine', code: GUANINE_BACKUP };
  if (/\bcytosine\b/.test(combined)) return { key: 'cytosine', code: CYTOSINE_BACKUP };
  if (/\bmethane\b|\bch4\b/.test(combined)) return { key: 'methane', code: METHANE_BACKUP };

  // DNA (check before cell so "inside the nucleus" resolves to DNA!)
  if (/\bdna\b|\bdouble helix\b|\bnucleus\b|\bnucleolus\b|\bbase pair|\bchromosome\b/.test(combined)) {
    return { key: 'dna', code: DNA_BACKUP };
  }

  // Cell (check before circulation so "inside the left ventricle" resolves to Cell!)
  if (
    /\bcell\b|\borganelle\b|\bmitochondri|\bcytoplasm\b/.test(combined) ||
    (/(inside|made of|zoom)/.test(combined) &&
      /\b(ventricle|atrium|heart|muscle|septum|tissue|vessel|capillar(?:y|ies)|artery|arteries|aorta|vein|veins|vena cava|lungs?|organ|skin)\b/.test(combined))
  ) {
    return { key: 'cell', code: ANIMAL_CELL_BACKUP };
  }

  // Circulation
  if (/\bblood\b|\bcirculat|\bheart\b|\bventricle\b|\baorta\b|\bvena cava\b/.test(combined)) {
    return { key: 'circulation', code: CIRCULATION_BACKUP };
  }

  // Gear pair
  if (/\bgear|\btorque\b|\btooth\b|\bteeth\b/.test(combined)) {
    return { key: 'gears', code: GEAR_PAIR_BACKUP };
  }

  return null;
}
