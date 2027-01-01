import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { describeVisionStatus } from './visionStatus';

describe('vision status presentation (G02)', () => {
  it('distinguishes lazy Android models from missing models', () => {
    const status = describeVisionStatus({
      platform: 'android', engineEnabled: true, ready: true, paused: true, degraded: false,
      poseChecked: false, sceneChecked: false, poseReady: false, sceneReady: false, consecutiveFailures: 0,
    });
    assert.match(status.poseStatusText, /按需加载/);
    assert.match(status.sceneStatusText, /按需加载/);
  });
  it('shows the analysis failure in settings even while sampling is paused', () => {
    const status = describeVisionStatus({
      platform: 'android', engineEnabled: true, ready: true, paused: true, degraded: false,
      poseReady: true, sceneReady: true, consecutiveFailures: 3,
    });
    assert.equal(status.summaryState, 'degraded');
    assert.match(status.poseStatusText, /已降级/);
  });

  it('identifies Apple Vision on iOS and keeps ready state accurate while paused in settings', () => {
    const summary = describeVisionStatus({
      platform: 'ios',
      engineEnabled: true,
      paused: true,
      ready: true,
      poseReady: true,
      sceneReady: false,
      degraded: false,
      consecutiveFailures: 0,
    });
    assert.equal(summary.poseEngineName, 'Apple Vision');
    assert.equal(summary.sceneEngineName, 'Core ML (MobileCLIP)');
    assert.equal(summary.poseStatusText, '已就绪（当前已暂停采样）');
    assert.equal(summary.sceneStatusText, '未内置（支持手动选模板）');
    assert.equal(summary.summaryState, 'paused');
  });

  it('distinguishes disabled, initializing, active, and degraded states on Android', () => {
    assert.equal(
      describeVisionStatus({
        platform: 'android',
        engineEnabled: false,
        paused: false,
        ready: false,
        poseReady: false,
        sceneReady: false,
        degraded: false,
        consecutiveFailures: 0,
      }).summaryState,
      'disabled',
    );
    assert.equal(
      describeVisionStatus({
        platform: 'android',
        engineEnabled: true,
        paused: false,
        ready: false,
        poseReady: false,
        sceneReady: false,
        degraded: false,
        consecutiveFailures: 0,
      }).summaryState,
      'initializing',
    );
    const active = describeVisionStatus({
      platform: 'android',
      engineEnabled: true,
      paused: false,
      ready: true,
      poseReady: true,
      sceneReady: true,
      degraded: false,
      consecutiveFailures: 0,
    });
    assert.equal(active.poseEngineName, 'MediaPipe');
    assert.equal(active.poseStatusText, '已就绪');
    assert.equal(active.sceneStatusText, '已就绪');

    const degraded = describeVisionStatus({
      platform: 'android',
      engineEnabled: true,
      paused: false,
      ready: true,
      poseReady: true,
      sceneReady: true,
      degraded: false,
      consecutiveFailures: 3,
    });
    assert.equal(degraded.summaryState, 'degraded');
    assert.match(degraded.poseStatusText, /已降级/);
  });
});
