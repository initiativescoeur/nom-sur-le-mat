# images d'attente : première vue du film d'ouverture, par heure et par format
import sys,time,subprocess,io
from PIL import Image
from playwright.sync_api import sync_playwright
srv=subprocess.Popen([sys.executable,"-m","http.server","8590","-d","/root/w/v3"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); time.sleep(.6)
try:
 with sync_playwright() as p:
  b=p.chromium.launch(executable_path="/usr/bin/google-chrome",args=["--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"])
  for mob in(0,1):
   for h in (sys.argv[1:] or ('jour','couchant','nuit')):
    c=b.new_context(viewport={"width":390,"height":800} if mob else {"width":1600,"height":900},is_mobile=bool(mob),has_touch=bool(mob),device_scale_factor=2 if mob else 1); pg=c.new_page(); pg.on("pageerror",lambda e:print("ERR",e.stack[:300]))
    pg.add_init_script("""(()=>{let T=0,Q=[];performance.now=()=>T;window.requestAnimationFrame=f=>Q.push(f);const st=setTimeout.bind(window);window.setTimeout=(f,ms=0,...a)=>ms<=20||ms==9000&&0?st(f,ms,...a):0;window.__adv=async ms=>{const e=T+ms;while(T<e){T+=50;const q=Q;Q=[];for(const f of q)f(T);await new Promise(r=>st(r,0))}}})()""")
    pg.goto(f"http://localhost:8590/index.html?heure={h}"); t=time.time()
    while time.time()-t<100 and not pg.evaluate("!!window.__mat"): time.sleep(.5)
    pg.evaluate("__mat.LQ.step=4"); pg.evaluate("__adv(400)"); pg.screenshot(path=f"/root/w/vue_{h}{'-m' if mob else ''}.png",timeout=90000)
    pg.add_style_tag(content=".stage>*:not(canvas),.panel,.veil,header{visibility:hidden!important}"); 
    bb=pg.evaluate("(()=>{const r=document.getElementById('gl').getBoundingClientRect();return [r.x,r.y,r.width,r.height]})()"); time.sleep(.3)
    im=Image.open(io.BytesIO(pg.screenshot(clip=dict(x=bb[0],y=bb[1],width=bb[2],height=bb[3]),timeout=90000))).convert('RGB'); f=f"/root/w/v3/assets/attente-{h}{'-m' if mob else ''}.webp"
    if mob: im=im.resize((im.width*4//5,im.height*4//5),Image.LANCZOS)
    im.save(f,quality=66,method=6); import os; print(h,mob,bb,im.size,os.path.getsize(f)); c.close()
  b.close()
finally: srv.kill()
S=Image.new('RGB',(1500,900)); 
for i,h in enumerate(('jour','couchant','nuit')):
  a=Image.open(f'/root/w/v3/assets/attente-{h}.webp'); S.paste(a.resize((500,500*a.height//a.width)),(i*500,0)); m=Image.open(f'/root/w/v3/assets/attente-{h}-m.webp'); m=m.resize((250,250*m.height//m.width)); S.paste(m,(i*500,300)); v=Image.open(f'/root/w/vue_{h}-m.png').convert('RGB'); S.paste(v.resize((250,250*v.height//v.width)),(i*500+250,300))
S.save('/root/w/s20.jpg')
