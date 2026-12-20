// Pluie qui vient : logique de la page (prévisions, radar, carte).
'use strict';
{
const $=id=>document.getElementById(id);
const hm=d=>d.toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'});
const mm=v=>v<0.05?'0':v<10?v.toFixed(1).replace('.',','):Math.round(v)+'';
const DIRS=['du nord','du nord-est',"de l'est",'du sud-est','du sud',"du sud-ouest","de l'ouest",'du nord-ouest'];
const dirTxt=d=>DIRS[Math.round((+d||0)/45)%8];
const arrow=d=>'<s style="transform:rotate('+((+d||0)+180)+'deg)" aria-hidden="true">↑</s>';
const MODELS=['meteofrance_seamless','icon_seamless','ecmwf_ifs025'];
let frames=[],pos=null,lastQ=null,lastH=null,lastR=null,sel=null,S=[],rv=null,map=null,me=null,layers=[],cur=0,anim=null;

function save(p){try{localStorage.setItem('pluie-pos',JSON.stringify(p))}catch(e){}}
function saved(){try{return JSON.parse(localStorage.getItem('pluie-pos'))}catch(e){return null}}

async function getJSON(u){const r=await fetch(u);if(!r.ok)throw new Error(r.status);return r.json()}

async function load(){
  if(!pos)return;
  $('place').textContent=pos.name;
  const base='https://api.open-meteo.com/v1/forecast?latitude='+pos.lat+'&longitude='+pos.lon+'&timeformat=unixtime&timezone=auto&wind_speed_unit=kmh';
  const main=base+'&current=temperature_2m,apparent_temperature,wind_speed_10m,wind_gusts_10m,wind_direction_10m'+
    '&minutely_15=precipitation&forecast_minutely_15=12'+
    '&hourly=precipitation,precipitation_probability,temperature_2m,wind_speed_10m,wind_gusts_10m,wind_direction_10m&forecast_hours=25';
  const multi=base+'&hourly=precipitation&forecast_hours=25&models='+MODELS.join(',');
  try{
    const [d,m]=await Promise.all([getJSON(main),getJSON(multi).catch(()=>null)]);
    $('err').textContent='';
    draw(d,m);
    $('upd').textContent='Mis à jour à '+hm(new Date());
  }catch(e){$('err').textContent="Impossible de joindre le service météo. Vérifiez la connexion."}
  radar();
}

/* ---------- Radar (RainViewer) + prévision par extrapolation (nowcast.js) ---------- */
const TOWARD=['au nord','au nord-est',"à l'est",'au sud-est','au sud','au sud-ouest',"à l'ouest",'au nord-ouest'];
const VERS=['vers le nord','vers le nord-est',"vers l'est",'vers le sud-est','vers le sud','vers le sud-ouest',"vers l'ouest",'vers le nord-ouest'];
const ang8=(dx,dy)=>Math.round(((Math.atan2(dx,-dy)*180/Math.PI+360)%360)/45)%8;
function img(u){return new Promise((ok,ko)=>{const i=new Image();i.crossOrigin='anonymous';i.onload=()=>ok(i);i.onerror=ko;i.src=u})}

// Grille 768×768 (3×3 tuiles au zoom 7, ~0,85 km par pixel) centrée sur la position
async function radarGrid(f,geo){
  const cv=document.createElement('canvas');cv.width=cv.height=768;
  const g=cv.getContext('2d',{willReadFrequently:true}),jobs=[];
  for(let i=0;i<3;i++)for(let j=0;j<3;j++)
    jobs.push(img(rv.host+f.path+'/256/7/'+(geo.tx+i)+'/'+(geo.ty+j)+'/2/0_0.png').then(im=>g.drawImage(im,i*256,j*256)));
  await Promise.all(jobs);
  const d=g.getImageData(0,0,768,768);
  const grid=Nowcast.grid(d.data,768,768);
  // copie pour les images de prévision : seulement la vraie pluie, aux couleurs d'intensité du graphique
  const rgb=CLS.map(c=>[1,3,5].map(k=>parseInt(c[1].slice(k,k+2),16)));
  for(let i=0;i<grid.length;i++){
    const k=clsRadar(grid[i]),o=i*4;
    if(k<0){d.data[o+3]=0;continue}
    d.data[o]=rgb[k][0];d.data[o+1]=rgb[k][1];d.data[o+2]=rgb[k][2];d.data[o+3]=255;
  }
  const rain=document.createElement('canvas');rain.width=rain.height=768;rain.getContext('2d').putImageData(d,0,0);
  return {grid,rain};
}
// Images « futures » : la dernière image radar déplacée selon le mouvement mesuré, de plus en plus floue
function addForecast(base,geo,t,vx,vy){
  if(!window.L||!map)return;
  const n=256*128,ll=(X,Y)=>[Math.atan(Math.sinh(Math.PI*(1-2*Y/n)))*180/Math.PI,X/n*360-180];
  for(let m=10;m<=90;m+=10){
    const c=document.createElement('canvas');c.width=c.height=768;
    const x=c.getContext('2d');
    x.filter='blur('+((3+0.12*m)/geo.km/2).toFixed(1)+'px)'; // flou = marge d'incertitude de la prévision R
    x.drawImage(base,0,0);
    const X0=geo.tx*256+vx*m,Y0=geo.ty*256+vy*m;
    layers.push(L.imageOverlay(c.toDataURL('image/png'),[ll(X0,Y0+768),ll(X0+768,Y0)],{opacity:0}).addTo(map));
    frames.push({time:t+m*60,fc:true});
  }
  if(me)me.bringToFront();
  $('rng').max=layers.length-1;
}

async function radar(){
  let r=null;
  try{
    const j=await getJSON('https://api.rainviewer.com/public/weather-maps.json');
    const fr=j.radar&&j.radar.past||[];
    if(fr.length<4)throw new Error('pas assez d’images');
    rv={host:j.host,frames:fr};
    showMap();
    const n=256*128,lat=+pos.lat*Math.PI/180;
    const px=(+pos.lon+180)/360*n,py=(1-Math.log(Math.tan(lat)+1/Math.cos(lat))/Math.PI)/2*n;
    const geo={tx:Math.floor(px/256)-1,ty:Math.floor(py/256)-1};
    geo.cx=px-geo.tx*256;geo.cy=py-geo.ty*256;geo.km=40075.017*Math.cos(lat)/n;
    const last=fr[fr.length-1],old=fr[fr.length-4];
    const [a,a0]=await Promise.all([radarGrid(last,geo),radarGrid(old,geo)]);
    r=analyse(a.grid,a0.grid,geo,last.time,old.time);
    try{addForecast(a.rain,geo,last.time,r.vx,r.vy)}catch(e){console.warn('prévision carte',e)}
  }catch(e){console.warn('radar',e)}
  verdict(r);
}

function analyse(g,g0,geo,t,t0){
  const {cx,cy,km}=geo,W=768,RAIN=Nowcast.RAIN;
  // pluie la plus proche (50 km)
  const R=Math.ceil(50/km);let best=null;
  for(let y=Math.max(0,Math.floor(cy-R));y<Math.min(W,cy+R);y++)
    for(let x=Math.max(0,Math.floor(cx-R));x<Math.min(W,cx+R);x++){
      if(g[y*W+x]<RAIN)continue;
      const dx=x-cx,dy=y-cy,d=Math.hypot(dx,dy)*km;
      if(d<=50&&(!best||d<best.d))best={d,dx,dy};
    }
  // déplacement entre l'image d'il y a 30 min et la dernière
  const mins=(t-t0)/60,mv=Nowcast.motion(g0,g,W,W,cx,cy,200,90);
  const vx=mv.dx/mins,vy=mv.dy/mins,kmh=Math.hypot(vx,vy)*km*60;
  // échéances comptées depuis maintenant (l'image a quelques minutes de retard)
  const ago=Math.max(0,Math.round((Date.now()/1000-t)/60));
  const steps=[0,10,20,30,40,50,60,75,90];
  const fc=Nowcast.forecast(g,W,W,cx,cy,vx,vy,km,steps.map(m=>m+ago)).map((f,i)=>({...f,m:steps[i]}));
  const here=Nowcast.forecast(g,W,W,cx,cy,0,0,km,[0])[0];
  return {best,kmh,vx,vy,dir:ang8(vx,vy),score:mv.score,fc,here,ago,lvHere:g[Math.round(cy)*W+Math.round(cx)]};
}

function verdict(r){
  const q=lastQ||[],wetQ=i=>q[i]&&q[i].v>=0.1;
  lastR=r;sel=null;
  if(!r){$('rad').textContent='Radar indisponible pour le moment : le graphique n’utilise que le modèle.';synth();return}
  let s;
  if(r.here.p>=0.5)s='Il pleut sur vous ('+Nowcast.label(r.here.lv)+').';
  else if(r.best)s='Pluie la plus proche à '+Math.max(1,Math.round(r.best.d))+' km '+TOWARD[ang8(r.best.dx,r.best.dy)]+'.';
  else s='Aucune pluie à moins de 50 km.';
  if(r.here.p<0.5&&r.lvHere>=17)s+=' Bruine possible.';
  const moving=r.score>=0.4&&r.kmh>=5;
  if(r.best||r.here.p>0)s+=moving?' Elle se déplace '+VERS[r.dir]+' à '+Math.round(r.kmh)+' km/h.':r.score>=0.4?' Elle se déplace peu.':' Déplacement difficile à mesurer.';
  $('rad').textContent=s+' Image d’il y a '+r.ago+' min.';
  r.moving=moving;r.near=!!(r.best||r.here.p>0);
  synth();
}

/* ---------- Synthèse modèle + radar, par quart d'heure ---------- */
const CLS=[['faible','#8cc8ff'],['modérée','#1f7ae0'],['forte','#0b3f8f'],['très forte','#7a3fd0']];
const clsModel=v=>{const r=v*4;return v<0.1?-1:r<2.5?0:r<7.6?1:r<30?2:3}; // mm en 15 min -> mm/h
const clsRadar=lv=>{const k=lv-Nowcast.RAIN;return k<0?-1:k<10?0:k<20?1:k<30?2:3};
function radarAt(r,m){ // prévision radar interpolée à m minutes
  if(!r||m>97)return null;
  const fc=r.fc;let i=0;while(i<fc.length-2&&fc[i+1].m<m)i++;
  const a=fc[i],b=fc[i+1],t=Math.min(1,Math.max(0,(m-a.m)/(b.m-a.m)));
  return {p:a.p+(b.p-a.p)*t,lv:(t<0.5?a:b).lv};
}
function hourProb(t){
  const H=lastH,s=t/1000;if(!H)return 0;
  for(let i=0;i<H.time.length;i++)if(s>=H.time[i]&&s<H.time[i]+3600)return Math.min(100,Math.max(0,+H.precipitation_probability[i]||0))/100;
  return 0;
}
function synth(){
  const q=lastQ;if(!q||!q.length)return;
  const now=Date.now(),r=lastR;
  S=q.map(x=>{
    const m=Math.max(0,(x.t-now)/6e4+7.5),ph=hourProb(x.t),wm=x.v>=0.1;
    const pm=wm?Math.max(ph,0.45+Math.min(0.35,x.v*0.5)):Math.min(ph,0.3); // avis du modèle : 0,1 mm -> 50 %, 1 mm -> 80 %
    const ra=radarAt(r,m);let p=pm,agree=null;
    if(ra){const w=Math.max(0.2,0.8-0.6*m/90);p=w*ra.p+(1-w)*pm;agree=(ra.p>=0.4)===wm}
    const cm=clsModel(x.v),cr=ra&&ra.p>=0.4?clsRadar(ra.lv):-1;
    let c=cr>=0&&(m<=60||cm<0)?cr:cm>=0?cm:-1;
    if(c<0&&p>=0.3)c=0;
    return {t:x.t,m,p,mm:x.v,wm,ra,agree,c,cm,cr};
  });
  // texte principal
  const pct=x=>Math.round(x.p*100)+' %',first=S.findIndex(x=>x.p>=0.55),maybe=S.findIndex(x=>x.p>=0.3);
  let txt;
  if(first===0){const end=S.findIndex(x=>x.p<0.55);txt=end<0?'Il pleut, et ça continue pendant au moins 2 h.':'Il pleut en ce moment, accalmie vers '+hm(S[end].t)+'.'}
  else if(first>0)txt='Pluie probable vers '+hm(S[first].t)+' ('+pct(S[first])+(S[first].c>=0?', '+CLS[S[first].c][0]:'')+').';
  else if(maybe>=0)txt='Risque de pluie vers '+hm(S[maybe].t)+' ('+pct(S[maybe])+'), incertain.';
  else txt='Pas de pluie prévue avant '+hm(new Date(S[S.length-1].t.getTime()+9e5))+'.';
  $('now').textContent=txt;
  if(sel===null||sel>=S.length)sel=first>=0?first:maybe>=0?maybe:0;
  const col=c=>c>=0?CLS[c][1]:'#9db3c6';
  let h='<div class="sl"></div>'+S.map((x,i)=>'<button type="button" class="col'+(i===sel?' on':'')+'" data-i="'+i+'" aria-label="'+hm(x.t)+' : '+pct(x)+'"><span class="pc">'+(x.p>=0.05?Math.round(x.p*100):'0')+'</span><span class="bw"><i class="'+(x.agree===false?'x':'')+'" style="--c:'+col(x.c)+';height:'+Math.max(2,x.p*100).toFixed(0)+'%"></i></span></button>').join('');
  h+='<div class="sl"></div>'+S.map((x,i)=>'<div class="tk">'+(i%2?'':hm(x.t))+'</div>').join('');
  h+='<div class="sl"><b class="bd m" title="Modèle Météo-France">M</b></div>'+S.map(x=>'<div class="dt"><i class="'+(x.wm?'y':'')+'" style="--c:'+col(x.cm)+'"></i></div>').join('');
  h+='<div class="sl"><b class="bd r" title="Prévision radar">R</b></div>'+S.map(x=>x.ra?'<div class="dt"><i class="'+(x.ra.p>=0.4?'y':'')+'" style="--c:'+col(x.cr)+'"></i></div>':'<div class="dt">–</div>').join('');
  $('syn').innerHTML=h;
  detail();
  // fiabilité : accord des deux sources sur les quarts d'heure couverts par le radar
  if(!r){$('conf').textContent='Sans radar, fiez-vous à la colonne « Accord » ci-dessous.';return}
  const both=S.filter(x=>x.agree!==null),off=both.filter(x=>!x.agree).length;
  let c,k='ok';
  if(!off)c='Radar et modèle concordent sur les '+both.length+' quarts d’heure : prévision fiable.';
  else if(off<=2){c='Radar et modèle concordent sur l’essentiel, avec un petit décalage d’horaire (barres hachurées).';k=''}
  else{c='Radar et modèle divergent sur '+off+' quarts d’heure : prévision incertaine. Pour la première heure, le radar est en général plus fiable.';k='ko'}
  if(r.near&&!r.moving)c+=' Déplacement de la pluie peu net : radar moins sûr.';
  $('conf').innerHTML='<span class="'+k+'">'+c+'</span>';
}
function detail(){
  const x=S[sel];if(!x)return;
  let t=hm(x.t)+' – '+hm(new Date(x.t.getTime()+9e5))+' : '+Math.round(x.p*100)+' % de risque'+(x.c>=0&&x.p>=0.3?', pluie '+CLS[x.c][0]:'')+'.';
  t+='<br><span class="bd m">M</span> Modèle : '+(x.wm?mm(x.mm)+' mm':'sec');
  t+='<br><span class="bd r">R</span> Radar : '+(x.ra?(x.ra.p>=0.4?'pluie':'sec')+' ('+Math.round(x.ra.p*100)+' %)':lastR?'trop loin pour le radar':'indisponible');
  $('qd').innerHTML=t; // uniquement des nombres et textes fixes
}
for(const b of document.querySelectorAll('.fold'))b.addEventListener('click',()=>{const d=b.closest('details');d.open=false;d.scrollIntoView({block:'nearest',behavior:'smooth'});d.querySelector('summary').focus({preventScroll:true})});
$('syn').addEventListener('click',e=>{const b=e.target.closest('.col');if(!b)return;sel=+b.dataset.i;
  for(const c of $('syn').querySelectorAll('.col'))c.classList.toggle('on',c===b);detail()});

function showFrame(i){
  if(!layers.length)return;
  layers[cur]&&layers[cur].setOpacity(0);cur=i;
  const f=frames[i];layers[i].setOpacity(f.fc?0.85:0.75);$('rng').value=i;
  $('rtime').textContent=hm(new Date(f.time*1000))+(f.fc?' prévision':'');
  $('rtime').classList.toggle('fc',f.fc);$('map').classList.toggle('fc',f.fc);
}
function showMap(){
  if(!window.L)return;
  if(!map){
    map=L.map('map').setView([pos.lat,pos.lon],8);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:12,attribution:'© OpenStreetMap'}).addTo(map);
    map.attributionControl.addAttribution('Radar RainViewer');
  }else map.setView([pos.lat,pos.lon]);
  if(me)me.remove();
  me=L.circleMarker([pos.lat,pos.lon],{radius:7,color:'#fff',weight:3,fillColor:'#e4002b',fillOpacity:1}).addTo(map);
  layers.forEach(l=>l.remove());
  frames=rv.frames.map(f=>({time:f.time,fc:false}));
  layers=rv.frames.map(f=>L.tileLayer(rv.host+f.path+'/256/{z}/{x}/{y}/2/1_1.png',{opacity:0,maxNativeZoom:7,maxZoom:12,zIndex:5}).addTo(map));
  $('rng').max=layers.length-1;
  showFrame(layers.length-1);
}
function stopAnim(){clearInterval(anim);anim=null;$('pb').textContent='Animer'}
$('pb').addEventListener('click',()=>{
  if(anim)return stopAnim();
  if(!layers.length)return;
  $('pb').textContent='Pause';
  let i=0;showFrame(0);
  anim=setInterval(()=>{i++;if(i>=layers.length){stopAnim();return}showFrame(i)},700);
});
$('rng').addEventListener('input',e=>{stopAnim();showFrame(+e.target.value)});

function draw(d,m){
  const nowS=Date.now()/1000,c=d.current;
  $('temp').textContent=Math.round(c.temperature_2m)+'°';
  $('feel').innerHTML='Ressenti <b>'+Math.round(c.apparent_temperature)+'°</b><br>Vent <b>'+Math.round(c.wind_speed_10m)+' km/h</b> '+dirTxt(c.wind_direction_10m)+', rafales <b>'+Math.round(c.wind_gusts_10m)+'</b>';

  // quarts d'heure non encore terminés
  const mq=d.minutely_15,q=[];
  mq.time.forEach((t,i)=>{if(t+900>nowS&&q.length<8)q.push({t:new Date(t*1000),v:+mq.precipitation[i]||0})});
  lastQ=q;lastH=d.hourly;sel=null;synth();

  // accord des modèles, par heure
  // et quantité moyenne des 3 modèles (plus fiable qu'un seul)
  const agree={},avg={};
  if(m&&m.hourly){
    m.hourly.time.forEach((t,i)=>{
      let n=0,y=0,sum=0;
      for(const k of MODELS){const v=m.hourly['precipitation_'+k]?.[i];if(v!=null){n++;sum+=+v||0;if(v>=0.1)y++}}
      if(n){agree[t]=[y,n];avg[t]=sum/n}
    });
  }
  const qty=v=>v<0.05?'0':v<0.1?'<0,1':mm(v);

  const h=d.hourly,rows=['<div class="row hd"><span></span><span>Risque · mm</span><span class="ag">Accord</span><span class="tp">T°</span><span class="wd">Vent</span></div>'];
  let lastDay='',tot=0;const wet=[];
  h.time.forEach((t,i)=>{
    if(t+3600<=nowS||rows.length>30)return;
    const dt=new Date(t*1000);
    const day=dt.toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long'});
    if(day!==lastDay){if(lastDay)rows.push('<div class="row day">'+day.charAt(0).toUpperCase()+day.slice(1)+'</div>');lastDay=day}
    const p=Math.round(+h.precipitation_probability[i]||0),a=agree[t],v=t in avg?avg[t]:+h.precipitation[i]||0;
    tot+=v;
    if(v>=0.2||p>=50)wet.push({t,v});
    const g=h.wind_gusts_10m[i];
    rows.push('<div class="row"><span class="t">'+dt.getHours()+' h</span>'+
      '<div class="track"><div class="fill" style="width:'+p+'%;opacity:'+(0.3+p/140)+'"></div><i>'+p+' % · '+qty(v)+'</i></div>'+
      '<span class="ag'+(a&&a[0]?' y':'')+'">'+(a?a[0]+'/'+a[1]:'–')+'</span>'+
      '<span class="tp">'+Math.round(h.temperature_2m[i])+'°</span>'+
      '<span class="wd'+(g>50?' g':'')+'" title="Rafales '+Math.round(g)+' km/h">'+Math.round(h.wind_speed_10m[i])+' '+arrow(h.wind_direction_10m[i])+'</span></div>');
  });
  $('hours').innerHTML=rows.join('');
  let txt='Pas de pluie significative prévue sur 24 h.';
  if(wet.length){
    txt='Risque de pluie à partir de '+new Date(wet[0].t*1000).getHours()+' h';
    txt+=tot<0.1?', mais quasiment sans quantité (quelques gouttes au plus).':tot<1?', en faible quantité (environ '+mm(tot)+' mm sur 24 h).':' (environ '+mm(tot)+' mm sur 24 h).';
  }
  $('day').textContent=txt;
}

function locate(){
  if(!navigator.geolocation){$('err').textContent='Géolocalisation indisponible : cherchez une ville.';return}
  if(!pos)$('place').textContent='Recherche de votre position…';
  navigator.geolocation.getCurrentPosition(p=>{
    pos={lat:p.coords.latitude.toFixed(2),lon:p.coords.longitude.toFixed(2),name:'Votre position'};save(pos);load();
  },()=>{$('err').textContent='Position refusée ou introuvable : cherchez une ville.';if(!pos)$('place').textContent='Position inconnue'},{timeout:10000,maximumAge:300000});
}

$('loc').addEventListener('click',locate);
$('f').addEventListener('submit',async e=>{
  e.preventDefault();const n=$('city').value.trim();if(!n)return;
  try{
    const g=(await getJSON('https://geocoding-api.open-meteo.com/v1/search?count=1&language=fr&name='+encodeURIComponent(n))).results?.[0];
    if(!g){$('err').textContent='Ville introuvable.';return}
    pos={lat:(+g.latitude).toFixed(2),lon:(+g.longitude).toFixed(2),name:String(g.name)};save(pos);$('city').value='';load();
  }catch(x){$('err').textContent='Recherche impossible pour le moment.'}
});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)load()});

pos=saved();
if(pos&&!(isFinite(pos.lat)&&isFinite(pos.lon)&&typeof pos.name==='string'))pos=null; // donnée enregistrée invalide
if(pos)load();
if(!pos||pos.name==='Votre position')locate();
setInterval(load,600000);
if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
}
