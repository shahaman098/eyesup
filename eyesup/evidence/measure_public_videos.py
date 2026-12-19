"""Stream public captioned tutorials, sample frames, and measure caption-reading vs on-screen change. Saves numbers only."""
import json,re,urllib.request,urllib.parse
from playwright.sync_api import sync_playwright
UA={'User-Agent':'caption-timing-check/0.1'}
want=['Citation Hunt Tool Tutorial','DAReS - How to create','Demo Video Tutorial','Editing basics - Sandboxes','How to cut a carrot','How to save lives with CPR','MediaWiki Translate Extenstion','OpenViBE signal','PAWS Tutorial','Pageviews Analysis','Quarry Tool','WDQS Tutorial','Editing with OpenRefine - Part 1','Wikipedia Content Translation Tool',"Boyle's Law"]
vids=[v for v in json.load(open('vids.json')) if any(w in v['title'] for w in want)]
def srt(t):
    u='https://commons.wikimedia.org/w/index.php?'+urllib.parse.urlencode({'title':'TimedText:'+t[5:]+'.en.srt','action':'raw'})
    s=urllib.request.urlopen(urllib.request.Request(u,headers=UA),timeout=30).read().decode('utf-8-sig','replace').replace('\r','')
    T=lambda m:int(m[0])*3600+int(m[1])*60+int(m[2])+int(m[3])/1000
    out=[]
    for b in re.split(r'\n\s*\n',s):
        m=re.search(r'(\d+):(\d+):(\d+)[,.](\d+)\s*-->\s*(\d+):(\d+):(\d+)[,.](\d+)[^\n]*\n(.*)',b,re.S)
        if m: out.append((T(m.groups()[:4]),T(m.groups()[4:8]),re.sub(r'<[^>]+>','',m.group(9)).strip()))
    return out
JS='''async ({src,dur,step})=>{const v=document.createElement('video');v.crossOrigin='anonymous';v.muted=true;v.preload='auto';v.src=src;
await new Promise((r,j)=>{v.onloadeddata=r;v.onerror=()=>j(new Error('load'));setTimeout(()=>j(new Error('timeout')),40000)});
const W=96,H=54,c=document.createElement('canvas');c.width=W;c.height=H;const x=c.getContext('2d',{willReadFrequently:true});let p=null;const out=[];
for(let t=0;t<Math.min(dur,v.duration)-0.05;t+=step){v.currentTime=t;await new Promise(r=>{v.onseeked=r;setTimeout(r,4000)});x.drawImage(v,0,0,W,H);const d=x.getImageData(0,0,W,H).data;const g=new Float32Array(W*H);
for(let i=0;i<W*H;i++)g[i]=.3*d[4*i]+.59*d[4*i+1]+.11*d[4*i+2];if(p){let n=0;const L=Math.floor(H*.85);for(let i=0;i<W*L;i++)if(Math.abs(g[i]-p[i])>18)n++;out.push([t,n/(W*L)]);}p=g;}return out}'''
res=[]
with sync_playwright() as pw:
    b=pw.chromium.launch(); pg=b.new_page(); pg.goto('https://commons.wikimedia.org/wiki/Special:BlankPage')
    for v in vids:
        try:
            cues=srt(v['title']); src=sorted(v['der'],key=lambda u:int((re.search(r'\.(\d+)p\.',u) or [0,9999])[1]))[0] if v['der'] else v['url']
            ch=pg.evaluate(JS,dict(src=src,dur=min(v['dur'],200),step=0.5))
            row=dict(title=v['title'],cues=len(cues),n=len(ch))
            lim=min(v['dur'],200); cs=[c for c in cues if c[0]<lim]
            for wpm in (160,220,300):
                read=[(a,min(e,a+max(.6,len(t.split())*60/wpm))) for a,e,t in cs]
                for th in (.01,.04):
                    act=[t for t,f in ch if f>th]; hit=[t for t in act if any(a<=t<r for a,r in read)]
                    row[f'{wpm}/{th}']=dict(active_s=len(act)*.5,conflict_s=len(hit)*.5,cues_hit=sum(any(a<=t<r for t in act) for a,r in read),cues=len(cs))
            res.append(row); json.dump(dict(row=row,ch=ch,cues=cs),open('m_'+re.sub(r'\W+','_',v['title'])[:40]+'.json','w'))
            r=row['220/0.01']; q=row['220/0.04']; print(v['title'][5:55].ljust(50),'dur',lim,'cues',len(cs),'| small change: active',r['active_s'],'conflict',r['conflict_s'],'cues',r['cues_hit'],'| big change: active',q['active_s'],'conflict',q['conflict_s'],'cues',q['cues_hit'],flush=True)
        except Exception as e: print('SKIP',v['title'][:60],str(e)[:120],flush=True)
    b.close()
json.dump(res,open('measure.json','w'))
