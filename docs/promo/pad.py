# Soft ambient music bed generated locally (no third-party music rights). Usage: python3 pad.py SECONDS OUT.wav
import sys,math,wave,struct
T=float(sys.argv[1]); sr=44100; n=int(T*sr)
ch=[[220,261.63,329.63],[174.61,220,261.63],[130.81,164.81,196],[196,246.94,293.66]]
L=8.0; out=bytearray()
for i in range(n):
    t=i/sr; k=int(t//L)%4; ph=(t%L)/L; w=min(1,ph/0.15,(1-ph)/0.15); nk=(k+1)%4; s=0
    for f,a in zip(ch[k],(1,.6,.5)): s+=a*math.sin(2*math.pi*f*t)*w
    if ph>0.85:
        for f,a in zip(ch[nk],(1,.6,.5)): s+=a*math.sin(2*math.pi*f*t)*(1-w)
    s+=0.3*math.sin(2*math.pi*ch[k][0]/2*t)*w
    v=s*0.12*(1+0.15*math.sin(2*math.pi*0.2*t)); env=min(1,t/2,(T-t)/3)
    out+=struct.pack('<h',int(max(-1,min(1,v*env))*32767))
w=wave.open(sys.argv[2],'wb'); w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr); w.writeframes(bytes(out)); w.close()
