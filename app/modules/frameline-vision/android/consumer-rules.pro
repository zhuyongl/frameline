# ONNX Runtime 通过 JNI 按名称查找 Java 类型、构造方法和字段。
# R8 无法从 Kotlin 调用链推断这些引用，需在 Release 中保留。
-keep class ai.onnxruntime.** { *; }
