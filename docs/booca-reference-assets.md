# Booca 参考动作资产

h3d 目前提供六条原作者制作的参考动作：杠铃深蹲、双力臂、前水平、倒立、网球正手、抓举。动作和肌肉标记是从指定版本的原始文件转换来的，不是我们重新计算或采集的数据。人体模型是艺术化的肌肉展示模型，不是经过个体标定的完整解剖模型。

来源：[Booca All Sports](https://github.com/marcohildebrandmh-ops/booca-all-sports)，固定版本 [ba802ff80134aa35f25e3bfe1dfa1e1530120cfe](https://github.com/marcohildebrandmh-ops/booca-all-sports/tree/ba802ff80134aa35f25e3bfe1dfa1e1530120cfe)。署名：

> Motions and muscle data: Booca All Sports, booca.org, CC BY 4.0.

原仓库代码采用 Apache 2.0；动作、模型、肌肉数据主要采用 CC BY 4.0。保留原始 LICENSE、LICENSE-DATA、NOTICE、THIRD_PARTY.md 副本；第三方素材适用其各自许可。没有复制原作者的品牌、宣传视频、音乐、图集或全运动库。这里分发的四个男性模型资源保持原始字节，运动文件经过格式转换，保留原 60fps 采样；位姿和器械轨迹保留六位小数（不改变时间点），循环补齐终点。每个源文件、转换文件的 SHA-256 和固定来源见 `web/reference/assets/manifest.json`。

## 重建及按需选取

现有六条已经随仓库提供，浏览器离线加载，不需要联网或 Python。

仅在需要引入/更新参考动作时，显式执行：

```sh
# 从固定 commit 只拉取这六个动作、所需模型和元数据；不下载完整仓库。
node scripts/import-booca.mjs --download

# 如果已有 Booca Git checkout，直接读固定 commit 的 Git 对象，不修改工作树：
node scripts/import-booca.mjs --source /path/to/booca-all-sports

# 指定自选动作，可重复 --motion；manifest 将只列出指定动作。
node scripts/import-booca.mjs --download --motion kniebeuge --motion vorhanden
```

自选 ID 来自 Booca 的 `app/a/daten.json`。未指定时恢复默认六条，旧的未列出 JSON 不会自动删除。当前导入器支持同一固定版本的单人、男性 66 骨骼动作，不支持双人配对、马匹、手部挂接轨迹等额外载荷，也不会假造缺失的肌群数据。遇到未知结构直接报错，保留原数据。此脚本依赖 Node 原生 API，不增加运行时依赖，不参与构建或 CI 的联网阶段。

## 坐标、格式及数据边界

`h3d.reference-motion.v1` 不同于 `h3d.motion.v1`，没有 MuJoCo 力、接触反力、功率或肌腱长度。元数据包含 `avatarId: "booca-male"`、`rigId: "booca-male-v1"`、源路径、许可及确切骨骼顺序。根位置是原始骨骼的绝对局部平移（米），坐标为 +Y 向上、+Z 向前，旋转为每骨骼绝对局部 XYZW 四元数。骨架层级和绑定姿势位于 `rig.json`。位置线性插值、四元数最短弧插值；物理轨迹与参考动画不混同。

`referenceMuscles` 保存每个原动作阶段的 50 个 Booca 数值（右、左依次，按百分数归一到 0–1）。有研究依据的来源标记单独记录为 `measuredGroups` 与 `partlyBackedGroups`，但绝大多数值可能是估算；它们不是 h3d 模拟的肌肉 activation，不能替代真实肌电或指导诊疗。参考阶段值只作分段显示，不做新的生理推断。人工编辑派生动作不得保留原动作的肌肉估计。

器械仅保存相同世界坐标中的位置与姿态，以及源定义的可见时间和已知尺寸；不宣称真实器械碰撞或接触力。模型更换和骨骼映射必须显式校验，不向共享物理 rig 写入来源的骨骼旋转。
