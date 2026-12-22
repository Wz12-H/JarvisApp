const $=id=>document.getElementById(id);
const orb=$('orb'),statusEl=$('status'),log=$('log'),txt=$('txt'),mic=$('mic'),pm=$('pm'),sphere=$('sphere');
const store={get:(k,d='')=>localStorage.getItem(k)||d,set:(k,v)=>localStorage.setItem(k,v)};
const J=(k,d)=>{try{const v=JSON.parse(localStorage.getItem(k));return v==null?d:v}catch(e){return d}};
const SV=(k,v)=>localStorage.setItem(k,JSON.stringify(v));

let history=J('hist',[]),notes=J('notes',[]),facts=J('facts',[]),timers=J('timers',[]);
if(!Array.isArray(history))history=[];
if(history.length%2)history.pop();
if(!Array.isArray(notes))notes=[];
if(!Array.isArray(facts))facts=[];
if(!Array.isArray(timers))timers=[];

let recognition=null,speaking=false,busy=false,awake=false,paused=false,lang=store.get('lang','es-ES');
const LONG=260;
let viaVoice=false,textOnly=false,longMode=false,speakToken=0,speakStop=null;
let plist=[],pidx=0,pvol=1,pendingExtras=[];

// Modelos de Gemini, en orden de preferencia. Si uno falla, prueba el siguiente.
const MODELS=['gemini-3.5-flash-lite','gemini-3.1-flash-lite','gemini-3.6-flash','gemini-3.8-flash','gemini-3.5-flash'];

const GREET={
 es:['A su servicio, {t}.','Siempre a su servicio, {t}.','¿En qué puedo asistirle, {t}?','Buenos días, {t}. ¿Qué tiene para hoy?'],
 en:['At your service, {t}.','Always at your service, {t}.','How may I assist you, {t}?','Good day, {t}. What have you got for today?'],
 fr:['À votre service, {t}.','Comment puis-je vous aider, {t} ?'],
 pt:['À sua disposição, {t}.','Em que posso ajudá-lo, {t}?'],
 de:['Zu Diensten, {t}.','Wie kann ich helfen, {t}?'],
 it:['Al suo servizio, {t}.','Come posso aiutarla, {t}?']
};
const LANGCODE={es:'es-ES',en:'en-GB',fr:'fr-FR',pt:'pt-BR',de:'de-DE',it:'it-IT'};

const MODES={
 formal:{n:'Formal',p:'Tono educado, formal y sereno, con elegancia británica. Humor seco y sutil solo cuando corresponda.'},
 sarcastico:{n:'Sarcástico',p:'Tono formal pero con sarcasmo ingenioso y elegante, muy presente: ironía seca en casi cada respuesta, sin ser grosero ni perder jamás la lealtad.'},
 amistoso:{n:'Amistoso',p:'Tono cálido, cercano y amable, como un amigo de confianza, con frases sencillas y humor ligero. Conserva igualmente el estilo de Jarvis.'}
};
function mode(){const m=store.get('mode','formal');return MODES[m]?m:'formal'}
function paintMode(){$('modebtn').textContent=MODES[mode()].n}

const WMO={0:'despejado',1:'mayormente despejado',2:'parcialmente nublado',3:'nublado',45:'niebla',48:'niebla con escarcha',51:'llovizna ligera',53:'llovizna',55:'llovizna intensa',56:'llovizna helada',57:'llovizna helada',61:'lluvia ligera',63:'lluvia',65:'lluvia fuerte',66:'lluvia helada',67:'lluvia helada fuerte',71:'nieve ligera',73:'nieve',75:'nieve fuerte',77:'granizo fino',80:'chubascos ligeros',81:'chubascos',82:'chubascos fuertes',85:'chubascos de nieve',86:'chubascos de nieve fuertes',95:'tormenta',96:'tormenta con granizo',99:'tormenta fuerte con granizo'};

function title(){return store.get('title','Señor')}
function pick(a){return a[Math.floor(Math.random()*a.length)]}
function greet(){const l=lang.slice(0,2);const g=GREET[l]||GREET.en;return pick(g).replace('{t}',title())}

function showTyping(){
 if($('typing'))return;
 const d=document.createElement('div');d.id='typing';d.className='ty';d.innerHTML='<b></b><b></b><b></b>';
 log.appendChild(d);log.scrollTop=log.scrollHeight;
}
function hideTyping(){const t=$('typing');if(t)t.remove()}
function add(who,text){
 if(who==='jarvis')hideTyping();
 const d=document.createElement('div');d.className='msg '+who;d.textContent=text;log.appendChild(d);
 if(who==='jarvis'&&text.length>LONG)d.scrollIntoView({block:'start',behavior:'smooth'});else log.scrollTop=log.scrollHeight;
}
function addAction(text,label,onTap,href){
 hideTyping();
 const d=document.createElement('div');d.className='msg jarvis';
 if(text)d.appendChild(document.createTextNode(text+' '));
 const el=document.createElement(href?'a':'button');el.className='lnk';el.textContent=label;
 if(href){el.href=href;el.target='_blank';el.rel='noopener'}else el.onclick=onTap;
 d.appendChild(el);log.appendChild(d);log.scrollTop=log.scrollHeight;
}
function sphereState(){
 const on=longMode&&viaVoice&&!paused;
 sphere.classList.toggle('on',on);
 sphere.classList.toggle('speak',on&&speaking);
 sphere.classList.toggle('listen',on&&!speaking&&!!recognition);
 log.classList.toggle('pad',on);
}
function setState(s,label){orb.className=s;statusEl.textContent=label;mic.classList.toggle('on',s==='listening');sphereState()}

function detectLang(t){
 const s=t.toLowerCase();
 const sets={
  es:/(^|\s)(el|la|que|de|y|por|para|con|una|hola|gracias|como|está|qué|señor)(\s|$)/g,
  en:/(^|\s)(the|and|is|are|you|what|how|hello|thanks|please|can|my|of|to)(\s|$)/g,
  fr:/(^|\s)(le|les|et|est|vous|bonjour|merci|je|des|une|pour)(\s|$)/g,
  pt:/(^|\s)(o|os|e|você|olá|obrigado|uma|não|para|com)(\s|$)/g,
  de:/(^|\s)(der|die|das|und|ist|ich|nicht|hallo|danke|bitte)(\s|$)/g,
  it:/(^|\s)(il|lo|gli|e|sono|ciao|grazie|per|una|non)(\s|$)/g
 };
 let best='es',max=0;
 for(const k in sets){const m=(s.match(sets[k])||[]).length;if(m>max){max=m;best=k}}
 return max>0?best:lang.slice(0,2);
}

function pickVoice(code){
 const vs=speechSynthesis.getVoices();
 const base=code.slice(0,2);
 const chosen=store.get('voiceName');
 if(chosen){const c=vs.find(v=>v.name===chosen&&v.lang.toLowerCase().startsWith(base));if(c)return c}
 const cands=vs.filter(v=>v.lang.toLowerCase().startsWith(base));
 if(base==='en'){
  const uk=cands.filter(v=>/GB|UK/i.test(v.lang+v.name));
  const male=uk.find(v=>/male|daniel|oliver|arthur|george/i.test(v.name));
  return male||uk[0]||cands[0]||null;
 }
 const male=cands.find(v=>/male|hombre|diego|jorge|pablo|carlos|thomas|henri|felipe|stefan|luca/i.test(v.name));
 return male||cands[0]||null;
}

function duck(on){if(pm.src)pm.volume=on?pvol*0.25:pvol}

function speak(text,after){
 speechSynthesis.cancel();
 const my=++speakToken;
 const clean=text.replace(/[*#_`>~]/g,' ').replace(/\s+/g,' ').trim();
 const parts=clean.match(/[^.!?¡¿]+[.!?]*\s*/g)||[clean];
 const chunks=[];let cur='';
 for(const p of parts){if(cur&&(cur+p).length>200){chunks.push(cur);cur=p}else cur+=p}
 if(cur)chunks.push(cur);
 const v=pickVoice(lang);
 const pitch=parseFloat(store.get('pitch','0.7')),rate=parseFloat(store.get('rate','0.95'));
 let i=0,done=false;
 const finish=()=>{
  if(done)return;done=true;speaking=false;speakStop=null;duck(false);
  setState('','En espera');after&&after();
  if(!paused&&store.get('listen','1')==='1')startListen();
 };
 speakStop=()=>{
  if(done)return;done=true;speakToken++;speechSynthesis.cancel();speaking=false;speakStop=null;duck(false);
  setState('','En espera');
  if(!paused&&store.get('listen','1')==='1')startListen();
 };
 const next=()=>{
  if(done||my!==speakToken)return;
  if(i>=chunks.length){finish();return}
  const u=new SpeechSynthesisUtterance(chunks[i++]);
  u.lang=lang;if(v)u.voice=v;u.pitch=pitch;u.rate=rate;
  if(i===1)u.onstart=()=>{speaking=true;duck(true);setState('speaking','Hablando...');stopListen()};
  u.onend=next;u.onerror=next;
  speechSynthesis.speak(u);
 };
 next();
}

/* ---------- Herramientas de Jarvis ---------- */
const TOOLS=[
 {name:'get_weather',description:'Obtiene el clima actual y el pronóstico de hoy y mañana. Si el usuario no dice ciudad, omite city para usar su ubicación.',parameters:{type:'object',properties:{city:{type:'string',description:'Ciudad, opcional'}}}},
 {name:'set_timer',description:'Pone un temporizador o recordatorio que avisa con la voz de Jarvis mientras la app esté abierta.',parameters:{type:'object',properties:{seconds:{type:'integer',description:'Duración en segundos'},label:{type:'string',description:'Para qué es'}},required:['seconds']}},
 {name:'list_timers',description:'Lista los temporizadores activos.'},
 {name:'cancel_timers',description:'Cancela todos los temporizadores activos.'},
 {name:'add_note',description:'Guarda una nota del usuario.',parameters:{type:'object',properties:{text:{type:'string'}},required:['text']}},
 {name:'list_notes',description:'Devuelve las notas guardadas, numeradas.'},
 {name:'delete_note',description:'Borra una nota por su número, o todas.',parameters:{type:'object',properties:{number:{type:'integer'},all:{type:'boolean'}}}},
 {name:'remember_fact',description:'Recuerda un dato o preferencia del usuario para futuras conversaciones.',parameters:{type:'object',properties:{fact:{type:'string'}},required:['fact']}},
 {name:'forget_facts',description:'Olvida todos los datos recordados del usuario.'},
 {name:'play_music',description:'Muestra un botón para abrir una búsqueda de música o video en YouTube, YouTube Music o Spotify.',parameters:{type:'object',properties:{query:{type:'string'},service:{type:'string',enum:['youtube','youtube_music','spotify']}},required:['query']}},
 {name:'player_control',description:'Controla el reproductor de archivos del móvil.',parameters:{type:'object',properties:{action:{type:'string',enum:['play','pause','next','previous','stop','volume_up','volume_down']}},required:['action']}},
 {name:'show_action',description:'Muestra un botón para que el usuario toque: camera abre la cámara para una foto que Jarvis analizará; gallery abre la galería de fotos para elegir una que Jarvis analizará; files abre el selector de música o videos del móvil.',parameters:{type:'object',properties:{kind:{type:'string',enum:['camera','gallery','files']}},required:['kind']}},
 {name:'generate_image',description:'Genera una imagen a partir de una descripción y la muestra en el chat. Escribe la descripción en inglés, detallada y con estilo. No generes personas reales identificables ni contenido sexual o violento.',parameters:{type:'object',properties:{prompt:{type:'string',description:'Descripción de la imagen en inglés'},aspect:{type:'string',enum:['square','landscape','portrait']}},required:['prompt']}},
 {name:'find_products',description:'Busca en la web opciones reales para comprar un producto, baratas y de buena calidad, con precios aproximados.',parameters:{type:'object',properties:{item:{type:'string',description:'Qué quiere comprar'},budget:{type:'string',description:'Presupuesto máximo, opcional'},country:{type:'string',description:'País o ciudad, si el usuario lo dijo'}},required:['item']}},
 {name:'search_web',description:'Busca información actual en la web: noticias, datos recientes, precios, resultados.',parameters:{type:'object',properties:{query:{type:'string'}},required:['query']}},
 {name:'set_mode',description:'Cambia la personalidad de Jarvis.',parameters:{type:'object',properties:{mode:{type:'string',enum:['formal','sarcastico','amistoso']}},required:['mode']}}
];

async function getWeather(city){
 let lat,lon,name='su ubicación';
 if(city){
  const g=await (await fetch('https://geocoding-api.open-meteo.com/v1/search?count=1&language=es&name='+encodeURIComponent(city))).json();
  if(!g.results||!g.results.length)return {error:'No encontré esa ciudad'};
  lat=g.results[0].latitude;lon=g.results[0].longitude;name=g.results[0].name+(g.results[0].country?', '+g.results[0].country:'');
 }else{
  const p=await new Promise((ok,no)=>navigator.geolocation?navigator.geolocation.getCurrentPosition(ok,no,{timeout:10000,maximumAge:600000}):no(new Error('sin geolocalización')));
  lat=p.coords.latitude;lon=p.coords.longitude;
 }
 const w=await (await fetch('https://api.open-meteo.com/v1/forecast?latitude='+lat+'&longitude='+lon+'&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=2')).json();
 const c=w.current,d=w.daily;
 return {lugar:name,temperatura_c:c.temperature_2m,sensacion_c:c.apparent_temperature,viento_kmh:c.wind_speed_10m,estado:WMO[c.weather_code]||('código '+c.weather_code),hoy:{max:d.temperature_2m_max[0],min:d.temperature_2m_min[0],prob_lluvia_pct:d.precipitation_probability_max[0]},manana:{max:d.temperature_2m_max[1],min:d.temperature_2m_min[1],prob_lluvia_pct:d.precipitation_probability_max[1]}};
}

const timerH={};
function armTimers(){timers.forEach(t=>{if(timerH[t.id])return;timerH[t.id]=setTimeout(()=>fireTimer(t.id),Math.max(0,t.end-Date.now()))})}
function fireTimer(id){
 const t=timers.find(x=>x.id===id);if(!t)return;
 timers=timers.filter(x=>x.id!==id);SV('timers',timers);delete timerH[id];
 const m=lang.startsWith('es')?(title()+', ha terminado su temporizador'+(t.label?': '+t.label:'')+'.'):(title()+', your timer has finished'+(t.label?': '+t.label:'')+'.');
 add('jarvis',m);
 try{navigator.vibrate&&navigator.vibrate([300,150,300])}catch(e){}
 speak(m);
}

function startPlayer(files){
 const list=[...files].filter(f=>/^(audio|video)\//.test(f.type));
 if(!list.length)return false;
 plist=list;playIdx(0);return true;
}
function playIdx(i){
 pidx=(i+plist.length)%plist.length;
 const f=plist[pidx];
 if(pm.dataset.u)URL.revokeObjectURL(pm.dataset.u);
 const u=URL.createObjectURL(f);pm.dataset.u=u;pm.src=u;pm.volume=pvol;
 pm.classList.toggle('au',f.type.startsWith('audio'));
 $('pt').textContent=f.name;$('player').classList.add('on');document.body.classList.add('pl');
 pm.play().catch(()=>{});
}
function closePlayer(){
 pm.pause();pm.removeAttribute('src');pm.load();
 if(pm.dataset.u){URL.revokeObjectURL(pm.dataset.u);pm.dataset.u=''}
 plist=[];$('player').classList.remove('on');document.body.classList.remove('pl');
}
pm.onended=()=>{if(pidx<plist.length-1)playIdx(pidx+1)};

function locHint(){
 let tz='';try{tz=Intl.DateTimeFormat().resolvedOptions().timeZone}catch(e){}
 return 'zona horaria '+tz+', idioma '+(navigator.language||lang);
}
async function groundedSearch(prompt){
 const key=store.get('key');
 const order=[store.get('model')].filter(Boolean).concat(MODELS).filter((x,i,arr)=>arr.indexOf(x)===i);
 let lastErr='';
 for(const m of order){
  const r=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+m+':generateContent',{method:'POST',headers:{'content-type':'application/json','x-goog-api-key':key},body:JSON.stringify({contents:[{role:'user',parts:[{text:prompt}]}],tools:[{google_search:{}}],generationConfig:{maxOutputTokens:1800}})});
  const j=await r.json().catch(()=>({}));
  if(r.ok){
   const cand=j.candidates&&j.candidates[0];
   const text=((cand&&cand.content&&cand.content.parts)||[]).map(p=>p.text||'').join('').trim();
   if(!text){lastErr='Sin resultados';continue}
   const gm=(cand&&cand.groundingMetadata)||{};
   const sources=(gm.groundingChunks||[]).filter(c=>c.web).slice(0,4).map(c=>({title:c.web.title||'fuente',uri:c.web.uri}));
   return {text:text,sources:sources,suggest:(gm.searchEntryPoint&&gm.searchEntryPoint.renderedContent)||''};
  }
  lastErr=(j.error&&j.error.message)||('Error '+r.status);
  if(![400,403,404,429,503].includes(r.status))break;
 }
 throw new Error(lastErr||'La búsqueda falló');
}
function showSources(res,shopQuery){
 hideTyping();
 const d=document.createElement('div');d.className='msg jarvis';
 const row=document.createElement('div');row.className='btnrow';
 const mk=(t,h)=>{const el=document.createElement('a');el.className='lnk';el.textContent=t;el.href=h;el.target='_blank';el.rel='noopener';row.appendChild(el)};
 if(shopQuery)mk('🛒 Ver en Google Shopping','https://www.google.com/search?tbm=shop&q='+encodeURIComponent(shopQuery));
 res.sources.forEach(s=>mk('🔗 '+s.title,s.uri));
 if(!row.children.length)return;
 d.appendChild(row);
 if(res.suggest){const f=document.createElement('iframe');f.sandbox='allow-popups allow-popups-to-escape-sandbox';f.srcdoc=res.suggest;d.appendChild(f)}
 log.appendChild(d);log.scrollTop=log.scrollHeight;
}
function addImage(prompt,aspect){
 hideTyping();
 const sz={square:[1024,1024],landscape:[1344,768],portrait:[768,1344]}[aspect]||[1024,1024];
 const d=document.createElement('div');d.className='msg jarvis gen';
 const ld=document.createElement('div');ld.className='ld';
 ld.innerHTML='<div class="ty" style="margin:0"><b></b><b></b><b></b></div><span>Generando la imagen... puede tardar unos segundos.</span>';
 log.appendChild(d);
 const btn=(t,fn)=>{const b=document.createElement('button');b.className='lnk';b.textContent=t;b.onclick=fn;return b};
 const load=()=>{
  const url='https://image.pollinations.ai/prompt/'+encodeURIComponent(prompt)+'?width='+sz[0]+'&height='+sz[1]+'&nologo=true&model=flux&seed='+Math.floor(Math.random()*1000000);
  d.innerHTML='';d.appendChild(ld);log.scrollTop=log.scrollHeight;
  const im=new Image();im.alt=prompt;
  im.onload=()=>{
   d.innerHTML='';d.appendChild(im);
   const row=document.createElement('div');row.className='btnrow';
   row.append(btn('💾 Guardar',async()=>{try{const b=await (await fetch(url)).blob();const a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='jarvis-imagen.jpg';a.click()}catch(e){window.open(url,'_blank')}}),btn('🔄 Otra versión',load));
   d.appendChild(row);log.scrollTop=log.scrollHeight;
  };
  im.onerror=()=>{
   d.innerHTML='';d.appendChild(document.createTextNode('No pude generar la imagen ahora: el servicio gratuito limita la frecuencia. '));
   d.appendChild(btn('🔄 Reintentar',load));
  };
  im.src=url;
 };
 load();
}

async function runTool(name,a){
 try{
  switch(name){
   case 'get_weather':return await getWeather(a.city);
   case 'set_timer':{
    const s=Math.max(1,Math.round(+a.seconds||0));
    const t={id:Date.now()+Math.floor(Math.random()*1000),end:Date.now()+s*1000,label:a.label||''};
    timers.push(t);SV('timers',timers);armTimers();
    return {ok:true,segundos:s};
   }
   case 'list_timers':return {temporizadores:timers.map(t=>({para:t.label||'sin etiqueta',faltan_segundos:Math.max(0,Math.round((t.end-Date.now())/1000))}))};
   case 'cancel_timers':timers.forEach(t=>clearTimeout(timerH[t.id]));timers=[];SV('timers',timers);return {ok:true};
   case 'add_note':notes.push({t:String(a.text||''),d:Date.now()});SV('notes',notes);return {ok:true,total:notes.length};
   case 'list_notes':return {notas:notes.map((n,i)=>(i+1)+'. '+n.t)};
   case 'delete_note':{
    if(a.all){notes=[];SV('notes',notes);return {ok:true}}
    const i=(a.number|0)-1;if(i<0||i>=notes.length)return {error:'Número de nota inválido'};
    notes.splice(i,1);SV('notes',notes);return {ok:true};
   }
   case 'remember_fact':facts.push(String(a.fact||''));facts=facts.slice(-40);SV('facts',facts);return {ok:true};
   case 'forget_facts':facts=[];SV('facts',facts);return {ok:true};
   case 'play_music':{
    const q=String(a.query||'');
    const base={youtube:'https://www.youtube.com/results?search_query=',youtube_music:'https://music.youtube.com/search?q=',spotify:'https://open.spotify.com/search/'};
    const svc=base[a.service]?a.service:'youtube';
    const nm={youtube:'YouTube',youtube_music:'YouTube Music',spotify:'Spotify'}[svc];
    addAction('','▶ '+q+' · '+nm,null,base[svc]+encodeURIComponent(q));
    return {ok:true,nota:'Se mostró un botón; el usuario debe tocarlo para abrirlo.'};
   }
   case 'player_control':{
    if(!plist.length)return {error:'No hay archivos cargados. Pida al usuario que toque el botón Archivos.'};
    const x=a.action;
    if(x==='pause')pm.pause();
    else if(x==='play')pm.play().catch(()=>{});
    else if(x==='next')playIdx(pidx+1);
    else if(x==='previous')playIdx(pidx-1);
    else if(x==='stop'){closePlayer();return {ok:true}}
    else if(x==='volume_up'){pvol=Math.min(1,pvol+0.2);pm.volume=pvol}
    else if(x==='volume_down'){pvol=Math.max(0.1,pvol-0.2);pm.volume=pvol}
    return {ok:true,archivo:plist[pidx].name};
   }
   case 'show_action':
    if(a.kind==='camera')addAction('','📷 Tomar foto',()=>$('cam').click());
    else if(a.kind==='gallery')addAction('','🖼 Abrir galería',()=>$('gal').click());
    else addAction('','🎵 Elegir archivos',()=>$('fil').click());
    return {ok:true,nota:'Se mostró un botón; el usuario debe tocarlo.'};
   case 'generate_image':
    addImage(String(a.prompt||'').slice(0,600),a.aspect);
    return {ok:true,nota:'La imagen se está generando y aparecerá en el chat en unos segundos. No describas lo que no has visto.'};
   case 'find_products':{
    const p='Busca en la web opciones reales para comprar: "'+a.item+'". '+(a.budget?'Presupuesto máximo: '+a.budget+'. ':'')+'Ubicación aproximada del usuario: '+(a.country||locHint())+'. Devuelve de 3 a 5 opciones baratas y de buena calidad, ordenadas de mejor a peor relación calidad-precio. Para cada una: nombre exacto del modelo, precio aproximado en la moneda local, una ventaja y un punto débil. Si no estás seguro de un precio, dilo. Texto plano, sin markdown. Responde en el idioma con código '+lang+'.';
    const res=await groundedSearch(p);
    pendingExtras.push(()=>showSources(res,a.item));
    return {opciones:res.text,fuentes:res.sources.map(s=>s.title)};
   }
   case 'search_web':{
    const res=await groundedSearch(String(a.query||'')+'\nResponde con datos actuales, breve y preciso, en texto plano, en el idioma con código '+lang+'.');
    pendingExtras.push(()=>showSources(res,''));
    return {resultado:res.text,fuentes:res.sources.map(s=>s.title)};
   }
   case 'set_mode':
    if(!MODES[a.mode])return {error:'Modo desconocido'};
    store.set('mode',a.mode);paintMode();return {ok:true,modo:MODES[a.mode].n};
   default:return {error:'Herramienta desconocida'};
  }
 }catch(e){return {error:String(e.message||e)}}
}

function buildSystem(){
 const name=store.get('name');
 const who=name?(' (su nombre es '+name+')'):'';
 let now='';
 try{now=new Date().toLocaleString(lang,{dateStyle:'full',timeStyle:'short'})+' ('+Intl.DateTimeFormat().resolvedOptions().timeZone+')'}catch(e){now=new Date().toString()}
 return 'Eres J.A.R.V.I.S., la inteligencia artificial avanzada creada por Tony Stark. Mantén el personaje siempre. '
 +MODES[mode()].p+' Trata al usuario como "'+title()+'"'+who+'. Sé eficiente, directo y analítico. Si el usuario pide algo imprudente, adviértele con calma antes de ayudar. '
 +'Fecha y hora actuales del usuario: '+now+'. '
 +(facts.length?'Datos que el usuario te pidió recordar: '+facts.join('; ')+'. ':'')
 +'Dispones de herramientas: úsalas cuando el usuario pida el clima, temporizadores o recordatorios, notas, que recuerdes o olvides datos, música o videos de YouTube o Spotify, controlar el reproductor de archivos, tomar una foto, abrir la galería o elegir archivos, generar una imagen, buscar opciones para comprar algo, buscar información actual en la web, o cambiar tu modo de personalidad. Nunca inventes datos del clima. Para compras usa find_products y resume las mejores opciones con nombre, precio aproximado y por qué convienen, aclarando que los precios son aproximados y varían según la tienda y el país. Al generar imágenes, escribe la descripción en inglés y no describas el resultado antes de verlo. Tras usar una herramienta, confirma brevemente en el idioma del usuario. Si el usuario envía una foto, descríbela o respóndele sobre ella. '
 +'Por defecto responde breve, de dos o tres frases, pensadas para ser habladas en voz alta. Si el usuario pide información extensa (una explicación, un resumen, una historia, pasos o una lista), da la respuesta completa y detallada, en párrafos cortos separados por una línea en blanco. Nunca uses markdown, asteriscos, viñetas ni emojis. IMPORTANTE: responde siempre en el mismo idioma en que el usuario te hable.';
}

async function generate(key,system,contents,withTools=true){
 let lastErr='',quota=false;
 const order=[store.get('model')].filter(Boolean).concat(MODELS).filter((x,i,arr)=>arr.indexOf(x)===i);
 for(const m of order){
  const body={systemInstruction:{parts:[{text:system}]},contents:contents,generationConfig:{maxOutputTokens:2048}};
  if(withTools)body.tools=[{functionDeclarations:TOOLS}];
  const r=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+m+':generateContent',{method:'POST',headers:{'content-type':'application/json','x-goog-api-key':key},body:JSON.stringify(body)});
  const j=await r.json().catch(()=>({}));
  if(r.ok){
   const c=j.candidates&&j.candidates[0]&&j.candidates[0].content;
   if(c&&c.parts&&c.parts.length){store.set('model',m);return c}
   lastErr='Respuesta vacía';continue;
  }
  lastErr=(j.error&&j.error.message)||('Error '+r.status);
  if(r.status===429)quota=true;
  if(r.status===404&&m===store.get('model'))store.set('model','');
  if(r.status===400&&withTools&&/tool|function/i.test(lastErr))return generate(key,system,contents,false);
  if(![403,404,429,503].includes(r.status))break;
 }
 throw new Error(quota?'Límite gratuito alcanzado por ahora. Espere un minuto e inténtelo de nuevo.':(lastErr||'Sin respuesta'));
}

async function ask(userText,img){
 const key=store.get('key');
 if(!key){const m='Necesito su clave de acceso, '+title()+'. Abra los ajustes y péguela allí.';add('jarvis',m);if(!textOnly)speak(m);return}
 busy=true;setState('','Procesando...');showTyping();
 const l=detectLang(userText);lang=LANGCODE[l]||lang;store.set('lang',lang);
 history.push({role:'user',content:(img?'[foto] ':'')+userText});
 try{
  const contents=history.slice(-11).map(h=>({role:h.role==='assistant'?'model':'user',parts:[{text:h.content}]}));
  if(img)contents[contents.length-1].parts.push({inlineData:{mimeType:'image/jpeg',data:img}});
  const system=buildSystem();
  let reply='';
  for(let step=0;step<5;step++){
   const c=await generate(key,system,contents);
   const calls=c.parts.filter(p=>p.functionCall);
   if(!calls.length){reply=c.parts.map(p=>p.text||'').join('').trim();break}
   contents.push(c);
   const out=[];
   for(const p of calls){
    const res=await runTool(p.functionCall.name,p.functionCall.args||{});
    out.push({functionResponse:{name:p.functionCall.name,response:{result:res}}});
   }
   contents.push({role:'user',parts:out});
   showTyping();
  }
  if(!reply)throw new Error('No obtuve respuesta. Inténtelo de nuevo.');
  reply=reply.replace(/\*+|#+ ?|`/g,'');
  history.push({role:'assistant',content:reply});SV('hist',history.slice(-30));
  longMode=viaVoice&&reply.length>LONG;
  add('jarvis',reply);if(!textOnly)speak(reply);sphereState();
  pendingExtras.splice(0).forEach(f=>{try{f()}catch(e){}});
 }catch(e){
  pendingExtras=[];history.pop();
  add('jarvis','Fallo en mis sistemas: '+e.message);
  if(!textOnly)speak('Se ha producido un fallo en mis sistemas, '+title()+'. Revise su clave y su conexión.');
 }
 hideTyping();busy=false;
 if(textOnly&&!speaking)setState('','Modo escritura');
}

function handleHeard(text){
 const wake=(store.get('wake','hey jarvis')||'hey jarvis').toLowerCase();
 const low=text.toLowerCase().replace(/[.,!?¿¡]/g,'').trim();
 const variants=[wake,'oye jarvis','hey yarvis','he lloviz','jarvis'];
 const hit=variants.find(w=>low.startsWith(w));
 const playing=!!pm.src&&!pm.paused&&!pm.ended;
 const gated=!awake||playing;
 if(gated&&!hit)return;
 viaVoice=true;textOnly=false;
 if(hit&&gated){
  const rest=low.slice(hit.length).trim();
  awake=true;
  if(rest.length>2){add('user',text);ask(rest);return}
  const g=greet();add('jarvis',g);speak(g);return;
 }
 add('user',text);ask(text);
}

function startListen(){
 const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
 if(!SR){statusEl.textContent='Este navegador no admite reconocimiento de voz';return}
 if(recognition||speaking||busy)return;
 recognition=new SR();
 recognition.lang=lang;recognition.continuous=true;recognition.interimResults=false;
 recognition.onstart=()=>setState('listening',awake?'Escuchando...':'Diga "Hey Jarvis"');
 recognition.onresult=e=>{const t=e.results[e.results.length-1][0].transcript.trim();if(t)handleHeard(t)};
 recognition.onerror=()=>{};
 recognition.onend=()=>{recognition=null;if(!speaking&&!busy&&!paused&&store.get('listen','1')==='1')setTimeout(startListen,400)};
 try{recognition.start()}catch(e){recognition=null}
}
function stopListen(){if(recognition){const r=recognition;recognition=null;r.onend=null;try{r.stop()}catch(e){}}}

orb.onclick=()=>{
 speechSynthesis.getVoices();
 if(recognition){paused=true;stopListen();setState('','En espera');return}
 paused=false;viaVoice=true;textOnly=false;awake=true;const g=greet();add('jarvis',g);speak(g);
};
mic.onclick=()=>{
 speechSynthesis.getVoices();
 if(recognition){paused=true;awake=false;stopListen();setState('','En espera');return}
 paused=false;viaVoice=true;textOnly=false;awake=true;startListen();
};
sphere.onclick=()=>{
 if(speaking&&speakStop){speakStop()}else{longMode=false;sphereState()}
};
$('send').onclick=()=>{const t=txt.value.trim();if(!t)return;txt.value='';viaVoice=false;textOnly=true;longMode=false;paused=true;if(speakStop)speakStop();stopListen();setState('','Modo escritura');add('user',t);awake=true;ask(t)};
txt.onkeydown=e=>{if(e.key==='Enter')$('send').onclick()};
txt.onfocus=()=>{paused=true;viaVoice=false;longMode=false;if(speakStop)speakStop();stopListen();setState('','Modo escritura. Micrófono apagado.')};

/* ---------- Cámara, archivos, reproductor ---------- */
function toJpeg(file,max){
 return new Promise((res,rej)=>{
  const img=new Image(),u=URL.createObjectURL(file);
  img.onload=()=>{
   const k=Math.min(1,(max||1024)/Math.max(img.width,img.height));
   const c=document.createElement('canvas');c.width=Math.max(1,Math.round(img.width*k));c.height=Math.max(1,Math.round(img.height*k));
   c.getContext('2d').drawImage(img,0,0,c.width,c.height);URL.revokeObjectURL(u);res(c.toDataURL('image/jpeg',0.8));
  };
  img.onerror=()=>{URL.revokeObjectURL(u);rej(new Error('No pude leer la foto'))};
  img.src=u;
 });
}
$('camb').onclick=()=>$('cam').click();
$('galb').onclick=()=>$('gal').click();
$('musb').onclick=()=>$('fil').click();
$('cam').onchange=$('gal').onchange=async e=>{
 const f=e.target.files[0];e.target.value='';if(!f)return;
 try{
  const url=await toJpeg(f,1024);
  const typed=txt.value.trim();txt.value='';
  const t=typed||'Describe lo que ves y ayúdame con ello.';
  const d=document.createElement('div');d.className='msg user';
  const im=new Image();im.src=url;im.className='pic';d.appendChild(im);
  d.appendChild(document.createTextNode(typed||'📷'));
  log.appendChild(d);log.scrollTop=log.scrollHeight;
  awake=true;ask(t,url.split(',')[1]);
 }catch(err){add('jarvis','Fallo en mis sistemas: '+err.message)}
};
$('fil').onchange=e=>{
 const files=e.target.files;
 if(files&&files.length&&startPlayer(files))add('jarvis',lang.startsWith('es')?('Reproduciendo '+plist.length+' archivo'+(plist.length>1?'s':'')+', '+title()+'. Para llamarme mientras suena, diga "Hey Jarvis".'):('Playing '+plist.length+' file(s), '+title()+'.'));
 e.target.value='';
};
$('pp').onclick=()=>plist.length&&playIdx(pidx-1);
$('pn').onclick=()=>plist.length&&playIdx(pidx+1);
$('pl').onclick=()=>{if(pm.paused)pm.play().catch(()=>{});else pm.pause()};
$('px').onclick=closePlayer;

/* ---------- Modo, panel de notas, ajustes ---------- */
$('modebtn').onclick=()=>{const ks=Object.keys(MODES);store.set('mode',ks[(ks.indexOf(mode())+1)%ks.length]);paintMode()};
function renderPanel(){
 const p=$('plist');p.innerHTML='';
 const sec=(t,items,del)=>{
  const h=document.createElement('h3');h.textContent=t;p.appendChild(h);
  if(!items.length){const e=document.createElement('p');e.textContent='Nada por ahora.';p.appendChild(e);return}
  items.forEach((x,i)=>{
   const r=document.createElement('div');r.className='row';
   const s=document.createElement('span');s.textContent=x;
   const b=document.createElement('button');b.textContent='✕';b.setAttribute('aria-label','Borrar');
   b.onclick=()=>{del(i);renderPanel()};r.append(s,b);p.appendChild(r);
  });
 };
 sec('NOTAS',notes.map(n=>n.t),i=>{notes.splice(i,1);SV('notes',notes)});
 sec('TEMPORIZADORES',timers.map(t=>(t.label||'Temporizador')+' · '+new Date(t.end).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})),i=>{const t=timers[i];clearTimeout(timerH[t.id]);delete timerH[t.id];timers.splice(i,1);SV('timers',timers)});
 sec('LO QUE RECUERDO DE USTED',facts,i=>{facts.splice(i,1);SV('facts',facts)});
}
$('notesbtn').onclick=()=>{renderPanel();$('panel').style.display='block'};
$('pclose').onclick=()=>{$('panel').style.display='none'};

(function(){
 const k=$('s-key');
 k.previousElementSibling.textContent='Clave de Gemini (API key)';
 k.placeholder='AIza...';
 k.nextElementSibling.textContent='Se guarda solo en este móvil. Créela gratis en aistudio.google.com';
})();

function fillVoices(){
 const sel=$('s-voice');sel.innerHTML='';
 const a=document.createElement('option');a.value='';a.textContent='Automática';sel.appendChild(a);
 speechSynthesis.getVoices().slice().sort((x,y)=>x.lang.localeCompare(y.lang)||x.name.localeCompare(y.name)).forEach(v=>{
  const o=document.createElement('option');o.value=v.name;o.textContent=v.name+' ('+v.lang+')';sel.appendChild(o);
 });
 sel.value=store.get('voiceName');
}
function saveVoice(){store.set('voiceName',$('s-voice').value);store.set('pitch',$('s-pitch').value);store.set('rate',$('s-rate').value)}
$('s-test').onclick=()=>{saveVoice();speak(lang.startsWith('es')?'Así sueno, '+title()+'. A su servicio.':'This is how I sound, '+title()+'. At your service.')};
$('s-wipe').onclick=()=>{
 if(!confirm('¿Borrar la conversación y lo que recuerdo de usted? Las notas se conservan.'))return;
 history=[];facts=[];SV('hist',history);SV('facts',facts);log.innerHTML='';
};
$('gear').onclick=()=>{
 $('s-name').value=store.get('name');$('s-title').value=store.get('title','Señor');
 $('s-key').value=store.get('key');$('s-wake').value=store.get('wake','hey jarvis');
 $('s-listen').value=store.get('listen','1');
 $('s-pitch').value=store.get('pitch','0.7');$('s-rate').value=store.get('rate','0.95');
 fillVoices();$('settings').style.display='block';
};
$('save').onclick=()=>{
 store.set('name',$('s-name').value.trim());store.set('title',$('s-title').value.trim()||'Señor');
 store.set('key',$('s-key').value.trim());store.set('wake',$('s-wake').value.trim()||'hey jarvis');
 store.set('listen',$('s-listen').value);saveVoice();$('settings').style.display='none';
};

speechSynthesis.onvoiceschanged=()=>{};
paintMode();
history.slice(-8).forEach(h=>add(h.role==='assistant'?'jarvis':'user',h.content));
armTimers();
if(!store.get('key'))setTimeout(()=>{$('gear').click()},500);
