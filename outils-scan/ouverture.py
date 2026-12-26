"""Film d'ouverture : le même mouvement que poseOuverture() dans app.js, calculé image par image.
   python3 ouverture.py dossier_du_site sortie [heures] [formats: d,m] [instants en % pour des essais]"""
import sys,time,subprocess,os,base64
from playwright.sync_api import sync_playwright
site,out=sys.argv[1:3]; H=(sys.argv[3] if len(sys.argv)>3 else 'jour,couchant,nuit').split(','); F=(sys.argv[4] if len(sys.argv)>4 else 'd,m').split(','); X=[int(a)/100 for a in sys.argv[5].split(',')] if len(sys.argv)>5 else None
os.makedirs(out,exist_ok=True); port=8700+os.getpid()%200; srv=subprocess.Popen([sys.executable,"-m","http.server",str(port),"-d",site],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); time.sleep(.6)
FPS,N=30,127
try:
 with sync_playwright() as p:
  b=p.chromium.launch(executable_path="/usr/bin/google-chrome",args=["--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"])
  for f in F:
   for h in H:
    W,HH,DPR=(1980,900,1) if f=='d' else (780,390,1.85); c=b.new_context(viewport={"width":W,"height":HH},device_scale_factor=DPR); pg=c.new_page(); pg.on("pageerror",lambda e:print("ERR",e.stack[:300]))
    pg.add_init_script("""(()=>{let T=0;performance.now=()=>T;window.__T=t=>{T=t};window.requestAnimationFrame=()=>0;const st=setTimeout.bind(window);window.setTimeout=(f,ms=0,...a)=>ms<=40?st(f,ms,...a):0;const g=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(k,o){return g.call(this,k,k==='webgl2'?{...o,preserveDrawingBuffer:true}:o)}})()""")
    pg.goto(f"http://localhost:{port}/index.html?heure={h}"); t=time.time()
    while time.time()-t<100 and not pg.evaluate("!!window.__mat"): time.sleep(.5)
    pg.add_style_tag(content=".stage{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;max-height:none!important;z-index:99;border-radius:0!important}.panel{display:none!important}")
    pg.evaluate("""([w,h,d])=>{const r=__mat.renderer,c=__mat.camera;__mat.LQ.step=0;__mat.landingFin&&0;c.clearViewOffset();r.setPixelRatio(d);r.setSize(w,h,false);c.aspect=w/h;c.updateProjectionMatrix();c.setViewOffset=()=>{}}""",[W,HH,DPR])
    fr=[(i,i/(N-1)) for i in range(N)] if not X else [(int(x*100),x) for x in X]
    ff=None if X else subprocess.Popen(["ffmpeg","-y","-loglevel","error","-f","image2pipe","-c:v","mjpeg","-r",str(FPS),"-i","-","-vf","scale=trunc(iw/2)*2:trunc(ih/2)*2:out_color_matrix=bt709:out_range=tv,format=yuv420p","-c:v","libx264","-preset","veryslow","-crf","25" if f=='d' else "26","-colorspace","bt709","-color_primaries","bt709","-color_trc","bt709","-movflags","+faststart",f"{out}/ouverture-{h}{'-m' if f=='m' else ''}.mp4"],stdin=subprocess.PIPE)
    t=time.time()
    for i,x in fr:
      d=base64.b64decode(pg.evaluate("([x,t,q])=>{__T(t);__mat.poserOuverture(x);__mat.dessiner(t);return document.getElementById('gl').toDataURL('image/jpeg',q).split(',')[1]}",[x,3000+i*1000/FPS,.95]))
      if ff: ff.stdin.write(d)
      if X or i in(0,N-1): open(f"{out}/{h}-{f}-{i:03d}.jpg",'wb').write(d)
    if ff: ff.stdin.close(); ff.wait(); print(h,f,os.path.getsize(ff.args[-1]))
    print(h,f,round((time.time()-t)/len(fr),2),'s/image',pg.evaluate("[__mat.OUV_NOM.p,__mat.OUV_NOM.n]"),flush=True); c.close()
  b.close()
finally: srv.kill()
