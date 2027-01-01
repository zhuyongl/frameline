export type PortraitSceneId = 'street' | 'outdoor' | 'cafe' | 'night' | 'other';

export interface PortraitSceneGroup {
  id: PortraitSceneId;
  label: string;
}

export const PORTRAIT_SCENES: PortraitSceneGroup[] = [
  { id: 'street', label: '街头' },
  { id: 'outdoor', label: '户外大景' },
  { id: 'cafe', label: '咖啡馆' },
  { id: 'night', label: '夜景' },
  { id: 'other', label: '其他' },
];

export function sceneIdFromTags(tags: string[], templateId: string): PortraitSceneId {
  for (const scene of PORTRAIT_SCENES) {
    if (tags.includes(scene.id) || templateId.startsWith(`${scene.id}-`)) {
      return scene.id;
    }
  }
  return 'other';
}

export function sceneLabel(id: PortraitSceneId): string {
  return PORTRAIT_SCENES.find((item) => item.id === id)?.label ?? '街头';
}
