"""写出 TemplateSpec JSON、SQLite 与构建报告。"""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Iterable, Sequence

from .schema import validate_template_spec
from .types import OutputFormat, TemplateRecord


def emit_bundle(
    records: Iterable[TemplateRecord],
    output_dir: Path,
    output_format: OutputFormat,
    extra_manifest: dict | None = None,
) -> dict:
    output_dir.mkdir(parents=True, exist_ok=True)
    materialised = list(records)
    payload = []
    for record in materialised:
        item = record.as_template_spec()
        validate_template_spec(item)
        payload.append(item)

    written: dict[str, str] = {}
    if output_format in ("json", "both"):
        json_path = output_dir / "templates.json"
        json_path.write_text(
            json.dumps(payload, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        written["templates"] = str(json_path)
        print(f"  已写入 {json_path}")

        manifest = {
            "version": 1,
            "schema": "TemplateSpec",
            "count": len(payload),
            "embeddingDim": 512,
            "poseKeypointCount": 33,
            "templatesFile": "templates.json",
            "thumbsDir": "thumbs",
        }
        if extra_manifest:
            manifest.update(extra_manifest)
        manifest_path = output_dir / "manifest.json"
        manifest_path.write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        written["manifest"] = str(manifest_path)
        print(f"  已写入 {manifest_path}")

    if output_format in ("sqlite", "both"):
        db_path = output_dir / "templates.db"
        write_sqlite(db_path, materialised)
        written["sqlite"] = str(db_path)
        print(f"  已写入 {db_path}")
    return {"count": len(payload), "files": written, "templates": payload}


def write_sqlite(db_path: Path, records: Sequence[TemplateRecord]) -> None:
    import numpy as np

    if db_path.exists():
        db_path.unlink()
    connection = sqlite3.connect(db_path)
    try:
        connection.execute(
            """
            CREATE TABLE templates (
              id TEXT PRIMARY KEY,
              source TEXT NOT NULL,
              mode TEXT NOT NULL,
              framing TEXT NOT NULL,
              posture TEXT,
              tags TEXT NOT NULL,
              is_pinned INTEGER NOT NULL,
              is_hidden INTEGER NOT NULL,
              thumb_uri TEXT NOT NULL,
              bg_embedding BLOB NOT NULL,
              embedding_version TEXT NOT NULL,
              framing_spec TEXT NOT NULL,
              pose_spec TEXT
            )
            """
        )
        for record in records:
            spec = record.as_template_spec()
            blob = np.asarray(record.bg_embedding, dtype="float32").tobytes()
            connection.execute(
                """
                INSERT INTO templates (
                  id, source, mode, framing, posture, tags,
                  is_pinned, is_hidden, thumb_uri, bg_embedding, embedding_version,
                  framing_spec, pose_spec
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    spec["id"],
                    spec["source"],
                    spec["mode"],
                    spec["framing"],
                    spec["posture"],
                    json.dumps(spec["tags"], ensure_ascii=False),
                    1 if spec["isPinned"] else 0,
                    1 if spec["isHidden"] else 0,
                    spec["thumbUri"],
                    blob,
                    spec["embeddingVersion"],
                    json.dumps(spec["framingSpec"], ensure_ascii=False),
                    json.dumps(spec["poseSpec"], ensure_ascii=False)
                    if spec["poseSpec"] is not None
                    else None,
                ),
            )
        connection.commit()
    finally:
        connection.close()


def write_json(path: Path, payload: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
