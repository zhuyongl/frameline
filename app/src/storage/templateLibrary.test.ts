import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { parseTemplateBundle } from './parseTemplates';
import {
  applyTemplatePrefs,
  filterTemplates,
  mergeTemplatePacks,
  visiblePortraitTemplates,
} from './templateLibrary';

const templates = parseTemplateBundle(
  JSON.parse(
    readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../../assets/templates/templates.json'),
      'utf8',
    ),
  ),
);

describe('template library filters and prefs', () => {
  it('pins favorites to the front and can hide a template', () => {
    const first = templates[0];
    const second = templates[1];
    assert.ok(first && second);
    const prefsApplied = applyTemplatePrefs(templates, {
      pinnedIds: [second.id],
      hiddenIds: [first.id],
    });
    const visible = filterTemplates(prefsApplied, {
      source: 'all',
      scene: 'all',
      framing: 'all',
      mode: 'all',
      includeHidden: false,
    });
    assert.equal(visible[0]?.id, second.id);
    assert.equal(
      visible.some((item) => item.id === first.id),
      false,
    );
  });

  it('filters by source, scene and framing', () => {
    const cafeHalf = filterTemplates(templates, {
      source: 'builtin',
      scene: 'cafe',
      framing: 'half',
      mode: 'all',
      includeHidden: false,
    });
    assert.ok(cafeHalf.length >= 1);
    assert.ok(cafeHalf.every((item) => item.framing === 'half'));
    assert.ok(cafeHalf.every((item) => item.tags.includes('cafe') || item.id.startsWith('cafe-')));
  });

  it('merges a user pack without replacing builtin ids', () => {
    const builtin = templates.slice(0, 2);
    const user = [
      { ...templates[2]!, id: 'user-01', source: 'user' as const },
      { ...templates[0]!, source: 'user' as const },
    ];
    const merged = mergeTemplatePacks(builtin, user);
    assert.equal(merged.length, 3);
    assert.equal(merged[2]?.id, 'user-01');
    assert.equal(visiblePortraitTemplates(merged).length, 3);
  });
});
