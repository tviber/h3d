# h3d

h3d 是以肌肉骨骼动力学与控制为主线的研究原型，使用 MuJoCo 对由肌腱路径产生关节力矩的简化人体模型做正向动力学仿真。仓库同时保留独立的 A/B/C 球拍动力链实验，作为外围研究工具。

近期目标是验证从肌腱几何、肌肉力到关节加速度和运动轨迹的物理链路；已接通单肘目标动作 → MuJoCo 逆动力学 → 肌肉募集 → 激励控制优化 → 正向动力学比较；三维全身控制和个体参数标定仍是后续工作。

## 定位

- 肌肉骨骼模型、Motor Control 和 MuJoCo 正向动力学是主要研究链路；肌肉力矩经关节执行器施加，不通过写入 `qpos` 播放动作。
- 测试覆盖力–速度曲线、力臂有限差分、解析肘关节加速度、肌肉/关节功率、执行器饱和、支撑偏置与扰动后的轨迹。
- A/B/C 力矩脉冲实验、PNG 报告生成器与 Three.js 查看器是独立外围工具，不被核心肌肉模拟模块导入。
- 肌肉与刚体正向动力学依赖官方 MuJoCo WASM 绑定 `@mujoco/mujoco`；Three.js 查看器显示人模和动作，并可执行显示层避碰及衣物准静态约束，不参与 MuJoCo 的控制和正向积分。PNG 报告生成器也不参与仿真。

## Motion Workbench 与单肘优化 v0.1

查看器统一使用场景、相机、动作数据和时间轴；Skeleton / Avatar / Overlay 只切换显示，不重算仿真。物理动作使用 canonical 测点骨架，GLB 是可替换外观；无物理测点的历史运动学预览仍使用显示骨骼。浅色工作台默认聚焦动作、关节与肌肉，模型导入、碰撞和衣物工具保留在 Advanced / Debug 中。

```sh
npm run train                  # 确定性 18 轮坐标搜索，写入 web/elbow-training.json
npm run web                    # http://127.0.0.1:4173/
# 在左侧 TRAINING 中选择 Reference / Initial / Optimized / Feedback
npm run train -- --sweeps 2 --out out/elbow-probe.json
```

训练为 2.8 s 的“伸直 → 90° → 保持 → 返回”，只优化两个肌肉共 26 个有界激励控制点；每个 trial 从完全重置的 MuJoCo 数据和零激活开始，不在积分过程中写入关节位置。初始方案来自真实 `mj_inverse` 与既有肌肉募集器，不是零控制弱基线。训练计算通过 CLI 执行，浏览器可载入最新结果、导入训练 JSON、同步查看轨迹和参考骨段、检查分项 Loss / 激活 / Force Map，并导出完整 JSON。

随仓库的 18 轮结果包含 721 个 trial：Pose Loss 从 0.002282 降至 0.00003075，RMSE 从 4.30° 降至 0.50°；现有 Feedback Controller 的 RMSE 为 0.29°，仍优于本次开环优化。目标逆动力学采样点没有不可达状态；优化轨迹存在约 0.18° 的伸直端软限位越界。这里证明了可重复的改善，不声称全局最优或人体生理有效性。

数学验证、模型几何修正、Loss 定义、对比数字、验证范围和肩肘扩展工作见 [v0.1 实验报告](docs/muscle-optimization-v0.1.md)。`src/muscle-force-map.ts` 提供独立状态分析，`src/muscle-inverse.ts` 使用官方 WASM 逆动力学，`src/elbow-training.ts` 复用既有 Hill 模型、激活动力学、募集器与完整记录器。

## v0.0.1 范围

已完成：

- MJCF 模型：骨盆、躯干、右上臂、前臂、手、球拍，共 5 个铰链自由度（骨盆旋转、躯干扭转、肩水平内收、肘屈、腕屈），每个自由度一个力矩电机。体段参数取自 de Leva (1996)，缩放到 75 kg。
- 控制：力矩 = f(关节, 时间)，由平滑脉冲叠加（峰值、起始时间、持续时间、方向，可选 sin² 或平台形状）。
- 每个实验记录：时间、qpos/qvel/qacc、实际执行器力矩、关节功率、累计功、拍头（弦床中心）位置/速度/加速度（雅可比计算，并用有限差分交叉校验）、动能/势能、角动量，以及各关节对拍头速度的贡献分解。
- A/B/C 对比：共用同一个模型、同一个初始姿态、同一组手臂力矩脉冲对象，自动生成 CSV、JSON、Markdown 报告和 5 张 PNG 图。
- CLI（`compare`、`run`、`info`），58 个 `node:test` 测试，GitHub Actions CI（类型检查、测试、CLI 冒烟）。

v0.0.1 的五自由度球拍模型仍是理想力矩电机模型；下面新增的肌肉实验使用独立 MJCF 和模拟模块，不改变 A/B/C 既有结果。

## 肌肉动力学主线与外围工具

现有四组肌肉驱动实验：

- `single-elbow`：站姿下垂上臂与矢状面肘屈伸（肱二头肌抗重力弯举、肱三头肌拮抗）。
- `shoulder-elbow`：上臂先从自然下垂位置抬至接近水平，再保持肩位屈肘，模拟高位绳索弯举；包含肱二头肌长头、肱三头肌长头、肱肌、前束与后束三角肌。
- `squat-to-stand`：浮动根部、骨盆、躯干、髋膝踝与四点足底接触，从深蹲起立。
- `countermovement-drive`：先下沉，再通过髋膝踝肌群完成向上蹬伸。

肌腱路径由 MuJoCo `spatial tendon` 描述。肌肉模块读取路径长度、速度和稀疏肌腱雅可比，以 `τ = −(dL/dq) · F` 计算关节力矩；力–速度曲线将向心和离心收缩分成在等长点一阶连续、单调且有界的分支。Motor Control 支持平滑开环激活脉冲与闭环目标姿态跟踪；下肢控制根据 MuJoCo 的偏置力、被动力和支撑刚体雅可比计算支撑补偿，不使用写死的体段质量或重力公式。

每个关节都记录肌肉请求力矩、MuJoCo 实际施加力矩、饱和比例和跟踪误差。汇总会标记超过执行器容量的关节；肌肉力不会被误当成已经完整施加到人体上的力矩。

Physics Simulation 负责浮动根部和关节的正向动力学、足底接触、地面反力与肌肉功率。动作文件包含身体测点、重心、关节状态、肌肉激活与肌力、总及分足地面反力、压力中心、接触点、肌腱三维路径、区域肌肉功率和动作阶段；`h3d.motion.v1` 的可选 `rig.coordinateFrame`、`rig.bodies` 与 `samples[].bodies` 还提供坐标约定、刚体绑定姿态和逐帧位置/四元数。

核心肌肉模块只依赖 MuJoCo、肌肉模型和控制模块。独立的 CLI 适配层将仿真记录转换为版本化的 `h3d.motion.v1` JSON；Three.js 查看器只读取该文件，不加载 MuJoCo，也不参与仿真控制或正向动力学，显示层的可选接触约束不会回写仿真。A/B/C 球拍实验、PNG 图表生成器和查看器都不属于核心肌肉模块的依赖。

### Avatar 适配器与动作格式

查看器默认载入 MakeHuman CC0 蒙皮人模，也可切换到简化连杆。`AvatarAdapter` 将标准人体角色映射到 Profile 指定的显示骨骼，并处理 MuJoCo 到 Three.js 的坐标转换、绑定姿态校准、上/下肢重定向和未建模关节的默认姿态。重定向只更新显示骨骼旋转及根骨位移，不改变物理记录；替换为其他 GLB/GLTF/VRM 人模时，需要提供该模型的 Profile、骨骼元数据和许可来源。

右侧“选择模型”下拉框包含 MakeHuman、CesiumMan 和短腿比例的 KayKit Knight。后两者共用通用 `HumanoidRetargeter`，从 GLB 提取并校验骨架，保留原材质和权重，按自身骨长播放相同动作。点击“导入模型”选择 GLB，可同时选择 v2 配置 JSON；“保存配置”导出骨骼映射与带资产摘要的标定报告。已支持绑定姿态校准、比例重定向和单足底接触约束；复杂衣服碰撞及真实 Tripo 当前绑骨输出仍待验收。详细格式、使用方式和限制见 [通用 Humanoid 适配方案](docs/avatar-retargeting.md)。

四组动作均可在模型间切换：`single-elbow`、`shoulder-elbow`、`squat-to-stand`、`countermovement-drive`。当前物理模型仍是降阶模型：上肢实验只驱动右侧肩肘链，下肢实验共享左右腿的矢状面运动；其他手指、足趾、肩胛和侧向自由度由显示姿态补足，不代表新增的物理自由度。

MakeHuman 模型按 CC0 提供。许可和来源记录位于 `web/models/MAKEHUMAN-LICENSE.md`、`web/models/CC0-1.0.txt` 与 `web/models/ASSET-PROVENANCE.md`。

```sh
npm run muscles   # 用 0.5 ms 仿真步长运行四组实验，更新 web/demo-motion.json
npm run web       # 启动独立静态查看器，打开 http://127.0.0.1:4173/
```

导出帧通常每 5 ms 一帧，内部积分仍使用 0.5 ms 步长。查看器可以载入其他 `h3d.motion.v1` JSON；更换动作文件不会触发重新仿真，缺少新增刚体字段的旧文件仍可读取。

这是可运行的研究原型，不是经人体数据标定的肌肉骨骼模型：肌腱视为不可伸长，肌纤维与肌腱同向，没有羽状角、疲劳或个体参数标定。下肢是共享节段运动的矢状面降阶模型，双脚通过四个接触点与地面作用；MakeHuman 是显示适配层，不会把完整三维人体能力引入物理模拟。闭环控制是演示用姿态和重心反馈，不是临床或运动表现预测。

## 安装

需要 Node.js ≥ 22.18（直接运行 `.ts` 源码，用的是 Node 内置的类型剥离，不需要编译）。

```sh
git clone <repo-url> h3d
cd h3d
npm ci
```

## 运行 A/B/C

```sh
npm run h3d -- compare            # 等价于：node src/cli.ts compare
```

默认读取 `experiments/abc.json`，结果写到 `out/abc/`。常用参数：

```sh
node src/cli.ts compare --out out/abc                  # 指定输出目录
node src/cli.ts compare --duration 0.8                 # 覆盖仿真时长 (s)
node src/cli.ts compare --no-png                       # 只要数据，不出图
node src/cli.ts compare --config experiments/abc.json  # 指定其他配置
node src/cli.ts run B                                  # 只跑某个实验（只写 CSV 和 JSON）
node src/cli.ts info                                   # 打印模型的体段质量、关节、力矩上限
```

退出码：0 表示正常，1 表示某项自检超限，2 表示参数或输入错误。

终端输出示例（本机实测，3 个实验共约 0.2 s）：

```
run  peak |v_head|   t_peak    vs first   checks
A      17.62 m/s   0.3390 s   baseline   pass   arm only (pelvis/trunk unactuated)
B      29.48 m/s   0.3145 s     +67.3%   pass   pelvis -> trunk -> arm (proximal first)
C      14.10 m/s   0.3590 s     -20.0%   pass   pelvis + trunk start with the arm
```

### 三组实验

三组实验的初始姿态都是静止（骨盆 -45°，肩 -40°，腕 -60°），时长 0.6 s。手臂脉冲完全相同：肩 60 N·m @ 0.12 s / 0.20 s，肘 25 N·m @ 0.16 s / 0.15 s，腕 6 N·m @ 0.22 s / 0.12 s。

| 实验 | 骨盆 / 躯干驱动 |
| --- | --- |
| A | 无驱动（被动：可以自由转动，只有脊柱扭转弹簧和阻尼） |
| B | 骨盆 120 N·m 从 0.00 s 开始，躯干 80 N·m 从 0.05 s 开始，各持续 0.30 s（近端先动） |
| C | 和 B 的力矩相同，但都从 0.12 s 开始，与手臂同时启动 |

### 结果（v0.0.1，`experiments/abc.json`）

| 实验 | 峰值拍头速度 | 相对 A | 峰值时刻 | 峰值前执行器总功 | 其中骨盆 + 躯干 |
| --- | --- | --- | --- | --- | --- |
| A | 17.62 m/s | 基线 | 0.3390 s | 75.2 J | 0 J |
| B | 29.48 m/s | +11.86 m/s (+67.3%) | 0.3145 s | 157.0 J | 119.7 J |
| C | 14.10 m/s | −3.52 m/s (−20.0%) | 0.3590 s | 89.7 J | 57.3 J |

在这个模型和这组力矩下：

- 同样的手臂力矩，骨盆和躯干先动（B）时拍头峰值速度高 67%，峰值提前 24.5 ms。近端关节在峰值前多做了约 120 J 的功。
- 同样的近端力矩，如果和手臂同时启动（C），拍头速度反而比 A 低 20%，尽管近端也做了约 57 J 的功。原因是 C 的躯干在手臂加速的时候才开始转，峰值时刻肩关节相对躯干是向后转的（−11.2 rad/s，对拍头速度的贡献是 −12.3 m/s）。手臂落在躯干后面，没有被"甩"出去。
- 也就是说，近端旋转的时机比它多做了多少功更重要。这个结论只针对这一组手工设定的参数，还没有做灵敏度分析（见"下一步"）。

各关节对拍头速度的分解、峰值时刻的关节角和角速度、能量平衡和限位接触情况都在 `out/abc/report.md` 里。

## 查看结果

`out/abc/` 下的文件：

| 文件 | 内容 |
| --- | --- |
| `report.md` | 所有数字表格（峰值速度、各关节做功和功率、速度分解、能量平衡、限位、自检），并引用全部图 |
| `comparison.json` | 机器可读的完整对比：模型参数、各实验的脉冲、summary、相对 A 的差值、逐位相同的输入关节 |
| `A.timeseries.csv` 等 | 每个样本一行（dt = 0.5 ms，共 1201 行），102 列，列定义见 [docs/physics-model.md](docs/physics-model.md#5-输出量定义) |
| `A.summary.json` 等 | 单个实验的配置和标量汇总 |
| `head_speed.png` | A/B/C 拍头速度随时间的曲线，标出峰值 |
| `peak_head_speed.png` | 峰值拍头速度柱状图，带相对 A 的变化 |
| `joint_power.png` | 各关节执行器功率曲线（每个关节一个小图，A/B/C 叠在一起） |
| `joint_work.png` | 峰值前各关节累计执行器功（分组条形图） |
| `joint_torque.png` | 各关节实际施加的力矩，显示手臂三个关节在 A/B/C 中完全相同 |

PNG 直接用看图软件打开即可。CSV 可以用 pandas、Excel 或任意工具读：

```python
import pandas as pd
b = pd.read_csv("out/abc/B.timeseries.csv")
b.plot(x="time", y=["head_speed", "butt_speed"])
```

## 自定义实验

配置是 JSON 格式。实验由命名的脉冲集组合而成，同一个脉冲集被多个实验引用时，它们的输入天然相同：

```json
{
  "model": "../models/upper_body.xml",
  "duration": 0.6,
  "initialPoseDeg": { "pelvis_rot": -45, "shoulder_hadd": -40, "wrist_flex": -60 },
  "pulseSets": {
    "arm": [{ "joint": "shoulder_hadd", "peak": 60, "start": 0.12, "duration": 0.2, "direction": 1 }],
    "hips": [{ "joint": "pelvis_rot", "peak": 120, "start": 0.0, "duration": 0.3, "direction": 1, "shape": "plateau", "rise": 0.05 }]
  },
  "experiments": [
    { "id": "A", "label": "arm only", "use": ["arm"] },
    { "id": "B", "label": "hips first", "use": ["arm", "hips"] }
  ]
}
```

- `model` 是相对配置文件的路径。`initialPoseDeg` 里没写的关节从 0° 开始，初速度都是 0。
- `peak` 单位 N·m（≥ 0），`direction` 取 1（向前挥拍方向）或 −1。`shape` 可选 `sin2`（默认）或 `plateau`。
- 施加的力矩 = gear · clamp(tau / gear, −1, 1)，超过上限时会被截断，并在 summary 里标为 `saturated`。
- 对比以列表中的第一个实验为基线。图表最多支持 3 个实验（3 个经过色觉验证的分类色），数据输出没有这个限制。

## 测试

```sh
npm run typecheck   # tsc --noEmit
npm test            # node:test，99 个测试，约 20 s
npm run smoke       # CLI 冒烟：compare --no-png 写到 out/smoke
```

测试覆盖：A/B/C 脉冲、执行器映射、确定性和物理自检；肌肉力-长度-速度、拮抗力臂、激活动力学、轨迹采样和有界肌肉分配；浮动基座、地面接触力、压力中心、肌腱路径、区域功率和精确动作终点；后端/查看器导入边界；PNG、报告和 CLI 输出。

## 项目结构

```
models/upper_body.xml            五自由度球拍模型
models/muscle_elbow.xml           单关节肌肉实验 MJCF
models/muscle_shoulder_elbow.xml  肩肘肌肉实验 MJCF
models/muscle_lower_body.xml      骨盆躯干、下肢与足底接触 MJCF
experiments/abc.json              A/B/C 力矩实验配置
experiments/muscle-demo.json      四组肌肉实验、轨迹和激活配置
src/control.ts                    力矩脉冲和执行器映射
src/experiment.ts                 配置加载和校验
src/simulate.ts                   原始模型正向动力学
src/analysis.ts                   峰值、做功、能量平衡、自检
src/report.ts                     CSV / JSON / Markdown 输出
src/charts.ts                     对比图
src/plot/                         PNG 编码器和栅格化
src/muscle-model.ts               肌腱几何、肌肉力和关节力矩
src/motor-control.ts              开环激活、轨迹反馈与激活分配
src/muscle-simulate.ts            肌肉模型、接触动力学与逐步记录
src/muscle-experiment.ts          肌肉实验配置加载和校验
src/motion-clip.ts                后端独立的动作 JSON 导出
src/muscle-cli.ts                 肌肉实验运行和动作导出
src/web-server.ts                 静态文件服务器，不运行仿真
web/                              Three.js 动作查看器与 Avatar 适配器
 test/muscle.test.ts              肌肉模型、控制、接触与导出测试
test/                             node:test 测试
 docs/physics-model.md            力矩模型与肌肉实验说明
```

## 近似与限制

完整清单见 [docs/physics-model.md](docs/physics-model.md#7-近似与限制)，主要几点：

- 原始 A/B/C 模型只有 5 个平面转动自由度；没有肩内外旋、前臂旋前旋后、肩上举，也没有地面反力。它仍使用理想力矩电机。
- 下肢实验是矢状面降阶模型，双侧足底接触点共享一套髋、膝、踝节段运动；没有侧向平衡、左右腿差异或真实人体蒙皮动力学。
- 肌肉使用不可伸长肌腱和近似 Hill 力模型，路径、力参数与姿态反馈尚未按个体标定；没有羽状角、疲劳和弹性肌腱。
- 关节限位是 MuJoCo 软约束。原始 A/B/C 里肘、腕（以及 B 的肩）会碰到限位，B 在峰值前被限位吸收了 19.5 J。
- A 的骨盆和躯干是被动的，不是锁死的；下肢闭环姿态/重心反馈是演示控制器，不代表生理控制或个体运动能力。

## 下一步（候选）

1. 对原始 A/B/C 模型扫描近端起始提前量和幅值，加入躯干锁死对照与灵敏度分析。
2. 用测量数据校准四组肌肉实验的肌腱路径、最大肌力和肌纤维参数，并核对接触与关节力矩方向。
3. 扩展下肢模型的三维自由度和左右独立支撑，再用轨迹优化或模型预测控制研究肌肉激活策略。

## 许可

Apache-2.0（与 MuJoCo 一致）。

### 基础动作设计预览

动作库新增五个运动学片段：左右移重、双臂上举、下蹲起立、髋折叠、左右转体。参考 Shisei 静态姿势，采用人工关键帧、五次缓动和足底 IK；显示为“动作设计预览”，不提供虚构的肌力/接触力数据。`npm run poses` 可导出这五个片段。原 MakeHuman 适配器不支持此类片段，选中时会切到 MakeHuman 通用路径。

### 角色体积与柔性衣物

通用 Humanoid 查看器新增可选的体积约束：肢体使用胶囊体和保持骨长的关节修正，衣物使用带固定缝口的准静态柔性面片。炭治郎 v3 默认启用，可分别切换“肢体防穿透”“柔性衣物”和“显示碰撞体”；其他通用模型可启用身体包络，衣物须显式配置网格。面板显示残留穿透，GLB、蒙皮权重及原始 MuJoCo 记录保留。此版本尚有服装局部残留接触及收敛/性能限制，不含惯性飘动或力反馈。配置、原理与边界见 [角色碰撞说明](docs/avatar-collision.md)。
