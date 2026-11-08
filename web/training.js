/** Read-only training report view. MuJoCo and training code stay outside the browser. */
function plot(series, { min = 0, max = 1, xLabel = '', label = '' } = {}) {
  const width = 258,
    height = 108,
    pad = 18;
  const xMax = Math.max(1, ...series.flatMap((s) => s.points.map((p) => p[0])));
  const span = Math.max(1e-12, max - min);
  const lines = series
    .map(
      (s) =>
        `<polyline fill="none" stroke="${s.color}" stroke-width="${s.width ?? 1.5}" ${s.dash ? 'stroke-dasharray="4 3"' : ''} points="${s.points.map(([x, y]) => `${(pad + (x / xMax) * (width - pad * 2)).toFixed(2)},${(height - pad - ((y - min) / span) * (height - pad * 2)).toFixed(2)}`).join(' ')}"/>`,
    )
    .join('');
  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${label}"><path d="M${pad} ${pad}V${height - pad}H${width - pad}" stroke="#d9e0e0" fill="none"/><text x="1" y="${pad + 3}">${max.toPrecision(2)}</text><text x="1" y="${height - pad}">${min.toPrecision(1)}</text>${lines}<text x="${pad}" y="${height - 3}">0</text><text text-anchor="end" x="${width - pad}" y="${height - 3}">${xMax.toFixed(1)} ${xLabel}</text></svg>`;
}
const colors = {
  optimized: '#256f79',
  reference: '#5d7376',
  initial: '#bbc2c4',
  feedback: '#7d898d',
};
export function createTrainingInspector({ onResult, saveJSON }) {
  let result = null;
  const panel = document.querySelector('#training-inspector');
  const status = document.querySelector('#training-status');
  function accept(value) {
    if (
      value.schemaVersion !== 'h3d.training.v1' ||
      !value.optimized?.samples?.length ||
      !value.history?.length ||
      value.clips?.length !== 4
    )
      throw Error('训练报告格式不完整');
    for (const key of ['initial', 'optimized', 'feedback'])
      if (!Number.isFinite(value[key]?.loss?.total))
        throw Error('训练报告 Loss 非有限值');
    result = value;
    onResult(result);
    const improvement =
      100 * (1 - result.optimized.loss.pose / result.initial.loss.pose);
    status.textContent = `${result.history.length} trials · Pose ${improvement >= 0 ? '↓' : '↑'} ${Math.abs(improvement).toFixed(1)}%`;
    document.querySelector('#training-metrics').replaceChildren();
    const table = document.createElement('table');
    table.className = 'metrics-table';
    const rows = [
      ['', 'Pose', 'Total', 'Max °'],
      ...['initial', 'optimized', 'feedback'].map((key) => [
        key,
        result[key].loss.pose.toExponential(2),
        result[key].loss.total.toExponential(2),
        ((result[key].loss.maxErrorRad * 180) / Math.PI).toFixed(2),
      ]),
    ];
    for (const values of rows) {
      const row = table.insertRow();
      for (const v of values) {
        const cell = row.insertCell();
        cell.textContent = v;
      }
    }
    document.querySelector('#training-metrics').append(table);
    document.querySelector('#trajectory-chart').innerHTML = plot(
      [
        {
          points: result.initial.samples.map((s) => [
            s.time,
            (s.q * 180) / Math.PI,
          ]),
          color: colors.initial,
        },
        {
          points: result.feedback.samples.map((s) => [
            s.time,
            (s.q * 180) / Math.PI,
          ]),
          color: colors.feedback,
        },
        {
          points: result.optimized.samples.map((s) => [
            s.time,
            (s.targetQ * 180) / Math.PI,
          ]),
          color: colors.reference,
          dash: true,
        },
        {
          points: result.optimized.samples.map((s) => [
            s.time,
            (s.q * 180) / Math.PI,
          ]),
          color: colors.optimized,
        },
      ],
      {
        min: -5,
        max: 100,
        xLabel: 's',
        label: 'Reference, initial, optimized and feedback joint trajectories',
      },
    );
    document.querySelector('#loss-chart').innerHTML = plot(
      [
        {
          points: result.history.map((s) => [s.trial, s.bestLoss]),
          color: colors.optimized,
        },
      ],
      {
        max: result.history[0].bestLoss,
        xLabel: 'trial',
        label: 'Best total loss for every optimization trial',
      },
    );
    const o = result.optimized;
    document.querySelector('#activation-chart').innerHTML = plot(
      [0, 1].map((i) => ({
        points: o.samples.map((s) => [s.time, s.activation[i]]),
        color: i === 0 ? colors.optimized : colors.feedback,
      })),
      {
        max: 1,
        xLabel: 's',
        label: 'Optimized biceps and triceps activations',
      },
    );
    return result;
  }
  async function load() {
    const response = await fetch('/elbow-training.json');
    if (!response.ok) throw Error('请先运行 npm run train 生成结果');
    return accept(await response.json());
  }
  document.querySelector('#training-refresh').addEventListener('click', () =>
    load().catch((e) => {
      status.textContent = e.message;
    }),
  );
  document.querySelector('#training-export').addEventListener('click', () => {
    if (result) saveJSON(result, 'elbow-training.json');
  });
  function update(clip, time) {
    panel.hidden = !clip.id.startsWith('training-');
    if (panel.hidden || !result) return;
    const key =
      clip.id === 'training-initial'
        ? 'initial'
        : clip.id === 'training-feedback'
          ? 'feedback'
          : 'optimized';
    const trial = result[key];
    const sample = trial.samples.reduce((a, b) =>
      Math.abs(b.time - time) < Math.abs(a.time - time) ? b : a,
    );
    const host = document.querySelector('#force-map');
    host.replaceChildren();
    if (clip.id === 'training-reference') {
      host.textContent = '目标为运动学轨迹；没有实际肌肉力。';
      return;
    }
    if (!sample.forceMap) {
      host.textContent = '重新运行 npm run train 以导出逐帧 Force Map。';
      return;
    }
    const table = document.createElement('table');
    table.className = 'metrics-table';
    for (const values of [
      ['Muscle', 'r (m)', 'τ (N·m)', 'Cap τ'],
      ...sample.forceMap.muscles.map((m) => [
        m.name,
        m.momentArms[0].toFixed(3),
        m.torqueContribution[0].toFixed(2),
        m.activeTorqueCapacity[0].toFixed(2),
      ]),
    ]) {
      const row = table.insertRow();
      for (const value of values) row.insertCell().textContent = value;
    }
    host.append(table);
    for (const muscle of sample.forceMap.muscles) {
      const detail = document.createElement('p');
      detail.className = 'training-help';
      detail.textContent = `${muscle.name}: L ${muscle.tendonLength.toFixed(4)} m · 激活 ${(muscle.activation * 100).toFixed(1)}%${muscle.saturated ? ' · 饱和' : ''}`;
      host.append(detail);
    }
    const diagnostic = document.createElement('p');
    diagnostic.className = 'training-help';
    const inverse = result.inverse.reduce((a, b) =>
      Math.abs(b.time - time) < Math.abs(a.time - time) ? b : a,
    );
    diagnostic.textContent = `${sample.time.toFixed(3)} s · 肌肉请求 / 实际 τ ${(sample.requestedTorque ?? sample.forceMap.jointTorques[0]).toFixed(2)} / ${(sample.appliedTorque ?? sample.forceMap.jointTorques[0]).toFixed(2)} N·m · 目标所需 τ ${inverse.requiredTorque.toFixed(2)} N·m · 募集残差 ${inverse.residual.toExponential(1)} · 不可达 ${result.inverse.filter((s) => s.unreachable).length} 帧。当前 ${key}：Pose ${trial.loss.pose.toExponential(2)} / Velocity ${trial.loss.velocity.toExponential(2)} / Activation ${trial.loss.activation.toExponential(2)} / Smooth ${trial.loss.smoothness.toExponential(2)}。`;
    host.append(diagnostic);
  }
  return { load, accept, update };
}
