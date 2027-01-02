import { simulateHandstand, scanHandstand, HANDSTAND_MODEL, HANDSTAND_CONTROLLERS } from './model.js';

const $ = (selector, root = document) => root.querySelector(selector);
const fmt = (number, unit = '', digits = 1) => (Math.abs(number) < 10 ** -digits / 2 ? 0 : number).toFixed(digits) + unit;
const signed = (number, unit = '', digits = 0) => (number >= 10 ** -digits / 2 ? '+' : '') + fmt(number, unit, digits);
const world = (x, y) => ({ x: 180 + 104 * x, y: 240 - 104 * y });
const xy = point => `${point.x.toFixed(2)} ${point.y.toFixed(2)}`;
const setLine = (line, a, b) => { line.setAttribute('x1', a.x); line.setAttribute('y1', a.y); line.setAttribute('x2', b.x); line.setAttribute('y2', b.y); };
const setCircle = (circle, p) => { circle.setAttribute('cx', p.x); circle.setAttribute('cy', p.y); };
const setText = (el, value) => { if (el.textContent !== value) el.textContent = value; };

function createFigure(root, controller) {
  const id = `hs-arrow-${controller}`;
  // One sagittal plane. Coordinates are sampled from the numerical model, not a keyframe clip.
  const grid = Array.from({ length: 9 }, (_, i) => `<path d="M10 ${32 + 26 * i} H350"/>`).join('')
    + Array.from({ length: 13 }, (_, i) => `<path d="M${24 + 26 * i} 18 V256"/>`).join('');
  root.innerHTML = `<svg viewBox="32 8 296 260" role="img" aria-label="固定手掌的倒立模型，显示关节位置、质心、竖直参考线与反馈力矩">
    <defs><marker id="${id}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="4" markerHeight="4" orient="auto"><path d="M0 0 L10 5 L0 10 Z" fill="context-stroke"/></marker></defs>
    <g class="hs-art-grid">${grid}</g>
    <path class="hs-art-vertical" d="M180 18 V240"/>
    <path class="hs-art-ground" d="M10 240 H350" fill="none"/>
    <text class="hs-art-label" x="40" y="258">固定手掌</text>
    <path class="hs-art-path" data-art="trail"/>
    <line class="hs-art-project" data-art="projection"/>
    <line class="hs-art-arm" data-art="arm"/>
    <path class="hs-art-body" data-art="torso"/>
    <path class="hs-art-leg" data-art="leg"/>
    <line class="hs-art-limb-inset" data-art="leg-inset"/>
    <circle class="hs-art-head" data-art="head" r="9"/>
    <path data-art="feet" stroke="#3b4150" stroke-width="7" fill="none" stroke-linecap="round"/>
    <path d="M166 237 H183" stroke="#4b5260" stroke-width="6" fill="none" stroke-linecap="round"/>
    <circle class="hs-art-joint" cx="180" cy="240" r="4"/>
    <circle class="hs-art-joint" data-art="shoulder" r="4"/>
    <circle class="hs-art-joint" data-art="hip" r="4"/>
    <circle class="hs-art-com" data-art="com" r="4.5"/>
    <circle data-art="com-dot" r="1.5" fill="var(--trial-color)"/>
    <path class="hs-art-torque" data-art="wrist-torque" marker-end="url(#${id})"/>
    <path class="hs-art-torque" data-art="hip-torque" marker-end="url(#${id})"/>
  </svg>`;
  const elements = Object.fromEntries([...root.querySelectorAll('[data-art]')].map(el => [el.dataset.art, el]));
  return elements;
}
function torqueArc(path, p, magnitude, maxTorque, radius, orientation) {
  if (Math.abs(magnitude) < .05) { path.setAttribute('d', ''); return; }
  const fraction = Math.min(1, Math.abs(magnitude) / maxTorque);
  const sign = Math.sign(magnitude);
  const start = orientation - sign * .65, end = orientation + sign * (.3 + fraction * 1.1);
  const a = { x: p.x + radius * Math.cos(start), y: p.y + radius * Math.sin(start) };
  const b = { x: p.x + radius * Math.cos(end), y: p.y + radius * Math.sin(end) };
  path.setAttribute('d', `M ${xy(a)} A ${radius} ${radius} 0 0 ${sign > 0 ? 1 : 0} ${xy(b)}`);
  path.setAttribute('opacity', .45 + .55 * fraction);
}
function getFrameIndex(frames, t) {
  let lo = 0, hi = frames.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (frames[mid].t <= t) lo = mid; else hi = mid - 1;
  }
  return lo;
}
function taperedLink(a, b, widths) {
  const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
  const unit = { x: -dy / length, y: dx / length };
  const side = direction => widths.map(([along, width]) => xy({
    x: a.x + along * dx + direction * width * unit.x,
    y: a.y + along * dy + direction * width * unit.y,
  }));
  return `M${side(1).join(' L')} L${side(-1).reverse().join(' L')} Z`;
}
function renderFigure(art, trial, index, maxTorque) {
  const frame = trial.frames[index];
  const palm = world(0, 0), shoulder = world(frame.shoulderX, frame.shoulderY), hip = world(frame.hipX, frame.hipY), foot = world(frame.footX, frame.footY);
  const com = world(frame.comX, frame.comY);
  setLine(art.arm, palm, shoulder);
  art.torso.setAttribute('d', taperedLink(shoulder, hip, [[0, 8], [.32, 10], [.68, 7], [1, 7.5]]));
  art.leg.setAttribute('d', taperedLink(hip, foot, [[0, 7.5], [.25, 8], [.48, 5.5], [.68, 6], [1, 3]]));
  setLine(art['leg-inset'], hip, foot);
  // The head and foot shape are decorative and follow link directions. Only joint and COM coordinates are model states.
  const vx = shoulder.x - palm.x, vy = shoulder.y - palm.y;
  const armLength = Math.hypot(vx, vy);
  setCircle(art.head, { x: shoulder.x - vx / armLength * 10 + vy / armLength * 13, y: shoulder.y - vy / armLength * 10 - vx / armLength * 13 });
  const lx = foot.x - hip.x, ly = foot.y - hip.y, legLength = Math.hypot(lx, ly);
  art.feet.setAttribute('d', `M${xy(foot)} l${(lx / legLength * 7 + ly / legLength * 4).toFixed(2)} ${(ly / legLength * 7 - lx / legLength * 4).toFixed(2)}`);
  setCircle(art.shoulder, shoulder); setCircle(art.hip, hip); setCircle(art.com, com); setCircle(art['com-dot'], com);
  setLine(art.projection, com, { x: com.x, y: palm.y });
  const trail = trial.frames.slice(0, index + 1).filter((_, n) => n % 3 === 0 || n === index).map(f => xy(world(f.comX, f.comY)));
  art.trail.setAttribute('d', trail.length > 1 ? `M${trail.join(' L')}` : '');
  torqueArc(art['wrist-torque'], palm, frame.wristTorque, maxTorque.wrist, 25, -Math.PI / 2);
  torqueArc(art['hip-torque'], hip, frame.hipTorque, maxTorque.hip, 22, -Math.PI / 2);
}
function renderBar(bar, value, max) {
  const fraction = Math.max(-1, Math.min(1, value / max));
  bar.style.left = `${50 + Math.min(0, fraction) * 50}%`;
  bar.style.width = `${Math.abs(fraction) * 50}%`;
}

const controllers = ['novice', 'expert'];
const views = Object.fromEntries(controllers.map(controller => {
  const root = $(`[data-controller="${controller}"]`);
  return [controller, {
    art: createFigure($('[data-figure]', root), controller),
    result: $('[data-result]', root),
    values: Object.fromEntries([...root.querySelectorAll('[data-value]')].map(el => [el.dataset.value, el])),
    bars: Object.fromEntries([...root.querySelectorAll('[data-bar]')].map(el => [el.dataset.bar, el])),
    lastFrame: -1,
  }];
}));
const angle = $('#hs-angle'), velocity = $('#hs-velocity'), timeline = $('#hs-time'), play = $('#hs-play'), speed = $('#hs-speed');
const selections = [], mapButtons = [];
let trials = {}, duration = 0, time = 0, playing = false, raf = 0, lastTick = null, maxTorque = { wrist: 1, hip: 1 };
function render() {
  timeline.value = String(time);
  setText($('#hs-time-value'), `${time.toFixed(2)} / ${duration.toFixed(2)} s`);
  for (const controller of controllers) {
    const trial = trials[controller], view = views[controller];
    if (!trial) continue;
    const i = getFrameIndex(trial.frames, Math.min(time, trial.duration));
    const ended = time >= trial.duration - 1e-7;
    const status = ended ? (trial.success ? '已稳定' : trial.reason === 'out-of-range' ? '超出范围' : '未稳定') : time < HANDSTAND_CONTROLLERS[controller].startDelay ? '等待响应' : trial.summary.settleTime !== null && time >= trial.summary.settleTime ? '进入稳定范围' : '纠偏中';
    setText(view.result, status);
    view.result.dataset.state = ended ? (trial.success ? 'success' : 'failure') : 'running';
    if (view.lastFrame === i) continue;
    view.lastFrame = i;
    const f = trial.frames[i];
    renderFigure(view.art, trial, i, maxTorque);
    setText(view.values.angle, signed(f.angleDeg, '°', 1));
    setText(view.values.velocity, signed(f.angularVelocityDegS, '°/s', 1));
    setText(view.values.hip, signed(f.hipDeg, '°', 1));
    setText(view.values.wrist, signed(f.wristTorque, ' N·m', 0));
    setText(view.values.hipTorque, signed(f.hipTorque, ' N·m', 0));
    renderBar(view.bars.wrist, f.wristTorque, maxTorque.wrist);
    renderBar(view.bars.hip, f.hipTorque, maxTorque.hip);
  }
}
function stop() {
  playing = false; lastTick = null; cancelAnimationFrame(raf);
  setText(play, '▶'); play.setAttribute('aria-label', '播放');
}
function tick(now) {
  if (!playing) return;
  if (lastTick !== null) time = Math.min(duration, time + (now - lastTick) / 1000 * Number(speed.value));
  lastTick = now; render();
  if (time >= duration) stop(); else raf = requestAnimationFrame(tick);
}
function start() {
  if (duration <= 0) return;
  if (time >= duration) time = 0;
  playing = true; lastTick = null;
  setText(play, 'Ⅱ'); play.setAttribute('aria-label', '暂停');
  cancelAnimationFrame(raf); raf = requestAnimationFrame(tick);
}
function updateSelection() {
  const a = Number(angle.value), v = Number(velocity.value);
  setText($('#hs-angle-value'), signed(a, '°'));
  setText($('#hs-velocity-value'), signed(v, '°/s'));
  for (const { button, cell } of [...selections, ...mapButtons]) {
    button.setAttribute('aria-pressed', String(cell.angleDeg === a && cell.angularVelocityDegS === v));
  }
}
function run(autoplay) {
  stop(); updateSelection();
  const input = { angleDeg: Number(angle.value), angularVelocityDegS: Number(velocity.value) };
  trials = Object.fromEntries(controllers.map(controller => [controller, simulateHandstand({ ...input, controller })]));
  duration = Math.max(...controllers.map(c => trials[c].duration)); time = 0;
  // Same physical actuator bounds, not rescaled by the current run.
  maxTorque = { wrist: HANDSTAND_MODEL.wristLimit, hip: HANDSTAND_MODEL.hipLimit };
  timeline.max = String(duration); timeline.step = 'any';
  for (const view of Object.values(views)) view.lastFrame = -1;
  render(); if (autoplay) {
    const comparison = $('.hs-comparison');
    const bounds = comparison.getBoundingClientRect();
    if (matchMedia('(max-width:700px)').matches || bounds.top > innerHeight - 240 || bounds.bottom < 0) {
      comparison.scrollIntoView({ block:'start', behavior:'instant' });
    }
    start();
  }
}
function useCell(cell) {
  angle.value = String(cell.angleDeg); velocity.value = String(cell.angularVelocityDegS); run(true);
}
function cellType(cell) { return cell.novice ? (cell.expert ? 'both' : 'novice') : (cell.expert ? 'expert' : 'neither'); }
const cellLabel = { both: '均稳定', expert: '仅快速反馈稳定', novice: '仅延迟反馈稳定', neither: '均未稳定' };
function buildMap(scan) {
  const root = $('#hs-map');
  const angles = [...scan.angles].sort((a, b) => a - b), velocities = [...scan.velocities].sort((a, b) => b - a);
  root.style.gridTemplateColumns = `minmax(22px, .9fr) repeat(${angles.length}, minmax(0,1fr))`;
  const addLabel = (text, className = 'hs-map-label') => { const el = document.createElement('span'); el.className = className; el.textContent = text; root.append(el); };
  addLabel('角速度 (°/s)', 'hs-map-axis hs-axis-y');
  const byInput = new Map(scan.cells.map(cell => [`${cell.angleDeg},${cell.angularVelocityDegS}`, cell]));
  for (const v of velocities) {
    addLabel(signed(v));
    for (const a of angles) {
      const cell = byInput.get(`${a},${v}`);
      if (!cell) throw new Error('初始状态矩阵不完整');
      const button = document.createElement('button');
      const label = `倾角 ${signed(a, '°')}，角速度 ${signed(v, '°/s')}：${cellLabel[cellType(cell)]}`;
      button.type = 'button'; button.className = `hs-cell ${cellType(cell)}`;
      button.title = label; button.setAttribute('aria-label', label); button.setAttribute('aria-pressed', 'false');
      button.addEventListener('click', () => useCell(cell));
      root.append(button); mapButtons.push({ button, cell });
    }
  }
  addLabel(''); for (const a of angles) addLabel(signed(a));
  addLabel('倾角 (°)', 'hs-map-axis hs-map-axis-x');
  setText($('#hs-total-novice'), `${scan.counts.novice}/${scan.counts.total}`);
  setText($('#hs-total-expert'), `${scan.counts.expert}/${scan.counts.total}`);
}
function chooseCell(cells, kind, a, v) {
  return cells.filter(cell => cellType(cell) === kind).sort((left, right) => {
    const cost = c => ((c.angleDeg - a) / 30) ** 2 + ((c.angularVelocityDegS - v) / 90) ** 2;
    return cost(left) - cost(right);
  })[0];
}
function buildPresets(scan) {
  const definitions = [
    ['均稳定', chooseCell(scan.cells, 'both', 0, 0)],
    ['仅快速反馈稳定', chooseCell(scan.cells, 'expert', 9, -15)],
    ['仅延迟反馈稳定', chooseCell(scan.cells, 'novice', 12, 24)],
    ['均未稳定', chooseCell(scan.cells, 'neither', 26, 72)],
  ];
  for (const [label, cell] of definitions) {
    if (!cell) continue;
    const button = document.createElement('button');
    button.type = 'button'; button.setAttribute('aria-pressed', 'false');
    const name = document.createElement('span'), meta = document.createElement('small');
    name.textContent = label; meta.textContent = `${signed(cell.angleDeg, '°')} · ${signed(cell.angularVelocityDegS, '°/s')}`;
    button.append(name, meta); button.addEventListener('click', () => useCell(cell));
    $('#hs-presets').append(button); selections.push({ button, cell });
  }
  return definitions[1][1] ?? definitions[0][1] ?? scan.cells[0];
}
function fail(error) {
  stop(); const el = $('#hs-error'); el.hidden = false; el.textContent = `无法运行倒立实验：${error.message}`; console.error(error);
}
try {
  const scan = scanHandstand();
  buildMap(scan);
  const selected = buildPresets(scan);
  angle.value = String(selected.angleDeg); velocity.value = String(selected.angularVelocityDegS);
  run(false);
  const parameterChange = () => { try { run(false); } catch (error) { fail(error); } };
  angle.addEventListener('input', parameterChange); velocity.addEventListener('input', parameterChange);
  $('#hs-run').addEventListener('click', () => { try { run(true); } catch (error) { fail(error); } });
  play.addEventListener('click', () => playing ? stop() : start());
  $('#hs-restart').addEventListener('click', () => { stop(); time = 0; render(); });
  timeline.addEventListener('input', () => { stop(); time = Number(timeline.value); render(); });
  $('#hs-export').addEventListener('click', () => {
    const payload = { schemaVersion: 'h3d.handstand-trial.v1', model: HANDSTAND_MODEL, controllers: HANDSTAND_CONTROLLERS, trials };
    const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = 'h3d-handstand-trial.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
} catch (error) { fail(error); }
