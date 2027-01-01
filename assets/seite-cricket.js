// SPDX-License-Identifier: AGPL-3.0-or-later

"use strict";
// Back to the selection: parent category (/checkout/random → /checkout), locally (start menu) the matching file
const AUSWAHL=(()=>{ const KAT={'random':'checkout','121':'checkout','61':'checkout','bobs27':'checkout','doppelrunde':'checkout','leiter170':'checkout','100darts':'scoring','t20':'scoring','halveit':'scoring','killer':'party','cricket':'party','atc':'party','shanghai':'party','baseball':'party'};
  const name=(location.pathname.split('/').pop()||'').replace(/\.html$/,''), k=KAT[name];
  return location.protocol==='file:'?(k?k+'.html':'index.html'):(k?'/'+k:'/') })();
document.querySelectorAll('a[data-auswahl]').forEach(a=>a.setAttribute('href',AUSWAHL));
// Before the start: hide the playing area until "Spiel starten" is pressed (not in demo views)
if(!new URLSearchParams(location.search).get('demo')) document.documentElement.classList.add('vorstart');
document.addEventListener('DOMContentLoaded',()=>{});
// Calm settings: rebuild the player list only when its content really changes (prevents flicker)
{ const el=document.getElementById('sListe'); if(el){ const d=Object.getOwnPropertyDescriptor(Element.prototype,'innerHTML'); let letzt=null;
  Object.defineProperty(el,'innerHTML',{ configurable:true, get(){ return d.get.call(this) }, set(v){ if(v===letzt) return; letzt=v; d.set.call(this,v) } }) } }
// Locally (start menu, file://) there is no web server: add the .html extension there
if(location.protocol==='file:') document.querySelectorAll('a[href]').forEach(a=>{ const h=a.getAttribute('href'); if(h==='./'||h==='') a.setAttribute('href','index.html'); else if(/^[\w-]+(\?|$)/.test(h)) a.setAttribute('href',h.replace(/^([\w-]+)/,'$1.html')) });
const $=id=>document.getElementById(id);
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// ---------- Board ----------
const ORDER=[20,1,18,4,13,6,10,15,2,17,3,19,7,16,8,11,14,9,12,5];
const R={bi:6.35,bo:15.9,ti:99,to:107,di:162,do:170};
const NS='http://www.w3.org/2000/svg', svg=$('board');
function el(t,a,p){ const e=document.createElementNS(NS,t); for(const k in a) e.setAttribute(k,a[k]); p.appendChild(e); return e }
function pol(r,grad){ const a=(grad-90)*Math.PI/180; return [r*Math.cos(a),r*Math.sin(a)] }
function sektor(p,r1,r2,a1,a2,fill){ const[x1,y1]=pol(r2,a1),[x2,y2]=pol(r2,a2),[x3,y3]=pol(r1,a2),[x4,y4]=pol(r1,a1);
  return el('path',{d:`M${x1} ${y1}A${r2} ${r2} 0 0 1 ${x2} ${y2}L${x3} ${y3}A${r1} ${r1} 0 0 0 ${x4} ${y4}Z`,fill,class:'feldx'},p) }
function baueScheibe(){
  const defs=el('defs',{},svg), gl=el('radialGradient',{id:'glanz',cx:'50%',cy:'38%',r:'62%'},defs);
  el('stop',{offset:'0','stop-color':'#fff','stop-opacity':.08},gl); el('stop',{offset:'1','stop-color':'#0c0d0f','stop-opacity':.22},gl);
  el('circle',{r:220,fill:'#111'},svg); el('circle',{r:220,fill:'none',stroke:'#2a2a2a','stroke-width':2},svg); el('circle',{r:R.do+1.5,fill:'#0a0a0a'},svg);
  ORDER.forEach((n,i)=>{ const a1=i*18-9,a2=a1+18,dunkel=i%2===0, s=dunkel?'#17191d':'#f3f2ee', r=dunkel?'#e3242b':'#0f7a3e';
    sektor(svg,R.bo,R.ti,a1,a2,s); sektor(svg,R.ti,R.to,a1,a2,r); sektor(svg,R.to,R.di,a1,a2,s); sektor(svg,R.di,R.do,a1,a2,r);
    const[x,y]=pol(203,i*18); const t=el('text',{x,y:y+10,'text-anchor':'middle','font-size':28,'font-family':'Barlow Condensed, Arial Narrow, sans-serif',fill:'#fff'},svg); t.textContent=n });
  el('circle',{r:R.bo,fill:'#0f7a3e',class:'feldx'},svg); el('circle',{r:R.bi,fill:'#e3242b',class:'feldx'},svg);
  const dr=el('g',{stroke:'#c4c8cf','stroke-width':.8,fill:'none',opacity:.7,'pointer-events':'none'},svg);
  [R.bi,R.bo,R.ti,R.to,R.di,R.do].forEach(r=>el('circle',{r},dr));
  ORDER.forEach((n,i)=>{ const[x1,y1]=pol(R.bo,i*18-9),[x2,y2]=pol(R.do,i*18-9); el('line',{x1,y1,x2,y2},dr) });
  el('circle',{r:R.do,fill:'url(#glanz)','pointer-events':'none'},svg);
  return el('g',{'pointer-events':'none'},svg);
}
const treffer=baueScheibe();
const zielG=el('g',{'pointer-events':'none'},svg); svg.insertBefore(zielG,treffer);
// Highlight the field of the next checkout dart
function zielfeld(f){ zielG.innerHTML=''; if(!f) return; let d;
  if(f.n===25){ if(f.m===2) return el('circle',{r:R.bi,class:'zielfeld'},zielG); return el('path',{d:`M0 ${-R.bo}A${R.bo} ${R.bo} 0 1 1 0 ${R.bo}A${R.bo} ${R.bo} 0 1 1 0 ${-R.bo}ZM0 ${-R.bi}A${R.bi} ${R.bi} 0 1 0 0 ${R.bi}A${R.bi} ${R.bi} 0 1 0 0 ${-R.bi}Z`,'fill-rule':'evenodd',class:'zielfeld'},zielG) }
  const i=ORDER.indexOf(f.n), a1=i*18-9, a2=a1+18, [r1,r2]=f.m===3?[R.ti,R.to]:f.m===2?[R.di,R.do]:[R.to,R.di];
  const p=sektor(zielG,r1,r2,a1,a2,'#fff'); p.setAttribute('class','zielfeld') }

// Field from board coordinates in mm (y downwards, 20 on top)
function feldAusMm(x,y){ const r=Math.hypot(x,y); if(r>R.do){ let a=Math.atan2(y,x)*180/Math.PI+90; a=(a+9+360)%360; return {n:0,m:0,nah:ORDER[Math.floor(a/18)%20]} }
  if(r<=R.bi) return {n:25,m:2}; if(r<=R.bo) return {n:25,m:1};
  let a=Math.atan2(y,x)*180/Math.PI+90; a=(a+9+360)%360; const n=ORDER[Math.floor(a/18)%20];
  const m=r>=R.di?2:(r>=R.ti&&r<=R.to)?3:1; return {n,m} }
function wert(f){ return f.n*f.m }
function istDoppel(f){ return f.m===2 }
function txt(f){ return f.n===0?'Miss':f.n===25?(f.m===2?'Bull':'25'):(f.m===2?'D':f.m===3?'T':'')+f.n }
// Display as in dartboard apps: beside the 18 = M18
function anzeige(f){ return f.n===0&&f.nah?'M'+f.nah:txt(f) }
function mmAusFeld(f){ if(f.n===0) return f.nah?pol(186,ORDER.indexOf(f.nah)*18+(Math.random()-.5)*8):[0,214]; if(f.n===25) return f.m===2?[0,0]:[0,-11];
  const i=ORDER.indexOf(f.n), r=f.m===3?103:f.m===2?166:(Math.random()<.5?60:135); return pol(r,i*18+(Math.random()-.5)*8) }
svg.addEventListener('click',ev=>{ const pt=svg.createSVGPoint(); pt.x=ev.clientX; pt.y=ev.clientY;
  const p=pt.matrixTransform(svg.getScreenCTM().inverse()); const f=feldAusMm(p.x,p.y); f.x=p.x; f.y=p.y;
  if(korrIdx>=0) korrigieren(korrIdx,f); else{ dart(f) } });

let neuerDart=-1;
function markierungen(){ treffer.innerHTML=''; const sp=G; if(!sp) return;
  sp.aufnahme.forEach((f,i)=>{ if(f.x===undefined){ const[x,y]=mmAusFeld(f); f.x=x; f.y=y } const neu=i===neuerDart; if(f.x==null) return;
    if(neu) el('circle',{cx:f.x,cy:f.y,r:3,class:'welle'},treffer);
    el('circle',{cx:f.x,cy:f.y,r:3,class:'pin'+(neu?' neu':'')},treffer) }) }

let mTimer=null, mTimer2=null;
// Large band across the screen: main band sweeps in, text slams in (look of bust, 180 and checkout: assets/efx.css)
const STREIFEN={ ok:['var(--rot)','var(--weiss)'], nein:['var(--weiss)','var(--schwarz)'], bust:['var(--rot)','var(--schwarz)'], dran:['var(--rot)','var(--gruen)'] };
function meldung(art,titel,text,ms){ const b=$('ergBand'), e=$('erg'), f=STREIFEN[art]||STREIFEN.dran;
  b.className='band '+art; const LG='<span class="b-logo"><img src="assets/OpenDarts-Logo.svg" alt=""></span>';
  b.innerHTML=`${LG}<b>${titel}</b>${LG}${text?`<small>${text}</small>`:''}`;   // nosemgrep: javascript.browser.security.insecure-document-method, javascript.browser.security.insecure-innerhtml, javascript.lang.security.html-in-template-string -- title and text come from translated constants and esc()-escaped names
  if(window.EFX) EFX.band(art,b);
  e.classList.remove('an','raus','haelt','leicht'); void e.offsetWidth; e.classList.add('an'); clearTimeout(mTimer); clearTimeout(mTimer2);
  if(ms===0){ e.classList.add('haelt'); return }
  const dauer=ms||1000; mTimer2=setTimeout(()=>e.classList.add('raus'),Math.max(0,dauer-260)); mTimer=setTimeout(()=>e.classList.remove('an','raus'),dauer) }
function meldungWeg(){ const e=$('erg'); e.classList.remove('leicht'); if(!e.classList.contains('an')) return; clearTimeout(mTimer); clearTimeout(mTimer2); e.classList.add('raus'); mTimer=setTimeout(()=>e.classList.remove('an','raus','haelt'),260) }
function nameWechsel(){ const n=$('pName'), tf=$('tafel'); n.classList.remove('wechsel'); tf.classList.remove('wechsel'); void n.offsetWidth; n.classList.add('wechsel'); tf.classList.add('wechsel') }
// ---------- Sounds and caller ----------
// Caller: community voices (caller.js), selection in the settings dialog
function sage(text){ if(window.CALLER) CALLER.sage(text,pegel()) }
window.CALLER&&CALLER.einbauen();
let AC=null;
function audio(){ try{ if(!AC) AC=new (window.AudioContext||window.webkitAudioContext)(); if(AC.state==='suspended'){ const p=AC.resume(); if(p&&p.catch) p.catch(()=>{}) } }catch(e){} return AC }
// Short "thunk" when a dart lands: dull impact plus short noise
// "Swoosh" on a miss: short noise with falling pitch, like a dart flying past the board
function swoosh(){ if(!pegel()) return; const c=audio(); if(!c) return; const L=pegel();
  try{ const t=c.currentTime, d=.3, b=c.createBuffer(1,Math.ceil(c.sampleRate*d),c.sampleRate), x=b.getChannelData(0); for(let i=0;i<x.length;i++) x[i]=Math.random()*2-1;
    const q=c.createBufferSource(); q.buffer=b; const bp=c.createBiquadFilter(), g=c.createGain(), aus=c.createGain(); aus.gain.value=L; aus.connect(c.destination);
    bp.type='bandpass'; bp.Q.value=1.4; bp.frequency.setValueAtTime(2800,t); bp.frequency.exponentialRampToValueAtTime(450,t+d);
    g.gain.setValueAtTime(.0001,t); g.gain.exponentialRampToValueAtTime(.55,t+.08); g.gain.exponentialRampToValueAtTime(.0001,t+d);
    q.connect(bp); bp.connect(g); g.connect(aus); q.start(t); q.stop(t+d) }catch(e){} }
function plock(){ if(!pegel()) return; const c=audio(); if(!c) return; const L=pegel();
  // Dull impact in sisal: deep thud, muffled noise, very quiet tick of the tip
  try{ const t=c.currentTime, v=1+(Math.random()-.5)*.12, aus=c.createGain(); aus.gain.value=L; aus.connect(c.destination);
    const o=c.createOscillator(), g=c.createGain(); o.type='sine'; o.frequency.setValueAtTime(165*v,t); o.frequency.exponentialRampToValueAtTime(78*v,t+.07);
    g.gain.setValueAtTime(.0001,t); g.gain.exponentialRampToValueAtTime(.55,t+.003); g.gain.exponentialRampToValueAtTime(.0001,t+.11); o.connect(g); g.connect(aus); o.start(t); o.stop(t+.12);
    const rausch=(dauer)=>{ const b=c.createBuffer(1,Math.ceil(c.sampleRate*dauer),c.sampleRate), d=b.getChannelData(0); for(let i=0;i<d.length;i++) d[i]=Math.random()*2-1; const q=c.createBufferSource(); q.buffer=b; return q };
    const n=rausch(.045), lp=c.createBiquadFilter(), bp=c.createBiquadFilter(), gn=c.createGain();
    lp.type='lowpass'; lp.frequency.value=1400; bp.type='bandpass'; bp.frequency.value=650*v; bp.Q.value=.9;
    gn.gain.setValueAtTime(.0001,t); gn.gain.exponentialRampToValueAtTime(.42,t+.002); gn.gain.exponentialRampToValueAtTime(.0001,t+.045);
    n.connect(lp); lp.connect(bp); bp.connect(gn); gn.connect(aus); n.start(t);
    const k=rausch(.008), hp=c.createBiquadFilter(), gk=c.createGain(); hp.type='highpass'; hp.frequency.value=4500;
    gk.gain.setValueAtTime(.06,t); gk.gain.exponentialRampToValueAtTime(.0001,t+.008); k.connect(hp); hp.connect(gk); gk.connect(aus); k.start(t) }catch(e){} }
// ---------- external detection directly on this PC ----------
let kamWuerfe=0, quelle=null, wsTimer=null, bmAbfrageTimer=null, bmBasis=false, wsZeit=0, wsNr=0, bmAbfrageLaeuft=false, boardDa=null, bmLebt=0, bmTakt=0;
// Fallback: BEREIT can stay green while the WebSocket delivers no 'state' messages (throws do not arrive); then query the state via HTTP
const BM_ABFRAGE_MS=1000, BM_WS_STILL_MS=1500, BM_ABFRAGE_TIMEOUT_MS=900, BM_TOT_MS=6000, BM_SPRUNG_MS=4000;
const adresse=()=>window.ERK?ERK.adresse(E().bm):(E().bm||'localhost:3180').replace(/^\w+:\/\//,'');   // Source (external detection or OpenDarts) is chosen by assets/erkennung.js
function kameraAktiv(){ return +E().kam===1&&boardDa!==false }
// Throw from the board: 0.x/1.x {segment:{name,number,bed,multiplier},coords:{x,y}}; 2.1 flat {segmentName,segmentNumber,bed,multiplier,
// coordsX,coordsY,failed} (format from own observation, not documented by the vendor). Bounce-outs (failed) report 0,0 and are not a bull
function feldAusZahl(n,m){ if(!Number.isInteger(n)||!Number.isInteger(m)) return null; if(n===0||m===0) return {n:0,m:0}; if(n===50) return {n:25,m:2};
  return (n>=1&&n<=20&&m>=1&&m<=3)||(n===25&&m<=2)?{n,m}:null }
function feldAusName(name){ const nm=String(name).toUpperCase().replace(/[\s_-]+/g,''); let x;
  if(/^(M|MISS|OUT)/.test(nm)||nm==='0') return {n:0,m:0};
  if(['DB','BULL','DBULL','D25','50','BULLSEYE','DOUBLEBULL','INNERBULL'].includes(nm)) return {n:25,m:2};
  if(['SB','25','S25','OB','SBULL','OUTERBULL','SINGLEBULL'].includes(nm)) return {n:25,m:1};
  if((x=nm.match(/^(S|D|T|SINGLE|DOUBLE|TRIPLE)(\d{1,2})$/))) return feldAusZahl(+x[2],{S:1,D:2,T:3}[x[1][0]]);
  if((x=nm.match(/^(\d{1,2})$/))) return feldAusZahl(+x[1],1);
  return null }
function ringAusBett(bett){ const b=String(bett||'').toLowerCase(); return /triple/.test(b)?3:/double/.test(b)?2:/single/.test(b)?1:/out|miss/.test(b)?0:null }
function bmFeldwert(o,namen){ for(const k of namen) if(o[k]!=null) return o[k]; return null }
function feldAusBM(t){ const w=(t&&typeof t==='object')?t:{name:t}, seg=(w.segment&&typeof w.segment==='object')?w.segment:w;
  const ring=bmFeldwert(seg,['multiplier']), zahl=bmFeldwert(seg,['number','segmentNumber','segment_number']);
  let f=zahl==null?null:feldAusZahl(+zahl,ring!=null?+ring:ringAusBett(seg.bed));
  const name=bmFeldwert(seg,['name','segmentName','segment_name'])??(typeof w.segment==='string'?w.segment:null);
  if(!f&&name!=null) f=feldAusName(name);
  const roh=w.failed===true?null:(w.coords??seg.coords??(w.coordsX!=null?{x:w.coordsX,y:w.coordsY}:null)), c=Array.isArray(roh)?{x:roh[0],y:roh[1]}:roh;
  if(c&&Number.isFinite(c.x)&&Number.isFinite(c.y)){ const x=c.x*R.do, y=-c.y*R.do; if(!f) f=feldAusMm(x,y); f.x=x; f.y=y }
  return f }
function kam(led,text){ $('kamLed').className=led; $('kamTxt').textContent=window.ERK?ERK.beschrifte(led,text):text; if(window.ERK) ERK.kennzeichnen(led); $('kopfBm').hidden=+E().kam!==1 }
// Guard for all inputs: after the game end, in the statistics and in the start window no throw, no visit and no takeout counts; sage, sounds and training data do not run then.
function wurfSperre(){ return sieger?Sprache.t('SPIEL VORBEI'):!$('stat').hidden?Sprache.t('STATISTIK OFFEN'):$('setup').classList.contains('an')?Sprache.t('STARTFENSTER OFFEN'):'' }
// Take over the state; the first one after switching on or after an outage of the external detection only sets the counter (old darts do not count)
// If the page waits for the takeout and the new process reports 0 throws (restart of the external detection via boardPruefen), that counts as a takeout; otherwise wartenAufZiehen would stay set forever
function bmUebernehmen(z){ if(!bmBasis){ const zog=bmAnzahl(z)===0&&kamWuerfe>0&&typeof wartenAufZiehen!=='undefined'&&wartenAufZiehen; bmBasis=true; kamWuerfe=bmAnzahl(z); if(zog) bmGezogen() } bmZustand(z) }
// Query only if the WebSocket delivered no 'state' message for longer than BM_WS_STILL_MS; at most one at a time; discard outdated answers (a new WS message in the meantime)
function bmAbfrage(){ if(!kameraAktiv()){ clearInterval(bmAbfrageTimer); bmAbfrageTimer=null; return }
  const jetzt=Date.now(), sprung=jetzt-bmTakt>BM_SPRUNG_MS; bmTakt=jetzt; if(quelle&&(sprung||jetzt-bmLebt>BM_TOT_MS)){ bmNeuVerbinden(); return }
  bmFpsPruefen();
  if(bmAbfrageLaeuft||Date.now()-wsZeit<=BM_WS_STILL_MS) return;
  bmAbfrageLaeuft=true; const c=new AbortController(), t=setTimeout(()=>c.abort(),BM_ABFRAGE_TIMEOUT_MS), nr=wsNr, zustellen=bmAbsender();
  fetch('http://'+adresse()+'/api/state',{cache:'no-store',signal:c.signal}).then(r=>{ if(!r.ok) throw 0; bmLebt=Date.now(); return r.json() }).then(z=>{ if(nr===wsNr&&bmAbfrageTimer) zustellen(z) }).catch(()=>{}).finally(()=>{ clearTimeout(t); bmAbfrageLaeuft=false }) }
// Reconnect (after sleep a watchdog can restart the external detection; the page then keeps showing BEREIT and counts nothing): sign of life is any WS message
// (also motion_state) or a successful HTTP query. If both are missing for longer than BM_TOT_MS, or the tick came BM_SPRUNG_MS too late (the computer slept), it reconnects.
// The counter stays as it is, otherwise throws from the gap would be lost; a real restart of the external detection shows as numThrows < kamWuerfe (bmZustand).
// The most likely cause of that error was the hanging calibration fetch (laeuft/bmBelegt stayed set, all throws skipped); reconnecting is the safeguard.
function bmNeuVerbinden(){ wsNr++; bmLebt=bmTakt=Date.now(); kam('halb',Sprache.t('VERBINDET NEU ...')); kameraStart() }
// A new connection attempt leaves the running query and the counter as they are, otherwise throws between two attempts would be lost
function kameraStart(){ if(quelle){ quelle.onclose=null; quelle.close(); quelle=null } clearTimeout(wsTimer);
  if(!kameraAktiv()){ clearInterval(bmAbfrageTimer); bmAbfrageTimer=null; bmBasis=false; bmSteht=false; bmFpsTief=0; bmLetzter=null; kam('',boardDa===false?Sprache.t('ERKENNUNG NICHT GEFUNDEN'):Sprache.t('KAMERA AUS')); return }
  if(!bmAbfrageTimer){ wsZeit=bmLebt=bmTakt=Date.now(); bmAbfrageTimer=setInterval(bmAbfrage,BM_ABFRAGE_MS) }
  const vonSocket=bmAbsender();
  try{ quelle=new WebSocket('ws://'+adresse()+'/api/events'); bmLebt=Date.now() }catch(x){ if(!bmBasis) kam('aus',Sprache.t('KEIN BOARD')); return }   /* if the query already delivers states, their display stays */
  quelle.onopen=()=>{ boardDa=true; kam('halb',Sprache.t('VERBUNDEN')); const zustellen=bmAbsender(); fetch('http://'+adresse()+'/api/state').then(r=>r.json()).then(zustellen).catch(()=>{}) };
  quelle.onmessage=e=>{ bmLebt=Date.now(); try{ const m=JSON.parse(e.data); if(m.type!=='state') return; wsZeit=Date.now(); wsNr++; vonSocket(m.data) }catch(x){} };
  quelle.onclose=()=>{ quelle=null; clearTimeout(wsTimer); kam('halb',Sprache.t('VERBINDET NEU ...')); wsTimer=setTimeout(boardPruefen,4000) }   /* do not reconnect at once: a WebSocket that fails at once would otherwise reset the HTTP fallback on every restart */ }
// Is the detection running? Check every 4 seconds while there is no connection
async function boardPruefen(){ clearTimeout(wsTimer); let da=false; if(window.ERK){ await ERK.waehle(); clearTimeout(wsTimer) }
  try{ const c=new AbortController(), t=setTimeout(()=>c.abort(),1500); const r=await fetch('http://'+adresse()+'/api/state',{signal:c.signal}); clearTimeout(t); da=r.ok }catch(e){ da=false }
  const vorher=boardDa; boardDa=da; boardAnzeige();
  if(da&&!quelle&&+E().kam===1) kameraStart();
  if(!da){ bmBasis=false; kam('aus',Sprache.t('ERKENNUNG NICHT GEFUNDEN')) }
  if(!quelle) wsTimer=setTimeout(boardPruefen,4000);
  if(vorher!==da&&$('setup').classList.contains('an')) setupZeigen() }
function boardAnzeige(){ document.body.classList.toggle('ohneboard',boardDa===false) }
// Control detection: calibrate, restart, stop, reset, open the interface
async function bmAufruf(methode,pfad,text){ kam('halb',text+' ...');
  try{ const r=await fetch('http://'+adresse()+pfad,{method:methode}); if(!r.ok) throw new Error(r.status); kam('an',Sprache.t('BEREIT')) }catch(e){ kam('aus',Sprache.t('{text} FEHLGESCHLAGEN',{text})) } }
let kalibrierScharf=null;
$('bmKal').onclick=()=>{ const k=$('bmKal');
  if(!kalibrierScharf){ k.classList.add('warnung'); k.querySelector('span').textContent=Sprache.t('WIRKLICH KALIBRIEREN?'); k.querySelector('small').textContent=Sprache.t('NOCHMAL TIPPEN'); kalibrierScharf=setTimeout(kalReset,5000); return }
  kalReset(); einstZu(); bmAufruf('POST','/api/config/calibration/auto?distortion=true',Sprache.t('KALIBRIEREN')) };
function kalReset(){ clearTimeout(kalibrierScharf); kalibrierScharf=null; const k=$('bmKal'); k.classList.remove('warnung'); k.querySelector('span').textContent=Sprache.t('KALIBRIEREN'); k.querySelector('small').textContent=Sprache.t('PFEILE VORHER ZIEHEN') }
$('bmNeu').onclick=async()=>{ einstZu(); await bmAufruf('PUT','/api/stop',Sprache.t('NEUSTART')); await bmAufruf('PUT','/api/start',Sprache.t('NEUSTART')) };
$('bmReset').onclick=()=>{ einstZu(); bmAufruf('POST','/api/reset',Sprache.t('ZURÜCKSETZEN')) };
// Header: same flows as in the settings, so calibrating with a confirmation prompt
$('kopfKal').onclick=()=>$('bmKal').click(); $('kopfReset').onclick=()=>$('bmReset').click();
// Visibility already on load; only after the whole script, because E is further down in some games
document.addEventListener('DOMContentLoaded',()=>{ $('kopfBm').hidden=+E().kam!==1 });
// Settings window
function lautAnzeige(){ const r=$('eLaut'); r.value=E().laut; r.style.setProperty('--wert',E().laut+'%'); $('eLautW').textContent=+E().laut?E().laut:Sprache.t('AUS') }
// Bot throw tempo as in x01 (constants 1:1): slider, factor 1 = this page's previous pause, 2.5 = REALISTISCH plus spread, up to 4; applies from the next bot dart, remembered per page
const ZAHL2={ minimumFractionDigits:2, maximumFractionDigits:2 };
const BOT_ECHT_FAKTOR=2.5, BOT_ECHT_STREU_MS=700, BOT_TEMPO_MIN=1, BOT_TEMPO_MAX=4, BOT_TEMPO_SCHRITT=0.25, BOT_TEMPO_STORE='tjcricket.botTempo';
const tempoWert=(t,std)=>{ if(t==='schnell') return BOT_TEMPO_MIN; if(t==='echt') return BOT_ECHT_FAKTOR; const n=typeof t==='number'||(typeof t==='string'&&t.trim()!=='')?Number(t):NaN;
  return Number.isFinite(n)?Math.round(Math.min(BOT_TEMPO_MAX,Math.max(BOT_TEMPO_MIN,n))/BOT_TEMPO_SCHRITT)*BOT_TEMPO_SCHRITT:std };
let botTempo=1; try{ botTempo=tempoWert(localStorage.getItem(BOT_TEMPO_STORE),1) }catch(e){}
const botPause=ms=>{ const f=botTempo; return Math.round(ms*f+Math.random()*BOT_ECHT_STREU_MS*(f-1)/(BOT_ECHT_FAKTOR-1)) };
const tempoText=f=>Sprache.zahl(f)+'×';
function tempoZeigen(){ [[$('eTempo'),$('eTempoW')]].forEach(([r,w])=>{ r.min=BOT_TEMPO_MIN; r.max=BOT_TEMPO_MAX; r.step=BOT_TEMPO_SCHRITT; r.value=botTempo; r.style.setProperty('--wert',(botTempo-BOT_TEMPO_MIN)/(BOT_TEMPO_MAX-BOT_TEMPO_MIN)*100+'%'); w.textContent=tempoText(botTempo) }) }
$('eTempo').oninput=e=>{ botTempo=tempoWert(e.target.value,botTempo); try{ localStorage.setItem(BOT_TEMPO_STORE,botTempo) }catch(x){} tempoZeigen() };
function einstZeigen(){ lautAnzeige(); tempoZeigen(); $('bmOeffnen').href='http://'+adresse()+'/'; $('einst').classList.add('an') }
function einstZu(){ kalReset(); $('einst').classList.remove('an') }
$('btnEinst').onclick=einstZeigen; $('einstZu').onclick=einstZu;
$('einst').onclick=e=>{ if(e.target.id==='einst') einstZu() };
$('eLaut').oninput=e=>{ E().laut=+e.target.value; lautAnzeige(); try{ localStorage.setItem('tj121.laut',E().laut) }catch(x){} };
$('eLaut').onchange=()=>{ audio(); plock() };
$('eRaus').onclick=()=>{ einstZu(); if(window.verlassenFrage) verlassenFrage(statistikZeigen); else statistikZeigen() };


function ton(){ if(!pegel()) return; try{ const c=audio(); if(!c) return; [523,659,784,1046].forEach((f,i)=>{ const o=c.createOscillator(), g=c.createGain(); o.type='triangle'; o.connect(g); g.connect(c.destination);
  const t=c.currentTime+i*.09; o.frequency.setValueAtTime(f,t); g.gain.setValueAtTime(.0001,t); g.gain.exponentialRampToValueAtTime(.18*pegel()+.0002,t+.02); g.gain.exponentialRampToValueAtTime(.0001,t+.35); o.start(t); o.stop(t+.4) }) }catch(e){} }
// ---------- Storage (this browser only): names and wins ----------
const KEY='tjcricket.v1';
function laden(){ try{ return JSON.parse(localStorage.getItem(KEY))||null }catch(e){ return null } }
let speichern=function(){ try{ localStorage.setItem(KEY,JSON.stringify({ mit:D.mit, profile:D.profile.map(p=>({ name:p.name, siege:p.siege||0 })) })) }catch(e){} };
const anzeigeName=n=>String(n).replace(/^Spieler (\d+)$/,(g,z)=>Sprache.t('Spieler {n}',{n:z}));   // "Spieler n" stays stored (konto.js recognises the start name by it), the page language is displayed
function neuesProfil(name){ return { name, siege:0 } }
let D=laden();
if(!D||!Array.isArray(D.profile)||!D.profile.length) D={ profile:[neuesProfil('Spieler 1'),neuesProfil('Spieler 2')], mit:[0,1] };
D.profile=D.profile.map(p=>({ name:String(p.name||'Spieler').slice(0,24), siege:+p.siege||0 }));
if(!Array.isArray(D.mit)) D.mit=[0]; D.mit=D.mit.filter(i=>i>=0&&i<D.profile.length);
Konto.startSpieler(D,()=>{ speichern(); if($('setup').classList.contains('an')) setupZeigen() });  // logged-in user instead of "Spieler 1"
const EINST={ kam:1, bm:'localhost:3180', laut:100, variante:'standard', limit:0 };
function einstPruefen(){ if(!['standard','cut'].includes(EINST.variante)) EINST.variante='standard'; if(![0,15,20,25].includes(EINST.limit)) EINST.limit=0 }
try{ const s=JSON.parse(localStorage.getItem('tjcricket.einst')||'{}'); if(s.variante!=null) EINST.variante=s.variante; if(s.limit!=null) EINST.limit=+s.limit }catch(e){}
einstPruefen();
function einstMerken(){ try{ localStorage.setItem('tjcricket.einst',JSON.stringify({ variante:EINST.variante, limit:EINST.limit })) }catch(e){} }
try{ const l=localStorage.getItem('tj121.laut'); if(/^[0-3]$/.test(l)) EINST.laut=[0,25,60,100][+l]; else if(l!==null&&/^\d+$/.test(l)) EINST.laut=Math.min(100,+l) }catch(e){}
{ const q=new URLSearchParams(location.search).get('kamera'); if(q==='1'||q==='0') EINST.kam=+q }
const pegel=()=>Math.max(0,Math.min(1,(+EINST.laut||0)/100));
const E=()=>EINST;
const SCHNELL=new URLSearchParams(location.search).get('schnell')==='1';
const cut=()=>E().variante==='cut';

// ---------- Cricket rules (pure functions, tested in tests/cricket.test.mjs) ----------
const FELDER=[20,19,18,17,16,15,25];
// Marks of a dart: single 1, double 2, treble 3; bull: 25 = 1, bull = 2; other fields 0
function marksVon(f){ if(!f||!FELDER.includes(f.n)) return 0; return f.n===25?(f.m===2?2:1):f.m }
function feldWert(n){ return n===25?25:n }
// Dead: all players have closed the field
function istTot(spieler,n){ return spieler.every(s=>(s.marks[n]||0)>=3) }
// Apply a dart for player idx; points only while an opponent has the field open (cut-throat: points go to these opponents)
function trefferAnwenden(spieler,idx,f,mitCut){ const ich=spieler[idx], mk=marksVon(f), aus={ marks:0, punkte:0, zu:false, tot:false, n:f?f.n:0 };
  if(!mk) return aus; const n=f.n; if(istTot(spieler,n)) return aus;
  const vorher=ich.marks[n]||0, neu=Math.min(3,vorher+mk), ueber=vorher+mk-neu; ich.marks[n]=neu; aus.marks=neu-vorher; aus.zu=vorher<3&&neu===3;
  const offen=spieler.filter((s,i)=>i!==idx&&(s.marks[n]||0)<3);
  if(ueber>0&&offen.length){ const p=ueber*feldWert(n); aus.punkte=p; aus.marks+=ueber; if(mitCut) offen.forEach(s=>{ s.punkte+=p }); else ich.punkte+=p }
  aus.tot=istTot(spieler,n); return aus }
function alleZu(s){ return FELDER.every(n=>(s.marks[n]||0)>=3) }
// Winner: all fields closed and ahead on points (cut-throat: behind), otherwise -1
// If several players qualify after one dart, the thrower (index werfer) wins, otherwise the first in seat order
function gewinner(spieler,mitCut,werfer=-1){
  const gewinnt=(s,i)=>alleZu(s)&&spieler.every((o,j)=>j===i||(mitCut?s.punkte<=o.punkte:s.punkte>=o.punkte));
  return werfer>=0&&gewinnt(spieler[werfer],werfer)?werfer:spieler.findIndex(gewinnt) }
function marksSumme(s){ return FELDER.reduce((a,n)=>a+Math.min(3,s.marks[n]||0),0) }
// Winner at the round limit: most points (cut-throat: fewest), on a tie most marks
function limitSieger(spieler,mitCut){ let best=0; for(let i=1;i<spieler.length;i++){ const a=spieler[i], b=spieler[best];
    const besser=mitCut?a.punkte<b.punkte:a.punkte>b.punkte; if(besser||(a.punkte===b.punkte&&marksSumme(a)>marksSumme(b))) best=i } return best }

// ---------- Participants and bots ----------
// Bot levels by 3-dart average; spread isotropic normally distributed, sigma in mm around the target field centre (simulated on T20)
const BOT_SIGMA={20:115,30:60,40:31,50:21,60:16.5,70:13.7,80:11.5,90:9.6,100:8.3,110:7,120:6};
const BOT_STUFEN=Object.keys(BOT_SIGMA).map(Number);
let BOTS=[], botNr=0;
function botNamen(){ const z={}; BOTS.forEach(b=>{ const g=`BOT ${b.stufe}+`; z[g]=(z[g]||0)+1; b.name=z[g]>1?`${g} (${z[g]})`:g }) }
function teilnehmer(){ return D.mit.map(i=>({ key:'p'+i, name:anzeigeName(D.profile[i].name), bot:false, profil:i }))
  .concat(BOTS.map(b=>({ key:'b'+b.id, name:b.name, bot:true, stufe:b.stufe }))) }

// ---------- Game state ----------
const TW=[]; let runde=[], dranIdx=0, G={ aufnahme:[], ev:[] }, VOR=null, sieger=null, spielLaeuft=false, gesperrt=false, botLaeuft=false, korrIdx=-1, START=0, RUNDE=1;
const P=()=>runde[dranIdx];
function korrAus(){ korrIdx=-1; korrOffen=false; korrNachher=null; document.body.classList.remove('korrektur'); korrModus(false) }
// Correction mode: after a correction it stays open, more darts can be corrected. Only OK ends it; only then do the band, check/bust prompt or the score follow (korrNachher). Until then no new dart counts.
let korrOffen=false, korrNachher=null;
function korrWahlAus(){ korrIdx=-1; if(!korrOffen) document.body.classList.remove('korrektur') }
function korrStart(nachher){ korrOffen=true; korrNachher=nachher; document.body.classList.remove('korrektur'); zeigen(); korrBand() }
let korrKnopfAlt=null;
function korrModus(an){ document.body.classList.toggle('korrmodus',!!an); const n=$('btnNext'); if(!n) return;
  if(an&&korrKnopfAlt===null){ korrKnopfAlt=n.innerHTML; n.innerHTML=Sprache.t('OK')+' <kbd>ENTER</kbd>' }
  else if(!an&&korrKnopfAlt!==null){ n.innerHTML=korrKnopfAlt; korrKnopfAlt=null } }
function korrBand(){ meldungWeg(); korrModus(true) }
function korrOk(){ if(!korrOffen) return; const f=korrNachher; korrAus(); meldungWeg(); zeigen(); if(f) f(); botAnhalten(); if(korrBandTimer) korrBandHalten() }
function korrZurueck(){ if(!korrOffen) return korrAus(); korrIdx=-1; document.body.classList.remove('korrektur'); setTimeout(()=>{ if(korrOffen) korrBand() },0) }
$('erg').addEventListener('click',e=>{ if(e.target.closest&&e.target.closest('#kOk')) korrOk() });
function neuerSpieler(t){ return { ...t, marks:{}, punkte:0, st:{ darts:0, marks:0, triples:0, bulls:0, runden:0, felder:{}, wuerfe:[] } } }
function rundenVon(p){ return p.st.runden+(p===P()&&G.aufnahme.length&&!sieger?1:0)+(p===sieger&&G.aufnahme.length?1:0) }
function mpr(p){ const r=rundenVon(p); return Sprache.zahl(r?p.st.marks/r:0,ZAHL2) }
// Save the state before the visit; correction and back replay the visit
function stand(){ return JSON.stringify(runde.map(p=>({ marks:p.marks, punkte:p.punkte, st:p.st }))) }
// Filled-in visit (takeout with 1-2 recognised darts): LETZTE keeps it after the visit end so that ZURÜCK undoes the filled-in MISS as in x01. Applies only to the immediately preceding, automatically filled visit.
let LETZTE=null, FUELL=null, HALTEN=false, SIEGWARTET=false;
function letzteOeffnen(){ const l=LETZTE; LETZTE=null; botStopp(); G=l.g; VOR=l.vor; dranIdx=l.idx; RUNDE=l.runde; nameWechsel() }
// Replays the visit from its start state. Darts after the one that wins do not count; they stay in the visit until OK, so a further correction can bring them back.
function abspielen(){ if(VOR) JSON.parse(VOR).forEach((x,i)=>Object.assign(runde[i],x)); const p=P(); G.ev=[];
  for(let i=0;i<G.aufnahme.length;i++){ G.ev[i]=dartWerten(p,G.aufnahme[i]); if(gewinner(runde,cut(),dranIdx)>=0) break } }
// BACK steps: before every dart and every correction the visit is kept, so BACK takes back exactly the last input (as UNDO in x01). The throw list TW holds the same darts as the visit
function rueckMerken(){ (G.rueck||(G.rueck=[])).push(G.aufnahme.map(d=>({ ...d }))) }
function rueckNehmen(){ const v=G.rueck&&G.rueck.pop(); if(!v){ G.aufnahme.pop(); TW.pop(); return }
  TW.splice(TW.length-G.aufnahme.length,G.aufnahme.length,...v); G.aufnahme.splice(0,G.aufnahme.length,...v) }
function dartWerten(p,f){ p.st.darts++; p.st.wuerfe.push({ x:f.x, y:f.y, n:f.n, m:f.m }); const ev=trefferAnwenden(runde,runde.indexOf(p),f,cut());
  if(ev.marks){ p.st.marks+=ev.marks; p.st.felder[f.n]=(p.st.felder[f.n]||0)+ev.marks }
  if(f.m===3&&FELDER.includes(f.n)) p.st.triples++; if(f.n===25) p.st.bulls++; return ev }

// ---------- Throws ----------
function dart(f,vonBot){ if(korrOffen) return; if(!spielLaeuft||wurfSperre()) return; if(SIEGWARTET) return aufnahmeEnde();
  if((botLaeuft||P().bot)&&!vonBot) return; if(gesperrt) return; korrAus();
  if(G.aufnahme.length>=3){ if(vonBot) return; aufnahmeEnde(); if(!P()||P().bot||sieger) return }
  if(!G.aufnahme.length) VOR=stand();
  if(f.x===undefined){ const[x,y]=mmAusFeld(f); f.x=x; f.y=y }
  const p=P(); rueckMerken(); G.aufnahme.push(f); f.wer=p.name; TW.push(f); neuerDart=G.aufnahme.length-1; f.n===0?swoosh():plock();
  const ev=dartWerten(p,f); G.ev[neuerDart]=ev; zeigen();
  if(pruefeSieg()) return;
  if(G.aufnahme.length===3&&!vonBot) aufnBand(); else ereignis(ev,p) }
function korrigieren(i,f){ korrIdx=-1; if(!G.aufnahme[i]||botLaeuft||sieger||gesperrt) return;
  if(f.x===undefined){ const[x,y]=mmAusFeld(f); f.x=x; f.y=y } rueckMerken(); if(G.aufnahme[i]) delete G.aufnahme[i].tempo; f.wer=G.aufnahme[i].wer; TW[TW.length-G.aufnahme.length+i]=f; G.aufnahme[i]=f; neuerDart=i; meldungWeg();
  abspielen(); korrStart(()=>{ if(pruefeSieg()) return; if(G.aufnahme.length===3) aufnBand(); else ereignis(G.ev[i],P()) }) }
function zurueck(){ if(!G.aufnahme.length&&LETZTE&&spielLaeuft&&!sieger&&!gesperrt){ SIEGWARTET=false; letzteOeffnen() } if(!G.aufnahme.length||sieger||gesperrt) return; korrZurueck(); clearTimeout(korrBandTimer); korrBandTimer=0; meldungWeg(); rueckNehmen(); abspielen(); if(!korrOffen) pruefeSieg(); zeigen(); botAnhalten(); aufnBandNachholen() }
// Bot halt: after UNDO or a correction in a bot turn the bot stops and waits until the player presses OK (band, OK button, Enter).
let botHalt=false;
function botAnhalten(){ botHalt=false; if(!spielLaeuft||sieger||!P()||!P().bot) return; botStopp(); botHalt=true; meldung('pause',Sprache.t('BOT PAUSIERT'),Sprache.t('OK ZUM WEITERMACHEN'),0) }
// The pause band can lie over a correction that is still open (BACK in it): a tap then confirms it, as the OK button does
function botWeiter(){ if(korrOffen) return korrOk(); botHalt=false; meldungWeg(); botZug() }
function aufnSumme(){ return G.ev.reduce((a,e)=>({ m:a.m+(e?e.marks:0), p:a.p+(e?e.punkte:0) }),{ m:0, p:0 }) }
// The statistics and the start window take the band down; it is shown again on the way back
let bandDart=null;   // third dart of the visit whose band was shown
function aufnBandOffen(){ return !korrOffen&&G.aufnahme[2]===bandDart&&!P().bot }
// Three darts of a player lie open without their band (reload, BACK): show it, without a second call
function aufnBandNachholen(){ if(G.aufnahme.length===3&&!P().bot&&!korrOffen&&!gesperrt) aufnBand() }
function aufnBand(){ bandDart=G.aufnahme[2]; const p=P(), s=aufnSumme(), zu=G.ev.filter(e=>e&&e.zu).map(e=>Sprache.t('{feld} ZU',{feld:e.n===25?'BULL':e.n}));
  meldung('aufn',`<span>${s.m===1?Sprache.t('{n} Mark',{n:s.m}):Sprache.t('{n} Marks',{n:s.m})}</span>`,[...zu,s.p?Sprache.t('{n} PUNKTE',{n:s.p}):'',esc(p.name).toUpperCase(),kameraAktiv()&&kamWuerfe>0?Sprache.t('PFEILE ZIEHEN'):Sprache.t('TIPPEN ODER ENTER')].filter(Boolean).join('  ·  '),0);
  const e=$('erg'); e.classList.remove('haelt'); e.classList.add('leicht') }
// Finish the visit, next player; after the last player a new round begins
function aufnahmeEnde(){ if(sieger) return; if(SIEGWARTET) return siegBestaetigen(); if(!G.aufnahme.length) return; korrAus(); meldungWeg(); tdEnde(P(),G.aufnahme);
  const halten=FUELL===G&&!P().bot; LETZTE=FUELL===G?{ g:G, vor:VOR, idx:dranIdx, runde:RUNDE }:null; P().st.runden++; G={ aufnahme:[], ev:[] }; VOR=null;
  dranIdx=(dranIdx+1)%runde.length; if(dranIdx===0){ RUNDE++; if(E().limit&&RUNDE>E().limit){ RUNDE=E().limit; if(halten) return siegHalten(Sprache.t('RUNDENLIMIT')); return limitEnde() } }
  zeigen(); nameWechsel(); if(P().bot) botZug() }
function ereignis(ev,p){ if(!ev) return; const f=ev.n===25?'Bull':ev.n;
  if(ev.tot){ meldung('bust',`<span>${Sprache.t('Tot. {feld}',{feld:f})}</span>`,Sprache.t('ALLE HABEN ZU'),SCHNELL?150:1200) }
  else if(ev.zu){ meldung('aufn',`<span>${Sprache.t('{name}. {feld} zu',{name:esc(p.name),feld:f})}</span>`,ev.punkte?Sprache.t('{n} PUNKTE',{n:ev.punkte}):'',SCHNELL?150:1100) } }
function pruefeSieg(){ const i=gewinner(runde,cut(),dranIdx); if(i<0) return false; dartsNachSiegWeg(); tdSieg(); siegSetzen(runde[i],''); return true }
// The visit ends with the winning dart: the darts after it were never counted. They are the last entries of TW
// (not found by object: a correction or a reload replaces the objects of the visit).
function dartsNachSiegWeg(){ const weg=G.aufnahme.splice(G.ev.length).length; TW.splice(Math.max(0,TW.length-weg),weg) }

// Game end after filling only after OK: if the takeout fills the last round, the page holds the end until OK/Enter/a dart comes; ZURÜCK reopens the visit. A bot end needs no OK.
function siegHalten(titel){ SIEGWARTET=titel; zeigen();
  meldung('aufn',`<span>${titel}</span>`,kameraAktiv()&&kamWuerfe>0?Sprache.t('PFEILE ZIEHEN ODER OK'):Sprache.t('OK ZUM WEITERMACHEN'),0);
  const k=document.querySelector('#ergBand .a-korr'); if(k) k.onclick=e=>{ e.stopPropagation(); zurueck() } }   // KORRIGIEREN = ZURÜCK: the visit is already closed
function siegBestaetigen(){ SIEGWARTET=false; meldungWeg(); limitEnde() }
function limitEnde(){ siegSetzen(runde[limitSieger(runde,cut())],Sprache.t('RUNDENLIMIT')) }
// The statistics and the start window take the band down: it is kept, to be shown again on the way back
let endeBand=null, siegTimer=null;
// a new or restored game must not be reached by what the old one still has waiting
function alteTimerAus(){ clearTimeout(siegTimer) }
function siegSetzen(w,info){ sieger=w; gesperrt=true; botStopp(); zielfelder([]);
  if(!w.bot&&D.profile[w.profil]) D.profile[w.profil].siege++; speichern(); zeigen();
  endeBand=()=>{ meldung('ok',`<span>${Sprache.t('Sieg. {name}',{name:esc(w.name)})}</span>`,[info,Sprache.t('{n} PUNKTE',{n:w.punkte}),Sprache.t('MPR {wert}',{wert:mpr(w)})].filter(Boolean).join('  ·  '),0);   // nosemgrep: javascript.lang.security.html-in-template-string -- translated words, numbers and escaped names only
    $('ergBand').insertAdjacentHTML('beforeend','<div class="frage"><button id="fNeu">'+Sprache.t('NEUES SPIEL')+'</button><button id="fOk" class="ja">'+Sprache.t('STATISTIK')+'</button></div>'); };
  siegTimer=setTimeout(()=>{ endeBand(); ton(); sage('Game shot and the match!') },SCHNELL?40:900) }

// ---------- Bots ----------
// Bot pauses: between darts and before the turn ends (slower than before)
const BOT_WURF_MS=1300, BOT_BAND_MS=1800;
let botTimer=null;
function botStopp(){ clearTimeout(botTimer); botLaeuft=false }
// Target: close the highest own open field; if the player is behind, score on a field an opponent still has open
function botZielFeld(p,stufe){ const andere=runde.filter(x=>x!==p);
  const offen=FELDER.filter(n=>(p.marks[n]||0)<3&&!istTot(runde,n));
  const vorn=cut()?andere.every(o=>p.punkte<=o.punkte):andere.every(o=>p.punkte>=o.punkte);
  const punktbar=FELDER.filter(n=>(p.marks[n]||0)>=3&&andere.some(o=>(o.marks[n]||0)<3));
  const n=(!vorn&&punktbar.length)?punktbar[0]:(offen[0]||punktbar[0]||20);
  return n===25?{ n:25, m:2 }:{ n, m:(stufe||p.stufe)<=30?1:3 } }
function gauss(){ let u=0,v=0; while(!u) u=Math.random(); while(!v) v=Math.random(); return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v) }
// Throw of a bot at a target field: returns {x,y} in mm
function botWurf(ziel,stufe){ const r=ziel.n===25?(ziel.m===2?0:11):ziel.m===3?103:ziel.m===2?166:135, [x0,y0]=ziel.n===25?[0,-r]:pol(r,ORDER.indexOf(ziel.n)*18), s=BOT_SIGMA[stufe]||BOT_SIGMA[50];
  return { x:x0+gauss()*s, y:y0+gauss()*s } }
function botDart(p){ const z=botZielFeld(p), {x,y}=botWurf(z,p.stufe), f=feldAusMm(x,y); f.x=x; f.y=y; return f }
function botZug(){ botStopp(); botHalt=false; botLaeuft=true; let k=G.aufnahme.length; 
  // the end of the turn (ende) must not close an open correction: only OK ends it, and what it decides is decided there
  const schritt=()=>{ const p=P(); if(sieger||!spielLaeuft||!p||!p.bot){ botLaeuft=false; return }
    if(bmBelegt()||wurfSperre()){ botTimer=setTimeout(schritt,300); return }   // Statistics/start window open: wait, do not count
    if(k<3){ k++; dart(botDart(p),true); if(sieger){ botLaeuft=false; return } botTimer=setTimeout(schritt,SCHNELL?30:botPause(BOT_WURF_MS)) }
    else { botLaeuft=false; const ende=()=>{ if(sieger||P()!==p||korrOffen) return; if(bmBelegt()||wurfSperre()){ botTimer=setTimeout(ende,300); return } aufnahmeEnde() }; botTimer=setTimeout(ende,SCHNELL?30:botPause(BOT_BAND_MS)) } };
  botTimer=setTimeout(schritt,SCHNELL?30:botPause(700)) }

// ---------- Display ----------
// Darken non-cricket segments (once)
{ const g=el('g',{'pointer-events':'none'},svg); svg.insertBefore(g,zielG);
  ORDER.forEach((n,i)=>{ if(n>=15) return; const p=sektor(g,R.bo,R.do,i*18-9,i*18+9,'#0c0d0f'); p.setAttribute('class','abgedunkelt') }) }
function zielfelder(liste){ zielG.innerHTML=''; liste.forEach(n=>{ if(n===25){ el('circle',{r:R.bo,class:'zielfeld'},zielG); return }
  const i=ORDER.indexOf(n), p=sektor(zielG,R.bo,R.do,i*18-9,i*18+9,'#fff'); p.setAttribute('class','zielfeld') }) }
function markSvg(m){ if(!m) return ''; const s=`<svg viewBox="0 0 40 40" class="mk mk${Math.min(3,m)}" aria-label="${Sprache.t('{n} Marks',{n:m})}">`;
  if(m===1) return s+'<path d="M13 31L27 9"/></svg>';
  if(m===2) return s+'<path d="M11 30L29 10M11 10L29 30"/></svg>';
  return s+'<circle cx="20" cy="20" r="16" class="kreis"/><path d="M13 27L27 13M13 13L27 27"/></svg>' }
function tipp(p){ const z=botZielFeld(p,100), fehlen=3-(p.marks[z.n]||0);
  if(fehlen>0) return { lbl:Sprache.t('ZIEL'), feld:txt(z), info:fehlen===1?Sprache.t('{n} MARK FEHLT',{n:fehlen}):Sprache.t('{n} MARKS FEHLEN',{n:fehlen}) };
  const offenBei=runde.filter(o=>o!==p&&(o.marks[z.n]||0)<3).map(o=>esc(o.name).toUpperCase());
  return { lbl:Sprache.t('PUNKTEN'), feld:txt(z), info:offenBei.length?Sprache.t('{namen} NOCH OFFEN',{namen:offenBei.join(', ')}):'' } }
function evText(e){ if(!e) return ''; if(e.tot) return Sprache.t('TOT'); if(e.zu) return Sprache.t('ZU'); if(e.punkte) return '+'+e.punkte; return e.marks?(e.marks===1?Sprache.t('{n} MARK',{n:e.marks}):Sprache.t('{n} MARKS',{n:e.marks})):'' }
function zeigen(){ const p=P(); if(!p) return;
  $('pName').textContent=p.name; $('pBot').textContent=p.bot?'Ø '+p.stufe+'+':'';
  const nx=runde[(dranIdx+1)%runde.length]; $('pNext').textContent=nx&&nx!==p?nx.name:'';
  $('pSub').textContent=`${cut()?Sprache.t('CUT-THROAT'):Sprache.t('STANDARD')}  ·  ${Sprache.t('{n} SPIELER',{n:runde.length})}${E().limit?'  ·  '+Sprache.t('LIMIT {n} RUNDEN',{n:E().limit}):''}`;
  $('kRunde').textContent=E().limit?`${RUNDE} / ${E().limit}`:RUNDE; $('rest').textContent=p.punkte;
  $('kMarks').textContent=`${marksSumme(p)} / 21`; $('kMpr').textContent=mpr(p);
  let h=''; for(let i=0;i<3;i++) h+=`<i class="${i<G.aufnahme.length?'leer':''}"></i>`; $('pfeile').innerHTML=h+`<b class="zaehler">${3-G.aufnahme.length}<small> ${Sprache.t('/ {n} ÜBRIG',{n:3})}</small></b>`;
  const w=$('wuerfe').children; for(let i=0;i<3;i++){ const f=G.aufnahme[i];
    w[i].querySelector('b').textContent=f?anzeige(f):''; w[i].querySelector('small').textContent=f?evText(G.ev[i]):'';
    w[i].className='wurf'+(i===G.aufnahme.length&&G.aufnahme.length<3?' dran':'')+(f&&!marksVon(f)?' m':'')+(i===neuerDart?' neu':'')+(i===korrIdx?' korr':'') }
  const t=tipp(p); $('zielLbl').textContent=t.lbl; $('co').innerHTML=`<span>${t.feld}</span>${t.info?`<em>${t.info}</em>`:''}`;
  zielfelder(sieger?[]:FELDER.filter(n=>(p.marks[n]||0)<3&&!istTot(runde,n)));
  const tf=$('ckTafel'); tf.style.setProperty('--sp',runde.length); tf.classList.toggle('eng',runde.length>4);
  tf.innerHTML=`<div class="ck-z ck-k"><div class="ck-l"></div>${runde.map((x,i)=>`<div class="ck-c${i===dranIdx&&!sieger?' an':''}${x===sieger?' sieg':''}"><span class="ck-n" data-t-aus>${esc(x.name)}</span><b class="ck-p">${x.punkte}</b></div>`).join('')}</div>`+
    FELDER.map(n=>{ const tot=istTot(runde,n); return `<div class="ck-z${tot?' tot':''}"><div class="ck-l"><span>${n===25?'BULL':n}</span></div>${runde.map((x,i)=>`<div class="ck-c${i===dranIdx&&!sieger?' an':''}">${markSvg(x.marks[n]||0)}</div>`).join('')}</div>` }).join('');
  markierungen(); neuerDart=-1 }

// ---------- Camera ----------
// Ziehen: takeout, end the visit. After an auto-calibration only at its end, and only if the player changed nothing in the meantime
function bmGezogen(){ kalBeiZiehen(()=>{ if(spielLaeuft&&!sieger&&!gesperrt&&P()&&!P().bot) aufnahmeEnde() },()=>[G,gesperrt,spielLaeuft,sieger,TW.length]) }
// Missing darts: if the external detection recognises only 1 or 2 darts of a visit and then reports "Takeout", the missing darts automatically count as MISS, then the visit ends as with MISS. No prompt; correction via ZURÜCK or the correction of the visit.
// No filling with 0 recognised darts (board noise: no takeout), a full visit, bust, checkout, game end, bot, online opponent and drawing lots. Same block in all pages with external detection (tests/fehlende-darts.test.mjs).
function fehlLimit(){ return typeof aufnLimit==='function'?aufnLimit():3 }
function fehlMoeglich(){ const a=G&&G.aufnahme;
  if(!a||!kameraAktiv()||G.offen||G.bust||G.fertig||(typeof wartenAufZiehen!=='undefined'&&wartenAufZiehen)) return false;
  if((typeof gesperrt!=='undefined'&&gesperrt)||(typeof spielVorbei!=='undefined'&&spielVorbei)||(typeof sieger!=='undefined'&&sieger)||(typeof AUSLOS!=='undefined'&&AUSLOS)||(typeof anwurfWartet!=='undefined'&&anwurfWartet)) return false;
  const p=P(), lim=fehlLimit();
  if(!p||p.bot||p.fern||p.raus||p.aus||a.length<1||a.length>=lim||(typeof spurZu==='function'&&spurZu(spur()))) return false;
  return true }
function fehlFuellen(){ if(!fehlMoeglich()) return; const a=G.aufnahme, lim=fehlLimit();
  // Pages with aufnahmeEnde(fuellen) fill with MISS themselves; the others get the MISS darts here before the visit ends
  if(aufnahmeEnde.length===0){ for(let i=lim-a.length;i>0;i--) dart({n:0,m:0}); FUELL=G } }   // remember: ZURÜCK reopens this visit after the end
// Takeout during the correction counts as OK; the result (score band, check/bust prompt) shows first and the page continues KORR_BAND_MS later,
// unless the player has acted meanwhile (new dart or OK: other visit or band gone). A correction reopened meanwhile (dart chosen or open) makes it wait until it is closed. Without a band it continues at once.
const KORR_BAND_MS=2500;
function korrBandSteht(){ const e=$('erg'); return !!e&&e.classList.contains('an')&&!e.classList.contains('raus') }
// One timer per page, bound to the visit it was armed for (some modes keep G over several visits, their darts array is new). korrOk arms it again, so the result always shows for the full time.
let korrBandTimer=0;
function korrBandHalten(){ clearTimeout(korrBandTimer); const g=G, darts=G.aufnahme, anzahl=darts.length;
  korrBandTimer=setTimeout(function korrBandWeiter(){ if(korrOffen||document.body.classList.contains('korrektur')){ korrBandTimer=setTimeout(korrBandWeiter,KORR_BAND_MS); return }
    korrBandTimer=0; if(G===g&&G.aufnahme===darts&&darts.length===anzahl&&korrBandSteht()) bmGezogen() },KORR_BAND_MS) }
const bmGezogenOhneFuellen=bmGezogen; bmGezogen=function(){ if(typeof korrOffen!=='undefined'&&korrOffen){ korrOk(); if(!wurfSperre()&&korrBandSteht()) return korrBandHalten() }
  if(wurfSperre()){ if(typeof wartenAufZiehen!=='undefined') wartenAufZiehen=false; return } fehlFuellen(); bmGezogenOhneFuellen() };
// Number of throws: some versions of the external detection report numThrows, others only the list throws
function bmAnzahl(z){ const n=Number(z.numThrows); return Number.isFinite(n)&&n>=0?n:(Array.isArray(z.throws)?z.throws.length:0) }
// Reset: "Manual reset" after 1-2 darts is not a takeout: the visit stays open, nothing is filled with MISS, the same player keeps throwing. Exception: an external watchdog also triggers "Manual reset" on a hanging takeout; the status before it is then Takeout (darts are pulled), which counts as a takeout as before.
let bmVorStatus='';
function bmResetOffen(z,vor){ return /reset/i.test(z.event||'')&&!/takeout/i.test(vor)&&fehlMoeglich() }
// Bounce-out: the player waits, the own service resets itself (0 throws) and only then are the darts pulled. The counter is 0 by then, so the visit of that reset is remembered and its pull still ends it.
// Own service only: with the external detection nothing is remembered. Bound to the darts array: a visit ended or restarted by hand has a new one. The next counted throw and a change of the source drop it, a correction or BACK inside the visit keeps it.
let bmAbprall=null, bmEigen=false;
// Who sent a state is fixed when the socket is opened or the query is sent: the source may change before the answer arrives
function bmAbsender(){ const eigen=!!window.ERK&&ERK.aktiv()==='opendarts'; return z=>{ bmEigen=eigen; bmUebernehmen(z) } }
if(window.ERK&&ERK.beiWechsel) ERK.beiWechsel(()=>{ bmAbprall=null });
function bmAbprallGezogen(z){ if(!bmAbprall||!bmEigen||!/takeout finished/i.test(z.event||'')) return false;
  const offen=bmAbprall===G.aufnahme; bmAbprall=null; return offen }
if(typeof korrigieren==='function'){ const ohne=korrigieren; korrigieren=function(i,f){ const halten=!!bmAbprall&&bmAbprall===G.aufnahme; ohne(i,f); if(halten) bmAbprall=G.aufnahme } }
// BACK replaces the darts array in some modes. Outside the visit of the reset (e.g. reopening the previous one) it forgets the bounce-out.
if(typeof zurueck==='function'){ const ohne=zurueck; zurueck=function(){ const halten=!!bmAbprall&&bmAbprall===G.aufnahme; ohne(); bmAbprall=halten&&G.aufnahme.length?G.aufnahme:null } }
// Detection is up: at 0-1 frames/s /api/state keeps answering normally, the page showed BEREIT. Therefore every BM_FPS_MS GET /api/state/stats ({"resolution":{..},"fps":29}, healthy 29-30, also 16 after the start).
// Rule like the external watchdog (status Throw, fps < 5), but 20 s before its intervention: warning at BM_FPS_TIEF_MS duration. No warning without a number (404, other source), in Takeout, with a stale state and during calibration/dialog.
const BM_FPS_MIN=5, BM_FPS_MS=5000, BM_FPS_TIEF_MS=8000;
let bmLetzter=null, bmLetzterZeit=0, bmFpsTief=0, bmSteht=false, bmFpsLaeuft=false, bmFpsNaechste=0;
// States of the status display (board). "Takeout" = status contains takeout but not finished; "running" = status Takeout in progress / Takeout started.
//  Status                        Throws  Page waits for takeout    Display / behaviour
//  Throw                         any     –                         BEREIT (at fps < 5 ERKENNUNG HÄNGT)
//  Takeout, one dart expected    0       no (kamWuerfe 0)          KURZ WARTEN (hand or motion, no throw yet; bull-off: only in the throwing phase)
//  Takeout                       > 0     yes                       PFEILE ZIEHEN; if a complete visit exceeds BM_TAKEOUT_HAENGT_MS, the page carries on itself (bmTakeoutHaengt)
//  Takeout finished              0      –                          BEREIT
//  running=false                 –      –                          ERKENNUNG GESTOPPT
// KURZ WARTEN and the 5-s case exclude each other: the first applies only without a pending takeout, the second only with one.
function bmTakeoutOffen(z){ return /takeout/i.test(z.status||'')&&!/finish/i.test(z.status||'') }
function bmKurzWarten(z){ if(!z.running||!bmTakeoutOffen(z)||bmAnzahl(z)!==0||kamWuerfe>0) return false;
  if(typeof AB!=='undefined'&&AB) return AB.phase==='wirft';
  const v=f=>{ try{ return f() }catch(e){ return undefined } };
  const ist=f=>v(f)===true;
  return ist(()=>spielLaeuft)&&!v(()=>spielVorbei)&&!v(()=>gesperrt)&&!v(()=>wartenAufZiehen)&&!v(()=>anwurfWartet)&&!!$('stat').hidden&&!$('setup').classList.contains('an')&&!v(()=>P().bot||P().fern) }
function bmAnzeige(z){ const wurf=/^throw$/i.test(z.status||''), steht=bmSteht&&wurf, kurz=bmKurzWarten(z); kam(z.running&&!steht&&!kurz?'an':'halb', !z.running?Sprache.t('ERKENNUNG GESTOPPT'):kurz?Sprache.t('KURZ WARTEN'):bmTakeoutOffen(z)?Sprache.t('PFEILE ZIEHEN'):/takeout/i.test(z.status||'')?Sprache.t('BEREIT'):steht?Sprache.t('ERKENNUNG HÄNGT'):Sprache.t('BEREIT')) }
// Takeout hangs (board): if the board reports "Takeout in progress" (or "Takeout started") for longer than BM_TAKEOUT_HAENGT_MS while the page waits for the takeout, the page carries on itself:
// same path as a real takeout (bmZustand with 0 throws → bmGezogen), then POST /api/reset so the detection is free again. The late "Takeout finished" does not count a second time.
// Plain status "Takeout" (darts in the board) stays untouched: the player needs any amount of time to pull them there.
const BM_TAKEOUT_HAENGT_MS=5000;
let bmTakeoutTimer=0, bmTakeoutAuto=-1;   // Auto: -1 off, otherwise the number of throws the board still reported after the self-advance
function bmTakeoutLaeuft(z){ return !!z&&!!z.running&&/takeout.*(progress|start)/i.test(z.status||'')&&!/finish/i.test(z.status||'') }
function bmTakeoutWartet(){ const v=f=>{ try{ return f() }catch(e){ return false } }; return kamWuerfe>0||v(()=>wartenAufZiehen)||v(()=>anwurfWartet) }
function bmTakeoutPruefen(z){ const lauf=bmTakeoutLaeuft(z);
  if(!lauf){ clearTimeout(bmTakeoutTimer); bmTakeoutTimer=0 } else if(!bmTakeoutTimer) bmTakeoutTimer=setTimeout(bmTakeoutHaengt,BM_TAKEOUT_HAENGT_MS);
  if(bmTakeoutAuto<0) return false;
  const n=Math.min(bmAnzahl(z),9);
  if(n===0){ bmTakeoutAuto=-1; return false }
  if(lauf) return true;   // Board still reports the old takeout: count nothing twice
  kamWuerfe=Math.min(n,bmTakeoutAuto); bmTakeoutAuto=-1; return false }
function bmTakeoutHaengt(){ bmTakeoutTimer=0; const z=bmLetzter;
  if(!bmTakeoutLaeuft(z)||Date.now()-bmLetzterZeit>=BM_TOT_MS||!bmTakeoutWartet()||(typeof AB!=='undefined'&&AB)||fehlMoeglich()) return;
  // Only a complete visit may be ended by this timer. With 1-2 darts "Takeout in progress" is a hand or phantom in the picture (the player still throws);
  // a real takeout then arrives as "Takeout finished" or as the watchdog reset after a takeout (bmZustand).
  const n=Math.min(bmAnzahl(z),9);
  bmZustand(Object.assign({},z,{status:'Throw',event:'Takeout hängt',numThrows:0,throws:[]})); bmTakeoutAuto=n;
  fetch('http://'+adresse()+'/api/reset',{method:'POST'}).catch(()=>{}) }
function bmFpsMelden(fps){ const frisch=bmLetzter&&Date.now()-bmLetzterZeit<BM_TOT_MS, z=frisch?bmLetzter:null, war=bmSteht, belegt=typeof bmBelegt==='function'&&bmBelegt();
  const tief=!!z&&!belegt&&!!z.running&&/^throw$/i.test(z.status||'')&&fps!==null&&fps<BM_FPS_MIN;
  bmFpsTief=tief?(bmFpsTief||Date.now()):0; bmSteht=tief&&Date.now()-bmFpsTief>=BM_FPS_TIEF_MS; if(z&&war!==bmSteht) bmAnzeige(z) }
function bmFpsPruefen(){ if(bmFpsLaeuft||Date.now()<bmFpsNaechste) return; bmFpsLaeuft=true; bmFpsNaechste=Date.now()+BM_FPS_MS; const c=new AbortController(), t=setTimeout(()=>c.abort(),BM_ABFRAGE_TIMEOUT_MS);
  fetch('http://'+adresse()+'/api/state/stats',{cache:'no-store',signal:c.signal}).then(r=>r.ok?r.json():null).then(s=>({s})).catch(()=>null).then(a=>{ clearTimeout(t); bmFpsLaeuft=false; if(a) bmFpsMelden(a.s&&typeof a.s.fps==='number'&&Number.isFinite(a.s.fps)?a.s.fps:null) }) }   // Network errors and timeouts (a=null) leave the state as it is; only 404 or a missing number reset it
function bmZustand(z){
  const vorStatus=bmVorStatus; bmVorStatus=z.status||'';
  bmLetzter=z; bmLetzterZeit=Date.now(); bmAnzeige(z);
  if(bmTakeoutPruefen(z)) return;
  const liste=Array.isArray(z.throws)?z.throws:[], n=Math.min(bmAnzahl(z),liste.length,9);   // numThrows comes from outside (also 1e9): never above the delivered throws, never above 9
  if(n===0&&kamWuerfe>0&&bmResetOffen(z,vorStatus)){ kamWuerfe=0; if(bmEigen) bmAbprall=G.aufnahme; return }   // Manual reset: visit stays open, no takeout
  if(n===0&&kamWuerfe>0&&bmTakeoutLaeuft(z)&&fehlMoeglich()) return;   // "Takeout in progress/started" with 0 throws and 1-2 darts of the visit: hand or phantom, not yet a takeout ("finished" counts)
  if(n===0&&bmAbprallGezogen(z)) kamWuerfe=1;   // the pull of a bounce-out visit goes the way of every pull
  if(n<kamWuerfe){ kamWuerfe=n; if(n===0&&window.Konto) Konto.tempoFrei(TW); if(n===0) bmGezogen(); return }
  // Busy (rest check, calibration, dialog): throws stay open, kamWuerfe does not count on; the waiting display reads them after the run (nachholen)
  if(n>kamWuerfe){ for(let i=kamWuerfe;i<n;i++){ if(bmBelegt()) break; const f=feldAusBM(liste[i]); kamWuerfe=i+1; bmAbprall=null; const sperre=wurfSperre(); if(sperre){ kam('halb',sperre); continue }
      if(!spielLaeuft||!P()||P().bot) continue; if(f){ const tv=TW.length, tf=window.TD&&tdKopie(f); dart(f); window.TD&&tdWurf(i+1,tf,tv); window.Konto&&Konto.tempoWurf(TW,tv) } else kam('halb',Sprache.t('FELD UNBEKANNT {feld}, BITTE TIPPEN',{feld:String(JSON.stringify(liste[i])).slice(0,48)})) } } }

// ---------- Statistics ----------
const heat=$('heat');
function heatmap(w){
  // Board in greyscale
  heat.innerHTML=''; el('circle',{r:236,fill:'#0d0d0d'},heat); el('circle',{r:R.do,fill:'#161616'},heat);
  ORDER.forEach((n,i)=>{ const a1=i*18-9,a2=a1+18,d=i%2===0; [[R.bo,R.ti],[R.to,R.di]].forEach(([a,b])=>sektor(heat,a,b,a1,a2,d?'#17191d':'#222'));
    [[R.ti,R.to],[R.di,R.do]].forEach(([a,b])=>sektor(heat,a,b,a1,a2,d?'#262626':'#303030'));
    const[x,y]=pol(203,i*18); const t=el('text',{x,y:y+10,'text-anchor':'middle','font-size':28,'font-family':'Barlow Condensed, Arial Narrow, sans-serif',fill:'#9a9a9a'},heat); t.textContent=n });
  el('circle',{r:R.bo,fill:'#2a2a2a'},heat); el('circle',{r:R.bi,fill:'#3a3a3a'},heat);
  const dr=el('g',{stroke:'#555','stroke-width':.7,fill:'none'},heat); [R.bi,R.bo,R.ti,R.to,R.di,R.do].forEach(r=>el('circle',{r},dr));
  ORDER.forEach((n,i)=>{ const[x1,y1]=pol(R.bo,i*18-9),[x2,y2]=pol(R.do,i*18-9); el('line',{x1,y1,x2,y2},dr) });
  // Classic heatmap: sum up the density, then colour blue-cyan-green-yellow-orange-red
  const c=$('heatC'), g=c.getContext('2d'); g.clearRect(0,0,480,480); if(!w.length) return;
  const roh=document.createElement('canvas'); roh.width=roh.height=480; const r=roh.getContext('2d');
  w.filter(x=>Number.isFinite(x.x)&&Number.isFinite(x.y)).forEach(x=>{ const gr=r.createRadialGradient(x.x+240,x.y+240,0,x.x+240,x.y+240,20); gr.addColorStop(0,'rgba(0,0,0,.32)'); gr.addColorStop(1,'rgba(0,0,0,0)');
    r.fillStyle=gr; r.fillRect(x.x+220,x.y+220,40,40) });
  const pal=document.createElement('canvas'); pal.width=256; pal.height=1; const pg=pal.getContext('2d'), lg=pg.createLinearGradient(0,0,256,0);
  [[0,'#1446ff'],[.22,'#00d0ff'],[.45,'#2bff6a'],[.65,'#ffe600'],[.82,'#ff7a00'],[1,'#ff1a1a']].forEach(([o,f])=>lg.addColorStop(o,f)); pg.fillStyle=lg; pg.fillRect(0,0,256,1);
  const P8=pg.getImageData(0,0,256,1).data, bild=r.getImageData(0,0,480,480), d=bild.data; let max=1;
  for(let i=3;i<d.length;i+=4) if(d[i]>max) max=d[i];
  for(let i=0;i<d.length;i+=4){ const a=d[i+3]; if(!a) continue; const k=Math.min(255,Math.round(a/max*255)), j=k*4;
    d[i]=P8[j]; d[i+1]=P8[j+1]; d[i+2]=P8[j+2]; d[i+3]=Math.min(235,40+k*1.1) }
  g.putImageData(bild,0,0) }
let statTab=-1;
function statistikZeigen(){ if(!spielLaeuft){ (window.verlassenFrei&&verlassenFrei(),location.href=AUSWAHL); return }
  meldungWeg(); if(!korrOffen) korrAus();   // an open correction keeps its follow-up: OK still ends it after the window
  const min=Math.max(1,Math.round((Date.now()-START)/60000)), darts=runde.reduce((a,p)=>a+p.st.darts,0);
  $('stUnter').textContent=Sprache.t('{namen}  ·  {min} MIN  ·  {darts} DARTS',{namen:runde.map(p=>p.name.toUpperCase()).join(' & '),min,darts});
  $('stTabs').innerHTML=`<button data-i="-1"><span>${Sprache.t('Gesamt')}</span></button>`+runde.map((p,i)=>`<button data-i="${i}"><span data-t-aus>${esc(p.name)}</span></button>`).join('');
  $('stWeiter').hidden=!!sieger; $('stat').hidden=false; statTabZeigen(-1) }
function statTabZeigen(i){ statTab=i; document.querySelectorAll('#stTabs button').forEach(b=>b.classList.toggle('an',+b.dataset.i===i));
  const liste=i<0?runde:[runde[i]], sum=k=>liste.reduce((a,p)=>a+p.st[k],0), runden=liste.reduce((a,p)=>a+rundenVon(p),0);
  const mprW=runden?Sprache.zahl(sum('marks')/runden,ZAHL2):Sprache.zahl(0,ZAHL2);
  if(i<0){ const best=runde.slice().sort((a,b)=>b.st.marks/Math.max(1,rundenVon(b))-a.st.marks/Math.max(1,rundenVon(a)))[0];
    $('stHero').innerHTML=`<div><small>${Sprache.t('SIEGER')}</small><b class="gruen"${sieger?' data-t-aus':''}>${sieger?esc(sieger.name).toUpperCase():Sprache.t('OFFEN')}</b><em>${sieger?Sprache.t('{n} PUNKTE',{n:sieger.punkte}):Sprache.t('SPIEL LÄUFT NOCH')}</em></div>
      <div><small>${Sprache.t('BESTE MPR')}</small><b>${best?mpr(best):Sprache.zahl(0,ZAHL2)}</b><em data-t-aus>${best?esc(best.name).toUpperCase():''}</em></div>
      <div><small>${Sprache.t('RUNDEN')}</small><b>${RUNDE}</b><em>${cut()?Sprache.t('CUT-THROAT'):Sprache.t('STANDARD')}</em></div>` }
  else { const p=runde[i];
    $('stHero').innerHTML=`<div><small>${Sprache.t('MPR')}</small><b>${mpr(p)}</b><em>${Sprache.t('MARKS PRO RUNDE')}</em></div>
      <div><small>${Sprache.t('PUNKTE')}</small><b class="gruen">${p.punkte}</b><em>${p===sieger?Sprache.t('SIEGER'):cut()?Sprache.t('WENIGER IST BESSER'):''}</em></div>
      <div><small>${Sprache.t('FELDER ZU')}</small><b>${FELDER.filter(n=>(p.marks[n]||0)>=3).length} / 7</b><em>${Sprache.t('{n} VON 21 MARKS',{n:marksSumme(p)})}</em></div>` }
  const neben=liste.reduce((a,p)=>a+p.st.wuerfe.filter(w=>!FELDER.includes(w.n!=null?w.n:feldAusMm(w.x,w.y).n)).length,0);
  const z=[[Sprache.t('MPR'),mprW,''],[Sprache.t('MARKS'),sum('marks'),'gruen'],[Sprache.t('TRIPLES'),sum('triples'),''],[Sprache.t('BULLS'),sum('bulls'),''],[Sprache.t('DARTS'),sum('darts'),''],[Sprache.t('RUNDEN'),runden,''],[Sprache.t('PUNKTE'),liste.reduce((a,p)=>a+p.punkte,0),''],[Sprache.t('NEBEN CRICKET'),neben,'rot']];
  $('stZahlen').innerHTML=z.map(([l,v,c],k)=>`<div class="st-zahl ${c}"><small>${l}</small><b style="animation-delay:${k*35}ms">${v}</b></div>`).join('');
  const felder=FELDER.map(n=>[n,liste.reduce((a,p)=>a+(p.st.felder[n]||0),0)]), max=Math.max(1,...felder.map(x=>x[1]));
  $('stFelder').innerHTML=felder.map(([n,v])=>`<div>${n===25?'BULL':n}<span class="balken"><i style="width:${v/max*100}%"></i></span><span>${Sprache.t('{n} MARKS',{n:v})}</span></div>`).join('');
  $('stVergleich').hidden=i>=0;
  $('stTabelle').innerHTML='<div class="z k"><span>'+Sprache.t('SPIELER')+'</span><span>'+Sprache.t('PUNKTE')+'</span><span>'+Sprache.t('MPR')+'</span><span>'+Sprache.t('MARKS')+'</span><span>'+Sprache.t('TRIPLES')+'</span><span>'+Sprache.t('SIEGE')+'</span></div>'+
    runde.map(p=>`<div class="z${p===sieger?' sieg':''}"><b data-t-aus>${esc(p.name)}</b><span>${p.punkte}</span><span>${mpr(p)}</span><span>${p.st.marks}</span><span>${p.st.triples}</span><span>${p.bot?Sprache.t('BOT'):(D.profile[p.profil]?D.profile[p.profil].siege:0)}</span></div>`).join('');
  heatmap(liste.flatMap(p=>p.st.wuerfe)) }
$('stTabs').onclick=e=>{ const b=e.target.closest('button'); if(b) statTabZeigen(+b.dataset.i) };
// Back from the statistics or the start window: what still waits for the player is shown again
function fensterZu(){ if(sieger){ if(endeBand) endeBand() } else if(SIEGWARTET) siegHalten(SIEGWARTET); else if(botHalt&&!korrOffen&&P().bot) botAnhalten(); else if(aufnBandOffen()) aufnBand() }
$('stWeiter').onclick=()=>{ $('stat').hidden=true; fensterZu() };
$('stNeu').onclick=()=>{ $('stat').hidden=true; setupZeigen() };

// ---------- Operation ----------
$('btnMiss').onclick=()=>{ if(korrIdx>=0) korrigieren(korrIdx,{n:0,m:0}); else{ dart({n:0,m:0}) } };
// Full visit: a second tap on the chosen field does not clear the selection, otherwise the next tap on the board already counts for the next visit
$('wuerfe').onclick=e=>{ const w=e.target.closest('.wurf'); if(!w||gesperrt||botLaeuft) return; const i=[...$('wuerfe').children].indexOf(w);
  if(korrIdx===i&&G.aufnahme.length>=3) return;
  if(!G.aufnahme[i]||korrIdx===i){ korrWahlAus(); zeigen(); return } korrIdx=i; document.body.classList.add('korrektur'); zeigen() };
$('btnUndo').onclick=()=>zurueck();   // via the variable: the save wrapper at the page end must see the click
// Hang: if the first dart misses and the camera does not recognise it, "Aufnahme fertig" had no effect on an empty visit. Now the button (only on the own turn) books three misses and passes on, without a prompt; ZURÜCK takes back the last one. Never automatic at the takeout: the board reports takeouts even without darts.
function weiterKnopf(){ if(spielLaeuft&&!sieger&&!botLaeuft&&!gesperrt&&!korrOffen&&!P().bot&&!P().fern&&!P().raus&&!(typeof AUSLOS!=='undefined'&&AUSLOS)&&!(typeof SIEGWARTET!=='undefined'&&SIEGWARTET)) for(let i=G.aufnahme.length;i<3;i++) dart({n:0,m:0});
  aufnahmeEnde() }
$('btnNext').onclick=()=>{ if(korrOffen) return korrOk(); if(botHalt&&spielLaeuft&&P().bot) return botWeiter(); if(!botLaeuft&&!gesperrt) weiterKnopf() };
$('erg').onclick=e=>{ const b=e.target.closest('button'); if(botHalt&&spielLaeuft&&P().bot) return botWeiter(); if(!sieger) return;
  if(b&&b.id==='fOk'){ meldungWeg(); statistikZeigen() } else if(b&&b.id==='fNeu'){ meldungWeg(); setupZeigen() } };
document.addEventListener('keydown',e=>{ if(e.key==='Escape'&&$('setup').classList.contains('an')&&!/INPUT/.test(e.target.tagName)){ setupZu(); return }
  if(e.key==='Escape'&&$('einst').classList.contains('an')){ einstZu(); return }
  if($('einst').classList.contains('an')||!$('stat').hidden||$('setup').classList.contains('an')||/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
  if(sieger){ if(e.key==='Enter'){ e.preventDefault(); meldungWeg(); statistikZeigen() } return }
  if(e.key==='Escape'){ if(korrIdx>=0){ korrWahlAus(); zeigen() } return }
  if(korrOffen){ if(e.key==='Enter'||e.key===' '){ e.preventDefault(); korrOk() } return }
  if(e.key==='Enter'||e.key===' '){ e.preventDefault(); $('btnNext').click() } else if(e.key==='Backspace'){ e.preventDefault(); zurueck() } else if(e.key==='m'||e.key==='M'){ $('btnMiss').click() } });

// ---------- Start window ----------
const ichAus=new Set();   // own player taken out of this game: in memory only, back after reloading
function setupZeigen(){ const t=teilnehmer(), schonOffen=$('setup').classList.contains('an');
  $('sListe').innerHTML=D.profile.map((x,i)=>{ const eigen=typeof Konto!=='undefined'&&Konto.istEigen&&Konto.istEigen(x.name), fest=eigen||typeof Konto!=='undefined'&&!!Konto.kontoFuer&&!!Konto.kontoFuer(x.name);
    if(ichAus.has(i)||!D.mit.includes(i)&&!eigen) return '';  // only those who play along (the own player stays to be brought back); earlier players no longer appear as suggestions in between
    const mit=D.mit.includes(i), key='p'+i, nr=mit?t.findIndex(y=>y.key===key)+1:'';
    return `<div class="sp-zeile${mit?' mit':''}">${mit?`<span class="mitknopf">${nr}</span>`:`<button class="mitknopf" data-mit="${i}" aria-label="${Sprache.t('Mitspielen lassen')}">+</button>`}
      <input class="sp-name${fest?' eigen':''}" data-name="${i}" value="${esc(anzeigeName(x.name))}" maxlength="24" autocomplete="off" spellcheck="false"${fest?` readonly aria-label="${Sprache.t('Name aus dem Konto')}" title="${Sprache.t('Name aus dem Konto, nicht änderbar')}"`:` aria-label="${Sprache.t('Name')}"`}>
      <div></div><div class="sp-high"><small>${Sprache.t('SIEGE')}</small><b>${x.siege||0}</b></div><button class="sp-weg" type="button" data-ichweg="${i}" aria-label="${Sprache.t('Aus diesem Spiel nehmen')}">×</button></div>` }).join('')+
    BOTS.map(b=>{ const key='b'+b.id, nr=t.findIndex(y=>y.key===key)+1;
    return `<div class="sp-zeile mit"><button class="mitknopf bot" disabled title="${Sprache.t('Bot')}">${nr}</button>
      <div class="sp-name fest" data-t-aus>${esc(b.name)}<span class="sp-st"><button data-st="${b.id}" data-d="-1" aria-label="${Sprache.t('Average niedriger')}">−</button><b>${b.stufe}+</b><button data-st="${b.id}" data-d="1" aria-label="${Sprache.t('Average höher')}">+</button></span></div>
      <div></div><button class="sp-weg" data-weg="${b.id}" aria-label="${Sprache.t('Bot entfernen')}">×</button></div>` }).join('');
  [['sVariante','variante'],['sLimit','limit']].forEach(([id,k])=>document.querySelectorAll('#'+id+' button').forEach(b=>b.classList.toggle('an',String(E()[k])===b.dataset.v)));
  const k=$('sKam'); k.setAttribute('aria-checked',kameraAktiv()?'true':'false'); k.disabled=boardDa===false;
  k.querySelector('span').textContent=boardDa===false?Sprache.t('ERKENNUNG LÄUFT NICHT, EINTRAGEN PER TIPPEN'):Sprache.t('KAMERA-ERKENNUNG AUF DIESEM PC');
  $('sListe').classList.toggle('rein',!schonOffen);
  const hinweis=t.length<2?Sprache.t('MINDESTENS 2 SPIELER ODER BOTS'):t.length>8?Sprache.t('HÖCHSTENS 8 SPIELER UND BOTS'):'';
  $('sHinweis').textContent=hinweis; $('sLos').disabled=!!hinweis; $('sBot').disabled=t.length>=8;
  $('setup').classList.add('an') }
['sVariante','sLimit'].forEach(id=>document.querySelectorAll('#'+id+' button').forEach(b=>b.onclick=()=>{
  if(id==='sVariante') E().variante=b.dataset.v; else E().limit=+b.dataset.v; einstMerken(); setupZeigen() }));
$('sListe').onclick=e=>{ const b=e.target.closest('button'); if(!b) return;
  if(b.dataset.ichweg!=null){ const i=+b.dataset.ichweg; D.mit=D.mit.filter(x=>x!==i); ichAus.add(i); speichern(); setupZeigen(); return }
  if(b.dataset.mit!=null){ const i=+b.dataset.mit; D.mit=D.mit.includes(i)?D.mit.filter(x=>x!==i):D.mit.concat(i); speichern(); setupZeigen() }
  else if(b.dataset.st!=null){ const bot=BOTS.find(x=>x.id===+b.dataset.st); if(bot){ const i=BOT_STUFEN.indexOf(bot.stufe)+(+b.dataset.d); bot.stufe=BOT_STUFEN[Math.max(0,Math.min(BOT_STUFEN.length-1,i))]; botNamen() } setupZeigen() }
  else if(b.dataset.weg!=null){ BOTS=BOTS.filter(x=>x.id!==+b.dataset.weg); botNamen(); setupZeigen() } };
$('sListe').oninput=e=>{ const i=e.target.dataset.name; if(i==null||e.target.readOnly) return; D.profile[+i].name=e.target.value.slice(0,24); speichern() };
$('sListe').addEventListener('focusout',e=>{ const i=e.target.dataset.name; if(i==null||e.target.readOnly) return; if(!e.target.value.trim()){ D.profile[+i].name='Spieler '+(+i+1); setupZeigen() } speichern() });
$('sListe').onkeydown=e=>{ if(e.key==='Enter'&&e.target.dataset.name!=null) e.target.blur() };
// New profile: without a name "Spieler n", with the name of the fellow players with an account (see assets/spieler-neu.js)
function profilNeu(name){ D.profile.push(neuesProfil(name||'Spieler '+(D.profile.length+1))); D.mit.push(D.profile.length-1); speichern(); setupZeigen();
  const f=document.querySelector(`[data-name="${D.profile.length-1}"]`); if(f){ f.focus(); f.select() } }
$('sNeu').onclick=()=>SpielerNeu.oeffnen({ ohneKonto:()=>profilNeu(), mitKonto:(n,k)=>profilNeu(Konto.gastProfil(n,k,D.profile.map(p=>p.name))) });
$('sBot').onclick=()=>{ if(teilnehmer().length>=8) return; botNr++; BOTS.push({ id:botNr, stufe:50, name:'' }); botNamen(); setupZeigen() };
$('sKam').onclick=()=>{ if(boardDa===false) return; E().kam=+E().kam===1?0:1; setupZeigen(); kameraStart() };
function setupZu(){ if(spielLaeuft){ $('setup').classList.remove('an'); fensterZu() } else (window.verlassenFrei&&verlassenFrei(),location.href=AUSWAHL) }
$('setupZu').onclick=setupZu;
// Training data (assets/trainingsdaten.js): hooks are thin and must never disturb the game (try/catch). Players with an account and consent: images per recognised dart, upload at the end of the visit; bots never
const tdSpieler=p=>({ name:p.name, konto:p.bot||p.fern?null:Konto.kontoFuer(p.name), eigen:!!Konto.istEigen(p.name), bot:!!p.bot, fern:!!p.fern });
const tdKopie=f=>f?{ n:f.n, m:f.m, x:f.x, y:f.y }:null;
function tdWurf(n,f,vor){ try{ if(window.TD&&f&&TW.length>vor) TD.wurf(tdSpieler(P()),n,G.aufnahme.length-1,f) }catch(e){} }
function tdEnde(p,aufnahme){ try{ if(window.TD&&p) TD.ende(tdSpieler(p),aufnahme.slice()) }catch(e){} }
// Game end in the middle of a visit: the winning dart reaches the buffer only after dart(), so upload in the next microtask
function tdSieg(){ try{ const p=P(), a=G.aufnahme.slice(); if(window.TD&&p&&a.length) Promise.resolve().then(()=>tdEnde(p,a)) }catch(e){} }
function tdAnzeigen(){ try{ if(window.TD) TD.anzeigen() }catch(e){} }
function tdStart(){ try{ if(window.TD&&window.Konto) TD.start({ adresse, boardOk:()=>!!bmBasis&&boardDa!==false&&+E().kam===1, spieler:()=>spielLaeuft?runde.map(tdSpieler):[], anzeige:[$('kopfTd'),$('kopfTdTr')] }) }catch(e){} }
tdStart();
// Detection source (assets/erkennung.js): switch only between games or on loss, never in the middle of a visit; neu() reconnects after a switch between games
if(window.ERK) ERK.start({ zustand:()=>({ laeuft:spielLaeuft&&!(typeof spielVorbei!=='undefined'&&spielVorbei)&&!(typeof sieger!=='undefined'&&sieger), verbunden:!!bmBasis&&boardDa===true, wuerfe:kamWuerfe }),
  neu:()=>{ wsNr++; bmBasis=false; kamWuerfe=0; boardDa=null; kam('halb',Sprache.t('VERBINDET NEU ...')); kameraStart() } });
{ const kamOhneTd=kam, boardOhneTd=boardAnzeige; kam=function(){ kamOhneTd.apply(this,arguments); tdAnzeigen() }; boardAnzeige=function(){ boardOhneTd.apply(this,arguments); tdAnzeigen() } }   // Board status changes: re-evaluate the dot
$('sLos').onclick=()=>{ const t=teilnehmer(); if(t.length<2||t.length>8) return; botStopp(); meldungWeg(); alteTimerAus();
  runde=t.map(neuerSpieler); dranIdx=0; G={ aufnahme:[], ev:[] }; VOR=null; LETZTE=FUELL=null; HALTEN=SIEGWARTET=false; sieger=null; gesperrt=false; spielLaeuft=true; TW.length=0; START=Date.now(); RUNDE=1; korrAus(); if(window.TD) TD.matchStart();
  $('setup').classList.remove('an'); speichern(); audio();
  zeigen(); nameWechsel(); sage('Game on!'); if(P().bot) botZug() };
// For the automatic tests
window.CRICKET={ E, get runde(){ return runde }, get sieger(){ return sieger }, get G(){ return G }, get RUNDE(){ return RUNDE }, P, BOTS:()=>BOTS };

// Preview for screenshots: ?demo=setup, 2, 4, zu, sieg, statistik. Saves nothing.
{ const demo=new URLSearchParams(location.search).get('demo');
  if(demo){ speichern=function(){}; einstMerken=function(){};
    D={ profile:[{name:'Alex',siege:4},{name:'Lena',siege:2},{name:'Max',siege:1}], mit:demo==='4'?[0,1,2]:[0,1] };
    if(demo==='4'||demo==='setup'){ BOTS=[{ id:1, name:'BOT 60+', stufe:60 }]; botNr=1 }
    if(demo==='setup') setupZeigen();
    else { $('sLos').click(); const r=runde;
      if(demo==='2'||demo==='zu'){ r[0].marks={20:3,19:2,18:1}; r[0].punkte=40; r[1].marks={20:3,19:3,17:1,25:1}; r[1].punkte=19; RUNDE=5; r[0].st.runden=4; r[1].st.runden=4; r[0].st.marks=11; r[1].st.marks=12 }
      if(demo==='2'){ dart({n:19,m:1}); dart({n:18,m:3}); meldungWeg() }
      if(demo==='zu'){ dart({n:18,m:3}) }
      if(demo==='4'){ r[0].marks={20:3,19:3,18:2,16:1}; r[0].punkte=60; r[1].marks={20:3,19:1,17:3,25:2}; r[1].punkte=34; r[2].marks={20:3,18:3,15:2}; r[2].punkte=18; r[3].marks={20:3,19:3,16:3}; r[3].punkte=48;
        RUNDE=7; r.forEach(p=>{ p.st.runden=6; p.st.marks=marksSumme(p)+2 }); dart({n:18,m:1}); meldungWeg() }
      if(demo==='sieg'){ r[0].marks={20:3,19:3,18:3,17:3,16:3,15:3,25:1}; r[0].punkte=95; r[1].marks={20:3,19:3,18:2,17:1}; r[1].punkte=40; RUNDE=11; r[0].st.runden=10; r[1].st.runden=10; r[0].st.marks=33; r[1].st.marks=21;
        dart({n:25,m:2,x:1,y:2}) }
      if(demo==='statistik'){ r.forEach((p,k)=>{ for(let i=0;i<45;i++){ const z=[[20,3],[20,1],[19,3],[19,1],[18,1],[17,2],[25,1],[25,2],[5,1],[1,1],[16,1],[15,3]][Math.floor(Math.random()*12)];
          const f={n:z[0],m:z[1]}; const[x,y]=mmAusFeld(f); f.x=x; f.y=y; dartWerten(p,f) } p.st.runden=15 });
        r[0].marks={20:3,19:3,18:3,17:3,16:3,15:3,25:3}; r[0].punkte=120; RUNDE=15; sieger=r[0]; statistikZeigen() } } }
  else { runde=teilnehmer().map(neuerSpieler); zeigen(); setupZeigen() } }
boardPruefen();

// ---------- Secure leaving: a logo click asks first, reload/close shows the browser prompt ----------
(function(){
  let frei=false;
  const aktiv=()=>{ const s=document.getElementById('setup'), st=document.getElementById('stat'); return !frei&&!!s&&!s.classList.contains('an')&&(!st||st.hidden) };
  window.addEventListener('beforeunload',e=>{ if(aktiv()){ e.preventDefault(); e.returnValue='' } });
  const dlg=document.createElement('div'); dlg.className='schleier'; dlg.id='verlDlg';
  dlg.innerHTML='<div class="dialog klein" role="dialog" aria-labelledby="verlTitel"><div class="titel kurz"><h2 id="verlTitel">'+Sprache.t('<span>Spiel wirklich</span> verlassen?')+'</h2></div>'+
    '<div class="inhalt"><p class="v-text">'+Sprache.t('Das laufende Spiel wird beendet. Namen und Siege bleiben gespeichert, der Spielstand dieses Spiels geht verloren.')+'</p>'+
    '<div class="v-knoepfe"><button type="button" id="verlNein">'+Sprache.t('WEITERSPIELEN')+'</button><button type="button" class="rot" id="verlJa">'+Sprache.t('VERLASSEN')+'</button></div></div></div>';
  document.body.appendChild(dlg);
  let ziel='./', aktion=null;
  const zu=()=>{ dlg.classList.remove('an'); aktion=null };
  window.verlassenFrage=cb=>{ aktion=cb||null; ziel=AUSWAHL; dlg.classList.add('an'); document.getElementById('verlNein').focus() };
  window.verlassenFrei=()=>{ frei=true };
  document.getElementById('verlNein').onclick=zu;
  document.getElementById('verlJa').onclick=()=>{ frei=true; const a=aktion; dlg.classList.remove('an'); aktion=null; if(a){ frei=false; a() } else location.href=ziel };
  dlg.addEventListener('click',e=>{ if(e.target===dlg) zu() });
  document.addEventListener('keydown',e=>{ if(dlg.classList.contains('an')){ if(e.key==='Escape'){ e.preventDefault(); e.stopImmediatePropagation(); zu() } else if(e.key==='Enter'){ e.preventDefault(); e.stopImmediatePropagation(); document.getElementById('verlJa').click() } } },true);
  const logo=document.querySelector('.kopfleiste .logo');
  if(logo) logo.addEventListener('click',e=>{ if(!aktiv()) return; e.preventDefault(); ziel=logo.getAttribute('href')||'./'; dlg.classList.add('an'); document.getElementById('verlNein').focus() });
  // Do not ask on deliberate leaving via statistics/selection links
  document.addEventListener('click',e=>{ const a=e.target.closest('a[href]'); if(a&&a!==logo&&!a.target) frei=true },true);
})();

// Show the playing area as soon as the game starts
{ const los=document.getElementById('sLos'); if(los) los.addEventListener('click',()=>{ if(!los.disabled) document.documentElement.classList.remove('vorstart') }) }

// Control detection with a confirmation prompt and waiting indicator (calibrate, restart)
(()=>{ const d=document.createElement('div'); d.className='schleier'; d.id='bmDlg';
  d.innerHTML='<div class="dialog klein" role="dialog" aria-labelledby="bmTitel"><div class="titel kurz"><h2 id="bmTitel"></h2></div>'+
    '<div class="inhalt"><div class="bm-warte" hidden><i></i></div><p class="v-text" id="bmText"></p>'+
    '<div class="v-knoepfe" id="bmKnoepfe"><button type="button" id="bmNein">ABBRECHEN</button><button type="button" class="rot" id="bmJa"></button></div></div></div>';
  document.body.appendChild(d);
  const q=id=>d.querySelector('#'+id), warteEl=d.querySelector('.bm-warte'); let laeuft=false, aktion=null, zuTimer=null, haltBis=0;
  // Status line at the top right: while a calibration runs (and briefly after), no camera event overwrites the text
  const stat=kam; kam=function(led,text){ if(laeuft||Date.now()<haltBis) return; stat(led,text) };
  const AKT={
    kal:{ titel:Sprache.t('<span>Kalibrieren</span>?'), text:Sprache.t('Bitte vorher alle Pfeile aus dem Board ziehen. Die Kameras werden neu ausgerichtet, das dauert einen Moment.'), knopf:Sprache.t('KALIBRIEREN'), warte:Sprache.t('<span>Kalibriert</span> ...'), schritte:[['POST','/api/config/calibration/auto?distortion=true']] },
    neu:{ titel:Sprache.t('<span>Neu</span> starten?'), text:Sprache.t('Die Erkennung wird gestoppt und wieder gestartet. Das dauert ein paar Sekunden.'), knopf:Sprache.t('NEU STARTEN'), warte:Sprache.t('<span>Startet</span> neu ...'), schritte:[['PUT','/api/stop'],['PUT','/api/start']] } };
  const zu=()=>{ if(laeuft) return; clearTimeout(zuTimer); d.classList.remove('an'); aktion=null };
  const zeige=art=>{ aktion=AKT[art]; clearTimeout(zuTimer); q('bmTitel').innerHTML=aktion.titel; q('bmText').textContent=aktion.text;
    q('bmJa').textContent=aktion.knopf; q('bmJa').hidden=false; q('bmNein').textContent='ABBRECHEN'; q('bmKnoepfe').hidden=false; warteEl.hidden=true;
    d.classList.add('an'); q('bmNein').focus() };
  const warte=ms=>new Promise(r=>setTimeout(r,ms));
  // Abort after KAL_HTTP_MS: a restart of the external detection in the middle of a run left fetch hanging without an answer, laeuft stayed set and bmZustand skipped every throw
  // State queries 5 s; the steps (calibration POST answers only after "Calibration finished", PUT stop/start) 60 s: catches hangs after a detection restart, does not abort a real calibration
  const KAL_HTTP_MS=5000, KAL_SCHRITT_MS=60000, hole=(opt,pfad,ms=KAL_HTTP_MS)=>{ const ac=new AbortController(), t=setTimeout(()=>ac.abort(),ms); return fetch('http://'+adresse()+pfad,{...opt,signal:ac.signal}).finally(()=>clearTimeout(t)) };
  async function bereit(maxMs){ const ende=Date.now()+maxMs; while(Date.now()<ende){
      try{ const z=await (await hole({cache:'no-store'},'/api/state')).json(); if(z&&z.running) return true }catch(e){} await warte(1000) } return false }
  async function schritte(a){ laeuft=true; let ok=true;
    try{ for(const [m,p] of a.schritte){ const r=await hole({method:m},p,KAL_SCHRITT_MS); if(!r.ok) throw new Error(r.status); await warte(700) } ok=await bereit(60000) }catch(e){ ok=false }
    laeuft=false; return ok }
  async function los(){ const a=aktion; if(!a||laeuft) return;
    q('bmTitel').innerHTML=a.warte; q('bmText').textContent=Sprache.t('Bitte warten und nicht werfen.'); q('bmKnoepfe').hidden=true; warteEl.hidden=false; stat('halb',a.knopf+' ...');
    const ok=await schritte(a); warteEl.hidden=true;
    if(ok){ stat('an','BEREIT'); q('bmTitel').innerHTML=Sprache.t('<span>Fertig</span>.'); q('bmText').textContent=Sprache.t('Die Erkennung ist wieder bereit.'); zuTimer=setTimeout(zu,1300) }
    else{ stat('aus',Sprache.t('{text} FEHLGESCHLAGEN',{text:a.knopf})); q('bmTitel').innerHTML=Sprache.t('<span>Hat nicht</span> geklappt.');
      q('bmText').textContent=Sprache.t('Die Erkennung hat nicht rechtzeitig geantwortet. Bitte nochmal versuchen oder in der externen Erkennung nachsehen.');
      q('bmKnoepfe').hidden=false; q('bmJa').hidden=true; q('bmNein').textContent='SCHLIESSEN'; q('bmNein').focus() } }
  // Rest check before every auto-calibration (calibration with darts in the board, a hand in the picture or right after a reset makes the takeout hang):
  // Calibration happens only when the detection has been in state "Throw" without throws for KAL_RUHE_MS in a row, for at most KAL_RUHE_MAX_MS. Otherwise the calibration is skipped.
  const KAL_RUHE_MS=3000, KAL_RUHE_MAX_MS=10000, KAL_TAKT_MS=500, KAL_LESEN_MS=2000;
  async function boardZustand(){ const ac=new AbortController(), t=setTimeout(()=>ac.abort(),KAL_LESEN_MS);
    try{ return await (await fetch('http://'+adresse()+'/api/state',{cache:'no-store',signal:ac.signal})).json() }catch(e){ return null } finally{ clearTimeout(t) } }
  // Returns 'ruhig', 'unruhig' (throw, takeout hangs, unreachable) or 'reset'. Calibration happens only after a real takeout: a reset
  // (watchdog, ZURÜCKSETZEN) leaves darts in the board or a hand in the picture; its event is already in the first state, then everything stays quiet.
  async function ruhig(){ const ende=Date.now()+KAL_RUHE_MAX_MS; let seit=null, erst=true;
    for(;;){ const z=await boardZustand(); if(!z) return 'unruhig';
      if(erst){ erst=false; if(/reset/i.test(z.event||'')) return 'reset'; stat('halb',Sprache.t('KALIBRIERT GLEICH ...')) }
      if(bmAnzahl(z)>0) return 'unruhig';
      if(/^throw$/i.test(z.status||'')){ if(seit===null) seit=Date.now(); if(Date.now()-seit>=KAL_RUHE_MS) return 'ruhig' } else seit=null;
      if(Date.now()>=ende) return 'unruhig';
      await warte(KAL_TAKT_MS) } }
  // If a throw falls during the rest check, bmZustand leaves it open (the page is busy). After the run, read and process the state again, otherwise the dart would be lost.
  // If calibrated, numThrows is 0: nothing is counted twice; a value below kamWuerfe runs as usual via bmGezogen (without the flag, so without a new calibration).
  const nachholen=async()=>{ if(bmBelegt()) return; const z=await boardZustand(); if(z&&!bmBelegt()) bmZustand(z) };
  // Automatic calibration: no dialog, only the status line at the top right. Returns the end of the run, null if something is already running.
  // The only caller is kalBeiZiehen, so only directly after the darts are pulled. Not at SPIEL STARTEN (calibration 26 s after
  // "Takeout finished" at game start brings phantom takeouts with throws 0 and about 45 s without detection; directly after the takeout it runs cleanly).
  // The rest check occupies the page like the calibration itself (laeuft), so the flow and the bot lock do not change.
  // Calibration banner: the page band (kind 'pause', like BOT PAUSIERT) stands from the start of the quiet check to the end of the calibration steps, also when skipped or failed (finally).
  const KAL_BAND=Sprache.t('KALIBRIERT – NICHT WERFEN');
  const kalBand=an=>{ if(an){ meldung('pause',KAL_BAND,'',0); return } const b=$('ergBand'), t=b&&b.querySelector('b'); if(t&&b.classList.contains('pause')&&t.textContent===KAL_BAND) meldungWeg() };
  const autoKal=()=>{ if(laeuft||d.classList.contains('an')) return null;
    laeuft=true; kalBand(true);
    return (async()=>{ try{ const r=await ruhig().catch(()=>'unruhig'); laeuft=false;
      if(r==='reset') return;
      if(r==='unruhig'){ haltBis=Date.now()+2500; stat('halb',Sprache.t('KALIBRIEREN AUSGELASSEN')); return }
      stat('halb',Sprache.t('KALIBRIERT ...')); const ok=await schritte(AKT.kal);
      haltBis=Date.now()+2500; // the result stays, even if nachholen() reports the board state right away
      if(ok) stat('an','BEREIT'); else stat('aus',Sprache.t('KALIBRIEREN FEHLGESCHLAGEN')) } finally{ laeuft=false; kalBand(false) } })() };
  window.autoKalibrieren=autoKal;
  // Dialog open or calibration running: camera throws do not count, bots do not throw
  window.bmBelegt=()=>laeuft||d.classList.contains('an');
  // Calibrate after every leg and after a correction, as soon as the darts are pulled (takeout); never at once and never at SPIEL STARTEN
  // Automatic calibration off: at the board it set all three cameras to default points, followed by an endless "Pfeile ziehen".
  // The flow is kept and tested; enable only via window.AUTO_KAL=true. Calibrating by hand in the menu still works.
  let kalNachZiehen=false; window.kalVormerken=()=>{ if(window.AUTO_KAL===true) kalNachZiehen=true };
  // On takeout: if flagged and the board is ready, the rest check starts and then the calibration. The page's takeout processing (weiter) runs only at its end,
  // and only if zustand() is unchanged (the player did not confirm or tap himself, otherwise it would run twice). The flag is always cleared afterwards.
  window.kalBeiZiehen=(weiter,zustand)=>{ const lauf=kalNachZiehen&&boardDa===true&&kameraAktiv()?autoKal():null; kalNachZiehen=false;
    const fertig=()=>{ if(weiter) weiter(); kalNachZiehen=false };
    if(!lauf){ fertig(); return }
    const vorher=zustand?zustand():[];
    lauf.then(()=>{ const jetzt=zustand?zustand():[]; if(jetzt.length===vorher.length&&jetzt.every((x,i)=>x===vorher[i])) fertig(); else kalNachZiehen=false; nachholen() }) };
  q('bmNein').onclick=zu; q('bmJa').onclick=los; d.addEventListener('click',e=>{ if(e.target===d) zu() });
  document.addEventListener('keydown',e=>{ if(e.key==='Escape'&&d.classList.contains('an')){ e.stopPropagation(); zu() } },true);
  const kal=document.getElementById('bmKal'), neu=document.getElementById('bmNeu');
  if(kal) kal.onclick=()=>{ einstZu(); zeige('kal') };
  if(neu) neu.onclick=()=>{ einstZu(); zeige('neu') };
})();
// Show the checkout bar only if there is a checkout route for the remaining darts
{ const co=document.getElementById('co'), weg=co&&co.closest('.weg');
  if(weg){ const pruef=()=>{ weg.classList.toggle('leer',!co.querySelector('span')) };   // Text comparisons on "DOPPEL TREFFEN"/"NÄCHSTE AUFNAHME" are dropped: both texts never appear in the bar on these pages (x01 only), and translated text would stay incomparable
    new MutationObserver(pruef).observe(co,{childList:true,subtree:true,characterData:true}); pruef() } }

// Score band with KORRIGIEREN and OK: correct even for normal visits while the darts are in the board
{ const orig=meldung;
  meldung=function(art,titel,text,ms){ orig.apply(this,arguments);
    if((art==='aufn'||art==='maxi')&&ms===0){ const b=document.getElementById('ergBand'); if(!b||b.querySelector('.aufn-frage')) return;
      b.insertAdjacentHTML('beforeend','<div class="frage aufn-frage"><button type="button" class="a-korr">'+Sprache.t('KORRIGIEREN')+'</button><button type="button" class="ja a-ok">'+Sprache.t('OK')+'</button></div>');
      b.querySelector('.a-korr').onclick=e=>{ e.stopPropagation(); meldungWeg();
        const slots=[...document.querySelectorAll('#wuerfe .wurf')], voll=slots.filter(w=>{ const x=w.querySelector('b'); return x&&x.textContent.trim() });
        if(voll.length) voll[voll.length-1].click() };
      b.querySelector('.a-ok').onclick=e=>{ e.stopPropagation(); const n=document.getElementById('btnNext'); if(n) n.click(); else meldungWeg() } } } }
// Volume: tapping the icon mutes and restores the previous value
{ const r=document.getElementById('eLaut'), regler=r&&r.closest('.regler'), ico=regler&&regler.querySelector('svg');
  if(ico){ let vorher=+E().laut||100; ico.setAttribute('role','button'); ico.setAttribute('tabindex','0'); ico.setAttribute('aria-label',Sprache.t('Ton aus oder an'));
    const pfadAn=ico.innerHTML, pfadAus='<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M17 9l5 6M22 9l-5 6"/>';
    const zeichne=()=>{ const aus=!+E().laut; regler.classList.toggle('stumm',aus); ico.innerHTML=aus?pfadAus:pfadAn };
    const orig=lautAnzeige; lautAnzeige=function(){ orig.apply(this,arguments); zeichne() };
    const umschalten=()=>{ if(+E().laut>0){ vorher=+E().laut; E().laut=0 } else E().laut=vorher||100;
      try{ localStorage.setItem('tj121.laut',E().laut) }catch(x){} lautAnzeige(); if(+E().laut){ try{ audio(); plock() }catch(x){} } };
    ico.addEventListener('click',umschalten); ico.addEventListener('keydown',e=>{ if(e.key==='Enter'||e.key===' '){ e.preventDefault(); umschalten() } });
    zeichne() } }
// ---------- Account: remember last settings, report game to the profile ----------
(()=>{ if(!window.Konto) return;
  Konto.einstellungenAnbinden('cricket',EINST,()=>{ if($('setup')&&$('setup').classList.contains('an')) setupZeigen() },undefined,einstPruefen);
  // Link to the profile in the settings (with a server only)
  if(Konto.aktiv&&$('eRaus')&&!$('eProfil')){ const ab=document.createElement('div'); ab.className='abschnitt';
    ab.innerHTML='<div class="lbl">'+Sprache.t('KONTO')+'</div><div class="aktionen"><a id="eProfil" href="/profil"><svg class="ico" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg><span>'+Sprache.t('MEIN PROFIL')+'</span><small>'+Sprache.t('STATISTIK UND VERLAUF')+'</small></a></div>';
    $('eRaus').parentNode.insertBefore(ab,$('eRaus'));
    $('eProfil').onclick=e=>{ e.preventDefault(); einstZu(); const geh=()=>{ window.verlassenFrei&&verlassenFrei(); location.href='/profil' };
      if($('setup')&&$('setup').classList.contains('an')||!window.verlassenFrage) geh(); else verlassenFrage(geh) } }
  Konto.statKacheln(wer=>TW.filter(w=>!wer||w.wer===wer),{doppel:false});
  const melden=entschieden=>{ try{
    const w=runde.flatMap(p=>p.st.wuerfe.filter(x=>x.x!=null||x.n!=null).map(x=>{ const f=x.n!=null?x:feldAusMm(x.x,x.y); return { x:x.x, y:x.y, n:f.n, m:f.m, wer:p.name } }));
    Konto.melde({ spiel:'cricket', modus:String(E().variante||'').toUpperCase(), einstellungen:EINST, start:START, schluessel:START, runde, wuerfe:w, ohneWuerfe:true, entschieden,
      ergebnis:p=>({ darts:p.st.darts, marks:p.st.marks, runden:p.st.runden, score:p.punkte||0, sieg:sieger===p }) });
    }catch(e){} };
  // while the end waits for OK the statistics only owe the report, as in the games with a winning question
  const konto=Konto.siegMeldung('cricket',()=>!!SIEGWARTET,melden);
  const alt=statistikZeigen; statistikZeigen=function(){ try{ konto.statistik() }catch(e){} return alt.apply(this,arguments) };
  { const alt=siegSetzen; siegSetzen=function(){ const r=alt.apply(this,arguments); try{ konto.entschieden() }catch(e){} return r } }   // the decision reports the game
  { const alt=$('sLos').onclick; $('sLos').onclick=function(){ try{ konto.nachholen() }catch(e){} return alt.apply(this,arguments) } }
})();

// ---------- Running game survives a reload (assets/spielstand.js) ----------
// Saved after every scored throw, after UNDO, at the end of each turn and after a correction.
// Deleted when the game is won, on a fresh start and when the user leaves the game. A stored state
// whose settings or players changed is discarded. Demo previews store nothing.
(() => { if(!window.GameSave||new URLSearchParams(location.search).get('demo')) return;
  const PAGE='cricket';
  // Bots live in the state, not in the settings: they are rebuilt from it, humans must still be selected
  // FP_KEYS: settings this page itself persists (a change means the stored game is stale). GAME_KEYS: settings the stored game was played with, put back by restore()
  const FP_KEYS=['variante','limit'], GAME_KEYS=['variante','limit'];
  const fingerprint=()=>JSON.stringify({ e:FP_KEYS.map(k=>[k,E()[k]]), p:D.mit.map(i=>D.profile[i].name) });
  const running=()=>spielLaeuft&&!sieger&&!gesperrt&&!korrOffen&&!SIEGWARTET;
  const over=()=>!!sieger;
  const pfeld=['key','name','bot','stufe','profil','marks','punkte','st'];
  const state=()=>({ e:GameSave.pick(E(),GAME_KEYS), halt:!!botHalt&&!!P()&&!!P().bot, bots:BOTS.map(b=>b.stufe), dran:dranIdx,
    spieler:runde.map(p=>{ const o={}; pfeld.forEach(k=>{ if(p[k]!==undefined) o[k]=p[k] }); return o }),
    g:G, vor:VOR, letzt:LETZTE, start:START, tw:TW, runde:RUNDE });
  const remove=()=>GameSave.clear(PAGE);
  const save=GameSave.saver(PAGE,fingerprint,running,state,over);
  const SHAPE={ halt:'b?', e:'o', bots:'a', dran:'n', spieler:'a', g:'o', vor:'s?', letzt:'o?', start:'n?', tw:'a?', runde:'n?' };
  function restore(z){
    { const e=GameSave.pick(z.e,GAME_KEYS); if(e.modus==='zusammen'&&E().modus!=='zusammen'&&typeof MODUS_MEHR!=='undefined') MODUS_MEHR=E().modus; Object.assign(E(),e) }   // a single human forces ZUSAMMEN, the choice for several players stays remembered
    BOTS=(z.bots||[]).map((b,i)=>({ id:i+1, stufe:+b||50, name:'' })); botNamen();
    runde=(z.spieler||[]).map(x=>({ ...x })); dranIdx=z.dran||0; G=z.g; VOR=z.vor||null; LETZTE=z.letzt||null;
    START=z.start||Date.now(); TW.length=0; (z.tw||[]).forEach(f=>TW.push(f)); RUNDE=z.runde||1;
    sieger=null; gesperrt=false; botLaeuft=false; FUELL=null; HALTEN=false; SIEGWARTET=false; korrAus(); meldungWeg(); botStopp(); alteTimerAus(); spielLaeuft=true;
    $('setup').classList.remove('an'); $('stat').hidden=true; document.documentElement.classList.remove('vorstart');
    if(window.TD) TD.matchStart();
    if(!runde[dranIdx]) throw new Error('stored game has no player to throw');
    speichern(); audio(); zeigen(); if(P()&&P().bot){ if(z.halt) botAnhalten(); else botZug() } aufnBandNachholen() }
  { const alt=dart; dart=function(){ const r=alt.apply(this,arguments); save(); return r } }
  { const alt=zurueck; zurueck=function(){ const r=alt.apply(this,arguments); save(); return r } }
  { const alt=aufnahmeEnde; aufnahmeEnde=function(){ const r=alt.apply(this,arguments); save(); return r } }
  { const alt=korrigieren; korrigieren=function(){ const r=alt.apply(this,arguments); save(); return r } }
  { const alt=korrOk; korrOk=function(){ const r=alt.apply(this,arguments); save(); return r } }
  { const alt=siegSetzen; siegSetzen=function(){ remove(); return alt.apply(this,arguments) } }
  { const alt=$('sLos').onclick; $('sLos').onclick=function(){ remove(); const r=alt.apply(this,arguments); save(); return r } }
  { const alt=$('stNeu').onclick; $('stNeu').onclick=function(){ remove(); return alt&&alt.apply(this,arguments) } }
  GameSave.clearOnLeave(PAGE);
  const tiles=z=>[['RUNDE',z.runde],['PUNKTE',z.spieler[z.dran].punkte]];
  GameSave.resume(PAGE,fingerprint,SHAPE,{ restore, tiles });
})();
