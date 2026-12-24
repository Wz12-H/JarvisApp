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
let lists=J('lists',{compras:[],tareas:[]}),contacts=J('contacts',{});
if(!lists||!Array.isArray(lists.compras))lists={compras:[],tareas:[]};
if(!Array.isArray(lists.tareas))lists.tareas=[];
if(!contacts||typeof contacts!=='object'||Array.isArray(contacts))contacts={};

let recognition=null,speaking=false,busy=false,awake=false,paused=false,lang=store.get('lang','es-ES');
const LONG=260;
let viaVoice=false,textOnly=false,longMode=false,speakToken=0,speakStop=null;
let plist=[],pidx=0,pvol=1,pendingExtras=[],photoIntent=null;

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
function hlText(el,t){
 const re=/(\d+(?:[:.,]\d+)*(?:\s?(?:%|°C|°|km\/h|km|min|h|\$|€)(?![A-Za-zÀ-ÿ]))?)/g;
 let last=0,m;
 while((m=re.exec(t))){
  if(m.index>last)el.appendChild(document.createTextNode(t.slice(last,m.index)));
  const s=document.createElement('span');s.className='hl';s.textContent=m[0];el.appendChild(s);
  last=m.index+m[0].length;
 }
 if(last<t.length)el.appendChild(document.createTextNode(t.slice(last)));
}
function add(who,text){
 if(who==='jarvis')hideTyping();
 const d=document.createElement('div');d.className='msg '+who;if(who==='jarvis')hlText(d,text);else d.textContent=text;log.appendChild(d);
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
function setState(s,label){orb.className=s;document.body.dataset.s=s;statusEl.textContent=label;mic.classList.toggle('on',s==='listening');sphereState()}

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

function speak(text,after,vl){
 speechSynthesis.cancel();
 const my=++speakToken;
 const clean=text.replace(/[*#_`>~]/g,' ').replace(/\s+/g,' ').trim();
 const parts=clean.match(/[^.!?¡¿]+[.!?]*\s*/g)||[clean];
 const chunks=[];let cur='';
 for(const p of parts){if(cur&&(cur+p).length>200){chunks.push(cur);cur=p}else cur+=p}
 if(cur)chunks.push(cur);
 const vlang=vl||lang;
 const v=pickVoice(vlang);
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
  u.lang=vlang;if(v)u.voice=v;u.pitch=pitch;u.rate=rate;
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
 {name:'search_images',description:'Busca fotos existentes en internet y las muestra como miniaturas en el chat (para pedidos como "búscame una imagen de..."). No crea imágenes nuevas; para eso usa generate_image.',parameters:{type:'object',properties:{query_en:{type:'string',description:'Términos de búsqueda en inglés, breves'},query_user:{type:'string',description:'La misma búsqueda en el idioma del usuario'},is_product:{type:'boolean',description:'true si es un producto que se podría comprar'}},required:['query_en']}},
 {name:'system_diagnostic',description:'Muestra un panel con el estado de los sistemas del dispositivo y de Jarvis (batería, conexión, memoria, permisos) y devuelve los datos.'},
 {name:'photo_assist',description:'Muestra botones para que el usuario tome o elija una foto que Jarvis traducirá (texto de carteles, menús, etiquetas) o identificará (plantas, animales, productos, objetos, lugares).',parameters:{type:'object',properties:{mode:{type:'string',enum:['translate','identify']},target_language:{type:'string',description:'Idioma al que traducir; por defecto español'}},required:['mode']}},
 {name:'get_news',description:'Busca las noticias más recientes, generales o sobre un tema.',parameters:{type:'object',properties:{topic:{type:'string'},country:{type:'string'}}}},
 {name:'get_sports',description:'Busca resultados, partidos, tablas o noticias deportivas actuales de un equipo, liga o deporte.',parameters:{type:'object',properties:{query:{type:'string',description:'Equipo, liga o deporte, y qué se quiere saber'}},required:['query']}},
 {name:'morning_briefing',description:'Reúne el clima, las notas, los temporizadores y las listas pendientes del usuario para darle su resumen del día.'},
 {name:'set_translator',description:'Activa el modo traductor hacia un idioma, o lo desactiva con off.',parameters:{type:'object',properties:{language:{type:'string',enum:['en','fr','de','it','pt','ja','zh','ko','ar','ru','off']}},required:['language']}},
 {name:'list_add',description:'Agrega elementos a la lista de compras o de tareas.',parameters:{type:'object',properties:{list:{type:'string',enum:['compras','tareas']},items:{type:'array',items:{type:'string'}}},required:['list','items']}},
 {name:'list_show',description:'Devuelve los elementos de la lista de compras o de tareas, numerados.',parameters:{type:'object',properties:{list:{type:'string',enum:['compras','tareas']}},required:['list']}},
 {name:'list_check',description:'Marca o desmarca como hecho un elemento de una lista, por su número.',parameters:{type:'object',properties:{list:{type:'string',enum:['compras','tareas']},number:{type:'integer'},done:{type:'boolean'}},required:['list','number']}},
 {name:'list_remove',description:'Borra un elemento de una lista por su número, o todos los ya hechos, o toda la lista.',parameters:{type:'object',properties:{list:{type:'string',enum:['compras','tareas']},number:{type:'integer'},done_only:{type:'boolean'},all:{type:'boolean'}},required:['list']}},
 {name:'save_contact',description:'Guarda un contacto (nombre y teléfono con código de país, solo dígitos) para poder enviarle mensajes. Si falta el código de país, pregúntalo.',parameters:{type:'object',properties:{name:{type:'string'},phone:{type:'string'}},required:['name','phone']}},
 {name:'compose_message',description:'Prepara un mensaje y muestra un botón que abre WhatsApp, SMS o correo con el texto listo. El usuario debe tocar el botón para enviarlo; Jarvis no puede enviar solo.',parameters:{type:'object',properties:{channel:{type:'string',enum:['whatsapp','sms','email']},to:{type:'string',description:'Nombre del contacto guardado'},phone:{type:'string'},email:{type:'string'},subject:{type:'string'},text:{type:'string'}},required:['channel','text']}},
 {name:'open_maps',description:'Muestra un botón que abre Google Maps con una ruta o una búsqueda de lugar.',parameters:{type:'object',properties:{query:{type:'string',description:'Destino o lugar'},mode:{type:'string',enum:['search','driving','walking','transit','bicycling']}},required:['query']}},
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
 try{SV('wx',{txt:Math.round(c.temperature_2m)+'° · '+(WMO[c.weather_code]||''),ts:Date.now()})}catch(e){}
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

function addActions(text,list){
 hideTyping();
 const d=document.createElement('div');d.className='msg jarvis';
 if(text)d.appendChild(document.createTextNode(text+' '));
 const row=document.createElement('div');row.className='btnrow';
 list.forEach(x=>{const b=document.createElement('button');b.className='lnk';b.textContent=x.t;b.onclick=x.f;row.appendChild(b)});
 d.appendChild(row);log.appendChild(d);log.scrollTop=log.scrollHeight;
}
async function collectDiag(){
 const d={hora:new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})};
 try{const b=await navigator.getBattery();d.bateria_pct=Math.round(b.level*100);d.cargando=b.charging}catch(e){}
 d.en_linea=navigator.onLine;
 const c=navigator.connection;if(c){d.tipo_red=c.effectiveType;d.mbps=c.downlink;d.latencia_ms=c.rtt}
 d.nucleos=navigator.hardwareConcurrency||null;d.ram_gb=navigator.deviceMemory||null;
 d.pantalla=screen.width+'x'+screen.height;
 try{const e=await navigator.storage.estimate();d.almacenamiento_app_mb=Math.round((e.usage||0)/1048576)}catch(e){}
 for(const n of ['microphone','geolocation']){try{d['permiso_'+n]=(await navigator.permissions.query({name:n})).state}catch(e){}}
 let vs=speechSynthesis.getVoices();
 if(!vs.length){await new Promise(r=>{speechSynthesis.addEventListener('voiceschanged',()=>r(),{once:true});setTimeout(r,1500)});vs=speechSynthesis.getVoices()}
 d.voces=vs.length;
 d.clave_ia=!!store.get('key');d.modelo=store.get('model')||'automático';d.modo=MODES[mode()].n;
 d.notas=notes.length;d.temporizadores=timers.length;
 d.pendientes=lists.compras.filter(x=>!x.d).length+lists.tareas.filter(x=>!x.d).length;
 return d;
}
let dgT=[];
function countUp(el,c,dur){
 const s=performance.now();
 (function f(now){
  const p=Math.min(1,(now-s)/dur),e=1-Math.pow(1-p,3);
  el.textContent=(c.n*e).toFixed(c.dec||0)+c.suf;
  if(p<1)requestAnimationFrame(f);
 })(s);
}
function closeDiag(){dgT.forEach(clearTimeout);dgT=[];$('diag').className='';$('dclose').className=''}
function showDiag(d){
 dgT.forEach(clearTimeout);dgT=[];
 const box=$('diag'),p=$('dgl'),s=$('dgs');
 if(!$('dorb').firstChild)$('dorb').innerHTML=$('orb').innerHTML;
 p.innerHTML='';const warns=[];
 const row=(k,v,pct,warn,cnt)=>{
  const r=document.createElement('div');r.className='dg';
  const t=document.createElement('div');t.className='dgt';
  const s1=document.createElement('span');s1.textContent=k;const s2=document.createElement('b');s2.textContent=v;
  if(cnt)s2.dataset.cnt=JSON.stringify(cnt);
  t.append(s1,s2);r.appendChild(t);
  if(pct!=null){const b=document.createElement('div');b.className='bar'+(warn?' w':'');const i=document.createElement('i');i.dataset.w=Math.max(3,Math.min(100,pct));b.appendChild(i);r.appendChild(b)}
  p.appendChild(r);
 };
 if(d.bateria_pct!=null){const w=d.bateria_pct<20&&!d.cargando;if(w)warns.push('batería baja');row('Batería',d.bateria_pct+'%'+(d.cargando?' · cargando':''),d.bateria_pct,w,{n:d.bateria_pct,suf:'%'+(d.cargando?' · cargando':'')})}
 {const w=!d.en_linea;if(w)warns.push('sin conexión');row('Conexión',d.en_linea?((d.tipo_red||'en línea')+(d.mbps?' · '+d.mbps+' Mbps':'')):'sin conexión',d.en_linea?Math.min(100,(d.mbps||5)*10):3,w)}
 if(d.ram_gb)row('Memoria del dispositivo',d.ram_gb+' GB',Math.min(100,d.ram_gb*12.5),false,{n:d.ram_gb,suf:' GB'});
 if(d.nucleos)row('Núcleos de proceso',String(d.nucleos),Math.min(100,d.nucleos*12.5),false,{n:d.nucleos,suf:''});
 row('Pantalla',d.pantalla);
 if(d.almacenamiento_app_mb!=null)row('Almacenamiento de Jarvis',d.almacenamiento_app_mb+' MB',Math.min(100,d.almacenamiento_app_mb),false,{n:d.almacenamiento_app_mb,suf:' MB'});
 if(d.permiso_microphone){const w=d.permiso_microphone==='denied';if(w)warns.push('micrófono bloqueado');row('Micrófono',d.permiso_microphone==='granted'?'permitido':d.permiso_microphone==='denied'?'bloqueado':'por pedir',d.permiso_microphone==='granted'?100:25,w)}
 if(d.permiso_geolocation)row('Ubicación',d.permiso_geolocation==='granted'?'permitida':d.permiso_geolocation==='denied'?'bloqueada':'por pedir',d.permiso_geolocation==='granted'?100:25);
 {const w=d.voces===0;if(w)warns.push('sin voces de síntesis');row('Voces instaladas',String(d.voces),Math.min(100,d.voces*5),w,{n:d.voces,suf:''})}
 {const w=!d.clave_ia;if(w)warns.push('falta la clave de IA');row('Inteligencia artificial',d.clave_ia?('conectada · '+d.modelo):'sin clave',d.clave_ia?100:3,w)}
 row('Modo',d.modo);
 row('Notas · temporizadores · pendientes',d.notas+' · '+d.temporizadores+' · '+d.pendientes);
 s.className='';s.textContent='Analizando sistemas...';
 box.className='';$('dclose').className='';
 void box.offsetWidth;
 box.classList.add('on');
 dgT.push(setTimeout(()=>box.classList.add('an'),400));
 const rs=[...p.children];
 rs.forEach((r,i)=>dgT.push(setTimeout(()=>{
  r.classList.add('in');
  const b=r.querySelector('.bar i');if(b)b.style.width=b.dataset.w+'%';
  const v=r.querySelector('b');if(v&&v.dataset.cnt)countUp(v,JSON.parse(v.dataset.cnt),900);
 },900+i*220)));
 const end=900+rs.length*220+900;
 dgT.push(setTimeout(()=>{
  box.classList.remove('an');box.classList.toggle('ok',!warns.length);
  s.className=(warns.length?'w ':'')+'pop';
  s.textContent=warns.length?('⚠ Atención: '+warns.join(', ')):'✔ Todos los sistemas operativos';
 },end));
 dgT.push(setTimeout(()=>$('dclose').classList.add('in'),end+400));
}

function openLightbox(it){
 const im=$('lbimg');
 im.onerror=()=>{if(it.thumbnail&&im.src!==it.thumbnail)im.src=it.thumbnail};
 im.src=it.url||it.thumbnail;
 $('lbcap').textContent=[it.title,it.creator?('© '+it.creator):'',it.license?('CC '+String(it.license).toUpperCase()+(it.license_version?' '+it.license_version:'')):''].filter(Boolean).join(' · ');
 $('lbsrc').href=it.foreign_landing_url||it.url||'#';
 $('lbsave').onclick=async()=>{try{const b=await (await fetch(it.url)).blob();const l=document.createElement('a');l.href=URL.createObjectURL(b);l.download='jarvis-foto.jpg';l.click()}catch(e){window.open(it.url||it.thumbnail,'_blank')}};
 $('lb').style.display='flex';
}
function addImageResults(items,q,product){
 hideTyping();
 const d=document.createElement('div');d.className='msg jarvis gen';
 if(items.length){
  const g=document.createElement('div');g.className='igrid';
  items.forEach(it=>{
   const b=document.createElement('button');b.className='th';b.setAttribute('aria-label',it.title||'Imagen');
   const im=document.createElement('img');im.loading='lazy';im.alt=it.title||q;im.src=it.thumbnail||it.url;
   im.onerror=()=>b.remove();
   b.appendChild(im);b.onclick=()=>openLightbox(it);g.appendChild(b);
  });
  d.appendChild(g);
  const n=document.createElement('div');n.className='note';n.textContent='Fotos con licencia abierta (Openverse). Toque una para verla grande.';d.appendChild(n);
 }else d.appendChild(document.createTextNode('No encontré fotos con licencia abierta para eso. '));
 const row=document.createElement('div');row.className='btnrow';
 const mk=(t,h)=>{const l=document.createElement('a');l.className='lnk';l.textContent=t;l.href=h;l.target='_blank';l.rel='noopener';row.appendChild(l)};
 mk('🔎 Ver en Google Imágenes','https://www.google.com/search?tbm=isch&q='+encodeURIComponent(q));
 if(product)mk('🛒 Ver en Google Shopping','https://www.google.com/search?tbm=shop&q='+encodeURIComponent(q));
 d.appendChild(row);log.appendChild(d);log.scrollTop=log.scrollHeight;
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
    if(a.kind==='camera')addAction('','📷 Tomar foto',()=>{photoIntent=null;$('cam').click()});
    else if(a.kind==='gallery')addAction('','🖼 Abrir galería',()=>{photoIntent=null;$('gal').click()});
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
   case 'search_images':{
    const qEn=String(a.query_en||a.query_user||'').trim(),qUser=String(a.query_user||qEn).trim();
    let items=[];
    try{
     const r=await fetch('https://api.openverse.org/v1/images/?page_size=9&mature=false&q='+encodeURIComponent(qEn));
     if(r.ok){const j=await r.json();items=(j.results||[]).filter(x=>x.thumbnail||x.url).slice(0,9)}
    }catch(e){}
    pendingExtras.push(()=>addImageResults(items,qUser,!!a.is_product));
    return {encontradas:items.length,nota:'Se mostrarán miniaturas de fotos con licencia abierta en el chat, y un botón de Google Imágenes. No describas imágenes que no has visto; si hay pocas o ninguna, dilo y sugiere el botón de Google.'};
   }
   case 'system_diagnostic':{const d=await collectDiag();showDiag(d);return d}
   case 'photo_assist':{
    const intent=a.mode==='identify'?{type:'identify'}:{type:'translate',target:a.target_language||'español'};
    addActions('',[{t:'📷 Cámara',f:()=>{photoIntent=intent;$('cam').click()}},{t:'🖼 Galería',f:()=>{photoIntent=intent;$('gal').click()}}]);
    return {ok:true,nota:'Botones mostrados; el usuario debe tocar uno.'};
   }
   case 'get_news':{
    const today=new Date().toLocaleDateString(lang,{dateStyle:'full'});
    const p='Hoy es '+today+'. Busca en la web las noticias más recientes'+(a.topic?' sobre: '+a.topic:' más importantes del día')+'. Ubicación aproximada del usuario: '+(a.country||locHint())+'. Devuelve de 4 a 5 titulares con una frase de resumen cada uno, indicando el medio y la fecha. Solo noticias de los últimos días; si no hay recientes, dilo. Tono neutral y sin opinar. Texto plano sin markdown. Responde en el idioma con código '+lang+'.';
    const res=await groundedSearch(p);
    pendingExtras.push(()=>showSources(res,''));
    return {noticias:res.text,fecha_de_hoy:today,fuentes:res.sources.map(s=>s.title)};
   }
   case 'get_sports':{
    const today=new Date().toLocaleDateString(lang,{dateStyle:'full'});
    const p='Hoy es '+today+'. Busca en la web información deportiva actual: '+String(a.query||'')+'. Indica marcador, competición y fecha del partido; si es una tabla, indica la jornada y la fecha; si el partido es futuro, di cuándo es. Si no encuentras datos recientes, dilo con claridad. Texto plano sin markdown. Responde en el idioma con código '+lang+'.';
    const res=await groundedSearch(p);
    pendingExtras.push(()=>showSources(res,''));
    return {deportes:res.text,fecha_de_hoy:today,fuentes:res.sources.map(s=>s.title)};
   }
   case 'morning_briefing':{
    let w;try{w=await getWeather('')}catch(e){w={error:'No pude obtener la ubicación'}}
    return {clima:w,notas:notes.map(n=>n.t),temporizadores:timers.map(t=>({para:t.label||'sin etiqueta',faltan_segundos:Math.max(0,Math.round((t.end-Date.now())/1000))})),tareas_pendientes:lists.tareas.filter(x=>!x.d).map(x=>x.t),compras_pendientes:lists.compras.filter(x=>!x.d).map(x=>x.t)};
   }
   case 'set_translator':
    store.set('tr',a.language==='off'?'':a.language);paintTr();return {ok:true};
   case 'list_add':{
    const L=lists[a.list];if(!L)return {error:'Lista desconocida'};
    (a.items||[]).forEach(t=>{t=String(t).trim();if(t)L.push({t:t,d:false})});
    SV('lists',lists);return {ok:true,total:L.length};
   }
   case 'list_show':{
    const L=lists[a.list];if(!L)return {error:'Lista desconocida'};
    return {elementos:L.map((x,i)=>(i+1)+'. '+x.t+(x.d?' (hecho)':''))};
   }
   case 'list_check':{
    const L=lists[a.list];if(!L)return {error:'Lista desconocida'};
    const i=(a.number|0)-1;if(i<0||i>=L.length)return {error:'Número inválido'};
    L[i].d=a.done!==false;SV('lists',lists);return {ok:true};
   }
   case 'list_remove':{
    const L=lists[a.list];if(!L)return {error:'Lista desconocida'};
    if(a.all)L.length=0;
    else if(a.done_only){for(let i=L.length-1;i>=0;i--)if(L[i].d)L.splice(i,1)}
    else{const i=(a.number|0)-1;if(i<0||i>=L.length)return {error:'Número inválido'};L.splice(i,1)}
    SV('lists',lists);return {ok:true};
   }
   case 'save_contact':{
    const ph=String(a.phone||'').replace(/\D/g,'');
    if(ph.length<8)return {error:'Teléfono inválido; pida el número con código de país'};
    const n=String(a.name||'').trim();if(!n)return {error:'Falta el nombre'};
    contacts[n.toLowerCase()]={n:n,p:ph};SV('contacts',contacts);return {ok:true};
   }
   case 'compose_message':{
    const to=String(a.to||'').toLowerCase().trim();
    let phone=String(a.phone||'').replace(/\D/g,'');
    if(!phone&&to){const k=Object.keys(contacts).find(x=>x===to||x.includes(to)||to.includes(x));if(k)phone=contacts[k].p}
    const enc=encodeURIComponent(String(a.text||''));
    let url,label;
    if(a.channel==='sms'){url='sms:'+(phone?'+'+phone:'')+'?body='+enc;label='💬 Abrir SMS'}
    else if(a.channel==='email'){url='mailto:'+(a.email||'')+'?subject='+encodeURIComponent(a.subject||'')+'&body='+enc;label='✉️ Abrir correo'}
    else{url='https://wa.me/'+(phone||'')+'?text='+enc;label='💬 Abrir WhatsApp'}
    addAction('',label,null,url);
    return {ok:true,numero_encontrado:!!phone,nota:phone?'Botón mostrado; el usuario debe tocarlo para enviar.':'No hay número guardado: el botón abre la app para elegir contacto. Ofrece guardar el número del contacto.'};
   }
   case 'open_maps':{
    const q=encodeURIComponent(String(a.query||''));
    const m=a.mode&&a.mode!=='search'?a.mode:'';
    const url=m?'https://www.google.com/maps/dir/?api=1&destination='+q+'&travelmode='+m:'https://www.google.com/maps/search/?api=1&query='+q;
    addAction('','🗺 Abrir en Maps',null,url);
    return {ok:true,nota:'Botón mostrado; el usuario debe tocarlo.'};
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
 +'Dispones de herramientas: úsalas cuando el usuario pida el clima, temporizadores o recordatorios, notas, que recuerdes o olvides datos, música o videos de YouTube o Spotify, controlar el reproductor de archivos, tomar una foto, abrir la galería o elegir archivos, generar o crear una imagen nueva, buscar fotos o imágenes que ya existen (search_images, con términos en inglés), buscar opciones para comprar algo, buscar información actual en la web, o cambiar tu modo de personalidad; también para el resumen del día (morning_briefing) cuando diga buenos días o pida su resumen, el modo traductor, las listas de compras y tareas, guardar contactos, preparar mensajes de WhatsApp, SMS o correo, y abrir rutas o lugares en Maps; también el diagnóstico de sistemas (system_diagnostic) cuando pregunte por el estado de tus sistemas, traducir o identificar con la cámara (photo_assist), y noticias o deportes (get_news, get_sports), indicando siempre la fecha de la información, con tono neutral en temas políticos y resumida en pocas frases habladas. Nunca inventes datos del clima. Si falta el número de un contacto o su código de país, pídelo antes de preparar el mensaje. Para compras usa find_products y resume las mejores opciones con nombre, precio aproximado y por qué convienen, aclarando que los precios son aproximados y varían según la tienda y el país. Al generar imágenes, escribe la descripción en inglés y no describas el resultado antes de verlo. Tras usar una herramienta, confirma brevemente en el idioma del usuario. Si el usuario envía una foto, descríbela o respóndele sobre ella. '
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

async function ask(userText,img,label){
 const key=store.get('key');
 if(!key){const m='Necesito su clave de acceso, '+title()+'. Abra los ajustes y péguela allí.';add('jarvis',m);if(!textOnly)speak(m);return}
 const trl=store.get('tr');
 if(trl)return translateAsk(userText,trl);
 busy=true;setState('','Procesando...');showTyping();
 const l=detectLang(userText);lang=LANGCODE[l]||lang;store.set('lang',lang);
 history.push({role:'user',content:(img?'[foto] ':'')+(label||userText)});
 try{
  const contents=history.slice(-11).map(h=>({role:h.role==='assistant'?'model':'user',parts:[{text:h.content}]}));
  if(img){const lp=contents[contents.length-1].parts;lp[0].text=userText;lp.push({inlineData:{mimeType:'image/jpeg',data:img}})}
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

const TRN={en:'English',fr:'français',de:'Deutsch',it:'italiano',pt:'português',ja:'japonés',zh:'chino mandarín',ko:'coreano',ar:'árabe',ru:'ruso'};
function paintTr(){const t=store.get('tr');$('trb').classList.toggle('on',!!t);$('trb').title=t?('Traductor → '+TRN[t]+' (tocar para apagar)'):'Traductor'}
async function translateAsk(text,tr){
 const key=store.get('key');
 if(!key){const m='Necesito su clave de acceso, '+title()+'.';add('jarvis',m);return}
 busy=true;setState('','Traduciendo...');showTyping();
 const system='Eres un traductor simultáneo. El idioma del otro interlocutor es '+TRN[tr]+'. Si el texto del usuario está en '+TRN[tr]+', tradúcelo al español; en cualquier otro caso, tradúcelo a '+TRN[tr]+'. Responde SOLO con el código BCP-47 del idioma de salida, una barra vertical y la traducción, sin comentarios ni comillas. Ejemplo: en-US|Hello.';
 try{
  const c=await generate(key,system,[{role:'user',parts:[{text:text}]}],false);
  const raw=c.parts.map(p=>p.text||'').join('').trim();
  const m=raw.match(/^([a-z]{2,3}(?:-[A-Za-z0-9]{2,4})?)\s*\|\s*([\s\S]*)$/);
  const code=m?m[1]:null,out=(m?m[2]:raw).trim();
  add('jarvis','🌐 '+out);
  if(!textOnly)speak(out,null,code||undefined);
 }catch(e){
  add('jarvis','Fallo en mis sistemas: '+e.message);
 }
 hideTyping();busy=false;
 if(textOnly&&!speaking)setState('','Modo escritura');
}
function choose(title,opts,cb){
 const p=$('pick'),l=$('pickl');$('pickt').textContent=title;l.innerHTML='';
 opts.forEach(o=>{const b=document.createElement('button');b.className='lnk';b.textContent=o.t;b.onclick=()=>{p.style.display='none';cb(o.v)};l.appendChild(b)});
 p.style.display='block';
}
$('pclose2').onclick=()=>{$('pick').style.display='none'};
$('trb').onclick=()=>{
 if(store.get('tr')){store.set('tr','');paintTr();add('jarvis','Modo traductor desactivado, '+title()+'.');return}
 choose('Traducir a...',Object.keys(TRN).map(k=>({t:TRN[k],v:k})),v=>{store.set('tr',v);paintTr();add('jarvis','Modo traductor activado hacia '+TRN[v]+'. Hable y lo traduzco; si habla en '+TRN[v]+', lo paso a español.')});
};
$('sumb').onclick=()=>{
 paused=false;viaVoice=true;textOnly=false;awake=true;
 add('user','☀️ Resumen del día');ask('Buenos días Jarvis, dame mi resumen del día.');
};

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
$('camb').onclick=()=>{photoIntent=null;$('cam').click()};
$('galb').onclick=()=>{photoIntent=null;$('gal').click()};
$('trcam').onclick=()=>{photoIntent={type:'translate',target:'español'};$('cam').click()};
$('idb').onclick=()=>{photoIntent={type:'identify'};$('cam').click()};
function quick(label,text){paused=false;viaVoice=true;textOnly=false;awake=true;add('user',label);ask(text)}
$('sysb').onclick=()=>quick('🛰 Estado de sistemas','Jarvis, estado de sistemas.');
$('newsb').onclick=()=>quick('📰 Noticias de hoy','Dame las noticias principales de hoy.');
$('dclose').onclick=closeDiag;
$('lbx').onclick=()=>{$('lb').style.display='none';$('lbimg').removeAttribute('src')};
$('lb').onclick=e=>{if(e.target===$('lb'))$('lbx').onclick()};
$('musb').onclick=()=>$('fil').click();
$('cam').onchange=$('gal').onchange=async e=>{
 const f=e.target.files[0];e.target.value='';if(!f)return;
 try{
  const url=await toJpeg(f,1024);
  const typed=txt.value.trim();txt.value='';
  let t=typed||'Describe lo que ves y ayúdame con ello.',shown=typed||'📷',label=null;
  if(photoIntent){
   const pi=photoIntent;photoIntent=null;
   if(pi.type==='translate'){
    t='Traduce al '+pi.target+' todo el texto que aparece en la imagen. Indica primero de qué idioma es y luego la traducción, respetando el orden (por ejemplo, de un menú o un cartel). Si no hay texto legible, dilo.'+(typed?' Indicación del usuario: '+typed:'');
    shown='🈯 Traducir foto';label='Traducir foto';
   }else{
    t='Identifica lo que aparece en la imagen (planta, animal, producto, objeto, monumento, lugar...). Dime qué es, tu grado de certeza y datos útiles. No identifiques a personas por su rostro. Si es una planta, hongo o animal, advierte que no debe consumirse ni tocarse basándose solo en esta identificación.'+(typed?' Indicación del usuario: '+typed:'');
    shown='🔍 Identificar';label='Identificar foto';
   }
  }
  const d=document.createElement('div');d.className='msg user';
  const im=new Image();im.src=url;im.className='pic';d.appendChild(im);
  d.appendChild(document.createTextNode(shown));
  log.appendChild(d);log.scrollTop=log.scrollHeight;
  awake=true;ask(t,url.split(',')[1],label);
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
 ['compras','tareas'].forEach(k=>{
  const h=document.createElement('h3');h.textContent=k.toUpperCase();p.appendChild(h);
  if(!lists[k].length){const e=document.createElement('p');e.textContent='Nada por ahora.';p.appendChild(e);return}
  lists[k].forEach((it,i)=>{
   const r=document.createElement('div');r.className='row';
   const lab=document.createElement('label');lab.style.cssText='display:flex;gap:10px;align-items:center;flex:1';
   const cb=document.createElement('input');cb.type='checkbox';cb.checked=!!it.d;
   cb.onchange=()=>{it.d=cb.checked;SV('lists',lists);renderPanel()};
   const s=document.createElement('span');s.textContent=it.t;s.style.textDecoration=it.d?'line-through':'none';s.style.opacity=it.d?'.55':'1';
   lab.append(cb,s);
   const b=document.createElement('button');b.textContent='✕';b.setAttribute('aria-label','Borrar');
   b.onclick=()=>{lists[k].splice(i,1);SV('lists',lists);renderPanel()};
   r.append(lab,b);p.appendChild(r);
  });
 });
 sec('CONTACTOS',Object.keys(contacts).map(k=>contacts[k].n+' · +'+contacts[k].p),i=>{delete contacts[Object.keys(contacts)[i]];SV('contacts',contacts)});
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

function tickClock(){
 const d=new Date(),h=d.getHours(),m=d.getMinutes();
 $('clk').textContent=(h<10?'0':'')+h+':'+(m<10?'0':'')+m;
 $('per').textContent=h>=5&&h<12?'MAÑANA':h>=12&&h<14?'MEDIODÍA':h>=14&&h<20?'TARDE':'NOCHE';
 try{$('dte').textContent=d.toLocaleDateString(lang,{weekday:'long',day:'numeric',month:'long'})}catch(e){}
}
let lastChips='';
function paintChips(){
 const c=[];
 const wx=J('wx',null);if(wx&&Date.now()-wx.ts<10800000)c.push(wx.txt);
 const pend=lists.compras.filter(x=>!x.d).length+lists.tareas.filter(x=>!x.d).length;
 if(pend)c.push(pend+(pend===1?' pendiente':' pendientes'));
 if(timers.length){
  const t=timers.slice().sort((x,y)=>x.end-y.end)[0];
  const s=Math.max(0,Math.round((t.end-Date.now())/1000));
  c.push('⏱ '+String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0'));
 }
 const key=c.join('|');if(key===lastChips)return;lastChips=key;
 const box=$('chips');box.innerHTML='';
 c.forEach(t=>{const s=document.createElement('span');s.className='cp';s.textContent=t;box.appendChild(s)});
}
speechSynthesis.onvoiceschanged=()=>{};
paintMode();paintTr();tickClock();paintChips();setInterval(tickClock,15000);setInterval(paintChips,1000);
history.slice(-8).forEach(h=>add(h.role==='assistant'?'jarvis':'user',h.content));
armTimers();
if(!store.get('key'))setTimeout(()=>{$('gear').click()},500);
