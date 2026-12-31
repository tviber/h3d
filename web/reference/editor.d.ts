import type {ReferenceMotion,ReferenceVec3} from './motion.js';
import type {ReferenceRig} from './quality.js';
export type ReferenceEdit={kind:'rotate';time:number;bone:number|string;axis:'x'|'y'|'z';degrees:number}|{kind:'move-root';time:number;delta:ReferenceVec3}|{kind:'new-motion';time:number;duration:number;name?:string}|{kind:'insert-key'|'delete-key';time:number}|{kind:'reduce-keys';time:number;interval:number};
export interface EditorOptions {rig?:ReferenceRig;id?:string}
export interface ReferenceEditor {readonly clip:ReferenceMotion;readonly frameTimes:number[];readonly canUndo:boolean;readonly canRedo:boolean;apply(operation:ReferenceEdit):ReferenceMotion;undo():ReferenceMotion;redo():ReferenceMotion;toJSON():string}
export function createManualMotionFromPose(value:unknown,time:number,options?:{name?:string;id?:string;duration?:number}):ReferenceMotion;
export function nearestReferenceFrame(clip:ReferenceMotion,time:number):number;
export function applyReferenceEdit(value:unknown,operation:ReferenceEdit,options?:EditorOptions):ReferenceMotion;
export function createReferenceEditor(value:unknown,options?:EditorOptions):ReferenceEditor;
export function mountReferenceEditor(container:HTMLElement,options:{clip:ReferenceMotion;rig?:ReferenceRig;getTime?:()=>number;onChange?:(clip:ReferenceMotion,time:number)=>void;onSeek?:(time:number)=>void;onExport?:(clip:ReferenceMotion)=>void}):{destroy():void;sync(time:number):void};
