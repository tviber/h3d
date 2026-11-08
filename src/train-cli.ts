import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getMujoco, loadModel } from './mujoco.ts';
import { loadMuscleExperiments } from './muscle-experiment.ts';
import { trainElbow, serializeTraining } from './elbow-training.ts';

const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log('npm run train -- [--sweeps 18] [--out web/elbow-training.json]');
  process.exit(0);
}
let sweeps = 18,
  out = resolve('web/elbow-training.json');
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--sweeps') sweeps = Number(args[++i]);
  else if (args[i] === '--out' && args[i + 1]) out = resolve(args[++i]);
  else throw new Error(`unknown option ${args[i]}`);
}
if (!Number.isInteger(sweeps) || sweeps < 0 || sweeps > 100)
  throw new Error('--sweeps must be in [0,100]');
const source = loadMuscleExperiments(
  fileURLToPath(new URL('../experiments/muscle-demo.json', import.meta.url)),
  ['single-elbow'],
)[0];
const mj = await getMujoco(),
  model = loadModel(mj, source.modelPath);
try {
  const result = trainElbow(mj, model, source, {
    sweeps,
    onTrial: (e) => {
      if (e.trial % 50 === 0)
        console.log(`trial ${e.trial}, loss ${e.bestLoss.toFixed(6)}`);
    },
  });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, serializeTraining(result));
  console.log(
    JSON.stringify(
      {
        status: result.status,
        trials: result.history.length,
        initial: result.initial.loss,
        optimized: result.optimized.loss,
        feedback: result.feedback.loss,
        diagnostics: result.optimized.diagnostics,
        unreachable: result.inverse.filter((x) => x.unreachable).length,
        out,
      },
      null,
      2,
    ),
  );
} finally {
  model.delete();
}
