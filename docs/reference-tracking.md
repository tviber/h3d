# 参考轨迹物理跟踪实验

Booca 动画提供的是运动学参考。H3D 的肌肉模型、激活分配和 MuJoCo 正向积分仍然独立：本工具只转换参考角度为控制器的目标，不把动画骨骼位置写入 `qpos`，也不采用 Booca 的肌肉百分比作为仿真输入。

## 使用

```sh
# 合成参考：现有下肢演示的目标轨迹
node src/reference-target.ts --demo

# Booca 深蹲：以原动作时长追踪髋、膝（对照组）
node src/reference-target.ts --booca-squat --limit-policy clamp

# 同一参考、完整矢状面目标（推荐研究实验）
node src/reference-target.ts --booca-squat --full-sagittal --limit-policy clamp \
  --out out/booca-full-tracking.json

# 通用输入：已映射为 MJCF 坐标的参考角度
node src/reference-target.ts --input my-angles.json --experiment countermovement-drive \
  --out out/my-tracking.json
```

默认输出 `out/reference-target.json`，不会替换网页中的物理动作文件。可选 `--duration 秒数`（不超过 10 秒）明确改变动作时间；默认保留参考时长。原模板必须有轨迹反馈、没有定时肌肉激活脉冲。仅允许有反馈增益和有限活动范围的铰链关节作为参考目标。

## 映射原理

Booca 男性骨架使用 Y 向上、Z 向前、X 向左，原生局部四元数采用 xyzw。内置深蹲提取固定验证 GLB 的 SHA-256 和骨骼顺序，只处理原始 Booca 深蹲。大腿及小腿在骨盆局部矢状面投影后，分别计算相对绑定姿势的屈曲角。H3D 的下肢 MJCF 使用伸展为正（`hip_ext`、`knee_ext`），因此取屈曲角的相反数。左右角度取均值；若两侧差大于 15° 或离开矢状面超过 30°，直接拒绝，不强行把三维动作变成二维。

深蹲参考的最大髋屈曲大于简化模型范围。默认拒绝超出范围的参考；`--limit-policy clamp` 明确允许控制器目标截断，报告原始范围、模型范围与最大截断量。未经截断的参考仍参与误差统计。

将参考和原反馈按相同归一化时间重采样成有限的 smoothstep 目标。保留原有初始状态、增益、肌肉参数、重心/骨盆反馈。目标之间的插值不等同于原动画的高频插值；非参考关节沿模板轨迹的重采样值运行。完整矢状面模式进一步从足趾方向、躯干骨段累计方向、世界骨盆朝向提取踝、躯干、骨盆角。原控制器通过髋部平衡反馈间接追踪骨盆目标（骨盆无直接执行器），没有修改反馈增益或动力学。这个简化模型的左右腿共享运动，不模拟参考中的杠铃重量或完整上肢、三维平衡。

## 自定义输入

```json
{
  "schemaVersion": "h3d.joint-target.v1",
  "duration": 1.2,
  "units": "rad",
  "convention": "h3d-mjcf-joint-coordinates",
  "provenance": {
    "source": "Synthetic three-keyframe illustration",
    "mapping": "Already in extension-positive model coordinates; no conversion"
  },
  "frames": [
    { "time": 0, "joints": { "hip_ext": -0.16, "knee_ext": -0.22 } },
    { "time": 0.6, "joints": { "hip_ext": -0.8, "knee_ext": -1.0 } },
    { "time": 1.2, "joints": { "hip_ext": -0.16, "knee_ext": -0.22 } }
  ]
}
```

时间必须严格递增，从 0 到 duration；每帧的关节集合一致，所有数值有限。使用视频或其他动作来源时，应先明确自身坐标、单位、转轴、角度偏移和来源，外部工具完成可靠转换后再导入。不能仅按名称认定坐标兼容。

## 报告解读

- `trackingRmseRad`：模拟角度与实际控制器目标的均方根误差，衡量当前控制策略的追踪能力。
- `rawReferenceRmseRad`：模拟角度与原参考角度的误差（包括模型范围、控制器重采样等差异）。
- `controllerApproximationRmseRad`：从参考转换到控制器目标产生的独立误差。
- `peakSaturationRatio` / `saturatedSampleFraction`：请求超过模型执行器力矩上限的程度及采样占比，不是人体用力或疲劳程度。
- `initialReferenceMismatchRad`：保留模板初始状态时，相对于参考起始角的差。
- `supportDiagnostics`：下肢模拟中的触地采样占比、骨盆高度范围及垂直地面反力峰值，来自模拟而非参考。
- `maxModelRangeExcursionRad` / `outsideModelRangeSampleFraction`：实际模拟轨迹越过软关节限位的最大幅度及采样比例；目标截断不代表积分轨迹永不越界。
- `samples`：约 60 Hz 的参考、控制目标、模拟角度和饱和率，便于外部画图比较。

骨盆无直接执行器，其饱和率为 N/A。

这些结果是简化模型的探索性实验，不是人体实际测量或动作质量评定。大误差、饱和和不一致的初始状态均应如实保留，以作为后续改善模型与控制策略的依据。

## 首次对照实验（3.4 秒原时长）

| 模式 | 髋跟踪 RMSE | 膝跟踪 RMSE | 踝跟踪 RMSE | 骨盆跟踪 RMSE | 躯干跟踪 RMSE |
| --- | ---: | ---: | ---: | ---: | ---: |
| 仅髋/膝替换模板 | 57.75° | 50.14° | — | — | — |
| 完整矢状面目标 | 3.42° | 1.85° | 6.05° | 4.32° | 1.32° |

两组最大髋目标截断均约 3.00°，无直接执行器饱和样本，物理有限性及内部一致性检查通过。完整模式实际髋/膝对原参考的 RMSE 分别约 3.68° / 1.88°；踝软限位仍有约 2.10° 超出。仅映射髋/膝时，下降开始跟踪尚可，接近底部失去膝屈曲，起立也失败。模板中的最大骨盆倾角约 20.6°，参考约 40.2°；踝参考最深约 -36.3°，模板约 -26.4°。这说明不协调的关节目标可能破坏整个动力链，完整目标改善了本次追踪。然而原模型没有杠铃或个体标定，不能把实验结果当作真实人体动作验证。
