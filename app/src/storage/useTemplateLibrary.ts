import { useCallback, useEffect, useMemo, useState } from 'react';

import type { TemplateSpec } from '../types';
import { loadBuiltinPortraitTemplates } from './builtinTemplates';
import { loadBundledUserTemplates } from './bundledUserTemplates';
import {
  applyTemplatePrefs,
  mergeTemplatePacks,
  visibleLandscapeTemplates,
  visiblePortraitTemplates,
} from './templateLibrary';
import {
  EMPTY_TEMPLATE_PREFS,
  loadTemplatePrefs,
  saveTemplatePrefs,
  toggleHidden,
  togglePinned,
  type TemplatePrefs,
} from './templatePrefs';
import { loadImportedTemplates } from '../import/persistImported';
import { loadRuntimeUserPack } from './userPack';

export function useTemplateLibrary() {
  const [prefs, setPrefs] = useState<TemplatePrefs>(EMPTY_TEMPLATE_PREFS);
  const [userTemplates, setUserTemplates] = useState<TemplateSpec[]>(() => loadBundledUserTemplates());
  const [ready, setReady] = useState(false);

  const reload = useCallback(async () => {
    const [storedPrefs, runtimePack, imported] = await Promise.all([
      loadTemplatePrefs(),
      loadRuntimeUserPack(),
      loadImportedTemplates(),
    ]);
    setPrefs(storedPrefs);
    setUserTemplates(
      mergeTemplatePacks(mergeTemplatePacks(loadBundledUserTemplates(), runtimePack.templates), imported),
    );
    setReady(true);
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const allTemplates = useMemo(() => {
    const merged = mergeTemplatePacks(loadBuiltinPortraitTemplates(), userTemplates);
    return applyTemplatePrefs(merged, prefs);
  }, [prefs, userTemplates]);

  const portraitTemplates = useMemo(() => visiblePortraitTemplates(allTemplates), [allTemplates]);
  const landscapeTemplates = useMemo(() => visibleLandscapeTemplates(allTemplates), [allTemplates]);

  const persist = useCallback(async (next: TemplatePrefs) => {
    setPrefs(next);
    await saveTemplatePrefs(next);
  }, []);

  return {
    ready,
    prefs,
    allTemplates,
    portraitTemplates,
    landscapeTemplates,
    reload,
    pinTemplate: (id: string) => persist(togglePinned(prefs, id)),
    hideTemplate: (id: string) => persist(toggleHidden(prefs, id)),
  };
}
