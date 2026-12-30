import userTemplatesJson from '../../assets/templates/user/templates.json';
import type { TemplateSpec } from '../types';
import { parseTemplateBundle } from './parseTemplates';

let cached: TemplateSpec[] | null = null;

/** 加载编译进 App 的个人模板包。默认为空数组。 */
export function loadBundledUserTemplates(): TemplateSpec[] {
  if (cached) {
    return cached;
  }
  try {
    cached = parseTemplateBundle(userTemplatesJson).map((template) => ({
      ...template,
      source: 'user' as const,
    }));
  } catch {
    cached = [];
  }
  return cached;
}
