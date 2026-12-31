// Booca's native Y-up skin and 50-channel vertex map are a presentation asset.
// Physics records remain the h3d simulator's, not measurements of this figure.
import {
  BufferAttribute, DynamicDrawUsage, MeshStandardMaterial, TextureLoader,
  SRGBColorSpace, Group, Quaternion,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { inspectHumanoid } from '../avatar/humanoid-inspector.js';
import { HumanoidRetargeter } from '../avatar/humanoid-retargeter.js';
import { calibrationReport, disposeAvatar, PROFILE_SCHEMA } from '../avatar/avatar-loader.js';

export const BOOCA_AVATAR_ID = 'booca-male';
export const BOOCA_RIG_ID = 'booca-male-v1';
const ASSETS = '/reference/assets/';
export const BOOCA_AVATAR_PROFILE = {
  schemaVersion: PROFILE_SCHEMA,
  id: BOOCA_AVATAR_ID,
  label: 'Booca · 肌肉人体',
  statusLabel: 'Booca · CC BY 4.0',
  asset: { url: ASSETS + 'booca-male.glb', license: 'CC BY 4.0' },
  rig: { preset: 'auto', boneOverrides: {} },
  calibration: { units: 'm', up: '+Y', forward: '+Z', bindPose: 'asset' },
  retarget: { rootMotion: 'leg-length-relative', contactPolicy: 'source-contact', limbStretch: false },
  appearance: { materials: 'preserve', geometry: 'preserve' },
};

// Order is the upstream vertex-map index. Index 2*g = right, 2*g+1 = left.
export const BOOCA_MUSCLE_KEYS = Object.freeze([
  'hals','nacken','trapez','latissimus','delta_v','delta_s','delta_h','rotatoren','brust','serratus',
  'bizeps','trizeps','unterarm_b','unterarm_s','bauch','schraeg','strecker','gluteus','glut_med','hueftbeuger',
  'quadrizeps','adduktoren','hamstrings','wade','schienbein',
]);
export const BOOCA_MUSCLE_NAMES = Object.freeze([
  '胸锁乳突肌','上斜方肌','中下斜方肌','背阔肌','三角肌前束','三角肌中束','三角肌后束','肩外旋肌','胸大肌','前锯肌',
  '肘屈肌群','肘伸肌群','前臂屈肌群','前臂伸肌群','腹直肌','腹斜肌','竖脊肌','臀大肌','臀中肌群','髋屈肌群',
  '股四头肌','内收肌群','腘绳肌','小腿后群','胫骨前肌',
]);
const GROUP = Object.fromEntries(BOOCA_MUSCLE_KEYS.map((key, i) => [key, i]));
const activation = value => Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : null;

/** Map the reduced-order simulator's known channels. For shared bilateral
 * lower-body joints, show equal values on both sides; for right-arm models,
 * show only the right. A group containing several modeled muscles displays
 * their maximum activation, not an estimate of whole-group force.
 * Unknown (null) differs from a known activation of zero.
 */
export function mapSimulationMuscles(muscles = {}) {
  const result = Array(50).fill(null);
  const channelMap = {
    biceps: ['bizeps', 0], biceps_long_head: ['bizeps', 0], brachialis: ['bizeps', 0],
    triceps: ['trizeps', 0], triceps_long_head: ['trizeps', 0],
    anterior_deltoid: ['delta_v', 0], posterior_deltoid: ['delta_h', 0],
    erector_spinae: ['strecker', null], rectus_abdominis: ['bauch', null],
    gluteus_maximus: ['gluteus', null], iliopsoas: ['hueftbeuger', null],
    hamstrings: ['hamstrings', null], rectus_femoris: ['quadrizeps', null], vasti: ['quadrizeps', null],
    gastrocnemius: ['wade', null], soleus: ['wade', null], tibialis_anterior: ['schienbein', null],
  };
  for (const [name, state] of Object.entries(muscles ?? {})) {
    const entry = channelMap[name], value = activation(state?.activation);
    if (!entry || value === null) continue;
    const [group, side] = entry;
    for (const s of side === null ? [0, 1] : [side]) {
      const i = GROUP[group] * 2 + s;
      result[i] = result[i] === null ? value : Math.max(result[i], value);
    }
  }
  return result;
}

/** Convert upstream 4-byte/vertex [region0, region1, weight0, weight1].
 * Coverage is the known weight on the original 0–255 scale (clamped). Activation
 * averages only known contributions: no silent zero for an unknown group.
 */
export function writeVertexHeatmap(map, channels, out = new Float32Array(map.length / 2)) {
  if (map.length % 4 || out.length !== map.length / 2 || channels?.length !== 50) {
    throw new Error('Invalid muscle-map dimensions');
  }
  for (let i = 0, j = 0; i < map.length; i += 4, j += 2) {
    const w0 = map[i + 2], w1 = map[i + 3];
    const a = activation(channels[map[i]]), b = activation(channels[map[i+1]]);
    const k0 = a === null ? 0 : w0, k1 = b === null ? 0 : w1, known = k0 + k1;
    out[j] = known ? ((a ?? 0) * k0 + (b ?? 0) * k1) / known : 0;
    out[j+1] = Math.min(1, known / 255);
  }
  return out;
}

const sameValues = (a,b) => a && b && a.length === b.length && a.every((value,index) => value === b[index]);

function addHeatmap(mesh, map) {
  const v = mesh.geometry.getAttribute('position');
  if (!v || map.length !== v.count * 4) throw new Error('Booca 肌肉图与顶点数量不符');
  for (let i = 0; i < map.length; i += 4) {
    if ((map[i+2] && map[i]>=50) || (map[i+3] && map[i+1]>=50)) throw new Error('Booca 肌肉图区域索引越界');
  }
  const data = new Float32Array(v.count*2);
  const attr = new BufferAttribute(data,2);
  attr.setUsage(DynamicDrawUsage);
  mesh.geometry.setAttribute('h3dHeat',attr);
  const enabled = {value:0};
  const material = mesh.material;
  material.onBeforeCompile = shader => {
    shader.uniforms.h3dHeatEnabled = enabled;
    shader.vertexShader = 'attribute vec2 h3dHeat; varying vec2 vH3dHeat;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\nvH3dHeat = h3dHeat;');
    shader.fragmentShader = 'uniform float h3dHeatEnabled; varying vec2 vH3dHeat;\n' + shader.fragmentShader;
    // Overlay hue while retaining the original muscle texture's fibre detail.
    // Neutral graphite means unknown; low blue means observed zero activation.
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      if (h3dHeatEnabled > 0.5) {
        float fibre = clamp(dot(diffuseColor.rgb, vec3(0.2126,0.7152,0.0722)) * 2.0 + 0.25, 0.25, 1.2);
        vec3 knownColor = mix(vec3(0.035,0.20,0.58), vec3(0.85,0.045,0.014), clamp(vH3dHeat.x,0.0,1.0));
        vec3 unknownColor = vec3(0.17,0.18,0.19);
        diffuseColor.rgb = mix(unknownColor,knownColor,clamp(vH3dHeat.y,0.0,1.0))*fibre;
      }`);
  };
  material.customProgramCacheKey = () => 'h3d-booca-heatmap-v1';
  material.needsUpdate = true;
  let previous = null, mode = 'off';
  return (nextMode, values) => {
    if (!['off','reference','simulation'].includes(nextMode)) throw new Error('Unknown heatmap mode');
    enabled.value = nextMode === 'off' ? 0 : 1;
    if (nextMode === 'off') { mode = nextMode; previous = null; return; }
    const channels = nextMode === 'simulation' ? mapSimulationMuscles(values) : Array.from(values ?? Array(50).fill(null), activation);
    if (channels.length !== 50) throw new Error('Reference muscle values require 50 channels');
    if (mode !== nextMode || !sameValues(previous,channels)) {
      writeVertexHeatmap(map,channels,data);
      attr.needsUpdate = true;
      previous = channels;
      mode = nextMode;
    }
  };
}

export function createBoocaProfile(bones) {
  const profile = structuredClone(BOOCA_AVATAR_PROFILE);
  const byUnprefixed = new Map(bones.map(b => [b.name.replace(/^m_/,'').toLowerCase(), b.name]));
  const role = (...names) => names.map(name => byUnprefixed.get(name.toLowerCase())).find(Boolean);
  const map = { pelvis: role('Hips'), head: role('Head') };
  for (const [key, prefix] of [['left','Left'], ['right','Right']]) {
    map[key+'Arm'] = {
      clavicle: role(prefix+'Shoulder'), upperArm: role(prefix+'Arm'), forearm: role(prefix+'ForeArm'), wrist: role(prefix+'Hand'),
    };
    map[key+'Leg'] = {
      upperLeg: role(prefix+'UpLeg'), lowerLeg: role(prefix+'Leg'), foot: role(prefix+'Foot'), toes: role(prefix+'ToeBase'),
    };
    for (const f of ['Thumb','Index','Middle','Ring','Pinky']) {
      // Fingers are optional, but explicit mapping avoids a false 'missing role' warning.
      const n = role(prefix+'Hand'+f+'1',prefix+f+'1');
      if (n) map[key+'Arm'][f.toLowerCase()] = n;
    }
  }
  profile.rig.boneOverrides = map;
  return profile;
}

const cloneTransform = object => ({position:object.position.clone(), quaternion:object.quaternion.clone(), scale:object.scale.clone()});
function setTransform(object, state) {
  object.position.copy(state.position);
  object.quaternion.copy(state.quaternion);
  object.scale.copy(state.scale);
}
const validVec = (v,n) => Array.isArray(v) && v.length === n && v.every(Number.isFinite);
const validQuat = q => validVec(q,4) && Math.hypot(...q) > 1e-8;

// Follow the upstream skin rig's auxiliary branch joints. The major chain's
// solved joint angles and positions are left exactly as they were; these
// half-rotations only smooth deformation of adjacent skin. Native source
// clips provide their own helper rotations and never call this function.
function smoothPhysicalSkin(bones) {
  const named = new Map(bones.map(b=>[b.name,b]));
  const pairs = [
    ['ShouH','Arm',.65],['ElbH','ForeArm',.5],
    ['HipH','UpLeg',.5],['KneeH','Leg',.5],
  ];
  const half = new Quaternion();
  for (const side of ['Left','Right']) for (const [helper,target,factor] of pairs) {
    const h = named.get('m_'+side+helper), t = named.get('m_'+side+target);
    if (h && t && h.parent === t.parent) h.quaternion.copy(half.identity().slerp(t.quaternion,factor));
  }
}

/** Native apply preserves upstream bone order and absolute local rotations.
 * It is not a force-producing simulation and does not apply display IK.
 * The same skin can also receive h3d's ordinary physical frames through a
 * separately calibrated generic HumanoidRetargeter.
 */
export async function loadBoocaAvatar() {
  const [gltf, color, normal, mapBuffer] = await Promise.all([
    new GLTFLoader().loadAsync(ASSETS+'booca-male.glb'),
    new TextureLoader().loadAsync(ASSETS+'booca-color.webp'),
    new TextureLoader().loadAsync(ASSETS+'booca-normal.webp'),
    fetch(ASSETS+'booca-map.bin').then(r => {
      if (!r.ok) throw new Error('Booca 肌肉图加载失败 ('+r.status+')');
      return r.arrayBuffer();
    }),
  ]);
  const raw = gltf.scene;
  let model = raw, generic = null;
  try {
    const mesh = raw.getObjectByName('muskel') ?? raw.getObjectByProperty('isSkinnedMesh',true);
    if (!mesh?.isSkinnedMesh || mesh.skeleton.bones.length !== 66) throw new Error('Booca 肌肉人模骨架不符');
    const bones = mesh.skeleton.bones;
    const names = bones.map(b => b.name);
    if (new Set(names).size !== names.length) throw new Error('Booca 肌肉人模骨骼名称重复');
    if (!/^m_?Hips$|^Hips$/i.test(names[0]) && !/hips/i.test(names[0])) {
      throw new Error('Booca 根骨骼不是 Hips');
    }
    const nativeRest = bones.map(cloneTransform);
    color.colorSpace = SRGBColorSpace;
    color.flipY = false; normal.flipY = false;
    const original = mesh.material;
    // The color and normal maps are separately distributed by upstream.
    mesh.material = new MeshStandardMaterial({map:color, normalMap:normal, roughness:.67, metalness:0});
    if (original && original.dispose) original.dispose();
    mesh.frustumCulled=false;
    const setHeatmap = addHeatmap(mesh,new Uint8Array(mapBuffer));
    const profile = createBoocaProfile(bones);
    let diagnosticError = null;
    try {
      generic = new HumanoidRetargeter(inspectHumanoid(raw,profile));
      model = generic.model;
    } catch(error) {
      diagnosticError = error.diagnostics ?? {errors:[String(error.message ?? error)]};
      // Keep native clips usable even if generic retargeting cannot calibrate this asset.
      raw.removeFromParent();
      model = new Group();
      model.add(raw);
    }
    const physicalTransform = cloneTransform(model);
    const nativeTransform = cloneTransform(model);
    nativeTransform.position.set(0,0,0);
    nativeTransform.quaternion.identity();
    nativeTransform.scale.set(1,1,1);
    const report = generic ? calibrationReport(generic.calibration,null) : {diagnostics:diagnosticError};
    const reset = () => {
      setTransform(model,nativeTransform);
      bones.forEach((bone,index)=>setTransform(bone,nativeRest[index]));
      model.updateMatrixWorld(true);
    };
    const compatible = clip => clip.rigId === BOOCA_RIG_ID && clip.avatarId === BOOCA_AVATAR_ID
      && Array.isArray(clip.bones) && sameValues(clip.bones,names);
    const diagnostics = generic?.diagnostics ?? {warnings:['Booca 通用重定向未校准；仅原生动作可播放'],errors:diagnosticError?.errors ?? []};
    const api = {
      model, profile, bones: names, report, diagnostics, collision:generic?.collision,
      supportsPhysical:Boolean(generic), nativeCompatible:compatible, reset, setHeatmap,
      applyNative(clip,frame) {
        if (!compatible(clip)) throw new Error('参考动作必须与 Booca 66 骨骼和顺序一致');
        if (!validVec(frame.root,3) || !Array.isArray(frame.rotations) || frame.rotations.length!==bones.length
            || frame.rotations.some(q=>!validQuat(q))) throw new Error('参考动作帧无效');
        reset();
        bones[0].position.fromArray(frame.root);
        frame.rotations.forEach((q,i)=>bones[i].quaternion.fromArray(q).normalize());
        model.updateMatrixWorld(true);
        generic?.collision?.setDebugVisible(false);
      },
      applyFrame(clip,frame) {
        if (!generic) throw new Error('Booca 通用骨架未通过校准；请选择其他模型播放物理仿真');
        setTransform(model,physicalTransform);
        model.updateMatrixWorld(true);
        generic.applyFrame(clip,frame);
        smoothPhysicalSkin(bones);
        model.updateMatrixWorld(true);
      },
      dispose() { disposeAvatar(model); },
    };
    if (generic) {
      api.authoredPose = pose => generic.authoredPose(pose);
      model.userData.disposeCollision = () => generic.collision.dispose();
    }
    return api;
  } catch(error) {
    disposeAvatar(model);
    color.dispose(); normal.dispose();
    throw error;
  }
}
