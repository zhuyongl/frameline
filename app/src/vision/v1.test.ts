import assert from 'node:assert/strict';
import { it } from 'node:test';
import templates from '../../assets/templates/templates.json';
import { parseTemplateBundle } from '../storage/parseTemplates';
import { transformReference, referenceScale } from '../engine/referenceTransform';
import { compatibleTemplates, refineFraming } from './poseRetriever';
import { INITIAL_LOAD, pressureStep, moduleRetryAt, workload } from './loadPolicy';
import { evaluateCrop, matchAspect } from './framingEvaluation';

const items = parseTemplateBundle(templates).map(refineFraming);

it('gates heavy tasks independently and recovers gradually after overload', () => {
  let state = INITIAL_LOAD;
  for (let i = 0; i < 4; ++i) state = pressureStep(state, 'normal', 300);
  assert.equal(state.tier, 2);
  assert.equal(workload('G', state.tier).edge, 320);
  state = pressureStep(state, 'hot');
  assert.equal(state.tier, 3);
  for (let i = 0; i < 9; ++i) state = pressureStep(state, 'warm', 100);
  assert.equal(state.tier, 1);
  assert.equal(workload('G', state.tier).scene, false);
  assert.equal(pressureStep(state, 'memory').tier, 3);
  assert.equal(workload('G', 3).pose, false);
  assert.equal(workload('G', 3).frames, false);
  let paused = pressureStep(INITIAL_LOAD, 'memory');
  for (const pressure of ['normal', 'unknown', 'normal', 'warm'] as const) {
    paused = pressureStep(paused, pressure);
    assert.equal(paused.tier, 3);
  }
  assert.equal(pressureStep(paused, 'normal').tier, 2);
});

it('isolates diagnostic steps and backs off repeated failures', () => {
  assert.equal(workload('A',0).guides, false);
  assert.equal(workload('B',0).frames, false);
  assert.equal(workload('C',0).brightness, false);
  assert.equal(workload('D',0).pose, false);
  assert.equal(workload('E',0).scene, false);
  assert.equal(workload('F',0).scene, true);
  assert.deepEqual([2,3,4,5,6].map(n => moduleRetryAt(n,0)), [0,5000,10000,20000,Infinity]);
});

it('exposes all four framing filters and selects measurable actions', () => {
  assert.equal(items.length,28);
  assert.deepEqual(new Set(items.map(t => t.framing)), new Set(['env','full','half','closeup']));
  const close = items.find(t => t.framing === 'closeup')!;
  const hits = compatibleTemplates(items, close.poseSpec!.keypoints);
  assert.ok(hits.length && hits.every(t => t.framing === 'closeup'));
  const nonHalfPool = items.filter(t => t.framing === 'env');
  assert.deepEqual(compatibleTemplates(nonHalfPool, close.poseSpec!.keypoints), nonHalfPool);
});

it('moves the reference target and joints together without editing the stored template', () => {
  const raw = items[0]!;
  const x = raw.poseSpec!.keypoints[0]!.x;
  const changed = transformReference(raw, { templateId: raw.id, support:'framingAndPose', scene:'portrait',
    displayMode:'outline', ghostOpacity:.28, flippedHorizontal:false, scale:1.2, offsetX:10, offsetY:-10 },100,200);
  assert.ok(Math.abs(changed.poseSpec!.keypoints[0]!.x - (.6+(x-.5)*1.2)) < 1e-6);
  assert.equal(changed.framingSpec.heightRatio, raw.framingSpec.heightRatio * 1.2);
  assert.equal(raw.poseSpec!.keypoints[0]!.x,x);
});

it('fits a portrait overlay inside a landscape view without stretching the guide', () => {
  assert.deepEqual(referenceScale(400,800,600,300,1), {sx:.25, sy:1});
  assert.deepEqual(referenceScale(800,400,300,600,2), {sx:2, sy:.5});
});

const stamp = { sessionId: 'a', revision: 1, frameId: 4 };
const policy = { ...stamp, approved: 'CACNet', stable: true, referenceLocked: false, ageMs: 100 } as const;
const crop = { ...stamp, source:'CACNet', bestCropBox:[.1,.1,.9,.9] } as const;

it('extends an 810x1000 box to 810x1440 on a 900x1600 frame', () => {
  const [x,y,r,b] = matchAspect([.05,.1875,.95,.8125])!;
  assert.equal(Math.round((r-x)*900),810);
  assert.equal(Math.round((b-y)*1600),1440);
  assert.equal(matchAspect([0,1,1,0]),null);
  assert.equal(matchAspect([0,0,NaN,1]),null);
});

it('keeps the rule path for unsupported, stale, unstable and subject-cut crops', () => {
  assert.equal(evaluateCrop({...policy, approved:null},crop)?.reason,'unsupported');
  assert.equal(evaluateCrop({...policy, referenceLocked:true},crop)?.reason,'unsupported');
  assert.equal(evaluateCrop({...policy, revision:2},crop),null);
  assert.equal(evaluateCrop({...policy, ageMs:2000},crop)?.reason,'timeout');
  assert.equal(evaluateCrop({...policy, subject:[0,0,.2,.5]},crop)?.reason,'subjectCut');
  assert.equal(evaluateCrop({...policy, stable:false},crop)?.reason,'lowConfidence');
  assert.equal(evaluateCrop(policy,crop)?.decision,'refine');
  assert.equal(evaluateCrop(policy,{...crop,bestCropBox:[.125,.065,.995,.935]})?.decision,'refine');
});

it('requires a calibrated full-frame comparison for GAIC', () => {
  const p = { ...policy, approved:'GAIC', margin:.05 } as const;
  const result = { ...crop, source:'GAIC', bestCropScore:.7 } as const;
  assert.equal(evaluateCrop(p,result)?.decision,'unknown');
  assert.equal(evaluateCrop(p,{...result,fullFrameScore:.69})?.decision,'keep');
  assert.equal(evaluateCrop(p,{...result,fullFrameScore:.4})?.decision,'refine');
});
