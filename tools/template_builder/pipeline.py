"""离线建库主流程。"""

from __future__ import annotations

import json
from argparse import Namespace
from pathlib import Path

from .constants import SCENE_TAGS, SCENE_VERSION
from .embed import TinyClipEncoder
from .export import emit_bundle, write_json
from .geometry import infer_framing, infer_posture, pose_is_plausible
from .images import list_image_paths, load_image, write_thumbnail
from .models import default_cache_dir, resolve_clip_model, resolve_pose_model
from .pose import PoseLandmarkerEngine, detect_people, extract_pose, people_report_rows
from .routing import apply_zero_person_policy
from .types import PersonDetection, TemplateRecord, TemplateSource


def log_stage(index: int, title: str) -> None:
    print(f"[{index}/5] {title}")


def load_meta_map(path: Path | None) -> dict[str, dict]:
    if path is None:
        return {}
    payload = json.loads(path.read_text(encoding="utf-8"))
    mapping: dict[str, dict] = {}
    if isinstance(payload, dict) and "photos" in payload:
        items = payload["photos"]
    else:
        items = payload
    if isinstance(items, dict):
        for key, value in items.items():
            mapping[str(key)] = dict(value)
        return mapping
    if isinstance(items, list):
        for item in items:
            filename = item.get("file") or item.get("filename") or item.get("id")
            if filename:
                mapping[str(filename)] = dict(item)
                mapping[Path(str(filename)).stem] = dict(item)
        return mapping
    raise ValueError(f"无法解析元数据文件: {path}")


def load_primary_overrides(path: Path | None) -> dict[str, int]:
    if path is None:
        return {}
    payload = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(payload, dict):
        raise ValueError("--primary-map 必须是 {文件名: 人物序号} 对象")
    return {str(key): int(value) for key, value in payload.items()}


def tags_for_image(path: Path, mode: str, route: str, meta: dict[str, dict]) -> list[str]:
    tags = [mode]
    info = meta.get(path.name) or meta.get(path.stem) or {}
    scene = info.get("scene")
    if scene:
        tags.append(str(scene))
        extra = SCENE_TAGS.get(str(scene))
        if extra:
            tags.extend(extra)
    extra_tags = info.get("tags") or []
    for tag in extra_tags:
        if tag not in tags:
            tags.append(str(tag))
    if route not in tags:
        tags.append(route)
    # 去重并保持顺序
    seen: set[str] = set()
    ordered: list[str] = []
    for tag in tags:
        if tag not in seen:
            seen.add(tag)
            ordered.append(tag)
    return ordered


def build_record(
    image_id: str,
    detection: PersonDetection,
    pose,
    embedding: list[float],
    source: TemplateSource,
    thumb_uri: str,
    tags: list[str],
) -> TemplateRecord:
    mode = "landscape" if detection.route == "landscape" else "portrait"
    mask = None
    if detection.primary_index is not None and detection.people:
        mask = detection.people[detection.primary_index].mask
    framing, framing_spec = infer_framing(pose.keypoints if pose else None, mode, mask=mask)
    pose_spec = None
    posture = None
    scene = next((tag for tag in tags if tag in {"street", "outdoor", "cafe", "night"}), None)
    if pose is not None:
        pose_spec = {
            "keypoints": pose.keypoints,
            "contourSvgPath": pose.contour_svg_path,
        }
        posture = infer_posture(pose.keypoints, scene=scene)
    return TemplateRecord(
        id=image_id,
        source=source,
        mode=mode,
        framing=framing,
        posture=posture,
        tags=tags,
        is_pinned=False,
        is_hidden=False,
        thumb_uri=thumb_uri,
        bg_embedding=embedding,
        framing_spec=framing_spec,
        pose_spec=pose_spec,
    )


def run_pipeline(args: Namespace) -> int:
    input_dir = args.input.resolve()
    output_dir = args.output.resolve()
    cache_dir = (args.cache_dir or default_cache_dir()).resolve()
    meta_map = load_meta_map(args.meta)
    overrides = load_primary_overrides(args.primary_map)

    if args.dry_run:
        log_stage(1, "加载图片（dry-run）")
        paths = list_image_paths(input_dir)
        if not paths:
            print(f"  未在 {input_dir} 找到图片。")
        for path in paths:
            print(f"  将处理 {path.relative_to(input_dir)}")
        log_stage(2, "检测人数并按 0 / 1 / >1 人分流（dry-run 跳过推理）")
        log_stage(3, "提取 33 关键点并平滑 SVG 虚线轮廓（dry-run 跳过推理）")
        log_stage(4, "提取 512d TinyCLIP 向量（dry-run 跳过推理）")
        log_stage(5, f"写出 {args.format} 模板包到 {output_dir}（dry-run 不写盘）")
        return 0

    log_stage(1, "加载图片")
    paths = list_image_paths(input_dir)
    if not paths:
        print(f"  未在 {input_dir} 找到图片。请放入 Unsplash / Pexels 或个人照片。")
        return 0

    download = not args.no_download_models
    pose_model = resolve_pose_model(args.pose_model, cache_dir, download)
    clip_model = resolve_clip_model(args.clip_model, cache_dir, download)
    print(f"  Pose 模型: {pose_model}")
    print(f"  CLIP 模型: {clip_model}")

    images = []
    for path in paths:
        image = load_image(path)
        images.append(image)
        print(f"  已加载 {path.name} ({image.width}x{image.height})")

    records: list[TemplateRecord] = []
    skipped: list[dict] = []
    people_rows: list[dict] = []
    thumbs_dir = output_dir / "thumbs"

    log_stage(2, "检测人数并按 0 / 1 / >1 人分流")
    log_stage(3, "提取 33 关键点并平滑 SVG 虚线轮廓")
    log_stage(4, "提取 512d TinyCLIP 向量")

    with PoseLandmarkerEngine(
        pose_model,
        num_poses=args.num_poses,
        min_confidence=args.min_confidence,
    ) as pose_engine, TinyClipEncoder(
        clip_model
    ) as clip_encoder:
        for image in images:
            override = overrides.get(image.path.name, overrides.get(image.path.stem))
            detection = detect_people(
                image,
                pose_engine,
                strategy=args.primary_strategy,
                override_index=override,
            )
            people_rows.extend(people_report_rows(image.path.name, detection))
            primary_note = ""
            if detection.count > 1 and detection.primary_index is not None:
                primary_note = f" (主人物 #{detection.primary_index})"
            print(f"  {image.path.name}: {detection.count} 人 -> {detection.route}{primary_note}")

            if detection.count == 0:
                skip, reason = apply_zero_person_policy(args.zero_person, args.portrait_only)
                if skip:
                    detection.skipped = True
                    detection.skip_reason = reason
                    skipped.append({"file": image.path.name, "reason": reason, "people": 0})
                    print(f"  {image.path.name}: {reason}")
                    continue
                print(f"  {image.path.name}: 无人像，转存为风景构图参考")

            pose = extract_pose(image, detection)
            if pose is not None and not pose_is_plausible(pose.keypoints):
                reason = "姿势关键点几何关系异常，已跳过该误检"
                skipped.append({"file": image.path.name, "reason": reason, "people": detection.count})
                print(f"  {image.path.name}: {reason}")
                continue
            if args.portrait_only and pose is None:
                reason = "人像专用模式下未能提取姿势，已跳过"
                skipped.append({"file": image.path.name, "reason": reason, "people": detection.count})
                print(f"  {image.path.name}: {reason}")
                continue

            embedding = clip_encoder.encode(image)
            thumb_uri = write_thumbnail(image, thumbs_dir, stem=image.path.stem)
            tags = tags_for_image(image.path, "landscape" if pose is None else "portrait", detection.route, meta_map)
            records.append(
                build_record(
                    image_id=image.path.stem,
                    detection=detection,
                    pose=pose,
                    embedding=embedding,
                    source=args.source,
                    thumb_uri=thumb_uri,
                    tags=tags,
                )
            )
            print(f"  {image.path.name}: 已写入模板 {image.path.stem}")

    log_stage(5, "写出 SQLite / JSON 模板包")
    scene_counts: dict[str, int] = {}
    for record in records:
        scene = next((tag for tag in record.tags if tag in SCENE_TAGS), "unspecified")
        scene_counts[scene] = scene_counts.get(scene, 0) + 1

    extra_manifest = {
        "source": args.source,
        "poseModel": "mediapipe-pose-landmarker-full",
        "embeddingVersion": SCENE_VERSION,
        "embeddingModel": "tinyclip-8m-int8-vision-onnx",
        "numPoses": args.num_poses,
        "primaryStrategy": args.primary_strategy,
        "zeroPersonPolicy": args.zero_person,
        "portraitOnly": bool(args.portrait_only),
        "sceneCounts": scene_counts,
        "skipped": skipped,
        "realPoseLandmarks": True,
        "realTinyClipEmbeddings": True,
    }
    emit_bundle(records, output_dir, args.format, extra_manifest=extra_manifest)
    write_json(output_dir / "people_report.json", people_rows)
    write_json(
        output_dir / "build_report.json",
        {
            "processed": len(images),
            "written": len(records),
            "skipped": skipped,
            "sceneCounts": scene_counts,
        },
    )
    print(f"完成：写入 {len(records)} 条模板，跳过 {len(skipped)} 张。")
    if skipped:
        for item in skipped:
            print(f"  跳过 {item['file']}: {item['reason']}")
    return 0
