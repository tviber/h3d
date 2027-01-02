# 倒立讲解动画

可选的离线 MP4 导出工具。需要 Node.js、Python 3 + Pillow、FFmpeg（libx264）和 Noto Sans CJK SC Regular/Bold 字体。不属于常规构建或 CI。

在项目根目录运行：

```sh
python3 scripts/handstand-explainer/render.py --output out/handstand.mp4
```

未自动找到字体时，传入 `--font-regular /path/to/NotoSansCJKsc-Regular.otf --font-bold /path/to/NotoSansCJKsc-Bold.otf`。已有输出时可传 `--force`。

`export.mjs` 直接运行当前 `web/handstand/model.js`，不读取预录动作。输出为 28 秒、1280×720、30 fps、无音轨 MP4。示意人体的腕、肩、髋、足、重心位置和控制力矩来自简化平面模型；头部与鞋为图示。固定的三组教学输入的结论若随模型更新改变，导出会停止，需先重新检查讲解方案。这不是完整蹬地动作、真实人体成功率或神经活动实测。
