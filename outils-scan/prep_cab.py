# Cabine : scan « intérieur v3 » d'Ulysse Nizet (CC BY 4.0), posé dans le repère du site, même format que le cockpit
import sys,numpy as np; sys.path.insert(0,'/root/w')
from lire_scan import lire,SITE
from scipy.spatial.transform import Rotation as Rot
R=Rot.from_euler('XYZ',[0,0,180],degrees=True); POS=np.array([-.97,-.24,-2.3]); S=lire(sys.argv[2:]); P=R.apply(S['pos'])+POS+SITE; q=S['rot']; Q=(R*Rot.from_quat(np.c_[q[:,1],q[:,2],q[:,3],q[:,0]])).as_quat()
big=S['scale'].max(1); ok=(big<.22)&(P[:,2]>-4.32)
print(P.min(0).round(2),P.max(0).round(2),len(P),ok.sum()); np.savez(sys.argv[1],P=P[ok].astype(np.float32),q=Q[ok].astype(np.float32),s=S['scale'][ok].astype(np.float32),c=S['col'][ok])
