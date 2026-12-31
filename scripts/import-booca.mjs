/**
 * Convert a pinned, selectively fetched Booca snapshot to offline reference
 * assets. Run only on demand: npm test / viewer never downloads upstream data.
 */
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {resolve,dirname} from 'node:path';
import {BOOCA_RIG_ID,BOOCA_AVATAR_ID,BOOCA_BONES,BOOCA_MUSCLE_GROUPS,REFERENCE_SCHEMA,validateReferenceMotion} from '../web/reference/motion.js';

export const BOOCA_REVISION='ba802ff80134aa35f25e3bfe1dfa1e1530120cfe';
const repository='https://github.com/marcohildebrandmh-ops/booca-all-sports';
const sourceLink=path=>repository+'/blob/'+BOOCA_REVISION+'/'+path;
const rawBase='https://raw.githubusercontent.com/marcohildebrandmh-ops/booca-all-sports/'+BOOCA_REVISION+'/';
const targetDir=fileURLToPath(new URL('../web/reference/assets/',import.meta.url));
const selected=[
  {id:'kniebeuge',name:'杠铃深蹲',labels:['下降','底部','上升','站立']},
  {id:'ca_muscleup',name:'双力臂',labels:['摆动','拉升','翻转','支撑']},
  {id:'ca_frontlever',name:'前水平',labels:['悬垂','团身','伸展','保持','下降']},
  {id:'tu_handstand',name:'倒立',labels:['弓步','撑地','蹬起','保持','落地']},
  {id:'vorhand',name:'网球正手',labels:['准备','引拍','击球','随挥']},
  {id:'gw_reissen',name:'抓举',labels:['第一拉','第二拉','翻转接杠','下蹲','站起']},
];
const resourceFiles={
  'booca-male.glb':'app/a/muskel/muskel.glb',
  'booca-color.webp':'app/a/muskel/muskel_c.webp',
  'booca-normal.webp':'app/a/muskel/muskel_n.webp',
  'booca-map.bin':'app/a/karte.bin',
  'booca-LICENSE':'LICENSE',
  'booca-LICENSE-DATA':'LICENSE-DATA',
  'booca-NOTICE':'NOTICE',
  'booca-THIRD_PARTY.md':'THIRD_PARTY.md',
};
const sha=bytes=>createHash('sha256').update(bytes instanceof ArrayBuffer?new Uint8Array(bytes):bytes).digest('hex');
// Captured from the pinned source revision; the small cache mode is for
// deterministic regeneration only, not for unverified replacement assets.
const pinnedHashes={
  'app/a/muskel/muskel.glb':'b0a1338e292468cb7c5e70747b3994e83bdb13e62f93b17daa87dcd15ca2d888',
  'app/a/muskel/muskel_c.webp':'826eec29a63ba741f852a02605876b2811cd0f430b98323ae0ff36799725543e',
  'app/a/muskel/muskel_n.webp':'92fc9863aabf99d37e07b9d738d9c5a4d41ef9d161822030b0c391965747b2f8',
  'app/a/karte.bin':'9b45065c27d51d0c7b63a46852bfccb548fbfbce5478e949b3f58011260e861a',
  'LICENSE':'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30',
  'LICENSE-DATA':'9ba9550ad48438d0836ddab3da480b3b69ffa0aac7b7878b5a0039e7ab429411',
  'NOTICE':'a0382f1c5dda665fbe387eba598d76c2cd7bab88b2a3e91d88544f9aad62e46b',
  'THIRD_PARTY.md':'293b90e996914faafcae71905adc3c19ab75175ba2a9d170e0145686cc546eec',
  'app/a/daten.json':'41d994a5b2174454543d4a40872a8d88879e993c89d6261dce90089f128acfc8',
  'app/a/clips/ca_frontlever.bin':'2c473ab9601d309b2c27b75a0cc1d213198ee9132c0246d729479ab164f6dc03',
  'app/a/clips/ca_muscleup.bin':'1247cb4d296b81e1ff62da916265cbfc1d75b00bf57f00da0ced01c195158eba',
  'app/a/clips/gw_reissen.bin':'8d0f293f006631808a595b4567459ae4fac8f350728ba07b6b29a5262486cb67',
  'app/a/clips/kniebeuge.bin':'e219e48ac32f9935f48669cf11cc668682b85efd21dedbdebcbfa695ede746ea',
  'app/a/clips/tu_handstand.bin':'8eaa69f83bdfc658bbbf35ea93d51f616793727b1fd8e84e5992283e66a6bcfa',
  'app/a/clips/vorhand.bin':'9cb8ad1694dec04530388f534057f17b049f0ae590a55fd06f7f6269eb4966de',
};
const fail=message=>{throw new Error('Booca: '+message);};
function normalize(q){
  const n=Math.hypot(...q);
  if(!Number.isFinite(n)||n<1e-8)fail('zero or non-finite quaternion');
  return q.map(x=>x/n);
}
function readBuffer(input){
  if(input instanceof ArrayBuffer)return new DataView(input);
  if(ArrayBuffer.isView(input))return new DataView(input.buffer,input.byteOffset,input.byteLength);
  fail('expected binary input');
}
function readPayload(view, offset, count, unit, read){
  if(!Number.isSafeInteger(count)||count<0||offset+count*unit>view.byteLength)fail('truncated clip payload');
  let data=[];
  for(let i=0;i<count;i++)data.push(read.call(view,offset+i*unit,true));
  return [data,offset+count*unit];
}
function validateIndexList(value,count,name){
  if(!Array.isArray(value)||value.some(i=>!Number.isInteger(i)||i<0||i>=count)||new Set(value).size!==value.length)fail('invalid '+name+' index list');
  return value;
}
const round=(number,digits=6)=>Number(number.toFixed(digits));
const phaseRecord=(p,label)=>({name:p[0],start:p[1],end:p[2],...(label?{label}: {})});
export function decodeBoocaClip(input,bones,metadata){
  const view=readBuffer(input), length=view.byteLength;
  if(length<4)fail('missing clip header');
  const headerLength=view.getUint32(0,true);
  if(headerLength<2||headerLength>1024*1024||4+headerLength>length)fail('invalid clip header length');
  let h;
  try{h=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(new Uint8Array(view.buffer,view.byteOffset+4,headerLength)));}catch{fail('invalid clip header JSON');}
  if(!h||typeof h!=='object'||!Number.isSafeInteger(h.n)||h.n<2||h.n>7200||!Number.isFinite(h.fps)||h.fps<=0||h.fps>240)fail('invalid frame count or fps');
  if(h.pferd)fail('horse data is not supported');
  if(!Array.isArray(bones)||bones.length!==BOOCA_BONES.length||bones.some((b,i)=>b!==BOOCA_BONES[i]))fail('wrong rig bone order');
  const count=bones.length;
  const free=validateIndexList(h.frei,count,'animated bone'),fixed=validateIndexList(h.fest,count,'fixed bone');
  if(new Set([...free,...fixed]).size!==count||free.length+fixed.length!==count)fail('incomplete or duplicate bone coverage');
  if(!Array.isArray(h.ding)||h.ding.length>32)fail('invalid equipment definitions');
  if(!Array.isArray(h.phasen)||h.phasen.some(p=>!Array.isArray(p)||p.length<3||typeof p[0]!=='string'))fail('invalid phase definitions');
  if(h.kreis!==undefined&&typeof h.kreis!=='boolean'&&(!Array.isArray(h.kreis)||h.kreis.length!==3||!h.kreis.every(Number.isFinite)))fail('invalid cycle metadata');
  const n=h.n,loop=Boolean(h.kreis),duration=(loop?n:n-1)/h.fps;
  if(duration>120)fail('duration exceeds limit');
  let offset=4+headerLength,freeRot,fixedRot,root;
  [freeRot,offset]=readPayload(view,offset,n*free.length*4,2,view.getInt16);
  [fixedRot,offset]=readPayload(view,offset,fixed.length*4,2,view.getInt16);
  // Booca rounds only its quaternion payload length to 4 bytes relative
  // to the start of that payload, rather than the header's absolute offset.
  offset+=(4-((offset-4-headerLength)%4))%4;
  [root,offset]=readPayload(view,offset,n*3,4,view.getFloat32);
  const props=[],track=[];
  for(const [i,item] of h.ding.entries()){
    if(!item||typeof item.art!=='string'||item.an)fail('unsupported attached equipment track');
    const p={id:'prop-'+i,kind:item.art};
    if(item.sicht!=null)p.visible=item.sicht;
    for(const [source,key] of [['h','height'],['r','radius'],['l','length']])if(item[source]!==undefined)p[key]=item[source];
    props.push(p);
    let position,rotation;
    [position,offset]=readPayload(view,offset,n*3,4,view.getFloat32);
    [rotation,offset]=readPayload(view,offset,n*4,4,view.getFloat32);
    track.push({position,rotation});
  }
  if(offset!==length)fail('unexpected trailing bytes or unsupported payload');
  const fixedQuats=fixed.map((_,i)=>normalize(fixedRot.slice(i*4,(i+1)*4)));
  const frames=Array.from({length:n},(_,k)=>{
    const rotations=Array(count);
    fixed.forEach((id,i)=>{rotations[id]=fixedQuats[i];});
    free.forEach((id,i)=>{const j=(k*free.length+i)*4;rotations[id]=normalize(freeRot.slice(j,j+4));});
    const frame={time:k/h.fps,root:root.slice(k*3,k*3+3),rotations};
    if(track.length)frame.props=track.map(t=>({position:t.position.slice(k*3,k*3+3),rotation:normalize(t.rotation.slice(k*4,k*4+4))}));
    return frame;
  });
  if(loop){
    const first=frames[0],last=frames.at(-1);
    // Booca's original cyclic playback freezes horizontal hips at the
    // last sample during the seam; preserve that behavior explicitly.
    const seam={time:duration,root:[last.root[0],first.root[1],last.root[2]],rotations:first.rotations};
    if(first.props)seam.props=first.props;
    frames.push(seam);
  }
  const clip={schemaVersion:REFERENCE_SCHEMA,id:metadata.id,name:metadata.name,duration,loop,avatarId:BOOCA_AVATAR_ID,rigId:BOOCA_RIG_ID,
    bones:Array.from(bones),frames,phases:h.phasen.map((p,i)=>phaseRecord(p,metadata.labels?.[i])),
    provenance:{kind:'booca-reference',source:metadata.source,license:metadata.license,author:'Booca All Sports',revision:BOOCA_REVISION,method:'Quantized local reference animation; no simulation data'}};
  if(props.length)clip.props=props;
  if(metadata.referenceMuscles){clip.referenceMuscles=metadata.referenceMuscles;clip.referenceMuscleSource=metadata.referenceMuscleSource;}
  return validateReferenceMotion(clip);
}
export function extractBoocaRig(input){
  const view=readBuffer(input),length=view.byteLength;
  if(length<20||view.getUint32(0,true)!==0x46546c67||view.getUint32(4,true)!==2||view.getUint32(8,true)!==length||view.getUint32(16,true)!==0x4e4f534a)fail('invalid GLB header');
  const size=view.getUint32(12,true);
  if(size<2||20+size>length)fail('invalid GLB JSON chunk');
  const j=JSON.parse(new TextDecoder().decode(new Uint8Array(view.buffer,view.byteOffset+20,size)));
  if(j.skins?.length!==1||j.skins[0].joints.length!==66)fail('unexpected skinned model');
  const joints=j.skins[0].joints,indices=new Map(joints.map((i,k)=>[i,k])),parent=new Map();
  for(const [i,node] of j.nodes.entries())for(const child of node.children??[])parent.set(child,i);
  const bones=joints.map((i,k)=>{
    const node=j.nodes[i],p=indices.get(parent.get(i));
    if(node.name!==BOOCA_BONES[k]||node.matrix)fail('unexpected native rig transform or bone order');
    const translation=node.translation??[0,0,0],rotation=normalize(node.rotation??[0,0,0,1]),scale=node.scale??[1,1,1];
    if(translation.some(v=>!Number.isFinite(v))||scale.some(v=>!Number.isFinite(v)||v<=0))fail('invalid rig bind pose');
    return {name:node.name,parent:p??-1,translation,rotation,scale};
  });
  if(bones[0].parent!==-1||bones.slice(1).some(b=>b.parent<0))fail('unexpected root hierarchy');
  const meshNode=j.nodes.find(x=>x.skin===0&&x.mesh!==undefined);
  const posAccessor=j.meshes[meshNode.mesh].primitives[0].attributes.POSITION;
  return {rigId:BOOCA_RIG_ID,avatarId:BOOCA_AVATAR_ID,bones,vertexCount:j.accessors[posAccessor].count,source:sourceLink(resourceFiles['booca-male.glb']),sha256:sha(input)};
}
function muscleValues(entry){
  const referenceMuscles=Object.entries(entry.phasen).map(([phase,item])=>{
    const values=BOOCA_MUSCLE_GROUPS.flatMap(name=>{
      const pair=item.werte?.[name];
      if(!Array.isArray(pair)||pair.length!==2||pair.some(v=>!Number.isFinite(v)||v<0||v>100))fail('missing or invalid muscle estimate '+name+':'+phase);
      return pair.map(v=>v/100);
    });
    const groups=(values)=>BOOCA_MUSCLE_GROUPS.filter(n=>values?.includes(n+':'+phase));
    return {phase,values,measuredGroups:groups(entry.gemessen),partlyBackedGroups:groups(entry.teilweise)};
  });
  // The label is source evidence for selected muscle/phase pairs—not a
  // statement about accuracy of the entire reconstructed motion.
  const referenceMuscleSource=entry.gemessen?.length||entry.teilweise?.length
    ?'Booca 参考肌群数值：部分有研究依据，其余为计算或估计；不是仿真激活或人体实测曲线'
    :'Booca 参考肌群数值：计算或估计；不是仿真激活或人体实测曲线';
  return {referenceMuscles,referenceMuscleSource};
}
async function sourceBytes(path,config){
  let bytes;
  // Local git object read protects source revision even if the worktree is
  // dirty or on another branch; no checkout or modification of that repo.
  if(config.source)bytes=execFileSync('git',['-C',config.source,'show',BOOCA_REVISION+':'+path],{maxBuffer:32*1024*1024});
  else if(config.cache){
    if(!pinnedHashes[path])fail('cache mode is restricted to verified bundled paths');
    if(path==='app/a/daten.json')bytes=await readFile(resolve(config.cache,'daten.json'));
    else if(path.startsWith('app/a/clips/'))bytes=await readFile(resolve(config.cache,path.split('/').at(-1)));
    else {
      const asset=Object.keys(resourceFiles).find(k=>resourceFiles[k]===path);
      if(asset)bytes=await readFile(resolve(targetDir,asset));
    }
  } else if(config.download) {
    const r=await fetch(rawBase+path,{signal:AbortSignal.timeout(60000)});
    if(!r.ok)fail('download '+path+' returned HTTP '+r.status);
    bytes=Buffer.from(await r.arrayBuffer());
  }
  if(!bytes)fail('pass --source /path/to/booca or --download');
  if(pinnedHashes[path]&&sha(bytes)!==pinnedHashes[path])fail('pinned SHA-256 mismatch: '+path);
  return bytes;
}
async function main(){
  const args=process.argv.slice(2),config={motions:[]};
  for(let i=0;i<args.length;i++){
    if(args[i]==='--source')config.source=args[++i];
    else if(args[i]==='--download')config.download=true;
    else if(args[i]==='--cache')config.cache=args[++i];
    else if(args[i]==='--motion')config.motions.push(args[++i]);
    else fail('unknown argument '+args[i]);
  }
  if([config.source,config.download,config.cache].filter(Boolean).length!==1)fail('choose exactly one of --source, --download, --cache');
  if(config.motions.length>64||config.motions.some(id=>typeof id!=='string'||!/^[a-z0-9_-]{1,128}$/.test(id))||new Set(config.motions).size!==config.motions.length)fail('invalid or duplicate --motion ID (max 64)');
  const assets={},files=[];
  for(const [name,path] of Object.entries(resourceFiles)){
    const bytes=await sourceBytes(path,config);assets[name]=bytes;files.push({file:name,source:sourceLink(path),sha256:sha(bytes),bytes:bytes.byteLength});
  }
  const rig=extractBoocaRig(assets['booca-male.glb']),map=assets['booca-map.bin'];
  if(map.length!==rig.vertexCount*4)fail('muscle map size does not match GLB vertices');
  for(let i=0;i<map.length;i+=4)if(map[i]>=50||map[i+1]>=50||map[i+2]+map[i+3]>256)fail('invalid muscle map at vertex '+i/4);
  const rawData=await sourceBytes('app/a/daten.json',config),data=JSON.parse(new TextDecoder().decode(rawData)),motions=[];
  const chosen=config.motions.length ? config.motions.map(id=>selected.find(x=>x.id===id)??{id}) : selected;
  for(const {id,name,labels} of chosen){
    const entry=data.find(x=>x.key===id);
    if(!entry?.phasen || entry.rollen)fail('missing source metadata or unsupported paired motion '+id);
    const displayName=name??entry.bewegung??id;
    const path='app/a/clips/'+id+'.bin',bytes=await sourceBytes(path,config);
    const clip=decodeBoocaClip(bytes,rig.bones.map(b=>b.name),{id,name:displayName,labels,source:sourceLink(path),license:'CC BY 4.0',...muscleValues(entry)});
    // Six decimals retain sub-millimetre and quaternion-radian precision
    // while keeping native 60fps reference JSON compact. Validate on read.
    // Timing retains full precision (non-integral frame intervals).
    for(const f of clip.frames){
      f.root=f.root.map(x=>round(x));f.rotations=f.rotations.map(q=>q.map(x=>round(x)));
      if(f.props)f.props=f.props.map(p=>({position:p.position.map(x=>round(x)),rotation:p.rotation.map(x=>round(x))}));
    }
    const serial=JSON.stringify(clip)+'\n';
    validateReferenceMotion(JSON.parse(serial));
    motions.push({id,name:displayName,duration:clip.duration,source:sourceLink(path),sourceSha256:sha(bytes),file:'motions/'+id+'.json',sha256:sha(Buffer.from(serial)),serial});
  }
  await mkdir(resolve(targetDir,'motions'),{recursive:true});
  for(const [name,bytes] of Object.entries(assets))await writeFile(resolve(targetDir,name),bytes);
  await writeFile(resolve(targetDir,'rig.json'),JSON.stringify(rig,null,2)+'\n');
  for(const m of motions)await writeFile(resolve(targetDir,m.file),m.serial);
  const manifest={schemaVersion:'h3d.booca-manifest.v1',repo:repository,revision:BOOCA_REVISION,attribution:'Motions and muscle data: Booca All Sports, booca.org, CC BY 4.0',metadata:{source:sourceLink('app/a/daten.json'),sha256:sha(rawData)},files,motions:motions.map(({serial,...m})=>m)};
  await writeFile(resolve(targetDir,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
  console.log('Imported '+motions.length+' reference motions from Booca '+BOOCA_REVISION+' ('+rig.bones.length+' bones, '+rig.vertexCount+' vertices)');
}
if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  main().catch(error=>{console.error(error.message);process.exitCode=1;});
}
