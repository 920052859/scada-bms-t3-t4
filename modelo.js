(function(root){
'use strict';
const TOL=1e-9; // tolerancia de 100 % acumulado; idéntica a TOLERANCIA_100 de AppsScript/Code.gs
function real(acts,rows){if(!rows.length)return null;const sums={};for(const r of rows){if(!acts.some(a=>a.key===r.act)||!Number.isFinite(r.delta)||r.delta<0)throw Error('Actividad o incremento inválido');sums[r.act]=(sums[r.act]||0)+r.delta;if(sums[r.act]>100+TOL)throw Error('La actividad supera 100 % acumulado');}return acts.reduce((n,a)=>n+a.peso*(sums[a.key]||0),0);}
function cert(rows){const values=[];for(const r of rows){if(r.state==='na')continue;if(r.state==='observado'&&!String(r.note||'').trim())throw Error('Registra el comentario');if(!['ok','observado','pendiente'].includes(r.state))throw Error('Estado inválido');values.push({ok:100,observado:95,pendiente:0}[r.state]);}return values.length?values.reduce((a,b)=>a+b,0)/values.length:null;}
function day(windows,date){if(!windows.length)return 'Sin línea base';if(windows.some(w=>date>=w.from&&date<=w.to))return 'En ventana';if(windows.every(w=>date<w.from))return 'Antes del inicio';if(windows.every(w=>date>w.to))return 'Después del fin';return 'Entre ventanas';}
// Avance de un tramo: cada frente aporta el mismo peso; dentro del frente rigen los pesos del Excel.
// Un frente sin registros aporta 0 % y se reporta aparte mediante withData.
function tramoProgress(fronts,rows){if(!fronts.length)return {percent:0,withData:0,total:0};let sum=0,withData=0;for(const f of fronts){const mine=rows.filter(r=>r.front===f.id);const value=real(f.acts,mine);if(value!==null){sum+=value;withData++;}}return {percent:sum/fronts.length,withData,total:fronts.length};}
const api={real,cert,day,tramoProgress,TOL};if(typeof module!=='undefined')module.exports=api;else root.SCADAModel=api;
})(globalThis);
