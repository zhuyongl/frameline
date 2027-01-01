# 定格线 · v1.0 个人离线模板包

当前已有两种加载方式。先用[离线建库工具](../../../../tools/README.md)执行 `build_templates.py --source user`，选择 `--format json` 或 `--format both`，保留缩略图目录。

1. 在仓库根目录执行 `python tools/sync_user_pack.py --input <模板包目录>`，然后重新编译 Dev Client。
2. 把模板包放到手机文档目录 `frameline-user-pack/`（需包含 `templates.json` 与 `thumbs/`），下次打开 App 时加载。

手机相册导入结果独立存放在 `frameline-imported/`。姿态模块可用而缺少场景模型时已有手动入库路径。v1.0 Phase 3 计划补齐无姿态模块时的纯图片导入与场景向量补算。个人包和手机参考均不自动进入 v1.5 训练集。详见[功能清单](../../../../docs/ROADMAP.md#status)。
