# 定格线 · v1.0 个人离线模板包

当前已有两种加载方式。先用[离线建库工具](../../../../tools/README.md)执行 `build_templates.py --source user`，选择 `--format json` 或 `--format both`，保留缩略图目录。

1. 在仓库根目录执行 `python tools/sync_user_pack.py --input <模板包目录>`，然后重新编译 Dev Client。
2. 把模板包放到手机文档目录 `frameline-user-pack/`（需包含 `templates.json` 与 `thumbs/`），下次打开 App 时加载。

手机相册导入也已实现，导入结果独立存放在 `frameline-imported/`。离线个人包和手机导入可同时使用，均不自动成为训练数据。Phase 2 将进一步支持缺场景模型时的纯手动参考入库，见[功能清单](../../../../docs/OPTIMIZATION_PLAN.md#status)。
