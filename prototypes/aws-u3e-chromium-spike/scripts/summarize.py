import json,sys,statistics as S
def p95(v): v=sorted(v); return v[min(len(v)-1,int(round(0.95*(len(v)-1)+0.4999)))] if len(v)>1 else v[0]
for fn in sys.argv[1:]:
    rows=[json.loads(l) for l in open(f'out/{fn}.jsonl') if l.strip()]
    print('==',fn,len(rows))
    def rep(name,vals):
        vals=[v for v in vals if v is not None]
        if vals: print(f'{name:28s} n={len(vals):2d} med={S.median(vals):8.0f} p95={p95(vals):8.0f} max={max(vals):8.0f}')
    sel=lambda ph,ac:[r for r in rows if r['phase']==ph and r['action']==ac]
    c=sel('cold','render'); w=sel('warm','render')
    rep('cold render Init ms',[r['init'] for r in c]); rep('cold render Duration ms',[r['dur'] for r in c])
    rep('cold init+dur ms',[(r['init'] or 0)+r['dur'] for r in c])
    rep('warm render Duration ms',[r['dur'] for r in w]); rep('warm screenshot ms',[r['resp']['t'].get('screenshotMs') for r in w])
    rep('warm pdf ms',[r['resp']['t'].get('pdfMs') for r in w]); rep('warm load ms',[r['resp']['t'].get('loadMs') for r in w])
    rep('cold unpack ms',[r['resp']['t'].get('unpackMs') for r in c]); rep('cold launch ms',[r['resp']['t'].get('launchMs') for r in c])
    rep('max mem MB render',[r['mem'] for r in c+w])
    cs=sel('cold','sharp'); ws=sel('warm','sharp')
    rep('cold sharp Init ms',[r['init'] for r in cs]); rep('cold sharp Duration',[r['dur'] for r in cs])
    rep('sharp resize ms (all)',[r['resp']['result'].get('sharpMs') for r in cs+ws]); rep('sharp max mem MB',[r['mem'] for r in cs+ws])
    print('errors',sum(1 for r in rows if 'err' in r['resp'] or 'errorMessage' in r['resp']))
