# 个人离线模板包

把 `tools/build_templates.py --source user` 生成的模板包装进 App，有两种 v1 方式：

1. 在仓库根目录执行 `python tools/sync_user_pack.py --input <模板包目录>`，然后重新编译 Dev Client。
2. 把模板包放到手机文档目录 `frameline-user-pack/`（需包含 `templates.json` 与 `thumbs/`），下次打开 App 时加载。

这不是 v1.5 的 App 内相册导入。
