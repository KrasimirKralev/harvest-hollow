import{d as E}from"./chunk-5HOV4SIF.js";import"./chunk-YOQAH6IP.js";import"./chunk-2O5VHA73.js";import"./chunk-WOT6VMZA.js";import*as e from"./three-NXFCC2U5.js";var H=.014,T=(a,c)=>Math.abs(a[c]-E[0])<=H&&Math.abs(a[c+1]-E[1])<=H&&Math.abs(a[c+2]-E[2])<=H;function P(a,{cell:c=.7,minArea:M=.02,maxArea:p=3,max:A=16}={}){let g=a&&a.getAttribute&&a.getAttribute("position"),f=a&&a.getAttribute&&a.getAttribute("color");if(!g||!f)return[];let n=g.array,u=f.array,w=f.itemSize,i=a.index?a.index.array:null,l=i?i.length:g.count,o=new Map,m=new e.Vector3,v=new e.Vector3,h=new e.Vector3,s=new e.Vector3;for(let t=0;t+2<l;t+=3){let r=i?i[t]:t,z=i?i[t+1]:t+1,b=i?i[t+2]:t+2;if(!T(u,r*w)||!T(u,z*w)||!T(u,b*w))continue;m.fromArray(n,r*3),v.fromArray(n,z*3),h.fromArray(n,b*3),s.subVectors(v,m).cross(h.clone().sub(m));let y=s.length()/2;if(!(y>1e-5)||(s.normalize(),Math.abs(s.y)>.8))continue;let R=(m.x+v.x+h.x)/3,C=(m.y+v.y+h.y)/3,G=(m.z+v.z+h.z)/3,N=Math.abs(s.x)>Math.abs(s.z)?s.x>0?"x":"-x":s.z>0?"z":"-z",S=`${Math.round(R/c)},${Math.round(C/c)},${Math.round(G/c)},${N}`,d=o.get(S);d||(d={w:0,x:0,y:0,z:0,nx:0,nz:0},o.set(S,d)),d.w+=y,d.x+=R*y,d.y+=C*y,d.z+=G*y,d.nx+=s.x*y,d.nz+=s.z*y}let x=[];for(let t of o.values()){if(t.w<M||t.w>p)continue;let r=Math.hypot(t.nx,t.nz)||1,z=t.nx/r,b=t.nz/r;x.push([t.x/t.w+z*.06,t.y/t.w,t.z/t.w+b*.06,z,b,Math.min(1.4,Math.max(.6,Math.sqrt(t.w)*1.6)),t.w])}return x.sort((t,r)=>r[6]-t[6]),x.slice(0,A).map(t=>t.slice(0,6))}var V=`
attribute vec4 aHalo;          // xyz world (metres), w size factor
attribute vec2 aN;             // the pane's outward normal (x-z); 0 = all round (a lamp)
uniform float uK;              // half-size per unit of view depth (screen-stable: CSS px / focal px)
uniform float uTime;
varying vec2 vUv;
varying float vA;
void main() {
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4( aHalo.xyz, 1.0 );
  // a pane facing away from the camera lets little light toward it
  vec3 toCam = cameraPosition - aHalo.xyz;
  float face = length( aN ) > 0.5 ? smoothstep( -0.15, 0.45, dot( normalize( toCam.xz ), aN ) ) : 1.0;
  vA = face * ( 0.92 + 0.08 * sin( uTime * 2.3 + aHalo.x * 1.7 + aHalo.z ) );
  mv.xy += position.xy * ( -mv.z * uK * aHalo.w );
  gl_Position = projectionMatrix * mv;
}`,U=`
uniform float uGlow;
uniform vec3 uColor;
varying vec2 vUv;
varying float vA;
void main() {
  float r = length( vUv - 0.5 ) * 2.0;
  float a = ( pow( max( 0.0, 1.0 - r ), 2.6 ) * 0.6 + smoothstep( 0.32, 0.0, r ) * 0.26 ) * uGlow * vA;
  if ( a < 0.004 ) discard;
  gl_FragColor = vec4( uColor * a, a );
}`;function B(a,{glow:c={value:0},time:M={value:0}}={}){let p=new e.PlaneGeometry(2,2),A={value:.012},g=new e.ShaderMaterial({transparent:!0,depthWrite:!1,depthTest:!0,blending:e.AdditiveBlending,toneMapped:!1,fog:!1,uniforms:{uGlow:c,uK:A,uTime:M,uColor:{value:new e.Color(1,.7,.36)}},vertexShader:V,fragmentShader:U}),f=0,n=null,u=new Map,w=!1,i=l=>{f=l;let o=new e.InstancedBufferGeometry;o.index=p.index,o.setAttribute("position",p.getAttribute("position")),o.setAttribute("uv",p.getAttribute("uv")),o.setAttribute("aHalo",new e.InstancedBufferAttribute(new Float32Array(f*4),4)),o.setAttribute("aN",new e.InstancedBufferAttribute(new Float32Array(f*2),2)),n?(n.geometry.dispose(),n.geometry=o):(n=new e.Mesh(o,g),n.frustumCulled=!1,n.renderOrder=13,n.name="nightGlow",n.visible=!1,a.add(n))};return i(64),{set(l,o){if(o&&o.length)u.set(l,o);else if(!u.delete(l))return;w=!0},has(l){return u.has(l)},update(l,o){let m=c.value>.02&&u.size>0;if(n.visible=m,!m)return;if(l&&o>0){let t=o/2/Math.tan(l.fov*Math.PI/360);A.value=15/t}if(!w)return;w=!1;let v=0;for(let t of u.values())v+=t.length;v>f&&i(Math.max(f*2,v));let h=n.geometry.getAttribute("aHalo"),s=n.geometry.getAttribute("aN"),x=0;for(let t of u.values())for(let r of t)h.setXYZW(x,r.x,r.y,r.z,r.s??1),s.setXY(x,r.nx||0,r.nz||0),x++;n.geometry.instanceCount=x,h.needsUpdate=!0,s.needsUpdate=!0},get count(){return n.geometry.instanceCount},get mesh(){return n}}}export{B as createNightGlow,P as glassAnchors};
