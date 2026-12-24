"""Allège le modèle du bateau pour le site : retire les voiles et appendices jamais montrés, range les sommets sur 16 bits
   (précision < 1 mm) et les normales sur 8 bits. app.js les remet en décimales au chargement (extras.q = origine et échelle).
   python3 alleger_glb.py entree.glb sortie.glb"""
import json,struct,sys,re,io
import numpy as np
b=open(sys.argv[1],'rb').read(); n=struct.unpack('<I',b[12:16])[0]; J=json.loads(b[20:20+n]); B=b[28+n:]
SHOW={'sail_MS_R','sail_J0_R','foils_L_down','foils_R_up','fin_L_down','fin_R_down','boat_stick_M'}; VAR=re.compile('^(sail_|foils_|fin_|boat_stick_)')
N=J['nodes']; keep=[]
def walk(i):
    nm=N[i].get('name','')
    if VAR.match(nm) and nm not in SHOW: return False
    keep.append(i); N[i]['children']=[c for c in N[i].get('children',[]) if walk(c)]
    if not N[i]['children']: del N[i]['children']
    return True
for s in J['scenes']: s['nodes']=[i for i in s['nodes'] if walk(i)]
keep.sort(); m={o:k for k,o in enumerate(keep)}; NN=[N[i] for i in keep]
for x in NN:
    if 'children' in x: x['children']=[m[c] for c in x['children']]
for s in J['scenes']: s['nodes']=[m[i] for i in s['nodes']]
J['nodes']=NN; J.pop('animations',None); J.pop('skins',None)
def remap(items,used): u=sorted(used); return [items[i] for i in u],{o:k for k,o in enumerate(u)}
J['meshes'],mm=remap(J['meshes'],{x['mesh'] for x in NN if 'mesh' in x})
for x in NN:
    if 'mesh' in x: x['mesh']=mm[x['mesh']]
P=[p for me in J['meshes'] for p in me['primitives']]
J['materials'],mm=remap(J['materials'],{p['material'] for p in P if 'material' in p})
for p in P:
    if 'material' in p: p['material']=mm[p['material']]
def texs(o):
    if isinstance(o,dict):
        for k,v in o.items():
            if k.endswith('Texture') and isinstance(v,dict) and 'index' in v: yield v
            yield from texs(v)
    elif isinstance(o,list):
        for v in o: yield from texs(v)
T=list(texs(J['materials'])); J['textures'],mm=remap(J['textures'],{t['index'] for t in T})
for t in T: t['index']=mm[t['index']]
src=lambda t:t.get('extensions',{}).get('EXT_texture_webp',t)
J['images'],mm=remap(J['images'],{src(t)['source'] for t in J['textures']})
for t in J['textures']:
    v=mm[src(t)['source']]
    if 'source' in t: t['source']=v
    if 'EXT_texture_webp' in t.get('extensions',{}): t['extensions']['EXT_texture_webp']['source']=v
out=bytearray(); BV=[]; AC=[]
def view(d,**k):
    while len(out)%4: out.append(0)
    BV.append(dict(buffer=0,byteOffset=len(out),byteLength=len(d),**k)); out.extend(d); return len(BV)-1
def read(i):
    a=J['accessors'][i]; v=J['bufferViews'][a['bufferView']]; c={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4}[a['type']]; dt={5126:'<f4',5123:'<u2',5125:'<u4',5121:'u1'}[a['componentType']]; s=np.dtype(dt).itemsize*c
    o=v.get('byteOffset',0)+a.get('byteOffset',0); st=v.get('byteStride') or s
    return np.lib.stride_tricks.as_strided(np.frombuffer(B,'u1',offset=o,count=st*(a['count']-1)+s),(a['count'],s),(st,1)).copy().view(dt).reshape(a['count'],c)
memo={}
def q16(i):
    if i in memo: return memo[i]
    d=read(i); lo=d.min(0); sc=np.maximum(d.max(0)-lo,1e-9); u=np.rint((d-lo)/sc*65535).astype('<u2'); c=d.shape[1]; w=np.zeros((len(d),4 if c==3 else 2),'<u2'); w[:,:c]=u
    AC.append(dict(bufferView=view(w.tobytes(),byteStride=8 if c==3 else 4,target=34962),componentType=5123,normalized=True,count=len(d),type=f'VEC{c}',min=[0]*c,max=[65535]*c)); memo[i]=(len(AC)-1,[*map(float,lo),*map(float,sc)]); return memo[i]
def n8(i):
    if i in memo: return memo[i]
    d=read(i); w=np.zeros((len(d),4),'i1'); w[:,:3]=np.rint(d/np.maximum(np.linalg.norm(d,axis=1,keepdims=True),1e-9)*127); AC.append(dict(bufferView=view(w.tobytes(),byteStride=4,target=34962),componentType=5120,normalized=True,count=len(d),type='VEC3')); memo[i]=len(AC)-1; return memo[i]
def idx(i):
    if i in memo: return memo[i]
    d=read(i); a=J['accessors'][i]; AC.append(dict(bufferView=view(d.tobytes(),target=34963),componentType=a['componentType'],count=a['count'],type='SCALAR')); memo[i]=len(AC)-1; return memo[i]
for p in P:
    A=p['attributes']; Q={}
    for k in list(A):
        if k=='POSITION' or k.startswith('TEXCOORD') or k.startswith('COLOR'): A[k],Q[k]=q16(A[k])
        elif k=='NORMAL': A[k]=n8(A[k])
        else: raise SystemExit('attribut inattendu '+k)
    if 'indices' in p: p['indices']=idx(p['indices'])
    p['extras']={'q':Q}
OV=J['bufferViews']
for im in J['images']:
    v=OV[im['bufferView']]; d=B[v.get('byteOffset',0):v.get('byteOffset',0)+v['byteLength']]
    if re.match('cabin.*_nrm',im.get('name','')):                # relief de l'intérieur, à peine visible : demi-taille
        from PIL import Image; q=Image.open(io.BytesIO(d)).convert('RGB'); o=io.BytesIO(); q.resize((q.width//2,q.height//2),Image.LANCZOS).save(o,'WEBP',quality=82,method=6); d=o.getvalue()
    im['bufferView']=view(d)
J['bufferViews']=BV; J['accessors']=AC; J['buffers']=[{'byteLength':len(out)}]; J['extensionsUsed']=sorted(set(J.get('extensionsUsed',[]))|{'KHR_mesh_quantization'})
while len(out)%4: out.append(0)
j=json.dumps(J,separators=(',',':')).encode(); j+=b' '*(-len(j)%4)
open(sys.argv[2],'wb').write(b'glTF'+struct.pack('<II',2,28+len(j)+len(out))+struct.pack('<I',len(j))+b'JSON'+j+struct.pack('<I',len(out))+b'BIN\0'+bytes(out))
print(len(b),'→',28+len(j)+len(out),'nœuds',len(NN),'images',[(i.get('name'),BV[i['bufferView']]['byteLength']) for i in J['images']])
