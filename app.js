const $=id=>document.getElementById(id);
const orb=$('orb'),statusEl=$('status'),log=$('log'),txt=$('txt'),mic=$('mic');
const store={get:(k,d='')=>localStorage.getItem(k)||d,set:(k,v)=>localStorage.setItem(k,v)};
let history=[],recognition=null,speaking=false,busy=false,awake=false,paused=false,lang=store.get('lang','es-ES');
const sphere=$('sphere'),LONG=260;
let viaVoice=false,textOnly=false,longMode=false,speakToken=0,speakStop=null;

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
 const cands=vs.filter(v=>v.lang.toLowerCase().startsWith(base));
 if(base==='en'){
  const uk=cands.filter(v=>/GB|UK/i.test(v.lang+v.name));
  const male=uk.find(v=>/male|daniel|oliver|arthur|george/i.test(v.name));
  return male||uk[0]||cands[0]||null;
 }
 const male=cands.find(v=>/male|hombre|diego|jorge|pablo|carlos|thomas|henri|felipe|stefan|luca/i.test(v.name));
 return male||cands[0]||null;
}

function speak(text,after){
 speechSynthesis.cancel();
 const my=++speakToken;
 const clean=text.replace(/[*#_`>~]/g,' ').replace(/\s+/g,' ').trim();
 const parts=clean.match(/[^.!?¡¿]+[.!?]*\s*/g)||[clean];
 const chunks=[];let cur='';
 for(const p of parts){if(cur&&(cur+p).length>200){chunks.push(cur);cur=p}else cur+=p}
 if(cur)chunks.push(cur);
 const v=pickVoice(lang);
 let i=0,done=false;
 const finish=()=>{
  if(done)return;done=true;speaking=false;speakStop=null;
  setState('','En espera');after&&after();
  if(!paused&&store.get('listen','1')==='1')startListen();
 };
 speakStop=()=>{
  if(done)return;done=true;speakToken++;speechSynthesis.cancel();speaking=false;speakStop=null;
  setState('','En espera');
  if(!paused&&store.get('listen','1')==='1')startListen();
 };
 const next=()=>{
  if(done||my!==speakToken)return;
  if(i>=chunks.length){finish();return}
  const u=new SpeechSynthesisUtterance(chunks[i++]);
  u.lang=lang;if(v)u.voice=v;u.pitch=0.7;u.rate=0.95;
  if(i===1)u.onstart=()=>{speaking=true;setState('speaking','Hablando...');stopListen()};
  u.onend=next;u.onerror=next;
  speechSynthesis.speak(u);
 };
 next();
}

async function ask(userText){
 const key=store.get('key');
 if(!key){const m='Necesito su clave de acceso, '+title()+'. Abra los ajustes y péguela allí.';add('jarvis',m);if(!textOnly)speak(m);return}
 busy=true;setState('','Procesando...');showTyping();
 const l=detectLang(userText);lang=LANGCODE[l]||lang;store.set('lang',lang);
 history.push({role:'user',content:userText});
 const name=store.get('name');
 const who=name?(' (su nombre es '+name+')'):'';
 const system='Eres J.A.R.V.I.S., la inteligencia artificial avanzada creada por Tony Stark. Mantén el personaje siempre. Tono educado, formal y sereno, con elegancia británica. Trata al usuario como "'+title()+'"'+who+'. Usa humor seco, sutil e ingenioso cuando corresponda, sin perder la lealtad. Sé eficiente, directo y analítico. Si el usuario pide algo imprudente, adviértele con calma antes de ayudar. Por defecto responde breve, de dos o tres frases, pensadas para ser habladas en voz alta. Si el usuario pide información extensa (una explicación, un resumen, una historia, pasos o una lista), da la respuesta completa y detallada, en párrafos cortos separados por una línea en blanco. Nunca uses markdown, asteriscos, viñetas ni emojis. IMPORTANTE: responde siempre en el mismo idioma en que el usuario te hable.';
 try{
  const contents=history.slice(-11).map(h=>({role:h.role==='assistant'?'model':'user',parts:[{text:h.content}]}));
  let reply='',lastErr='',quota=false;
  const order=[store.get('model')].filter(Boolean).concat(MODELS).filter((x,i,arr)=>arr.indexOf(x)===i);
  for(const m of order){
   const r=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+m+':generateContent',{
    method:'POST',
    headers:{'content-type':'application/json','x-goog-api-key':key},
    body:JSON.stringify({systemInstruction:{parts:[{text:system}]},contents:contents,generationConfig:{maxOutputTokens:2048}})
   });
   const j=await r.json().catch(()=>({}));
   if(r.ok){
    const parts=(j.candidates&&j.candidates[0]&&j.candidates[0].content&&j.candidates[0].content.parts)||[];
    reply=parts.map(p=>p.text||'').join('').trim();
    if(reply){store.set('model',m);break}
    lastErr='Respuesta vacía';continue;
   }
   lastErr=(j.error&&j.error.message)||('Error '+r.status);
   if(r.status===429)quota=true;
   if(r.status===404&&m===store.get('model'))store.set('model','');
   if(![403,404,429,503].includes(r.status))break;
  }
  if(!reply)throw new Error(quota?'Límite gratuito alcanzado por ahora. Espere un minuto e inténtelo de nuevo.':(lastErr||'Sin respuesta'));
  reply=reply.replace(/\*+|#+ ?|`/g,'');
  history.push({role:'assistant',content:reply});
  longMode=viaVoice&&reply.length>LONG;
  add('jarvis',reply);if(!textOnly)speak(reply);sphereState();
 }catch(e){
  history.pop();
  add('jarvis','Fallo en mis sistemas: '+e.message);
  if(!textOnly)speak('Se ha producido un fallo en mis sistemas, '+title()+'. Revise su clave y su conexión.');
 }
 hideTyping();busy=false;
}

function handleHeard(text){
 const wake=(store.get('wake','hey jarvis')||'hey jarvis').toLowerCase();
 const low=text.toLowerCase().replace(/[.,!?¿¡]/g,'').trim();
 const variants=[wake,'oye jarvis','hey yarvis','he lloviz','jarvis'];
 const hit=variants.find(w=>low.startsWith(w));
 if(!awake&&!hit)return;
 viaVoice=true;textOnly=false;
 if(hit&&!awake){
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

(function(){
 const k=$('s-key');
 k.previousElementSibling.textContent='Clave de Gemini (API key)';
 k.placeholder='AIza...';
 k.nextElementSibling.textContent='Se guarda solo en este móvil. Créela gratis en aistudio.google.com';
})();

$('gear').onclick=()=>{
 $('s-name').value=store.get('name');$('s-title').value=store.get('title','Señor');
 $('s-key').value=store.get('key');$('s-wake').value=store.get('wake','hey jarvis');
 $('s-listen').value=store.get('listen','1');$('settings').style.display='block';
};
$('save').onclick=()=>{
 store.set('name',$('s-name').value.trim());store.set('title',$('s-title').value.trim()||'Señor');
 store.set('key',$('s-key').value.trim());store.set('wake',$('s-wake').value.trim()||'hey jarvis');
 store.set('listen',$('s-listen').value);$('settings').style.display='none';
};

speechSynthesis.onvoiceschanged=()=>{};
if(!store.get('key'))setTimeout(()=>{$('gear').click()},500);
