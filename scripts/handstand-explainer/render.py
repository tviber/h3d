import argparse
import bisect
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

try:
    from PIL import Image, ImageDraw, ImageFont
except ImportError as exc:
    raise SystemExit('Pillow is required: python3 -m pip install Pillow') from exc
W, H, FPS = 1280, 720, 30
BG = '#F5F6F3'
FG = '#182329'
MUTED = '#627079'
BORDER = '#D9DEDC'
WHITE = '#FFFFFF'
GRID = '#E5E9E6'
NOV = '#BA6543'
EXP = '#167B6C'
DARK = '#253639'
PALE_E = '#E5F3EE'
font_files = {}
fonts = {}


def font(s, b=False):
    key = (s, b)
    if key not in fonts:
        path, index = font_files[b]
        fonts[key] = ImageFont.truetype(str(path), s, index=index)
    return fonts[key]


def txt(d, x, y, s, n=24, color=FG, b=False, anchor='lt'):
    d.text((x, y), s, font=font(n, b), fill=color, anchor=anchor)


def rect(d, box, fill, stroke=None, r=14, width=1):
    d.rounded_rectangle(box, radius=r, fill=fill, outline=stroke, width=width)


def line(d, pts, col, width=2): d.line(pts, fill=col, width=width, joint='curve')


def circ(d, x, y, r, c, stroke=None, width=1): d.ellipse(
    (x - r, y - r, x + r, y + r), fill=c, outline=stroke, width=width)


def arrow(d, p1, p2, col, width=2, head=7):
    line(d, [p1, p2], col, width)
    a = math.atan2(p2[1] - p1[1], p2[0] - p1[0])
    u = (p2[0] - head * math.cos(a - .52), p2[1] - head * math.sin(a - .52))
    v = (p2[0] - head * math.cos(a + .52), p2[1] - head * math.sin(a + .52))
    d.polygon([p2, u, v], fill=col)


def mix(a, b, t):
    x = tuple(int(a[i:i + 2], 16) for i in (1, 3, 5))
    y = tuple(int(b[i:i + 2], 16) for i in (1, 3, 5))
    return '#' + ''.join(f'{round(u + (v - u) * t):02x}' for u, v in zip(x, y))


def header(d, k, title, sub):
    txt(d, 44, 25, 'h3d', 28, FG, True)
    line(d, [(111, 32), (111, 57)], BORDER, 2)
    txt(d, 126, 33, '运动控制实验', 19, MUTED)
    txt(d, 1236, 33, k, 19, MUTED, False, 'rt')
    txt(d, 44, 76, title, 37, FG, True)
    txt(d, 46, 126, sub, 20, MUTED)


def bottom(d, t):
    txt(d, 45, 681, 'H3D · 简化平面动力学实验，非人体神经活动实测', 15, MUTED)
    txt(d, 1236, 681, '倒立捕获阶段 · 示意人形', 15, MUTED, False, 'rt')
    line(d, [(44, 666), (1236, 666)], BORDER, 2)
    line(d, [(44, 666), (44 + 1192 * t / 28, 666)], EXP, 3)


def dataframe(sim, at):
    fs = sim['frames']
    ts = [f['t'] for f in fs]
    i = bisect.bisect_right(ts, at) - 1
    i = max(0, min(i, len(fs) - 1))
    f = fs[i]
    if i + 1 < len(fs) and at > f['t']:
        nf = fs[i + 1]
        a = min(1, (at - f['t']) / (nf['t'] - f['t']))
        return {k: v + (nf[k] - v) * a if isinstance(v, (int, float))
                and isinstance(nf.get(k), (int, float)) else v for k, v in f.items()}
    return f


def limb(d, a, b, w, col):
    line(d, [a, b], col, w)
    circ(d, *a, w / 2, col)
    circ(d, *b, w / 2, col)


def dashed_vertical(d, x, y0, y1):
    for y in range(int(y0), int(y1), 12):
        line(d, [(x, y), (x, min(y + 6, y1))], BORDER, 1)


def person(d, f, cx, base, s, color, fs=None, at=0, trail=True):
    def p(x, y): return (cx + x * s, base - y * s)
    hand = p(0, 0)
    shoulder = p(f['shoulderX'], f['shoulderY'])
    hip = p(f['hipX'], f['hipY'])
    feet = p(f['footX'], f['footY'])
    com = p(f['comX'], f['comY'])
    # actual centre of mass trace (faint)
    if trail and fs:
        prev = [p(q['comX'], q['comY']) for q in fs if max(0, at - 1.2) <= q['t'] <= at]
        if len(prev) > 1:
            line(d, prev, mix(color, WHITE, .48), 2)
    # ground-projected COM, upright support axis drawn by caller
    x, y = com
    for yy in range(int(y), int(base), 9):
        line(d, [(x, yy), (x, min(yy + 3, base))], mix(color, WHITE, .32), 1)
    # Human silhouette is *illustrative only*. All support, shoulder, hips, foot positions come from model.
    limb(d, hand, shoulder, 13, '#55676B')
    limb(d, shoulder, hip, 30, DARK)
    limb(d, hip, feet, 21, '#3C5052')
    # head near shoulder on the hand-facing side
    vx = shoulder[0] - hip[0]
    vy = shoulder[1] - hip[1]
    norm = max(1, math.hypot(vx, vy))
    hx = shoulder[0] + vx / norm * 23 + vy / norm * 16
    hy = shoulder[1] + vy / norm * 23 - vx / norm * 16
    limb(d, shoulder, (hx, hy), 8, '#55676B')
    circ(d, hx, hy, 13, DARK)
    # shoe silhouette (not an additional simulated degree of freedom)
    ux = feet[0] - hip[0]
    uy = feet[1] - hip[1]
    un = max(1, math.hypot(ux, uy))
    limb(d, feet, (feet[0] - uy / un * 16, feet[1] + ux / un * 16), 10, DARK)
    # shoe and palm, no implied additional contact.
    line(d, [(hand[0] - 9, hand[1]), (hand[0] + 11, hand[1])], DARK, 6)
    circ(d, *hip, 6, WHITE, color, 3)
    circ(d, *hand, 5, WHITE, color, 2)
    circ(d, *com, 7, WHITE, color, 3)
    circ(d, *com, 2, color)
    circ(d, x, base, 4, color)
    return com


def status(d, x, y, sim, at, settle_window):
    end = sim['frames'][-1]['t']
    done = at >= end - 1e-5
    if done or (sim['success'] and at >= sim['summary']['settleTime'] + settle_window):
        label = '稳定保持' if sim['success'] else ('越界停止' if sim['reason'] == 'out-of-range' else '未稳定')
        fill = PALE_E if sim['success'] else '#F4E8E4'
        c = EXP if sim['success'] else NOV
    else:
        label = '纠偏中'
        fill = '#EDF0EE'
        c = MUTED
    wid = 92
    rect(d, (x - wid, y, x, y + 30), fill, r=15)
    txt(d, x - wid / 2, y + 4, label, 15, c, True, 'mt')


def fmt(v): return f'{v:+.1f}' if abs(v) > 0.05 else '0.0'


def draw_panel(d, box, sim, at, col, kind, controller, settle_window):
    x0, y0, x1, y1 = box
    rect(d, box, WHITE, BORDER, 12, 1)
    txt(d, x0 + 22, y0 + 18, kind, 25, col, True)
    status(d, x1 - 18, y0 + 20, sim, at, settle_window)
    subtitle = f"启动延迟 {
        1000 *
        controller['startDelay']:g} ms · 观测 {
        1000 *
        controller['observationDelay']:g} ms"
    txt(d, x0 + 23, y0 + 52, subtitle, 16, MUTED)
    cx = (x0 + x1) / 2
    base = y1 - 68
    s = 154
    # ground / upright line / marked small capturable support marker (visual only)
    line(d, [(x0 + 28, base), (x1 - 28, base)], BORDER, 2)
    dashed_vertical(d, cx, base - 275, base)
    d.rectangle((cx - 6, base - 2, cx + 6, base + 2), fill=FG)
    f = dataframe(sim, at)
    person(d, f, cx, base, s, col, sim['frames'], at)
    # legend tucked in right margin
    lx = x1 - 105
    ly = y0 + 79
    circ(d, lx, ly + 10, 5, WHITE, col, 2)
    txt(d, lx + 12, ly, '重心', 15, MUTED)
    line(d, [(x0 + 20, y1 - 50), (x1 - 20, y1 - 50)], GRID, 1)
    txt(d, x0 + 23, y1 - 39, '倾角 ' + fmt(f['angleDeg']) + '°', 18, FG, True)
    txt(d, x0 + 183, y1 - 39, '腕 ' + fmt(f['wristTorque']) + ' N·m', 17, MUTED)
    txt(d, x1 - 20, y1 - 39, '髋 ' + fmt(f['hipTorque']) + ' N·m', 17, MUTED, False, 'rt')


def flow(d, t):
    # loop: active pulse travels, not neural data. Top header supplies provenance.
    items = [('输入', '倾角 + 角速度'), ('读取状态', '倾角与角速度'), ('腕 / 髋', '调整控制力矩'), ('身体', '新的姿态与速度')]
    xs = [44, 350, 656, 962]
    ww = 274
    y = 572
    step = int((t * 2.0) % 4)
    for i, (title, sub) in enumerate(items):
        x = xs[i]
        active = i == step
        rect(d, (x, y, x + ww, y + 72), PALE_E if active else '#EDEFEA', None, 9)
        txt(d, x + 17, y + 9, title, 19, EXP if active else FG, True)
        txt(d, x + 17, y + 39, sub, 16, MUTED)
        if i < 3:
            arrow(d, (x + ww + 5, y + 36), (xs[i + 1] - 5, y + 36), EXP if active else '#A1AEAA', 2, 7)
    # loop return thin path, clear where repeated information goes
    line(d, [(1100, 645), (1100, 654), (486, 654), (486, 646)], mix(EXP, BG, .35), 1)
    arrow(d, (486, 654), (486, 645), mix(EXP, BG, .35), 1, 5)


def trace_case(d, case, t, local, duration, num, title, data):
    a = case['novice']
    b = case['expert']
    angle, vel = case['angle'], case['velocity']
    header(d, f'实验 {num} / 03', title, f'同一初态：倾角 {angle:+g}°   ｜   蹬起后的残余角速度 {vel:+g}°/s')
    if num == 3:
        txt(d,
            1235,
            129,
            f"共同限矩：腕 {data['model']['wristLimit']:g} N·m / 髋 {data['model']['hipLimit']:g} N·m",
            17,
            MUTED,
            False,
            'rt')
    # camera time advances through actual simulation frames, then holds last
    # moments. Never synthesize success.
    dmax = max(a['frames'][-1]['t'], b['frames'][-1]['t'])
    at = min(dmax, max(0, (local - .45) / (duration - 2.0) * dmax))
    draw_panel(d, (44, 172, 628, 548), a, at, NOV, '慢反馈控制',
               data['controllers']['novice'], data['model']['settleWindow'])
    draw_panel(d, (652, 172, 1236, 548), b, at, EXP, '快速反馈控制',
               data['controllers']['expert'], data['model']['settleWindow'])
    txt(d, 640, 552, f'模拟时钟  {at:.2f} s', 13, MUTED, False, 'mt')
    flow(d, local)
    bottom(d, t)


def intro(d, t, case):
    txt(d, 44, 35, 'h3d', 30, FG, True)
    line(d, [(116, 40), (116, 67)], BORDER, 2)
    txt(d, 133, 43, '运动控制实验', 20, MUTED)
    txt(d, 45, 133, '为什么熟练以后，', 52, FG, True)
    txt(d, 45, 208, '倒立不必每次蹬得一样？', 52, FG, True)
    txt(d, 48, 319, '不同力度与角度 → 持续纠偏 → 稳定倒立', 25, EXP, True)
    txt(d, 48, 383, '用蹬起后的倾角和角速度表示不同起始条件。', 21, MUTED)
    txt(d, 48, 422, '在同一个身体模型中，只改变反馈延迟。', 21, MUTED)
    rect(d, (860, 118, 1236, 543), WHITE, BORDER, 12)
    txt(d, 1048, 141, '起始状态 → 稳定状态', 20, MUTED, False, 'mt')
    sim = case['expert']
    at = min(sim['frames'][-1]['t'], t / 3.2 * sim['frames'][-1]['t'])
    f = dataframe(sim, at)
    cx = 1048
    base = 506
    line(d, [(888, base), (1208, base)], BORDER, 2)
    dashed_vertical(d, cx, base - 291, base)
    person(d, f, cx, base, 165, EXP, sim['frames'], at)
    flow(d, t)
    bottom(d, t)


def map_panel(d, case_data, t, local):
    grid = case_data['grid']
    angles = grid['angles']
    velocities = grid['velocities']
    cells = grid['cells']
    nc = sum(c['novice'] for c in cells)
    ec = sum(c['expert'] for c in cells)
    n = len(cells)
    header(d, '结论', '成功的初始状态范围可以扩大', '每个色块是同一组输入分别交给两种控制策略后的实际模拟结果。')
    rect(d, (44, 171, 825, 640), WHITE, BORDER, 12)
    x0, y0, x1, y1 = 164, 203, 790, 550
    cw = (x1 - x0) / len(angles)
    ch = (y1 - y0) / len(velocities)
    # reveal top to bottom, always displayed accurately by 1.8 sec
    reveal = min(1, local / 1.35)
    colors = {(False, False): '#E7EBE8', (True, False): NOV, (False, True): '#7FBCAA', (True, True): EXP}
    am = {v: i for i, v in enumerate(angles)}
    vm = {v: i for i, v in enumerate(velocities)}
    for c in cells:
        ai = am[c['angle']]
        vi = len(velocities) - 1 - vm[c['velocity']]
        x = x0 + ai * cw
        y = y0 + vi * ch
        c0 = colors[(c['novice'], c['expert'])] if vi / len(velocities) <= reveal else '#F5F6F3'
        d.rectangle((x + 1, y + 1, x + cw - 1, y + ch - 1), fill=c0)
    # axis ticks use sparse labels
    stride = max(1, (len(angles) - 1) // 6)
    for ai, a in enumerate(angles):
        if ai % stride == 0 or ai == len(angles) - 1:
            txt(d, x0 + (ai + .5) * cw, y1 + 10, f'{a:g}°', 14, MUTED, False, 'mt')
    stride = max(1, (len(velocities) - 1) // 5)
    for vi, v in enumerate(velocities):
        if vi % stride == 0 or vi == len(velocities) - 1:
            yy = y0 + (len(velocities) - vi - .5) * ch
            txt(d, x0 - 11, yy, f'{v:g}', 14, MUTED, False, 'rm')
    txt(d, 58, 181, '残余角速度', 15, MUTED)
    txt(d, 58, 207, '°/s', 14, MUTED)
    txt(d, (x0 + x1) / 2, y1 + 30, '初始倾角', 17, MUTED, False, 'mt')
    for c in case_data['cases']:
        if c['angle'] not in am or c['velocity'] not in vm:
            continue
        x = x0 + am[c['angle']] * cw
        y = y0 + (len(velocities) - 1 - vm[c['velocity']]) * ch
        d.rectangle((x + 1, y + 1, x + cw - 1, y + ch - 1), outline=FG, width=2)
    legend = [('都未稳定', '#E7EBE8'), ('仅慢反馈', NOV), ('仅快速反馈', '#7FBCAA'), ('都稳定', EXP)]
    for i, (label, c) in enumerate(legend):
        x = 74 + i * 183
        d.rounded_rectangle((x, 613, x + 17, 630), fill=c, radius=3)
        txt(d, x + 25, 612, label, 14, MUTED)
    rect(d, (849, 171, 1236, 640), WHITE, BORDER, 12)
    txt(d, 873, 199, '有限网格内的稳定结果', 22, FG, True)
    txt(d, 873, 247, '慢反馈', 20, NOV, True)
    txt(d, 1212, 246, f'{nc} / {n}', 28, NOV, True, 'rt')
    txt(d, 873, 301, '快速反馈', 20, EXP, True)
    txt(d, 1212, 300, f'{ec} / {n}', 28, EXP, True, 'rt')
    line(d, [(873, 350), (1212, 350)], BORDER, 1)
    if ec > nc:
        txt(d, 873, 378, '更多输入可以被纠正，', 24, FG, True)
        txt(d, 873, 418, '而非要求每次动作相同。', 24, FG, True)
    else:
        txt(d, 873, 378, '比较反馈策略的差异。', 24, FG, True)
    txt(d, 873, 489, '并非真实人体成功率。', 19, MUTED)
    txt(d, 873, 523, '模型能力并非无限。', 19, MUTED)
    bottom(d, t)


def configure_font(path, weight, index):
    name = f'NotoSansCJK-{weight}.ttc'
    otf = f'NotoSansCJKsc-{weight}.otf'
    candidates = [Path(path).expanduser()] if path else [
        Path('/usr/share/fonts/opentype/noto') / name,
        Path.home() / 'Library/Fonts' / otf,
        Path('/Library/Fonts') / otf,
        Path.home() / '.local/share/fonts' / otf,
    ]
    selected = next((candidate for candidate in candidates if candidate.is_file()), None)
    if selected is None:
        raise SystemExit(
            f'Missing {weight} CJK font. Use --font-{weight.lower()} PATH (Noto Sans CJK SC recommended).')
    # Noto's CJK collection puts Simplified Chinese at index 2; an OTF is index 0.
    if index is None:
        index = 2 if selected.name.startswith('NotoSansCJK-') and selected.suffix.lower() == '.ttc' else 0
    try:
        ImageFont.truetype(str(selected), 24, index=index)
    except OSError as exc:
        raise SystemExit(f'Cannot read font {selected} at index {index}: {exc}') from exc
    return selected, index


def load_simulation():
    if not shutil.which('node'):
        raise SystemExit('Node.js is required to run the H3D simulation.')
    exporter = Path(__file__).with_name('export.mjs')
    result = subprocess.run(['node', str(exporter)], check=False, capture_output=True, text=True)
    if result.returncode:
        raise SystemExit(result.stderr or 'H3D simulation export failed.')
    return json.loads(result.stdout)


def render_frame(data, i):
    t = i / FPS
    im = Image.new('RGB', (W, H), BG)
    d = ImageDraw.Draw(im)
    cases = data['cases']
    if t < 3.2:
        intro(d, t, cases[0])
    elif t < 10.2:
        trace_case(d, cases[0], t, t - 3.2, 7, 1, '同样的输入，不同的控制结果', data)
    elif t < 17.2:
        trace_case(d, cases[1], t, t - 10.2, 7, 2, '改变起始条件，身体仍可纠偏', data)
    elif t < 22.6:
        trace_case(d, cases[2], t, t - 17.2, 5.4, 3, '控制能力也存在边界', data)
    else:
        map_panel(d, data, t, t - 22.6)
    return im


def main():
    parser = argparse.ArgumentParser(
        description='Render a silent H3D handstand explainer MP4 from the current simulator.')
    parser.add_argument('--output', required=True, type=Path, help='Output .mp4 path')
    parser.add_argument('--font-regular', help='Regular CJK font file (default: Noto Sans CJK SC)')
    parser.add_argument('--font-bold', help='Bold CJK font file (default: Noto Sans CJK SC)')
    parser.add_argument('--font-index', type=int, help='Font collection index; auto for Noto TTC')
    parser.add_argument('--force', action='store_true', help='Replace an existing MP4')
    args = parser.parse_args()
    output = args.output.expanduser().resolve()
    if output.suffix.lower() != '.mp4':
        parser.error('output must have a .mp4 extension')
    if output.exists() and not args.force:
        parser.error('output exists; pass --force to replace it')
    ffmpeg = shutil.which('ffmpeg')
    if not ffmpeg:
        raise SystemExit('FFmpeg is required (with libx264 support).')
    font_files[False] = configure_font(args.font_regular, 'Regular', args.font_index)
    font_files[True] = configure_font(args.font_bold, 'Bold', args.font_index)
    data = load_simulation()
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(suffix='.mp4', dir=output.parent, delete=False) as temp:
        temporary = Path(temp.name)
    command = [ffmpeg, '-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24',
               '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-', '-an', '-c:v', 'libx264', '-preset', 'fast',
               '-crf', '19', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', str(temporary)]
    ff = None
    try:
        ff = subprocess.Popen(command, stdin=subprocess.PIPE)
        for i in range(28 * FPS):
            ff.stdin.write(render_frame(data, i).tobytes())
        ff.stdin.close()
        if ff.wait() != 0:
            raise SystemExit('FFmpeg encoding failed; check libx264 availability.')
        if output.exists() and not args.force:
            raise SystemExit(f'Output appeared while rendering: {output}')
        os.replace(temporary, output)
        print(output)
    except BrokenPipeError as exc:
        raise SystemExit('FFmpeg stopped early; check encoder errors above.') from exc
    finally:
        if ff is not None and ff.poll() is None:
            ff.kill()
            ff.wait()
        temporary.unlink(missing_ok=True)


if __name__ == '__main__':
    main()
