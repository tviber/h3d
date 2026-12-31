/** Native-rig keyframe editing. Reference originals remain unchanged. */
import { validateReferenceMotion, sampleReferenceMotion } from './motion.js';

const LIMIT = 32;

export function nearestReferenceFrame(clip,time) {
  if (!Number.isFinite(time)) throw new Error('Invalid keyframe time');
  let lo = 0, hi = clip.frames.length - 1;
  while (lo < hi) { const mid = Math.floor((lo+hi)/2); if (clip.frames[mid].time < time) lo = mid+1; else hi=mid; }
  return lo > 0 && Math.abs(clip.frames[lo-1].time-time) <= Math.abs(clip.frames[lo].time-time) ? lo-1 : lo;
}

function multiply(a,b) {
  const [x,y,z,w] = a, [u,v,s,t] = b;
  const q = [w*u+x*t+y*s-z*v,w*v-x*s+y*t+z*u,w*s+x*v-y*u+z*t,w*t-x*u-y*v-z*s];
  const n = Math.hypot(...q);
  return q.map(value => value/n);
}
function relativeAxis(axis,degrees) {
  if (!['x','y','z'].includes(axis) || !Number.isFinite(degrees) || Math.abs(degrees)>180) throw new Error('Rotation must be finite, within ±180°, around x, y or z');
  const angle = degrees*Math.PI/360, q=[0,0,0,Math.cos(angle)];
  q['xyz'.indexOf(axis)] = Math.sin(angle);
  return q;
}
function resolveBone(clip,bone,rig) {
  if(rig && (rig.rigId!==clip.rigId || rig.bones?.length!==clip.bones.length || rig.bones.some((item,i)=>item.name!==clip.bones[i])))throw new Error('Exact native rig required for named edits');
  const index=typeof bone==='number'?bone:clip.bones.indexOf(bone);
  if (!Number.isInteger(index) || index<0 || index>=clip.frames[0].rotations.length) throw new Error('Unknown native bone; select a bone in the attached rig');
  return index;
}
function uniqueId() { return globalThis.crypto?.randomUUID?.() ?? `edit-${Date.now()}-${Math.random().toString(36).slice(2)}`; }

/** Strip source-only visualization channels from an edited geometry copy. */
function manualize(clip,id,method) {
  const wasEdited=clip.provenance?.kind==='manual';
  delete clip.referenceMuscles;
  delete clip.referenceMuscleSource;
  delete clip.props;
  for(const frame of clip.frames){delete frame.props;delete frame.referenceMuscles;}
  clip.provenance={...clip.provenance,kind:'manual',parentSource:clip.provenance?.parentSource??clip.id,method};
  if (!wasEdited) {
    clip.id=id??uniqueId();
    clip.name=clip.name.slice(0,248)+'（编辑副本）';
  }
  return clip;
}

/** New sparse, non-looping document at the selected native-rig pose. */
export function createManualMotionFromPose(value,time,{name,id,duration=2}={}) {
  if(!Number.isFinite(duration)||duration<.1||duration>120)throw new Error('Manual motion duration must be 0.1–120 seconds');
  const source=validateReferenceMotion(value);
  if(!Number.isFinite(time)||time<0||time>source.duration)throw new Error('Selected time lies outside the motion');
  const {root,rotations}=sampleReferenceMotion(source,time);
  const clip=manualize(source,id,'New manual motion from sampled native-rig pose; no simulated or measured forces');
  clip.id=id??uniqueId();
  clip.name=name?.trim()||source.name.slice(0,242).replace(/（编辑副本）$/,'')+'（手工动作）';
  clip.duration=duration;clip.loop=false;clip.phases=[];
  clip.frames=[{time:0,root,rotations},{time:duration,root:root.slice(),rotations:rotations.map(q=>q.slice())}];
  return validateReferenceMotion(clip);
}

/** Native-local rotation/root edits and sparse keyframe authoring. */
export function applyReferenceEdit(value,operation,{rig,id}={}) {
  if(operation.kind==='new-motion')return createManualMotionFromPose(value,operation.time,{name:operation.name,duration:operation.duration,id});
  const clip=validateReferenceMotion(value);
  const time=operation.time;
  if(!Number.isFinite(time)||time<0||time>clip.duration)throw new Error('Keyframe time lies outside the motion');
  const at=nearestReferenceFrame(clip,time),frame=clip.frames[at];
  if(operation.kind==='rotate') {
    if(operation.degrees===0)throw new Error('Rotation must change the keyframe');
    const index=resolveBone(clip,operation.bone,rig);
    frame.rotations[index]=multiply(frame.rotations[index],relativeAxis(operation.axis,operation.degrees));
  }else if(operation.kind==='move-root'){
    const d=operation.delta;
    if(!Array.isArray(d)||d.length!==3||d.some(n=>!Number.isFinite(n)||Math.abs(n)>2)||d.every(n=>n===0))throw new Error('Root delta requires a nonzero finite vector, at most 2 m per axis');
    frame.root=frame.root.map((n,i)=>n+d[i]);
  }else if(operation.kind==='insert-key'){
    if(time<=0||time>=clip.duration||Math.abs(frame.time-time)<1e-5)throw new Error('Choose a new interior key time');
    clip.frames.push(sampleReferenceMotion(clip,time));clip.frames.sort((a,b)=>a.time-b.time);
  }else if(operation.kind==='delete-key'){
    if(at===0||at===clip.frames.length-1||Math.abs(frame.time-time)>1e-5)throw new Error('Only an exact interior keyframe may be deleted');
    clip.frames.splice(at,1);
  }else if(operation.kind==='reduce-keys'){
    const n=operation.interval;
    if(!Number.isFinite(n)||n<.1||n>120)throw new Error('Key interval must be 0.1–120 seconds');
    const times=Array.from({length:Math.ceil(clip.duration/n)},(_,i)=>i*n);
    times.push(clip.duration);
    if(times.length>=clip.frames.length)throw new Error('Choose a larger interval to reduce keys');
    clip.frames=times.map(t=>sampleReferenceMotion(clip,t));
  }else throw new Error('Unknown motion edit');
  return validateReferenceMotion(manualize(clip,id,'Native-rig keyframe edit; source muscle and prop channels removed; not physical simulation'));
}

export function createReferenceEditor(value,{rig,id}={}) {
  const original = structuredClone(validateReferenceMotion(value));
  const past=[],future=[];
  const weight=c=>c.bones.length*c.frames.length;
  function trim(){while(past.length>1&&(past.length>LIMIT||past.reduce((n,c)=>n+weight(c),0)>250000))past.shift();}
  let clip=original;
  const editId=id??uniqueId();
  return {
    get clip(){return structuredClone(clip);},
    get frameTimes(){return clip.frames.map(f=>f.time);},
    get canUndo(){return past.length>0;},
    get canRedo(){return future.length>0;},
    apply(operation){
      const next=applyReferenceEdit(clip,operation,{rig,id:operation.kind==='new-motion'?uniqueId():editId});
      past.push(clip);
      trim();
      future.length=0;clip=next;
      return structuredClone(clip);
    },
    undo(){if(past.length){future.push(clip);clip=past.pop();}return structuredClone(clip);},
    redo(){if(future.length){past.push(clip);trim();clip=future.pop();}return structuredClone(clip);},
    toJSON(){return JSON.stringify(clip,null,2);},
  };
}

function el(name,text,cls) {
  const n=document.createElement(name);
  if(text)n.textContent=text;
  if(cls)n.className=cls;
  return n;
}
function button(text,fn) {const n=el('button',text);n.type='button';n.addEventListener('click',fn);return n;}
function field(text,node) {const n=el('label',null,'reference-editor-row');n.append(el('span',text),node);return n;}
function numberInput(value,min,max,step) {const n=el('input');n.type='number';n.value=String(value);n.min=String(min);n.max=String(max);n.step=String(step);return n;}

/** Per-selection editor session; edits are emitted as new clips, not applied to
 * live physics/skin objects. Parent owns the playback timeline and library. */
export function mountReferenceEditor(container,{clip,rig,getTime=()=>0,onChange=()=>{},onSeek=()=>{},onExport=()=>{}}) {
  const editor=createReferenceEditor(clip,{rig});
  const view=el('div',null,'reference-editor');
  const hint=el('p','选择关键帧，修改局部旋转或根位移。修改后的副本不含原肌肉估算。');
  const status=el('p',null,'reference-editor-status');status.setAttribute('role','status');
  const index=numberInput(nearestReferenceFrame(clip,getTime())+1,1,clip.frames.length,1);
  let frameTimes=editor.frameTimes;
  const keyLabel=el('span','');
  const keyRow=el('div',null,'reference-editor-row');keyRow.append(field('关键帧',index),keyLabel);
  const bone=el('select');
  const populateBones=names=>{if(destroyed)return;const previous=bone.value;bone.replaceChildren();names.forEach((name,i)=>{const o=el('option',name);o.value=String(i);bone.append(o);});bone.value=previous||'0';};
  let destroyed=false;
  populateBones(Array.from({length:clip.frames[0].rotations.length},(_,i)=>rig?.bones?.[i]?.name??clip.bones?.[i]?.name??clip.bones?.[i]??`Bone ${i}`));
  if(!rig) fetch('/reference/assets/rig.json').then(r=>r.ok?r.json():null).then(r=>{
    if(r?.rigId===clip.rigId && r.bones.length===bone.options.length) populateBones(r.bones.map(b=>b.name));
  }).catch(()=>{});
  const axis=el('select');for(const x of ['x','y','z']){const o=el('option',x.toUpperCase());o.value=x;axis.append(o);}
  const deg=numberInput(10,-180,180,1), dx=numberInput(0,-2,2,.01),dy=numberInput(.02,-2,2,.01),dz=numberInput(0,-2,2,.01);
  const newDuration=numberInput(2,.1,120,.1);
  const newName=el('input');newName.type='text';newName.maxLength=256;newName.placeholder='可选，自动命名';
  const insertTime=numberInput(getTime(),0,clip.duration,.001);
  const interval=numberInput(.5,.1,120,.1);
  function selectedTime(){return frameTimes[Math.min(frameTimes.length-1,Math.max(0,Math.round(Number(index.value)||1)-1))];}
  function closest(time) {
    let best=0;for(let i=1;i<frameTimes.length;i++)if(Math.abs(frameTimes[i]-time)<Math.abs(frameTimes[best]-time))best=i;
    return best;
  }
  function refresh(){
    keyLabel.textContent=selectedTime().toFixed(3)+' / '+frameTimes.at(-1).toFixed(3)+' s';
    undo.disabled=!editor.canUndo;redo.disabled=!editor.canRedo;
    removeKey.disabled=Number(index.value)<=1||Number(index.value)>=frameTimes.length;
  }
  function emit(next,seek=selectedTime()){
    frameTimes=editor.frameTimes;index.max=String(frameTimes.length);
    insertTime.max=String(next.duration);index.value=String(closest(seek)+1);
    insertTime.value=String(selectedTime());
    status.textContent='动作已更新；原肌群与器械数据不随副本保留。请检查关键帧过渡。';
    refresh();onChange(next,selectedTime());
  }
  function run(fn){try{fn();}catch(e){status.textContent=e.message;}}
  const rotate=button('旋转关键帧',()=>run(()=>emit(editor.apply({kind:'rotate',time:selectedTime(),bone:Number(bone.value),axis:axis.value,degrees:Number(deg.value)}))));
  const move=button('移动关键帧',()=>run(()=>emit(editor.apply({kind:'move-root',time:selectedTime(),delta:[Number(dx.value),Number(dy.value),Number(dz.value)]}))));
  const newMotion=button('新建手工动作',()=>run(()=>emit(editor.apply({kind:'new-motion',time:getTime(),duration:Number(newDuration.value),name:newName.value.trim()||undefined}),0)));
  const add=button('插入关键帧',()=>run(()=>{const t=Number(insertTime.value);emit(editor.apply({kind:'insert-key',time:t}),t);}));
  const removeKey=button('删除关键帧',()=>run(()=>emit(editor.apply({kind:'delete-key',time:selectedTime()}))));
  const reduce=button('稀疏关键帧',()=>run(()=>emit(editor.apply({kind:'reduce-keys',time:0,interval:Number(interval.value)}))));
  const undo=button('撤销',()=>run(()=>emit(editor.undo()))),redo=button('重做',()=>run(()=>emit(editor.redo())));
  const exp=button('导出 JSON',()=>onExport(editor.clip));
  const actions=el('div',null,'reference-editor-actions');actions.append(undo,redo,exp);
  const build=el('div',null,'reference-editor-row');build.append(field('新动作时长 s',newDuration),newMotion);
  const keyTools=el('div',null,'reference-editor-row');keyTools.append(field('插入时刻 s',insertTime),add,removeKey);
  const reduceRow=el('div',null,'reference-editor-row');reduceRow.append(field('重采样间隔 s',interval),reduce);
  const rotationRow=el('div',null,'reference-editor-row');rotationRow.append(field('局部轴',axis),field('角度 Δ°',deg),rotate);
  const root=el('div',null,'reference-editor-row');root.append(field('X Δm',dx),field('Y Δm',dy),field('Z Δm',dz),move);
  index.addEventListener('change',()=>run(()=>{index.value=String(closest(selectedTime())+1);insertTime.value=String(selectedTime());refresh();onSeek(selectedTime());}));
  view.append(hint,field('新动作名称',newName),build,keyRow,keyTools,reduceRow,field('关节',bone),rotationRow,root,actions,status);
  container.replaceChildren(view);refresh();
  return {
    destroy(){destroyed=true;view.remove();},
    sync(time){
      if(destroyed||view.contains(document.activeElement))return;
      index.value=String(closest(time)+1);insertTime.value=String(time.toFixed(3));refresh();
    },
  };
}
