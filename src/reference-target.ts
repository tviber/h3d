/**
 * Offline research adapter: labelled reference joint angles -> existing trajectory
 * controller -> muscle-driven MuJoCo forward dynamics. No reference poses,
 * forces, or activations are injected into the physical recording.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { loadMuscleExperiments, DEFAULT_MUSCLE_CONFIG, type MuscleExperiment } from './muscle-experiment.ts';
import { sampleTrajectory, validateTrajectoryController, type TrajectoryController } from './motor-control.ts';
import { simulateMuscleExperiment, summarizeMuscleRun, type MuscleRecording } from './muscle-simulate.ts';
import { getMujoco, loadModel, objectId, type MjModel, type Mujoco } from './mujoco.ts';

type Vec3 = [number, number, number];
type Quat = [number, number, number, number];
type JointFrame = { time: number; joints: Record<string, number> };
type Target = {
  schemaVersion: 'h3d.joint-target.v1';
  duration: number;
  units: 'rad';
  convention: 'h3d-mjcf-joint-coordinates';
  provenance: { source: string; mapping: string; details?: unknown };
  frames: JointFrame[];
};
type Limit = { min: number; max: number };
const MAX_DURATION = 10;
const BOOCA_REVISION = 'ba802ff80134aa35f25e3bfe1dfa1e1530120cfe';
const BOOCA_RIG_SHA256 = 'b0a1338e292468cb7c5e70747b3994e83bdb13e62f93b17daa87dcd15ca2d888';
const BOOCA_GLB = fileURLToPath(new URL('../web/reference/assets/booca-male.glb', import.meta.url));
const BOOCA_SQUAT = fileURLToPath(new URL('../web/reference/assets/motions/kniebeuge.json', import.meta.url));

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label}: expected an object`);
  return value as Record<string, unknown>;
}
function finite(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${label}: expected a finite number`);
  return value;
}
function vector(value: unknown, size: number, label: string): number[] {
  if (!Array.isArray(value) || value.length !== size) throw new Error(`${label}: expected ${size} numbers`);
  return value.map((n, i) => finite(n, `${label}[${i}]`));
}
function nonempty(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label}: required non-empty text`);
  return value;
}
function readJson(path: string): unknown {
  if (statSync(path).size > 20 * 1024 * 1024) throw new Error('reference file exceeds 20 MiB limit');
  return JSON.parse(readFileSync(path, 'utf8'));
}
function duration(value: unknown): number {
  const n = finite(value, 'duration');
  if (n <= 0 || n > MAX_DURATION) throw new Error(`duration must be in (0, ${MAX_DURATION}] seconds`);
  return n;
}
function strictlyIncreasing(t: number, previous: number, end: number): void {
  if (t < 0 || t <= previous || t > end + 1e-8) throw new Error('frame times must be strictly increasing within duration');
}

/** A generic source is already mapped: explicit MJCF joint names, radians and provenance.
 * It does not accept raw camera landmarks, degrees, or unspecified coordinate conventions. */
export function parseJointTarget(input: unknown): Target {
  const x = object(input, 'reference');
  if (x.schemaVersion !== 'h3d.joint-target.v1' || x.units !== 'rad' || x.convention !== 'h3d-mjcf-joint-coordinates') {
    throw new Error('expected h3d.joint-target.v1, units rad, convention h3d-mjcf-joint-coordinates');
  }
  const end = duration(x.duration);
  const p = object(x.provenance, 'provenance');
  const provenance = { source: nonempty(p.source, 'provenance.source'), mapping: nonempty(p.mapping, 'provenance.mapping'), details: p.details };
  if (!Array.isArray(x.frames) || x.frames.length < 2 || x.frames.length > 5000) throw new Error('expected 2–5000 reference frames');
  let previous = -Infinity, keys: string[] = [];
  const frames = x.frames.map((raw, i) => {
    const f = object(raw, `frame ${i}`), time = finite(f.time, 'time');
    strictlyIncreasing(time, previous, end); previous = time;
    const j = object(f.joints, 'joints'), names = Object.keys(j).sort();
    if (i === 0) keys = names;
    if (!keys.length || keys.some(name => !/^[a-z][a-z0-9_]*$/u.test(name)) || names.join('\0') !== keys.join('\0')) throw new Error('all frames must list the same nonempty joint names');
    const joints: Record<string, number> = Object.fromEntries(keys.map(name => [name, finite(j[name], name)]));
    return { time, joints };
  });
  if (Math.abs(frames[0].time) > 1e-8 || Math.abs(frames.at(-1)!.time - end) > 1e-8) throw new Error('trajectory must cover exactly time 0 through duration');
  return { schemaVersion: 'h3d.joint-target.v1', units: 'rad', convention: 'h3d-mjcf-joint-coordinates', duration: end, provenance, frames };
}
function normQuat(x: unknown, label: string): Quat {
  const q = vector(x, 4, label);
  const mag = Math.hypot(...q);
  if (Math.abs(mag - 1) > .01) throw new Error(`${label}: invalid quaternion norm`);
  return q.map(v => v / mag) as Quat;
}
function product(a: Quat, b: Quat): Quat {
  const [x, y, z, w] = a, [u, v, p, q] = b;
  return [w*u+x*q+y*p-z*v, w*v-x*p+y*q+z*u, w*p+x*v-y*u+z*q, w*q-x*u-y*v-z*p];
}
function rotate(q: Quat, v: Vec3): Vec3 {
  return product(product(q, [...v, 0]), [-q[0], -q[1], -q[2], q[3]]).slice(0, 3) as Vec3;
}
const wrapped = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
function sagittalAngle(direction: Vec3): number {
  // Native GLB rest/hip frame: +Y up, +Z forward, +X left.
  // Positive angle tilts a downward vector toward +Z, i.e. flexes the hip.
  const projected = Math.hypot(direction[1], direction[2]);
  if (projected < 1e-8) throw new Error('degenerate sagittal projection');
  if (Math.atan2(Math.abs(direction[0]), projected) > Math.PI / 6) throw new Error('out-of-plane angle >30°; this reference is not suitable for the planar model');
  return Math.atan2(direction[2], -direction[1]);
}

/**
 * Extracts geometric sagittal flexion in the known Booca male rig.
 * Bind offsets remove the natural asymmetric rest direction; the model sign
 * convention is extension-positive (see muscle_lower_body.xml). This is not
 * an inverse dynamics solution and does not use the authored muscle values.
 */
export function extractBoocaSquat(input: unknown, glb: Buffer, fullSagittal = false): Target {
  if (createHash('sha256').update(glb).digest('hex') !== BOOCA_RIG_SHA256) throw new Error('Booca male rig hash mismatch; cannot infer coordinate mapping');
  const g = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString('utf8')) as {
    skins: { joints: number[] }[]; nodes: { name: string; translation?: Vec3; children?: number[] }[];
  };
  const skin = g.skins[0].joints, expectedBones = skin.map(i => g.nodes[i].name);
  const x = object(input, 'reference');
  if (x.schemaVersion !== 'h3d.reference-motion.v1' || x.id !== 'kniebeuge' || x.rigId !== 'booca-male-v1' || x.avatarId !== 'booca-male' || !Array.isArray(x.bones) ||
      x.bones.length !== expectedBones.length || x.bones.some((b, i) => b !== expectedBones[i])) throw new Error('reference skin bone order does not match Booca male model');
  const prov = object(x.provenance, 'reference provenance');
  if (prov.kind !== 'booca-reference' || prov.revision !== BOOCA_REVISION) throw new Error('native squat extraction is restricted to source reference clips');
  const end = duration(x.duration);
  if (!Array.isArray(x.frames) || x.frames.length < 2 || x.frames.length > 5000) throw new Error('invalid native frame count');
  const idx = (name: string) => {
    const i = expectedBones.indexOf(name);
    if (i < 0) throw new Error(`expected native bone ${name}`);
    return i;
  };
  const pelvis = idx('m_Hips');
  const trunkBones = ['m_Spine', 'm_Spine1', 'm_Spine2', 'm_Neck'].map(idx);
  const trunkTranslations = trunkBones.map(i => vector(g.nodes[skin[i]].translation, 3, 'rest trunk') as Vec3);
  const add = (a: Vec3, b: Vec3): Vec3 => [a[0]+b[0], a[1]+b[1], a[2]+b[2]];
  const upright = (v: Vec3) => -sagittalAngle([-v[0],-v[1],-v[2]]);
  const bindTrunk = upright(trunkTranslations.reduce(add, [0,0,0] as Vec3));
  const chains = ['Left', 'Right'].map(side => {
    const hip = idx(`m_${side}UpLeg`), knee = idx(`m_${side}Leg`), foot = idx(`m_${side}Foot`);
    const node = (j: number) => g.nodes[skin[j]];
    if (!g.nodes[skin[idx('m_Hips')]].children?.includes(skin[hip]) ||
        !node(hip).children?.includes(skin[knee]) || !node(knee).children?.includes(skin[foot])) throw new Error('native bone hierarchy mismatch');
    const thigh = vector(node(knee).translation, 3, 'rest thigh') as Vec3;
    const shank = vector(node(foot).translation, 3, 'rest shank') as Vec3;
    const toe = idx(`m_${side}ToeBase`);
    if (!node(foot).children?.includes(skin[toe])) throw new Error('native toe hierarchy mismatch');
    const footVector = vector(node(toe).translation, 3, 'rest foot') as Vec3;
    return { hip, knee, foot, thigh, shank, footVector, bindHip: sagittalAngle(thigh), bindShank: sagittalAngle(shank), bindFoot: sagittalAngle(footVector) };
  });
  let previous = -Infinity, maxAsymmetry = 0;
  const frames = x.frames.map((raw, index): JointFrame => {
    const f = object(raw, `native frame ${index}`), time = finite(f.time, 'time');
    strictlyIncreasing(time, previous, end); previous = time;
    if (!Array.isArray(f.rotations) || f.rotations.length !== skin.length) throw new Error('native rotation count mismatch');
    const rotations = f.rotations.map((q, j) => normQuat(q, `rotation ${j}`));
    const sides = chains.map(c => {
      const thigh = sagittalAngle(rotate(rotations[c.hip], c.thigh));
      const shank = sagittalAngle(rotate(product(rotations[c.hip], rotations[c.knee]), c.shank));
      const flexHip = wrapped(thigh - c.bindHip);
      const flexKnee = wrapped(thigh - shank - (c.bindHip - c.bindShank));
      const plantarFlexion = fullSagittal ? -wrapped(sagittalAngle(rotate(product(product(rotations[c.hip], rotations[c.knee]), rotations[c.foot]), c.footVector))-shank-(c.bindFoot-c.bindShank)) : 0;
      return { hip_ext: -flexHip, knee_ext: -flexKnee, ankle_pf: plantarFlexion };
    });
    maxAsymmetry = Math.max(maxAsymmetry, Math.abs(sides[0].hip_ext - sides[1].hip_ext), Math.abs(sides[0].knee_ext - sides[1].knee_ext), fullSagittal ? Math.abs(sides[0].ankle_pf-sides[1].ankle_pf) : 0);
    if (maxAsymmetry > Math.PI / 12) throw new Error('left/right reference joint gap >15°; this shared sagittal model cannot represent it');
    const joints: Record<string, number> = { hip_ext: (sides[0].hip_ext+sides[1].hip_ext)/2, knee_ext: (sides[0].knee_ext+sides[1].knee_ext)/2 };
    if (fullSagittal) {
      let trunk: Vec3 = [0,0,0], q: Quat = [0,0,0,1];
      trunkBones.forEach((i,k) => { trunk = add(trunk, rotate(q,trunkTranslations[k])); q=product(q,rotations[i]); });
      joints.trunk_ext = -wrapped(upright(trunk)-bindTrunk);
      joints.pelvis_tilt = upright(rotate(rotations[pelvis], [0,1,0]));
      joints.ankle_pf = (sides[0].ankle_pf+sides[1].ankle_pf)/2;
    }
    return { time, joints };
  });
  if (frames[0].time !== 0) throw new Error('native clip must start at time zero');
  const last = frames.at(-1)!;
  // A sampled animation may define duration = sampleCount / fps. Hold its
  // last sampled pose for that final frame, without interpolating a loop.
  if (last.time < end) {
    if (end - last.time > .05) throw new Error('unobserved terminal interval exceeds 50 ms');
    frames.push({ time: end, joints: { ...last.joints } });
  }
  return parseJointTarget({
    schemaVersion: 'h3d.joint-target.v1', duration: end, units: 'rad', convention: 'h3d-mjcf-joint-coordinates',
    provenance: {
      source: nonempty(prov.source, 'reference provenance source'),
      mapping: 'Booca male hip-frame sagittal thigh and shank direction, bind-relative flexion negated for extension-positive MuJoCo, bilateral mean' + (fullSagittal ? '; mapped ankle/toe direction, trunk segment aggregate, world pelvis tilt for existing indirect balance channel' : ''),
      details: { clip: x.id, license: prov.license, rigSha256: BOOCA_RIG_SHA256, maxBilateralGapDeg: maxAsymmetry*180/Math.PI, referenceOnly: true },
    },
    frames,
  });
}
function interpolate(target: Target, joint: string, t: number): number {
  const frames = target.frames;
  if (t <= frames[0].time) return frames[0].joints[joint];
  if (t >= frames.at(-1)!.time) return frames.at(-1)!.joints[joint];
  let lo = 0, hi = frames.length - 1;
  while (hi - lo > 1) { const mid = (hi+lo) >> 1; if (frames[mid].time <= t) lo = mid; else hi = mid; }
  const a = frames[lo], b = frames[hi], u = (t - a.time)/(b.time - a.time);
  return a.joints[joint]*(1-u) + b.joints[joint]*u;
}

/** Only existing, actively controlled hinge joints may be tracked. Other
 * reference joint channels cannot change the baseline controller/model. */
function modelLimits(mj: Mujoco, model: MjModel, experiment: MuscleExperiment, names: string[]): Record<string, Limit> {
  const result: Record<string, Limit> = {};
  for (const name of names) {
    if (!experiment.feedback?.gains[name] && !(name === 'pelvis_tilt' && experiment.feedback?.balance?.pelvisTilt)) throw new Error(`${name}: not a feedback-controlled joint of ${experiment.id}`);
    const id = objectId(mj, model, 'joint', name);
    if (model.jnt_type[id] !== mj.mjtJoint.mjJNT_HINGE.value || !model.jnt_limited[id]) throw new Error(`${name}: expected a bounded hinge joint`);
    result[name] = { min: model.jnt_range[2*id], max: model.jnt_range[2*id+1] };
  }
  return result;
}
export function buildTrackingExperiment(template: MuscleExperiment, target: Target, limits: Record<string, Limit>, seconds: number, permitClamp: boolean) {
  if (!template.feedback) throw new Error('experiment has no trajectory feedback controller');
  // Preserving pulses would shift their timing when duration is changed, so
  // restrict this adapter to the existing feedback experiments without pulses.
  if (template.controllers.some(c => c.pulses.length)) throw new Error('reference tracking requires a feedback experiment without timed activation pulses');
  if (template.feedback.keyframes[0].time !== 0 || template.feedback.keyframes.at(-1)!.time !== template.duration) throw new Error('baseline controller must cover full experiment duration');
  duration(seconds);
  const names = Object.keys(target.frames[0].joints);
  const stats = names.map(name => {
    const limit = limits[name]; if (!limit) throw new Error(`no limit for ${name}`);
    const values = target.frames.map(f => f.joints[name]), low = Math.min(...values), high = Math.max(...values);
    const maxClipRad = Math.max(0, limit.min - low, high - limit.max);
    if (!permitClamp && maxClipRad > 1e-8) throw new Error(`${name}: reference [${low.toFixed(3)}, ${high.toFixed(3)}] exceeds model [${limit.min}, ${limit.max}]; use --limit-policy clamp explicitly to compare an approximated bounded target`);
    return { joint: name, sourceRangeRad: [low, high], modelRangeRad: [limit.min, limit.max], maxClipRad };
  });
  const scale = seconds/template.duration;
  // Use a modest number of smoothstep targets instead of imposing a
  // zero-velocity waypoint at every high-rate reference frame.
  const n = Math.max(4, Math.ceil(seconds/.20));
  const grid = Array.from({ length: n+1 }, (_, i) => seconds*i/n);
  for (const k of template.feedback.keyframes) {
    const t = k.time*scale;
    if (!grid.some(x => Math.abs(x-t) < 1e-8)) grid.push(t);
  }
  grid.sort((a,b) => a-b); grid[0] = 0; grid[grid.length - 1] = seconds;
  const keyframes = grid.map(time => {
    const joints = sampleTrajectory(template.feedback!, time/scale).positions;
    for (const name of names) {
      const raw = interpolate(target, name, time/seconds*target.duration);
      const range = limits[name];
      joints[name] = Math.min(range.max, Math.max(range.min, raw));
    }
    return { time, joints };
  });
  const feedback: TrajectoryController = { ...template.feedback, keyframes };
  validateTrajectoryController(feedback);
  const experiment: MuscleExperiment = { ...template, id: `${template.id}-reference-tracking`, label: `${template.label} · 参考轨迹跟踪`, duration: seconds,
    feedback, phases: template.phases?.map(p => ({ ...p, start: p.start*scale, end: p.end*scale })),
  };
  return { experiment, stats };
}
function errorSummary(recording: MuscleRecording, target: Target, feedback: TrajectoryController, limits: Record<string, Limit>) {
  const names = Object.keys(target.frames[0].joints), simDuration = recording.duration;
  return names.map(joint => {
    let sourceSquared = 0, targetSquared = 0, approximationSquared = 0, maxErr = 0, saturated = 0, peakRatio = 0;
    let observedMin = Infinity, observedMax = -Infinity, outsideRangeSamples = 0;
    const limit = limits[joint];
    const observed = recording.jointColumns.get(`angle_${joint}`)!;
    const ratios = feedback.gains[joint] ? recording.jointColumns.get(`saturation_ratio_${joint}`)! : null;
    const samples: { time: number; referenceRad: number; controllerRad: number; simulatedRad: number; saturationRatio: number|null }[] = [];
    const stride = Math.max(1, Math.ceil(1/(60*recording.dt)));
    for (let i = 0; i < recording.n; i++) {
      const time = recording.times[i], source = interpolate(target, joint, time/simDuration*target.duration);
      const desired = sampleTrajectory(feedback, time).positions[joint], actual = observed[i], ratio = ratios?.[i] ?? 0;
      if (!Number.isFinite(actual) || !Number.isFinite(ratio)) throw new Error(`${joint}: nonfinite simulation`);
      targetSquared += (desired-actual)**2; sourceSquared += (source-actual)**2; approximationSquared += (source-desired)**2;
      maxErr = Math.max(maxErr, Math.abs(actual-desired)); peakRatio = Math.max(peakRatio, ratio);
      if (ratio > 1 + 1e-9) saturated++;
      observedMin = Math.min(observedMin, actual); observedMax = Math.max(observedMax, actual);
      if (actual < limit.min - 1e-8 || actual > limit.max + 1e-8) outsideRangeSamples++;
      if (i % stride === 0 || i === recording.n-1) samples.push({ time, referenceRad: source, controllerRad: desired, simulatedRad: actual, saturationRatio: ratios ? ratio : null });
    }
    return { joint, trackingRmseRad: Math.sqrt(targetSquared/recording.n), rawReferenceRmseRad: Math.sqrt(sourceSquared/recording.n),
      initialReferenceMismatchRad: observed[0]-target.frames[0].joints[joint], controllerApproximationRmseRad: Math.sqrt(approximationSquared/recording.n), maxTrackingErrorRad: maxErr, peakSaturationRatio: ratios ? peakRatio : null,
      saturatedSampleFraction: ratios ? saturated/recording.n : null, simulatedRangeRad: [observedMin, observedMax],
      maxModelRangeExcursionRad: Math.max(0, limit.min-observedMin, observedMax-limit.max),
      outsideModelRangeSampleFraction: outsideRangeSamples/recording.n, samples };
  });
}
function templateTarget(e: MuscleExperiment): Target {
  if (!e.feedback) throw new Error('demo template must have feedback');
  const names = ['hip_ext', 'knee_ext'];
  return parseJointTarget({
    schemaVersion: 'h3d.joint-target.v1', duration: e.duration, units: 'rad', convention: 'h3d-mjcf-joint-coordinates',
    provenance: { source: 'Built-in h3d muscle-demo.json template (synthetic, not observed human data)', mapping: 'Existing extension-positive MJCF joint targets, no coordinate conversion' },
    frames: e.feedback.keyframes.map(f => ({ time: f.time, joints: Object.fromEntries(names.map(n => [n, f.joints[n]])) })),
  });
}
const usage = `Research-only reference tracking:
  node src/reference-target.ts --booca-squat [--full-sagittal] [--limit-policy clamp] [--duration seconds] [--out out/reference-target.json]
  node src/reference-target.ts --input mapped-angles.json [--experiment countermovement-drive] [--duration seconds] [--out ...]
  node src/reference-target.ts --demo
No pose replay, no external loads from the reference, no clinical/individual inference.`;
async function main(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    input: { type: 'string' }, 'booca-squat': { type: 'boolean' }, 'full-sagittal': { type: 'boolean' }, demo: { type: 'boolean' },
    experiment: { type: 'string' }, duration: { type: 'string' }, 'limit-policy': { type: 'string' },
    config: { type: 'string' }, out: { type: 'string' }, help: { type: 'boolean', short: 'h' },
  } });
  if (values.help) { console.log(usage); return; }
  if (positionals.length || Number(Boolean(values.input))+Number(Boolean(values['booca-squat']))+Number(Boolean(values.demo)) !== 1) throw new Error(usage);
  if (values['full-sagittal'] && !values['booca-squat']) throw new Error('--full-sagittal requires --booca-squat');
  if (values['limit-policy'] && !['reject','clamp'].includes(values['limit-policy'])) throw new Error('limit-policy must be reject or clamp');
  const configPath = resolve(values.config ?? fileURLToPath(DEFAULT_MUSCLE_CONFIG));
  const template = loadMuscleExperiments(configPath, [values.experiment ?? 'countermovement-drive'])[0];
  const input = values.input ? resolve(values.input) : values['booca-squat'] ? BOOCA_SQUAT : null;
  const target = values['booca-squat'] ? extractBoocaSquat(readJson(BOOCA_SQUAT), readFileSync(BOOCA_GLB), values['full-sagittal']) :
    input ? parseJointTarget(readJson(input)) : templateTarget(template);
  const seconds = duration(values.duration === undefined ? target.duration : Number(values.duration));
  const output = resolve(values.out ?? 'out/reference-target.json');
  if ([input, configPath, template.modelPath, resolve(BOOCA_GLB)].includes(output)) throw new Error('output must not overwrite an input asset or configuration');
  const mj = await getMujoco(), model = loadModel(mj, template.modelPath);
  try {
    const limits = modelLimits(mj, model, template, Object.keys(target.frames[0].joints));
    const { experiment, stats } = buildTrackingExperiment(template, target, limits, seconds, values['limit-policy'] === 'clamp');
    const recording = simulateMuscleExperiment(mj, model, experiment), summary = summarizeMuscleRun(experiment, recording);
    if (!summary.validation.trajectoryFinite) throw new Error('simulation trajectory failed finite/range validation; no report exported');
    const joints = errorSummary(recording, target, experiment.feedback!, limits);
    const pelvisHeight = recording.positions.get('pelvis')?.[2];
    const supportDiagnostics = experiment.rig.kind === 'lower-body' ? {
      anyGroundContactSampleFraction: recording.contactCount.reduce((sum, count) => sum + Number(count > 0), 0)/recording.n,
      pelvisHeightRangeM: pelvisHeight ? [Math.min(...pelvisHeight), Math.max(...pelvisHeight)] : null,
      peakVerticalGroundReactionForceN: summary.peakVerticalGroundReactionForce,
    } : null;
    const report = {
      schemaVersion: 'h3d.reference-tracking-report.v1', provenance: target.provenance,
      template: template.id, simulationDurationSeconds: seconds, referenceDurationSeconds: target.duration,
      referenceTimeScale: target.duration/seconds, initialPose: experiment.initialPoseRad, controlledTargets: stats,
      controllerKeyframes: experiment.feedback!.keyframes, joints, supportDiagnostics, simulationValidation: summary.validation,
      caveats: [
        'Reference angles are kinematic observations or estimates, not observed forces or activations.',
        'Tracking uses existing bounded muscle recruitment and forward dynamics; original model parameters, initial pose, gains and balance feedback retained.',
        'Untargeted feedback trajectory is resampled in scaled time. Reference weights/barbell and individual asymmetry are not represented by this planar model.',
        'Raw-reference error includes approximation, timing and model-range mismatch; controller error compares simulated angle to commanded target. Saturation is requested/applied torque capacity, not human exertion.',
      ],
    };
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, JSON.stringify(report, null, 2)+'\n');
    for (const j of joints) console.log(`${j.joint}: tracking RMSE ${(j.trackingRmseRad*180/Math.PI).toFixed(2)}°, reference RMSE ${(j.rawReferenceRmseRad*180/Math.PI).toFixed(2)}°, saturated samples ${j.saturatedSampleFraction === null ? 'N/A' : (100*j.saturatedSampleFraction).toFixed(1)+'%'}, max soft-limit excursion ${(j.maxModelRangeExcursionRad*180/Math.PI).toFixed(2)}°`);
    const clipped = stats.filter(x => x.maxClipRad > 1e-8);
    if (clipped.length) console.log('Explicit range clamp:', clipped.map(x => `${x.joint} max ${(x.maxClipRad*180/Math.PI).toFixed(2)}°`).join(', '));
    console.log(`Wrote research report to ${output}`);
  } finally { model.delete(); }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e: unknown) => { console.error(`reference-target: ${e instanceof Error ? e.message : String(e)}`); process.exitCode = 2; });
}
