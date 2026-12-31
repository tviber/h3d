import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseJointTarget, buildTrackingExperiment } from '../src/reference-target.ts';
import { loadMuscleExperiments, DEFAULT_MUSCLE_CONFIG } from '../src/muscle-experiment.ts';
import { SkinnedMesh } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { inspectHumanoid } from '../web/avatar/humanoid-inspector.js';
import { HumanoidRetargeter } from '../web/avatar/humanoid-retargeter.js';
import { validateReferenceMotion, sampleReferenceMotion } from '../web/reference/motion.js';
import { decodeBoocaClip } from '../scripts/import-booca.mjs';
import { BOOCA_MUSCLE_KEYS, createBoocaProfile, mapSimulationMuscles, writeVertexHeatmap } from '../web/reference/booca-avatar.js';
import { createReferenceEditor } from '../web/reference/editor.js';
import { checkReference, compareReference } from '../web/reference/quality.js';

const asset = (file: string) => new URL('../web/reference/assets/' + file, import.meta.url);
const pinnedSquat = () => validateReferenceMotion(JSON.parse(readFileSync(asset('motions/kniebeuge.json'), 'utf8')));
const approx = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

// A two-frame source packet with one animated joint and the other joints fixed.
// The int16 quaternions are x,y,z,w; frame-root translations are in metres.
function tinyPacket(bones: string[]) {
  const header = Buffer.from(JSON.stringify({
    n: 2, fps: 1, kreis: false, frei: [0],
    fest: bones.slice(1).map((_, i) => i + 1),
    phasen: [['motion', 0, 1]], ding: [],
  }));
  const start = 4 + header.length;
  const buf = Buffer.alloc(start + 8 * (bones.length + 1) + 24);
  buf.writeUInt32LE(header.length, 0);
  header.copy(buf, 4);
  let pos = start;
  for (const q of [[0, 0, 0, 32767], [0, 0, 32767, 0], ...bones.slice(1).map(() => [0, 0, 0, 32767])]) {
    for (const v of q) { buf.writeInt16LE(v, pos); pos += 2; }
  }
  for (const v of [1, 2, 3, 3, 4, 5]) { buf.writeFloatLE(v, pos); pos += 4; }
  return buf;
}

test('pinned native clip matches the actual GLB skin; decoder, validator and sampling reject broken source data', () => {
  const c = pinnedSquat();
  const glb = readFileSync(asset('booca-male.glb'));
  const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString('utf8'));
  const skin = json.skins[0].joints.map((i: number) => json.nodes[i].name);
  assert.deepEqual(c.bones, skin);
  assert.equal(c.schemaVersion, 'h3d.reference-motion.v1');
  assert.equal(c.provenance.kind, 'booca-reference');
  assert.ok(c.frames.length > 2 && c.duration > 0);
  assert.ok(c.provenance.source && c.provenance.license);
  assert.ok(c.frames.every((f) => f.rotations.length === skin.length && f.time >= 0));
  assert.throws(() => validateReferenceMotion({ ...c, bones: [skin[0], skin[0]] }));
  assert.throws(() => validateReferenceMotion({ ...c, frames: [
    { ...c.frames[0], rotations: c.frames[0].rotations.map(() => [0,0,0,0]) }, ...c.frames.slice(1),
  ] }));

  const packet = tinyPacket(skin);
  const meta = { id: 'test-native', name: 'Synthetic decoder fixture', source: 'test fixture', license: 'CC BY 4.0' };
  const decoded = decodeBoocaClip(packet, skin, meta);
  assert.equal(decoded.frames.length, 2);
  const [start, end] = decoded.frames;
  assert.throws(() => validateReferenceMotion({ ...decoded, frames: [
    start, { ...end, time: decoded.duration + 5e-7 }, { ...end, time: decoded.duration + 8e-7 },
  ] }));
  assert.throws(() => validateReferenceMotion({ ...decoded, phases: [{
    name: 'outside', start: decoded.duration + 1e-7, end: decoded.duration + 5e-7,
  }] }));
  assert.throws(() => validateReferenceMotion({ ...decoded, frames: [
    { ...start, root: [1e308,0,0] }, end,
  ] }));
  const prop = { position: [0,0,0], rotation: [0,0,0,1] };
  const withProp = { ...decoded, props: [{ id: 'fixture-prop', kind: 'bar' }],
    frames: [{ ...start, props: [prop] }, { ...end, props: [prop] }] };
  assert.doesNotThrow(() => validateReferenceMotion(withProp));
  assert.throws(() => validateReferenceMotion({ ...withProp, frames: [
    withProp.frames[0], { ...end, props: [{ ...prop, position: [0,-1e308,0] }] },
  ] }));
  assert.throws(() => validateReferenceMotion({ ...withProp, props: [{ ...withProp.props[0], length: 1001 }] }));
  const f = sampleReferenceMotion(decoded, .5);
  assert.deepEqual(f.root, [2, 3, 4]);
  approx(Math.abs(f.rotations[0][2]), Math.SQRT1_2);
  approx(Math.abs(f.rotations[0][3]), Math.SQRT1_2);
  assert.throws(() => decodeBoocaClip(packet.subarray(0, -1), skin, meta));
  const badHeader = Buffer.from(packet);
  badHeader.writeUInt32LE(0xffffffff, 0);
  assert.throws(() => decodeBoocaClip(badHeader, skin, meta));
});

test('visual muscle mapping distinguishes modeled activation and absent channels; native GLB calibrates to physical clips', async () => {
  const groups = BOOCA_MUSCLE_KEYS;
  const biceps = groups.indexOf('bizeps') * 2;
  const triceps = groups.indexOf('trizeps') * 2;
  const quads = groups.indexOf('quadrizeps') * 2;
  const channels = mapSimulationMuscles({
    biceps: { activation: .6 }, brachialis: { activation: .2 },
    triceps: { activation: 0 }, rectus_femoris: { activation: .4 },
    vasti: { activation: .5 },
    invented_muscle: { activation: 1 },
  });
  assert.equal(channels.length, 50);
  assert.equal(channels[biceps], .6);
  assert.equal(channels[biceps + 1], null);
  assert.equal(channels[triceps], 0);
  assert.equal(channels[triceps + 1], null);
  assert.deepEqual(channels.slice(quads, quads + 2), [.5, .5]);

  // Half the first vertex belongs to an unknown muscle. Preserve the known
  // value and express missing coverage rather than averaging it with zero.
  const mapped = writeVertexHeatmap(Uint8Array.from([
    biceps, biceps + 1, 128, 127,
    biceps + 1, triceps + 1, 150, 105,
    triceps, triceps + 1, 255, 0,
    biceps, biceps + 1, 1, 0,
    biceps, triceps, 128, 128,
  ]), channels);
  approx(mapped[0], .6);
  approx(mapped[1], 128 / 255);
  assert.deepEqual(Array.from(mapped.slice(2,4)), [0,0]); // entirely unknown
  assert.deepEqual(Array.from(mapped.slice(4,6)), [0,1]); // known zero
  approx(mapped[6], .6);
  approx(mapped[7], 1 / 255); // tiny membership is mostly neutral, not full coverage
  approx(mapped[8], .3);
  approx(mapped[9], 1); // 256 quantized weight rounds down to full coverage
  const raw = readFileSync(asset('booca-male.glb'));
  const gltf = await new GLTFLoader().parseAsync(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength), '');
  const mesh = gltf.scene.getObjectByName('muskel');
  assert.ok(mesh instanceof SkinnedMesh);
  const rig = inspectHumanoid(gltf.scene, createBoocaProfile(mesh.skeleton.bones));
  assert.ok(rig.diagnostics.ok);
  assert.equal(readFileSync(asset('booca-map.bin')).length, mesh.geometry.getAttribute('position').count * 4);
  const adapter = new HumanoidRetargeter(rig);
  const lengths = adapter.measureBoneLengths();
  const recordings = JSON.parse(readFileSync(new URL('../web/demo-motion.json', import.meta.url), 'utf8')).clips;
  for (const id of ['single-elbow', 'squat-to-stand']) {
    const recording = recordings.find((c: {id:string}) => c.id === id);
    const frame = recording.samples[Math.floor(recording.samples.length / 2)];
    adapter.applyFrame(recording, frame);
    const next = adapter.measureBoneLengths();
    for (const [key, value] of Object.entries(lengths)) approx(next[key], value);
    for (const bone of mesh.skeleton.bones) approx(bone.quaternion.length(), 1);
    assert.ok(mapSimulationMuscles(frame.muscles).some(value => value !== null));
  }
});

test('editor forks source, invalidates reference muscle estimates and supports undo, redo and portable export', () => {
  const original = pinnedSquat();
  const serialized = JSON.stringify(original);
  assert.ok(original.referenceMuscles?.length, 'source fixture must carry estimates for invalidation test');
  const editor = createReferenceEditor(original, { id: 'edited-fixture' });
  assert.equal(editor.canUndo, false);
  assert.equal(editor.canRedo, false);
  const at = original.frames[1].time;
  const before = original.frames[1].root;
  const edited = editor.apply({ kind: 'move-root', time: at, delta: [.05, .1, 0] });
  assert.equal(JSON.stringify(original), serialized);
  assert.equal(edited.id, 'edited-fixture');
  assert.equal(edited.provenance.kind, 'manual');
  assert.equal(edited.provenance.license, original.provenance.license);
  assert.equal(edited.referenceMuscles, undefined);
  approx(edited.frames[1].root[0], before[0] + .05);
  approx(edited.frames[1].root[1], before[1] + .1);
  assert.deepEqual(edited.frames[0].root, original.frames[0].root);
  assert.ok(editor.canUndo);
  const back = editor.undo();
  assert.equal(back.id, original.id);
  assert.deepEqual(back.frames[1].root, before);
  assert.ok(editor.canRedo);
  const again = editor.redo();
  assert.equal(again.id, edited.id);
  assert.deepEqual(again.frames[1].root, edited.frames[1].root);
  assert.throws(() => editor.apply({ kind: 'rotate', time: at, bone: 'not-a-bone', axis: 'x', degrees: 10 }));
  assert.equal(editor.clip.id, edited.id);
  const portable = validateReferenceMotion(JSON.parse(editor.toJSON()));
  assert.deepEqual(portable.frames[1].root, edited.frames[1].root);
  assert.equal(portable.provenance.kind, 'manual');

  const sampled = sampleReferenceMotion(portable, at);
  const fresh = editor.apply({ kind: 'new-motion', time: at, duration: 2, name: 'Edited pose' });
  assert.equal(fresh.frames.length, 2);
  assert.equal(fresh.duration, 2);
  assert.equal(fresh.provenance.kind, 'manual');
  assert.equal(fresh.props, undefined);
  assert.deepEqual(fresh.frames[0].root, sampled.root);
  assert.deepEqual(fresh.frames[1].root, sampled.root);
  const inserted = editor.apply({ kind: 'insert-key', time: .75 });
  assert.deepEqual(inserted.frames.map(f => f.time), [0,.75,2]);
  assert.deepEqual(inserted.frames[1].root, sampled.root);
  assert.throws(() => editor.apply({ kind: 'insert-key', time: .75 }));
  assert.deepEqual(editor.undo().frames.map(f => f.time), [0,2]);
  assert.deepEqual(editor.redo().frames.map(f => f.time), [0,.75,2]);
  assert.deepEqual(editor.apply({ kind: 'delete-key', time: .75 }).frames.map(f => f.time), [0,2]);
  assert.throws(() => editor.apply({ kind: 'delete-key', time: 0 }));
});

test('quality checks flag angular jumps and seams, and only measure support drift with explicit intervals', () => {
  const original = pinnedSquat();
  const bones = original.bones;
  const base = decodeBoocaClip(tinyPacket(bones), bones, {
    id: 'qc-fixture', name: 'QC fixture', source: 'synthetic fixture', license: 'CC BY 4.0',
  });
  const a = structuredClone(base);
  a.loop = true;
  a.frames[1].root[1] = a.frames[0].root[1];
  const bad = checkReference(a, { jumpDegrees: 20, loopDegrees: 10 });
  assert.ok(bad.issues.some((issue) => issue.type === 'jump'));
  assert.ok(bad.issues.some((issue) => issue.type === 'loop'));
  assert.ok(!bad.issues.some((issue) => issue.type === 'support'));

  // A moving loop with matching orientations is permitted to translate in
  // the horizontal plane. It is not, by itself, evidence of a slipping foot.
  const translating = structuredClone(a);
  translating.frames[1].rotations = structuredClone(translating.frames[0].rotations);
  const good = checkReference(translating, { jumpDegrees: 20, loopDegrees: 10 });
  assert.ok(!good.issues.some((issue) => ['jump', 'loop', 'support'].includes(issue.type)));
  const constrained = checkReference(translating, {
    supports: [{ bone: 0, start: 0, end: translating.duration, maxDrift: .01 }],
  });
  assert.ok(constrained.issues.some((issue) => issue.type === 'support'));

  assert.doesNotThrow(() => compareReference(translating, a));
  assert.throws(() => compareReference(translating, { ...a, rigId: 'incompatible-rig' }));

  // A reference must explicitly map angles to the existing model; exceeding
  // its joint limits is rejected unless the caller requests an approximation.
  const jointInput = {
    schemaVersion: 'h3d.joint-target.v1', duration: 1, units: 'rad',
    convention: 'h3d-mjcf-joint-coordinates',
    provenance: { source: 'synthetic fixture', mapping: 'explicit elbow coordinates' },
    frames: [{ time: 0, joints: { elbow_flex: .2 } }, { time: 1, joints: { elbow_flex: 2 } }],
  };
  const jointTarget = parseJointTarget(jointInput);
  assert.throws(() => parseJointTarget({ ...jointInput, units: 'deg' }));
  assert.throws(() => parseJointTarget({ ...jointInput, frames: [
    jointInput.frames[0], { time: 1, joints: { shoulder_flex: .2 } },
  ] }));
  const template = loadMuscleExperiments(fileURLToPath(DEFAULT_MUSCLE_CONFIG), ['shoulder-elbow'])[0];
  const templateBefore = JSON.stringify(template);
  const limit = { elbow_flex: { min: 0, max: 1.4 } };
  assert.throws(() => buildTrackingExperiment(template, jointTarget, limit, 1, false));
  const tracking = buildTrackingExperiment(template, jointTarget, limit, 1, true);
  approx(tracking.stats[0].maxClipRad, .6);
  assert.ok(tracking.experiment.feedback!.keyframes.every(k => k.joints.elbow_flex >= 0 && k.joints.elbow_flex <= 1.4));
  assert.equal(tracking.experiment.feedback!.keyframes.at(-1)!.joints.elbow_flex, 1.4);
  assert.equal(JSON.stringify(template), templateBefore);
});
