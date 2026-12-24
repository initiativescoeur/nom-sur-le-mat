"""Numérote les fichiers du programme (?v=…) pour qu'un navigateur ne mélange jamais une nouvelle page et un ancien programme.
   À lancer avant chaque mise en ligne : python3 outils-scan/numeroter.py [dossier du site]"""
import re,sys,hashlib,pathlib
d=pathlib.Path(sys.argv[1] if len(sys.argv)>1 else '.'); net=lambda s:re.sub(r'(\.(?:js|css))\?v=\w+',r'\1',s)
F=[f for f in('app.js','mer.js','scan.js','style.css','index.html') if (d/f).exists()]; T={f:net((d/f).read_text()) for f in F}
v=hashlib.sha1(''.join(T[f] for f in F).encode()+(d/'assets/imoca-glb.js').read_bytes()).hexdigest()[:8]
T['app.js']=re.sub(r"'(\./(?:mer|scan)\.js|\./assets/imoca-glb\.js)'",rf"'\1?v={v}'",T['app.js'])
T['index.html']=re.sub(r'((?:href|src)="(?:\./)?(?:app\.js|mer\.js|scan\.js|style\.css|assets/imoca-glb\.js))"',rf'\1?v={v}"',T['index.html'])
for f in F: (d/f).write_text(T[f])
print(d,v)
