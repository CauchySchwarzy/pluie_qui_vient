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
let pos=null,lastQ=null,rv=null,map=null,me=null,layers=[],cur=0,anim=null;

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
  return Nowcast.grid(g.getImageData(0,0,768,768).data,768,768);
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
    const [g,g0]=await Promise.all([radarGrid(last,geo),radarGrid(old,geo)]);
    r=analyse(g,g0,geo,last.time,old.time);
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
  return {best,kmh,dir:ang8(vx,vy),score:mv.score,fc,here,ago,lvHere:g[Math.round(cy)*W+Math.round(cx)]};
}

function verdict(r){
  const q=lastQ||[],wetQ=i=>q[i]&&q[i].v>=0.1;
  if(!r){$('rad').textContent='Radar indisponible pour le moment.';$('rfc').innerHTML='';$('conf').textContent='Fiez-vous à la colonne « Accord » ci-dessous.';return}
  let s;
  if(r.here.p>=0.5)s='Il pleut sur vous ('+Nowcast.label(r.here.lv)+').';
  else if(r.best)s='Pluie la plus proche à '+Math.max(1,Math.round(r.best.d))+' km '+TOWARD[ang8(r.best.dx,r.best.dy)]+'.';
  else s='Aucune pluie à moins de 50 km.';
  if(r.here.p<0.5&&r.lvHere>=17)s+=' Bruine possible.';
  const moving=r.score>=0.4&&r.kmh>=5;
  if(r.best||r.here.p>0)s+=moving?' Elle se déplace '+VERS[r.dir]+' à '+Math.round(r.kmh)+' km/h.':r.score>=0.4?' Elle se déplace peu.':' Déplacement difficile à mesurer.';
  $('rad').textContent=s+' Image d’il y a '+r.ago+' min.';
  // bandeau de prévision radar
  const first=r.fc.find(f=>f.p>=0.4);
  $('rfc').innerHTML='<p>'+(first?(first.m===0?'Pluie en cours d’après le radar':'Pluie probable dans '+first.m+' min environ ('+hm(new Date(Date.now()+first.m*6e4))+')')+'.':'Pas de pluie attendue d’ici 1 h 30 d’après le radar.')+'</p>'+
    '<div class="strip">'+r.fc.map(f=>'<div><i style="opacity:'+(0.08+f.p*0.92).toFixed(2)+'"></i><span>'+(f.m?'+'+f.m:'0')+'</span><b>'+Math.round(f.p*100)+'</b></div>').join('')+'</div><p class="note" style="margin-top:4px">Dans … minutes : probabilité de pluie en %.</p>';
  // croisement radar / modèle sur la prochaine heure
  const qFirst=q.findIndex(x=>x.v>=0.1),mFirst=qFirst<0?null:Math.max(0,Math.round((q[qFirst].t-Date.now())/6e4));
  const rFirst=first?first.m:null;
  let c,k='ok';
  if(rFirst===null&&(mFirst===null||mFirst>60))c='Radar et modèle d’accord : pas de pluie dans l’heure.';
  else if(rFirst===0&&mFirst===0)c='Radar et modèle d’accord : il pleut.';
  else if(rFirst!==null&&mFirst!==null&&Math.abs(rFirst-mFirst)<=30)c='Radar et modèle d’accord : pluie vers '+hm(new Date(Date.now()+Math.min(rFirst,mFirst)*6e4))+'.';
  else if(rFirst!==null&&(mFirst===null||mFirst-rFirst>30)){c='Le radar voit de la pluie arriver plus tôt que le modèle. Pour la prochaine heure, le radar est en général plus fiable.';k='ko'}
  else if(mFirst!==null&&mFirst<=60&&rFirst===null){c=r.best&&r.best.d<=30?'Le modèle prévoit de la pluie ; le radar en voit à proximité sans qu’elle vienne droit sur vous. Possible.':'Le modèle prévoit de la pluie, mais le radar n’en voit pas à proximité : elle devrait se former sur place, c’est plus incertain.';k='ko'}
  else{c='Radar et modèle divergent : prudence.';k='ko'}
  if(!moving&&(r.best||r.here.p>0))c+=' (Déplacement de la pluie peu net : prévision radar moins sûre.)';
  $('conf').innerHTML='<span class="'+k+'">'+c+'</span>';
}

function showFrame(i){
  if(!layers.length)return;
  layers[cur]&&layers[cur].setOpacity(0);cur=i;layers[i].setOpacity(0.75);
  const f=rv.frames[i];$('rng').value=i;
  $('rtime').textContent=hm(new Date(f.time*1000));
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
  if(q.length){
    const max=Math.max(1,...q.map(x=>x.v));
    $('q').innerHTML=q.map(x=>'<div class="'+(x.v>=2?'h':x.v>=0.1?'r':'')+'" style="height:'+Math.max(2,x.v/max*100)+'%">'+(x.v>=0.1?'<span>'+mm(x.v)+'</span>':'')+'</div>').join('');
    $('qt').innerHTML=q.map((x,i)=>'<div>'+(i%2?'':hm(x.t))+'</div>').join('');
    const first=q.findIndex(x=>x.v>=0.1);let s;
    if(first===-1)s='Pas de pluie prévue avant '+hm(new Date(q[q.length-1].t.getTime()+9e5))+'.';
    else if(first===0){const end=q.findIndex(x=>x.v<0.1);s=end===-1?'Il pleut, et ça continue pendant au moins 2 h.':'Il pleut en ce moment, accalmie vers '+hm(q[end].t)+'.'}
    else s='Pluie attendue vers '+hm(q[first].t)+'.';
    $('now').textContent=s;
  }
  lastQ=q;

  // accord des modèles, par heure
  const agree={};
  if(m&&m.hourly){
    m.hourly.time.forEach((t,i)=>{
      let n=0,y=0;
      for(const k of MODELS){const v=m.hourly['precipitation_'+k]?.[i];if(v!=null){n++;if(v>=0.1)y++}}
      if(n)agree[t]=[y,n];
    });
  }

  const h=d.hourly,rows=['<div class="row hd"><span></span><span>Pluie (% · mm)</span><span class="ag">Accord</span><span class="tp">T°</span><span class="wd">Vent</span></div>'];
  let lastDay='';const wet=[];
  h.time.forEach((t,i)=>{
    if(t+3600<=nowS||rows.length>30)return;
    const dt=new Date(t*1000);
    const day=dt.toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long'});
    if(day!==lastDay){if(lastDay)rows.push('<div class="row day">'+day.charAt(0).toUpperCase()+day.slice(1)+'</div>');lastDay=day}
    const p=Math.round(+h.precipitation_probability[i]||0),v=+h.precipitation[i]||0,a=agree[t];
    if(v>=0.2||p>=50)wet.push({t,v});
    const g=h.wind_gusts_10m[i];
    rows.push('<div class="row"><span class="t">'+dt.getHours()+' h</span>'+
      '<div class="track"><div class="fill" style="width:'+p+'%;opacity:'+(0.3+p/140)+'"></div><i>'+p+' %'+(v>=0.1?' · '+mm(v):'')+'</i></div>'+
      '<span class="ag'+(a&&a[0]?' y':'')+'">'+(a?a[0]+'/'+a[1]:'–')+'</span>'+
      '<span class="tp">'+Math.round(h.temperature_2m[i])+'°</span>'+
      '<span class="wd'+(g>50?' g':'')+'" title="Rafales '+Math.round(g)+' km/h">'+Math.round(h.wind_speed_10m[i])+' '+arrow(h.wind_direction_10m[i])+'</span></div>');
  });
  $('hours').innerHTML=rows.join('');
  const tot=wet.reduce((s,x)=>s+x.v,0);
  $('day').textContent=wet.length?'Risque de pluie à partir de '+new Date(wet[0].t*1000).getHours()+' h (total prévu : '+mm(tot)+' mm).':'Pas de pluie significative prévue sur 24 h.';
}

function locate(){
  if(!navigator.geolocation){$('err').textContent='Géolocalisation indisponible : cherchez une ville.';return}
  $('place').textContent='Recherche de votre position…';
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
