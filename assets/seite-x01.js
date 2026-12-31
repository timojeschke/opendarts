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
const zt=text=>{ const i=text.indexOf('|'); return i<0?`<span>${text}</span>`:`<span>${text.slice(0,i)}</span>${text.slice(i+1)}` };   // Title "<span>Front</span>back": | separates the coloured start, whitespace belongs to the rest
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// ---------- Storage (this browser only) ----------
// Only names, best values (best average, highest checkout, most 180s) and the last used settings are saved.
const KEY='tjx01.v1';
function laden(){ try{ return JSON.parse(localStorage.getItem(KEY))||null }catch(e){ return null } }
let speichern=function(){ try{ localStorage.setItem(KEY,JSON.stringify({ mit:D.mit, profile:D.profile.map(p=>({ name:p.name, bestAvg:p.bestAvg||0, bestCo:p.bestCo||0, best180:p.best180||0 })), einst:{ start:EINST.start, out:EINST.out, inn:EINST.inn, legs:EINST.legs, sets:EINST.sets, setsWahl:EINST.setsWahl, anwurf:EINST.anwurf, bullRegel:EINST.bullRegel, botTempo:EINST.botTempo } })) }catch(e){} };
function neuesProfil(name){ return { name, bestAvg:0, bestCo:0, best180:0 } }
let D=laden();
if(!D||!Array.isArray(D.profile)||!D.profile.length) D={ profile:[neuesProfil('Spieler 1')] };
const GESPEICHERT=D.einst||{};
D.profile=D.profile.map(p=>({ name:String(p.name||'Spieler').slice(0,24), bestAvg:+p.bestAvg||0, bestCo:+p.bestCo||0, best180:+p.best180||0 }));
if(!Array.isArray(D.mit)) D.mit=[0];
D.mit=D.mit.filter(i=>Number.isInteger(i)&&i>=0&&i<D.profile.length); if(!D.mit.length) D.mit=[0];
Konto.startSpieler(D,()=>{ speichern(); if($('setup').classList.contains('an')) setupZeigen() });  // logged-in user instead of "Spieler 1"
const BOT_ECHT_FAKTOR=2.5, BOT_ECHT_STREU_MS=700, BOT_TEMPO_MIN=1, BOT_TEMPO_MAX=4, BOT_TEMPO_SCHRITT=0.25;
const tempoWert=(t,std)=>{ if(t==='schnell') return BOT_TEMPO_MIN; if(t==='echt') return BOT_ECHT_FAKTOR; const n=typeof t==='number'||(typeof t==='string'&&t.trim()!=='')?Number(t):NaN;
  return Number.isFinite(n)?Math.round(Math.min(BOT_TEMPO_MAX,Math.max(BOT_TEMPO_MIN,n))/BOT_TEMPO_SCHRITT)*BOT_TEMPO_SCHRITT:std };
const EINST={ start:501, out:'double', inn:'straight', legs:3, sets:0, setsWahl:3, anwurf:'reihe', bullRegel:'pdc', botTempo:BOT_ECHT_FAKTOR, kam:1, bm:'localhost:3180', laut:100 };
['start','out','inn','legs','sets','setsWahl','anwurf','bullRegel','botTempo'].forEach(k=>{ if(GESPEICHERT[k]!=null) EINST[k]=GESPEICHERT[k] });
function einstPruefen(){
  if(![170,301,501,701,1001].includes(+EINST.start)) EINST.start=501; if(!['double','master','single'].includes(EINST.out)) EINST.out='double';
  if(!['straight','double'].includes(EINST.inn)) EINST.inn='straight'; if(!['reihe','bull'].includes(EINST.anwurf)) EINST.anwurf='reihe'; if(!['pdc','mm'].includes(EINST.bullRegel)) EINST.bullRegel='pdc'; EINST.botTempo=tempoWert(EINST.botTempo,BOT_ECHT_FAKTOR); const einsBisNeun=v=>Number.isInteger(+v)&&+v>=1&&+v<=9;
  if(!einsBisNeun(EINST.legs)) EINST.legs=3; if(+EINST.sets!==0&&!einsBisNeun(EINST.sets)) EINST.sets=0; if(!einsBisNeun(EINST.setsWahl)) EINST.setsWahl=3; if(+EINST.sets>0) EINST.setsWahl=+EINST.sets; }
einstPruefen();
let einstSpeichern=function(){ speichern() };
try{ const l=localStorage.getItem('tj121.laut'); if(/^[0-3]$/.test(l)) EINST.laut=[0,25,60,100][+l]; else if(l!==null&&/^\d+$/.test(l)) EINST.laut=Math.min(100,+l) }catch(e){}
const pegel=()=>Math.max(0,Math.min(1,(+EINST.laut||0)/100));
{ const q=new URLSearchParams(location.search).get('kamera'); if(q==='1'||q==='0') EINST.kam=+q }
// The settings the game is played by: the own ones; an online match lays its rules over them
let SPIEL_EINST=EINST;
const E=()=>SPIEL_EINST;
// Match: who plays, whose turn it is, who started the leg
let runde=[], dranIdx=0, legStarter=0, legNr=1, spielVorbei=false, matchSieger=null, BOTS=[];
// All legs played, for the leg overview in the statistics
let LEGLOG=[];
const mitSets=()=>+E().sets>0;
// Running set and running leg in the set (start at 1)
function setNr(){ return runde.reduce((a,x)=>a+pStat(x).sets,0)+1 }
function legImSet(){ return runde.reduce((a,x)=>a+pStat(x).legs,0)+1 }
// Standing of all players in a fixed order, e.g. "2 : 1"
function stand(f){ return runde.map(x=>f(pStat(x),x)).join(' : ') }
const P=()=>runde[dranIdx]||D.profile[D.mit[0]]||D.profile[0];
let SITZ=null;
function neueSitzung(){ return { wuerfe:[], start:Date.now() } }
function sitzung(){ if(!SITZ) SITZ=neueSitzung(); if(!SITZ.wuerfe) SITZ.wuerfe=[]; if(!SITZ.start) SITZ.start=Date.now(); return SITZ }
// Values per player in the match
const PS=new Map();
function pStat(p){ if(!PS.has(p)) PS.set(p,{ rest:+E().start, drin:E().inn!=='double', legs:0, sets:0, legDarts:0, legAufn:0, punkte:0, darts:0, f9Punkte:0, f9Darts:0,
  aufnahmen:[], b90:0, b130:0, b170:0, hochCo:0, besteLeg:0, legsGewonnen:0, finDarts:0, checks:0 }); return PS.get(p) }
function teilnehmer(){ return D.mit.length+BOTS.length }

// ---------- Bots in steps of 10 by 3-dart average ----------
// Spread in mm around the centre of the target field; determined by simulation (target T20 gives roughly the step average)
const BOT_SIGMA={20:115,30:60,40:31,50:21,60:16.5,70:13.7,80:11.5,90:9.6,100:8.3,110:7,120:6};
function gauss(){ let u=0,v=0; while(!u) u=Math.random(); while(!v) v=Math.random(); return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v) }
function botWurf(ziel,stufe){ const sg=BOT_SIGMA[stufe]||21; let cx,cy;
  if(ziel.n===25){ [cx,cy]=ziel.m===2?[0,0]:[0,-11] } else { const i=ORDER.indexOf(ziel.n), r=ziel.m===3?103:ziel.m===2?166:134; [cx,cy]=pol(r,i*18) }
  return { x:cx+gauss()*sg, y:cy+gauss()*sg } }
function neuerBot(stufe){ return { bot:true, stufe:stufe||50, name:'BOT '+(stufe||50)+'+' } }
function botNamen(){ const z={}, n={}; BOTS.forEach(b=>{ z[b.stufe]=(z[b.stufe]||0)+1 }); BOTS.forEach(b=>{ n[b.stufe]=(n[b.stufe]||0)+1; b.name=`BOT ${b.stufe}+`+(z[b.stufe]>1?` (${n[b.stufe]})`:'') }) }

document.title=Sprache.t('Match X01 · OpenDarts');
// ---------- Board ----------
const ORDER=[20,1,18,4,13,6,10,15,2,17,3,19,7,16,8,11,14,9,12,5];
const R={bi:6.35,bo:15.9,ti:99,to:107,di:162,do:170};
const NS='http://www.w3.org/2000/svg', svg=$('board');
function el(t,a,p){ const e=document.createElementNS(NS,t); for(const k in a) e.setAttribute(k,a[k]); p.appendChild(e); return e }
function pol(r,grad){ const a=(grad-90)*Math.PI/180; return [r*Math.cos(a),r*Math.sin(a)] }
function sektor(p,r1,r2,a1,a2,fill){ const[x1,y1]=pol(r2,a1),[x2,y2]=pol(r2,a2),[x3,y3]=pol(r1,a2),[x4,y4]=pol(r1,a1);
  return el('path',{d:`M${x1} ${y1}A${r2} ${r2} 0 0 1 ${x2} ${y2}L${x3} ${y3}A${r1} ${r1} 0 0 0 ${x4} ${y4}Z`,fill,class:'feldx'},p) }
function baueScheibe(svg,disc=220){
  if(!document.getElementById('glanz')){ const defs=el('defs',{},svg), gl=el('radialGradient',{id:'glanz',cx:'50%',cy:'38%',r:'62%'},defs);
    el('stop',{offset:'0','stop-color':'#fff','stop-opacity':.08},gl); el('stop',{offset:'1','stop-color':'#0c0d0f','stop-opacity':.22},gl) }
  el('circle',{r:disc,fill:'#111'},svg); el('circle',{r:disc,fill:'none',stroke:'#2a2a2a','stroke-width':2},svg); el('circle',{r:R.do+1.5,fill:'#0a0a0a'},svg);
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
const treffer=baueScheibe(svg);
const zielG=el('g',{'pointer-events':'none'},svg); svg.insertBefore(zielG,treffer);
// Highlight the field of the next checkout dart
function zielfeld(f){ zielG.innerHTML=''; if(!f) return;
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
// Display as in other darts apps: beside the 18 = M18
function anzeige(f){ return f.n===0&&f.nah?'M'+f.nah:txt(f) }
function mmAusFeld(f){ if(f.n===0) return f.nah?pol(186,ORDER.indexOf(f.nah)*18+(Math.random()-.5)*8):[0,214]; if(f.n===25) return f.m===2?[0,0]:[0,-11];
  const i=ORDER.indexOf(f.n), r=f.m===3?103:f.m===2?166:(Math.random()<.5?60:135); return pol(r,i*18+(Math.random()-.5)*8) }
svg.addEventListener('click',ev=>{ const pt=svg.createSVGPoint(); pt.x=ev.clientX; pt.y=ev.clientY;
  const p=pt.matrixTransform(svg.getScreenCTM().inverse()); const f=feldAusMm(p.x,p.y); f.x=p.x; f.y=p.y; tippStartet();
  if(korrIdx>=0) korrigieren(korrIdx,f); else{ dart(f) } });

let neuerDart=-1;
function markierungen(){ treffer.innerHTML=''; const sp=G; if(!sp) return;
  sp.aufnahme.forEach((f,i)=>{ if(f.x===undefined){ const[x,y]=mmAusFeld(f); f.x=x; f.y=y } const neu=i===neuerDart; if(f.x==null) return;
    if(neu) el('circle',{cx:f.x,cy:f.y,r:3,class:'welle'},treffer);
    el('circle',{cx:f.x,cy:f.y,r:3,class:'pin'+(neu?' neu':'')},treffer) }) }

// ---------- Rules: bust, finish, checkout route (pure functions, also for the tests) ----------
const ALLE=(()=>{ const a=[]; for(let n=20;n>=1;n--) a.push({n,m:3},{n,m:1}); a.push({n:25,m:1}); for(let n=20;n>=1;n--) a.push({n,m:2}); a.push({n:25,m:2}); return a })();
const DOPPEL_PRIO=[20,16,8,18,12,10,25,4,14,6,2,9,19,17,15,13,11,7,5,3,1];
// May this dart end the leg?
function kannBeenden(f,out){ if(!f||f.n===0) return false; if(out==='single') return true; if(out==='master') return f.m===2||f.m===3; return f.m===2 }
// Smallest remainder that can still be finished at all
function minFinish(out){ return out==='single'?1:2 }
// Highest finish with three darts
function maxFinish(out){ return out==='double'?170:180 }
// Result of a dart: 'check', 'bust' or 'weiter'
function dartErgebnis(rest,f,out){ const neu=rest-wert(f);
  if(neu<0) return 'bust';
  if(neu===0) return kannBeenden(f,out)?'check':'bust';
  if(neu<minFinish(out)) return 'bust';
  return 'weiter' }
// Minimum number of darts to the finish for every remainder 0..180 (Infinity = cannot be finished with any dart)
function dartsTabelle(out){ const m=[Infinity]; for(let r=1;r<=180;r++){ let b=ALLE.some(f=>wert(f)===r&&kannBeenden(f,out))?1:Infinity;
    for(const f of ALLE){ const w=wert(f); if(r-w>=minFinish(out)&&m[r-w]+1<b) b=m[r-w]+1 } m.push(b) } return m }
// Remainders without a finish with three darts, up to the highest finish
function bogeys(out){ const t=dartsTabelle(out), a=[]; for(let r=minFinish(out);r<=maxFinish(out);r++) if(t[r]>3) a.push(r); return a }
// Checkout routes (double-out) after modern pro tables, separate for 3 and 2 darts in hand.
// Bull finish only if it is the only route (2 darts at 101/104/107/110, 1 dart at 50, 161 to 170).
// alt=true gives the second route (e.g. 25 D18 at 61, D20 D20 at 80).
function vorschlag(rest,uebrig,alt){ if(rest>170||rest<2||uebrig<1) return null; uebrig=Math.min(3,uebrig);
  const T=vorschlag.t||(vorschlag.t=(()=>{
    const f=s=>{ const m=/^([TD]?)(\d+|B)$/.exec(s), n=m[2]==='B'?25:+m[2], x=m[2]==='B'?2:m[1]==='T'?3:m[1]==='D'?2:1; return ALLE.find(a=>a.n===n&&a.m===x) };
    const lies=q=>{ const o={}; for(const e of q.split(',')){ const [k,v]=e.split(':'); o[+k]=v.trim().split(' ').map(f) } return o };
    return { f,
      w2:lies('3:1 D1,5:1 D2,7:3 D2,9:1 D4,11:3 D4,13:5 D4,15:7 D4,17:1 D8,19:3 D8,21:5 D8,23:7 D8,25:9 D8,27:11 D8,29:13 D8,31:15 D8,33:1 D16,35:3 D16,37:5 D16,39:7 D16,41:9 D16,42:10 D16,43:3 D20,44:4 D20,45:13 D16,46:6 D20,47:15 D16,48:16 D16,49:9 D20,50:10 D20,51:11 D20,52:20 D16,53:13 D20,54:14 D20,55:15 D20,56:16 D20,57:17 D20,58:18 D20,59:19 D20,60:20 D20,61:T15 D8,62:T10 D16,63:T13 D12,64:T16 D8,65:T15 D10,66:T10 D18,67:T17 D8,68:T16 D10,69:T15 D12,70:T10 D20,71:T13 D16,72:T16 D12,73:T19 D8,74:T14 D16,75:T17 D12,76:T20 D8,77:T19 D10,78:T18 D12,79:T13 D20,80:T20 D10,81:T19 D12,82:T14 D20,83:T17 D16,84:T20 D12,85:T15 D20,86:T18 D16,87:T17 D18,88:T20 D14,89:T19 D16,90:T18 D18,91:T17 D20,92:T20 D16,93:T19 D18,94:T18 D20,95:T19 D19,96:T20 D18,97:T19 D20,98:T20 D19,100:T20 D20,101:T17 B,104:T18 B,107:T19 B,110:T20 B'),
      a2:lies('41:1 D20,42:2 D20,43:11 D16,44:12 D16,45:5 D20,46:14 D16,47:7 D20,48:8 D20,49:17 D16,50:18 D16,51:19 D16,52:12 D20,60:D10 D20,61:25 D18,63:T9 D18,64:D16 D16,65:25 D20,66:T14 D12,67:T9 D20,68:T20 D4,69:T19 D6,70:T18 D8,71:T17 D10,72:D16 D20,73:T11 D20,74:T18 D10,75:T13 D18,76:D18 D20,77:T15 D16,78:T14 D18,79:T19 D11,80:D20 D20,81:T15 D18,82:T18 D14,83:T19 D13,84:T16 D18,85:T19 D14,88:T16 D20,90:T20 D15'),
      w3:lies('99:T20 7 D16,101:T20 9 D16,102:T20 10 D16,103:T20 3 D20,104:T20 4 D20,105:T20 13 D16,106:T20 6 D20,107:T20 15 D16,108:T20 16 D16,109:T20 9 D20,110:T20 10 D20,111:T20 11 D20,112:T20 20 D16,113:T20 13 D20,114:T20 14 D20,115:T20 15 D20,116:T20 16 D20,117:T20 17 D20,118:T20 18 D20,119:T20 19 D20,120:T20 20 D20,121:T20 T15 D8,122:T20 T10 D16,123:T20 T13 D12,124:T20 T16 D8,125:T20 T15 D10,126:T20 T10 D18,127:T20 T17 D8,128:T20 T16 D10,129:T20 T15 D12,130:T20 T10 D20,131:T20 T13 D16,132:T20 T16 D12,133:T20 T19 D8,134:T20 T14 D16,135:T20 T17 D12,136:T20 T20 D8,137:T20 T19 D10,138:T20 T18 D12,139:T20 T13 D20,140:T20 T20 D10,141:T20 T19 D12,142:T20 T14 D20,143:T20 T17 D16,144:T20 T20 D12,145:T20 T15 D20,146:T20 T18 D16,147:T20 T17 D18,148:T20 T20 D14,149:T20 T19 D16,150:T20 T18 D18,151:T20 T17 D20,152:T20 T20 D16,153:T20 T19 D18,154:T20 T18 D20,155:T20 T19 D19,156:T20 T20 D18,157:T20 T19 D20,158:T20 T20 D19,160:T20 T20 D20,161:T20 T17 B,164:T20 T18 B,167:T20 T19 B,170:T20 T20 B'),
      a3:lies('99:T19 10 D16,101:T19 4 D20,102:T19 13 D16,103:T19 6 D20,104:T19 15 D16,105:T19 16 D16,106:T19 9 D20,107:T19 10 D20,108:T19 11 D20,109:T19 20 D16,110:T19 13 D20,111:T19 14 D20,112:T19 15 D20,113:T19 16 D20,114:T19 17 D20,115:T19 18 D20,116:T19 19 D20,117:T19 20 D20,118:T19 T15 D8,119:T19 T10 D16,120:T19 T13 D12,121:T20 25 D18,122:T19 T15 D10,123:T20 T9 D18,124:T20 D16 D16,125:T20 25 D20,126:T20 T14 D12,127:T20 T9 D20,128:T19 T13 D16,129:T19 T16 D12,130:T20 T18 D8,131:T20 T17 D10,132:T20 D16 D20,133:T20 T11 D20,134:T20 T18 D10,135:T20 T13 D18,136:T20 D18 D20,137:T20 T15 D16,138:T20 T14 D18,139:T20 T19 D11,140:T20 D20 D20,141:T20 T15 D18,142:T20 T18 D14,143:T20 T19 D13,144:T20 T16 D18,145:T20 T19 D14,146:T19 T19 D16,147:T19 T18 D18,148:T20 T16 D20,149:T18 T19 D19,150:T20 T20 D15,151:T19 T18 D20,152:T19 T19 D19,154:T19 T19 D20') } })());
  const ein=r=>r===50?[T.f('B')]:r<=40&&r%2===0?[T.f('D'+r/2)]:null, bull=w=>w.some(x=>x.n===25&&x.m===2);
  if(uebrig===1) return alt?null:ein(rest);
  if(uebrig===2) return alt?(T.a2[rest]||null):(T.w2[rest]||ein(rest)||null);
  if(alt) return T.a3[rest]||T.a2[rest]||null;
  return T.w3[rest]||(T.w2[rest]&&!bull(T.w2[rest])?T.w2[rest]:null)||ein(rest)||null }
function altWeg(rest,uebrig){ const a=vorschlag(rest,uebrig,true); return a?`<i class="oder">${Sprache.t('ODER')}</i>`+a.map(f=>`<b>${txt(f)}</b>`).join(''):'' }
function finPrio(f){ return f.m===2?DOPPEL_PRIO.indexOf(f.n):f.m===3?30+(20-f.n):60+(f.n===25?0:25-f.n) }
// Checkout suggestion for the chosen out (at most "uebrig" darts)
function vorschlagX(rest,uebrig,out){ if(out==='double') return vorschlag(rest,uebrig); if(rest>maxFinish(out)||rest<minFinish(out)||uebrig<1) return null; let best=null,bp=1e9; const FIN=ALLE.filter(f=>kannBeenden(f,out));
  for(const d of FIN) if(wert(d)===rest){ const p=finPrio(d); if(p<bp){ bp=p; best=[d] } } if(best) return best;
  if(uebrig>=2) for(const a of ALLE) for(const d of FIN) if(wert(a)+wert(d)===rest){ const p=1000+(a.m===3?0:a.m===1?5:20)+finPrio(d)*2; if(p<bp){ bp=p; best=[a,d] } } if(best) return best;
  if(uebrig>=3) for(const a of ALLE) for(const b of ALLE) for(const d of FIN) if(wert(a)+wert(b)+wert(d)===rest){
    const p=2000+(a.m===3?0:30)+(b.m===3?0:b.m===1?5:30)+finPrio(d)*2-(a.n===20?3:0); if(p<bp){ bp=p; best=[a,b,d] } }
  return best }
let TAB={};
function tab(out){ if(!TAB[out]) TAB[out]=dartsTabelle(out); return TAB[out] }
// Is the remainder a finish with three darts?
function istFinish(rest,out){ return rest>=minFinish(out)&&rest<=maxFinish(out)&&tab(out)[rest]<=3 }

// ---------- Game ----------
// G is the running visit of the player at the throw
function neueAufnahme(p){ const ps=pStat(p); return { startRest:ps.rest, rest:ps.rest, startDrin:ps.drin, drin:ps.drin, aufnahme:[], bust:false, offen:null, angesagt:false } }
let G=null;
function spiel(){ if(!G) G=neueAufnahme(P()); return G }
// Undo across all players (also across a player change)
let UNDO=[];
function psKopie(){ return runde.map(p=>JSON.parse(JSON.stringify(pStat(p)))) }
function snap(){ UNDO.push(JSON.stringify({ dran:dranIdx, g:G, w:sitzung().wuerfe, ps:psKopie(), leg:legNr, starter:legStarter, gs:gameShotGesagt })); if(UNDO.length>60) UNDO.shift() }
// Before the start there is nothing to take back (a won leg has cleared UNDO), and the start band stays
function zurueck(){ if(gesperrt||spielVorbei||anwurfWartet) return; korrZurueck(); clearTimeout(korrBandTimer); korrBandTimer=0; meldungWeg(); const v=UNDO.pop(); if(!v) return; const z=JSON.parse(v), dartsVorher=spiel().aufnahme.length; if(z.w) sitzung().wuerfe=z.w;
  runde.forEach((p,i)=>PS.set(p,z.ps[i])); legNr=z.leg; legStarter=z.starter;
  const wechselte=z.dran!==dranIdx; dranIdx=z.dran; G=z.g; if(!gameShotGesagt||spiel().aufnahme.length<dartsVorher) gameShotGesagt=z.gs===undefined?spiel().rest===0&&spiel().aufnahme.length>0:z.gs; /* BACK keeps a call made in this visit as long as it removes no dart; the end of a visit and a won leg clear the mark */ zeigen(); if(wechselte) nameWechsel(); botAnhalten(); frageErneut();
  // BACK brought back a correction that ended the visit (check or bust) and no question was asked yet: ask it as OK would, no later than that the leg would not count
  { const s=spiel(); if(!s.offen&&!korrOffen&&s.aufnahme.length&&(s.rest===0||s.bust)) korrFertig() } }
function botAnhalten(){ botHalt=false; if(!spielLaeuft||!P()||!P().bot) return; botHalt=true; meldung('pause',Sprache.t('BOT PAUSIERT'),Sprache.t('OK ZUM WEITERMACHEN'),0) }
// The pause band can lie over a correction that is still open (BACK in it): a tap then confirms it, as the OK button does
function botWeiter(){ if(korrOffen) return korrOk(); botHalt=false; meldungWeg(); botNaechste=Date.now()+botPause(BOT_WURF_MS) }
// A question that UNDO brought back in a bot visit belongs to the human: the bot stays halted, the buttons of the question work
function botFrage(){ return botHalt&&spielLaeuft&&!!P()&&!!P().bot&&!!spiel().offen }
let gesperrt=false, korrIdx=-1, wartenAufZiehen=false;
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
function korrOk(){ if(!korrOffen) return; const f=korrNachher; korrAus(); meldungWeg(); zeigen(); if(spiel().rest!==0) gameShotGesagt=false; /* confirmed without the check: a check made again is a new one */ if(f) f(); botAnhalten(); if(botHalt) frageErneut(true); /* a check or bust question lies over the pause band; the check has sounded already */ if(korrBandTimer) korrBandHalten() }
function korrZurueck(){ if(!korrOffen) return korrAus(); korrIdx=-1; document.body.classList.remove('korrektur'); setTimeout(()=>{ if(korrOffen) korrBand() },0) }
$('erg').addEventListener('click',e=>{ if(e.target.closest&&e.target.closest('#kOk')) korrOk() });

// One dart: observe double-in, then bust/check/continue according to the chosen out
function wirken(s,f){ let v=wert(f);
  if(!s.drin){ if(istDoppel(f)) s.drin=true; else v=0 }
  if(v===0) return 'weiter';
  const e=dartErgebnis(s.rest,f,E().out); if(e==='weiter') s.rest-=v; return e }

// One entry of the throw list: the dart, the thrower, the score before it, whether it could finish, leg and place in the visit
function wurfEintrag(f,vorher,fin,ia){ return { x:f.x, y:f.y, n:f.n, m:f.m, nah:f.nah||0, wer:P().name, rest:vorher, fin, leg:legNr, ia } }

// Replaces dart i of the running visit and recalculates the visit
function korrigieren(i,f){ const s=spiel(); korrIdx=-1; if(gesperrt&&!s.offen||!s.aufnahme[i]) return;
  snap(); s.offen=null; gesperrt=false; meldungWeg();   // the snapshot keeps the open check or bust question for UNDO
  if(f.x===undefined){ const[x,y]=mmAusFeld(f); f.x=x; f.y=y } const liste=s.aufnahme.slice(); liste[i]=f;
  // The throw list takes the darts of this visit again as they are booked now; a dart dropped by a check or a bust leaves it
  const wl=sitzung().wuerfe, alt=wl.splice(Math.max(0,wl.length-s.aufnahme.length));
  s.rest=s.startRest; s.drin=s.startDrin; s.aufnahme=[]; s.bust=false; neuerDart=i;
  for(const d of liste){ const ia=s.aufnahme.push(d)-1, vorher=s.rest, fin=s.drin&&tab(E().out)[vorher]===1, e=wirken(s,d);
    wl.push({ ...alt[ia], ...wurfEintrag(d,vorher,fin,ia), check:e==='check' });
    if(e==='check'){ s.rest=0; break }
    if(e==='bust'){ s.bust=true; s.rest=s.startRest; break } }
  tdShortened(); korrStart(korrFertig) }
// After OK: check or bust prompt, otherwise the band with the new score; reads the state only now, also after ZURÜCK
function korrFertig(){ const s=spiel();
  if(s.rest===0&&s.aufnahme.length){ if(!gameShotGesagt) gameShot(letztesLeg(P())); return frageStellen('check','',true) }
  if(s.bust) return frageStellen('bust',Sprache.t('KORRIGIERT'),true);
  if(s.aufnahme.length===3) aufnBand() }

// Short band with the visit's score; disappears on takeout or the next dart
function aufnBand(){ const s=spiel(), summe=s.startRest-s.rest; s.angesagt=true; sage(zahlWort(summe));
  meldung(summe===180?'maxi':'aufn',`<span>${summe}</span>`,Sprache.t('{name}  ·  REST {rest}',{name:esc(P().name).toUpperCase(),rest:s.rest}),0);
  const e=$('erg'); e.classList.remove('haelt'); e.classList.add('leicht') }
// ---------- Confirm leg end and bust ----------
function frageStellen(art,info,korr,still){ const s=spiel(), p=P(), ps=pStat(p); s.offen={art,info:info||'',korr:!!korr}; gesperrt=true; korrAus(); zeigen();
  const titel=art==='check'?`<span data-t-aus>${esc(p.name)}</span>`:`<span>${Sprache.t('Bust.')}</span>`;
  const korrigiert=s.offen.korr?Sprache.t('KORRIGIERT  ·  '):'';
  const text=art==='check'?checkText(s,p,ps,korrigiert):korrigiert+(s.offen.info?s.offen.info+'  ·  ':'')+(kameraAktiv()&&kamWuerfe>0?Sprache.t('PFEILE ZIEHEN ODER OK'):Sprache.t('OK ZUM WEITERMACHEN'));
  if(art==='check'&&!still) ton();
  meldung(art==='check'?'ok':'bust',titel,text,0);
  $('ergBand').insertAdjacentHTML('beforeend',`<div class="frage"><button id="fKorr">${Sprache.t('KORRIGIEREN')}</button><button id="fOk" class="ja">${Sprache.t('OK')}</button></div>`) }
// Leg won: name large, below it the leg score after this leg in large type, then darts and checkout small
function checkText(s,p,ps,korrigiert){ const legStand=runde.length>1?stand((y,x)=>y.legs+(x===p?1:0)):`LEG ${ps.legs+1} / ${E().legs}`;
  return `<em class="b-stand">${legStand}</em><em class="b-info">${korrigiert}${mitSets()?`SET ${setNr()}  ·  `:''}IN ${Sprache.einzahl(ps.legDarts+s.aufnahme.length+' DARTS')}  ·  CHECKOUT ${s.startRest}</em>` }   // nosemgrep: javascript.lang.security.html-in-template-string -- no name is in this line: only leg and set numbers, darts, the checkout and translated constants
function frageErneut(still){ const s=spiel(); if(s.offen) frageStellen(s.offen.art,s.offen.info,s.offen.korr,still) }
// Back from the statistics or the start window: a takeout reported behind it only ended the waiting, and the statistics took the band down; a halted bot gets its pause band again
function fensterZu(){ if(anwurfWartet){ if(wartenAufZiehen) anwurfBand(); else if(!anwurfTimer) bmGezogen() } else if(spiel().offen&&(!(P().bot||P().fern)||botHalt)) frageErneut(true); else if(botHalt&&!korrOffen) botAnhalten() }
function anwurfBand(){ meldung('set',Sprache.t('{name} beginnt',{name:`<span data-t-aus>${esc(P().name)}</span>`}),Sprache.t('PFEILE ZIEHEN'),0) }   // nosemgrep: javascript.lang.security.html-in-template-string -- the only value is the escaped player name
function frageOk(){ const s=spiel(), o=s.offen; if(!o) return; s.offen=null; gesperrt=false; botHalt=false; meldungWeg();
  if(o.art==='check') return legGewonnen();
  aufnahmeEnde(true) }
function frageKorr(){ const s=spiel(), o=s.offen; if(!o) return; gesperrt=false; meldungWeg();
  korrIdx=s.aufnahme.length-1; document.body.classList.add('korrektur'); zeigen() }

// Bot hold: after back or correction the bot throws again only when the player presses OK or throws himself.
let botWirft=false, botNaechste=0, botHalt=false;
const BOT_WURF_MS=1300, BOT_BAND_MS=1800;
// Bot pauses: factor 1 = SCHNELL as before, 2.5 = REALISTISCH like a human at the oche, up to 4 = LANGSAM; the spread grows with the factor
const botPause=ms=>{ const f=E().botTempo; return Math.round(ms*f+Math.random()*BOT_ECHT_STREU_MS*(f-1)/(BOT_ECHT_FAKTOR-1)) };
// Before "Game on" (band "beginnt", pull darts) no throw belongs in the new leg. A tap in the rest of the minimum time starts the game first (tippStartet)
function dart(f){ if(korrOffen) return; if(spielLaeuft&&(P().bot||P().fern)&&!botWirft) return; if(!botWirft) botHalt=false; if(gesperrt||wurfSperre()||(anwurfWartet&&!botWirft)) return; if(spiel().offen) return frageErneut(); korrAus();
  if(spiel().aufnahme.length>=3||spiel().bust) aufnahmeEnde(false);
  if(gesperrt||spielVorbei||(spielLaeuft&&(P().bot||P().fern)&&!botWirft)) return;   // fourth dart: do not book it for the bot or online opponent
  const s=spiel(); snap(); if(f.x===undefined){ const[x,y]=mmAusFeld(f); f.x=x; f.y=y } s.aufnahme.push(f); gameShotGesagt=false; /* a dart is only thrown while no check stands */
  const vorher=s.rest, fin=s.drin&&tab(E().out)[s.rest]===1;
  sitzung().wuerfe.push(wurfEintrag(f,vorher,fin,s.aufnahme.length-1)); neuerDart=s.aufnahme.length-1;
  const e=wirken(s,f); f.n===0?swoosh():plock();
  if(e==='check'){ zaehlen(vorher,0); s.rest=0; sitzung().wuerfe[sitzung().wuerfe.length-1].check=true; gameShot(letztesLeg(P())); return frageStellen('check') }
  if(e==='bust'){ s.bust=true; s.rest=s.startRest; if(window.EFX) EFX.restRot(); if(window.EFX) EFX.bustTon(audio(),pegel()); sage('Bust!');
    return frageStellen('bust',vorher-wert(f)<0?Sprache.t('ÜBERWORFEN'):vorher-wert(f)===0?Sprache.t('KEIN GÜLTIGES FINISH'):Sprache.t('REST NICHT MEHR SPIELBAR')) }
  zaehlen(vorher,s.rest);
  if(s.aufnahme.length===3){ zeigen(); return aufnBand() }
  zeigen() }

// Finish the visit and record it, then the next player is up
function aufnahmeEnde(fuellen){ if(spielVorbei) return; const s=spiel(); if(s.offen) return frageErneut(); korrAus(); if(!s.aufnahme.length&&!s.bust) return; tdEnde(P(),s.aufnahme);
  const p=P(), ps=pStat(p), darts=fuellen?3:Math.max(s.aufnahme.length,3), summe=s.bust?0:s.startRest-s.rest;
  meldungWeg(); if(!s.bust&&!s.angesagt) sage(zahlWort(summe));
  eintragen(p,summe,darts,!!s.bust);
  ps.rest=s.bust?s.startRest:s.rest; ps.drin=s.bust?s.startDrin:s.drin;
  naechster() }
// Book the values of a visit (average, first 9, 90+/130+/170+ not cumulative: 90–129, 130–169, 170–180)
function eintragen(p,summe,darts,bust){ const ps=pStat(p);
  ps.punkte+=summe; ps.darts+=darts; ps.legDarts+=darts; ps.legAufn++;
  if(ps.legAufn<=3){ ps.f9Punkte+=summe; ps.f9Darts+=darts }
  if(summe>=170) ps.b170++; else if(summe>=130) ps.b130++; else if(summe>=90) ps.b90++;
  ps.aufnahmen.push({ z:summe, ok:summe>=100, bust, leg:legNr, d:darts }) }
function naechster(){ gameShotGesagt=false; UNDO=UNDO.slice(-60).map(v=>v.replace('"gs":true','"gs":false')); /* the visit is over: a check BACK brings back from it is called again */ dranIdx=(dranIdx+1)%runde.length; G=neueAufnahme(P()); zeigen(); if(runde.length>1) nameWechsel(); ansage(); botNaechste=Date.now()+botPause(1100) }

// Leg won: count legs and sets, the throw-in changes
// This checkout ends the match (same calculation as in legGewonnen)
function letztesLeg(p){ const y=pStat(p); return y.legs+1>=+E().legs&&(!mitSets()||y.sets+1>=+E().sets) }
// After every checkout except the last leg, flag it; calibration happens at the next takeout (kalBeiZiehen).
// If the bot or the online opponent checks and none of the own darts is in the board, at once: the board is empty, the calibration runs while the other throws
function kalNachCheck(p){ if(botWirft&&!p.bot&&!p.fern) return; kalVormerken(); if((p.bot||p.fern)&&!kamWuerfe) kalBeiZiehen() }
function legGewonnen(){ const s=spiel(), p=P(), ps=pStat(p), co=s.startRest, darts=s.aufnahme.length, ansage=legAnsage(letztesLeg(p));
  tdEnde(p,s.aufnahme); eintragen(p,co,darts,false); ps.rest=0;
  ps.hochCo=Math.max(ps.hochCo,co); ps.besteLeg=ps.besteLeg?Math.min(ps.besteLeg,ps.legDarts):ps.legDarts; ps.legsGewonnen++; ps.checks++;
  LEGLOG.push({ set:setNr(), leg:legImSet(), sieger:p.name, darts:ps.legDarts, co });
  ps.legs++; let setGew=false, matchGew=false, naechsterStarter=(legStarter+1)%runde.length;
  if(mitSets()){ if(ps.legs>=+E().legs){ ps.sets++; setGew=true; if(SATZ_REGEL>=2) naechsterStarter=satzStarter(legImSet()-1); runde.forEach(x=>pStat(x).legs=0); if(ps.sets>=+E().sets) matchGew=true } }
  else if(ps.legs>=+E().legs) matchGew=true;
  if(!gameShotGesagt) sage(ansage); gameShotGesagt=false; speichern(); UNDO=[];
  if(matchGew){ spielVorbei=true; gesperrt=false; zeigen(); return spielEnde(p) }
  kalNachCheck(p);   // not after the last leg: the match is over
  neuesLeg(naechsterStarter);
  if(setGew) setBand(p,anwurfWartet?0:2400) }
// Red band for winning a set, e.g. "SET. NAME" and "1 : 0 IN SETS"
function setBand(p,ms){ const nr=runde.reduce((a,x)=>a+pStat(x).sets,0);
  meldung('set',`<span>Set ${nr}. ${esc(p.name)}</span>`,runde.length>1?`${stand(y=>y.sets)} IN SETS`:`SET ${pStat(p).sets} / ${E().sets}`,ms); ton() }
// The first leg of a new set is thrown first by the seat after the starter of the first leg of the finished set.
// Within a set the starter changes every leg, so that first starter is the current one minus the legs played before this one.
// Local games always use rule 2; an online match uses the version the server stored for it (1 = the starter only alternates every leg).
let SATZ_REGEL=2;
function satzStarter(legsImSatz){ const n=runde.length; return ((legStarter-legsImSatz+2)%n+n)%n }
function neuesLeg(starter){ legNr++; legStarter=starter;
  runde.forEach(x=>{ const y=pStat(x); y.rest=+E().start; y.drin=E().inn!=='double'; y.legDarts=0; y.legAufn=0 });
  dranIdx=legStarter; G=neueAufnahme(P()); wartenAufZiehen=kameraAktiv()&&kamWuerfe>0; gesperrt=false; bullStecken=bullGetippt=false; bullImBrett=0; zeigen();
  // If darts are still in the board after OK, the leg starts only after the takeout and calibration; otherwise the next one throws into the rest check. Not online: there the server leads.
  if(wartenAufZiehen&&!runde.some(x=>x.fern)){ anwurfWartet=true; return anwurfBand() }
  if(runde.length>1) nameWechsel(); sage('Game on!'); botNaechste=Date.now()+botPause(2000) }
// Match end: remember best values, winner band with OK, then statistics
function spielEnde(sieger){
  matchSieger=sieger;
  runde.filter(p=>!p.bot).forEach(p=>{ const y=pStat(p); if(y.darts) p.bestAvg=Math.max(p.bestAvg||0,Math.round(y.punkte/y.darts*300)/100); p.bestCo=Math.max(p.bestCo||0,y.hochCo); p.best180=Math.max(p.best180||0,y.b170) }); speichern();
  const y=pStat(sieger); ton();
  // Win directly in the result display, without an intermediate band
  ENDE={ wort:runde.length>1?Sprache.t('Sieg'):Sprache.t('Geschafft'), name:sieger.name, stand:`${runde.length>1?(mitSets()?stand(y=>y.sets)+' IN SETS':stand(y=>y.legsGewonnen)+' IN LEGS')+'  ·  ':''}AVERAGE ${AVG_ZEICHEN+komma(avg(y))}` };
  statistikZeigen() }
let ENDE=null;   // Winner of the finished match for the heading of the result display
let ergTimer=null;
function ergebnisFertig(){ clearTimeout(ergTimer); if(spielVorbei){ statistikZeigen(); return } if(!gesperrt||spiel().offen) return; meldungWeg(); gesperrt=false; zeigen() }

let mTimer=null, mTimer2=null;
// Large band across the screen: main band sweeps in, text slams in (look of bust, 180 and checkout: assets/efx.css)
function meldung(art,titel,text,ms){ const b=$('ergBand'), e=$('erg');
  b.className='band '+art; const LG='<span class="b-logo"><img src="assets/OpenDarts-Logo.svg" alt=""></span>';
  b.innerHTML=`${LG}<b>${titel}</b>${LG}${text?`<small>${text}</small>`:''}`;   // nosemgrep: javascript.browser.security.insecure-document-method, javascript.browser.security.insecure-innerhtml, javascript.lang.security.html-in-template-string -- title and text come from translated constants and esc()-escaped names
  if(window.EFX&&!(art==='set'&&b.querySelector('[data-t-aus]'))) EFX.band(art,b);   // the throw-in band "X beginnt" (set colour, name marked data-t-aus) stays as it is
  e.classList.remove('an','raus','haelt','leicht'); void e.offsetWidth; e.classList.add('an'); clearTimeout(mTimer); clearTimeout(mTimer2);
  if(ms===0){ e.classList.add('haelt'); return }
  const dauer=ms||1000; mTimer2=setTimeout(()=>e.classList.add('raus'),Math.max(0,dauer-260)); mTimer=setTimeout(()=>e.classList.remove('an','raus'),dauer) }
function meldungWeg(){ const e=$('erg'); e.classList.remove('leicht'); if(!e.classList.contains('an')) return; clearTimeout(mTimer); clearTimeout(mTimer2); e.classList.add('raus'); mTimer=setTimeout(()=>e.classList.remove('an','raus','haelt'),260) }
function nameWechsel(){ const n=$('pName'), tf=$('tafel'); n.classList.remove('wechsel'); tf.classList.remove('wechsel'); void n.offsetWidth; n.classList.add('wechsel'); tf.classList.add('wechsel') }
// ---------- Sounds and caller ----------
let AC=null;
function audio(){ try{ if(!AC) AC=new (window.AudioContext||window.webkitAudioContext)(); if(AC.state==='suspended'){ const p=AC.resume(); if(p&&p.catch) p.catch(()=>{}) } }catch(e){} return AC }
// Dull impact in sisal: deep thud, muffled noise, very quiet tick of the tip
// "Swoosh" on a miss: short noise with falling pitch, like a dart flying past the board
function swoosh(){ if(!pegel()) return; const c=audio(); if(!c) return; const L=pegel();
  try{ const t=c.currentTime, d=.3, b=c.createBuffer(1,Math.ceil(c.sampleRate*d),c.sampleRate), x=b.getChannelData(0); for(let i=0;i<x.length;i++) x[i]=Math.random()*2-1;
    const q=c.createBufferSource(); q.buffer=b; const bp=c.createBiquadFilter(), g=c.createGain(), aus=c.createGain(); aus.gain.value=L; aus.connect(c.destination);
    bp.type='bandpass'; bp.Q.value=1.4; bp.frequency.setValueAtTime(2800,t); bp.frequency.exponentialRampToValueAtTime(450,t+d);
    g.gain.setValueAtTime(.0001,t); g.gain.exponentialRampToValueAtTime(.55,t+.08); g.gain.exponentialRampToValueAtTime(.0001,t+d);
    q.connect(bp); bp.connect(g); g.connect(aus); q.start(t); q.stop(t+d) }catch(e){} }
function plock(){ if(!pegel()) return; const c=audio(); if(!c) return; const L=pegel();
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
function ton(){ if(!pegel()) return; try{ const c=audio(); if(!c) return; [523,659,784,1046].forEach((f,i)=>{ const o=c.createOscillator(), g=c.createGain(); o.type='triangle'; o.connect(g); g.connect(c.destination);
  const t=c.currentTime+i*.09; o.frequency.setValueAtTime(f,t); g.gain.setValueAtTime(.0001,t); g.gain.exponentialRampToValueAtTime(.18*pegel()+.0002,t+.02); g.gain.exponentialRampToValueAtTime(.0001,t+.35); o.start(t); o.stop(t+.4) }) }catch(e){} }
// Caller: community voices (caller.js), selection in the settings dialog
function sage(text){ if(window.CALLER) CALLER.sage(text,pegel()) }
// "Game shot" immediately on the check, even if only the correction leads to the check, not only after the takeout and calibration; legGewonnen then does not say it again
let gameShotGesagt=false;
function gameShot(match){ gameShotGesagt=true; sage(legAnsage(match)) }
// As on TV: "Game shot, and the third leg" (leg in the running set), in the last leg "… and the match"
function legAnsage(match){ return window.CALLER&&CALLER.legText?CALLER.legText(legImSet(),match):match?'Game shot and the match!':'Game shot!' }
window.CALLER&&CALLER.einbauen();
function zahlWort(n){ return n===0?'No score!':n===180?'One hundred and eighty!':String(n) }
// Who is up and what is still missing: only with a finish with three darts
function ansage(){ const s=spiel(), out=E().out; if(s.drin&&s.rest<=170&&istFinish(s.rest,out)) sage(`${P().name}, you require ${s.rest}`) }
// The new remainder slides in, the thrown points float away beside it briefly as −60
function zaehlen(von,bis){ const r=$('rest'); if(von===bis) return; r.textContent=bis;
  r.classList.remove('wechsel'); void r.offsetWidth; r.classList.add('wechsel');
  const d=$('delta'); d.textContent='−'+(von-bis); d.classList.remove('an'); void d.offsetWidth; d.classList.add('an') }
// Darts of the running visit as slanted bars
function pfeileHtml(n,weg){ let h='';
  for(let i=0;i<n;i++) h+=`<i class="${i<weg?'leer':''}${i===weg-1&&neuerDart>=0?' frisch':''}"></i>`;
  return h+`<b class="zaehler">${n-weg}<small> ${Sprache.t('/ {n} ÜBRIG',{n})}</small></b>` }
function setzeWert(id,v){ const e=$(id); v=String(v); if(e.textContent===v) return; e.textContent=v; e.classList.remove('tick'); void e.offsetWidth; e.classList.add('tick') }
const komma=v=>Sprache.aktuell==='de'?String(v).replace('.',','):String(v);   // Decimal separator per language
const AVG_ZEICHEN='Ø ';
function avg(y){ return y.darts?(y.punkte/y.darts*3).toFixed(1):'0.0' }
// LEG-Ø: 3-dart average of the running leg from the booked visits; "–" at the start of a leg.
function legAvgText(y){ let pt=0, dt=0; for(const a of y.aufnahmen){ if(a.leg!==legNr) continue; pt+=a.bust?0:a.z; dt+=a.d }
  return dt?AVG_ZEICHEN+komma((pt/dt*3).toFixed(1)):'–' }
function f9(y){ return y.f9Darts?(y.f9Punkte/y.f9Darts*3).toFixed(1):'0.0' }
const OUT_NAME={double:Sprache.t('DOUBLE-OUT'),master:Sprache.t('MASTER-OUT'),single:Sprache.t('SINGLE-OUT')};
// ---------- Display ----------
// Header: what is being played, also for spectators and after an online invitation
// Legs and sets first: if the header is too narrow, the ellipsis shortens only the start value and the out rule
function modusInfo(){ return [mitSets()?Sprache.t('FIRST TO {sets} SETS · JE {legs} LEGS',{sets:E().sets,legs:E().legs}):Sprache.einzahl(`FIRST TO ${E().legs} LEGS`),E().start,OUT_NAME[E().out]].join(' · ') }
function zeigen(){ const p=P(), s=spiel(), ps=pStat(p), out=E().out; $('modusInfo').textContent=modusInfo();
  $('pName').textContent=p.name; // Below the name only the essentials: set number (the leg is large on the left), the strength for bots
  $('pSub').innerHTML=spielVorbei?`<b class="stand-info">${Sprache.t('MATCH BEENDET')}</b>`:[p.bot?`BOT Ø ${p.stufe}+`:'',mitSets()?`<b class="stand-info">SET ${setNr()}</b>`:''].filter(Boolean).join('  ·  ');
  $('pNext').textContent=runde.length>1?runde[(dranIdx+1)%runde.length].name:'';
  // Top right: with sets "SETS | LEGS", otherwise only "LEGS"
  $('cpLbl').textContent=mitSets()?'SETS':'LEGS'; $('cp').parentElement.classList.toggle('sets',mitSets()); $('highLbl').textContent='LEGS'; $('cp').textContent=mitSets()?ps.sets:ps.legs; $('high').textContent=ps.legs; $('high').parentElement.hidden=!mitSets();
  $('ziel').textContent=legImSet(); $('rest').textContent=s.rest;
  $('pfeile').innerHTML=pfeileHtml(3,s.aufnahme.length); $('pfeile').setAttribute('aria-label',Sprache.t('{n} von 3 Darts übrig',{n:3-s.aufnahme.length}));
  const w=$('wuerfe').children; for(let i=0;i<3;i++){ const f=s.aufnahme[i];
    w[i].querySelector('b').textContent=f?anzeige(f):''; w[i].querySelector('small').textContent=f?String(wert(f)):'';
    w[i].className='wurf'+(i===s.aufnahme.length&&s.aufnahme.length<3&&!s.bust?' dran':'')+(f&&f.n===0?' m':'')+(i===neuerDart?' neu':'')+(i===korrIdx?' korr':'') }
  const uebrig=s.aufnahme.length>=3||s.bust?3:3-s.aufnahme.length;
  const fin=s.drin&&istFinish(s.rest,out), vs=fin?vorschlagX(s.rest,uebrig,out):null, spaeter=!vs&&fin?vorschlagX(s.rest,3,out):null;
  zielfeld(!s.drin?{n:20,m:2}:vs?vs[0]:null);
  $('co').innerHTML=!s.drin? `<em class="co-doppel">${Sprache.t('ERST EIN DOPPEL TREFFEN')}</em>`
    : vs? vs.map(f=>`<span>${txt(f)}</span>`).join('')+(out==='double'?altWeg(s.rest,uebrig):'')
    : spaeter? `<em class="co-spaeter">${Sprache.t('NÄCHSTE AUFNAHME')}</em>`+spaeter.map(f=>`<span>${txt(f)}</span>`).join('')
    : `<em>${Sprache.t('KEIN FINISH')}</em>`;
  // Values of the player at the throw
  setzeWert('sLeg',legAvgText(ps)); setzeWert('sBest',ps.besteLeg?ps.besteLeg+' '+Sprache.t('DARTS'):'–'); setzeWert('sQuote',AVG_ZEICHEN+komma(avg(ps))); setzeWert('sVers',AVG_ZEICHEN+komma(f9(ps))); setzeWert('sSerie',`${ps.b90} · ${ps.b130} · ${ps.b170}`);
  { const co=coQuote(sitzung().wuerfe.filter(x=>x.wer===P().name)), e=$('sSchnitt'), h=`${co.q} %<span class="co-xy">${co.tr}/${co.fd}</span>`;
    if(e.innerHTML!==h){ e.innerHTML=h; e.classList.remove('tick'); void e.offsetWidth; e.classList.add('tick') } }
  // Player list: whoever is at the throw is marked
  const rl=$('rangliste'); rl.hidden=runde.length<2;
  // Columns S (sets) and L (legs in the running set), remainder, average; dot = threw first in the leg.
  // The thrower's remainder counts along dart by dart, without animation; the animation runs in the large tile
  if(runde.length>1){ const sp=mitSets()?'x5':'x4', anw=runde[legStarter];
    rl.innerHTML=`<div class="rl-kopf ${sp}"><span style="text-align:left">${Sprache.t('SPIELER')}</span>${mitSets()?'<span>S</span>':''}<span>L</span><span>${Sprache.t('REST')}</span><span>AVG</span></div>`+runde.map(x=>{ const y=pStat(x);
    return `<div class="rl-zeile ${sp}${x===p?' dran vorn':''}"><b data-t-aus><i class="anwurf${x===anw?' an':''}" title="${x===anw?Sprache.t('Anwurf in diesem Leg'):''}"></i>${esc(x.name)}</b>${mitSets()?`<span class="s">${y.sets}</span>`:''}<span class="l">${y.legs}</span><span class="r">${x===p?spiel().rest:y.rest}</span><span>${AVG_ZEICHEN+komma(avg(y))}</span></div>` }).join('') }
  $('verlaufWer').textContent=Sprache.t('LETZTE AUFNAHMEN {name}',{name:p.name.toUpperCase()});
  $('heute').textContent=ps.aufnahmen.length?Sprache.t('{n} AUFNAHMEN',{n:ps.aufnahmen.length}):'';
  $('hist').innerHTML=ps.aufnahmen.length? ps.aufnahmen.slice(-24).reverse().map(x=>`<span class="${x.bust?'nein':x.ok?'ok':''}">${x.bust?'BUST':x.z}</span>`).join('')
    : `<span class="leer">${Sprache.t('Noch keine Aufnahme')}</span>`;
  markierungen(); neuerDart=-1 }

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
function wurfSperre(){ return spielVorbei?Sprache.t('SPIEL VORBEI'):botWirft?'':!$('stat').hidden?Sprache.t('STATISTIK OFFEN'):$('setup').classList.contains('an')?Sprache.t('STARTFENSTER OFFEN'):AB?Sprache.t('AUSBULLEN LÄUFT'):'' }
// Ziehen: takeout processing of the visit. After an auto-calibration only at its end, and only if the player changed nothing in the meantime
function frageWartet(){ const s=spiel(); return s.offen&&gesperrt&&!(P().bot||P().fern) }
function bmGezogen(){ if(anwurfWartet) return kalBeiZiehen(anwurfGezogen,()=>[anwurfWartet]); const warte=wartenAufZiehen; wartenAufZiehen=false; if(frageWartet()&&spiel().offen.art==='check'&&!letztesLeg(P())) kalVormerken();
  kalBeiZiehen(()=>{ if(frageWartet()){ frageOk(); return } if(warte){ ergebnisFertig(); return } if(!gesperrt&&!(P().bot||P().fern)) aufnahmeEnde(true) },
    ()=>[G,spiel().offen,gesperrt,spielVorbei,sitzung().wuerfe.length]) }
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
  if(aufnahmeEnde.length===0) for(let i=lim-a.length;i>0;i--) dart({n:0,m:0}) }
// Takeout during the correction counts as OK; the result (score band, check/bust prompt) shows first and the page continues KORR_BAND_MS later,
// unless the player has acted meanwhile (new dart or OK: other visit or band gone). A correction reopened meanwhile (dart chosen or open) makes it wait until it is closed. Without a band it continues at once.
const KORR_BAND_MS=2500;
function korrBandSteht(){ const e=$('erg'); return !!e&&e.classList.contains('an')&&!e.classList.contains('raus') }
// One timer per page, bound to the visit it was armed for (some modes keep G over several visits, their darts array is new). korrOk arms it again, so the result always shows for the full time.
let korrBandTimer=0;
function korrBandHalten(){ clearTimeout(korrBandTimer); const g=G, darts=G.aufnahme, anzahl=darts.length;
  korrBandTimer=setTimeout(function korrBandWeiter(){ if(korrOffen||document.body.classList.contains('korrektur')){ korrBandTimer=setTimeout(korrBandWeiter,KORR_BAND_MS); return }
    korrBandTimer=0; if(G===g&&G.aufnahme===darts&&darts.length===anzahl&&korrBandSteht()) bmGezogen() },KORR_BAND_MS) }
const bmGezogenOhneFuellen=bmGezogen; bmGezogen=function(){ bullImBrett=0;   // the board is empty: no bull dart is left
  if(typeof korrOffen!=='undefined'&&korrOffen){ korrOk(); if(!wurfSperre()&&korrBandSteht()) return korrBandHalten() }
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
function bmTakeoutWartet(){ const v=f=>{ try{ return f() }catch(e){ return false } }; return kamWuerfe>0||v(()=>wartenAufZiehen)||v(()=>anwurfWartet)||v(()=>AB.zieh) }
function bmTakeoutPruefen(z){ const lauf=bmTakeoutLaeuft(z);
  if(!lauf){ clearTimeout(bmTakeoutTimer); bmTakeoutTimer=0 } else if(!bmTakeoutTimer) bmTakeoutTimer=setTimeout(bmTakeoutHaengt,BM_TAKEOUT_HAENGT_MS);
  if(bmTakeoutAuto<0) return false;
  const n=Math.min(bmAnzahl(z),9);
  if(n===0){ bmTakeoutAuto=-1; return false }
  if(lauf) return true;   // Board still reports the old takeout: count nothing twice
  kamWuerfe=Math.min(n,bmTakeoutAuto); bmTakeoutAuto=-1; return false }
function bmTakeoutHaengt(){ bmTakeoutTimer=0; const z=bmLetzter;
  const aus=typeof AB!=='undefined'&&AB;
  if(!bmTakeoutLaeuft(z)||Date.now()-bmLetzterZeit>=BM_TOT_MS||!bmTakeoutWartet()||(!aus&&fehlMoeglich())) return;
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
  if(typeof bullImBrett!=='undefined') bullImBrett=Math.min(bullImBrett,kamWuerfe);   // bull darts that have left the count since the last state are out
  const vorStatus=bmVorStatus; bmVorStatus=z.status||'';
  bmLetzter=z; bmLetzterZeit=Date.now(); bmAnzeige(z);
  if(bmTakeoutPruefen(z)) return;
  const liste=Array.isArray(z.throws)?z.throws:[], n=Math.min(bmAnzahl(z),liste.length,9);   // numThrows comes from outside (also 1e9): never above the delivered throws, never above 9
  if(typeof AB!=='undefined'&&AB&&!ausWurfBeendet(n)){ ausbullenKamera(n,liste); return }  // Bull-off open: throws do not belong to the game, takeout triggers nothing
  if(n===0&&kamWuerfe>0&&bmResetOffen(z,vorStatus)){ kamWuerfe=bullImBrett=0; if(bmEigen) bmAbprall=G.aufnahme; return }   // Manual reset: visit stays open, no takeout
  // "Takeout in progress/started" with 0 throws while 1-2 darts of the visit or the bull darts stick: hand or phantom, not yet a takeout ("finished" counts)
  if(n===0&&kamWuerfe>0&&bmTakeoutLaeuft(z)&&((anwurfWartet&&bullStecken)||fehlMoeglich()||bullImBrett>=kamWuerfe)) return;
  if(n===0&&bmAbprallGezogen(z)) kamWuerfe=1;   // the pull of a bounce-out visit goes the way of every pull
  if(n===0&&kamWuerfe>0&&typeof nurBullGezogen==='function'&&nurBullGezogen()){ kamWuerfe=bullImBrett=0; return }
  if(n<kamWuerfe){ kamWuerfe=n; if(n===0&&window.Konto) Konto.tempoFrei(sitzung().wuerfe); if(n===0) bmGezogen(); return }
  // Busy (rest check, calibration, dialog): throws stay open, kamWuerfe does not count on; the waiting display reads them after the run (nachholen)
  if(n>kamWuerfe){ if(anwurfWartet&&!wartenAufZiehen&&!bullGetippt&&!P().bot) anwurfLos();   // a throw during "X BEGINNT" starts the game and counts
    if(anwurfWartet) bullStecken=true;   // not a throw of the game: a bull dart reported late sticks like the others
    for(let i=kamWuerfe;i<n;i++){ if(bmBelegt()) break; const f=feldAusBM(liste[i]); kamWuerfe=i+1; bmAbprall=null; const sperre=wurfSperre(); if(sperre){ kam('halb',sperre); continue }
      if(wartenAufZiehen) continue; if(f){ const tv=sitzung().wuerfe.length, tf=window.TD&&tdKopie(f); dart(f); window.TD&&tdWurf(i+1,tf,tv); window.Konto&&Konto.tempoWurf(sitzung().wuerfe,tv) } else kam('halb',Sprache.t('FELD UNBEKANNT {feld}, BITTE TIPPEN',{feld:String(JSON.stringify(liste[i])).slice(0,48)})) } } }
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
// Bot throw tempo: slider in the setup and in the settings dialog, both show EINST.botTempo
const tempoText=f=>komma(f)+'×';
function tempoZeigen(){ [['s','sTempoW'],['e','eTempoW']].map(([p,w])=>[$(p+'Tempo'),$(w)]).forEach(([r,w])=>{ r.min=BOT_TEMPO_MIN; r.max=BOT_TEMPO_MAX; r.step=BOT_TEMPO_SCHRITT; r.value=E().botTempo; r.style.setProperty('--wert',(E().botTempo-BOT_TEMPO_MIN)/(BOT_TEMPO_MAX-BOT_TEMPO_MIN)*100+'%'); w.textContent=tempoText(E().botTempo) }) }
['sTempo','eTempo'].forEach(id=>{ $(id).oninput=e=>{ E().botTempo=tempoWert(e.target.value,E().botTempo); einstSpeichern(); tempoZeigen() } });
function einstZeigen(){ lautAnzeige(); tempoZeigen();
  $('bmOeffnen').href='http://'+adresse()+'/'; $('einst').classList.add('an') }
function einstZu(){ kalReset(); $('einst').classList.remove('an') }
$('btnEinst').onclick=einstZeigen; $('einstZu').onclick=einstZu;
$('einst').onclick=e=>{ if(e.target.id==='einst') einstZu() };
$('eLaut').oninput=e=>{ E().laut=+e.target.value; lautAnzeige(); try{ localStorage.setItem('tj121.laut',E().laut) }catch(x){} };
$('eLaut').onchange=()=>{ audio(); plock() };
$('eRaus').onclick=()=>{ einstZu(); if(window.verlassenFrage) verlassenFrage(statistikZeigen); else statistikZeigen() };

// ---------- Statistics after the game ----------
const heat=$('heat'); let statTab='';
function feldName(x){ return x.n===0?(x.nah?'M'+x.nah:'MISS'):txt(x) }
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
// History of the visit scores
function kurve(v){ const box=$('stKurveBox'); box.innerHTML=''; const k=document.createElementNS(NS,'svg'); k.setAttribute('viewBox','0 0 600 150'); k.setAttribute('preserveAspectRatio','none'); box.appendChild(k);
  if(!v.length) return; const X=i=>v.length<2?300:12+i*(576/(v.length-1)), Y=z=>140-z/180*125;
  [60,100,140].forEach(h=>el('line',{x1:0,x2:600,y1:Y(h),y2:Y(h),stroke:'#262626','stroke-width':1,'vector-effect':'non-scaling-stroke'},k));
  el('polyline',{points:v.map((x,i)=>`${X(i)},${Y(x.z)}`).join(' '),fill:'none',stroke:'#fff','stroke-width':2,'vector-effect':'non-scaling-stroke'},k);
  v.forEach((x,i)=>el('circle',{cx:X(i),cy:Y(x.z),r:4,fill:x.bust?'#ff6b70':x.z>=100?'#3ad16a':'#9a9a9a','vector-effect':'non-scaling-stroke'},k)) }
// Checkout rate: darts at the double (first dart of the checkout route is a double) and how many of them hit
function doppelZielX(w){ if(!w||w.rest==null||w.ia==null||E().out==='single') return null; const v=vorschlagX(w.rest,3-w.ia,E().out), f=v&&v[0]; return f&&f.m===2?{ n:f.n, m:2 }:null }
function coQuote(w){ let fd=0, tr=0; w.forEach(x=>{ const z=doppelZielX(x); if(!z) return; fd++; if(x.n===z.n&&x.m===z.m) tr++ }); return { fd, tr, q:fd?Math.round(tr/fd*100):0 } }
function statTabZeigen(wer){ statTab=wer; const st=sitzung(), alle=st.wuerfe, einer=runde.length===1;
  const sp=wer?runde.find(x=>x.name===wer):(einer?runde[0]:null);
  document.querySelectorAll('#stTabs button').forEach(b=>b.classList.toggle('an',b.dataset.wer===wer));
  const rg=$('stRang');
  if(sp){ const y=pStat(sp), w=alle.filter(x=>x.wer===sp.name), co=coQuote(w,y);
    $('stHero').innerHTML=`<div><small>3-DART-AVERAGE</small><b>${AVG_ZEICHEN+komma(avg(y))}</b><em>${Sprache.t('{punkte} PUNKTE MIT {darts} DARTS',{punkte:y.punkte,darts:y.darts})}</em></div>
      <div><small>FIRST 9</small><b>${AVG_ZEICHEN+komma(f9(y))}</b><em>${Sprache.t('DIE ERSTEN 9 DARTS JEDES LEGS')}</em></div>
      <div><small>${Sprache.t('CHECKOUT-QUOTE')}</small><b class="${co.q>=40?'gruen':''}">${co.q} %</b><em>${Sprache.t('{tr} VON {fd} DARTS AUFS DOPPEL GETROFFEN',{tr:co.tr,fd:co.fd})}</em></div>`;
    const tri=w.filter(x=>x.m===3).length, miss=w.filter(x=>x.n===0).length, n=w.length||1;
    const z=[[Sprache.t('HÖCHSTER CHECKOUT'),y.hochCo||0,'gruen'],['90+',y.b90,''],['130+',y.b130,''],['170+',y.b170,y.b170?'gruen':''],
      [Sprache.t('LEGS GEWONNEN'),y.legsGewonnen,''],[Sprache.t('BESTES LEG'),y.besteLeg?Sprache.einzahl(y.besteLeg+' DARTS'):'0',''],[Sprache.t('TRIPLE-QUOTE'),Math.round(tri/n*100)+' %',''],[Sprache.t('DANEBEN'),Math.round(miss/n*100)+' %','rot']];
    $('stZahlen').innerHTML=z.map(([l,x,c],i)=>`<div class="st-zahl ${c}"><small>${l}</small><b style="animation-delay:${i*35}ms">${x}</b></div>`).join('');
    $('stKurveLbl').textContent=Sprache.t('AUFNAHMEN IM VERLAUF'); kurve(y.aufnahmen);
    rg.hidden=true; felder(w); heatmap(w); return }
  // GESAMT with several players: peak values and comparison table
  const bester=(f)=>runde.slice().sort((a,b)=>f(pStat(b))-f(pStat(a)))[0];
  const ba=bester(y=>+avg(y)), bc=bester(y=>y.hochCo);
  // Final result at the top: sets (if played) and legs, in player order
  const namen=runde.map(x=>esc(x.name).toUpperCase()).join(' : '), kurz=runde.length<=3;
  const fuehrt=f=>bester(y=>f(y)), ergLbl=spielVorbei?Sprache.t('ENDERGEBNIS'):Sprache.t('ZWISCHENSTAND');
  const kachel=(lbl,f,was)=>{ const v=fuehrt(f); return `<div><small>${lbl}</small><b class="gruen">${kurz?stand(y=>f(y)):f(pStat(v))}</b><em>${kurz?was+'  ·  '+namen:Sprache.t('{was} FÜR {name}',{was,name:esc(v.name).toUpperCase()})}</em></div>` };
  $('stHero').innerHTML=(mitSets()? kachel(ergLbl,y=>y.sets,'SETS')+kachel(Sprache.t('LEGS GESAMT'),y=>y.legsGewonnen,'LEGS')
      : kachel(ergLbl,y=>y.legsGewonnen,'LEGS')+`<div><small>${Sprache.t('HÖCHSTER CHECKOUT')}</small><b>${pStat(bc).hochCo||0}</b><em data-t-aus>${esc(bc.name).toUpperCase()}</em></div>`)
    +`<div><small>${Sprache.t('BESTER AVERAGE')}</small><b>${AVG_ZEICHEN+komma(avg(pStat(ba)))}</b><em data-t-aus>${esc(ba.name).toUpperCase()}</em></div>`;
  const tw=alle, n=tw.length||1, pk=runde.reduce((a,x)=>a+pStat(x).punkte,0), dt=runde.reduce((a,x)=>a+pStat(x).darts,0);
  const z=[[Sprache.t('LEGS GESPIELT'),legNr-(spielVorbei?0:1),''],['DARTS',dt,''],['MATCH-AVERAGE',dt?komma((pk/dt*3).toFixed(1)):'0',''],['90+',runde.reduce((a,x)=>a+pStat(x).b90,0),''],
    ['130+',runde.reduce((a,x)=>a+pStat(x).b130,0),''],['170+',runde.reduce((a,x)=>a+pStat(x).b170,0),'gruen'],[Sprache.t('TRIPLE-QUOTE'),Math.round(tw.filter(x=>x.m===3).length/n*100)+' %',''],[Sprache.t('DANEBEN'),Math.round(tw.filter(x=>x.n===0).length/n*100)+' %','rot']];
  $('stZahlen').innerHTML=z.map(([l,x,c],i)=>`<div class="st-zahl ${c}"><small>${l}</small><b style="animation-delay:${i*35}ms">${x}</b></div>`).join('');
  rg.hidden=false; const sortiert=runde.slice().sort((a,b)=>pStat(b).legsGewonnen-pStat(a).legsGewonnen||(+avg(pStat(b)))-(+avg(pStat(a))));
  rg.innerHTML=legUebersicht()+`<div class="st-lbl">${Sprache.t('VERGLEICH  ·  LEGS  ·  AVERAGE  ·  FIRST 9  ·  CHECKOUT  ·  170+')}</div>`+sortiert.map((x,i)=>{ const y=pStat(x), co=coQuote(alle.filter(v=>v.wer===x.name),y);   // nosemgrep: javascript.browser.security.insecure-document-method, javascript.browser.security.insecure-innerhtml, javascript.lang.security.html-in-template-string -- names are escaped with esc(), the rest are numbers and translated constants
    return `<div class="rg-zeile vergleich${i===0?' erst':''}"><span class="pl">${i+1}</span><b data-t-aus>${esc(x.name)}</b><span>${Sprache.einzahl(y.legsGewonnen+' LEGS')}</span><span>${AVG_ZEICHEN+komma(avg(y))}</span><span>${AVG_ZEICHEN+komma(f9(y))}</span><span>${co.q} %</span><span>${y.b170}×</span></div>` }).join('');   // nosemgrep: javascript.lang.security.html-in-template-string -- names are escaped with esc(), the rest are numbers and translated constants
  $('stKurveLbl').textContent=Sprache.t('AUFNAHMEN IM VERLAUF'); kurve(runde.flatMap(x=>pStat(x).aufnahmen).slice(-80));
  felder(tw); heatmap(tw) }
// Leg overview per set: winner, darts, checkout
function legUebersicht(){ if(!LEGLOG.length) return '';
  const zeile=l=>`<div class="rg-zeile leg"><span class="pl">${l.leg}</span><b data-t-aus>${esc(l.sieger)}</b><span>${Sprache.einzahl(l.darts+' DARTS')}</span><span>CHECKOUT ${l.co}</span></div>`;   // nosemgrep: javascript.lang.security.html-in-template-string -- names are escaped with esc(), the rest are numbers and translated constants
  if(!mitSets()) return `<div class="st-lbl">${Sprache.t('LEG-ÜBERSICHT')}</div>`+LEGLOG.map(zeile).join('')+'<div class="leg-abstand"></div>';
  const sets=[...new Set(LEGLOG.map(l=>l.set))];
  return `<div class="st-lbl">${Sprache.t('LEG-ÜBERSICHT PRO SET')}</div>`+sets.map(n=>{ const legs=LEGLOG.filter(l=>l.set===n);
    const st=runde.map(x=>legs.filter(l=>l.sieger===x.name).length), fertig=Math.max(...st)>=+E().legs, sieger=legs[legs.length-1].sieger;
    return `<div class="set-kopf"><span>SET ${n}</span>${fertig?`<b data-t-aus>${esc(sieger)}</b>`:`<b class="offen">${Sprache.t('LÄUFT')}</b>`}<span>${runde.length<=3?st.join(' : ')+' IN LEGS':''}</span></div>`+legs.map(zeile).join('') }).join('')+'<div class="leg-abstand"></div>' }
function felder(w){ const zaehl={}; w.forEach(x=>{ const k=feldName(x); zaehl[k]=(zaehl[k]||0)+1 }); const top=Object.entries(zaehl).sort((a,b)=>b[1]-a[1]), max=top.length?top[0][1]:1;
  $('stFelder').innerHTML=top.slice(0,6).map(([f,n])=>`<div>${f}<span class="balken"><i style="width:${n/max*100}%"></i></span><span>${n}×</span></div>`).join('')||`<div><span>${Sprache.t('Noch keine Würfe')}</span></div>` }
function statistikZeigen(){ const st=sitzung(), w=st.wuerfe;
  if(!w.length){ (window.verlassenFrei&&verlassenFrei(),location.href=AUSWAHL); return }
  meldungWeg(); if(!korrOffen) korrAus();   // an open correction keeps its follow-up: OK still ends it after the window
  const min=Math.max(1,Math.round((Date.now()-(st.start||Date.now()))/60000));
  const ende=spielVorbei?ENDE:null, titel=$('stTitel').children;
  titel[0].textContent=ende?ende.wort+'.':Sprache.t('Spiel.'); titel[1].textContent=ende?ende.name+'.':Sprache.t('Beendet.');
  if(ende) titel[1].setAttribute('data-t-aus',''); else titel[1].removeAttribute('data-t-aus');   // The winner's name stays as it is
  $('stUnter').textContent=(ende?ende.stand+'  ·  ':'')+`${runde.map(p=>p.name.toUpperCase()).join(' & ')}  ·  ${E().start}  ·  ${OUT_NAME[E().out]}  ·  ${min}\u00a0MIN  ·  ${Sprache.einzahl(w.length+' DARTS')}`;
  $('stTabs').innerHTML=`<button data-wer="" role="tab"><span>${Sprache.t('Gesamt')}</span></button>`+(runde.length>1?runde.map(p=>`<button data-wer="${esc(p.name)}" role="tab"><span data-t-aus>${esc(p.name)}</span></button>`).join(''):'');
  $('stWeiter').hidden=spielVorbei;
  $('stat').hidden=false; statTabZeigen('') }
$('stTabs').onclick=e=>{ const b=e.target.closest('button'); if(b) statTabZeigen(b.dataset.wer) };
$('stWeiter').onclick=()=>{ $('stat').hidden=true; fensterZu() };
$('stNeu').onclick=()=>{ $('stat').hidden=true; meldungWeg(); setupZeigen() };

// ---------- Operation ----------
$('btnMiss').onclick=()=>{ tippStartet(); if(korrIdx>=0) korrigieren(korrIdx,{n:0,m:0}); else{ dart({n:0,m:0}) } };
// Full visit: a second tap on the chosen field does not clear the selection, otherwise the next tap on the board already counts for the next visit
$('wuerfe').onclick=e=>{ const w=e.target.closest('.wurf'); if(!w||gesperrt||(spielLaeuft&&(P().bot||P().fern))) return; const i=[...$('wuerfe').children].indexOf(w);
  if(korrIdx===i&&spiel().aufnahme.length>=3&&!spiel().offen) return;
  if(!spiel().aufnahme[i]||korrIdx===i){ korrWahlAus(); zeigen(); if(spiel().offen) frageErneut(); return } korrIdx=i; document.body.classList.add('korrektur'); zeigen() };
$('btnUndo').onclick=()=>{ if(spielLaeuft&&P().fern) return; if(spielLaeuft&&P().bot&&gesperrt) ergebnisFertig(); zurueck() };
$('erg').onclick=e=>{ if(AB) return; const b=e.target.closest('button'); if(anwurfWartet) return anwurfLos(); if(botHalt&&spielLaeuft&&P().bot&&!botFrage()) return botWeiter();
  if(spielVorbei){ if(b&&b.id==='fStat') statistikZeigen(); return }
  if(spielLaeuft&&(P().bot||P().fern)&&!botFrage()) return;
  if(spiel().offen&&gesperrt){ if(b&&b.id==='fOk') frageOk(); else if(b&&b.id==='fKorr') frageKorr(); return }
  if(gesperrt) ergebnisFertig() };
// Hang: if the first dart misses and the camera does not recognise it, "Aufnahme fertig" had no effect on an empty visit. Now the button (only on the own turn) books three misses and passes on, without a prompt; ZURÜCK takes back the last one. Never automatic at the takeout: the board reports takeouts even without darts.
function weiterKnopf(){ const s=spiel(); if(spielLaeuft&&!(typeof spielVorbei!=='undefined'&&spielVorbei)&&!gesperrt&&!korrOffen&&!P().bot&&!P().fern&&!s.offen&&!s.aufnahme.length&&!s.bust&&!(typeof AUSLOS!=='undefined'&&AUSLOS)) for(let i=0;i<3;i++) dart({n:0,m:0});
  aufnahmeEnde(true) }
$('btnNext').onclick=()=>{ if(korrOffen) return korrOk(); if(anwurfWartet) return anwurfLos(); if(spielVorbei) return statistikZeigen(); if(botHalt&&spielLaeuft&&P().bot&&!botFrage()) return botWeiter(); if(spielLaeuft&&(P().bot||P().fern)&&!botFrage()) return; if(spiel().offen) return gesperrt?frageOk():frageErneut(); if(gesperrt) ergebnisFertig(); else weiterKnopf() };
document.addEventListener('keydown',e=>{ if(e.key==='Escape'&&$('setup').classList.contains('an')&&!/INPUT/.test(e.target.tagName)){ setupZu(); return }
  if(e.key==='Escape'&&$('einst').classList.contains('an')){ einstZu(); return } if($('einst').classList.contains('an')||!$('stat').hidden||$('setup').classList.contains('an')||/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
  if(spielVorbei){ if(e.key==='Enter'){ e.preventDefault(); statistikZeigen() } return }
  if(anwurfWartet){ if(e.key==='Enter'||e.key===' '){ e.preventDefault(); anwurfLos() } else if(e.key==='m'||e.key==='M') $('btnMiss').onclick(); return }
  if(botHalt&&(e.key==='Enter'||e.key===' ')&&spielLaeuft&&P().bot&&!botFrage()){ e.preventDefault(); botWeiter(); return }
  if(!korrOffen&&spielLaeuft&&(P().bot||P().fern)&&!botFrage()) return;
  if(e.key==='Escape'){ if(korrIdx>=0){ korrWahlAus(); zeigen() } return }
  if(korrOffen){ if(e.key==='Enter'||e.key===' '){ e.preventDefault(); korrOk() } return }
  if(spiel().offen&&gesperrt){ if(e.key==='Enter'||e.key===' '){ e.preventDefault(); frageOk() } else if(e.key==='Escape'||e.key==='k'||e.key==='K') frageKorr(); return }
  if(e.key==='Enter'||e.key===' '){ e.preventDefault(); if(gesperrt) ergebnisFertig(); else weiterKnopf() } else if(e.key==='Backspace'){ e.preventDefault(); zurueck() } else if(e.key==='m'||e.key==='M'){ dart({n:0,m:0}) } });

// ---------- Start window ----------
const ichAus=new Set();   // own player taken out of this game: in memory only, back after reloading
function setupZeigen(){ const schonOffen=$('setup').classList.contains('an'); botNamen();
  $('sListe').innerHTML=D.profile.map((x,i)=>{ const eigen=typeof Konto!=='undefined'&&Konto.istEigen&&Konto.istEigen(x.name), fest=eigen||typeof Konto!=='undefined'&&!!Konto.kontoFuer&&!!Konto.kontoFuer(x.name);
    if(ichAus.has(i)||!D.mit.includes(i)&&!eigen) return '';  // only those who play along (the own player stays to be brought back); earlier players no longer appear as suggestions in between
    const mit=D.mit.includes(i), nr=mit?D.mit.indexOf(i)+1:'';
    return `<div class="sp-zeile${mit?' mit':''}" data-i="${i}">
      ${mit?`<span class="mitknopf">${nr}</span>`:`<button class="mitknopf" data-mit="${i}" aria-label="${Sprache.t('Mitspielen lassen')}">+</button>`}
      <input class="sp-name${fest?' eigen':''}" data-name="${i}" value="${esc(x.name)}" maxlength="24" autocomplete="off" spellcheck="false"${fest?` readonly aria-label="${Sprache.t('Name aus dem Konto')}" title="${Sprache.t('Name aus dem Konto, nicht änderbar')}"`:` aria-label="${Sprache.t('Name')}"`}>
      ${mit&&nr>1?`<button class="frueh" type="button" data-frueh="${i}" aria-label="${Sprache.t('Früher werfen')}" title="${Sprache.t('Früher werfen')}">▲</button>`:'<span></span>'}<button class="bot-weg" type="button" data-ichweg="${i}" aria-label="${Sprache.t('Aus diesem Spiel nehmen')}">×</button>
    </div>` }).join('')
    +BOTS.map((b,j)=>`<div class="sp-zeile mit bot">
      <span class="mitknopf">${D.mit.length+j+1}</span>
      <div class="bot-name" data-t-aus>${esc(b.name)}</div>
      <div class="sp-cp"><small>${Sprache.t('STÄRKE')}</small><button data-bot="${j}" data-d="-10" aria-label="${Sprache.t('Bot schwächer')}">−</button><b>${b.stufe}+</b><button data-bot="${j}" data-d="10" aria-label="${Sprache.t('Bot stärker')}">+</button></div>
      <button class="bot-weg" data-botweg="${j}" aria-label="${Sprache.t('Bot entfernen')}">×</button>
    </div>`).join('');
  [['#sStart','start',true],['#sOut','out',false],['#sIn','inn',false],['#sLegs','legs',true],['#sSets','setsWahl',true],['#sAnwurf','anwurf',false],['#sBullRegel','bullRegel',false]].forEach(([sel,k,zahl])=>
    document.querySelectorAll(sel+' button').forEach(b=>b.classList.toggle('an',zahl?+b.dataset.v===+E()[k]:b.dataset.v===E()[k])));
  $('sMitSets').setAttribute('aria-checked',mitSets()?'true':'false'); $('sSetsTeil').classList.toggle('aus',!mitSets());
  $('sLegsLbl').textContent=mitSets()?Sprache.t('JE SET FIRST TO … LEGS'):Sprache.t('FIRST TO … LEGS');
  { const regeln={start:E().start,out:OUT_NAME[E().out]};
  $('sErkl').textContent=[E().inn==='double'?Sprache.t('Spiele von {start} auf null mit „{out}“ und „DOUBLE-IN“.',regeln):Sprache.t('Spiele von {start} auf null mit „{out}“.',regeln),
    Sprache.t('Überwirfst du dich, bleibt dein Rest wie vor der Aufnahme.'),
    +E().sets>0?Sprache.t('Es gilt First to {sets} Sets, je Set First to {legs} Legs.',{sets:E().sets,legs:E().legs}):+E().legs===1?Sprache.t('Es gilt First to {legs} Leg.',{legs:E().legs}):Sprache.t('Es gilt First to {legs} Legs.',{legs:E().legs}),
    +E().sets>0?Sprache.t('Der Anwurf wechselt mit jedem Leg und mit jedem Set.'):Sprache.t('Der Anwurf wechselt mit jedem Leg.'),Sprache.t('Allein ist es Solo-Training, Bots spielen mit.')].join(' ') }
  $('sTempoTeil').hidden=!BOTS.length; tempoZeigen();
  $('sAnwurfTeil').hidden=teilnehmer()<2||!!window.ONLINE;
  $('sBullRegelTeil').hidden=E().anwurf!=='bull'||$('sAnwurfTeil').hidden;
  $('sAnwurfErkl').textContent=E().anwurf==='bull'?Sprache.t('Beim Start wirft jeder einen Dart aufs Bull.')+' '+(E().bullRegel==='mm'?Sprache.t('Bull schlägt 25, 25 schlägt den Rest, sonst gewinnt der kleinere Abstand zur Mitte. Bei Gleichstand im Bull werfen nur diese Spieler noch einmal.'):Sprache.t('Es zählt nur der Ring: Inner Bull schlägt Outer Bull, Outer Bull schlägt außerhalb. Wer im besten Ring gleichauf liegt, wirft noch einmal.')):Sprache.t('Spieler 1 wirft im ersten Leg an.');
  const n=teilnehmer(), hinweis=n>8?Sprache.t('HÖCHSTENS 8 SPIELER'):n<1?Sprache.t('MINDESTENS 1 SPIELER'):'';
  $('sHinweis').textContent=hinweis; $('sLos').disabled=!!hinweis; $('sBot').disabled=n>=8;
  const k=$('sKam'); k.setAttribute('aria-checked',kameraAktiv()?'true':'false'); k.disabled=boardDa===false;
  k.querySelector('span').textContent=boardDa===false?Sprache.t('ERKENNUNG LÄUFT NICHT, EINTRAGEN PER TIPPEN'):Sprache.t('KAMERA-ERKENNUNG AUF DIESEM PC');
  $('sListe').classList.toggle('rein',!schonOffen);
  $('setup').classList.add('an') }
function einstWahl(sel,k,zahl){ document.querySelectorAll(sel+' button').forEach(b=>b.onclick=()=>{ E()[k]=zahl?+b.dataset.v:b.dataset.v; einstSpeichern(); setupZeigen() }) }
einstWahl('#sStart','start',true); einstWahl('#sOut','out',false); einstWahl('#sIn','inn',false); einstWahl('#sLegs','legs',true); einstWahl('#sAnwurf','anwurf',false); einstWahl('#sBullRegel','bullRegel',false);
// Sets: switch on/off, count 1 to 9 like the legs (remembered, even when sets are off)
document.querySelectorAll('#sSets button').forEach(b=>b.onclick=()=>{ E().setsWahl=+b.dataset.v; if(mitSets()) E().sets=E().setsWahl; einstSpeichern(); setupZeigen() });
$('sMitSets').onclick=()=>{ E().sets=mitSets()?0:E().setsWahl; einstSpeichern(); setupZeigen() };
$('sListe').onclick=e=>{ const b=e.target.closest('button'); if(!b) return;
  if(b.dataset.ichweg!=null){ const i=+b.dataset.ichweg; D.mit=D.mit.filter(x=>x!==i); ichAus.add(i); speichern(); setupZeigen(); return }
  if(b.dataset.frueh!=null){ const i=+b.dataset.frueh, k=D.mit.indexOf(i); if(k>0){ D.mit=D.mit.slice(); [D.mit[k-1],D.mit[k]]=[D.mit[k],D.mit[k-1]]; speichern(); setupZeigen() } return }
  if(b.dataset.mit!=null){ const i=+b.dataset.mit; if(D.mit.includes(i)) D.mit=D.mit.filter(x=>x!==i); else if(teilnehmer()<8) D.mit=D.mit.concat(i); speichern(); setupZeigen() }
  else if(b.dataset.bot!=null){ const x=BOTS[+b.dataset.bot]; x.stufe=Math.min(120,Math.max(20,x.stufe+(+b.dataset.d))); setupZeigen() }
  else if(b.dataset.botweg!=null){ BOTS.splice(+b.dataset.botweg,1); setupZeigen() } };
$('sListe').oninput=e=>{ const i=e.target.dataset.name; if(i==null||e.target.readOnly) return; D.profile[+i].name=e.target.value.slice(0,24); speichern() };
$('sListe').addEventListener('focusout',e=>{ const i=e.target.dataset.name; if(i==null||e.target.readOnly) return; if(!e.target.value.trim()){ D.profile[+i].name='Spieler '+(+i+1); setupZeigen() } speichern() });
$('sListe').onkeydown=e=>{ if(e.key==='Enter'&&e.target.dataset.name!=null) e.target.blur() };
// New profile: without a name "Spieler n", with the name of the fellow players with an account (see assets/spieler-neu.js)
function profilNeu(name){ D.profile.push(neuesProfil(name||'Spieler '+(D.profile.length+1))); if(teilnehmer()<8) D.mit.push(D.profile.length-1); speichern(); setupZeigen();
  const f=document.querySelector(`[data-name="${D.profile.length-1}"]`); if(f){ f.focus(); f.select() } }
$('sNeu').onclick=()=>SpielerNeu.oeffnen({ ohneKonto:()=>profilNeu(), mitKonto:(n,k)=>profilNeu(Konto.gastProfil(n,k,D.profile.map(p=>p.name))), online:()=>{ const s=$('sOnline'); if(!s||s.hidden) return false; s.scrollIntoView({block:'center',behavior:'smooth'}); const b=s.querySelector('button'); if(b) b.focus({preventScroll:true}); return true } });
$('sBot').onclick=()=>{ if(teilnehmer()>=8) return; BOTS.push(neuerBot(50)); setupZeigen() };
$('sKam').onclick=()=>{ if(boardDa===false) return; E().kam=+E().kam===1?0:1; setupZeigen(); kameraStart() };
let spielLaeuft=false;
function setupZu(){ if(spielLaeuft&&!spielVorbei){ $('setup').classList.remove('an'); fensterZu() } else (window.verlassenFrei&&verlassenFrei(),location.href=AUSWAHL) }
$('setupZu').onclick=setupZu;
// Training data (assets/trainingsdaten.js): hooks are thin and must never disturb the game (try/catch). Players with an account and consent: images per recognised dart, upload at the end of the visit
const tdSpieler=p=>({ name:p.name, konto:p.bot||p.fern?null:Konto.kontoFuer(p.name), eigen:!!Konto.istEigen(p.name), bot:!!p.bot, fern:!!p.fern });
const tdKopie=f=>f?{ n:f.n, m:f.m, x:f.x, y:f.y }:null;
function tdWurf(n,f,vor){ try{ if(window.TD&&f&&sitzung().wuerfe.length>vor) TD.wurf(tdSpieler(P()),n,spiel().aufnahme.length-1,f) }catch(e){} }
function tdShortened(){ try{ if(window.TD) TD.shortened(tdSpieler(P()),spiel().aufnahme.length) }catch(e){} }
function tdEnde(p,aufnahme){ try{ if(window.TD) TD.ende(tdSpieler(p),aufnahme.slice()) }catch(e){} }
function tdAnzeigen(){ try{ if(window.TD) TD.anzeigen() }catch(e){} }
function tdStart(){ try{ if(window.TD&&window.Konto) TD.start({ adresse, boardOk:()=>!!bmBasis&&boardDa!==false&&+E().kam===1, spieler:()=>spielLaeuft?runde.map(tdSpieler):[], anzeige:[$('kopfTd'),$('kopfTdTr')] }) }catch(e){} }
tdStart();
// Detection source (assets/erkennung.js): switch only between games or on loss, never in the middle of a visit; neu() reconnects after a switch between games
if(window.ERK) ERK.start({ zustand:()=>({ laeuft:spielLaeuft&&!(typeof spielVorbei!=='undefined'&&spielVorbei)&&!(typeof sieger!=='undefined'&&sieger), verbunden:!!bmBasis&&boardDa===true, wuerfe:kamWuerfe }),
  neu:()=>{ wsNr++; bmBasis=false; kamWuerfe=0; boardDa=null; kam('halb',Sprache.t('VERBINDET NEU ...')); kameraStart() } });
{ const kamOhneTd=kam, boardOhneTd=boardAnzeige; kam=function(){ kamOhneTd.apply(this,arguments); tdAnzeigen() }; boardAnzeige=function(){ boardOhneTd.apply(this,arguments); tdAnzeigen() } }   // Board status changes: re-evaluate the dot
function matchStart(starter=0){ botNamen(); LEGLOG=[]; ENDE=null;
  runde=D.mit.map(i=>D.profile[i]).concat(BOTS.slice()); runde.forEach(p=>{ if(!p.bot&&!p.name.trim()) p.name='Spieler' });
  spielLaeuft=true; spielVorbei=false; botHalt=false; matchSieger=null; PS.clear(); SITZ=neueSitzung(); if(window.TD) TD.matchStart(); dranIdx=legStarter=starter; legNr=1; UNDO=[]; wartenAufZiehen=false; gameShotGesagt=false; anwurfWartet=gameOnOffen=false; bullImBrett=0; anwurfTimerAus(); korrAus(); gesperrt=false; G=neueAufnahme(P()) }
function spielGehtLos(starter,nachBull){ matchStart(starter); meldungWeg(); $('setup').classList.remove('an'); speichern(); zeigen(); audio();
  if(!nachBull) return gameOn();
  // After the bull-off the band "X BEGINNT" comes first; Game on comes when the bull darts are pulled
  const stecken=kameraAktiv()&&kamWuerfe>0; anwurfWartet=true; wartenAufZiehen=bullStecken=stecken;
  meldung('set',Sprache.t('{name} beginnt',{name:`<span data-t-aus>${esc(P().name)}</span>`}),stecken?Sprache.t('PFEILE ZIEHEN'):'',stecken?0:ANWURF_BAND_MS);
  anwurfBis=Date.now()+ANWURF_BAND_MS; if(!stecken) anwurfTimer=setTimeout(anwurfLos,ANWURF_BAND_MS) }
const ANWURF_BAND_MS=3500; let anwurfWartet=false, anwurfTimer=0, anwurfBis=0;   // anwurfBis: end of the minimum time, for a takeout that comes earlier
function anwurfTimerAus(){ clearTimeout(anwurfTimer); anwurfTimer=anwurfBis=0 }
// Bull darts pulled: "X BEGINNT" stays up for its minimum time, like the result band of the bull-off
function anwurfGezogen(){ const rest=Math.min(anwurfBis-Date.now(),ANWURF_BAND_MS);   // never longer, also after the clock was set back
  if(rest<=0) return anwurfLos();
  wartenAufZiehen=bullGetippt=false;   // from here on a throw starts the game and counts
  clearTimeout(anwurfTimer); anwurfTimer=setTimeout(anwurfLos,rest) }
// bullStecken: "X BEGINNT" waits for the bull darts. bullGetippt: the last bull-off dart was tapped, so the camera may still report it late.
let bullStecken=false, bullGetippt=false, gameOnOffen=false;   // gameOnOffen: a new bull-off dropped the pending start
// Camera darts left over from the bull-off are no throws: pulling nothing but them leaves an unfinished visit open. bullImBrett counts them.
let bullImBrett=0;
function nurBullGezogen(){ const s=spiel(); return kamWuerfe<=bullImBrett&&!s.offen&&s.aufnahme.length<3 }
function gameOn(){ nameWechsel(); sage('Game on!'); botNaechste=Date.now()+botPause(1600) }
// A tapped dart or MISS in the rest of the minimum time starts the game and counts, as a camera throw does.
// Not while the camera still sees a bull dart (reported late): its pull would end the visit after this one dart.
function tippStartet(){ if(anwurfWartet&&!wartenAufZiehen&&!(kameraAktiv()&&kamWuerfe>0)&&!P().bot&&!P().fern&&!wurfSperre()) anwurfLos() }
function anwurfLos(){ if(!anwurfWartet) return; anwurfWartet=false; wartenAufZiehen=false; bullImBrett=bullStecken?kamWuerfe:0; anwurfTimerAus(); meldungWeg(); gameOn() }
$('sLos').onclick=()=>{ if($('sLos').disabled||AB) return; if(ausbullenGewaehlt()) ausbullenStart(); else spielGehtLos(0) };

// ---------- Throw-in: bull-off ----------
// Two rules (setting bullRegel). Input per player in throwing order {art:'bull'|'25'|'daneben', mm}.
// 'pdc' (default): only the ring counts, inner bull before outer bull before outside. Whoever ties in the best ring (also outside) throws again, in reverse order. Distances do not count, no question.
// 'mm' (WDF rule, PDC practice): bull before 25 before anything else, otherwise the smaller distance wins. Equal throws in the same bull ring: only these players throw again. Without a distance "daneben" is not comparable: then the question decides.
function bullRang(wuerfe,regel){ const RANG={bull:0,'25':1,daneben:2}, ids=wuerfe.map((w,i)=>w?i:-1).filter(i=>i>=0);
  if(!ids.length) return { sieger:null, nochmal:null, frage:null };
  const best=Math.min(...ids.map(i=>RANG[wuerfe[i].art])), spitze=ids.filter(i=>RANG[wuerfe[i].art]===best);
  if(spitze.length===1) return { sieger:spitze[0], nochmal:null, frage:null };
  if(best<2||regel!=='mm') return { sieger:null, nochmal:spitze.slice().reverse(), frage:null };
  if(spitze.some(i=>!Number.isFinite(wuerfe[i].mm))) return { sieger:null, nochmal:null, frage:spitze };
  const kleinst=Math.min(...spitze.map(i=>wuerfe[i].mm)), nah=spitze.filter(i=>wuerfe[i].mm===kleinst);
  return nah.length===1?{ sieger:nah[0], nochmal:null, frage:null }:{ sieger:null, nochmal:null, frage:nah } }
const AUS_BOT_MS=900, AUS_INTRO_MS=2500, AUS_ERG_MS=3200, AUS_GLEICH_MS=4000, AUS_BEGINNT_MS=3200, AUS_SCHRIFT_MIN=22, AUS_BAND_ABSTAND=16;
let AB=null;   // running bull-off: { teil, kreis (indices of the throwers in throwing order), w (throws of this round), alt (throws of earlier rounds), sieger, siegWert, frage, runden, hinweis, t, phase ('intro'|'wirft'|'erg'|'gleich'|'frage'|'sieg'), neu (throwers of the next round on a tie), ergBis (earliest end of the result band), getippt (last human throw was tapped) }
const ausbullenGewaehlt=()=>E().anwurf==='bull'&&teilnehmer()>=2&&!window.ONLINE;
const ausDlg=document.createElement('div'); ausDlg.id='ausDlg'; ausDlg.setAttribute('role','dialog'); ausDlg.setAttribute('aria-label',Sprache.t('Ausbullen')); ausDlg.tabIndex=-1;   // Focus on the dialog, not on ABBRECHEN: Enter/space would otherwise cancel; Escape goes via document
// Stage with board; the bands come from the banner system (meldung, #erg) with the types ausintro, auswirft, ausok, ausnein, ausgleich
ausDlg.innerHTML=`<div class="aus-bug">${Sprache.t('AUSBULLEN')}</div><div class="aus-schritte" id="ausSchr" aria-hidden="true"></div>`+
  `<div class="aus-buehne dim" id="ausBuehne"><svg class="aus-brett" id="ausBrett" viewBox="-240 -240 480 480" role="img" aria-label="${Sprache.t('Bull-Würfe auf der Scheibe')}"></svg></div>`+
  `<div class="aus-fuss" id="ausFuss"><p class="aus-hinweis" id="ausHinweis" role="status"></p>`+
  `<div class="aus-manuell" id="ausWurf"><span>${Sprache.t('Keine Kamera? Von Hand:')}</span><div class="btns"><button type="button" data-art="bull">BULL</button><button type="button" data-art="25">25</button><button type="button" data-art="daneben">${Sprache.t('DANEBEN')}</button></div></div>`+
  `<div class="aus-frage" id="ausFrage" hidden></div></div><button type="button" class="aus-abbruch" id="ausAbbruch">${Sprache.t('ABBRECHEN')}</button>`;
document.body.appendChild(ausDlg);
// Board: always the whole board, throws as number marks (number = player); tapping enters the throw
if(document.fonts&&typeof document.fonts.addEventListener==='function') document.fonts.addEventListener('loadingdone',()=>{ if(AB) ausPassen($('ergBand')) });   // Font loaded late: measure the fit again
const AUS_MARKE_MM=14, AUS_MARKE_MIN_PX=12, ausBrett=$('ausBrett'); baueScheibe(ausBrett,236); const ausMarken=el('g',{'pointer-events':'none'},ausBrett);
// Throws without coordinates (button) get a substitute position in the ring that was hit, rotated per player so marks do not overlap
function ausPunkt(w,pi){ if(Number.isFinite(w.x)) return [w.x,w.y]; if(w.art==='daneben') return null; return pol(w.art==='bull'?R.bi*.55:(R.bi+R.bo)/2,pi*137) }
// Marks: earlier rounds and throws of other throwers pale; in the result only the last throw strong, at the question all, at the end the winner green
function ausMarkenListe(a){ const ph=a.phase, n=a.w.length;
  const jetzt=a.w.map((w,k)=>({w,pi:a.kreis[k],alt:!(ph==='frage'||ph==='gleich'||(ph==='erg'&&k===n-1)||(ph==='sieg'&&a.kreis[k]===a.sieger)),sieg:ph==='sieg'&&a.kreis[k]===a.sieger}));
  return a.alt.map(m=>({...m,alt:true,sieg:false})).concat(jetzt).map(m=>({...m,pt:ausPunkt(m.w,m.pi)})).filter(m=>m.pt) }
function ausBrettZeigen(){ const marken=ausMarkenListe(AB);
  const px=ausBrett.getBoundingClientRect().width||260, r=Math.max(AUS_MARKE_MM,AUS_MARKE_MIN_PX*480/px);   // Mark at least 12 px radius, even with a small board
  ausMarken.innerHTML='';
  marken.forEach(m=>{ const g=el('g',{class:'aus-marke'+(m.alt?' alt':'')+(m.sieg?' sieg':'')},ausMarken), [x,y]=m.pt;
    el('circle',{cx:x,cy:y,r},g); el('text',{x,y:y+r*.42,'font-size':r*1.25,'text-anchor':'middle'},g).textContent=m.pi+1 }) }
ausBrett.addEventListener('click',ev=>{ const a=AB; if(!a||!ausMenschDran(a)) return;
  const pt=ausBrett.createSVGPoint(); pt.x=ev.clientX; pt.y=ev.clientY; const p=pt.matrixTransform(ausBrett.getScreenCTM().inverse());
  ausEingabe(ausArt(feldAusMm(p.x,p.y)),{x:p.x,y:p.y}) });
const ausName=i=>(AB.teil[i].name||'').trim()||'Spieler';
// Band texts (pure, without DOM): titel = large line, text = line below. PDC rule without millimetres: "DANEBEN"; mm only with the rule "mm" and as the distance to the outer bull ring
const ausMitMm=()=>E().bullRegel==='mm';
function ausMmText(w,mitMm){ return mitMm&&Number.isFinite(w.mm)?Sprache.t('{mm} MM DANEBEN',{mm:Math.max(1,Math.round(w.mm-R.bo))}):Sprache.t('DANEBEN') }
function ausWertText(w,mitMm){ return w.art==='bull'?'BULL':w.art==='25'?'25':ausMmText(w,mitMm) }
function ausWurfBand(name,w,mitMm){ const n=String(name).toUpperCase();
  if(w.art==='bull') return { art:'ausok', titel:'BULL', text:Sprache.t('{name} HAT BULL GEWORFEN',{name:n}) };
  if(w.art==='25') return { art:'ausok', titel:'25', text:Sprache.t('{name} HAT 25 GEWORFEN',{name:n}) };
  return { art:'ausnein', titel:ausMmText(w,mitMm), text:Sprache.t('{name} HAT GEWORFEN',{name:n}) } }
function ausNamen(liste){ const n=liste.map(x=>String(x).toUpperCase()); return n.length<2?n.join(''):Sprache.t('{liste} UND {letzter}',{liste:n.slice(0,-1).join(', '),letzter:n[n.length-1]}) }
function ausGleichBand(namen,w,mitMm){ return { art:'ausgleich', titel:Sprache.t('GLEICHSTAND – NOCHMAL'), text:Sprache.t('{namen} HABEN {wert} · UMGEKEHRTE REIHENFOLGE',{namen:ausNamen(namen),wert:ausWertText(w,mitMm)}) } }
function ausWirftBand(name,j,m){ return { art:'auswirft', titel:Sprache.t('{name} WIRFT',{name:String(name).toUpperCase()}), text:Sprache.t('AUSBULLEN · SPIELER {nr} VON {anzahl}',{nr:j+1,anzahl:m}) } }
function ausSiegBand(name,wert){ return { art:'ausok', titel:Sprache.t('{name} FÄNGT AN',{name:String(name).toUpperCase()}), text:Sprache.t('AUSBULLEN GEWONNEN')+(wert?' · '+wert:'') } }
// Band via meldung(): at the bottom above the footer (marks stay free), the intro in the middle; no logo, no darkening, taps on the board pass through
function ausBand(b,ms,mitte){ const e=$('erg'), t=esc(b.text).replace(/ · (.+)$/,'&nbsp;· <span class="aus-nw">$1</span>');
  meldung(b.art,`<span>${esc(b.titel)}</span>`,t,AB&&AB.demo?0:ms);
  e.classList.remove('haelt'); e.classList.add('leicht','aus'); e.classList.toggle('mitte',!!mitte);
  const bp=$('ausFuss').offsetHeight+$('ausAbbruch').offsetHeight+64; e.style.setProperty('--bp',mitte?'0px':bp+'px'); ausPassen($('ergBand'));
  ausBrettPlatz(bp+$('ergBand').offsetHeight+AUS_BAND_ABSTAND) }
// The board leaves room at the bottom for the slanted band (measured, also at the intro; never larger again (new per bull-off, AB.platz), so it does not jump between the bands): band and board do not overlap
function ausBrettPlatz(px){ if(!AB) return; AB.platz=Math.max(AB.platz||0,px); ausDlg.style.setProperty('--aus-platz',AB.platz+'px'); ausBrettZeigen() }
// Shrink the font until no word sticks out over the edge (long names); wrap only at spaces
function ausPassen(band){ band.querySelectorAll('b,small').forEach(t=>{ t.style.fontSize=''; let fs=parseFloat(getComputedStyle(t).fontSize);
  while(t.scrollWidth>t.clientWidth+1&&fs>AUS_SCHRIFT_MIN){ fs-=2; t.style.fontSize=fs+'px' } }) }
function ausBandZeigen(){ const a=AB, ph=a.phase, mm=ausMitMm();
  if(ph==='intro') return ausBand({ art:'ausintro', titel:Sprache.t('AUSBULLEN'), text:Sprache.t('WER FÄNGT AN? EIN WURF AUFS BULL') },AUS_INTRO_MS,true);
  if(ph==='wirft') return ausBand(ausWirftBand(ausName(a.kreis[a.w.length]),a.w.length,a.kreis.length),0);
  if(ph==='erg'){ const k=a.w.length-1; return ausBand(ausWurfBand(ausName(a.kreis[k]),a.w[k],mm),a.zieh?0:AUS_ERG_MS) }   // 0: the band stays while the dart sticks
  if(ph==='gleich') return ausBand(ausGleichBand(a.kreis.filter(pi=>a.neu.includes(pi)).map(ausName),a.w[a.kreis.indexOf(a.neu[0])],mm),AUS_GLEICH_MS);
  if(ph==='frage') return ausBand({ art:'auswirft', titel:Sprache.t('WER WAR NÄHER?'), text:Sprache.t('AUSBULLEN') },0);
  if(ph==='sieg') return ausBand(ausSiegBand(ausName(a.sieger),a.siegWert),AUS_BEGINNT_MS) }
// Who throws next (index in teil) or null if no throw is accepted any more (question, win, last throw without repeat)
function ausWerNaechst(a){ const p=a.phase;
  if(p==='intro'||p==='wirft') return a.kreis[a.w.length];
  if(p==='gleich') return a.neu[0];
  if(p==='erg'){ if(a.w.length<a.kreis.length) return a.kreis[a.w.length]; const r=bullRang(a.w,E().bullRegel); return r.nochmal?a.kreis[r.nochmal[0]]:null }
  return null }
const ausMenschDran=a=>{ const pi=ausWerNaechst(a); return pi!=null&&!a.teil[pi].bot };
function ausZeigen(){ const a=AB, ph=a.phase, pi=ausWerNaechst(a), bot=pi!=null&&a.teil[pi].bot;
  $('ausBuehne').classList.toggle('dim',ph==='intro'||ph==='wirft'); $('ausBuehne').classList.toggle('halb',ph==='sieg');
  const total=a.teil.length+3, lit=ph==='sieg'?total:ph==='intro'?1:Math.min(total-1,2+a.alt.length+a.w.length);   // Progress: intro, one per throw, end
  $('ausSchr').style.setProperty('--n',total); $('ausSchr').innerHTML=Array.from({length:total},(_,i)=>`<i class="${i<lit?'an':''}"></i>`).join('');
  $('ausWurf').classList.toggle('verborgen',!(ph==='wirft'&&!bot)); $('ausWurf').hidden=ph==='frage'; $('ausWurf').querySelectorAll('button').forEach(b=>{ b.disabled=bot });
  $('ausFrage').hidden=ph!=='frage'; $('ausFrage').innerHTML=ph==='frage'?a.frage.map(p=>`<button type="button" data-p="${p}" data-t-aus>${esc(ausName(p).toUpperCase())}</button>`).join(''):'';
  const hw=a.hinweis||(a.zieh?Sprache.t('PFEILE ZIEHEN'):''); $('ausHinweis').textContent=hw; $('ausHinweis').hidden=!hw; ausBrettZeigen() }
// Phase change: display, band and tick (intro and result continue by themselves)
function ausPhase(p){ const a=AB; clearTimeout(a.t); a.phase=p; ausZeigen(); ausBandZeigen(); if(a.demo) return;
  if(p==='intro') a.t=setTimeout(()=>{ if(AB===a) ausPhase('wirft') },AUS_INTRO_MS);
  else if(p==='erg'){ a.ergBis=Date.now()+AUS_ERG_MS; if(a.zieh) ausZiehWache(); else a.t=setTimeout(()=>{ if(AB===a) ausWeiter() },AUS_ERG_MS) }
  else if(p==='gleich') a.t=setTimeout(()=>{ if(AB===a) ausGleichEnde() },AUS_GLEICH_MS);
  else if(p==='wirft') ausTakt();
  else if(p==='sieg') a.t=setTimeout(()=>{ if(AB===a) ausSiegEnde() },AUS_BEGINNT_MS) }
function ausSiegEnde(){ const a=AB; bullGetippt=!!a.getippt; ausSchliessen(); spielGehtLos(a.sieger,true) }
// Index in teil of the winner once it is settled: during the winner band, or during the result band of the last throw. Else null.
function ausSteht(a){ if(a.phase==='sieg') return a.sieger; if(a.phase!=='erg'||a.w.length<a.kreis.length) return null;
  const r=bullRang(a.w,E().bullRegel); return r.sieger==null?null:a.kreis[r.sieger] }
// A camera throw of the settled human winner ends the bands at once, so it counts as the first dart of the game (true: the bull-off is over)
function ausWurfBeendet(n){ const a=AB, pi=ausSteht(a); if(pi==null||a.teil[pi].bot||a.getippt||kamWuerfe||!n||bmBelegt()) return false; ausWeiter(); ausSiegEnde(); return true }
function ausTakt(){ const a=AB; clearTimeout(a.t); if(a.phase!=='wirft') return; const wer=a.kreis[a.w.length]; if(!a.teil[wer].bot) return;
  a.t=setTimeout(()=>{ if(AB!==a||a.phase!=='wirft') return; if(window.bmBelegt&&bmBelegt()){ ausTakt(); return }
    const pt=botWurf({n:25,m:2},a.teil[wer].stufe), f=feldAusMm(pt.x,pt.y); ausWurf(ausArt(f),pt) },AUS_BOT_MS) }
const ausArt=f=>f.n===25?(f.m===2?'bull':'25'):'daneben';
// After the result band: next thrower, or scoring (winner, question, tie with a repeat of the best in reverse order)
function ausWeiter(){ const a=AB; if(!a||a.phase!=='erg') return;
  if(a.w.length<a.kreis.length) return ausPhase('wirft');
  const r=bullRang(a.w,E().bullRegel), pi=k=>a.kreis[k];
  if(r.sieger!=null) return ausEntschieden(pi(r.sieger),ausWertText(a.w[r.sieger],ausMitMm()));
  if(r.frage){ a.frage=r.frage.map(pi); return ausPhase('frage') }
  a.neu=r.nochmal.map(pi); ausPhase('gleich') }
function ausGleichEnde(){ const a=AB; if(!a||a.phase!=='gleich') return;
  a.alt=a.alt.concat(a.w.map((w,k)=>({w,pi:a.kreis[k],alt:true}))); a.kreis=a.neu; a.neu=null; a.w=[]; a.runden++; ausPhase('wirft') }
// A throw during the intro, result or tie band is accepted and advances the band; false if no throw counts right now
function ausBereit(){ const a=AB; if(a.phase==='erg') ausWeiter(); if(a.phase==='gleich') ausGleichEnde(); else if(a.phase==='intro') ausPhase('wirft'); return a.phase==='wirft' }
// pt: board coordinates in mm or null (button). The distance counts only with the rule "mm" and only outside the bull rings (bullRang)
function ausWurf(art,pt){ const a=AB; if(!a||a.phase!=='wirft') return; a.hinweis='';
  a.w.push({ art, mm:art==='daneben'&&pt?Math.hypot(pt.x,pt.y):null, x:pt?pt.x:null, y:pt?pt.y:null }); ausPhase('erg') }
function ausEingabe(art,pt,ziehen){ const a=AB; if(!a||a.zieh||!ausMenschDran(a)||!ausBereit()) return false; a.zieh=!!ziehen; a.getippt=!ziehen&&!kamWuerfe; ausWurf(art,pt); return true }
// The next one comes only after the takeout: after a camera throw the result stays until the camera reports Takeout (0 throws after 1 before), at least AUS_ERG_MS. Tapped throws and a missing camera know no takeout: there it continues after the short pause as before.
// If the counter jumps to 0 without a takeout (detection reset) or the connection drops, that counts as pulled; otherwise the bull-off would hang.
const AUS_ZIEH_PRUEF_MS=500;
function ausZiehWache(){ const a=AB; if(!a||!a.zieh) return; clearTimeout(a.t);
  a.t=setTimeout(()=>{ if(AB!==a||!a.zieh) return; if(!kameraAktiv()||!bmBasis||Date.now()-bmLetzterZeit>BM_TOT_MS) return ausGezogen(); ausZiehWache() },AUS_ZIEH_PRUEF_MS) }
function ausGezogen(){ const a=AB; if(!a||!a.zieh) return; a.zieh=false; clearTimeout(a.t); ausZeigen(); if(a.phase!=='erg') return;
  const rest=Math.min(a.ergBis-Date.now(),AUS_ERG_MS);   // never longer, also after the clock was set back
  if(rest>0) a.t=setTimeout(()=>{ if(AB===a) ausWeiter() },rest); else ausWeiter() }
function ausEntschieden(pi,wert){ const a=AB; a.sieger=pi; a.frage=null; a.siegWert=wert||''; if(!a.demo) sage(`${ausName(pi)} to throw first`); ausPhase('sieg') }
function ausSchliessen(){ const lief=!!AB; if(AB) clearTimeout(AB.t); AB=null; ausDlg.classList.remove('an'); document.documentElement.classList.remove('ausbullen');
  if(lief){ clearTimeout(mTimer); clearTimeout(mTimer2); $('erg').classList.remove('an','raus','haelt','leicht','aus','mitte') } }
function ausbullenStart(){ botNamen(); const teil=D.mit.map(i=>D.profile[i]).concat(BOTS.slice());
  AB={ teil, kreis:teil.map((_,i)=>i), w:[], alt:[], sieger:null, siegWert:'', frage:null, runden:1, hinweis:'', t:0, phase:'', neu:null };
  anwurfTimerAus(); if(anwurfWartet&&!wartenAufZiehen){ anwurfWartet=false; gameOnOffen=true }   // a game start on a timer would take down the intro band (a cancel makes up for it); one waiting for darts stays
  document.documentElement.classList.add('ausbullen'); ausDlg.classList.add('an'); sage('Bull off'); ausPhase('intro');
  // No calibration during the bull-off
  ausDlg.focus() }
// Camera: a throw counts with bull or 25 even without coordinates, otherwise only with; takeout only advances the counter
function ausbullenKamera(n,liste){ n=Math.min(n,liste.length);   // numThrows comes from outside (also Infinity): never beyond the delivered throws
  if(n===0&&bmTakeoutLaeuft(bmLetzter)) return;   // not yet a takeout (hand in front of the board); a hanging one ends with bmTakeoutHaengt
  if(n===0&&AB&&AB.zieh){ kamWuerfe=0; return ausGezogen() }
  if(n<kamWuerfe){ kamWuerfe=n; return }
  for(let i=kamWuerfe;i<n;i++){ if(bmBelegt()) break; kamWuerfe=i+1; const a=AB; if(!a||a.zieh||!ausMenschDran(a)) continue;
    const f=feldAusBM(liste[i]), pt=f&&Number.isFinite(f.x)&&Number.isFinite(f.y)?{x:f.x,y:f.y}:null;
    const zieh=kameraAktiv(); if(f&&f.n===25) ausEingabe(ausArt(f),pt,zieh); else if(pt) ausEingabe('daneben',pt,zieh); else { a.hinweis=Sprache.t('NICHT ERKANNT, BITTE TIPPEN'); ausZeigen() } } }
$('ausWurf').onclick=e=>{ const b=e.target.closest('button'); if(b&&!b.disabled) ausEingabe(b.dataset.art,null) };
$('ausFrage').onclick=e=>{ const b=e.target.closest('button'); if(b&&AB&&AB.phase==='frage') ausEntschieden(+b.dataset.p,'') };
// Back in the old game: if its start still waits and the darts are gone, it goes ahead now (the start window is still open)
$('ausAbbruch').onclick=()=>{ ausSchliessen(); if(!spielLaeuft) document.documentElement.classList.add('vorstart'); else if(anwurfWartet&&!kamWuerfe) anwurfLos(); else if(gameOnOffen){ gameOnOffen=false; bullImBrett=kamWuerfe; gameOn() } };
// Capture: otherwise Escape would close the start window behind it and leave the page
document.addEventListener('keydown',e=>{ if(AB&&e.key==='Escape'){ e.preventDefault(); e.stopImmediatePropagation(); $('ausAbbruch').click() } },true);
// Preview ?demo=ausbullen&z=1..9: 1 intro, 2 player 1 throws, 3 player 1 misses (mm), 4 guest 25, 5 guest starts, 6 tie, 7 guest bull, 8 question, 9 miss without mm (PDC)
function ausDemo(){ const z=+(new URLSearchParams(location.search).get('z')||1); E().bullRegel=z===9?'pdc':'mm';
  const T=pol(R.bo+14,250), Q=pol(R.bo+20,300), Q2=pol(R.bo+20,100), m=(art,p)=>({ art, mm:art==='daneben'&&p?Math.hypot(p[0],p[1]):null, x:p?p[0]:null, y:p?p[1]:null });
  const alex=m('daneben',T), g25=m('25',null), gb=m('bull',null), s25=m('25',pol((R.bi+R.bo)/2,20)), g25b=m('25',pol((R.bi+R.bo)/2,200));
  const S={ 1:{phase:'intro'}, 2:{phase:'wirft'}, 3:{phase:'erg',w:[alex]}, 4:{phase:'erg',w:[alex,g25]}, 5:{phase:'sieg',w:[alex,g25],sieger:1,siegWert:'25'},
    6:{phase:'gleich',w:[s25,g25b],neu:[1,0]}, 7:{phase:'erg',w:[alex,gb]}, 8:{phase:'frage',w:[m('daneben',Q),m('daneben',Q2)],frage:[0,1]}, 9:{phase:'erg',w:[alex]} }[z]||{phase:'intro'};
  AB={ teil:[{name:'Alex'},{name:'Gast'}], kreis:[0,1], w:[], alt:[], sieger:null, siegWert:'', frage:null, runden:1, hinweis:'', t:0, neu:null, demo:true, ...S };
  document.documentElement.classList.add('ausbullen'); ausDlg.classList.add('an'); ausPhase(S.phase) }


// ---------- Bots throw by themselves ----------
// Target: finish route, otherwise double-in double, otherwise treble 20
function botZiel(s){ const out=E().out; if(!s.drin) return {n:20,m:2};
  const uebrig=3-s.aufnahme.length;
  if(istFinish(s.rest,out)){ const vs=vorschlagX(s.rest,uebrig,out)||vorschlagX(s.rest,3,out); if(vs) return vs[0] }
  if(s.rest<=60&&out!=='single'){ for(const f of [{n:20,m:1},{n:19,m:1},{n:18,m:1},{n:17,m:1},{n:16,m:1},{n:10,m:1},{n:8,m:1},{n:4,m:1},{n:2,m:1},{n:1,m:1}]) if(istFinish(s.rest-wert(f),out)) return f }
  return {n:20,m:3} }
setInterval(()=>{ if(!spielLaeuft||spielVorbei||anwurfWartet||$('setup').classList.contains('an')||!$('stat').hidden||$('einst').classList.contains('an')||korrOffen||bmBelegt()||botHalt) return;   // only OK ends a correction: the bot waits for it
  const p=P(); if(!p||!p.bot||Date.now()<botNaechste) return; const s=spiel();
  if(s.offen){ frageOk(); botNaechste=Date.now()+botPause(1000); return }
  if(gesperrt){ ergebnisFertig(); return }
  if(s.aufnahme.length>=3||s.bust){ aufnahmeEnde(true); botNaechste=Date.now()+botPause(BOT_BAND_MS); return }
  const z=botZiel(s), pt=botWurf(z,p.stufe), f=feldAusMm(pt.x,pt.y); f.x=pt.x; f.y=pt.y;
  botWirft=true; try{ dart(f) }finally{ botWirft=false } botNaechste=Date.now()+botPause(BOT_WURF_MS) },200);

// Preview for screenshots: ?demo=ausbullen (&z=1..9), solo, duo, kein, leg, setup, statistik, sets, setband, setsieg, setstat. Saves nothing.
{ const demo=new URLSearchParams(location.search).get('demo');
  if(demo){ speichern=function(){}; einstSpeichern=function(){};
    D={ mit:[0,1], profile:[neuesProfil('Alex'),neuesProfil('Lena')] }; D.profile[0].bestAvg=58.4; D.profile[0].bestCo=121; D.profile[1].bestAvg=61.2; D.profile[1].bestCo=96;
    if(demo==='ausbullen') ausDemo();
    else if(demo==='setup'){ D.mit=[0,1]; BOTS=[neuerBot(60)]; E().start=501; runde=[]; zeigen(); setupZeigen() }
    else { const solo=demo==='solo'; if(solo){ D.mit=[0]; E().start=170 } else { E().start=501 } if(demo==='kein') { D.mit=[0]; E().start=170 }
      matchStart(); $('setup').classList.remove('an'); botNaechste=Date.now()+600000;
      if(!solo&&demo!=='kein'){ const a=pStat(runde[0]), b=pStat(runde[1]); a.rest=141; b.rest=200; a.legs=1; a.punkte=1080; a.darts=57; a.f9Punkte=420; a.f9Darts=18; a.b90=4; a.b130=2; a.hochCo=81; a.legsGewonnen=1; a.checks=1;
        b.punkte=1003; b.darts=54; b.f9Punkte=398; b.f9Darts=18; b.b90=3; b.b170=1; legNr=2; a.aufnahmen=[{z:60},{z:100,ok:true},{z:81,ok:false},{z:140,ok:true},{z:45}].map(x=>({ok:false,bust:false,...x})); G=neueAufnahme(P()) }
      if(/^set/.test(demo)){ E().sets=3; E().legs=3; E().start=501;
        const a=pStat(runde[0]), b=pStat(runde[1]);
        LEGLOG=[{set:1,leg:1,sieger:'Alex',darts:18,co:40},{set:1,leg:2,sieger:'Lena',darts:21,co:32},{set:1,leg:3,sieger:'Alex',darts:15,co:81},{set:1,leg:4,sieger:'Alex',darts:17,co:36},
          {set:2,leg:1,sieger:'Alex',darts:16,co:64},{set:2,leg:2,sieger:'Lena',darts:19,co:20}];
        a.sets=1; a.legs=1; b.legs=1; a.legsGewonnen=4; b.legsGewonnen=2; a.checks=4; b.checks=2; a.hochCo=81; b.hochCo=32; a.besteLeg=15; b.besteLeg=19;
        a.punkte=2980; a.darts=162; b.punkte=2410; b.darts=150; a.f9Punkte=1080; a.f9Darts=54; b.f9Punkte=950; b.f9Darts=54; a.b90=9; a.b130=3; a.b170=1; b.b90=6; b.b130=2;
        legNr=7; legStarter=0; a.rest=261; b.rest=301; dranIdx=1; G=neueAufnahme(P()); zeigen();
        if(demo==='setband'){ setBand(runde[0],0) }
        if(demo==='setstat'||demo==='setsieg'){ a.sets=3; a.legs=0; b.sets=1; b.legs=0; a.legsGewonnen=10; b.legsGewonnen=5;
          LEGLOG.push({set:2,leg:3,sieger:'Lena',darts:20,co:40},{set:2,leg:4,sieger:'Lena',darts:18,co:16},
            {set:3,leg:1,sieger:'Alex',darts:15,co:100},{set:3,leg:2,sieger:'Alex',darts:18,co:57},{set:3,leg:3,sieger:'Alex',darts:21,co:24},
            {set:4,leg:1,sieger:'Alex',darts:17,co:121},{set:4,leg:2,sieger:'Lena',darts:20,co:40},{set:4,leg:3,sieger:'Alex',darts:12,co:170},{set:4,leg:4,sieger:'Alex',darts:19,co:8});
          const st=sitzung(); st.start=Date.now()-41*60000;
          for(let i=0;i<300;i++){ const z=[[20,3],[20,1],[20,1],[5,1],[1,1],[19,3],[19,1],[16,2],[8,2],[20,2],[25,1],[0,0]][Math.floor(Math.random()*12)];
            const f={n:z[0],m:z[1]}; if(f.n===0) f.nah=[20,1,5][i%3]; const[x,y]=mmAusFeld(f); st.wuerfe.push({x,y,n:f.n,m:f.m,nah:f.nah||0,wer:runde[i%2].name,rest:i%9===0?32:200,fin:i%9===0}) }
          runde.forEach((x,j)=>{ pStat(x).aufnahmen=Array.from({length:40},(_,i)=>{ const v=[26,45,60,81,100,140,41,57,85,180][(i*7+j*3)%10]; return {z:v,ok:v>=100,bust:false} }) });
          legNr=20; spielVorbei=true; zeigen(); if(demo==='setsieg') spielEnde(runde[0]); else statistikZeigen() } }
      else if(demo==='kein'){ pStat(runde[0]).rest=169; G=neueAufnahme(P()); zeigen() }
      else if(demo==='leg'){ pStat(runde[0]).rest=81; G=neueAufnahme(P()); dart({n:19,m:3,x:-60,y:-90}); dart({n:12,m:2,x:-130,y:-95}) }
      else if(demo==='statistik'){ const st=sitzung(); st.start=Date.now()-24*60000;
        for(let i=0;i<180;i++){ const z=[[20,3],[20,1],[20,1],[5,1],[1,1],[19,3],[19,1],[16,2],[8,2],[20,2],[25,1],[0,0]][Math.floor(Math.random()*12)];
          const f={n:z[0],m:z[1]}; if(f.n===0) f.nah=[20,1,5][i%3]; const[x,y]=mmAusFeld(f); st.wuerfe.push({x,y,n:f.n,m:f.m,nah:f.nah||0,wer:runde[i%2].name,rest:i%9===0?32:200,fin:i%9===0}) }
        runde.forEach((x,j)=>{ const y=pStat(x); y.legsGewonnen=j?1:3; y.checks=y.legsGewonnen; y.hochCo=j?64:121; y.besteLeg=j?21:17; y.b90=6-j; y.b130=3-j; y.b170=j?0:1;
          y.punkte=j?1660:1880; y.darts=j?87:84; y.f9Punkte=j?520:610; y.f9Darts=36; y.aufnahmen=Array.from({length:28},(_,i)=>{ const v=[26,45,60,81,100,140,41,57,85,180][(i*7+j*3)%10]; return {z:v,ok:v>=100,bust:false} }) });
        legNr=5; spielVorbei=true; zeigen(); statistikZeigen() }
      else { dart({n:20,m:3,x:-2,y:-103}); dart({n:20,m:1,x:4,y:-140}); neuerDart=1; zeigen() } } }
  else { runde=D.mit.map(i=>D.profile[i]); G=neueAufnahme(P()); zeigen(); setupZeigen() } }
boardPruefen();
// ---------- Secure leaving: a logo click asks first, reload/close shows the browser prompt ----------
(function(){
  let frei=false;
  const aktiv=()=>{ const s=document.getElementById('setup'), st=document.getElementById('stat'); return !frei&&!!s&&!s.classList.contains('an')&&(!st||st.hidden) };
  window.addEventListener('beforeunload',e=>{ if(aktiv()){ e.preventDefault(); e.returnValue='' } });
  const dlg=document.createElement('div'); dlg.className='schleier'; dlg.id='verlDlg';
  dlg.innerHTML=`<div class="dialog klein" role="dialog" aria-labelledby="verlTitel"><div class="titel kurz"><h2 id="verlTitel">${zt(Sprache.t('Spiel wirklich| verlassen?'))}</h2></div>`+
    `<div class="inhalt"><p class="v-text">${Sprache.t('Das laufende Spiel wird beendet. Deine Bestwerte bleiben gespeichert, der Spielstand dieses Matches geht verloren.')}</p>`+
    `<div class="v-knoepfe"><button type="button" id="verlNein">${Sprache.t('WEITERSPIELEN')}</button><button type="button" class="rot" id="verlJa">${Sprache.t('VERLASSEN')}</button></div></div></div>`;
  document.body.appendChild(dlg);
  let ziel='./', aktion=null;
  const zu=()=>{ dlg.classList.remove('an'); aktion=null };
  window.verlassenFrage=cb=>{ aktion=cb||null; ziel=AUSWAHL; dlg.classList.add('an'); document.getElementById('verlNein').focus() };
  window.verlassenFrei=()=>{ frei=true };
  window.verlassenFrageZu=cb=>{ if(aktion===cb) zu() };   // only the question that was asked for this action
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
  if(weg){ const pruef=()=>{ weg.classList.toggle('leer',!co.querySelector('.co-doppel')&&(!co.querySelector('span')||!!co.querySelector('.co-spaeter'))) };   // State via classes, not via the (translated) text
    new MutationObserver(pruef).observe(co,{childList:true,subtree:true,characterData:true}); pruef() } }

// Score band with KORRIGIEREN and OK: correct even for normal visits while the darts are in the board
{ const orig=meldung;
  meldung=function(art,titel,text,ms){ orig.apply(this,arguments);
    if((art==='aufn'||art==='maxi')&&ms===0){ const b=document.getElementById('ergBand'); if(!b||b.querySelector('.aufn-frage')) return;
      b.insertAdjacentHTML('beforeend','<div class="frage aufn-frage"><button type="button" class="a-korr">KORRIGIEREN</button><button type="button" class="ja a-ok">OK</button></div>');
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
  Konto.einstellungenAnbinden('x01',EINST,()=>{ if($('setup')&&$('setup').classList.contains('an')) setupZeigen() },undefined,einstPruefen);
  // Link to the profile in the settings (with a server only)
  if(Konto.aktiv&&$('eRaus')&&!$('eProfil')){ const ab=document.createElement('div'); ab.className='abschnitt';
    ab.innerHTML=`<div class="lbl">${Sprache.t('KONTO')}</div><div class="aktionen"><a id="eProfil" href="/profil"><svg class="ico" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg><span>${Sprache.t('MEIN PROFIL')}</span><small>${Sprache.t('STATISTIK UND VERLAUF')}</small></a></div>`;
    $('eRaus').parentNode.insertBefore(ab,$('eRaus'));
    $('eProfil').onclick=e=>{ e.preventDefault(); einstZu(); const geh=()=>{ window.verlassenFrei&&verlassenFrei(); location.href='/profil' };
      if($('setup')&&$('setup').classList.contains('an')||!window.verlassenFrage) geh(); else verlassenFrage(geh) } }
  const zielVon=w=>w&&w.rest!=null&&w.ia!=null&&E().out!=='single'?Konto.doppelZiel(vorschlagX(w.rest,3-w.ia,E().out)):null;
  Konto.statDoppelAbstand(wer=>sitzung().wuerfe.filter(w=>!wer||w.wer===wer).map(w=>Object.assign({},w,{ziel:zielVon(w)})));
  const alt=statistikZeigen; statistikZeigen=function(){ try{
    const st=sitzung();
    if(!window.ONLINE) Konto.melde({ spiel:'x01', modus:`${E().start} ${String(E().out).toUpperCase()}-OUT`, einstellungen:E(), start:st.start, schluessel:st.start, runde, wuerfe:st.wuerfe, ziel:zielVon,
      aufnahmen:()=>runde.flatMap((p,i)=>pStat(p).aufnahmen.map(a=>({ spieler:i, summe:a.z, darts:a.d||3, bust:!!a.bust }))),
      ergebnis:(p)=>{ const y=pStat(p); return { darts:y.darts, punkte:y.punkte, first9_punkte:y.f9Punkte, first9_darts:y.f9Darts, legs_gewonnen:y.legsGewonnen,
        sets_gewonnen:y.sets||0, hoechstes_finish:y.hochCo||0, sieg:matchSieger===p } } });
    }catch(e){} return alt.apply(this,arguments) };
})();

// ---------- Dart clock in the online match: 60 s per dart, then the dart counts as a miss ----------
// Pure functions without DOM (tested in tests/online-uhr.test.mjs); the tick is in the online block below.
const ONLINE_PFEIL_MS=60000, ONLINE_UHR_KNAPP_MS=10000;
const ONLINE_SEND_WAIT_MS=1500;   // NEW GAME after a match: longer than this for the last visit means a connection problem
// st={rest,zeit,key}. z={key,aktiv,pause,eigen}: key changes with every dart and turn change (clock restarts),
// pause holds the remainder (dialog open, 3 darts in), aktiv=false shows nothing. The miss comes only at the thrower (eigen).
function uhrTakt(st,z,jetzt){ const neu=!st||st.key!==z.key, laeuft=!!z.aktiv&&!z.pause;
  const basis=neu?{rest:ONLINE_PFEIL_MS,zeit:jetzt,key:z.key}:st;
  const rest=laeuft?Math.max(0,basis.rest-Math.max(0,jetzt-basis.zeit)):basis.rest, miss=laeuft&&!!z.eigen&&rest<=0;
  return { st:{ rest:miss?ONLINE_PFEIL_MS:rest, zeit:jetzt, key:z.key }, miss, laeuft } }
const uhrSekunden=st=>Math.ceil(st.rest/1000);

// ---------- Online match (version 1): /x01?online=<id> ----------
// The server recalculates every visit and is the source of truth. Here only mirroring takes place:
// own throws go to the server when the visit is finished, the opponent's throws arrive via long poll
// one by one (live) and as a finished visit. On any inconsistency or after an abort the
// whole state is reloaded and replayed.
(()=>{ if(!window.Online||!window.Konto||!Konto.aktiv) return;
  // Start window: only friends to invite (the server does not invite non-friends anyway)
  const gegnerListe=()=>Online.api('GET','../freunde').then(j=>(j&&j.freunde||[]).map(f=>({name:f.konto||f.name,anzeigename:f.anzeigename})))
    .catch(()=>[]);
  const altSetup=setupZeigen; setupZeigen=function(){ const r=altSetup.apply(this,arguments); onlineListe(); return r };
  let listeGeladen=false;
  async function onlineListe(){ if(listeGeladen) return; listeGeladen=true; const ich=await Konto.ich().catch(()=>null); if(!ich||!ich.konto) return;
    const liste=(await gegnerListe()).filter(k=>k&&k.name&&k.name!==ich.konto); if(!liste.length) return;
    $('sOnlineListe').innerHTML=liste.map(k=>`<div class="online-zeile"><b data-t-aus>${esc(k.anzeigename||k.name)}</b><button type="button" data-k="${esc(k.name)}" data-a="${esc(k.anzeigename||k.name)}">${Sprache.t('EINLADEN')}</button></div>`).join('');
    $('sOnline').hidden=false;
    $('sOnlineListe').onclick=e=>{ const b=e.target.closest('button'); if(!b) return;
      Online.einladen(b.dataset.k,b.dataset.a,{ start:+E().start, out:E().out, inn:E().inn, legs:+E().legs, sets:+E().sets||0 }) } }

  const mid=new URLSearchParams(location.search).get('online'); if(!mid||!/^[a-f0-9]{32}$/.test(mid)) return;
  window.ONLINE={ aktiv:true, id:mid };
  // The rules of the match are neither saved in this browser nor sent to the account. Every other setting reads and writes through to the own ones.
  const matchEinst=regeln=>{ const sicht={ ...regeln }; Object.keys(EINST).filter(k=>!(k in sicht)).forEach(k=>Object.defineProperty(sicht,k,{ get:()=>EINST[k], set:v=>{ EINST[k]=v } })); return sicht };
  let ICH=0, zaehler=0, seit=0, einspielend=false, laden=null, asked=0, loaded=0, refusal=false, liveNr=-1, liveSnap=null, liveDarts=[], beendet=false, nachspielen=false, ersterStart=true;
  const warteschlange=[]; let sendet=false;
  let notHeld=[];   // own visits a state on its way may lack: unsent when it was asked for, and thrown since
  // A new game belongs to the local page: everything below keeps sending throws to the match as long as this page is open.
  // The page keeps the unsent visits (the winning one at the match end), so it leaves once the server has them, or asks when that takes long
  let newGameWaits=false;
  const leaveQuestion=window.verlassenFrage;   // the plain question: the wrapper below also gives the match up, and this match is won
  const openLocalPage=()=>{ window.verlassenFrei&&verlassenFrei(); location.href='/x01' };
  $('stNeu').onclick=()=>{ if(!sendet){ openLocalPage(); return }   // sending: a visit is unsent, or the state after a refused one is missing
    newGameWaits=true; setTimeout(()=>{ if(!newGameWaits||!sendet) return;
      newGameWaits=false; leaveQuestion(openLocalPage) },ONLINE_SEND_WAIT_MS) };   // from here on the player decides, a late delivery does not
  // When replaying a saved state (start, reconnect) the caller stays silent
  const altSage=sage; sage=function(){ if(!nachspielen) return altSage.apply(this,arguments) };
  // Connection display at the top
  const sp=document.createElement('div'); sp.id='onlStatus'; sp.innerHTML='<i></i><span>ONLINE</span>';   // ONLINE is the same in both languages
  const kopfStatus=$('kamTxt')&&$('kamTxt').parentElement; if(kopfStatus) kopfStatus.parentElement.insertBefore(sp,kopfStatus);
  let moveRefusedText='';   // the server's reason while it refuses the waiting visit (quota, storage): stays until the visit is taken
  const verbindung=(ok,text)=>{ if(moveRefusedText){ ok=false; text=moveRefusedText }
    sp.className=ok?'ok':moveRefusedText?'offline lang':'offline'; sp.querySelector('span').textContent=text||(ok?Sprache.t('ONLINE · VERBUNDEN'):Sprache.t('VERBINDUNG WEG')) };
  // Dart clock: runs on both devices for whoever is up; only the thrower's device enters the miss (like the MISS button)
  const uhrEl=document.createElement('b'); uhrEl.id='onlUhr';   // hangs in the subtitle of the panel (zeigen() rebuilds it every time)
  let uhr=null, matchStatus='';
  function uhrLauf(){ if(!runde.length) return; const p=P(), s=spiel(), jetzt=Date.now();
    const aktiv=matchStatus==='laeuft'&&spielLaeuft&&!spielVorbei&&!beendet&&!laden&&!nachspielen&&!einspielend&&!$('setup').classList.contains('an');
    const r=uhrTakt(uhr,{ key:`${dranIdx}/${legNr}/${s.aufnahme.length}`, aktiv, eigen:!p.fern,
      pause:!!s.offen||gesperrt||s.bust||s.aufnahme.length>=3||wartenAufZiehen },jetzt);
    uhr=r.st;
    uhrEl.textContent=aktiv?`${p.fern?Sprache.t('GEGNER'):Sprache.t('DU')} ${uhrSekunden(uhr)} S`:'';
    uhrEl.className=!aktiv?'':!r.laeuft?'steht':uhr.rest<=ONLINE_UHR_KNAPP_MS?'knapp':'';
    if(r.miss) dart({n:0,m:0}) }
  setInterval(uhrLauf,250);
  const mm=f=>{ const g={n:f.n,m:f.m,x:f.x,y:f.y}; if(g.x===undefined){ const[x,y]=mmAusFeld(g); g.x=x; g.y=y } return g };
  const zustand=()=>JSON.stringify({ dran:dranIdx, g:G, w:sitzung().wuerfe, ps:psKopie(), leg:legNr, starter:legStarter, log:LEGLOG });
  const zurueckAuf=s=>{ const z=JSON.parse(s); sitzung().wuerfe=z.w; runde.forEach((p,i)=>PS.set(p,z.ps[i])); legNr=z.leg; legStarter=z.starter; dranIdx=z.dran; G=z.g; LEGLOG=z.log; gesperrt=false; spielVorbei=false };
  // Replay a finished visit (from the server) into the local logic
  function einspielen(a,schonDa){ einspielend=true; botWirft=true;
    try{ meldungWeg(); const s0=spiel(); for(const f of a.darts.slice(schonDa||0)) dart(mm(f));
      const s=spiel(); if(s.offen) frageOk(); else if(!spielVorbei&&(s.aufnahme.length||s.bust)) aufnahmeEnde(true) }
    finally{ einspielend=false; botWirft=false }
    zaehler++ }
  // Load the whole state from the server and replay it (start, reconnect, correction, inconsistency)
  const ownDarts=()=>!spielVorbei&&!P().fern?spiel().aufnahme.length:0;   // of the running visit of this player
  // The running own visit as thrown darts, and back after a replay. The server knows such darts only as a live display,
  // so a state never holds them. Another device may have ended the visit meanwhile: then its number is taken.
  const runningVisit=()=>runde.length&&ownDarts()?{ count:zaehler, darts:spiel().aufnahme.slice() }:null;
  function putBack(visit){ if(!visit||visit.count!==zaehler||spielVorbei||P().fern) return;
    einspielend=true; botWirft=true; try{ visit.darts.forEach(f=>dart({...f})) }finally{ einspielend=false; botWirft=false } }
  async function neuLaden(){ if(laden) return laden; laden=(async()=>{ let j; const request=++asked; notHeld=warteschlange.slice();
      try{ j=await Online.api('GET',mid) }catch(e){ verbindung(false,e.code===401?Sprache.t('NICHT ANGEMELDET'):''); if(e.code===403||e.code===404){ meldung('nein',`<span>${Sprache.t('Kein Zugriff.')}</span>`,Sprache.t('DIESES MATCH GEHÖRT NICHT ZU DEINEM KONTO'),0); beendet=true } return null }   // nosemgrep: javascript.lang.security.html-in-template-string -- the only value is a translated constant
      verbindung(true); if(refusal&&ownDarts()) return j;   // would take back darts of the running visit: asked for again after it
      loaded=request; if(beendet) return j;   // an ended match stays as shown: a replay would take its band away and show it as running
      // An open correction would refuse every replayed dart. The board is not replayed: what the page waits for there stays as it is
      const leg=runde.length?legNr:0, running=runningVisit(), pulling=wartenAufZiehen, bounced=!!bmAbprall&&!!G&&bmAbprall===G.aufnahme; korrAus();
      ICH=j.ich; matchStatus=j.status; SATZ_REGEL=j.regel||1; const e=j.einstellungen;
      SPIEL_EINST=matchEinst({ start:e.start, out:e.out, inn:e.inn, legs:e.legs, sets:e.sets }); TAB={};
      if(!runde.length||runde.length!==2||runde[0].konto!==j.spieler[0].konto) runde=j.spieler.map((s,i)=>({ name:s.anzeigename, konto:s.konto, fern:i!==ICH, bestAvg:0, bestCo:0, best180:0 }));
      spielLaeuft=true; spielVorbei=false; matchSieger=null; PS.clear(); SITZ=neueSitzung(); if(window.TD) TD.matchStart(); LEGLOG=[]; dranIdx=legStarter=j.anwurf; legNr=1; UNDO=[]; gameShotGesagt=false; gesperrt=false; G=neueAufnahme(P());
      zaehler=0; liveNr=-1; liveSnap=null; liveDarts=[];
      $('setup').classList.remove('an'); document.documentElement.classList.remove('vorstart');
      nachspielen=true; try{ for(const a of j.aufnahmen) einspielen(a);
        // then the own visits this state does not hold
        if(j.status==='laeuft') for(const a of notHeld){ const { nr }=a; if(nr===zaehler&&!P().fern) einspielen(a) } }finally{ nachspielen=false }
      if(j.status!=='eingeladen'){ if(ersterStart&&!j.aufnahmen.length) sage('Game on!'); ersterStart=false }
      meldungWeg(); if(j.status==='laeuft'){ nachspielen=true; try{ putBack(running) }finally{ nachspielen=false } }   // after the band is gone: an open check question comes back with its darts
      wartenAufZiehen=pulling||!!leg&&legNr>leg&&kameraAktiv()&&kamWuerfe>0;   // a leg missed meanwhile begins with the pull, as in neuesLeg()
      bmAbprall=bounced&&G.aufnahme.length?G.aufnahme:null;
      seit=j.ereignis_nr; uhr=null; zeigen(); nameWechsel();
      if(j.status==='eingeladen') meldung('aufn',`<span>${Sprache.t('Warte.')}</span>`,Sprache.t('DER GEGNER HAT NOCH NICHT ANGENOMMEN'),0);
      if(['aufgegeben','abgebrochen','abgelehnt','abgelaufen','zurueckgezogen'].includes(j.status)) schluss(j.status,j.sieger,j.grund);
      return j })(); try{ return await laden }finally{ laden=null } }
  // A state the page still needs is asked for until it arrives. A 403 or 404 ends the match in neuLaden.
  async function loadState(){ while(!await neuLaden()&&!beendet) await new Promise(r=>setTimeout(r,2000)) }
  function schluss(grund,sieger,detail){ if(beendet) return; beendet=true; spielVorbei=true; zeigen();
    const s=sieger!=null&&runde[sieger]?runde[sieger]:null;
    meldung(grund==='aufgegeben'?'ok':'nein',grund==='aufgegeben'?`<span>${s?Sprache.t('Sieg. {name}',{name:esc(s.name)}):Sprache.t('Aufgegeben.')}</span>`:`<span>${Sprache.t('Match beendet.')}</span>`,
      grund==='aufgegeben'?Sprache.t('DER GEGNER HAT AUFGEGEBEN  ·  OK FÜR DIE STATISTIK'):grund==='abgebrochen'?(detail==='limit'?Sprache.t('ZU VIELE AUFNAHMEN  ·  HÖCHSTENS 300 JE MATCH'):Sprache.t('ZU LANGE KEINE AKTIVITÄT')):Sprache.t('DAS MATCH FINDET NICHT STATT'),0);
    $('ergBand').insertAdjacentHTML('beforeend',`<div class="frage"><button id="fStat" class="ja">${Sprache.t('OK')}</button></div>`) }
  // Own visit to the server (in order, with retry)
  function senden(nr,darts){ const own={nr,darts:darts.map(f=>({n:f.n,m:f.m,x:f.x==null?null:Math.round(f.x*10)/10,y:f.y==null?null:Math.round(f.y*10)/10}))}; warteschlange.push(own); notHeld.push(own); weiter() }
  // Only a state requested from here on shows what the server holds; whoever loads it (the long poll too) ends the wait.
  // A reload would take back the darts of a running own visit, so it waits for that visit. False: no access any more.
  async function reloadAfterRefusal(){ const before=asked; refusal=true;
    try{ while(loaded<=before){
        if(ownDarts()) await new Promise(r=>setTimeout(r,2000));
        else if(!await neuLaden()){ if(beendet) return false; await new Promise(r=>setTimeout(r,2000)) } }
      return true }
    finally{ refusal=false } }
  async function weiter(){ if(sendet) return; sendet=true;
    try{ while(warteschlange.length){ const a=warteschlange[0];
        try{ await Online.api('POST',mid+'/aufnahme',a); warteschlange.shift(); moveRefusedText=''; verbindung(true); if(newGameWaits&&!warteschlange.length) openLocalPage() }
        catch(e){ const full=e.code===429||e.code===507; moveRefusedText=full?e.message:'';
          if(e.code===409||e.code===400){ warteschlange.shift();   // only the refused one: what waits behind it goes out after the reload
            const fresh=await reloadAfterRefusal();
            if(!fresh) warteschlange.length=0;   // no access any more or the match is over: nothing of it would be taken
            if(!spielVorbei&&!beendet){ $('stWeiter').onclick(); verlassenFrageZu(openLocalPage) }   // the match goes on: back to it, the question of the waiting new game goes
            if(newGameWaits&&!(spielVorbei&&warteschlange.length)){ newGameWaits=false; if(fresh&&spielVorbei) openLocalPage() } continue } verbindung(false); await new Promise(r=>setTimeout(r,full?Math.min(60,Math.max(10,e.retryAfter||0))*1000:2000)) } } }
    finally{ sendet=false } }
  // Finish the own visit → send; an opponent's visit is closed only by the server
  const altEnde=aufnahmeEnde; aufnahmeEnde=function(){ const s=spiel(), p=P();
    if(p&&p.fern&&!einspielend) return;
    const mein=p&&!p.fern&&!einspielend&&!s.offen&&(s.aufnahme.length||s.bust), darts=mein?s.aufnahme.slice():null;
    if(mein&&!s.bust) while(darts.length<3) darts.push({n:0,m:0,x:null,y:null});   // the server demands 3 darts (except bust/check); missing ones count as a miss as in the game
    const r=altEnde.apply(this,arguments); if(mein){ senden(zaehler,darts); zaehler++ } return r };
  const altLeg=legGewonnen; legGewonnen=function(){ const s=spiel(), p=P(), mein=p&&!p.fern&&!einspielend, darts=s.aufnahme.slice();
    const r=altLeg.apply(this,arguments); if(mein){ senden(zaehler,darts); zaehler++ } return r };
  // When replaying the server state (loading, reconnect) no calibrating for old legs
  const altKal=kalNachCheck; kalNachCheck=function(p){ if(!nachspielen) return altKal(p) };
  const altOk=frageOk; frageOk=function(){ if(P()&&P().fern&&!einspielend) return; return altOk.apply(this,arguments) };
  const altZurueck=zurueck; zurueck=function(){ if(!spiel().aufnahme.length) return; return altZurueck.apply(this,arguments) };   // only in the own running visit
  // Every own dart goes live to the opponent at once (not binding)
  const altDart=dart; dart=function(f){ const p=P(), vorher=spiel().aufnahme.length, r=altDart.apply(this,arguments);
    if(p&&!p.fern&&!einspielend&&P()===p){ const s=spiel(); if(s.aufnahme.length===vorher+1){ const g=s.aufnahme[vorher];
        Online.api('POST',mid+'/dart',{ nr:zaehler, i:vorher, dart:{ n:g.n, m:g.m, x:g.x==null?null:Math.round(g.x*10)/10, y:g.y==null?null:Math.round(g.y*10)/10 } }).catch(()=>{}) } }
    return r };
  // Who is up: large below the name, greyed-out board when the opponent throws
  const altZeigen=zeigen; zeigen=function(){ const r=altZeigen.apply(this,arguments); const p=P(); if(!p||!runde.length) return r;
    document.body.classList.toggle('fern-dran',!!p.fern&&!spielVorbei);
    const sub=$('pSub'); if(sub&&!spielVorbei) sub.insertAdjacentHTML('afterbegin',`<span class="dran-hinweis">${p.fern?Sprache.t('GEGNER WIRFT'):Sprache.t('DU BIST DRAN')}</span> `);
    if(sub&&!spielVorbei) sub.appendChild(uhrEl);
    return r };
  // Events
  function ereignis(ev){ const dat=ev.daten||{}, meins=runde[ICH]&&ev.konto===runde[ICH].konto;
    if(ev.art==='dart'&&!meins){ if(dat.nr!==zaehler||!P()||!P().fern) return;
      if(liveNr!==dat.nr){ liveNr=dat.nr; liveSnap=zustand(); liveDarts=[] }
      if(dat.i!==liveDarts.length) return;
      liveDarts.push(dat.dart); einspielend=true; botWirft=true; try{ dart(mm(dat.dart)) }finally{ einspielend=false; botWirft=false } return }
    if((ev.art==='aufnahme')&&!meins){ const a=dat.aufnahme; if(dat.nr<zaehler) return; if(dat.nr>zaehler) return loadState();
      let schon=0;
      if(liveNr===dat.nr){ const gleich=liveDarts.every((f,k)=>a.darts[k]&&a.darts[k].n===f.n&&a.darts[k].m===f.m);
        if(gleich) schon=liveDarts.length; else if(liveSnap) zurueckAuf(liveSnap) }
      liveNr=-1; liveSnap=null; liveDarts=[];
      const name=runde[a.spieler]?runde[a.spieler].name:Sprache.t('GEGNER');
      einspielen(a,schon);
      if(!spielVorbei&&!a.check) meldung(a.summe===180?'maxi':'aufn',`<span>${a.bust?'Bust':a.summe}</span>`,Sprache.t('{name}  ·  REST {rest}',{name:esc(name).toUpperCase(),rest:a.rest}),1600);
      zeigen(); return }
    if(ev.art==='aufnahme'&&meins) return dat.nr>=zaehler?loadState():undefined;
    if(ev.art==='korrektur') return loadState();
    if(ev.art==='ende'&&dat.grund==='aufgegeben'){ schluss('aufgegeben',dat.sieger); return }
    if(ev.art==='abgebrochen'||ev.art==='zurueckgezogen'||ev.art==='abgelaufen'){ schluss(ev.art,null,dat.grund); return } }
  async function poll(){ let fehler=0;
    while(!beendet||!spielVorbei){ if(beendet) break;
      try{ const j=await Online.api('GET',`${mid}/ereignisse?seit=${seit}`); if(fehler){ fehler=0; await loadState() } verbindung(true);
        for(const ev of j.ereignisse||[]){ seit=Math.max(seit,ev.nr); try{ await laden; await ereignis(ev) }catch(x){ await loadState() } } }
      catch(e){ fehler++; verbindung(false,e.code===401?Sprache.t('NICHT ANGEMELDET'):Sprache.t('VERBINDUNG WEG')); await new Promise(r=>setTimeout(r,Math.min(10000,1000*fehler))) } } }
  // Giving up via "Spiel verlassen"
  if(leaveQuestion) window.verlassenFrage=cb=>leaveQuestion(()=>{ if(!spielVorbei) Online.api('POST',mid+'/aufgeben',{}).catch(()=>{}); cb&&cb() });
  // The client sends the game with the match ID to the profile (id is the same for both, a duplicate is harmless)
  window.addEventListener('load',()=>{ loadState().then(poll) });
})();

// ---------- Running game survives a reload (assets/spielstand.js) ----------
// Saved after every scored throw, after UNDO, at the end of each turn, at each leg end and after a correction.
// Deleted at match end, on a fresh start and when the user leaves the game. A stored state whose settings or
// players no longer match is discarded. Online matches (?online=) follow the server, demo previews store nothing.
(() => { if(!window.GameSave||window.ONLINE||/[?&](online|demo)=/.test(location.search)) return;
  // A tournament match (assets/tournament-link.js) keeps its own state: the stored normal game stays untouched
  const cup=window.TournamentLink&&TournamentLink.enter(); if(cup&&cup.gone) return;
  const PAGE=cup?'x01-tournament':'x01';
  // Bots live in the state, not in the settings: they are rebuilt from it, humans must still be selected
  const fingerprint=()=>JSON.stringify({ e:['start','inn','out','legs','sets','anwurf','bullRegel'].map(k=>[k,E()[k]]), p:D.mit.map(i=>D.profile[i].name), t:cup?cup.key:undefined });
  const running=()=>spielLaeuft&&!spielVorbei&&!gesperrt&&!korrOffen;
  const over=()=>spielVorbei&&!cup;   // a tournament match keeps its state until the result is stored (tournament-link.js)
  const state=()=>({ bots:BOTS.map(b=>({bot:true,stufe:b.stufe,name:b.name})), dran:dranIdx, starter:legStarter, leg:legNr,
    g:spiel(), ps:runde.map(p=>pStat(p)), sitz:sitzung(), leglog:LEGLOG, undo:UNDO.slice(-4),
    halt:!!botHalt&&!!P()&&!!P().bot, botRest:(P()&&P().bot&&!botHalt)?Math.max(0,botNaechste-Date.now()):0 });
  const remove=()=>GameSave.clear(PAGE);
  const save=GameSave.saver(PAGE,fingerprint,running,state,over);
  const SHAPE={ bots:'a', dran:'n', starter:'n', leg:'n', g:'o', ps:'a', sitz:'o', leglog:'a?', undo:'a?', halt:'b?', botRest:'n?' };
  function restore(z){
    BOTS=(z.bots||[]).map(b=>({bot:true,stufe:+b.stufe||50,name:b.name}));
    matchStart(z.starter||0);
    SITZ=z.sitz; (z.ps||[]).forEach((p,i)=>PS.set(runde[i],p));
    LEGLOG=z.leglog||[]; G=z.g; UNDO=z.undo||[]; legNr=z.leg||1; legStarter=z.starter||0; dranIdx=z.dran||0;
    wartenAufZiehen=false; anwurfWartet=false; anwurfTimerAus(); gesperrt=false; korrAus(); meldungWeg();
    if(P()&&P().bot){ if(z.halt) botAnhalten(); else botNaechste=Date.now()+Math.max(0,z.botRest||0) }
    $('setup').classList.remove('an'); document.documentElement.classList.remove('vorstart');
    if(!runde[dranIdx]) throw new Error('stored game has no player to throw');
    speichern(); audio(); zeigen(); if(spiel().offen) frageErneut() }
  { const alt=dart; dart=function(){ const r=alt.apply(this,arguments); save(); return r } }
  { const alt=zurueck; zurueck=function(){ const r=alt.apply(this,arguments); save(); return r } }
  { const alt=aufnahmeEnde; aufnahmeEnde=function(){ const r=alt.apply(this,arguments); save(); return r } }
  { const alt=legGewonnen; legGewonnen=function(){ const r=alt.apply(this,arguments); save(); return r } }
  { const alt=korrigieren; korrigieren=function(){ const r=alt.apply(this,arguments); save(); return r } }
  { const alt=korrOk; korrOk=function(){ const r=alt.apply(this,arguments); save(); return r } }
  { const alt=$('sLos').onclick; $('sLos').onclick=function(){ remove(); const r=alt.apply(this,arguments); save(); return r } }
  { const alt=spielEnde; spielEnde=function(){ if(!cup) remove(); return alt.apply(this,arguments) } }
  { const alt=$('stNeu').onclick; $('stNeu').onclick=function(){ remove(); return alt&&alt.apply(this,arguments) } }
  if(cup) return cup.play({ saved:GameSave.read(PAGE,fingerprint(),SHAPE), restore, discard:remove });
  GameSave.clearOnLeave(PAGE);
  const tiles=z=>[['REST',z.g.rest],['LEGS',z.ps[z.dran].legs],['SETS',mitSets()?z.ps[z.dran].sets:null]];
  GameSave.resume(PAGE,fingerprint,SHAPE,{ restore, tiles });
})();
