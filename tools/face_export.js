// Builds game/models/face.txt (v98 sculpted heads and hair). Run in a browser page next to the source files: base/ = Quaternius
// Universal Base Characters "Base Characters" glTFs, hairo/ = its "Hairstyles/Origin" glTFs, hubs/ = Hubs avatar-kit GLBs
// (hair_*-black.glb + head_bald-skin-3.glb). Call exportFace(512, 1.1) and save the returned base64 as game/models/face.txt.
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
const L=new GLTFLoader();const ld=u=>new Promise(r=>L.load(u,r));
function bake(o,keepTri){
 const g=o.geometry,p=g.attributes.position,n=g.attributes.normal,uv=g.attributes.uv,idx=g.index;
 o.updateMatrixWorld(true);const nm=new THREE.Matrix3().getNormalMatrix(o.matrixWorld);
 const P=[],N=[],U=[],dom=[];
 for(let i=0;i<p.count;i++){const v=new THREE.Vector3().fromBufferAttribute(p,i);if(o.isSkinnedMesh){o.applyBoneTransform(i,v);}v.applyMatrix4(o.matrixWorld);P.push(v);
  N.push(new THREE.Vector3().fromBufferAttribute(n,i).applyMatrix3(nm).normalize());U.push(uv?[uv.getX(i),uv.getY(i)]:[0,0]);
  if(o.isSkinnedMesh&&keepTri){const si=g.attributes.skinIndex,sw=g.attributes.skinWeight;let b=0,bw=-1;for(let k=0;k<4;k++){const w=sw.getComponent(i,k);if(w>bw){bw=w;b=si.getComponent(i,k);}}dom.push(o.skeleton.bones[b].name);}else dom.push('Head');}
 const keep=[];if(idx){for(let t=0;t<idx.count;t+=3){const a=idx.getX(t),b=idx.getX(t+1),c=idx.getX(t+2);if(!keepTri||keepTri(dom[a],dom[b],dom[c]))keep.push(a,b,c);}}else for(let i=0;i<p.count;i++)keep.push(i);
 const map=new Map(),pos=[],nor=[],uvs=[],ind=[];for(const i of keep){if(!map.has(i)){map.set(i,map.size);pos.push(P[i].x,P[i].y,P[i].z);nor.push(N[i].x,N[i].y,N[i].z);uvs.push(...U[i]);}ind.push(map.get(i));}
 const out=new THREE.BufferGeometry();out.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));out.setAttribute('normal',new THREE.Float32BufferAttribute(nor,3));out.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));out.setIndex(ind);return {geo:out,dom:[...map.keys()].map(i=>dom[i])};}
const TC=new Map();
function tex(t,s,crop,mode){const key=(t.image.currentSrc||t.image.src||t.uuid)+s+(mode||'');if(TC.has(key))return TC.get(key);const c=document.createElement('canvas');c.width=c.height=s;const x=c.getContext('2d',{willReadFrequently:true});
 x.drawImage(t.image,0,0,s,s);
 if(mode){const id=x.getImageData(0,0,s,s),d=id.data;let m=[0,0,0],n=0;
  const inR=(i)=>{const px=(i/4)%s,py=Math.floor(i/4/s);return mode!=='skin'||(px>0.06*s&&px<0.3*s&&py>0.06*s&&py<0.3*s);};
  for(let i=0;i<d.length;i+=4){if(d[i+3]<128||!inR(i))continue;m[0]+=d[i];m[1]+=d[i+1];m[2]+=d[i+2];n++;}m=m.map(v=>v/n);
  const ml=(m[0]+m[1]+m[2])/3;
  for(let i=0;i<d.length;i+=4){if(mode==='skin'){const o=[0,1,2].map(k=>128+(d[i+k]/m[k]*128-128)*0.6);const l=(o[0]+o[1]+o[2])/3,fl=118;const f=l<fl?fl/l:1;for(let k=0;k<3;k++)d[i+k]=Math.min(255,o[k]*f);}else{const l=(d[i]+d[i+1]+d[i+2])/3;const v=Math.min(255,128+(l/ml*128-128)*(t.__hubs?0.45:0.65));d[i]=d[i+1]=d[i+2]=v;}}
  x.putImageData(id,0,0);console.log('norm '+mode+' mean '+m.map(v=>v.toFixed(0)));}
 const nt=new THREE.CanvasTexture(c);nt.flipY=false;nt.colorSpace=THREE.SRGBColorSpace;nt.userData.mimeType='image/jpeg';TC.set(key,nt);return nt;}
const UBC_HAIR={Male:['Hair_SimpleParted','Hair_Buzzed','Hair_Beard','Eyebrows_Regular'],Female:['Hair_Long','Hair_Buns','Eyebrows_Female']};
const HUBS=['aLine-asym','afro-1','afro-2','bob-1','braided-bun','eraser-top-1','fauxhawk-1','flat-top-1','french-braid-buns','french-braids-double','mohawk-1','mullet-1','parted-1','parted-long-1','pigtails-1','pony-tail-1','pony-tail-2','pony-tail-3','short-wave-1','spikey-1','taper-afro-2'];
let SKULL=null;
window.exportFace=async(texS=512,HK=1)=>{
 const root=new THREE.Scene();const info=[];const heads=[];
 const addMesh=(name,geo,map,col)=>{const m=new THREE.Mesh(geo,new THREE.MeshStandardMaterial({name,map,color:col||'#ffffff'}));m.name=name;root.add(m);info.push(name+' v'+geo.attributes.position.count+' i'+geo.index.count/3);return m;};
 const shrink=(geo,margin)=>{const ray=new THREE.Raycaster();const o=new THREE.Vector3(0,-0.05,0);const p=geo.attributes.position,v=new THREE.Vector3(),d=new THREE.Vector3();let moved=0;
  for(let i=0;i<p.count;i++){v.fromBufferAttribute(p,i);d.subVectors(v,o);const r=d.length();d.normalize();ray.set(o,d);let rs=0;for(const h of heads){const hit=ray.intersectObject(h,false);if(hit.length)rs=Math.max(rs,hit[hit.length-1].distance);}
   if(rs&&r<rs+margin){v.copy(o).addScaledVector(d,rs+margin);p.setXYZ(i,v.x,v.y,v.z);moved++;}}
  geo.computeBoundingBox();return moved;};
 for(const sex of ['Male','Female']){const g=await ld('base/Superhero_'+sex+'_FullBody.gltf');g.scene.updateMatrixWorld(true);
  let body,eyes;g.scene.traverse(o=>{if(o.isSkinnedMesh&&/Super/i.test(o.name))body=o;if(o.isMesh&&o.name==='Eyes')eyes=o;});
  const H=bake(body,(a,b,c)=>[a,b,c].every(x=>x==='Head'||x==='neck_01'));
  const bb=new THREE.Box3();const pa=H.geo.attributes.position;for(let i=0;i<pa.count;i++)if(H.dom[i]==='Head')bb.expandByPoint(new THREE.Vector3().fromBufferAttribute(pa,i));
  const ctr=bb.getCenter(new THREE.Vector3()),sz=bb.getSize(new THREE.Vector3()),k=1/sz.x;
  const M=new THREE.Matrix4().makeScale(k,k,k).multiply(new THREE.Matrix4().makeTranslation(-ctr.x,-ctr.y,-ctr.z));
  if(sex==='Male')SKULL=sz.clone().multiplyScalar(k);
  // crop the head's UV island so the face texture is not a whole-body atlas
  const uv=H.geo.attributes.uv;let u0=1,v0=1,u1=0,v1=0;for(let i=0;i<uv.count;i++){u0=Math.min(u0,uv.getX(i));u1=Math.max(u1,uv.getX(i));v0=Math.min(v0,uv.getY(i));v1=Math.max(v1,uv.getY(i));}
  u0=Math.max(0,u0-0.005);v0=Math.max(0,v0-0.005);u1=Math.min(1,u1+0.005);v1=Math.min(1,v1+0.005);
  
  info.push(sex+' crop '+[u0,v0,u1,v1].map(x=>x.toFixed(3)));
  H.geo.applyMatrix4(M);const hm=addMesh('head_'+sex[0],H.geo,tex(body.material.map,1024,null,'skin'));heads.push(hm);
  const E=bake(eyes).geo;E.applyMatrix4(M);addMesh('eyes_'+sex[0],E,tex(eyes.material.map,256));
  for(const h of UBC_HAIR[sex]){const hg=await ld('hairo/'+h+'.gltf');hg.scene.updateMatrixWorld(true);hg.scene.traverse(o=>{if(o.isMesh){const G=bake(o).geo;G.applyMatrix4(M);addMesh(h,G,tex(o.material.map,texS,null,'grey'));}});}
 }
 root.updateMatrixWorld(true);for(const h of heads)h.material.side=THREE.DoubleSide;
 // Hubs avatar-kit hair: fit its head's skull box onto ours, then push any strand that dips into our heads back out
 const hh=await ld('hubs/head_bald-skin-3.glb');hh.scene.updateMatrixWorld(true);let hhead;hh.scene.traverse(o=>{if(o.isMesh&&o.name==='head')hhead=o;});
 const HB=new THREE.Box3().setFromBufferAttribute(bake(hhead).geo.attributes.position);const hc=HB.getCenter(new THREE.Vector3()),hs=HB.getSize(new THREE.Vector3());
 info.push('hubs skull '+hs.toArray().map(x=>x.toFixed(3))+' ours '+SKULL.toArray().map(x=>x.toFixed(3)));
 const k2=HK/hs.x;const MH=new THREE.Matrix4().makeScale(k2,HK*SKULL.y/hs.y*0.97,HK*SKULL.z/hs.z).multiply(new THREE.Matrix4().makeTranslation(-hc.x,-hc.y,-hc.z));
 for(const h of HUBS){const g=await ld('hubs/hair_'+h+'-black.glb');g.scene.updateMatrixWorld(true);let i=0;
  const parts=[];g.scene.traverse(o=>{if(o.isMesh)parts.push(o);});
  for(const o of parts){const G=bake(o).geo;G.applyMatrix4(MH);const mv=shrink(G,0.018);const isHair=o.material.color.getHex()===0x1a1a1a;
   const m=addMesh('hubs_'+h+(isHair?'':'_band'),G,isHair?(o.material.map.__hubs=1,tex(o.material.map,256,null,'grey')):null,isHair?'#ffffff':'#'+o.material.color.getHexString());info.push('  moved '+mv);}
 }
 for(const h of heads)h.material.side=THREE.FrontSide;
 info.forEach(x=>console.log(x));
 const ex=new GLTFExporter();const buf=await ex.parseAsync(root,{binary:true});
 let s='';const u=new Uint8Array(buf);for(let i=0;i<u.length;i+=32768)s+=String.fromCharCode(...u.subarray(i,i+32768));return btoa(s);};
window.ready=1;
window.uvh=async()=>{const g=await ld('base/Superhero_Male_FullBody.gltf');let body;g.scene.traverse(o=>{if(o.isSkinnedMesh&&/Super/i.test(o.name))body=o;});
 const H=bake(body,(a,b,c)=>[a,b,c].every(x=>x==='Head'||x==='neck_01'));const uv=H.geo.attributes.uv;const grid={};
 for(let i=0;i<uv.count;i++){const k=Math.floor(uv.getX(i)*10)+','+Math.floor(uv.getY(i)*10)+' '+H.dom[i];grid[k]=(grid[k]||0)+1;}return JSON.stringify(grid);};
