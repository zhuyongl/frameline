import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  CAPTURE_INTENT_KEY,
  INTENT_MIGRATED_KEY,
  LEGACY_MODE_KEY,
  loadOrMigrateCaptureIntent,
  type KeyValueStorage,
} from './intentMigration';

function memoryStorage(initial: Record<string, string> = {}): KeyValueStorage & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    async getItem(key) {
      return Object.prototype.hasOwnProperty.call(data, key) ? data[key]! : null;
    },
    async setItem(key, value) {
      data[key] = value;
    },
  };
}

describe('capture intent migration', () => {
  it('defaults a fresh install with no legacy key to smart and marks migration done', async () => {
    const storage = memoryStorage();
    const intent = await loadOrMigrateCaptureIntent(storage);
    assert.equal(intent, 'smart');
    assert.equal(storage.data[CAPTURE_INTENT_KEY], 'smart');
    assert.equal(storage.data[INTENT_MIGRATED_KEY], '1');
  });

  it('preserves existing portrait or landscape legacy preference', async () => {
    const portraitStorage = memoryStorage({ [LEGACY_MODE_KEY]: 'portrait' });
    assert.equal(await loadOrMigrateCaptureIntent(portraitStorage), 'portrait');
    assert.equal(portraitStorage.data[CAPTURE_INTENT_KEY], 'portrait');

    const landscapeStorage = memoryStorage({ [LEGACY_MODE_KEY]: 'landscape' });
    assert.equal(await loadOrMigrateCaptureIntent(landscapeStorage), 'landscape');
    assert.equal(landscapeStorage.data[CAPTURE_INTENT_KEY], 'landscape');
  });

  it('returns existing new captureIntent without touching legacy key', async () => {
    const storage = memoryStorage({
      [LEGACY_MODE_KEY]: 'portrait',
      [CAPTURE_INTENT_KEY]: 'smart',
    });
    assert.equal(await loadOrMigrateCaptureIntent(storage), 'smart');
    assert.equal(storage.data[LEGACY_MODE_KEY], 'portrait');
  });

  it('does not overwrite legacy key when reading fails', async () => {
    let wrote = false;
    const failing: KeyValueStorage = {
      async getItem(key) {
        if (key === LEGACY_MODE_KEY) {
          throw new Error('io error');
        }
        return null;
      },
      async setItem() {
        wrote = true;
      },
    };
    const intent = await loadOrMigrateCaptureIntent(failing);
    assert.equal(intent, 'smart');
    assert.equal(wrote, false);
  });
});
