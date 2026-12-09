# Разворот сетки ножа на 180° вокруг оси X (вперёд) через центр рукояти: лезвие уходит вниз из кулака
import sys,struct,numpy as np
sys.path.insert(0,__file__.rsplit('/',1)[0]);import dmx9
src,dst,zc=sys.argv[1],sys.argv[2],float(sys.argv[3])
b=bytearray(open(src,'rb').read())
v=[e for e in dmx9.parse(bytes(b)) if e[0]=='DmeVertexData'][0][2]
def arr(name,n):
    ty,s,c=v[name];return np.frombuffer(b,np.float32,c*n,s).reshape(-1,n).copy(),s
P,s=arr('position$0',3);P[:,1]*=-1;P[:,2]=2*zc-P[:,2];b[s:s+P.nbytes]=P.tobytes()
N,s=arr('normal$0',3);N[:,1:]*=-1;b[s:s+N.nbytes]=N.tobytes()
T,s=arr('tangent$0',4);T[:,1:3]*=-1;b[s:s+T.nbytes]=T.tobytes()
open(dst,'wb').write(b);print('ok',P.min(0),P.max(0))
