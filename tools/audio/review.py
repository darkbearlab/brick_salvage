"""音效評分頁（2026-12-08）：盤點清單 + 第一批候選 → sfx/review/（index.html、data.json、a/*.mp3），再用 Claude 的 artifact 發佈
用法：python tools/audio/review.py
讀 tools/audio/inventory.json（全部音效）、sfx/cand/manifest.json（候選）、tools/audio/picks.json（遊戲在用的）
mp3：手機（iOS）播 ogg 不穩，評分頁一律轉 mp3；sfx/ 不進 git（Sonniss 授權）
"""
import json, os, shutil, subprocess, sys
H = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(H))
CAND = os.path.join(ROOT, 'sfx', 'cand')
OUT = os.path.join(ROOT, 'sfx', 'review')
sys.stdout.reconfigure(encoding='utf-8')
inv = json.load(open(os.path.join(H, 'inventory.json'), encoding='utf-8'))
man = json.load(open(os.path.join(CAND, 'manifest.json'), encoding='utf-8'))
picks = json.load(open(os.path.join(H, 'picks.json'), encoding='utf-8'))
if os.path.isdir(OUT): shutil.rmtree(OUT)
os.makedirs(os.path.join(OUT, 'a'))
n = 0
for g in inv['groups']:
    for it in g['items']:
        P = picks.get(it['ev'])
        src = (P or {}).get('from', it['ev'])
        if it['status'] != 'b1' or src not in man: continue
        use = set((P or {}).get('use', []))
        it['cands'] = []
        for c in man[src]['cands']:
            cid = c['file'].split('/')[1][len(src) + 1:-4]
            mp3 = f'a/{src}_{cid}.mp3'
            if not os.path.exists(os.path.join(OUT, mp3)):
                subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', os.path.join(CAND, c['file']), '-c:a', 'libmp3lame', '-q:a', '4', os.path.join(OUT, mp3)], check=True); n += 1
            it['cands'].append({'id': cid, 'mp3': mp3, 'note': c['note'], 'len': c['len'], 'lib': c['src'].split('/')[0], 'inUse': cid in use})
json.dump(inv, open(os.path.join(OUT, 'data.json'), 'w', encoding='utf-8'), ensure_ascii=False)
shutil.copy(os.path.join(H, 'review.html'), os.path.join(OUT, 'index.html'))
print(f'{n} mp3 -> {OUT}')
