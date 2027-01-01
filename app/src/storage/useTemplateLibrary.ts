import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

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
  removeTemplateFromPrefs,
  saveTemplatePrefs,
  toggleHidden,
  togglePinned,
  type TemplatePrefs,
} from './templatePrefs';
import {
  cleanupOrphanImportedFiles,
  deleteImportedTemplate, clearImportedTemplates,
  loadImportedTemplates,
} from '../import/persistImported';
import { loadRuntimeUserPack } from './userPack';

export function useTemplateLibrary() {
  const [prefs, setPrefs] = useState<TemplatePrefs>(EMPTY_TEMPLATE_PREFS);
  const [userTemplates, setUserTemplates] = useState<TemplateSpec[]>(() => loadBundledUserTemplates());
  const [ready, setReady] = useState(false);

  const [indexError, setIndexError] = useState(false);
  const generation = useRef(0);
  const reload = useCallback(async () => {
    const request = ++generation.current;
    const [storedPrefs, runtimePack, importedResult] = await Promise.all([
      loadTemplatePrefs().catch(() => null),
      loadRuntimeUserPack().catch(() => null),
      loadImportedTemplates()
        .then((templates) => ({ ok: true as const, templates }))
        .catch(() => ({ ok: false as const, templates: [] as TemplateSpec[] })),
    ]);
    if (request !== generation.current) return;
    setReady(true);
    setIndexError(!importedResult.ok);
    if (storedPrefs) setPrefs(storedPrefs);
    setUserTemplates(
      mergeTemplatePacks(
        mergeTemplatePacks(loadBundledUserTemplates(), runtimePack?.templates ?? []),
        importedResult.templates,
      ),
    );
  }, []);

  useEffect(() => {
    void cleanupOrphanImportedFiles().catch(() => {});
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

  const deleteTemplate = useCallback(
    async (id: string) => {
      const removed = await deleteImportedTemplate(id);
      if (!removed) {
        return false;
      }
      const nextPrefs = removeTemplateFromPrefs(prefs, id);
      await persist(nextPrefs);
      await reload();
      return true;
    },
    [persist, prefs, reload],
  );

  return {
    ready, indexError,
    clearImported: async () => {
      const ids = await clearImportedTemplates();
      await persist(ids.reduce(removeTemplateFromPrefs, prefs));
      await reload();
    },
    prefs,
    allTemplates,
    portraitTemplates,
    landscapeTemplates,
    reload,
    pinTemplate: (id: string) => persist(togglePinned(prefs, id)),
    hideTemplate: (id: string) => persist(toggleHidden(prefs, id)),
    deleteTemplate,
  };
}
