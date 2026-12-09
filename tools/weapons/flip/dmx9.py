import struct,sys
SZ={2:4,3:4,4:1,7:4,8:4,9:8,10:12,11:16,12:12,13:16,14:64,15:8,16:1}
def parse(b):
    p=b.index(b'\x00')+1
    pre,=struct.unpack_from('<i',b,p);p+=4
    assert pre==0,pre
    n,=struct.unpack_from('<i',b,p);p+=4
    S=[]
    for _ in range(n):
        e=b.index(b'\x00',p);S.append(b[p:e].decode('utf8','replace'));p=e+1
    ne,=struct.unpack_from('<i',b,p);p+=4
    els=[]
    for _ in range(ne):
        t,nm=struct.unpack_from('<ii',b,p);p+=8+16
        els.append([S[t],S[nm],{}])
    for el in els:
        na,=struct.unpack_from('<i',b,p);p+=4
        for _ in range(na):
            k,=struct.unpack_from('<i',b,p);p+=4
            ty=b[p];p+=1
            name=S[k]
            if ty<32:
                if ty==1:
                    v,=struct.unpack_from('<i',b,p);p+=4
                    if v==-2: e=b.index(b'\x00',p);p=e+1
                    el[2][name]=(ty,p,None)
                elif ty==5:
                    v,=struct.unpack_from('<i',b,p);p+=4;el[2][name]=(ty,p,S[v])
                elif ty==6:
                    l,=struct.unpack_from('<i',b,p);p+=4+l;el[2][name]=(ty,p,l)
                else:
                    el[2][name]=(ty,p,None);p+=SZ[ty]
            else:
                bt=ty-32;c,=struct.unpack_from('<i',b,p);p+=4;start=p
                if bt==1:
                    for _ in range(c):
                        v,=struct.unpack_from('<i',b,p);p+=4
                        if v==-2: e=b.index(b'\x00',p);p=e+1
                elif bt==5:
                    for _ in range(c): e=b.index(b'\x00',p);p=e+1
                elif bt==6:
                    for _ in range(c): l,=struct.unpack_from('<i',b,p);p+=4+l
                else: p+=SZ[bt]*c
                el[2][name]=(ty,start,c)
    assert p==len(b),(p,len(b))
    return els
if __name__=='__main__':
    b=open(sys.argv[1],'rb').read()
    for t,n,a in parse(b):
        print(t,n,{k:(v[0],v[2]) for k,v in a.items() if v[0]!=5 or True})
