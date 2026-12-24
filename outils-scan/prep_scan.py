# Prépare le scan du cockpit pour le site : repère du bateau, peinture des deux panneaux effacée (nos portraits de noms s'y posent), format compact
import numpy as np, json, gzip, sys
src,dst,keep=sys.argv[1],sys.argv[2],float(sys.argv[3]) if len(sys.argv)>3 else 1
d=np.load(src); P,q,s,c=d['P'].astype(np.float64),d['q'],d['s'],d['c'].copy()
m=c[:,3]>=6; P,q,s,c=P[m],q[m],s[m],c[m]
if 'cab' not in src:
    pano=json.load(open('/root/w/v2/cockpit360/cockpit360.json'))
    for B in pano['panneaux']:
        TL,R,U,N=[np.array(B[k]) for k in('TL','R','U','n')]; d3=P-TL; x=d3@R; y=-(d3@U); z=d3@N
        inn=(x>.012)&(x<B['W']-.012)&(y>.012)&(y<B['H']-.012)&(np.abs(z)<.03)
        rgb=c[inn,:3].astype(float); lum=rgb.mean(1); sat=rgb.max(1)-rgb.min(1); X,Y=x[inn]/B['W']-.5,y[inn]/B['H']-.5
        A=np.c_[np.ones_like(X),X,Y,X*X,X*Y,Y*Y]; ok=(lum>np.percentile(lum,55))&(sat<45)
        for _ in range(4):
            k=np.linalg.lstsq(A[ok],rgb[ok],rcond=None)[0]; fit=A@k; ok=(np.abs(rgb-fit).max(1)<14)
        fit=A@k; peint=((fit.mean(1)-lum)>9)|(sat>38); w=np.clip(((fit.mean(1)-lum)-5)/10,0,1); w=np.maximum(w,np.clip((sat-24)/16,0,1)); up=Y<.34
        w=np.where(up,w,0); idx=np.nonzero(inn)[0]; c[idx,:3]=np.clip(rgb*(1-w[:,None])+fit*w[:,None],0,255); print('panneau',inn.sum(),'points, repeints',(w>.5).sum(),'fond',fit.mean(0).round())
    # le scan n'a été filmé que de l'intérieur : tout ce qui dépasse du toit est retiré, le toit du modèle prend le relais vu de dehors
    M=np.load('/root/w/cap.npy'); e=P-np.array([0,1.35,-5.6]); r=np.linalg.norm(e,axis=1); ii=((np.arctan2(e[:,2],e[:,0])+np.pi)/(2*np.pi)*720).astype(int)%720; jj=np.clip((np.arcsin(e[:,1]/r)+np.pi/2)/np.pi*360,0,359).astype(int); L=M[jj,ii]
    big=np.sort(s,1)[:,2]
    hors=((L>0)&(r>L+.045))|((L==0)&(P[:,1]>1.9))|((P[:,2]<-6.9)&(big>.05))|(big>.16)
    hors|=(P[:,2]<-5.75)&(P[:,1]>1.62)&(np.abs(P[:,0])<1.35)&((L==0)|(r<L-.10))      # nuage parasite sous l'arrière du toit
    for B in pano['panneaux']:                                     # rien ne barre les portraits : le passage devant chaque panneau est dégagé
        TL,R,U,N=[np.array(B[k]) for k in('TL','R','U','n')]; d3=P-TL; x=d3@R; y=-(d3@U); z=d3@N; t=z*.25
        co=(x>-.02-t)&(x<B['W']+.02+t)&(y>-.04-t)&(y<.80*B['H']+t)&(z>.045)&(z<.62); co|=(x>.03)&(x<B['W']-.03)&(y>.03)&(y<.78*B['H'])&(z>.011)&(z<.62); print('passage',co.sum()); hors|=co
    print('retirés',hors.sum(),'sur',len(P)); P,q,s,c=P[~hors],q[~hors],s[~hors],c[~hors]
if keep<1:                                                     # allègement : on retire au hasard parmi les petits points, on grossit les voisins
    a=np.sort(s,1); imp=a[:,1]*a[:,2]; rng=np.random.default_rng(1); pr=np.clip(imp/np.quantile(imp,.9),.0,1)**.35; n=int(len(P)*keep); pr=pr/pr.mean()*keep; sel=rng.random(len(P))<np.clip(pr,0,1); f=np.clip(pr[sel],.05,1)**-.5; P,q,s,c=P[sel],q[sel],s[sel]*np.minimum(f,2.2)[:,None],c[sel]
mn,mx=P.min(0)-1e-4,P.max(0)+1e-4; u=((P-mn)/(mx-mn)*65535).round().astype(np.uint32)
def part(v):
    v=v.astype(np.uint64); v=(v|v<<16)&0x30000ff; v=(v|v<<8)&0x300f00f; v=(v|v<<4)&0x30c30c3; return (v|v<<2)&0x9249249
o=np.argsort(part(u[:,0]>>6)|part(u[:,1]>>6)<<1|part(u[:,2]>>6)<<2,kind='stable'); u,q,s,c=u[o],q[o],s[o],c[o]
q=q/np.linalg.norm(q,axis=1,keepdims=True); q*=np.where(q[:,3:]<0,-1,1); qi=np.round(q*127).astype(np.int8)
ls=np.log(np.maximum(s,2e-4)); a,b=ls.min(),ls.max(); si=((ls-a)/(b-a)*255).round().astype(np.uint8); n=len(u)
out=[b'CKP1',np.uint32(n).tobytes(),mn.astype(np.float32).tobytes(),mx.astype(np.float32).tobytes(),np.array([a,b],np.float32).tobytes()]
for k in range(3):
    dl=np.diff(u[:,k].astype(np.int64),prepend=0)&0xffff; out+=[(dl>>8).astype(np.uint8).tobytes(),(dl&255).astype(np.uint8).tobytes()]
out+=[qi.T.tobytes(),si.T.tobytes(),c.T.astype(np.uint8).tobytes()]
g=gzip.compress(b''.join(out),9); open(dst,'wb').write(g); print(n,'points',round(len(g)/1e6,2),'Mo')
