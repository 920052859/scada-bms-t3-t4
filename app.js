'use strict';
const {fronts,catalog}=window.SCADADATA,M=window.SCADAModel,API=window.SCADAAPI,CFG=window.SCADA_CONFIG||{},$=id=>document.getElementById(id),store='scada-bms-1b-local-v1';
const T3_IDS=Object.freeze(['PV11','E12','PV12','E13','PV13','E14','PV14','E15','PV15','E16','PV16','E17']);
const T4_IDS=Object.freeze(['PV17','E18','PV18','E19','PV19']);
const crewLocalStore='scada-bms-crew-v1',EDITOR_SESSION='scada-bms-editor-v1',EDITOR_USER='Incon',EDITOR_PASSWORD='admin123';
const blank=()=>({plans:[],confirms:[],protocols:[]});
// local = lo guardado en ESTE navegador; state = lo que se muestra (local, o el estado compartido si hay conexión).
let local=blank(), state=local, active=fronts[0], readable=true, corrupt=false, mode='local', client=null, busy=false, reads=0, session=null;
const pending=new Map(); // fingerprint -> request_id de operaciones con resultado ambiguo (una entrada por operación)
try{session=window.sessionStorage;}catch{session=null;}
// Forma y reglas de dominio de cada registro guardado: si algo no encaja, el conjunto entero se descarta (nunca se muestra a medias).
const L=API.LIMITS, FRONT_BY_ID=new Map(fronts.map(f=>[f.id,f])), FRONT_IDS=new Set(FRONT_BY_ID.keys()), STATES=['ok','observado','pendiente','na'];
const isStr=v=>typeof v==='string', isNum=v=>typeof v==='number'&&Number.isFinite(v), isDay=v=>API.validDate(v), filled=v=>isStr(v)&&v.trim()!=='';
// Actividad válida para el frente: existe en su tipo y, si es cierre documental, solo en PV18/E19 (misma regla que el formulario y el servidor).
const actOk=r=>{const f=FRONT_BY_ID.get(r.front);return !!f&&isStr(r.act)&&f.acts.some(a=>a.key===r.act&&(!a.close||API.CLOSE_FRONTS.includes(f.id)));};
const SHAPE={
 plans:r=>filled(r.id)&&actOk(r)&&['1','2'].includes(r.crew)&&isNum(r.goal)&&r.goal>0&&filled(r.unit)&&r.unit.length<=L.unidad&&FRONT_IDS.has(r.front)&&isDay(r.date),
 confirms:r=>isStr(r.planId)&&FRONT_IDS.has(r.front)&&isDay(r.date)&&actOk(r)&&isNum(r.qty)&&r.qty>=0&&isNum(r.delta)&&r.delta>=0&&r.delta<=100&&(r.qty>0||r.delta===0)&&isStr(r.who)&&r.who.length<=L.responsable&&isStr(r.note)&&r.note.length<=L.comentario&&isStr(r.at),
 protocols:r=>FRONT_IDS.has(r.front)&&isDay(r.date)&&catalog.some(c=>c.code===r.code)&&filled(r.tag)&&r.tag.length<=L.tag&&STATES.includes(r.state)&&isStr(r.note)&&r.note.length<=L.comentario&&(r.state!=='observado'||filled(r.note))&&isStr(r.at)
};
// Acumulado por frente+actividad <= 100 con la misma tolerancia que el servidor (M.TOL).
const withinCap=rows=>{const sums=new Map();for(const r of rows){const k=JSON.stringify([r.front,r.act]),s=(sums.get(k)||0)+r.delta;if(s>100+M.TOL)return false;sums.set(k,s);}return true;};
const validLocal=o=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(SHAPE).every(k=>Array.isArray(o[k])&&o[k].every(r=>!!r&&typeof r==='object'&&SHAPE[k](r)))&&withinCap(o.confirms);
try{
 const raw=localStorage.getItem(store);
 if(raw){let parsed=null;try{parsed=JSON.parse(raw);}catch{parsed=null;}if(validLocal(parsed))local=parsed;else{corrupt=true;readable=false;}}
}catch{readable=false;}
state=local;
const id=()=>globalThis.crypto?.randomUUID?.()||`${Date.now()}-${Math.random().toString(36).slice(2)}`;
const fmt=n=>n===null?'Sin datos':`${new Intl.NumberFormat('es-PE',{maximumFractionDigits:2}).format(n)} %`;
const limadate=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Lima',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
$('fecha').value=['year','month','day'].map(t=>limadate.find(p=>p.type===t).value).join('-');
const date=()=> $('fecha').value;
const at=()=>new Date().toISOString();
// Mismos límites que el servidor (Code.gs): se rechaza, nunca se trunca. maxlength del HTML no basta (se evita con valores asignados por programa).
const limited=(text,label,max)=>{if(text.length>max)throw Error(`${label} supera ${max} caracteres.`);return text;};
const node=(tag,txt,klass)=>{const x=document.createElement(tag);if(txt!==undefined)x.textContent=txt;if(klass)x.className=klass;return x;};
function note(s,ok=false){$('msg').textContent=s;$('msg').className=ok?'notice ok':'notice';}
function save(next){if(!readable)throw Error(corrupt?'Datos locales dañados: no se guardó nada para no sobrescribirlos.':'Almacenamiento inaccesible. No se guardaron cambios.');try{localStorage.setItem(store,JSON.stringify(next));}catch{throw Error('El navegador no pudo guardar. No se aplicaron cambios.');}local=next;state=next;}
const localCount=()=>local.plans.length+local.confirms.length+local.protocols.length;
const LABEL={connecting:'CONECTANDO · consultando el servidor…',connected:'CONECTADO · datos compartidos',local:'MODO LOCAL · solo este dispositivo'};
function setMode(m,why){mode=m;let t=LABEL[m];if(m==='error')t=`ERROR · ${why||'sin conexión con el servidor'} · respaldo local: solo este dispositivo, sin sincronizar`;if(m==='connected'&&localCount())t+=` · este dispositivo conserva ${localCount()} registros locales que no se sincronizan`;$('conexion').dataset.modo=m;$('conexion').textContent=t;$('reconectar').hidden=m!=='error';}
function useLocal(m,why){client=null;reads++;state=local;setMode(m,why);render();}

const activity=(f,k)=>f.acts.find(a=>a.key===k)?.label||k;
const status={ok:'Aprobado · 100 %',observado:'Aprobado con comentarios · 95 %',pendiente:'Pendiente · 0 %',na:'No aplica'};
const statusChip=s=>node('span',status[s]||s,`status-chip status-${s}`);
function table(where,headers,rows,empty){const host=$(where);host.replaceChildren();if(!rows.length){host.append(node('p',empty,'muted'));return;}const t=node('table'),head=node('thead'),hr=node('tr');for(const h of headers){const cell=node('th',h);cell.scope='col';hr.append(cell);}head.append(hr);t.append(head);const body=node('tbody');for(const r of rows){const tr=node('tr');for(const v of r){const cell=node('td');if(v&&typeof v==='object'&&v.nodeType)cell.append(v);else cell.textContent=String(v);tr.append(cell);}body.append(tr);}t.append(body);host.append(t);}
function options(where,entries,empty){const s=$(where),old=s.value;s.replaceChildren(new Option(empty,''));for(const [key,label] of entries)s.add(new Option(label,key));if(entries.some(r=>r[0]===old))s.value=old;}
function crewData(){try{const parsed=JSON.parse(localStorage.getItem(crewLocalStore)||'{}');return parsed&&typeof parsed==='object'&&!Array.isArray(parsed)?parsed:{};}catch{return {};}}
function crewFor(day,crew){const r=crewData()[day]?.[crew];return r&&typeof r==='object'?r:{active:false,people:0,progress:0};}
function renderCrewChecklist(){const day=date(),forms=document.querySelectorAll('#crewChecklist form[data-crew]');for(const form of forms){const r=crewFor(day,form.dataset.crew);form.elements.active.checked=!!r.active;form.elements.people.value=r.people||'';form.elements.progress.value=r.progress||'';}}
function saveCrewChecklist(form){if(!API.validDate(date()))throw Error('Selecciona una fecha válida.');const people=Number(form.elements.people.value||0),progress=Number(form.elements.progress.value||0);if(!Number.isInteger(people)||people<0||people>99)throw Error('El número de personas debe ser un entero entre 0 y 99.');if(!Number.isFinite(progress)||progress<0||progress>100)throw Error('El avance diario debe estar entre 0 y 100 %.');const all=crewData(),day=date(),crew=form.dataset.crew;all[day]??={};all[day][crew]={active:form.elements.active.checked,people,progress};localStorage.setItem(crewLocalStore,JSON.stringify(all));}
const tramoFronts=ids=>ids.map(x=>FRONT_BY_ID.get(x));
function setKpi(prefix,result){$(prefix+'Kpi').textContent=fmt(result.percent);$(prefix+'Bar').style.width=`${Math.max(0,Math.min(100,result.percent))}%`;$(prefix+'Info').textContent=`${result.withData} de ${result.total} frentes con registros`;}
function renderTramos(d){const rows=state.confirms.filter(r=>r.date<=d),t3=M.tramoProgress(tramoFronts(T3_IDS),rows),t4=M.tramoProgress(tramoFronts(T4_IDS),rows),total=M.tramoProgress(fronts,rows);setKpi('tramo3',t3);setKpi('tramo4',t4);setKpi('tramoTotal',total);}
function render(){
 const d=date(), today=state.plans.filter(r=>r.date===d), close=new Map(state.confirms.map(r=>[r.planId,r]));
 renderTramos(d);renderCrewChecklist();
 $('linea').replaceChildren();for(const f of fronts){const tramo=T4_IDS.includes(f.id)?' tramo4':'';const b=node('button',`${f.pv?'◇':'○'} ${f.id}`,`stop${f.pv?' pv':''}${tramo}`);b.type='button';b.dataset.front=f.id;b.dataset.tramo=T3_IDS.includes(f.id)?'3':'4';b.setAttribute('aria-pressed',String(f.id===active.id));b.title=`Tramo ${b.dataset.tramo} · ${f.pv?'Pozo (posición aproximada)':f.name}`;const crews=[...new Set(today.filter(p=>p.front===f.id).map(p=>`C${p.crew}`))];b.append(node('span',crews.join(' · '),'badge'));b.addEventListener('click',()=>{active=f;render();$('linea').querySelector(`[data-front="${f.id}"]`).focus();});$('linea').append(b);}
 $('crew').replaceChildren();for(const c of ['1','2']){const box=node('div',undefined,'slot');box.append(node('h3',`C${c} · Cuadrilla ${c}`,`crew${c}`));const rows=today.filter(x=>x.crew===c),meta=crewFor(d,c);const field=meta.active?`${meta.people} personas · ${fmt(meta.progress)} diario`:'Checklist sin marcar';box.append(node('p',rows.length?`${[...new Set(rows.map(r=>r.front))].join(' · ')} | ${rows.filter(r=>close.has(r.id)).length}/${rows.length} liberaciones confirmadas`:'Sin liberaciones programadas.'));box.append(node('small',field));$('crew').append(box);}
 const f=active;
 $('frente').textContent=f.pv?`${f.id} · Pozo de ventilación`:`${f.id} · ${f.name}`;
 $('planKpi').textContent=d?M.day([{from:f.from_,to:f.to}],d):'Selecciona fecha';$('window').textContent=`${f.from_} → ${f.to} · WBS ${f.wbs}`;
 const closed=state.confirms.filter(r=>r.front===f.id&&r.date<=d);
 $('realKpi').textContent=fmt(M.real(f.acts,closed));
 const history=state.protocols.filter(r=>r.front===f.id&&r.date<=d).sort((a,b)=>a.date.localeCompare(b.date)||a.at.localeCompare(b.at));
 const last=new Map();for(const r of history)last.set(JSON.stringify([r.code,r.tag.toUpperCase()]),r);
 const current=[...last.values()];$('certKpi').textContent=fmt(M.cert(current));$('certInfo').textContent='Solo instancias registradas; cobertura pendiente de verificar.';
 const allowed=a=>!a.close||['PV18','E19'].includes(f.id);
 options('act',f.acts.filter(allowed).map(a=>[a.key,`${fmt(a.peso*100)} · ${a.label}`]),'Selecciona una actividad');
 table('pesos',['Actividad','Peso Excel','Aplicabilidad'],f.acts.map(a=>[a.label,fmt(a.peso*100),allowed(a)?'Disponible':'Por confirmar; bloqueada sin cambiar pesos']),'Sin actividades');
 const plans=today.filter(p=>p.front===f.id);
 options('planId',plans.filter(p=>!close.has(p.id)).map(p=>[p.id,`C${p.crew} · ${activity(f,p.act)} · ${p.goal} ${p.unit}`]),'Selecciona un plan pendiente');$('confirmButton').disabled=!plans.some(p=>!close.has(p.id));
 table('diario',['Cuadrilla','Actividad','Meta','Confirmación'],plans.map(p=>{const r=close.get(p.id);return [`C${p.crew}`,activity(f,p.act),`${p.goal} ${p.unit}`,r?`${r.qty} ${p.unit} · +${r.delta} pp · ${r.who}`:'Sin reporte'];}),'Sin plan cargado para este frente y fecha.');
 table('protocolos',['Código','TAG','Estado','Comentario'],current.map(r=>[r.code,r.tag,statusChip(r.state),r.note||'—']),'Sin registros documentales para este frente.');
 table('historia',['Fecha','Código','TAG','Estado','Comentario'],history.map(r=>[r.date,r.code,r.tag,statusChip(r.state),r.note||'—']),'Sin historial.');
}
const RETRY=['RED','TIMEOUT','HTTP','NO_JSON']; // resultado ambiguo: el servidor pudo haber guardado
async function refresh(){
 if(mode!=='connected'||!client||!API.validDate(date()))return;
 const n=++reads;
 try{const body=await client.state(date());if(n!==reads||mode!=='connected')return;state=API.mapState(body);render();}
 catch(e){if(n===reads)useLocal('error',e.message);}
}
// sent = fecha de trabajo capturada al enviar; la verificación usa siempre esa fecha aunque el selector cambie durante el POST.
async function commit(form,op,sent){
 busy=true;note('Guardando en el servidor…');
 // El cliente del POST se captura una vez: refresh() puede dejar el global en null mientras el POST sigue en curso.
 const cli=client;
 // Mismo formulario tras un error ambiguo => mismo request_id (aunque se hayan intercalado otras operaciones); cualquier cambio => operación nueva.
 const rid=pending.get(op.fp)||API.newRequestId();
 pending.set(op.fp,rid);
 let res;
 try{res=await op.remote(cli,rid);}
 catch(e){
  busy=false;
  if(!RETRY.includes(e.code))pending.delete(op.fp);
  if(e.code==='CLAVE_INVALIDA')note('Clave operativa inválida. No se guardó nada; se te pedirá de nuevo.');
  else if(RETRY.includes(e.code)){note(`No se pudo confirmar el guardado (${e.message}). El servidor pudo haberlo guardado: si repites el envío sin cambiar el formulario no se duplicará; si cambias algo, se tratará como un registro nuevo.`);refresh();}
  else note(e.message);
  return;
 }
 pending.delete(op.fp);
 try{
  const body=await cli.state(sent),shared=API.mapState(body);
  const id=res.registro&&res.registro.id,seen=!!id&&shared[op.kind].some(r=>r.id===id);
  form.reset();
  // Si la conexión cambió durante el POST (p. ej. refresh() la dejó en error), no se pisa lo que se muestra con datos compartidos.
  if(client===cli&&mode==='connected'){state=shared;reads++;}
  render();
  if(seen)note('Guardado en el servidor y verificado por lectura posterior.',true);
  else note('El servidor confirmó el guardado, pero la lectura posterior no lo muestra. Recarga y verifica antes de continuar.');
  if(date()!==sent)refresh();
 }catch(e){note(`Guardado en el servidor, pero no se pudo releer para verificar (${e.message}).`);useLocal('error',e.message);}
 finally{busy=false;}
}
function handler(name,build){$(name).addEventListener('submit',e=>{e.preventDefault();const form=e.currentTarget;try{
 const sent=date();
 if(!API.validDate(sent))throw Error('Fecha de trabajo inválida: selecciona una fecha real (AAAA-MM-DD).');
 if(busy)throw Error('Hay un guardado en curso. Espera a que termine.');
 if(mode==='connecting')throw Error('Conectando con el servidor: espera a que el indicador cambie antes de guardar.');
 const op=build(Object.fromEntries(new FormData(form)));
 if(mode==='connected'){commit(form,op,sent);return;}
 op.local();form.reset();render();note('Guardado en este navegador · solo este dispositivo; no se envió al servidor.',true);
}catch(err){note(err.message);}});}
handler('planForm',v=>{const goal=Number(v.goal);if(!v.unit.trim()||!Number.isFinite(goal)||goal<=0||!active.acts.some(a=>a.key===v.act&&(!a.close||['PV18','E19'].includes(active.id))))throw Error('Completa actividad, unidad y meta.');const r={act:v.act,crew:v.crew,goal,unit:limited(v.unit.trim(),'La unidad',L.unidad),front:active.id,date:date()};return {kind:'plans',fp:JSON.stringify(['plans',r]),local:()=>save({...state,plans:[...state.plans,{id:id(),...r}]}),remote:(c,rid)=>c.createPlan({...r,requestId:rid})};});
handler('confirmForm',v=>{const p=state.plans.find(r=>r.id===v.planId&&r.front===active.id&&r.date===date());if(!p||state.confirms.some(r=>r.planId===p.id)||!v.who.trim())throw Error('Selecciona una asignación pendiente y registra al responsable.');const qty=Number(v.qty),delta=Number(v.delta);if(!Number.isFinite(qty)||qty<0||!Number.isFinite(delta)||delta<0||delta>100||(qty===0&&delta>0))throw Error('Revisa la cantidad ejecutada y el incremento.');const r={planId:p.id,front:p.front,date:p.date,act:p.act,qty,delta,who:limited(v.who.trim(),'El responsable',L.responsable),note:limited(v.note.trim(),'El comentario',L.comentario),at:at()};M.real(active.acts,[...state.confirms.filter(x=>x.front===p.front),r]);return {kind:'confirms',fp:JSON.stringify(['confirms',p.id,qty,delta,r.who,r.note]),local:()=>save({...state,confirms:[...state.confirms,r]}),remote:(c,rid)=>c.confirmPlan({...r,requestId:rid})};});
handler('protocolForm',v=>{const r={...v,tag:v.tag.trim(),note:v.note.trim(),front:active.id,date:date(),at:at()};if(!r.tag||!catalog.some(c=>c.code===r.code))throw Error('Selecciona el protocolo y registra el TAG o la instancia.');limited(r.tag,'El TAG',L.tag);limited(r.note,'El comentario',L.comentario);M.cert([r]);return {kind:'protocols',fp:JSON.stringify(['protocols',r.front,r.date,r.code,r.tag,r.state,r.note]),local:()=>save({...state,protocols:[...state.protocols,r]}),remote:(c,rid)=>c.saveProtocol({...r,requestId:rid})};});
function updateEditorUI(){const unlocked=session?.getItem(EDITOR_SESSION)==='1';$('editorPanel').hidden=!unlocked;$('loginForm').hidden=unlocked;$('loginMsg').textContent=unlocked?'Modo edición habilitado en esta pestaña.':'La página pública permanece en modo consulta hasta iniciar sesión.';$('loginMsg').className=unlocked?'notice ok':'notice login-note';}
$('loginForm').addEventListener('submit',e=>{e.preventDefault();const user=$('loginUser').value.trim(),password=$('loginPassword').value;if(user===EDITOR_USER&&password===EDITOR_PASSWORD){session?.setItem(EDITOR_SESSION,'1');$('loginPassword').value='';updateEditorUI();$('editorPanel').scrollIntoView({behavior:'smooth',block:'start'});}else{$('loginMsg').textContent='Usuario o contraseña incorrectos.';$('loginMsg').className='notice';}});
$('logoutEditor').addEventListener('click',()=>{session?.removeItem(EDITOR_SESSION);updateEditorUI();$('accessSection').scrollIntoView({behavior:'smooth',block:'start'});});
for(const form of document.querySelectorAll('#crewChecklist form[data-crew]'))form.addEventListener('submit',e=>{e.preventDefault();try{saveCrewChecklist(form);render();note(`Checklist C${form.dataset.crew} guardado solo en este navegador.`,true);}catch(err){note(err.message);}});
$('fecha').addEventListener('change',()=>{render();refresh();});
options('code',catalog.map(c=>[c.code,`${c.code} · ${c.label}`]),'Selecciona un protocolo');
$('backup').addEventListener('click',()=>{const u=URL.createObjectURL(new Blob([JSON.stringify(state,null,2)],{type:'application/json'})),a=node('a');a.href=u;a.download=`scada-bms-respaldo-${mode==='connected'?'compartido':'local'}-${date()||'sin-fecha'}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);});
async function start(){
 const url=String(CFG.APPS_SCRIPT_URL||'').trim();
 if(!url){useLocal('local');return;}
 client=null;reads++;state=blank();setMode('connecting');render();
 const r=await API.connect({url,local:{fronts,catalog},storage:session,timeoutMs:CFG.TIMEOUT_MS,ask:m=>window.prompt(m)});
 if(r.mode!=='connected'){useLocal(r.mode==='local'?'local':'error',r.message);return;}
 client=r.client;setMode('connected');await refresh();
}
$('reconectar').addEventListener('click',()=>{start().catch(e=>useLocal('error',e.message));});
updateEditorUI();render();if(!readable)note(corrupt?'Datos locales dañados o con formato inválido: no se muestran y no se puede guardar en este navegador hasta que se revise o se borre el almacenamiento local.':'Almacenamiento inaccesible. No se pueden registrar cambios.');
start().catch(e=>useLocal('error',e.message));
