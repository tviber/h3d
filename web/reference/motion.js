// Motion authoring and reference playback are independent of MuJoCo recordings.
// Native Booca coordinates: metres, +Y up, +Z forward; local XYZW rotations.
export const REFERENCE_SCHEMA = 'h3d.reference-motion.v1';
export const BOOCA_RIG_ID = 'booca-male-v1';
export const BOOCA_AVATAR_ID = 'booca-male';
export const BOOCA_BASE_URL = '/reference/assets/';
export const BOOCA_BONES = Object.freeze(["m_Hips","m_Spine","m_Spine1","m_Spine2","m_Neck","m_Head","m_LeftShoulder","m_LeftShouH","m_LeftArm","m_LeftArmTw","m_LeftElbH","m_LeftForeArm","m_LeftForeTw1","m_LeftForeTw2","m_LeftHandIndex1","m_LeftHandIndex2","m_LeftHandIndex3","m_LeftHandMiddle1","m_LeftHandMiddle2","m_LeftHandMiddle3","m_LeftHandRing1","m_LeftHandRing2","m_LeftHandRing3","m_LeftHandPinky1","m_LeftHandPinky2","m_LeftHandPinky3","m_LeftHandThumb1","m_LeftHandThumb2","m_LeftHandThumb3","m_LeftHand","m_LeftHipH","m_LeftUpLeg","m_LeftKneeH","m_LeftLeg","m_LeftFoot","m_LeftToeBase","m_RightShoulder","m_RightShouH","m_RightArm","m_RightArmTw","m_RightElbH","m_RightForeArm","m_RightForeTw1","m_RightForeTw2","m_RightHandIndex1","m_RightHandIndex2","m_RightHandIndex3","m_RightHandMiddle1","m_RightHandMiddle2","m_RightHandMiddle3","m_RightHandRing1","m_RightHandRing2","m_RightHandRing3","m_RightHandPinky1","m_RightHandPinky2","m_RightHandPinky3","m_RightHandThumb1","m_RightHandThumb2","m_RightHandThumb3","m_RightHand","m_RightHipH","m_RightUpLeg","m_RightKneeH","m_RightLeg","m_RightFoot","m_RightToeBase"]);
export const BOOCA_MUSCLE_GROUPS = [
  'hals','nacken','trapez','latissimus','delta_v','delta_s','delta_h','rotatoren',
  'brust','serratus','bizeps','trizeps','unterarm_b','unterarm_s','bauch','schraeg',
  'strecker','gluteus','glut_med','hueftbeuger','quadrizeps','adduktoren','hamstrings',
  'wade','schienbein',
];
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const requiredText = (value, field, max=2048) => {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > max) throw new Error(`Invalid ${field}`);
  return value;
};
const vector = (value, size, field) => {
  if (!Array.isArray(value) || value.length !== size || !value.every(Number.isFinite)) throw new Error(`Invalid ${field}`);
  return value.slice();
};
// Prevent extreme finite values from producing non-finite interpolation or
// renderer bounds. The largest bundled equipment path spans under 35 metres.
const MAX_POSITION_METRES = 1000;
const TIME_TOLERANCE = 1e-6;
const position = (value, field) => {
  const xyz = vector(value,3,field);
  if (xyz.some(x=>Math.abs(x)>MAX_POSITION_METRES)) throw new Error(`Invalid ${field}: position exceeds bounds`);
  return xyz;
};
const quaternion = (value, field) => {
  const q = vector(value,4,field), n = Math.hypot(...q);
  if (!Number.isFinite(n) || n < 1e-8) throw new Error(`Invalid ${field}: zero or non-finite quaternion`);
  return q.map(x=>x/n);
};
const finite = (value, field) => {
  if (!Number.isFinite(value)) throw new Error(`Invalid ${field}`);
  return value;
};
const property = (value, field) => {
  if (!record(value)) throw new Error(`Invalid ${field}`);
  const prop = {id:requiredText(value.id,field+'.id',128),kind:requiredText(value.kind,field+'.kind',128)};
  if (value.visible !== undefined) {
    prop.visible=vector(value.visible,2,field+'.visible');
    if (prop.visible[0] < 0 || prop.visible[1] < prop.visible[0]) throw new Error(`Invalid ${field}.visible`);
  }
  for (const key of ['height','radius','length']) if (value[key] !== undefined) {
    prop[key] = finite(value[key],field+'.'+key);
    if (prop[key] <= 0 || prop[key] > MAX_POSITION_METRES) throw new Error(`Invalid ${field}.${key}`);
  }
  return prop;
};
const propFrame = (value, field) => {
  if (!record(value)) throw new Error(`Invalid ${field}`);
  return {position:position(value.position,field+'.position'),rotation:quaternion(value.rotation,field+'.rotation')};
};
const checkProvenance = value => {
  if (!record(value) || !['booca-reference','manual'].includes(value.kind)) throw new Error('Invalid motion provenance');
  const p = {kind:value.kind,source:requiredText(value.source,'provenance.source'),license:requiredText(value.license,'provenance.license')};
  for (const key of ['author','revision','parentSource','method']) if (value[key] !== undefined) p[key]=requiredText(value[key],'provenance.'+key);
  return p;
};
// Rebuild the public format, so imported files cannot smuggle physical data,
// arbitrary objects, external URLs for props/models, or unknown renderer fields.
export function validateReferenceMotion(value) {
  if (!record(value) || value.schemaVersion !== REFERENCE_SCHEMA) throw new Error('Not an h3d reference motion');
  if (value.rigId !== BOOCA_RIG_ID || value.avatarId !== BOOCA_AVATAR_ID) throw new Error('Unsupported reference-motion rig');
  const duration=finite(value.duration,'duration');
  if (duration<=0 || duration>120 || typeof value.loop!=='boolean') throw new Error('Invalid duration or loop');
  if (!Array.isArray(value.bones) || !value.bones.length || value.bones.length>256) throw new Error('Invalid bone names');
  const bones=value.bones.map((b,i)=>requiredText(b,`bones[${i}]`,128));
  if (bones.length!==BOOCA_BONES.length || bones.some((n,i)=>n!==BOOCA_BONES[i])) throw new Error('Bone order does not match the pinned Booca rig');
  const props=value.props===undefined ? undefined : (Array.isArray(value.props) && value.props.length<=32 ? value.props.map((p,i)=>property(p,`props[${i}]`)) : null);
  if (props===null || (props && new Set(props.map(p=>p.id)).size!==props.length)) throw new Error('Invalid prop definitions');
  for (const prop of props??[]) if (prop.visible) {
    if (prop.visible[1]>duration+TIME_TOLERANCE) throw new Error('Prop visibility exceeds duration');
    prop.visible[1]=Math.min(prop.visible[1],duration);
    if (prop.visible[0]>prop.visible[1]) throw new Error('Prop visibility exceeds duration');
  }
  if (!Array.isArray(value.frames)|| value.frames.length<2 || value.frames.length>7201 || bones.length*value.frames.length>750000) throw new Error('Invalid reference frame count');
  let last=-Infinity;
  const frames=value.frames.map((frame,i)=>{
    if (!record(frame)) throw new Error(`Invalid frame ${i}`);
    const rawTime=finite(frame.time,`frames[${i}].time`);
    // Canonicalize endpoints before monotonicity checks so rounding cannot
    // reverse the final or first interval. Never clamp an interior timestamp.
    const isFirst=i===0,isLast=i===value.frames.length-1;
    if (isFirst && Math.abs(rawTime)>TIME_TOLERANCE) throw new Error('First frame must be at time zero');
    if (isLast && Math.abs(rawTime-duration)>TIME_TOLERANCE) throw new Error('Last frame must be at the motion duration');
    const time=isFirst?0:isLast?duration:rawTime;
    if(time<0 || (!isFirst&&!isLast&&time>=duration) || time<=last) throw new Error('Frame times must start at zero and strictly increase');
    last=time;
    if (!Array.isArray(frame.rotations)||frame.rotations.length!==bones.length) throw new Error(`Wrong rotation count at frame ${i}`);
    const f={time,root:position(frame.root,`frames[${i}].root`),rotations:frame.rotations.map((q,j)=>quaternion(q,`frame ${i} bone ${j}`))};
    if (props?.length) {
      if (!Array.isArray(frame.props) || frame.props.length!==props.length) throw new Error(`Wrong prop transforms at frame ${i}`);
      f.props=frame.props.map((v,j)=>propFrame(v,`frame ${i} prop ${j}`));
    } else if (frame.props!==undefined && (!Array.isArray(frame.props) || frame.props.length)) throw new Error('Prop transforms lack definitions');
    return f;
  });
  if (!Array.isArray(value.phases) || value.phases.length>256) throw new Error('Invalid phases');
  let end=0;
  const phases=value.phases.map((p,i)=>{
    if(!record(p))throw new Error('Invalid phase');
    const rawStart=finite(p.start,`phase ${i} start`), rawStop=finite(p.end,`phase ${i} end`);
    if(rawStart<end-TIME_TOLERANCE||rawStart<0||rawStop>duration+TIME_TOLERANCE)throw new Error('Phase order or bounds invalid');
    const start=Math.max(rawStart,end),stop=Math.min(rawStop,duration);
    if(stop<=start)throw new Error('Phase order or bounds invalid');
    end=stop;
    const phase={name:requiredText(p.name,'phase name',128),start,end:stop};
    if(p.label!==undefined)phase.label=requiredText(p.label,'phase label',128);
    return phase;
  });
  if(new Set(phases.map(p=>p.name)).size!==phases.length) throw new Error('Duplicate phase names');
  const provenance=checkProvenance(value.provenance);
  const clip={schemaVersion:REFERENCE_SCHEMA,id:requiredText(value.id,'id',128),name:requiredText(value.name,'name',256),duration,loop:value.loop,avatarId:BOOCA_AVATAR_ID,rigId:BOOCA_RIG_ID,bones,frames,phases,provenance};
  if(props?.length)clip.props=props;
  if(value.referenceMuscles!==undefined){
    if(provenance.kind!=='booca-reference' || !Array.isArray(value.referenceMuscles)||!value.referenceMuscles.length||value.referenceMuscles.length>phases.length)throw new Error('Manual motions cannot retain source muscle estimates');
    const ids=new Set(phases.map(p=>p.name)), seen=new Set();
    clip.referenceMuscles=value.referenceMuscles.map(m=>{
      if(!record(m)||!ids.has(m.phase)||seen.has(m.phase))throw new Error('Invalid reference muscle phase');
      seen.add(m.phase);
      const values=vector(m.values,50,'reference muscle estimates');
      if(values.some(v=>v<0||v>1)) throw new Error('Reference muscle estimates must be fractions');
      const out={phase:m.phase,values};
      for(const kind of ['measuredGroups','partlyBackedGroups'])if(m[kind]!==undefined){
        if(!Array.isArray(m[kind])||m[kind].some(v=>!BOOCA_MUSCLE_GROUPS.includes(v)))throw new Error('Unknown muscle evidence group');
        out[kind]=[...new Set(m[kind])];
      }
      return out;
    });
    clip.referenceMuscleSource=requiredText(value.referenceMuscleSource,'referenceMuscleSource');
  } else if(value.referenceMuscleSource!==undefined)throw new Error('Reference muscle source without values');
  return clip;
}
export function slerpReferenceQuaternion(a,b,t) {
  let dot=a.reduce((sum,x,i)=>sum+x*b[i],0), right=b;
  if(dot<0){right=b.map(x=>-x);dot=-dot;}
  dot=Math.max(-1,Math.min(1,dot));
  let q;
  if(dot>0.9995)q=a.map((x,i)=>x+t*(right[i]-x));
  else {const angle=Math.acos(dot),s=Math.sin(angle),f=Math.sin((1-t)*angle)/s,g=Math.sin(t*angle)/s;q=a.map((x,i)=>f*x+g*right[i]);}
  const n=Math.hypot(...q);
  return q.map(x=>x/n);
}
const mixVector=(a,b,t)=>a.map((x,i)=>x+(b[i]-x)*t);
export function sampleReferenceMotion(clip,seconds) {
  if(!Number.isFinite(seconds))throw new Error('Reference time must be finite');
  let time=seconds;
  if(clip.loop && (time<0||time>clip.duration))time=((time%clip.duration)+clip.duration)%clip.duration;
  time=Math.max(0,Math.min(clip.duration,time));
  let lo=0,hi=clip.frames.length-1;
  while(hi-lo>1){const m=(lo+hi)>>1;if(clip.frames[m].time<=time)lo=m;else hi=m;}
  const a=clip.frames[lo],b=clip.frames[hi],t=Math.max(0,Math.min(1,(time-a.time)/(b.time-a.time)));
  const f={time,root:mixVector(a.root,b.root,t),rotations:a.rotations.map((q,i)=>slerpReferenceQuaternion(q,b.rotations[i],t))};
  if(clip.props?.length)f.props=a.props.map((p,i)=>({position:mixVector(p.position,b.props[i].position,t),rotation:slerpReferenceQuaternion(p.rotation,b.props[i].rotation,t)}));
  // The upstream per-phase values are estimates, not this motion's physiology.
  // Keep them piecewise constant rather than inventing measured transitions.
  const phase=clip.phases.find((p,i)=>time>=p.start&&(time<p.end||(i===clip.phases.length-1&&time<=p.end)));
  const reference=phase&&clip.referenceMuscles?.find(m=>m.phase===phase.name);
  if(reference)f.referenceMuscles=reference.values.slice();
  return f;
}
export async function loadBundledReferences() {
  const response=await fetch(BOOCA_BASE_URL+'manifest.json');
  if(!response.ok)throw new Error(`Reference manifest HTTP ${response.status}`);
  const manifest=await response.json();
  if(!Array.isArray(manifest.motions)||manifest.motions.length>64)throw new Error('Invalid reference motion manifest');
  const ids=new Set();
  return await Promise.all(manifest.motions.map(async ({id})=>{
    if(typeof id!=='string'||!/^[a-z0-9_-]{1,128}$/.test(id)||ids.has(id))throw new Error('Invalid bundled motion ID');
    ids.add(id);
    const r=await fetch(BOOCA_BASE_URL+'motions/'+id+'.json');
    if(!r.ok)throw new Error(`Motion ${id} HTTP ${r.status}`);
    const clip=validateReferenceMotion(await r.json());
    if(clip.id!==id)throw new Error('Bundled motion ID mismatch');
    return clip;
  }));
}
