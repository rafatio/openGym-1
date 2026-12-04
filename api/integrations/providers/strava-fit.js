/* A strength workout as a FIT activity for Strava's upload (#1517). Strava reads the FIT "set"
 * messages into its exercise list and muscle map, and names each set by its exercise category and
 * subtype alone, so every catalogue exercise has a pair in fit-map.json, generated from Garmin's
 * exercise names by scripts/strava/build-fit-map.mjs. Sets come from the webhook payload
 * (events.js workoutPayload), which keeps no time per set, so they share the session evenly. */
import fs from 'node:fs';
import { encodeFit, fitTime } from '../fit.js';

const MAP = JSON.parse(fs.readFileSync(new URL('./fit-map.json', import.meta.url), 'utf8'));
const MSG = { fileId: 0, session: 18, lap: 19, record: 20, event: 21, activity: 34, set: 225 };
const TRAINING = 10, STRENGTH_TRAINING = 20;
const UNKNOWN = 65534;
const LB_TO_KG = 0.45359237;
const MANUFACTURER_DEVELOPMENT = 255;

const isCardioSet = s => s && !s.sides && Number(s.minutes) > 0 && !(Number(s.reps) > 0);
// One side of a per-side set stands for both: Strava has no sides.
const flat = s => (s.sides
  ? { reps: Math.max(s.sides.left?.reps || 0, s.sides.right?.reps || 0), weight: Math.max(s.sides.left?.weight || 0, s.sides.right?.weight || 0), seconds: s.sides.left?.seconds }
  : s);

/** Minutes east of UTC for `zone` at `ms`, 0 for no zone. */
function offsetMin(zone, ms) {
  if (!zone) return 0;
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000) / 60000);
}

/** The FIT bytes for a workout payload, or null without a start or a lifting set. `zone` is the
 *  wall clock for the activity's local time, the payload's own timeZone first. */
export function strengthFit(w, { zone = null } = {}) {
  const start = Date.parse(w?.startedAt || '');
  if (!Number.isFinite(start)) return null;
  const end = Math.max(start + 60_000, Date.parse(w.endedAt || '') || start + (w.durationMin || 1) * 60_000);
  const sets = (Array.isArray(w.exercises) ? w.exercises : []).flatMap(e => (e.sets || [])
    .filter(s => s && !s.warmup && !isCardioSet(s)).map(s => ({ ...flat(s), id: e.id })));
  if (!sets.length) return null;
  const kg = w.unit === 'lb' ? LB_TO_KG : 1;
  const T0 = fitTime(start), T1 = fitTime(end), ms = end - start;
  const msgs = [];
  msgs.push({ global: MSG.fileId, fields: [[0, 'enum', 4], [1, 'uint16', MANUFACTURER_DEVELOPMENT], [2, 'uint16', 0], [3, 'uint32z', 1], [4, 'uint32', T0]] });
  msgs.push({ global: MSG.event, fields: [[253, 'uint32', T0], [0, 'enum', 0], [1, 'enum', 0]] });   // timer start
  const slot = ms / sets.length;
  sets.forEach((s, i) => {
    const [category, subtype] = MAP[s.id] || [UNKNOWN, undefined];
    const t0 = start + i * slot;
    const len = Math.min(slot, (s.seconds > 0 ? s.seconds : Math.max(20, (s.reps || 0) * 3)) * 1000);
    msgs.push({ global: MSG.set, fields: [
      [254, 'uint32', fitTime(t0 + len)],                  // timestamp: when the set ended
      [0, 'uint32', len],                                  // duration, ms (scale 1000)
      [3, 'uint16', s.reps > 0 ? s.reps : undefined],
      [4, 'uint16', (s.weight || 0) * kg * 16],            // weight, kg (scale 16)
      [5, 'uint8', 1],                                     // set_type active
      [6, 'uint32', fitTime(t0)],                          // start_time
      [7, 'uint16', category],
      [8, 'uint16', subtype],                              // category_subtype: the exercise Strava shows
      [9, 'uint16', w.unit === 'lb' ? 2 : 1],              // weight_display_unit
      [10, 'uint16', i],                                   // message_index
    ] });
  });
  // Strava dates an activity from its records and falls back to the upload time without them.
  for (let t = start; t < end; t += 60_000) msgs.push({ global: MSG.record, fields: [[253, 'uint32', fitTime(t)]] });
  msgs.push({ global: MSG.event, fields: [[253, 'uint32', T1], [0, 'enum', 0], [1, 'enum', 4]] });   // timer stop_all
  msgs.push({ global: MSG.lap, fields: [[254, 'uint16', 0], [253, 'uint32', T1], [0, 'enum', 9], [1, 'enum', 1], [2, 'uint32', T0], [7, 'uint32', ms], [8, 'uint32', ms], [25, 'enum', TRAINING], [39, 'enum', STRENGTH_TRAINING]] });
  msgs.push({ global: MSG.session, fields: [[254, 'uint16', 0], [253, 'uint32', T1], [0, 'enum', 8], [1, 'enum', 1], [2, 'uint32', T0], [5, 'enum', TRAINING], [6, 'enum', STRENGTH_TRAINING], [7, 'uint32', ms], [8, 'uint32', ms], [25, 'uint16', 0], [26, 'uint16', 1]] });
  const local = T1 + offsetMin(w.timeZone || zone, end) * 60;
  msgs.push({ global: MSG.activity, fields: [[253, 'uint32', T1], [0, 'uint32', ms], [1, 'uint16', 1], [2, 'enum', 0], [3, 'enum', 26], [4, 'enum', 1], [5, 'uint32', local]] });
  return encodeFit(msgs);
}
