/** Geometry-only review of native-rig reference clips. No physiological inference. */
import { validateReferenceMotion, sampleReferenceMotion } from './motion.js';

const D=180/Math.PI;
const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
const clamp=(x,lo,hi)=>Math.min(hi,Math.max(lo,x));
export function quaternionDistance(a,b) {
  const dot=a.reduce((sum,v,i)=>sum+v*b[i],0)/(Math.hypot(...a)*Math.hypot(...b));
  return Math.abs(dot)>1-1e-12?0:2*Math.acos(clamp(Math.abs(dot),0,1))*D;
}
function mul(a,b) {
  const [x,y,z,w]=a,[u,v,s,t]=b;
  return [w*u+x*t+y*s-z*v,w*v-x*s+y*t+z*u,w*s+x*v-y*u+z*t,w*t-x*u-y*v-z*s];
}
function rotate(v,q) {return mul(mul(q,[...v,0]),[-q[0],-q[1],-q[2],q[3]]).slice(0,3);}
function compatibleRig(clip,rig) {
  if (!rig || rig.rigId!==clip.rigId || rig.bones?.length!==clip.bones.length) return false;
  return rig.bones.every((bone,i)=>bone.name===clip.bones[i] && Array.isArray(bone.translation) && bone.translation.length===3 &&
    bone.translation.every(Number.isFinite)&&(!bone.scale || bone.scale.every(v=>Math.abs(v-1)<1e-7)) &&
    Number.isInteger(bone.parent)&&bone.parent>=-1&&bone.parent<rig.bones.length&&bone.parent!==i);
}
/** Native GLB forward kinematics; no unverified geometry mapping to another avatar. */
export function nativeWorldPositions(clip,frame,rig) {
  if(!compatibleRig(clip,rig)) throw new Error('Exact native rig with unit scales required');
  const positions=[],worldRot=[],visiting=new Set();
  function visit(i) {
    if(positions[i])return;
    if(visiting.has(i))throw new Error('Cyclic rig hierarchy');visiting.add(i);
    const bone=rig.bones[i];
    if(bone.parent<0){positions[i]=[...frame.root];worldRot[i]=frame.rotations[i];}
    else {
      visit(bone.parent);
      positions[i]=rotate(bone.translation,worldRot[bone.parent]).map((x,j)=>x+positions[bone.parent][j]);
      worldRot[i]=mul(worldRot[bone.parent],frame.rotations[i]);
    }
    visiting.delete(i);
  }
  rig.bones.forEach((_,i)=>visit(i));
  return positions;
}
function angle(a,b,c){
  const x=a.map((v,i)=>v-b[i]),y=c.map((v,i)=>v-b[i]),norm=Math.hypot(...x)*Math.hypot(...y);
  return norm<1e-12?null:180-Math.acos(clamp(x.reduce((s,v,i)=>s+v*y[i],0)/norm,-1,1))*D;
}
function geometry(clip,frames,rig){
  if(!compatibleRig(clip,rig))return {};
  const joints={};
  for(const side of ['Left','Right'])for(const [label,names] of [['elbow',[`m_${side}Arm`,`m_${side}ForeArm`,`m_${side}Hand`] ],['knee',[`m_${side}UpLeg`,`m_${side}Leg`,`m_${side}Foot`] ]]){
    const ids=names.map(n=>clip.bones.indexOf(n));if(ids.every(i=>i>=0))joints[`${side.toLowerCase()}-${label}`]=ids;
  }
  const curves=Object.fromEntries(Object.keys(joints).map(k=>[k,[]]));
  for(const frame of frames){
    const p=nativeWorldPositions(clip,frame,rig);
    for(const [name,ids] of Object.entries(joints))curves[name].push(angle(...ids.map(i=>p[i])));
  }
  return curves;
}
function range(v){return v.length?[Math.min(...v),Math.max(...v)]:null;}
function finiteRange(v){const a=v.filter(Number.isFinite);return range(a);}
function rms(v){return v.length?Math.sqrt(v.reduce((s,x)=>s+x*x,0)/v.length):null;}

export function measureReference(value,{rig}={}) {
  const clip=validateReferenceMotion(value), f=clip.frames;
  const perBone=clip.bones.map((bone,i)=>{
    let maxStepDegrees=0,maxDegreesPerSecond=0,maxFromStartDegrees=0;
    for(let j=0;j<f.length;j++){
      const current=f[j];maxFromStartDegrees=Math.max(maxFromStartDegrees,quaternionDistance(f[0].rotations[i],current.rotations[i]));
      if(j){const step=quaternionDistance(f[j-1].rotations[i],current.rotations[i]);maxStepDegrees=Math.max(step,maxStepDegrees);maxDegreesPerSecond=Math.max(maxDegreesPerSecond,step/(current.time-f[j-1].time));}
    }
    return {bone,maxStepDegrees,maxDegreesPerSecond,maxFromStartDegrees};
  });
  const geometryAngles=Object.fromEntries(Object.entries(geometry(clip,f,rig)).map(([name,curve])=>[name,finiteRange(curve)]));
  return {
    frames:f.length,duration:clip.duration,
    rootRanges:{x:range(f.map(x=>x.root[0])),y:range(f.map(x=>x.root[1])),z:range(f.map(x=>x.root[2]))},
    maxBoneAngularSpeed:Math.max(0,...perBone.map(x=>x.maxDegreesPerSecond)),
    perBone,geometryAngles,
  };
}

export function checkReference(value, options={}) {
  const issues=[],limitations=['Heuristic motion review only; not anatomical, physiological or medical validation.',
    'Support drift is assessed only for explicit support windows; no guessed contact or ground reaction forces.'];
  let clip;
  try{clip=validateReferenceMotion(value);}catch(error){return {issues:[{type:'shape',severity:'error',message:error.message}],measures:null,limitations};}
  const {rig,jumpDegrees=45,rootJumpMeters=.35,loopDegrees=15,verticalLoopTolerance=.05,supports=[],angleLimits=[]}=options;
  for(const [name,v] of Object.entries({jumpDegrees,rootJumpMeters,loopDegrees,verticalLoopTolerance}))if(!Number.isFinite(v)||v<0)throw new Error(`Invalid ${name} threshold`);
  if(!compatibleRig(clip,rig))limitations.push('World geometry measurements require the exact native rig.');
  const measures=measureReference(clip,{rig}), f=clip.frames;
  for(let i=0;i<clip.bones.length;i++){
    let peak=0,time=0;
    for(let j=1;j<f.length;j++){const v=quaternionDistance(f[j-1].rotations[i],f[j].rotations[i]);if(v>peak){peak=v;time=f[j].time;}}
    if(peak>jumpDegrees)issues.push({type:'jump',severity:'warning',bone:clip.bones[i],time,value:peak,unit:'deg',message:'Adjacent local rotations exceed configured jump threshold'});
    if(clip.loop&&f.length>1){const v=quaternionDistance(f[0].rotations[i],f.at(-1).rotations[i]);if(v>loopDegrees)issues.push({type:'loop',severity:'warning',bone:clip.bones[i],time:f.at(-1).time,value:v,unit:'deg',message:'Start/end local rotation mismatch'});}
  }
  const rootStep=f.slice(1).map((frame,j)=>({value:distance(f[j].root,frame.root),time:frame.time,dt:frame.time-f[j].time})).filter(x=>x.dt<=.1).sort((a,b)=>b.value-a.value)[0];
  if(rootStep?.value>rootJumpMeters)issues.push({type:'jump',severity:'warning',time:rootStep.time,value:rootStep.value,unit:'m',message:'Root position jump between nearby keyframes'});
  if(angleLimits.length){
    if(!compatibleRig(clip,rig))limitations.push('Configured joint angle limits not evaluated: exact native rig required.');
    else{
      const curves=geometry(clip,f,rig);
      for(const w of angleLimits){
        if(!Object.hasOwn(curves,w.joint)||!Number.isFinite(w.min)||!Number.isFinite(w.max)||w.min<0||w.max>180||w.min>w.max)throw new Error('Invalid explicit joint angle limit');
        const outside=curves[w.joint].map((v,i)=>({v,i})).filter(x=>x.v!==null&&(x.v<w.min||x.v>w.max));
        if(outside.length){const peak=outside.sort((a,b)=>Math.max(w.min-b.v,b.v-w.max)-Math.max(w.min-a.v,a.v-w.max))[0];issues.push({type:'angle',severity:'warning',bone:w.joint,time:f[peak.i].time,value:peak.v,unit:'deg',message:'Geometric bend falls outside configured angle interval'});}
      }
    }
  }
  if(clip.loop&&f.length>1){
    const v=Math.abs(f[0].root[1]-f.at(-1).root[1]);
    if(v>verticalLoopTolerance)issues.push({type:'loop',severity:'warning',time:f.at(-1).time,value:v,unit:'m',message:'Start/end vertical root mismatch'});
    limitations.push('Horizontal loop displacement may be locomotion and is not classified as an error.');
  }
  for(const w of supports){
    const i=typeof w.bone==='number'?w.bone:clip.bones.indexOf(w.bone);
    const cap=w.maxDrift??.04;
    if(!Number.isInteger(i)||i<0||i>=clip.bones.length||!Number.isFinite(w.start)||!Number.isFinite(w.end)||w.start<0||w.end>clip.duration||w.start>=w.end||!Number.isFinite(cap)||cap<0)throw new Error('Invalid support window');
    if((i!==0)&&!compatibleRig(clip,rig)){limitations.push(`Support ${clip.bones[i]} not evaluated: exact rig required.`);continue;}
    const frames=[sampleReferenceMotion(clip,w.start),...f.filter(x=>x.time>w.start&&x.time<w.end),sampleReferenceMotion(clip,w.end)];
    const p=frames.map(frame=>i===0?frame.root:nativeWorldPositions(clip,frame,rig)[i]);
    let peak=0,time=w.start;for(let j=1;j<p.length;j++){const d=distance(p[0],p[j]);if(d>peak){peak=d;time=frames[j].time;}}
    if(peak>cap)issues.push({type:'support',severity:'warning',bone:clip.bones[i],time,value:peak,unit:'m',message:'Explicit support anchor drift exceeds configured limit'});
  }
  return {issues,measures,limitations};
}

/** Compare geometric trajectories at equal normalized times (not DTW or physics). */
export function compareReference(a,b,{rig,samples=101}={}) {
  a=validateReferenceMotion(a);b=validateReferenceMotion(b);
  if(a.rigId!==b.rigId||a.bones.length!==b.bones.length||a.bones.some((n,i)=>n!==b.bones[i]))throw new Error('Comparison requires the same native rig and bone order');
  if(!Number.isInteger(samples)||samples<2||samples>501)throw new Error('Comparison samples must be 2–501');
  const fraction=Array.from({length:samples},(_,i)=>i/(samples-1));
  const fa=fraction.map(t=>sampleReferenceMotion(a,t*a.duration)),fb=fraction.map(t=>sampleReferenceMotion(b,t*b.duration));
  const perBone=a.bones.map((bone,i)=>{
    const differences=fa.map((frame,j)=>quaternionDistance(frame.rotations[i],fb[j].rotations[i]));
    return {bone,rmsDegrees:rms(differences),maxDegrees:Math.max(...differences)};
  });
  const ga=geometry(a,fa,rig),gb=geometry(b,fb,rig);
  const jointAngles=Object.fromEntries(Object.keys(ga).map(name=>{
    const ds=ga[name].map((v,i)=>v===null||gb[name][i]===null?null:Math.abs(v-gb[name][i])).filter(Number.isFinite);
    return [name,{a:ga[name],b:gb[name],rmsDegrees:rms(ds),maxDegrees:ds.length?Math.max(...ds):null}];
  }));
  return {samples, fraction, perBone,jointAngles,rootDisplacementRmsMeters:rms(fa.map((f,i)=>distance(
    f.root.map((v,j)=>v-fa[0].root[j]),fb[i].root.map((v,j)=>v-fb[0].root[j])))),
    limitations:['Equal normalized time; differences can reflect timing and not technique.','Geometric orientation/angle error only; not muscle strength, skill mastery or predicted force.']};
}
