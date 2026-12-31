// Native reference data are deliberately rendered separately from dynamics.
import { BOOCA_MUSCLE_NAMES } from './booca-avatar.js';
import { checkReference, compareReference, nativeWorldPositions } from './quality.js';

const $ = selector => document.querySelector(selector);
const fixed = (value, decimals = 2) => Number.isFinite(value) ? value.toFixed(decimals) : '—';
const text = (selector, value) => { $(selector).textContent = value; };
const pct = value => Number.isFinite(value) ? Math.round(value * 100) + '%' : '—';

let active = null;
let previousMuscles = null;
let rig = null;
export function referenceBodyBounds(clip) {
  const min=[Infinity,Infinity,Infinity], max=[-Infinity,-Infinity,-Infinity];
  const add=(v, pad)=>v.forEach((value,i)=>{min[i]=Math.min(min[i],value-pad);max[i]=Math.max(max[i],value+pad);});
  // Include exact local-rig joint locations through the entire clip, plus a
  // conservative skin margin. Do not fit distant ball or equipment paths.
  const stride=Math.max(1,Math.floor(clip.frames.length/100));
  for(let i=0;i<clip.frames.length;i+=stride) {
    const frame=clip.frames[i];
    try { for(const p of nativeWorldPositions(clip,frame,rig)) add(p,.15); }
    catch { add(frame.root,1.1); }
  }
  const last=clip.frames.at(-1);
  try { for(const p of nativeWorldPositions(clip,last,rig)) add(p,.15); }
  catch { add(last.root,1.1); }
  return {min,max};
}
export async function loadReferenceRig() {
  const response = await fetch('/reference/assets/rig.json');
  if (!response.ok) throw new Error('参考骨架资料读取失败');
  rig = await response.json();
}
const jointLabels = {
  'left-elbow':'左肘屈曲','right-elbow':'右肘屈曲','left-knee':'左膝屈曲','right-knee':'右膝屈曲',
};
function renderJointRows(clip, frame) {
  const list = $('#reference-joints');
  if (!rig) { list.replaceChildren(); return; }
  try {
    const positions = nativeWorldPositions(clip, frame, rig);
    const rows = [];
    for (const side of ['Left','Right']) for (const [part, names] of [['elbow', [`m_${side}Arm`,`m_${side}ForeArm`,`m_${side}Hand`]], ['knee',[`m_${side}UpLeg`,`m_${side}Leg`,`m_${side}Foot`]]]) {
      const ids = names.map(name => clip.bones.indexOf(name));
      if (ids.some(i => i < 0)) continue;
      const [a,b,c] = ids.map(i => positions[i]);
      const x = a.map((v,i) => v-b[i]), y = c.map((v,i) => v-b[i]);
      const den = Math.hypot(...x)*Math.hypot(...y);
      const deg = den > 1e-10 ? 180-Math.acos(Math.max(-1,Math.min(1,x.reduce((sum,v,i)=>sum+v*y[i],0)/den)))*180/Math.PI : null;
      const row = document.createElement('div'); row.className = 'joint-row';
      const label = document.createElement('span'); label.textContent = jointLabels[`${side.toLowerCase()}-${part}`];
      const readout = document.createElement('strong'); readout.textContent = Number.isFinite(deg) ? `${deg.toFixed(1)}°` : '—';
      row.append(label, readout); rows.push(row);
    }
    if (rows.length) {
      const heading = document.createElement('div'); heading.className = 'reference-caption'; heading.textContent = '几何屈曲角 · 伸直为 0°';
      list.replaceChildren(heading, ...rows);
    } else list.replaceChildren();
  } catch { list.replaceChildren(); }
}
function renderMuscleRows(values) {
  const list = $('#reference-muscle-list');
  if (!values) {
    if (!list.children.length || previousMuscles) list.replaceChildren();
    previousMuscles = null;
    return;
  }
  if (previousMuscles && previousMuscles.every((value, index) => value === values[index])) return;
  previousMuscles = [...values];
  const rows = [];
  const heading = document.createElement('div');
  heading.className = 'reference-caption';
  heading.textContent = '肌群活动资料（非仿真，右 / 左）';
  rows.push(heading);
  for (const [i, name] of BOOCA_MUSCLE_NAMES.entries()) {
    const right = values[i * 2], left = values[i * 2 + 1];
    if (!Number.isFinite(left) && !Number.isFinite(right)) continue;
    const row = document.createElement('div');
    row.className = 'reference-muscle-row';
    for (const label of [name, pct(right), pct(left)]) {
      const cell = document.createElement('span'); cell.textContent = label; row.append(cell);
    }
    rows.push(row);
  }
  list.replaceChildren(...rows);
}
export function updateNativePanel(clip, frame) {
  if (active !== clip) {
    active = clip;
    previousMuscles = null;
    $('#reference-muscle-list').replaceChildren();
    text('#reference-bone-count', String(clip.bones.length));
    text('#reference-props', clip.props?.length ? `${clip.props.length} 条 · 示意器械及路径` : '无');
    text('#reference-source', clip.provenance.kind === 'manual' ? '手工修改 · 未计算肌力或反力' : 'Booca · 参考动画，不代表真实人体测量');
    const provenance = $('#reference-provenance');
    const source=clip.provenance.source ?? '';
    const boocaSource=source.startsWith('https://github.com/marcohildebrandmh-ops/booca-all-sports/');
    provenance.textContent = `${boocaSource ? 'Booca · ' : ''}${clip.provenance.license ?? '许可未注明'}`;
    provenance.title = '';
    if (boocaSource) {
      const link=document.createElement('a');link.href=source;link.target='_blank';link.rel='noreferrer';link.textContent=' · 查看来源';provenance.append(link);
    } else provenance.title = source;
    $('#reference-muscle-details').hidden = !clip.referenceMuscles?.length;
    text('#reference-muscle-source', clip.referenceMuscleSource ? `肌群资料：${clip.referenceMuscleSource}` : '');
  }
  text('#reference-root', frame.root.map(value => fixed(value, 3)).join(' / ') + ' m');
  renderMuscleRows(clip.provenance.kind === 'manual' ? null : frame.referenceMuscles);
  renderJointRows(clip, frame);
}
export function renderReferenceCheck(clip, clips, run, seek) {
  const output = $('#reference-check-results');
  output.replaceChildren();
  $('#reference-compare-results').replaceChildren();
  const comparison = $('#reference-compare-target');
  comparison.replaceChildren(new Option('选择同骨架动作', ''));
  for (const item of clips) if (item.schemaVersion === clip.schemaVersion && item.id !== clip.id
      && item.rigId === clip.rigId && item.avatarId === clip.avatarId) comparison.add(new Option(item.name, item.id));
  if (!run) { output.textContent = '尚未运行几何检查。'; return; }
  try {
    const report = checkReference(clip, {rig});
    const summary = document.createElement('p');
    summary.textContent = report.issues.length ? `发现 ${report.issues.length} 条检查提示` : '未触发所选几何检查；不代表运动正确。';
    output.append(summary);
    for (const issue of report.issues.slice(0, 20)) {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'check-issue';
      const type = {jump:'相邻帧旋转跳变',loop:'循环首尾姿态差异',support:'支撑点漂移',shape:'动作格式错误'}[issue.type] ?? issue.type;
      button.textContent = `${Number.isFinite(issue.time) ? issue.time.toFixed(2) + ' s · ' : ''}${type}${issue.bone ? ' · '+issue.bone.replace(/^m_/,'') : ''}${Number.isFinite(issue.value) ? ' · '+issue.value.toFixed(2)+(issue.unit==='deg'?'°':issue.unit==='m'?' m':'') : ''}`;
      button.title = issue.message ?? '';
      if (Number.isFinite(issue.time)) button.addEventListener('click', () => seek(issue.time));
      else button.disabled = true;
      output.append(button);
    }
    if (report.issues.length > 20) {
      const more = document.createElement('small'); more.textContent = '其余检查可通过 CLI 查看完整报告。'; output.append(more);
    }
    const limits = document.createElement('small'); limits.textContent = '几何检查仅用于发现可疑姿态，不评价个体能力。'; output.append(limits);
  } catch (error) { output.textContent = `检查失败：${error.message}`; }
}
export function renderReferenceComparison(clip, target) {
  const output = $('#reference-compare-results');
  output.replaceChildren();
  if (!target) { output.textContent = '请先选择参照动作。'; return; }
  try {
    const report = compareReference(clip, target, {rig});
    const label = document.createElement('p');
    label.textContent = '按相对进度对齐，不是肌力或技术评分。';
    output.append(label);
    const rows = document.createElement('dl'); rows.className = 'reference-readouts';
    const add = (name, value) => {
      const row = document.createElement('div'), dt = document.createElement('dt'), dd = document.createElement('dd');
      dt.textContent = name; dd.textContent = value;
      row.append(dt,dd); rows.append(row);
    };
    add('根相对位移 RMS', fixed(report.rootDisplacementRmsMeters,3) + ' m');
    for (const item of [...report.perBone].sort((a,b) => b.rmsDegrees-a.rmsDegrees).slice(0,5)) add(item.bone.replace(/^m_/,''), fixed(item.rmsDegrees,1)+'° RMS');
    for (const [joint, item] of Object.entries(report.jointAngles)) add(jointLabels[joint] ?? joint, fixed(item.rmsDegrees,1)+'° RMS');
    output.append(rows);
    const note = document.createElement('small'); note.textContent = '旋转差异最大的 5 根骨骼；完整曲线可通过 CLI 输出。'; output.append(note);
  } catch (error) { output.textContent = `比较失败：${error.message}`; }
}
