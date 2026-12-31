#!/usr/bin/env node
/** Local agent-friendly motion CLI; never rewrites the original clip. */
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {parseArgs} from 'node:util';
import {validateReferenceMotion,sampleReferenceMotion} from '../web/reference/motion.js';
import {applyReferenceEdit,nearestReferenceFrame} from '../web/reference/editor.js';
import {checkReference,measureReference,compareReference,nativeWorldPositions} from '../web/reference/quality.js';

const usage=`Reference motion tools (JSON, no simulation)
  node scripts/reference-motion.mjs inspect <motion.json>
  node scripts/reference-motion.mjs validate <motion.json>
  node scripts/reference-motion.mjs measure <motion.json>
  node scripts/reference-motion.mjs sample <motion.json> --time 0.5
  node scripts/reference-motion.mjs check <motion.json> [--jump-degrees 45] [--loop-degrees 15] [--supports windows.json]
  node scripts/reference-motion.mjs compare <a.json> <b.json>
  node scripts/reference-motion.mjs rotate <input.json> <new-output.json> --time 0.5 --bone m_LeftArm --axis x --degrees 10
  node scripts/reference-motion.mjs new <input.json> <new-output.json> --time 0.5 --duration 2
  node scripts/reference-motion.mjs insert <input.json> <new-output.json> --time 0.5
  node scripts/reference-motion.mjs delete <input.json> <new-output.json> --time 0.5
  node scripts/reference-motion.mjs reduce <input.json> <new-output.json> --interval 0.5
  node scripts/reference-motion.mjs move-root <input.json> <new-output.json> --time 0.5 --delta=0,0.02,0

All commands accept --rig <rig.json> (default bundled native rig).
check exits 1 for warnings; format/argument errors exit 2.
A support window file is an array of {bone,start,end,maxDrift?}; no implicit contacts.
Edits affect only the nearest keyframe, retain provenance, discard reference muscle values.
Output must be a new path; existing files and input are never overwritten.`;

function num(v,name){if(v===undefined||String(v).trim()===''||!Number.isFinite(Number(v)))throw new Error(`Missing or invalid --${name}`);return Number(v);}
const read=async path=>JSON.parse(await readFile(path,'utf8'));
const print=x=>console.log(JSON.stringify(x,null,2));

async function main(args){
  if(!args.length||args.includes('--help')){console.log(usage);return;}
  const [command,...rest]=args;
  const options=Object.fromEntries(['rig','supports','jump-degrees','loop-degrees','time','bone','axis','degrees','delta','duration','name','interval','angle-limits','root-jump-meters'].map(x=>[x,{type:'string'}]));
  const {positionals,values}=parseArgs({args:rest,options,allowPositionals:true});
  const two=['compare','rotate','move-root','new','insert','delete','reduce'].includes(command);
  const valid=['inspect','validate','measure','sample','check','compare','rotate','move-root','new','insert','delete','reduce'];
  if(!valid.includes(command)||positionals.length!==(two?2:1))throw new Error(usage);
  const allowed={
    inspect:['rig'],validate:['rig'],measure:['rig'],sample:['rig','time'],
    check:['rig','supports','angle-limits','jump-degrees','loop-degrees','root-jump-meters'],compare:['rig'],
    rotate:['rig','time','bone','axis','degrees'],'move-root':['rig','time','delta'],new:['rig','time','duration','name'],insert:['rig','time'],delete:['rig','time'],reduce:['rig','interval']
  };
  for(const name of Object.keys(values))if(!allowed[command].includes(name))throw new Error(`Unsupported --${name} for ${command}`);
  const clip=validateReferenceMotion(await read(positionals[0]));
  const rig=await read(values.rig??new URL('../web/reference/assets/rig.json',import.meta.url));
  if(rig.rigId!==clip.rigId||!Array.isArray(rig.bones)||rig.bones.length!==clip.bones.length||rig.bones.some((b,i)=>b.name!==clip.bones[i]))throw new Error('Exact native rig required');
  const shared={rig};
  switch(command){
    case 'inspect': {
      const {frames,bones,referenceMuscles,...meta}=clip;
      print({...meta,frames:frames.length,bones,hasReferenceMuscleEstimates:!!referenceMuscles});
      break;
    }
    case 'validate':print({valid:true,id:clip.id,frames:clip.frames.length,provenance:clip.provenance});break;
    case 'measure':print(measureReference(clip,shared));break;
    case 'sample':{
      const frame=sampleReferenceMotion(clip,num(values.time,'time'));
      const positions=nativeWorldPositions(clip,frame,rig);
      print({...frame,worldJointPositions:Object.fromEntries(clip.bones.map((name,i)=>[name,positions[i]]))});break;
    }
    case 'check':{
      const opt={...shared};
      if(values['jump-degrees']!==undefined)opt.jumpDegrees=num(values['jump-degrees'],'jump-degrees');
      if(values['loop-degrees']!==undefined)opt.loopDegrees=num(values['loop-degrees'],'loop-degrees');
      if(values.supports){opt.supports=await read(values.supports);if(!Array.isArray(opt.supports))throw new Error('Supports must be an array');}
      if(values['angle-limits']){opt.angleLimits=await read(values['angle-limits']);if(!Array.isArray(opt.angleLimits))throw new Error('Angle limits must be an array');}
      if(values['root-jump-meters']!==undefined)opt.rootJumpMeters=num(values['root-jump-meters'],'root-jump-meters');
      const output=checkReference(clip,opt);print(output);
      if(output.issues.length)process.exitCode=output.issues.some(x=>x.severity==='error')?2:1;
      break;
    }
    case 'compare':print(compareReference(clip,await read(positionals[1]),shared));break;
    case 'rotate':
    case 'move-root':
    case 'new':
    case 'insert':
    case 'delete':
    case 'reduce':{
      const time=command==='reduce'?0:num(values.time,'time');if(time<0||time>clip.duration)throw new Error('Time outside clip duration');
      const op=command==='rotate'
        ?{kind:'rotate',time,bone:values.bone,axis:values.axis,degrees:num(values.degrees,'degrees')}
        :command==='move-root'?{kind:'move-root',time,delta:(values.delta??'').split(',').map(x=>num(x,'delta'))}
        :command==='new'?{kind:'new-motion',time,name:values.name,duration:values.duration===undefined?2:num(values.duration,'duration')}
        :command==='reduce'?{kind:'reduce-keys',time,interval:num(values.interval,'interval')}
        :{kind:command==='insert'?'insert-key':'delete-key',time};
      const output=resolve(positionals[1]);if(output===resolve(positionals[0]))throw new Error('Output must differ from input');
      const id=createHash('sha256').update(clip.id+JSON.stringify(op)).digest('hex').slice(0,24);
      const edited=applyReferenceEdit(clip,op,{...shared,id:`manual-${id}`});
      await writeFile(output,JSON.stringify(edited,null,2)+'\n',{flag:'wx'});
      print({id:edited.id,output,editedKeyframe:nearestReferenceFrame(clip,time)+1,referenceMusclesRetained:!!edited.referenceMuscles});break;
    }
  }
}
try{await main(process.argv.slice(2));}catch(error){console.error(error.message);process.exitCode=2;}
