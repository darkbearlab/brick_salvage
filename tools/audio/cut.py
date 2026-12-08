"""寫實音效：從 Sonniss GDC 原檔自動切出候選片段（2026-12-08）

用法：python tools/audio/cut.py [事件名 ...]
  讀 tools/audio/jobs.json（每個遊戲音效事件 → 幾個來源檔 + 切法），
  每個來源用 ffmpeg 解成單聲道 48 kHz，找出每一聲的起點（包絡線越過門檻）、
  往後收到尾音掉到底噪或 maxLen 為止，尾巴淡出，音量對齊，轉成 ogg。
輸出（不進 git：Sonniss 授權不允許把音效原料轉發出去，倉庫是公開的）：
  sfx/cand/<事件>/<事件>_<來源序>_<段序>.ogg  候選
  sfx/cand/<事件>/sheet.png                    全部候選的波形 + 頻譜（給 Claude 看）
  sfx/cand/manifest.json                       候選清單（試聽頁 tools/audio/audition.html 讀）
需要：ffmpeg、numpy
"""
import json, os, subprocess, sys
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC = 'D:/__Sonniss GDC'
OUT = os.path.join(ROOT, 'sfx', 'cand')
SR = 48000


def decode(path, pitch=1.0, hp=0, lp=0):
    af = []
    if pitch != 1.0: af.append(f'asetrate={int(SR * pitch)},aresample={SR}')
    if hp: af.append(f'highpass=f={hp}')
    if lp: af.append(f'lowpass=f={lp}')
    cmd = ['ffmpeg', '-v', 'error', '-i', path, '-ac', '1', '-ar', str(SR)] + (['-af', ','.join(af)] if af else []) + ['-f', 'f32le', '-']
    raw = subprocess.run(cmd, capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32).copy()


def envelope(x, win=0.005):
    n = int(SR * win)
    m = len(x) // n
    e = np.sqrt(np.mean(x[:m * n].reshape(m, n) ** 2, axis=1) + 1e-12)
    return 20 * np.log10(e), n


def segments(x, o):
    """找每一聲：包絡線從低於門檻跳上門檻 = 起點；之後掉到（峰值 - tailDb）以下或碰到下一聲 / maxLen = 終點"""
    env, n = envelope(x)
    peak = env.max()
    live = env[env > -100]   # 開頭 / 結尾的數位靜音不算底噪
    floor = float(np.percentile(live, 10)) if len(live) else -90.0
    thr = max(peak + o.get('thrDb', -22), floor + 12)
    gap = int(o.get('minGap', 0.25) / 0.005)
    on, last = ([0], 0) if env[0] >= thr else ([], -10 ** 9)   # 檔案一開頭就在響（加工過的爆炸常這樣）
    for i in range(1, len(env)):
        if env[i] >= thr and env[i - 1] < thr and i - last >= gap:
            on.append(i); last = i
    segs = []
    for k, i in enumerate(on):
        nxt = on[k + 1] if k + 1 < len(on) else len(env)
        if o.get('burstEnd') and nxt - i < o['burstEnd'] / 0.005: continue   # 只要連發的最後一發（後面有完整的尾音）
        hi = min(nxt - 2, i + int(o.get('maxLen', 1.5) / 0.005))
        lp = env[i:i + 40].max() if i + 40 <= len(env) else env[i:].max()
        tail = max(lp + o.get('tailDb', -40), floor + 4)
        j = i + 4
        while j < hi and env[j] > tail: j += 1
        j = max(j, i + int(o.get('minLen', 0.08) / 0.005))
        a = max(0, (i - 2) * n)   # 起點往前 10 ms（保留起音）
        b = min(len(x), j * n)
        top = float(np.abs(x).max())   # 削波：一段裡貼著整檔最大值（而且最大值接近 0 dBFS）的樣本太多
        clip = float(np.mean(np.abs(x[a:b]) > top * 0.995)) if top > 0.97 else 0.0
        segs.append({'a': a, 'b': b, 'peakDb': float(lp), 'clip': clip, 't': a / SR})
    return segs, float(peak), float(floor)


def finish(seg, fade):
    seg = seg.copy()
    nf = max(1, int(len(seg) * fade))
    seg[-nf:] *= np.linspace(1, 0, nf) ** 2
    ni = int(SR * 0.002)
    seg[:ni] *= np.linspace(0, 1, ni)
    # 音量對齊：起音後 150 ms 的 RMS 對到 -14 dBFS，峰值不超過 -1 dBFS
    head = seg[:int(SR * 0.15)]
    rms = np.sqrt(np.mean(head ** 2) + 1e-12)
    g = min(10 ** (-14 / 20) / rms, 10 ** (-1 / 20) / (np.abs(seg).max() + 1e-9))
    return seg * g, float(20 * np.log10(g))


def write_ogg(path, seg):
    p = subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-ar', '44100', '-c:a', 'libvorbis', '-q:a', '5', path],
                       input=seg.astype(np.float32).tobytes(), capture_output=True)
    if p.returncode: raise RuntimeError(p.stderr.decode(errors='replace'))


def sheet(files, png):
    """每段一列：波形 + 對數頻譜，疊成一張圖"""
    if not files: return
    ins, fl = [], []
    for k, f in enumerate(files):
        ins += ['-i', f]
        fl.append(f'[{k}:a]apad=whole_dur=1.6,atrim=0:1.6,asplit[a{k}][b{k}];[a{k}]showwavespic=s=500x90:colors=0x30c0ff:scale=sqrt[w{k}];[b{k}]showspectrumpic=s=500x90:legend=0:scale=log:fscale=log[s{k}];[w{k}][s{k}]hstack[r{k}]')
    fl.append(''.join(f'[r{k}]' for k in range(len(files))) + f'vstack=inputs={len(files)}[o]' if len(files) > 1 else '[r0]null[o]')
    subprocess.run(['ffmpeg', '-v', 'error', '-y'] + ins + ['-filter_complex', ';'.join(fl), '-map', '[o]', '-frames:v', '1', png], check=True)


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    jobs = json.load(open(os.path.join(os.path.dirname(__file__), 'jobs.json'), encoding='utf-8'))
    want = set(sys.argv[1:])
    mpath = os.path.join(OUT, 'manifest.json')
    manifest = json.load(open(mpath, encoding='utf-8')) if os.path.exists(mpath) else {}
    for ev, J in jobs.items():
        if ev.startswith('_') or (want and ev not in want): continue
        d = os.path.join(OUT, ev); os.makedirs(d, exist_ok=True)
        for f in os.listdir(d): os.remove(os.path.join(d, f))
        cands, files = [], []
        for si, S in enumerate(J['src']):
            o = {**J.get('opt', {}), **S}
            x = decode(os.path.join(SRC, S['file']), o.get('pitch', 1.0), o.get('hp', 0), o.get('lp', 0))
            if o.get('from') or o.get('to'): x = x[int(o.get('from', 0) * SR):int(o['to'] * SR) if o.get('to') else None]
            if J.get('loop'):   # 循環音（2026-12-08）：from～to 這段頭尾交叉淡化接成一圈，一個來源一個檔
                xf = int(SR * o.get('xfade', 0.25)); seg = x[:len(x) - xf].copy()
                r = np.linspace(0, 1, xf); seg[:xf] = x[:xf] * r + x[len(x) - xf:] * (1 - r)
                seg *= min(10 ** (-14 / 20) / (np.sqrt(np.mean(seg ** 2)) + 1e-12), 10 ** (-1 / 20) / (np.abs(seg).max() + 1e-9))
                name = f'{ev}_{J.get("tag", "")}{si}_0.ogg'; write_ogg(os.path.join(d, name), seg); files.append(os.path.join(d, name))
                cands.append({'file': f'{ev}/{name}', 'src': S['file'], 'at': o.get('from', 0), 'len': round(len(seg) / SR, 2), 'gainDb': 0, 'note': S.get('note', '') + '（循環）'})
                print(f'{ev} [{si}] loop {len(seg) / SR:.2f}s'); continue
            segs, peak, floor = segments(x, o)
            segs = [s for s in segs if (o.get('clipOk') or s['clip'] < 0.004) and s['peakDb'] > peak + o.get('keepDb', -10)]
            if o.get('pick'): segs = [segs[i] for i in o['pick'] if i < len(segs)]
            step = max(1, len(segs) // o.get('take', 4)) if o.get('spread', True) else 1
            segs = segs[::step][:o.get('take', 4)]
            print(f'{ev} [{si}] {S["file"][:70]}  peak {peak:.0f} dB floor {floor:.0f} dB  -> {len(segs)} segs')
            for k, s in enumerate(segs):
                seg, gain = finish(x[s['a']:s['b']], o.get('fade', 0.35))
                name = f'{ev}_{J.get("tag", "")}{si}_{k}.ogg'   # tag：重切過的換一組編號（評分表的舊評分不會套到新的段落上）
                write_ogg(os.path.join(d, name), seg)
                files.append(os.path.join(d, name))
                cands.append({'file': f'{ev}/{name}', 'src': S['file'], 'at': round(s['t'], 2), 'len': round(len(seg) / SR, 2), 'gainDb': round(gain, 1), 'note': S.get('note', '')})
        sheet(files, os.path.join(d, 'sheet.png'))
        manifest[ev] = {'desc': J.get('desc', ''), 'cands': cands}
    json.dump(manifest, open(mpath, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)


def bank():
    """照 tools/audio/picks.json 把選中的候選複製到 sfx/game/，寫 sfx/game/bank.json（遊戲 src/audio.js 讀；沒有這個檔 = 全部用合成音）"""
    import shutil
    picks = json.load(open(os.path.join(os.path.dirname(__file__), 'picks.json'), encoding='utf-8'))
    G = os.path.join(ROOT, 'sfx', 'game')
    if os.path.isdir(G): shutil.rmtree(G)
    os.makedirs(G)
    out = {}
    for ev, P in picks.items():
        if ev.startswith('_'): continue
        src = P.get('from', ev)
        files = []
        for k, u in enumerate(P['use']):   # 'reload:1_0' = 借別的事件的段落；同一段寫兩次 = 出現機率加倍
            sv, u = u.split(':') if ':' in u else (src, u)
            f = os.path.join(OUT, sv, f'{sv}_{u}.ogg')
            if not os.path.exists(f): print('缺', f); continue
            name = f'{ev}_{k}.ogg'
            shutil.copy(f, os.path.join(G, name)); files.append(name)
        if files: out[ev] = {'files': files, 'gain': P.get('gain', 0)}
    json.dump(out, open(os.path.join(G, 'bank.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print('bank:', ', '.join(f'{k} {len(v["files"])}' for k, v in out.items()))


if __name__ == '__main__':
    bank() if '--bank' in sys.argv else main()
