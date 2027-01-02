import type { ReferenceOverlayState, TemplateSpec } from '../types';

/** 映射 contain 内容矩形，统一图像、关键点及 SVG 的中心、缩放和偏移。 */
export function referenceScale(w: number | undefined, h: number | undefined,
  width: number, height: number, scale: number) {
  if (!w || !h || width <= 1 || height <= 1) return { sx: scale, sy: scale };
  const ratio = Math.min(width / w, height / h) * scale;
  return { sx: ratio * w / width, sy: ratio * h / height };
}

export function transformReference(template: TemplateSpec, adjustment: ReferenceOverlayState | null,
  width: number, height: number): TemplateSpec {
  // 自动推荐也使用等比居中映射，让线稿和检测目标落在同一矩形内。
  const active = adjustment?.templateId === template.id ? adjustment : null;
  if (width <= 1 || height <= 1 || (!active && (template.source !== 'builtin' || !template.overlayUri))) return template;
  const { scale, offsetX, offsetY } = active ?? { scale: 1, offsetX: 0, offsetY: 0 };
  const {sx, sy} = referenceScale(template.overlayWidth, template.overlayHeight, width, height, scale);
  const x = (v: number) => .5 + (v - .5) * sx + offsetX / width;
  const y = (v: number) => .5 + (v - .5) * sy + offsetY / height;
  const f = template.framingSpec;
  return {
    ...template,
    framingSpec: { ...f, cx: x(f.cx), cy: y(f.cy), headroom: y(f.headroom), heightRatio: f.heightRatio * sy },
    poseSpec: !template.poseSpec ? null : {
      ...template.poseSpec, keypoints: template.poseSpec.keypoints.map(p => ({ ...p, x: x(p.x), y: y(p.y) })),
    },
  };
}
