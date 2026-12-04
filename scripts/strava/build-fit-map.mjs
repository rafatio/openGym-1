// Builds api/integrations/providers/fit-map.json: catalogue id -> [FIT exercise category, subtype].
// Strava names each uploaded set and draws its muscle map from these two numbers alone.
//   node scripts/strava/build-fit-map.mjs [--check]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
// Only this generator reads Garmin's FIT SDK, for the exercise names (a root dev dependency).
const { Profile } = createRequire(path.join(root, 'package.json'))('@garmin/fitsdk');
const T = Profile.types;
const out = path.join(root, 'api/integrations/providers/fit-map.json');

const SYN = {
  lever: 'machine', leverage: 'machine', tricep: 'triceps', bicep: 'biceps', pushdown: 'pressdown',
  fly: 'flye', flyes: 'flye', db: 'dumbbell', bb: 'barbell', ez: 'ezbar', stiff: 'straight', legged: 'leg',
};
const PHRASES = [[/full squat/, 'back squat'], [/lateral pulldown/, 'lat pulldown']];
const words = s => s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  .map(w => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w))
  .map(w => SYN[w] || w);

const garmin = [];
const byName = new Map();
for (const [ck, c] of Object.entries(T.exerciseCategory)) {
  const names = T[c + 'ExerciseName'];
  if (!names) continue;
  for (const [sk, n] of Object.entries(names)) {
    const e = { c: Number(ck), s: Number(sk), n, w: words(n).filter(w => w !== 'weighted') };
    e.cw = words(c);
    byName.set(c + '/' + n, e);
    // Band, suspension and wheelchair versions are a different exercise for Strava's muscle map.
    if (!n.startsWith('weighted') && !/^(bandedExercises|suspension)$/.test(c) && !/wheelchair/i.test(n)) garmin.push(e);
  }
}
const g = key => { const e = byName.get(key); if (!e) throw new Error('no FIT exercise ' + key); return [e.c, e.s]; };

// Machines first: their names ("lever seated leg curl") share little with Garmin's free-weight names.
const MACHINE = {
  'leg-curl': g('legCurl/legCurl'), 'leg-extension': g('squat/legPress'), 'leg-press': g('squat/legPress'),
  'hack-squat': g('squat/barbellHackSquat'), 'squat-machine': g('squat/legPress'), 'belt-squat': g('squat/legPress'),
  'hip-abduction': g('hipStability/standingHipAbduction'), 'hip-thrust': g('hipRaise/barbellHipThrustWithBench'),
  'glute-machine': g('hipRaise/barbellHipThrustWithBench'), 'calf-raise': g('calfRaise/seatedCalfRaise'),
  'chest-press': g('benchPress/dumbbellBenchPress'), 'pec-deck': g('flye/dumbbellFlye'), 'rear-pec-deck': g('flye/kneelingRearFlye'),
  'shoulder-press': g('shoulderPress/dumbbellShoulderPress'), 'lateral-raise': g('lateralRaise/leaningDumbbellLateralRaise'),
  'lat-pulldown': g('pullUp/latPulldown'), 'assisted-pullup': g('pullUp/bandAssistedChinUp'),
  'seated-row': g('row/seatedCableRow'), 't-bar-row': g('row/tBarRow'), 'biceps-curl': g('curl/barbellBicepsCurl'),
  'triceps-machine': g('tricepsExtension/tricepsPressdown'), 'back-extension': g('hyperextension/staticBackExtension'),
  'ab-machine': g('crunch/cableCrunch'),
};
// Last resort, by the exercise's main muscle, so the muscle map is still right.
const MUSCLE = {
  abs: g('crunch/crunch'), obliques: g('crunch/bicycleCrunch'), biceps: g('curl/barbellBicepsCurl'),
  lats: g('pullUp/latPulldown'), pectorals: g('benchPress/barbellBenchPress'), hamstrings: g('legCurl/legCurl'),
  triceps: g('tricepsExtension/tricepsPressdown'), quads: g('squat/legPress'), 'upper back': g('row/dumbbellRow'),
  glutes: g('hipRaise/barbellHipThrustWithBench'), 'front delts': g('shoulderPress/dumbbellShoulderPress'),
  'rear delts': g('flye/kneelingRearFlye'), 'side delts': g('lateralRaise/leaningDumbbellLateralRaise'),
  forearms: g('curl/barbellWristCurl'), calves: g('calfRaise/seatedCalfRaise'), traps: g('shrug/dumbbellShrug'),
  adductors: g('hipStability/innerThighLift'), abductors: g('hipStability/standingHipAbduction'),
  spine: g('hyperextension/staticBackExtension'), 'hip flexors': g('legRaise/hangingKneeRaise'),
};

// Rare words decide a match ("romanian", "rear"), common ones ("barbell") barely count.
const df = new Map();
for (const e of garmin) for (const w of new Set(e.w)) df.set(w, (df.get(w) || 0) + 1);
const weight = w => (df.has(w) ? Math.log(garmin.length / df.get(w)) : 1);
const sum = ws => ws.reduce((a, w) => a + weight(w), 0);

function pick(ex) {
  const o = new Set(words(PHRASES.reduce((n, [re, to]) => n.replace(re, to), ex.name)));
  const ow = sum([...o]);
  let best = null, score = 0, bestNamed = false;
  for (const e of garmin) {
    const hit = e.w.filter(w => o.has(w));
    if (!hit.length) continue;
    // A small bonus when the name says the category ("squat" over "lunge").
    const named = e.cw.every(w => o.has(w));
    const d = (2 * sum(hit)) / (ow + sum(e.w)) + (named ? 0.05 : 0);
    if (d > score) { score = d; best = e; bestNamed = named; }
  }
  const kind = ex.machineKind === 'pec-deck' && ex.target === 'rear delts' ? 'rear-pec-deck' : ex.machineKind;
  if (kind && MACHINE[kind]) return MACHINE[kind];
  const muscle = MUSCLE[ex.target];
  // A weak name match counts when the name says its category or it fits the main muscle.
  if (best && (score >= 0.75 || (score >= 0.5 && (bestNamed || !muscle || muscle[0] === best.c)))) return [best.c, best.s];
  return muscle || null;
}

const dir = path.join(root, 'catalogue/exercises');
const all = new Map(fs.readdirSync(dir).map(f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))).map(e => [e.id, e]));
const base = e => { for (let i = 0; e?.variantOf && i < 5; i++) e = all.get(e.variantOf); return e; };
const map = {};
for (const id of [...all.keys()].sort()) {
  const ex = base(all.get(id));
  const m = ex?.name ? pick(ex) : null;
  if (m) map[id] = m;
}
const json = JSON.stringify(map) + '\n';
if (process.argv.includes('--check')) {
  if (!fs.existsSync(out) || fs.readFileSync(out, 'utf8') !== json) { console.error('fit-map.json is stale: run node scripts/strava/build-fit-map.mjs'); process.exit(1); }
} else {
  fs.writeFileSync(out, json);
  console.log(`fit-map.json: ${Object.keys(map).length} exercises mapped`);
}
