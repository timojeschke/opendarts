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
// ---------- Storage (this browser only) ----------
// Only names and best values (best check rate, most checks in a row) and the settings are saved.
const KEY='tjrandom.v1';
function laden(){ try{ return JSON.parse(localStorage.getItem(KEY))||null }catch(e){ return null } }
let speichern=function(){ try{ localStorage.setItem(KEY,JSON.stringify({ mit:D.mit, profile:D.profile.map(p=>({ name:p.name, bestQ:p.bestQ||0, bestSerie:p.bestSerie||0 })) })) }catch(e){} };
function neuesProfil(name){ return { name, bestQ:0, bestSerie:0 } }
let D=laden();
if(!D||!Array.isArray(D.profile)||!D.profile.length) D={ profile:[neuesProfil('Spieler 1')] };
D.profile=D.profile.map(p=>({ name:String(p.name||'Spieler').slice(0,24), bestQ:+p.bestQ||0, bestSerie:+p.bestSerie||0 }));
if(!Array.isArray(D.mit)) D.mit=[0];
D.mit=D.mit.filter(i=>i>=0&&i<D.profile.length); if(!D.mit.length) D.mit=[0];
Konto.startSpieler(D,()=>{ speichern(); if($('setup').classList.contains('an')) setupZeigen() });  // logged-in user instead of "Spieler 1"
const EINST={ von:61, bis:170, nurCheck:1, darts:30, runden:10, modus:'gegen', modusV:0, kam:1, bm:'localhost:3180', caller:0, laut:100 };
// v:2 = default 30 darts per round: older saved darts values were mostly just the old default 9
// v:3 = default GEGENEINANDER: an older saved mode was mostly just the old default ZUSAMMEN
let einstGespeichertV=0;   // version of the saved settings: from v:3 on a "from" of 41 is the player's own choice
try{ const e=JSON.parse(localStorage.getItem('tjrandom.einst')||'null'); einstGespeichertV=(e&&+e.v)||0; if(e) ['von','bis','nurCheck','runden'].concat(e.v>=2?['darts']:[],e.v>=3?['modus','modusV']:[]).forEach(k=>{ if(e[k]!=null) EINST[k]=e[k] }) }catch(e){}
if(+EINST.von===41&&einstGespeichertV<3) EINST.von=61; // old default 41, new default 61: only a state saved before v:3 is converted
const ganz=(v,std)=>Number.isInteger(+v)&&+v?+v:std;   // a fraction or nothing: the default
function einstPruefen(){ EINST.von=Math.min(170,Math.max(2,ganz(EINST.von,61))); EINST.bis=Math.min(170,Math.max(EINST.von,ganz(EINST.bis,170)));
  if(!(+EINST.darts>=3&&+EINST.darts<=30&&+EINST.darts%3===0)) EINST.darts=30; if(!(+EINST.runden===0||(+EINST.runden>=5&&+EINST.runden<=50&&+EINST.runden%5===0))) EINST.runden=10; if(!['zusammen','gegen'].includes(EINST.modus)) EINST.modus='gegen';
  if(![0,1].includes(+EINST.nurCheck)) EINST.nurCheck=1; if(![0,3].includes(+EINST.modusV)) EINST.modusV=0 }
einstPruefen();
// modusV:3 = mode chosen by the user (every change in the setup); without it the new default GEGENEINANDER applies, even if the account sync brings an old mode
const modusStandard=()=>{ if(EINST.modusV!==3) EINST.modus='gegen' };
let einstSpeichern=function(){ EINST.modusV=3; try{ localStorage.setItem('tjrandom.einst',JSON.stringify({ v:3, von:EINST.von, bis:EINST.bis, nurCheck:EINST.nurCheck, darts:EINST.darts, runden:EINST.runden, modus:EINST.modus, modusV:EINST.modusV })) }catch(e){} };
try{ const l=localStorage.getItem('tj121.laut'); if(/^[0-3]$/.test(l)) EINST.laut=[0,25,60,100][+l]; else if(l!==null&&/^\d+$/.test(l)) EINST.laut=Math.min(100,+l) }catch(e){}
const pegel=()=>Math.max(0,Math.min(1,(+EINST.laut||0)/100));
try{ const c=localStorage.getItem('tj121.caller'); if(c==='0'||c==='1') EINST.caller=+c }catch(e){}
{ const q=new URLSearchParams(location.search).get('kamera'); if(q==='1'||q==='0') EINST.kam=+q }
const E=()=>EINST;
function dartsMax(){ return +E().darts }
// Round: who plays, in which order, whose turn it is. Bots only in GEGENEINANDER mode.
let runde=[], dranIdx=0, rundeNr=1, spielVorbei=false, BOTS=[];
const P=()=>runde[dranIdx]||D.profile[D.mit[0]]||D.profile[0];
let SITZ=null;
function neueSitzung(){ return { versuche:0, checks:0, dartsChecks:0, serie:0, besteSerie:0, verlauf:[], wuerfe:[], start:Date.now() } }
function sitzung(){ if(!SITZ) SITZ=neueSitzung(); if(!SITZ.wuerfe) SITZ.wuerfe=[]; if(!SITZ.start) SITZ.start=Date.now(); return SITZ }
// Values per player (for GEGENEINANDER and the statistics tabs)
const PS=new Map();
function pStat(p){ if(!PS.has(p)) PS.set(p,{ vers:0, checks:0, dartsChecks:0, darts:0, serie:0, besteSerie:0 }); return PS.get(p) }
function rangfolge(){ return runde.slice().sort((a,b)=>{ const x=pStat(a), y=pStat(b); return y.checks-x.checks||x.dartsChecks-y.dartsChecks }) }
function rundeTxt(){ return `${rundeNr}${+E().runden?' / '+E().runden:''}` }
function teilnehmer(){ return D.mit.length+(E().modus==='gegen'?BOTS.length:0) }

// ---------- Bots in steps of 10 by 3-dart average ----------
// Spread in mm around the centre of the target field; determined by simulation (target T20 gives roughly the step average)
const BOT_SIGMA={20:115,30:60,40:31,50:21,60:16.5,70:13.7,80:11.5,90:9.6,100:8.3,110:7,120:6};
function gauss(){ let u=0,v=0; while(!u) u=Math.random(); while(!v) v=Math.random(); return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v) }
function botWurf(ziel,stufe){ const sg=BOT_SIGMA[stufe]||21; let cx,cy;
  if(ziel.n===25){ [cx,cy]=ziel.m===2?[0,0]:[0,-11] } else { const i=ORDER.indexOf(ziel.n), r=ziel.m===3?103:ziel.m===2?166:134; [cx,cy]=pol(r,i*18) }
  return { x:cx+gauss()*sg, y:cy+gauss()*sg } }
function neuerBot(stufe){ return { bot:true, stufe:stufe||50, name:'BOT '+(stufe||50)+'+' } }
function botNamen(){ const z={}, n={}; BOTS.forEach(b=>{ z[b.stufe]=(z[b.stufe]||0)+1 }); BOTS.forEach(b=>{ n[b.stufe]=(n[b.stufe]||0)+1; b.name=`BOT ${b.stufe}+`+(z[b.stufe]>1?` (${n[b.stufe]})`:'') }) }

// Random target from the range, optionally only checkable numbers (at most 3 darts needed)
function zielListe(){ const a=[]; for(let z=Math.max(2,+E().von);z<=Math.min(170,+E().bis);z++) if(!+E().nurCheck||MIN_DARTS[z]<=3) a.push(z); return a }
function zufall(){ const a=zielListe(); if(!a.length) return Math.max(2,+E().von); let z, n=0; do{ z=a[Math.floor(Math.random()*a.length)] }while(a.length>1&&G&&z===G.ziel&&++n<10); return z }

document.title='Random Checkout · OpenDarts';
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

// ---------- Checkout route ----------
const ALLE=(()=>{ const a=[]; for(let n=20;n>=1;n--) a.push({n,m:3},{n,m:1}); a.push({n:25,m:1}); for(let n=20;n>=1;n--) a.push({n,m:2}); a.push({n:25,m:2}); return a })();
const DOPPEL_PRIO=[20,16,8,18,12,10,25,4,14,6,2,9,19,17,15,13,11,7,5,3,1];
// Minimum number of darts to the check for every remainder (double-out)
const MIN_DARTS=(()=>{ const m=[Infinity,Infinity]; for(let r=2;r<=170;r++){ let b=(r<=40&&r%2===0)||r===50?1:Infinity;
  for(const d of ALLE){ const w=d.n*d.m; if(r-w>=2&&m[r-w]+1<b) b=m[r-w]+1 } m[r]=b } return m })();
function nochMoeglich(s){ return s.rest>=2&&s.rest<=170&&MIN_DARTS[s.rest]<=dartsMax()-s.benutzt }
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

// ---------- Game ----------
function neuesSpiel(ziel){ return { ziel, rest:ziel, benutzt:0, aufnahme:[], startRest:ziel, bust:false, liste:[] } }
// GEGENEINANDER: one shared number, each player has an own game (GR, parallel to runde); G is that of the player whose turn it is.
// In turn after every visit, whoever has used up their darts is skipped
let G=null, GR=null, rundeStart=0;
function spiel(){ if(!G) G=neuesSpiel(zufall()); return G }
function rundeStarten(ziel){ GR=E().modus==='gegen'?runde.map(()=>neuesSpiel(ziel)):null; G=GR?GR[dranIdx]:neuesSpiel(ziel) }
// Next player after dranIdx who is not yet finished; null if none is left
// GEGENEINANDER like a leg: whoever checks first wins the number; the others have lost it
function legVerloren(){ GR.forEach((g,i)=>{ if(g.fertig) return; const y=pStat(runde[i]); y.vers++; y.darts+=g.benutzt; y.serie=0; g.fertig=true }) }
function naechster(){ if(!GR||GR.length!==runde.length) return null; for(let k=1;k<runde.length;k++){ const i=(dranIdx+k)%runde.length; if(!GR[i].fertig) return i } return null }
// Undo across all players (also across a player change)
let UNDO=[];
function snap(){ UNDO.push(JSON.stringify({ dran:dranIdx, g:GR?null:G, gr:GR, w:sitzung().wuerfe, gs:gameShotGesagt })); if(UNDO.length>60) UNDO.shift() }
function zurueck(){ { const o=spiel().offen; if(o&&o.fuell){ gesperrt=false; meldungWeg() } } /* Question after filling: ZURÜCK undoes the filling */ if(gesperrt||spielVorbei) return; korrZurueck(); clearTimeout(korrBandTimer); korrBandTimer=0; meldungWeg(); const v=UNDO.pop(); if(!v) return; const z=JSON.parse(v), dartsVorher=spiel().aufnahme.length; if(z.w) sitzung().wuerfe=z.w; wartenAufZiehen=false;   // Visit before: stop waiting for the takeout
  const wechselte=z.dran!==dranIdx; dranIdx=z.dran; GR=z.gr||null; G=GR?GR[z.dran]:z.g; if(gameShotGesagt!==besuch()||spiel().aufnahme.length<dartsVorher) gameShotGesagt=z.gs===undefined?spiel().rest===0&&spiel().aufnahme.length>0&&besuch():z.gs; /* BACK keeps a call made in this visit as long as it removes no dart */ zeigen(); if(wechselte) nameWechsel(); botAnhalten(); frageErneut(); /* A visit that decides the attempt, restored without its question (a correction taken back after OK): ask it again, quietly */
  frageNachholen(z.gs===undefined) }
// A visit that decided its attempt but holds no question (an undo, or an old saved state, gave it back without): the question is asked now
function entschiedenOhneFrage(){ if(spielLaeuft&&!korrOffen&&!spiel().offen&&spiel().aufnahme.length&&(spiel().bust||spiel().rest===0||(spiel().benutzt>=dartsMax()&&spiel().aufnahme.length===3)||!nochMoeglich(spiel()))) return true; return false }
function frageNachholen(still){ if(!entschiedenOhneFrage()) return; if(still&&spiel().rest===0) gameShotGesagt=besuch(); korrFertig() }   // still: a state that does not know whether the call was made (reload, old save) asks quietly
// Bot halt: after UNDO or a correction in a bot turn the bot waits until the player presses OK (band, OK button, Enter).
function botAnhalten(){ botHalt=false; if(!spielLaeuft||spielVorbei||!P()||!P().bot) return; botHalt=true; meldung('pause',Sprache.t('BOT PAUSIERT'),Sprache.t('OK ZUM WEITERMACHEN'),0) }
// The pause band can lie over a correction that is still open (BACK in it): a tap then confirms it, as the OK button does
function botWeiter(){ if(korrOffen) return korrOk(); botHalt=false; meldungWeg(); botNaechste=Date.now()+botPause(BOT_WURF_MS) }
// A question that UNDO brought back in a bot visit belongs to the human: the bot stays halted, the buttons of the question work
function botFrage(){ return botHalt&&spielLaeuft&&!!P()&&!!P().bot&&!!spiel().offen }
let gesperrt=false, korrIdx=-1, wartenAufZiehen=false;
// Correction prompt: old -> new, applied only with OK
let korrNeu=null;
function korrFrage(i,f){ const s=spiel(); if(!s.aufnahme[i]) return; korrNeu={i,f};
  $('kAlt').textContent=anzeige(s.aufnahme[i]); $('kNeu').textContent=anzeige(f); $('kNr').textContent=Sprache.t('{n}. DART',{n:i+1}); $('korrDlg').classList.add('an'); $('kOk').focus() }
function korrFrageZu(){ korrNeu=null; $('korrDlg').classList.remove('an') }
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
function korrOk(){ if(!korrOffen) return; const f=korrNachher; korrAus(); meldungWeg(); zeigen(); if(spiel().rest!==0) gameShotGesagt=false; /* confirmed without the check: a check made again is a new one */ if(f) f(); botAnhalten(); if(botHalt&&spiel().offen) frageErneut(); /* the question lies over the pause band */ if(korrBandTimer) korrBandHalten() }
function korrZurueck(){ if(!korrOffen) return korrAus(); korrIdx=-1; document.body.classList.remove('korrektur'); setTimeout(()=>{ if(korrOffen) korrBand() },0) }
$('erg').addEventListener('click',e=>{ if(e.target.closest&&e.target.closest('#kOk')) korrOk() });
function wechsel(){ if(runde.length<2) return false; dranIdx=(dranIdx+1)%runde.length; return true }

// Replaces dart i of the running visit and recalculates the visit (bust or check are re-evaluated too)
function wurfNeuBuchen(wl,alt,d,vorher,ia){ const{check:_alt,...rest}=alt||{}; wl.push({wer:P().name,...rest,x:d.x,y:d.y,n:d.n,m:d.m,nah:d.nah||0,rest:vorher,ia}) }   // the check mark is set again when the check is confirmed
function korrigieren(i,f){ const s=spiel(); korrIdx=-1; if(gesperrt||spielVorbei||!s.aufnahme[i]) return;
  const gefuellt=!!(s.offen&&s.offen.fuell); snap(); s.offen=null; meldungWeg();   // the snapshot keeps the open check or bust question for UNDO
  if(f.x===undefined){ const[x,y]=mmAusFeld(f); f.x=x; f.y=y } const liste=s.aufnahme.slice(); liste[i]=f;
  const wl=sitzung().wuerfe, alt=wl.splice(Math.max(0,wl.length-s.aufnahme.length));   // the darts of this visit are booked again below, with the score before each dart
  s.benutzt-=(s.bust||gefuellt?3:s.aufnahme.length); s.rest=s.startRest; s.aufnahme=[]; s.bust=false; neuerDart=i;
  for(const d of liste){ const ia=s.aufnahme.push(d)-1, vorher=s.rest; s.benutzt++; const neu=s.rest-wert(d); wurfNeuBuchen(wl,alt[ia],d,vorher,ia);
    if(neu===0&&istDoppel(d)){ s.rest=0; break }
    if(neu<2){ s.benutzt+=3-s.aufnahme.length; s.rest=s.startRest; s.bust=true; break }
    s.rest=neu; if(s.benutzt>=dartsMax()||!nochMoeglich(s)) break }   // a later dart of a visit that ended earlier is dropped
  tdShortened(); korrStart(korrFertig) }
// After OK: check, bust or out prompt, otherwise the band with the new score; reads the state only now, also after ZURÜCK
function korrFertig(){ const s=spiel();
  if(s.rest===0&&s.aufnahme.length){ if(gameShotGesagt!==besuch()) gameShot(s.ziel); return frageStellen('check','',true) }
  if(s.bust){ if(!nochMoeglich(s)) return frageStellen('aus',s.benutzt>=dartsMax()?Sprache.t('BUST, KEINE DARTS MEHR'):Sprache.t('BUST, RECHNERISCH NICHT MEHR MÖGLICH'),true); return frageStellen('bust','',true) }
  if(s.benutzt>=dartsMax()&&s.aufnahme.length===3) return frageStellen('aus',Sprache.t('ALLE DARTS GEWORFEN'),true);
  if(!nochMoeglich(s)) return frageStellen('aus',Sprache.t('RECHNERISCH NICHT MEHR MÖGLICH'),true);
  if(s.aufnahme.length===3) aufnBand() }

// Short band with the visit's score; disappears on takeout or the next dart
function aufnBand(){ const s=spiel(), summe=s.startRest-s.rest; s.angesagt=true; sageEreignis('score',summe,zahlWort(summe));
  meldung(summe===180?'maxi':'aufn',`<span>${summe}</span>`,Sprache.t('{name}  ·  REST {rest}',{name:esc(P().name).toUpperCase(),rest:s.rest}),0);
  const e=$('erg'); e.classList.remove('haelt'); e.classList.add('leicht') }
// ---------- Confirm the end of a round: check, bust, not checked ----------
function frageStellen(art,info,korr){ const s=spiel(); s.offen={art,info:info||'',korr:!!korr}; gesperrt=true; korrAus(); zeigen();
  const titel=art==='check'?`<span>${Sprache.t('Check. {ziel}',{ziel:s.ziel})}</span>`:art==='bust'?'<span>Bust.</span>':'<span>'+Sprache.t('Nicht gecheckt.')+'</span>';
  const hinweis=(s.offen.korr?Sprache.t('KORRIGIERT')+'  ·  ':'')+(kameraAktiv()&&kamWuerfe>0?Sprache.t('PFEILE ZIEHEN ODER OK'):Sprache.t('OK ZUM WEITERMACHEN'));
  const text=(art==='check'?Sprache.t('{n} DARTS',{n:s.benutzt})+'  ·  ':(s.offen.info?Sprache.t(s.offen.info)+'  ·  ':''))+hinweis;
  meldung(art==='check'?'ok':art==='bust'?'bust':'nein',titel,text,0);
  $('ergBand').insertAdjacentHTML('beforeend','<div class="frage"><button id="fKorr">'+Sprache.t('KORRIGIEREN')+'</button><button id="fOk" class="ja">OK</button></div>') }
function frageErneut(){ const s=spiel(), o=s.offen; if(!o) return; frageStellen(o.art,o.info,o.korr); if(o.fuell) s.offen.fuell=true }   // the question stays "after the filling", so a correction still takes the filled-in darts back
function frageOk(){ const s=spiel(), o=s.offen; if(!o) return; s.offen=null; gesperrt=false; botHalt=false; meldungWeg();
  if(o.art==='check'){ const wl=sitzung().wuerfe; if(wl.length) wl[wl.length-1].check=true; return ergebnis(true,'',true) }
  if(o.art==='aus') return ergebnis(false,o.info,true);
  wartenAufZiehen=kameraAktiv()&&kamWuerfe>0; aufnahmeEnde(true) }
// Correct: band gone, last dart selected for changing; the end is re-evaluated afterwards
function frageKorr(){ const s=spiel(), o=s.offen; if(!o) return; gesperrt=false; meldungWeg();
  korrIdx=s.aufnahme.length-1; document.body.classList.add('korrektur'); zeigen() }

// Bot pauses: between darts and before the result band goes on (slower than before)
const BOT_WURF_MS=1300, BOT_BAND_MS=1800;
let botWirft=false, botHalt=false, botNaechste=0;
function dart(f){ if(korrOffen) return; if(spielLaeuft&&P().bot&&!botWirft) return; if(!botWirft) botHalt=false; if(gesperrt||wurfSperre()) return; if(spiel().offen) return frageErneut(); korrAus();
  if(spiel().aufnahme.length>=3||spiel().bust) aufnahmeEnde(false);
  if(gesperrt||(spielLaeuft&&P().bot&&!botWirft)) return;   // fourth dart: do not book it for the bot
  const s=spiel(); snap(); if(f.x===undefined){ const[x,y]=mmAusFeld(f); f.x=x; f.y=y } s.aufnahme.push(f); s.benutzt++; gameShotGesagt=false; /* a dart is only thrown while no check stands */
  sitzung().wuerfe.push({x:f.x,y:f.y,n:f.n,m:f.m,nah:f.nah||0,wer:P().name,rest:s.rest,ia:s.aufnahme.length-1}); const neu=s.rest-wert(f); neuerDart=s.aufnahme.length-1;
  if(f.n===0) swoosh(); else if(neu>=2||(neu===0&&istDoppel(f))) plock();
  if(neu===0&&istDoppel(f)){ zaehlen(s.rest,0); s.rest=0; gameShot(s.ziel); return frageStellen('check') }
  if(neu<2){ s.benutzt+=3-s.aufnahme.length; s.rest=s.startRest; s.bust=true; plock();
    if(window.EFX){ EFX.restRot(); EFX.bustTon(audio(),pegel()) }
    if(!nochMoeglich(s)) return frageStellen('aus',s.benutzt>=dartsMax()?Sprache.t('BUST, KEINE DARTS MEHR'):Sprache.t('BUST, RECHNERISCH NICHT MEHR MÖGLICH'));
    sageEreignis('bust',0,'Bust!'); return frageStellen('bust',neu<0?Sprache.t('ÜBERWORFEN'):Sprache.t('KEIN DOPPEL-REST')) }
  zaehlen(s.rest,neu); s.rest=neu;
  if(s.benutzt>=dartsMax()) return frageStellen('aus',Sprache.t('ALLE DARTS GEWORFEN'));
  if(!nochMoeglich(s)) return frageStellen('aus',Sprache.t('RECHNERISCH NICHT MEHR MÖGLICH'));
  if(s.aufnahme.length===3){ zeigen(); return aufnBand() }
  zeigen() }

// Finish the visit: missing darts count as misses, then the next player is up
function aufnahmeEnde(fuellen){ if(spielVorbei) return; const s=spiel(); if(s.offen) return frageErneut(); korrAus(); if(!s.aufnahme.length&&!s.bust) return;
  const gefuellt=fuellen&&!s.bust&&s.aufnahme.length<3; if(gefuellt){ snap(); s.benutzt+=3-s.aufnahme.length }
  const summe=s.bust?null:s.startRest-s.rest; if(summe!=null&&!s.angesagt) sageEreignis('score',summe,zahlWort(summe)); s.angesagt=false; meldungWeg();
  if(!s.liste) s.liste=[]; s.liste.push({wer:P().name,darts:s.aufnahme.map(anzeige),summe:summe||0,bust:!!s.bust});
  // Attempt end only after OK: ergebnis() empties the undo list, filled-in MISS would no longer be correctable. After filling we also check whether a check is still possible. Until OK, ZURÜCK undoes the filling (fuell, see zurueck).
  if(!s.bust&&(s.benutzt>=dartsMax()||!nochMoeglich(s))){ frageStellen('aus',s.benutzt>=dartsMax()?Sprache.t('ALLE DARTS GEWORFEN'):Sprache.t('RECHNERISCH NICHT MEHR MÖGLICH')); if(gefuellt) s.offen.fuell=true; return }
  if(typeof tdEnde==='function') tdEnde(P(),s.aufnahme); s.aufnahme=[]; s.startRest=s.rest; s.bust=false;
  if(s.benutzt>=dartsMax()) return ergebnis(false,'',true);
  let w=false; if(E().modus==='gegen'){ const n=naechster(); if(n!=null){ dranIdx=n; G=GR[n]; w=true } } else w=wechsel();
  zeigen(); if(w) nameWechsel(); ansage() }

function ergebnis(ok,grund,sofort){ const s=spiel(), st=sitzung(), p=P(), ps=pStat(p); gesperrt=true; korrAus(); if(typeof tdEnde==='function') tdEnde(p,s.aufnahme);
  st.versuche++; ps.vers++; ps.darts+=s.benutzt;
  if(ok){ st.checks++; st.dartsChecks+=s.benutzt; st.serie++; st.besteSerie=Math.max(st.besteSerie,st.serie); ps.checks++; ps.dartsChecks+=s.benutzt; ps.serie++; ps.besteSerie=Math.max(ps.besteSerie,ps.serie) }
  else { st.serie=0; ps.serie=0 }
  st.verlauf.unshift({z:s.ziel,ok,d:s.benutzt,t:Date.now(),wer:p.name}); st.verlauf=st.verlauf.slice(0,300);
  if(!sofort) meldung(ok?'ok':'nein', ok?`<span>${Sprache.t('Check. {ziel}',{ziel:s.ziel})}</span>`:'<span>'+Sprache.t('Nicht gecheckt.')+'</span>', (ok?Sprache.t('{n} DARTS',{n:s.benutzt}):'')+(grund?(ok?'  ·  ':'')+Sprache.t(grund):''), 1400);
  if(!(ok&&gameShotGesagt)) sage(ok?`Game shot! ${s.ziel}`:'No checkout'); gameShotGesagt=false; if(ok) ton();
  UNDO=[]; wartenAufZiehen=kameraAktiv()&&kamWuerfe>0;
  // Next target: ZUSAMMEN always new; GEGENEINANDER after a check or when all have used up their darts
  const gegen=E().modus==='gegen'; s.fertig=true; if(gegen&&ok) legVerloren(); const nx=gegen?naechster():null, neueRunde=gegen?nx==null:true;
  if(neueRunde) rundeNr++;
  const fertig=neueRunde&&+E().runden>0&&rundeNr>+E().runden;
  speichern();
  if(fertig){ rundeNr=+E().runden; spielVorbei=true; gesperrt=false; zeigen(); return spaeterTimer.push(setTimeout(spielEnde,sofort?700:1500)) }
  // New round: the start rotates so the same player does not always throw first
  if(gegen){ if(neueRunde){ rundeStart=(rundeStart+1)%runde.length; dranIdx=rundeStart; rundeStarten(zufall()) } else { dranIdx=nx; G=GR[nx] } } else { wechsel(); G=neuesSpiel(zufall()) }
  gesperrt=false; zeigen(); if(runde.length>1) nameWechsel();
  if(neueRunde){ zielBand(G.ziel); spaeterTimer.push(setTimeout(ansage,1900)); botNaechste=Date.now()+botPause(2500) } else { spaeterTimer.push(setTimeout(ansage,700)); botNaechste=Date.now()+botPause(1100) } }
// New target: short band, the number rolls through briefly
// Only numbers with the same digit count roll: the reel is as wide as its widest number, otherwise the row sits crooked
// New number and checkout route stay hidden until the reel stops: remainder, target, route and target field show a placeholder until then.
// The points rest more than the old number, which belongs to the previous target and looks wrong next to the rolling reel. The game numbers (s.rest, throws, scoring) keep running unchanged.
const ZIEL_PLATZ='···', WALZE_MS=1250; let zielVerdeckt=false, zielAuf=null;
function zielAufdecken(){ clearTimeout(zielAuf); zielAuf=null; if(!zielVerdeckt) return; zielVerdeckt=false; if(G) zeigen() }
function zielBand(z){ const liste=zielListe().filter(x=>String(x).length===String(z).length), n=16, zahlen=[];
  for(let i=0;i<n-1;i++) zahlen.push(liste.length?liste[Math.floor(Math.random()*liste.length)]:z); zahlen.push(z);
  const walze='<span class="walze"><span class="walze-band" id="walzeBand">'+zahlen.map(x=>'<span>'+x+'</span>').join('')+'</span></span>';
  meldung('aufn','<span>'+Sprache.t('Neue Runde.')+' '+walze+'</span>',Sprache.t('{name}  ·  RUNDE {runde}',{name:esc(P().name).toUpperCase(),runde:rundeTxt()}),2300);
  $('erg').classList.add('leicht');
  const band=$('walzeBand'); if(!band) return zielAufdecken();
  if(matchMedia('(prefers-reduced-motion: reduce)').matches){ band.style.transform=`translateY(-${n-1}em)`; band.parentNode.classList.add('steht'); return zielAufdecken() }
  zielVerdeckt=true; zeigen(); clearTimeout(zielAuf); zielAuf=setTimeout(zielAufdecken,WALZE_MS+400);   // Fallback in case transitionend does not fire
  requestAnimationFrame(()=>requestAnimationFrame(()=>{ band.classList.add('rollt'); band.style.transform=`translateY(-${n-1}em)` }));
  band.addEventListener('transitionend',()=>{ band.classList.remove('rollt'); const w=band.parentNode; w.classList.add('steht'); zielAufdecken() },{once:true}) }
// Game end: remember best values, winner band for GEGENEINANDER, then statistics
function spielEnde(){
  runde.filter(p=>!p.bot).forEach(p=>{ const y=pStat(p); if(y.vers) p.bestQ=Math.max(p.bestQ||0,Math.round(y.checks/y.vers*100)); p.bestSerie=Math.max(p.bestSerie||0,y.besteSerie) }); speichern();
  if(E().modus==='gegen'&&runde.length>1){ const s=rangfolge()[0], y=pStat(s);
    meldung('ok',`<span>${Sprache.t('Sieg. {name}',{name:esc(s.name)})}</span>`,Sprache.t('{checks} CHECKS  ·  {darts} DARTS',{checks:y.checks,darts:y.dartsChecks}),2800); sage(`Game shot! ${s.name} wins!`); ton(); spaeterTimer.push(setTimeout(statistikZeigen,2800)) }   // nosemgrep: javascript.lang.security.html-in-template-string -- translated words, numbers and escaped names only
  else statistikZeigen() }
let ergTimer=null, spaeterTimer=[];
// a new or restored game must not be reached by what the old one still has waiting
function alteTimerAus(){ spaeterTimer.forEach(clearTimeout); spaeterTimer=[] }
function weiterHinweis(){ return '  ·  '+(kameraAktiv()&&kamWuerfe>0?Sprache.t('PFEILE ZIEHEN'):Sprache.t('TIPPEN ODER ENTER')) }
// After the result: band gone, next player
function ergebnisFertig(){ clearTimeout(ergTimer); if(!gesperrt||spiel().offen) return; meldungWeg(); gesperrt=false; zeigen() }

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
// Caller via the browser's speech output (German)
// Caller always English; prefers the neural Edge voices (British, male)
let STIMME=null, STIMMEN=[];
function stimmenLaden(){ try{ STIMMEN=speechSynthesis.getVoices().filter(x=>/^en/i.test(x.lang));
  const rang=x=>{ const n=x.name; return /google uk english male/i.test(n)?0:/ryan/i.test(n)&&/natural|online/i.test(n)?0:/thomas/i.test(n)&&/natural|online/i.test(n)?1:/en-GB/i.test(x.lang)&&/natural|online/i.test(n)?2:/guy|davis|andrew|christopher/i.test(n)&&/natural|online/i.test(n)?3:/natural|online/i.test(n)?4:/en-GB/i.test(x.lang)?5:6 };
  STIMMEN.sort((a,b)=>rang(a)-rang(b)||a.name.localeCompare(b.name));
  let gew=null; try{ gew=localStorage.getItem('tj121.stimme') }catch(e){}
  STIMME=STIMMEN.find(x=>x.name===gew)||STIMMEN[0]||null;
  if($('einst')&&$('einst').classList.contains('an')) stimmenListe() }catch(e){} }
// Some browsers deliver the voices only with a delay: keep asking for a few seconds
try{ stimmenLaden(); speechSynthesis.onvoiceschanged=stimmenLaden; let n=0; const iv=setInterval(()=>{ if(STIMMEN.length||++n>20){ clearInterval(iv); return } stimmenLaden() },500) }catch(e){}
// ---------- Own voice pack ----------
// Security: files stay local (IndexedDB), nothing is sent. Audio files only, sizes limited,
// names are used only as keys and never inserted as HTML. Playback via Web Audio (no blob URL: media-src does not allow blob:).
const PAKET=new Map(); let paketName='';
const AUDIO_ENDUNG=/\.(mp3|wav|ogg|oga|m4a|aac|webm)$/i, MAX_DATEI=3*1024*1024, MAX_ANZAHL=1500;
const normName=n=>String(n).replace(/\.[^.]+$/,'').toLowerCase().replace(/[\s\-]+/g,'_').replace(/[^a-z0-9_]/g,'');
// Database with a time limit: some browsers (private, restricted) never open it
function idb(){ return new Promise((ok,nein)=>{ const zt=setTimeout(()=>nein(new Error('keine Datenbank')),2500); try{ const r=indexedDB.open('tjcaller',1); r.onupgradeneeded=()=>r.result.createObjectStore('dateien'); r.onsuccess=()=>{ clearTimeout(zt); ok(r.result) }; r.onerror=()=>{ clearTimeout(zt); nein(r.error) } }catch(e){ clearTimeout(zt); nein(e) } }) }
let nurSitzung=false;
async function paketAusDb(){ try{ const db=await idb(); const tx=db.transaction('dateien','readonly'), st=tx.objectStore('dateien');
    const alle=await new Promise(ok=>{ const r=st.getAll(); r.onsuccess=()=>ok(r.result||[]); r.onerror=()=>ok([]) });
    const namen=await new Promise(ok=>{ const r=st.getAllKeys(); r.onsuccess=()=>ok(r.result||[]); r.onerror=()=>ok([]) });
    PAKET.clear();
    namen.forEach((k,i)=>{ if(k==='__name') paketName=String(alle[i]||''); else if(alle[i] instanceof Blob) PAKET.set(k,alle[i]) });
  }catch(e){} paketAnzeige() }
async function paketSpeichern(dateien){
  const gut=[...dateien].filter(f=>AUDIO_ENDUNG.test(f.name)&&(!f.type||/^audio\//.test(f.type))&&f.size>0&&f.size<=MAX_DATEI).slice(0,MAX_ANZAHL);
  if(!gut.length){ paketAnzeige(Sprache.t('KEINE PASSENDEN AUDIODATEIEN GEFUNDEN')); return }
  const ordner=(gut[0].webkitRelativePath||'').split('/')[0]||'PAKET';
  try{ const db=await idb(); await new Promise(ok=>{ const tx=db.transaction('dateien','readwrite'), st=tx.objectStore('dateien'); st.clear();
    st.put(ordner.slice(0,40),'__name');
    gut.forEach(f=>st.put(f.slice(0,f.size,f.type||'audio/mpeg'),normName(f.name))); tx.oncomplete=ok; tx.onerror=ok });
    nurSitzung=false; await paketAusDb() }
  catch(e){ // without a database: in memory for this session only
    nurSitzung=true; PAKET.clear(); paketName=ordner.slice(0,40);
    gut.forEach(f=>PAKET.set(normName(f.name),f.slice(0,f.size,f.type||'audio/mpeg'))); paketAnzeige() } sageEreignis('score',180,'One hundred and eighty!') }
async function paketLoeschen(){ nurSitzung=false; try{ const db=await idb(); await new Promise(ok=>{ const tx=db.transaction('dateien','readwrite'); tx.objectStore('dateien').clear(); tx.oncomplete=ok; tx.onerror=ok }) }catch(e){}
  PAKET.clear(); paketName=''; paketAnzeige() }
function paketAnzeige(text){ const i=$('paketInfo'); if(!i) return;
  i.textContent=text||(PAKET.size?Sprache.t('{name}  ·  {n} DATEIEN',{name:paketName.toUpperCase(),n:PAKET.size})+(nurSitzung?'  ·  '+Sprache.t('NUR DIESE SITZUNG'):''):Sprache.t('KEIN PAKET GELADEN')); $('paketWeg').hidden=!PAKET.size }
// Equivalent file names of common caller packs
const ALIAS={ gameshot:['gameshot','game_shot','game_shot_and_the_match','gameshot_and_the_match'], bust:['bust','busted','no_score_bust'],
  you_require:['you_require','you_require_','require','youre_requiring'], no_score:['0','no_score','noscore'], game_on:['game_on','gameon','game_on_'],
  no_checkout:['no_checkout','nocheckout'], to_throw:['to_throw','throw_first'], one_eighty:['180','one_hundred_and_eighty','one_hundred_eighty'] };
function finde(k){ for(const n of (ALIAS[k]||[k])) if(PAKET.has(n)) return PAKET.get(n); return null }
// Caller clips are short phrases; a longer file would decode to hundreds of MB of PCM and can crash the board tab
const MAX_SPIELDAUER_S=15;
let spielt=null; const warteschlange=[];
function spieleFolge(dateien){ warteschlange.push(...dateien); if(!spielt) naechste() }
async function naechste(){ const b=warteschlange.shift(); if(!b){ spielt=null; return } spielt=b;
  try{ const ac=audio(); const puffer=await ac.decodeAudioData(await b.arrayBuffer()); if(puffer.duration>MAX_SPIELDAUER_S) return naechste(); const q=ac.createBufferSource(), g=ac.createGain(); q.buffer=puffer; g.gain.value=pegel(); q.connect(g); g.connect(ac.destination); q.onended=()=>naechste(); q.start() }catch(e){ naechste() } }
// Play an event from the own pack (only with the CALLER switch); otherwise or if files are missing, the community voice speaks
function sageEreignis(art,wert,text){ if(!pegel()) return;
  if(PAKET.size&&+E().caller){ let teile=null;
    if(art==='score') teile=[wert===180?finde('one_eighty'):wert===0?finde('no_score'):finde(String(wert))];
    else if(art==='require') teile=finde('you_require_'+wert)?[finde('you_require_'+wert)]:[finde('you_require'),finde(String(wert))];
    else if(art==='gameshot') teile=[finde('gameshot')];
    else if(art==='bust') teile=[finde('bust')];
    else if(art==='nocheck') teile=[finde('no_checkout')];
    else if(art==='gameon') teile=[finde('game_on')];
    if(teile&&teile.every(Boolean)){ try{ speechSynthesis.cancel() }catch(e){} spieleFolge(teile); return } }
  sage(text) }
paketAusDb();
// Caller: community voices (caller.js), selection in the settings dialog
function sage(text){ if(window.CALLER) CALLER.sage(text,pegel()) }
window.CALLER&&CALLER.einbauen();
function zahlWort(n){ return n===0?'No score!':n===180?'One hundred and eighty!':String(n) }
function stimmenListe(){ const box=$('eStimmen'); if(!box) return;
  box.innerHTML=STIMMEN.length? STIMMEN.slice(0,8).map((v,i)=>`<button data-i="${i}" class="${v===STIMME?'an':''}"><span>${esc(v.name.replace(/^Microsoft\s*/,'').replace(/\s*-\s*English.*$/,'').replace(/\(Natural\)/,'').replace(/Online/,'').trim()).toUpperCase()}</span><small>${esc(v.lang)}${/natural|online/i.test(v.name)?'  ·  NATURAL':''}</small></button>`).join('')
    : '<button class="an"><span>'+Sprache.t('STANDARDSTIMME DES BROWSERS')+'</span><small>EN-GB</small></button><div class="leer">'+Sprache.t('Dieser Browser bietet keine eigenen englischen Stimmen an. Die besten Stimmen gibt es in Microsoft Edge (Natural) und Google Chrome.')+'</div>' }
// Who is up and what is still missing
function ansage(){ const s=spiel(); if(s.aufnahme.length) return; const wer=P().name;
  if(s.rest<=170&&vorschlag(s.rest,Math.min(3,dartsMax()-s.benutzt))) sageEreignis('require',s.rest,`${wer}, you require ${s.rest}`); else sage(`${wer} to throw`) }
// "Game shot" immediately on the check, even if only the correction leads to the check, not only after the takeout and calibration; the evaluation then does not say it again
// The visit (player and number) whose check was announced, false if none: a check is called once, also after a correction and BACK
let gameShotGesagt=false;
function besuch(){ return dranIdx+':'+(spiel().liste||[]).length }
function gameShot(ziel){ gameShotGesagt=besuch(); sage(`Game shot! ${ziel}`) }
function ton(){ if(!pegel()) return; try{ const c=audio(); if(!c) return; [523,659,784,1046].forEach((f,i)=>{ const o=c.createOscillator(), g=c.createGain(); o.type='triangle'; o.connect(g); g.connect(c.destination);
  const t=c.currentTime+i*.09; o.frequency.setValueAtTime(f,t); g.gain.setValueAtTime(.0001,t); g.gain.exponentialRampToValueAtTime(.18*pegel()+.0002,t+.02); g.gain.exponentialRampToValueAtTime(.0001,t+.35); o.start(t); o.stop(t+.4) }) }catch(e){} }
let zTimer=null;
// The new remainder slides in, the thrown points float away beside it briefly as −60
function zaehlen(von,bis){ const r=$('rest'); if(von===bis||zielVerdeckt) return; r.textContent=bis;
  r.classList.remove('wechsel'); void r.offsetWidth; r.classList.add('wechsel');
  const d=$('delta'); d.textContent='−'+(von-bis); d.classList.remove('an'); void d.offsetWidth; d.classList.add('an') }
// Remaining darts as slanted bars plus a counter
function pfeileHtml(n,weg){ let h='';
  for(let i=0;i<n;i++) h+=`<i class="${i<weg?'leer':''}${i&&i%3===0?' auf':''}${i===weg-1&&neuerDart>=0?' frisch':''}"></i>`;
  return h+`<b class="zaehler">${n-weg}<small> ${Sprache.t('/ {n} ÜBRIG',{n})}</small></b>` }
const MINIPFEIL='<svg class="minipfeil" viewBox="0 0 26 8" aria-label="Darts"><path d="M0 4h5" stroke="currentColor" stroke-width="1.2"/><rect x="5" y="2.4" width="7" height="3.2" rx=".8" fill="currentColor"/><path d="M12 4h7" stroke="currentColor" stroke-width="1.2"/><path d="M18 4 26 0v2.6L21.5 4 26 5.4V8z" fill="currentColor"/></svg>';
function setzeWert(id,v){ const e=$(id); v=String(v); if(e.textContent===v) return; e.textContent=v; e.classList.remove('tick'); void e.offsetWidth; e.classList.add('tick') }
// ---------- Display ----------
function zeigen(){ const p=P(), s=spiel(), st=sitzung(), gegen=E().modus==='gegen', ps=pStat(p);
  const wst=gegen?{ versuche:ps.vers, checks:ps.checks, dartsChecks:ps.dartsChecks, besteSerie:ps.besteSerie }:st;
  $('pName').textContent=p.name; $('pSub').textContent=p.bot?Sprache.t('BOT {stufe}+ WIRFT',{stufe:p.stufe}):runde.length<2?'':gegen?'GEGENEINANDER':'ZUSAMMEN';
  { const nx=gegen?naechster():(dranIdx+1)%runde.length; $('pNext').textContent=runde.length>1&&nx!=null?runde[nx].name:'' }
  $('ziel').textContent=zielVerdeckt?ZIEL_PLATZ:s.ziel; $('cp').textContent=rundeTxt(); $('high').textContent=gegen?ps.checks:st.checks; $('rest').textContent=zielVerdeckt?ZIEL_PLATZ:s.rest;
  $('pfeile').innerHTML=pfeileHtml(dartsMax(),s.benutzt); $('pfeile').setAttribute('aria-label',Sprache.t('{n} von {max} Darts übrig',{n:dartsMax()-s.benutzt,max:dartsMax()}));
  const w=$('wuerfe').children; for(let i=0;i<3;i++){ const f=s.aufnahme[i];
    w[i].querySelector('b').textContent=f?anzeige(f):''; w[i].querySelector('small').textContent=f?String(wert(f)):'';
    w[i].className='wurf'+(i===s.aufnahme.length&&s.aufnahme.length<3&&!s.bust?' dran':'')+(f&&f.n===0?' m':'')+(i===neuerDart?' neu':'')+(i===korrIdx?' korr':'') }
  const inAufn=s.aufnahme.length>=3||s.bust?3:3-s.aufnahme.length, uebrig=Math.min(inAufn,dartsMax()-s.benutzt);
  const vs=vorschlag(s.rest,uebrig), spaeter=!vs&&s.rest<=170?vorschlag(s.rest,3):null;
  zielfeld(vs&&!zielVerdeckt?vs[0]:null);
  $('co').innerHTML=zielVerdeckt? `<em>${ZIEL_PLATZ}</em>` : vs? vs.map(f=>`<span>${txt(f)}</span>`).join('')+altWeg(s.rest,uebrig)
    : spaeter? `<em class="naechste">${Sprache.t('NÄCHSTE AUFNAHME')}</em>`+spaeter.map(f=>`<span>${txt(f)}</span>`).join('')
    : `<em>${(s.rest>170?Sprache.t('REST ÜBER 170, ERST STELLEN'):Sprache.t('KEIN CHECKOUT MÖGLICH'))}</em>`;
  // Statistics of the round
  const q=wst.versuche?Math.round(wst.checks/wst.versuche*100):0;
  setzeWert('sQuote',q+' %'); setzeWert('sVers',wst.versuche); setzeWert('sSerie',wst.besteSerie);
  setzeWert('sSchnitt',wst.checks?komma((wst.dartsChecks/wst.checks).toFixed(1)):'0');
  // GEGENEINANDER: standing of all players, the leader is marked
  const rl=$('rangliste'); rl.hidden=true;
  const ts=$('tafelStand'); ts.hidden=!gegen||runde.length<2;
  if(gegen&&runde.length>1){ const vorn=rangfolge()[0];
    ts.innerHTML=runde.map(x=>{ const y=pStat(x); return `<span class="ts${x===p?' dran':''}${x===vorn&&y.checks>0?' vorn':''}" title="${Sprache.t('{checks} von {n} gecheckt · {darts} Darts',{checks:y.checks,n:y.vers,darts:y.dartsChecks})}"><b data-t-aus>${esc(x.name)}</b><i>${y.checks}</i></span>` }).join('');
    rl.innerHTML='<div class="rl-kopf"><span style="text-align:left">STAND</span><span>PUNKTE</span><span>CHECKS</span><span>DARTS</span></div>'+runde.map(x=>{ const y=pStat(x);
      return `<div class="rl-zeile${x===p?' dran':''}${x===vorn&&y.checks>0?' vorn':''}"><b data-t-aus>${esc(x.name)}</b><span>${y.checks}</span><span>${y.checks} / ${y.vers}</span><span>${y.dartsChecks}</span></div>` }).join('') }
  $('verlaufWer').textContent='LETZTE VERSUCHE';
  $('heute').textContent=st.verlauf.length?Sprache.t('DIESE SESSION {ok} VON {n}',{ok:st.verlauf.filter(x=>x.ok).length,n:st.verlauf.length}):'';
  $('hist').innerHTML=st.verlauf.length? st.verlauf.slice(0,24).map(x=>`<span class="${x.ok?'ok':'nein'}" title="${Sprache.datum(x.t,{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'})}">${x.z}<small>${x.ok?x.d+MINIPFEIL:'X'}</small></span>`).join('')
    : '<span class="leer">'+Sprache.t('Noch keine Versuche')+'</span>';
  markierungen(); neuerDart=-1; speichern() }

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
function kam(led,text){ if(text) text=Sprache.t(text); $('kamLed').className=led; $('kamTxt').textContent=window.ERK?ERK.beschrifte(led,text):text; if(window.ERK) ERK.kennzeichnen(led); $('kopfBm').hidden=+E().kam!==1 }
// Guard for all inputs: after the game end, in the statistics and in the start window no throw, no visit and no takeout counts; sage, sounds and training data do not run then.
function wurfSperre(){ return spielVorbei?'SPIEL VORBEI':!$('stat').hidden?'STATISTIK OFFEN':$('setup').classList.contains('an')?'STARTFENSTER OFFEN':'' }
// Ziehen: takeout processing of the visit. After an auto-calibration only at its end, and only if the player changed nothing in the meantime
function frageWartet(){ const s=spiel(); return s.offen&&gesperrt&&!P().bot }
function bmGezogen(){ const warte=wartenAufZiehen; wartenAufZiehen=false;
  kalBeiZiehen(()=>{ if(frageWartet()){ frageOk(); return } if(warte){ ergebnisFertig(); return } if(!gesperrt&&!P().bot) aufnahmeEnde(true) },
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
  if(n<kamWuerfe){ kamWuerfe=n; if(n===0&&window.Konto) Konto.tempoFrei(sitzung().wuerfe); if(n===0) bmGezogen(); return }
  // Busy (rest check, calibration, dialog): throws stay open, kamWuerfe does not count on; the waiting display reads them after the run (nachholen)
  if(n>kamWuerfe){ for(let i=kamWuerfe;i<n;i++){ if(bmBelegt()) break; const f=feldAusBM(liste[i]); kamWuerfe=i+1; bmAbprall=null; const sperre=wurfSperre(); if(sperre){ kam('halb',sperre); continue }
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
  quelle.onopen=()=>{ boardDa=true; kam('halb','VERBUNDEN'); const zustellen=bmAbsender(); fetch('http://'+adresse()+'/api/state').then(r=>r.json()).then(zustellen).catch(()=>{}) };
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
  try{ const r=await fetch('http://'+adresse()+pfad,{method:methode}); if(!r.ok) throw new Error(r.status); kam('an','BEREIT') }catch(e){ kam('aus',Sprache.t('{text} FEHLGESCHLAGEN',{text:Sprache.t(text)})) } }
let kalibrierScharf=null;
$('bmKal').onclick=()=>{ const k=$('bmKal');
  if(!kalibrierScharf){ k.classList.add('warnung'); k.querySelector('span').textContent=Sprache.t('WIRKLICH KALIBRIEREN?'); k.querySelector('small').textContent=Sprache.t('NOCHMAL TIPPEN'); kalibrierScharf=setTimeout(kalReset,5000); return }
  kalReset(); einstZu(); bmAufruf('POST','/api/config/calibration/auto?distortion=true','KALIBRIEREN') };
function kalReset(){ clearTimeout(kalibrierScharf); kalibrierScharf=null; const k=$('bmKal'); k.classList.remove('warnung'); k.querySelector('span').textContent='KALIBRIEREN'; k.querySelector('small').textContent='PFEILE VORHER ZIEHEN' }
$('bmNeu').onclick=async()=>{ einstZu(); await bmAufruf('PUT','/api/stop','NEUSTART'); await bmAufruf('PUT','/api/start','NEUSTART') };
$('bmReset').onclick=()=>{ einstZu(); bmAufruf('POST','/api/reset','ZURÜCKSETZEN') };
// Header: same flows as in the settings, so calibrating with a confirmation prompt
$('kopfKal').onclick=()=>$('bmKal').click(); $('kopfReset').onclick=()=>$('bmReset').click();
// Visibility already on load; only after the whole script, because E is further down in some games
document.addEventListener('DOMContentLoaded',()=>{ $('kopfBm').hidden=+E().kam!==1 });
// Settings window
function lautAnzeige(){ const r=$('eLaut'); r.value=E().laut; r.style.setProperty('--wert',E().laut+'%'); $('eLautW').textContent=+E().laut?E().laut:'AUS' }
// Bot throw tempo as in x01 (constants 1:1): slider, factor 1 = this page's previous pause, 2.5 = REALISTISCH plus spread, up to 4; applies from the next bot dart, remembered per page
const BOT_ECHT_FAKTOR=2.5, BOT_ECHT_STREU_MS=700, BOT_TEMPO_MIN=1, BOT_TEMPO_MAX=4, BOT_TEMPO_SCHRITT=0.25, BOT_TEMPO_STORE='tjrandom.botTempo';
const tempoWert=(t,std)=>{ if(t==='schnell') return BOT_TEMPO_MIN; if(t==='echt') return BOT_ECHT_FAKTOR; const n=typeof t==='number'||(typeof t==='string'&&t.trim()!=='')?Number(t):NaN;
  return Number.isFinite(n)?Math.round(Math.min(BOT_TEMPO_MAX,Math.max(BOT_TEMPO_MIN,n))/BOT_TEMPO_SCHRITT)*BOT_TEMPO_SCHRITT:std };
let botTempo=1; try{ botTempo=tempoWert(localStorage.getItem(BOT_TEMPO_STORE),1) }catch(e){}
const botPause=ms=>{ const f=botTempo; return Math.round(ms*f+Math.random()*BOT_ECHT_STREU_MS*(f-1)/(BOT_ECHT_FAKTOR-1)) };
const tempoText=f=>String(f).replace('.',Sprache.aktuell==='en'?'.':',')+'×';
function tempoZeigen(){ [[$('eTempo'),$('eTempoW')]].forEach(([r,w])=>{ r.min=BOT_TEMPO_MIN; r.max=BOT_TEMPO_MAX; r.step=BOT_TEMPO_SCHRITT; r.value=botTempo; r.style.setProperty('--wert',(botTempo-BOT_TEMPO_MIN)/(BOT_TEMPO_MAX-BOT_TEMPO_MIN)*100+'%'); w.textContent=tempoText(botTempo) }) }
$('eTempo').oninput=e=>{ botTempo=tempoWert(e.target.value,botTempo); try{ localStorage.setItem(BOT_TEMPO_STORE,botTempo) }catch(x){} tempoZeigen() };
function einstZeigen(){ lautAnzeige(); tempoZeigen();
  $('eCaller').setAttribute('aria-checked',+E().caller?'true':'false'); stimmenListe(); $('bmOeffnen').href='http://'+adresse()+'/'; $('einst').classList.add('an') }
function einstZu(){ kalReset(); $('einst').classList.remove('an') }
$('btnEinst').onclick=einstZeigen; $('einstZu').onclick=einstZu;
$('einst').onclick=e=>{ if(e.target.id==='einst') einstZu() };
$('eLaut').oninput=e=>{ E().laut=+e.target.value; lautAnzeige(); try{ localStorage.setItem('tj121.laut',E().laut) }catch(x){} };
$('eLaut').onchange=()=>{ audio(); plock() };
$('eStimmen').onclick=e=>{ const b=e.target.closest('button'); if(!b) return; if(b.dataset.i==null){ try{ speechSynthesis.cancel() }catch(x){} sageEreignis('score',180,'One hundred and eighty!'); return } STIMME=STIMMEN[+b.dataset.i]||STIMME; try{ localStorage.setItem('tj121.stimme',STIMME.name) }catch(x){} stimmenListe(); try{ speechSynthesis.cancel() }catch(x){} sage('One hundred and eighty!') };
if($('paketDatei')) $('paketDatei').onchange=e=>{ paketAnzeige(Sprache.t('WIRD GELADEN ...')); paketSpeichern(e.target.files).catch(()=>paketAnzeige(Sprache.t('LADEN FEHLGESCHLAGEN'))); e.target.value='' };
if($('paketWeg')) $('paketWeg').onclick=()=>paketLoeschen();
$('eCaller').onclick=()=>{ E().caller=+E().caller?0:1; try{ localStorage.setItem('tj121.caller',E().caller) }catch(x){} einstZeigen(); sageEreignis('gameon',0,'Game on!') };
$('eRaus').onclick=()=>{ einstZu(); if(window.verlassenFrage) verlassenFrage(statistikZeigen); else statistikZeigen() };

// ---------- Statistics after the game ----------
const heat=$('heat'); let statTab='';
const komma=v=>String(v).replace('.',Sprache.aktuell==='en'?'.':',');
function feldName(x){ return x.n===0?(x.nah?'M'+x.nah:'MISS'):txt(x) }
function kennzahlen(w){ const pkt=w.reduce((a,x)=>a+x.n*x.m,0), n=w.length||1;
  const chancen=w.filter(x=>x.rest>=2&&x.rest<=170&&MIN_DARTS[x.rest]===1).length, checks=w.filter(x=>x.check).length;
  const zaehl={}; w.forEach(x=>{ const k=feldName(x); zaehl[k]=(zaehl[k]||0)+1 });
  const top=Object.entries(zaehl).sort((a,b)=>b[1]-a[1]);
  return { darts:w.length, ppd:w.length?(pkt/n).toFixed(1):'0', checks, chancen, dq:chancen?Math.round(checks/chancen*100):0,
    tq:w.length?Math.round(w.filter(x=>x.m===3).length/n*100):0, mq:w.length?Math.round(w.filter(x=>x.n===0).length/n*100):0,
    dop:w.filter(x=>x.m===2).length, tri:w.filter(x=>x.m===3).length, top }
}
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
function kurve(v){ const box=$('stKurveBox'); box.innerHTML=''; const k=document.createElementNS(NS,'svg'); k.setAttribute('viewBox','0 0 600 150'); k.setAttribute('preserveAspectRatio','none'); box.appendChild(k);
  if(!v.length) return; const zs=v.map(x=>x.z), lo=Math.min(...zs)-1, hi=Math.max(...zs)+1, X=i=>v.length<2?300:12+i*(576/(v.length-1)), Y=z=>140-(z-lo)/(hi-lo)*125;
  el('polyline',{points:v.map((x,i)=>`${X(i)},${Y(x.z)}`).join(' '),fill:'none',stroke:'#fff','stroke-width':2,'vector-effect':'non-scaling-stroke'},k);
  v.forEach((x,i)=>el('circle',{cx:X(i),cy:Y(x.z),r:4,fill:x.ok?'#3ad16a':'#ff6b70','vector-effect':'non-scaling-stroke'},k)) }
function verteilung(w){ const box=$('stKurveBox'), n=w.length||1;
  const teile=[[Sprache.t('SINGLE'),w.filter(x=>x.m===1&&x.n!==25).length],[Sprache.t('DOUBLE'),w.filter(x=>x.m===2&&x.n!==25).length],[Sprache.t('TRIPLE'),w.filter(x=>x.m===3).length],['BULL',w.filter(x=>x.n===25).length],['DANEBEN',w.filter(x=>x.n===0).length]];
  const max=Math.max(1,...teile.map(x=>x[1]));
  box.innerHTML=`<div class="verteilung">${teile.map(([l,z],i)=>`<div><b>${Math.round(z/n*100)} %</b><i style="height:${Math.max(3,z/max*100)}%;animation-delay:${i*60}ms;${l==='DANEBEN'?'background:#555':''}"></i><span>${l}</span></div>`).join('')}</div>` }
function statTabZeigen(wer){ statTab=wer; const st=sitzung(), alle=st.wuerfe, w=wer?alle.filter(x=>x.wer===wer):alle, k=kennzahlen(w);
  document.querySelectorAll('#stTabs button').forEach(b=>b.classList.toggle('an',b.dataset.wer===wer));
  const v=wer?st.verlauf.filter(x=>x.wer===wer):st.verlauf, ch=v.filter(x=>x.ok), q=v.length?Math.round(ch.length/v.length*100):0;
  const dpc=ch.length?komma((ch.reduce((a,x)=>a+x.d,0)/ch.length).toFixed(1)):'0';
  $('stHero').innerHTML=`<div><small>CHECK-QUOTE</small><b class="${q>=50?'gruen':''}">${q} %</b><em>${Sprache.t('{checks} VON {n} RUNDEN GECHECKT',{checks:ch.length,n:v.length})}</em></div>
    <div><small>DARTS PRO CHECK</small><b>${dpc}</b><em>${Sprache.t('HÖCHSTER CHECK {z}',{z:ch.length?Math.max(...ch.map(x=>x.z)):Sprache.t('KEINER')})}</em></div>
    <div><small>DOPPELQUOTE</small><b>${k.dq} %</b><em>${Sprache.t('{checks} VON {n} DARTS AUFS DOPPEL GETROFFEN',{checks:k.checks,n:k.chancen})}</em></div>`;
  let serie=0, best=0; v.slice().reverse().forEach(x=>{ serie=x.ok?serie+1:0; best=Math.max(best,serie) });
  const bestesFeld=k.top.find(([f])=>!/^M|MISS/.test(f));
  const z=[[Sprache.t('PUNKTE PRO DART'),komma(k.ppd),''],['DARTS',k.darts,''],['BESTE SERIE',best,''],['TRIPLE-QUOTE',k.tq+' %',''],
    ['TRIPLES',k.tri,''],['DOPPEL',k.dop,'gruen'],['DANEBEN',k.mq+' %','rot'],[Sprache.t('BESTES FELD'),bestesFeld?bestesFeld[0]:'0','']];
  $('stZahlen').innerHTML=z.map(([l,x,c],i)=>`<div class="st-zahl ${c}"><small>${l}</small><b style="animation-delay:${i*35}ms">${x}</b></div>`).join('');
  $('stKurveLbl').textContent='RUNDEN IM VERLAUF'; kurve(v.slice().reverse());
  const rg=$('stRang');
  if(!wer&&E().modus==='gegen'&&runde.length>1){ rg.hidden=false;
    rg.innerHTML='<div class="st-lbl">'+Sprache.t('RANGLISTE')+'</div>'+rangfolge().map((x,i)=>{ const y=pStat(x);
      return `<div class="rg-zeile${i===0?' erst':''}"><span class="pl">${i+1}</span><b data-t-aus>${esc(x.name)}</b><span>${Sprache.t('{n} CHECKS',{n:y.checks})}</span><span>${Sprache.t('{n} DARTS',{n:y.dartsChecks})}</span><span>${y.vers?Math.round(y.checks/y.vers*100):0} %</span></div>` }).join('') }
  else rg.hidden=true;
  const max=k.top.length?k.top[0][1]:1;
  $('stFelder').innerHTML=k.top.slice(0,6).map(([f,n])=>`<div>${f}<span class="balken"><i style="width:${n/max*100}%"></i></span><span>${n}×</span></div>`).join('')||'<div><span>Noch keine Würfe</span></div>';
  heatmap(w) }
function statistikZeigen(){ const st=sitzung(), w=st.wuerfe;
  if(!w.length&&!st.versuche){ (window.verlassenFrei&&verlassenFrei(),location.href=AUSWAHL); return }
  meldungWeg(); if(!korrOffen) korrAus();   // an open correction keeps its follow-up: OK still ends it after the window
  const min=Math.max(1,Math.round((Date.now()-(st.start||Date.now()))/60000));
  $('stUnter').textContent=Sprache.t('{namen}  ·  {min} MIN  ·  {n} DARTS',{namen:runde.map(p=>p.name.toUpperCase()).join(' & '),min,n:w.length});
  $('stTabs').innerHTML=`<button data-wer="" role="tab"><span>${Sprache.t('Gesamt')}</span></button>`+(runde.length>1?runde.map(p=>`<button data-wer="${esc(p.name)}" role="tab"><span data-t-aus>${esc(p.name)}</span></button>`).join(''):'');
  $('stWeiter').hidden=spielVorbei;
  $('stat').hidden=false; statTabZeigen('') }
$('stTabs').onclick=e=>{ const b=e.target.closest('button'); if(b) statTabZeigen(b.dataset.wer) };
// Back from the statistics or the start window: what still waits for the player is shown again
function fensterZu(){ if(spiel().offen) frageErneut(); else if(botHalt&&!korrOffen) botAnhalten() }
$('stWeiter').onclick=()=>{ $('stat').hidden=true; fensterZu() };
$('stNeu').onclick=()=>{ $('stat').hidden=true; setupZeigen() };

$('kOk').onclick=()=>{ const k=korrNeu; korrFrageZu(); if(k) korrigieren(k.i,k.f) };
$('kAb').onclick=()=>{ korrFrageZu(); korrAus(); zeigen() };
$('korrDlg').onclick=e=>{ if(e.target.id==='korrDlg') $('kAb').click() };
// ---------- Operation ----------
$('btnMiss').onclick=()=>{ if(korrIdx>=0) korrigieren(korrIdx,{n:0,m:0}); else{ dart({n:0,m:0}) } };
// Full visit: a second tap on the chosen field does not clear the selection, otherwise the next tap on the board already counts for the next visit
$('wuerfe').onclick=e=>{ const w=e.target.closest('.wurf'); if(!w||gesperrt||spielVorbei||(spielLaeuft&&P().bot)) return; const i=[...$('wuerfe').children].indexOf(w);
  if(korrIdx===i&&spiel().aufnahme.length>=3&&!spiel().offen) return;
  if(!spiel().aufnahme[i]||korrIdx===i){ korrWahlAus(); zeigen(); if(spiel().offen) frageErneut(); return } korrIdx=i; document.body.classList.add('korrektur'); zeigen() };
$('btnUndo').onclick=()=>{ if(spielLaeuft&&P().bot&&gesperrt) ergebnisFertig(); zurueck() };
$('erg').onclick=e=>{ if(botHalt&&spielLaeuft&&P().bot&&!botFrage()) return botWeiter(); if(spielLaeuft&&P().bot&&!botFrage()) return; const b=e.target.closest('button');
  if(spiel().offen&&gesperrt){ if(b&&b.id==='fOk') frageOk(); else if(b&&b.id==='fKorr') frageKorr(); return }
  if(gesperrt) ergebnisFertig() };
// Hang: if the first dart misses and the camera does not recognise it, "Aufnahme fertig" had no effect on an empty visit. Now the button (only on the own turn) books three misses and passes on, without a prompt; ZURÜCK takes back the last one. Never automatic at the takeout: the board reports takeouts even without darts.
function weiterKnopf(){ const s=spiel(); if(spielLaeuft&&!(typeof spielVorbei!=='undefined'&&spielVorbei)&&!gesperrt&&!korrOffen&&!P().bot&&!P().fern&&!s.offen&&!s.aufnahme.length&&!s.bust&&!(typeof AUSLOS!=='undefined'&&AUSLOS)) for(let i=0;i<3;i++) dart({n:0,m:0});
  aufnahmeEnde(true) }
$('btnNext').onclick=()=>{ if(korrOffen) return korrOk(); if(botHalt&&spielLaeuft&&P().bot&&!botFrage()) return botWeiter(); if(spielLaeuft&&P().bot&&!botFrage()) return; if(spiel().offen) return gesperrt?frageOk():frageErneut(); if(gesperrt) ergebnisFertig(); else weiterKnopf() };
document.addEventListener('keydown',e=>{ if(e.key==='Escape'&&$('setup').classList.contains('an')&&!/INPUT/.test(e.target.tagName)){ setupZu(); return }
  if($('korrDlg').classList.contains('an')){ if(e.key==='Enter'){ e.preventDefault(); $('kOk').click() } else if(e.key==='Escape') $('kAb').click(); return }
  if(e.key==='Escape'&&$('einst').classList.contains('an')){ einstZu(); return } if($('einst').classList.contains('an')||!$('stat').hidden||$('setup').classList.contains('an')||/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
  if(botHalt&&(e.key==='Enter'||e.key===' ')&&spielLaeuft&&P().bot&&!botFrage()){ e.preventDefault(); botWeiter(); return }
  if(!korrOffen&&spielLaeuft&&P().bot&&!botFrage()) return;
  if(e.key==='Escape'){ if(korrIdx>=0){ korrWahlAus(); zeigen() } return }
  if(korrOffen){ if(e.key==='Enter'||e.key===' '){ e.preventDefault(); korrOk() } return }
  if(spiel().offen&&gesperrt){ if(e.key==='Enter'||e.key===' '){ e.preventDefault(); frageOk() } else if(e.key==='Escape'||e.key==='k'||e.key==='K') frageKorr(); return }
  if(e.key==='Enter'||e.key===' '){ e.preventDefault(); if(gesperrt) ergebnisFertig(); else weiterKnopf() } else if(e.key==='Backspace'){ e.preventDefault(); zurueck() } else if(e.key==='m'||e.key==='M'){ dart({n:0,m:0}) } });

// ---------- Settings ----------
const ERKL={ zusammen:Sprache.t('Checke eine Zufallszahl mit Double-Out aus. Alle spielen dieselbe Zahl, wechseln sich nach jeder Aufnahme ab und haben zusammen standardmäßig 30 Darts. Nach jedem Check oder Fehlversuch kommt eine neue Zahl, bis die eingestellten Runden gespielt sind.'),
  gegen:Sprache.t('Checke eine Zufallszahl mit Double-Out aus. Alle spielen dieselbe Zahl und wechseln sich nach jeder Aufnahme ab. Jeder hat dafür seine eigenen Darts, standardmäßig 30. Wer zuerst checkt, gewinnt die Zahl wie ein Leg und bekommt einen Punkt. Dann kommt für alle eine neue Zahl. Checkt keiner, bevor alle Darts verbraucht sind, kommt die neue Zahl ohne Punkt. Nach den eingestellten Runden gewinnt, wer die meisten Checks hat, bei Gleichstand mit weniger Darts. Bots spielen mit.') };
const ichAus=new Set();   // own player taken out of this game: in memory only, back after reloading
// ZUSAMMEN/GEGENEINANDER exist only with at least two fellow players, humans and bots together: alone ZUSAMMEN applies (single game without a winner and without a minimum), the choice returns with the second player
let MODUS_MEHR=null;
function erklText(){ const t=ERKL[E().modus]; return D.mit.length+BOTS.length<2?t.replace(Sprache.t('Alle spielen dieselbe Zahl, wechseln sich nach jeder Aufnahme ab und haben zusammen standardmäßig 30 Darts.'),Sprache.t('Du hast standardmäßig 30 Darts.')):t }   // alone there is no alternating and no winner
function modusAnzahl(){ const n=D.mit.length+BOTS.length;
  if(n<2){ if(E().modus!=='zusammen'){ MODUS_MEHR=E().modus; E().modus='zusammen' } } else if(MODUS_MEHR){ E().modus=MODUS_MEHR; MODUS_MEHR=null }
  const m=$('sModus'); if(m&&m.parentElement) m.parentElement.hidden=n<2 }
{ const speichernAlt=einstSpeichern; einstSpeichern=function(){ const m=E().modus; if(MODUS_MEHR) E().modus=MODUS_MEHR; try{ speichernAlt.apply(this,arguments) } finally{ E().modus=m } } }   // the choice for several players stays saved, even if only one is playing right now
function setupZeigen(){ modusAnzahl(); const schonOffen=$('setup').classList.contains('an'), gegen=E().modus==='gegen'; botNamen();
  $('sListe').innerHTML=D.profile.map((x,i)=>{ const eigen=typeof Konto!=='undefined'&&Konto.istEigen&&Konto.istEigen(x.name), fest=eigen||typeof Konto!=='undefined'&&!!Konto.kontoFuer&&!!Konto.kontoFuer(x.name);
    if(ichAus.has(i)||!D.mit.includes(i)&&!eigen) return '';  // only those who play along (the own player stays to be brought back); earlier players no longer appear as suggestions in between
    const mit=D.mit.includes(i), nr=mit?D.mit.indexOf(i)+1:'';
    return `<div class="sp-zeile${mit?' mit':''}" data-i="${i}">
      ${mit?`<span class="mitknopf">${nr}</span>`:`<button class="mitknopf" data-mit="${i}" aria-label="Mitspielen lassen">+</button>`}
      <input class="sp-name${fest?' eigen':''}" data-name="${i}" value="${esc(x.name)}" maxlength="24" autocomplete="off" spellcheck="false"${fest?' readonly aria-label="Name aus dem Konto" title="Name aus dem Konto, nicht änderbar"':' aria-label="Name"'}>
      <div class="sp-high"><small>${Sprache.t('BESTE QUOTE')}</small><b>${x.bestQ||0} %</b></div>
      <div class="sp-high"><small>BESTE SERIE</small><b>${x.bestSerie||0}</b></div>
      <span></span><button class="bot-weg" type="button" data-ichweg="${i}" aria-label="${Sprache.t('Aus diesem Spiel nehmen')}">×</button>
    </div>` }).join('')
    +(gegen?BOTS.map((b,j)=>`<div class="sp-zeile mit bot">
      <span class="mitknopf">${D.mit.length+j+1}</span>
      <div class="bot-name" data-t-aus>${esc(b.name)}</div>
      <div class="sp-cp"><small>${Sprache.t('STÄRKE')}</small><button data-bot="${j}" data-d="-10" aria-label="${Sprache.t('Bot schwächer')}">−</button><b>${b.stufe}+</b><button data-bot="${j}" data-d="10" aria-label="${Sprache.t('Bot stärker')}">+</button></div>
      <button class="bot-weg" data-botweg="${j}" aria-label="Bot entfernen">×</button>
    </div>`).join(''):'');
  document.querySelectorAll('#sModus button').forEach(b=>b.classList.toggle('an',b.dataset.v===E().modus));
  document.querySelectorAll('#sDarts button').forEach(b=>b.classList.toggle('an',+b.dataset.v===+E().darts));
  document.querySelectorAll('#sRunden button').forEach(b=>b.classList.toggle('an',+b.dataset.v===+E().runden));
  $('sVon').value=E().von; $('sBis').value=E().bis; $('sNurCheck').setAttribute('aria-checked',+E().nurCheck?'true':'false');
  $('sErkl').textContent=erklText();
  const n=teilnehmer(), ziele=zielListe().length;
  const hinweis=!ziele?Sprache.t('KEINE CHECKBARE ZAHL IM BEREICH'):n>8?Sprache.t('HÖCHSTENS 8 SPIELER'):gegen&&n<2?Sprache.t('MINDESTENS 2 SPIELER ODER BOTS'):n<1?Sprache.t('MINDESTENS 1 SPIELER'):'';
  $('sHinweis').textContent=hinweis; $('sLos').disabled=!!hinweis; $('sBot').disabled=D.mit.length+BOTS.length>=8;
  const k=$('sKam'); k.setAttribute('aria-checked',kameraAktiv()?'true':'false'); k.disabled=boardDa===false;
  k.querySelector('span').textContent=boardDa===false?Sprache.t('ERKENNUNG LÄUFT NICHT, EINTRAGEN PER TIPPEN'):'KAMERA-ERKENNUNG AUF DIESEM PC';
  $('sCaller').setAttribute('aria-checked',+E().caller?'true':'false');
  $('sListe').classList.toggle('rein',!schonOffen);
  $('setup').classList.add('an') }
function einstWahl(sel,k,zahl){ document.querySelectorAll(sel+' button').forEach(b=>b.onclick=()=>{ E()[k]=zahl?+b.dataset.v:b.dataset.v; einstSpeichern(); setupZeigen() }) }
einstWahl('#sModus','modus',false); einstWahl('#sDarts','darts',true); einstWahl('#sRunden','runden',true);
function bereichSetzen(k,v){ v=Math.min(170,Math.max(2,Math.round(+v||0))); if(k==='von') E().von=Math.min(v,E().bis); else E().bis=Math.max(v,E().von); einstSpeichern(); setupZeigen() }
document.querySelectorAll('.bereich [data-b]').forEach(b=>b.onclick=()=>bereichSetzen(b.dataset.b,+E()[b.dataset.b]+(+b.dataset.d)));
$('sVon').onchange=e=>bereichSetzen('von',e.target.value); $('sBis').onchange=e=>bereichSetzen('bis',e.target.value);
$('sNurCheck').onclick=()=>{ E().nurCheck=+E().nurCheck?0:1; einstSpeichern(); setupZeigen() };
$('sListe').onclick=e=>{ const b=e.target.closest('button'); if(!b) return;
  if(b.dataset.ichweg!=null){ const i=+b.dataset.ichweg; D.mit=D.mit.filter(x=>x!==i); ichAus.add(i); speichern(); setupZeigen(); return }
  if(b.dataset.mit!=null){ const i=+b.dataset.mit; if(D.mit.includes(i)) D.mit=D.mit.filter(x=>x!==i); else if(teilnehmer()<8) D.mit=D.mit.concat(i); speichern(); setupZeigen() }
  else if(b.dataset.bot!=null){ const x=BOTS[+b.dataset.bot]; x.stufe=Math.min(120,Math.max(20,x.stufe+(+b.dataset.d))); setupZeigen() }
  else if(b.dataset.botweg!=null){ BOTS.splice(+b.dataset.botweg,1); setupZeigen() } };
$('sListe').oninput=e=>{ const i=e.target.dataset.name; if(i==null||e.target.readOnly) return; D.profile[+i].name=e.target.value.slice(0,24); speichern() };
$('sListe').addEventListener('focusout',e=>{ const i=e.target.dataset.name; if(i==null||e.target.readOnly) return; if(!e.target.value.trim()){ D.profile[+i].name='Spieler '+(+i+1); setupZeigen() } speichern() });
$('sListe').onkeydown=e=>{ if(e.key==='Enter'&&e.target.dataset.name!=null) e.target.blur() };
// New profile: without a name "Spieler n", with the name of the fellow players with an account (see assets/spieler-neu.js)
function profilNeu(name){ D.profile.push(neuesProfil(name||'Spieler '+(D.profile.length+1))); if(teilnehmer()<8) D.mit.push(D.profile.length-1); speichern(); setupZeigen();
  const f=document.querySelector(`[data-name="${D.profile.length-1}"]`); if(f){ f.focus(); f.select() } }
$('sNeu').onclick=()=>SpielerNeu.oeffnen({ ohneKonto:()=>profilNeu(), mitKonto:(n,k)=>profilNeu(Konto.gastProfil(n,k,D.profile.map(p=>p.name))) });
$('sBot').onclick=()=>{ if(D.mit.length+BOTS.length>=8) return; if(E().modus!=='gegen'){ E().modus='gegen'; einstSpeichern() } BOTS.push(neuerBot(50)); setupZeigen() };
$('sCaller').onclick=()=>{ E().caller=+E().caller?0:1; try{ localStorage.setItem('tj121.caller',E().caller) }catch(e){} audio(); setupZeigen(); sage('Game on!') };
$('sKam').onclick=()=>{ if(boardDa===false) return; E().kam=+E().kam===1?0:1; setupZeigen(); kameraStart() };
let spielLaeuft=false;
function setupZu(){ if(spielLaeuft&&!spielVorbei){ $('setup').classList.remove('an'); fensterZu() } else (window.verlassenFrei&&verlassenFrei(),location.href=AUSWAHL) }
$('setupZu').onclick=setupZu;
// Training data (assets/trainingsdaten.js): hooks are thin and must never disturb the game (try/catch). Players with an account and consent: images per recognised dart, upload at the end of the visit; bots never
const tdSpieler=p=>({ name:p.name, konto:p.bot||p.fern?null:Konto.kontoFuer(p.name), eigen:!!Konto.istEigen(p.name), bot:!!p.bot, fern:!!p.fern });
const tdKopie=f=>f?{ n:f.n, m:f.m, x:f.x, y:f.y }:null;
function tdWurf(n,f,vor){ try{ if(window.TD&&f&&sitzung().wuerfe.length>vor) TD.wurf(tdSpieler(P()),n,spiel().aufnahme.length-1,f) }catch(e){} }
function tdShortened(){ try{ if(window.TD) TD.shortened(tdSpieler(P()),spiel().aufnahme.length) }catch(e){} }
function tdEnde(p,aufnahme){ try{ if(window.TD&&p) TD.ende(tdSpieler(p),aufnahme.slice()) }catch(e){} }
function tdAnzeigen(){ try{ if(window.TD) TD.anzeigen() }catch(e){} }
function tdStart(){ try{ if(window.TD&&window.Konto) TD.start({ adresse, boardOk:()=>!!bmBasis&&boardDa!==false&&+E().kam===1, spieler:()=>spielLaeuft?runde.map(tdSpieler):[], anzeige:[$('kopfTd'),$('kopfTdTr')] }) }catch(e){} }
tdStart();
// Detection source (assets/erkennung.js): switch only between games or on loss, never in the middle of a visit; neu() reconnects after a switch between games
if(window.ERK) ERK.start({ zustand:()=>({ laeuft:spielLaeuft&&!(typeof spielVorbei!=='undefined'&&spielVorbei)&&!(typeof sieger!=='undefined'&&sieger), verbunden:!!bmBasis&&boardDa===true, wuerfe:kamWuerfe }),
  neu:()=>{ wsNr++; bmBasis=false; kamWuerfe=0; boardDa=null; kam('halb',Sprache.t('VERBINDET NEU ...')); kameraStart() } });
{ const kamOhneTd=kam, boardOhneTd=boardAnzeige; kam=function(){ kamOhneTd.apply(this,arguments); tdAnzeigen() }; boardAnzeige=function(){ boardOhneTd.apply(this,arguments); tdAnzeigen() } }   // Board status changes: re-evaluate the dot
$('sLos').onclick=()=>{ if($('sLos').disabled) return; const gegen=E().modus==='gegen'; botNamen();
  runde=D.mit.map(i=>D.profile[i]).concat(gegen?BOTS.slice():[]); runde.forEach(p=>{ if(!p.bot&&!p.name.trim()) p.name='Spieler' });
  spielLaeuft=true; spielVorbei=false; botHalt=false; PS.clear(); SITZ=neueSitzung(); korrAus(); alteTimerAus(); if(window.TD) TD.matchStart(); dranIdx=0; rundeStart=0; rundeNr=1; UNDO=[]; wartenAufZiehen=false; gameShotGesagt=false; G=null; rundeStarten(zufall());
  $('setup').classList.remove('an'); speichern(); einstSpeichern(); zeigen(); nameWechsel(); audio(); zielBand(G.ziel); spaeterTimer.push(setTimeout(ansage,1900)); botNaechste=Date.now()+botPause(2500) };

// ---------- Bots throw by themselves ----------
setInterval(()=>{ if(!spielLaeuft||spielVorbei||$('setup').classList.contains('an')||!$('stat').hidden||$('einst').classList.contains('an')||bmBelegt()||botHalt||korrOffen) return;   // only OK ends a correction: the bot waits for it
  const p=P(); if(!p||!p.bot||Date.now()<botNaechste) return; const s=spiel();
  if(s.offen){ frageOk(); botNaechste=Date.now()+botPause(1000); return }
  if(gesperrt){ ergebnisFertig(); return }
  if(s.aufnahme.length>=3||s.bust){ aufnahmeEnde(true); botNaechste=Date.now()+botPause(BOT_BAND_MS); return }
  const uebrig=Math.min(3-s.aufnahme.length,dartsMax()-s.benutzt), vs=vorschlag(s.rest,uebrig)||(s.rest<=170?vorschlag(s.rest,3):null);
  const z=vs?vs[0]:{n:20,m:3}, pt=botWurf(z,p.stufe), f=feldAusMm(pt.x,pt.y); f.x=pt.x; f.y=pt.y;
  botWirft=true; try{ dart(f) }finally{ botWirft=false } botNaechste=Date.now()+botPause(BOT_WURF_MS) },200);

// Preview for screenshots: ?demo=zusammen, gegen, ziel, setup, statistik. Saves nothing.
{ const demo=new URLSearchParams(location.search).get('demo');
  if(demo){ speichern=function(){}; einstSpeichern=function(){};
    D={ mit:[0,1], profile:[neuesProfil('Alex'),neuesProfil('Lena')] }; D.profile[0].bestQ=48; D.profile[0].bestSerie=4; D.profile[1].bestQ=41; D.profile[1].bestSerie=3;
    if(demo==='setup'){ E().modus='gegen'; D.mit=[0]; BOTS=[neuerBot(50),neuerBot(70)]; runde=[]; zeigen(); setupZeigen() }
    else { const gegen=demo!=='zusammen'; E().modus=gegen?'gegen':'zusammen'; if(gegen){ D.mit=[0,1]; BOTS=[neuerBot(60)] }
      runde=D.mit.map(i=>D.profile[i]).concat(gegen?BOTS:[]); botNamen(); spielLaeuft=true; rundeNr=4; SITZ=neueSitzung(); rundeStarten(97); const t=Date.now();
      const vl=[[61,true,6,0],[134,false,9,1],[88,true,4,2],[61,true,3,0],[134,true,8,1],[88,false,9,2]];
      vl.forEach(([z,ok,d,i])=>{ const p=runde[i%runde.length], y=pStat(p); y.vers++; y.darts+=d; if(ok){ y.checks++; y.dartsChecks+=d; y.serie++; y.besteSerie=Math.max(y.besteSerie,y.serie) } else y.serie=0;
        const st=sitzung(); st.versuche++; if(ok){ st.checks++; st.dartsChecks+=d } st.verlauf.unshift({z,ok,d,t,wer:p.name}) });
      sitzung().besteSerie=2;
      $('setup').classList.remove('an');
      if(demo==='ziel'){ zeigen(); zielBand(97) }
      else if(demo==='statistik'){ const st=sitzung(); st.start=Date.now()-31*60000;
        for(let i=0;i<150;i++){ const z=[[20,3],[20,1],[19,3],[19,1],[16,2],[8,2],[20,2],[25,1],[25,2],[5,1],[1,1],[0,0]][Math.floor(Math.random()*12)];
          const f={n:z[0],m:z[1]}; if(f.n===0) f.nah=[20,1,5,12][i%4]; const[x,y]=mmAusFeld(f); st.wuerfe.push({x,y,n:f.n,m:f.m,nah:f.nah||0,wer:runde[i%runde.length].name,rest:i%6===0?32:90,check:i%6===0&&f.n===16&&f.m===2}) }
        spielVorbei=true; zeigen(); statistikZeigen() }
      else { botNaechste=Date.now()+60000; dart({n:19,m:3}); dart({n:20,m:1}); neuerDart=1; zeigen() } } }
  else { runde=D.mit.map(i=>D.profile[i]); zeigen(); setupZeigen() } }
boardPruefen();

// ---------- Secure leaving: a logo click asks first, reload/close shows the browser prompt ----------
(function(){
  let frei=false;
  const aktiv=()=>{ const s=document.getElementById('setup'), st=document.getElementById('stat'); return !frei&&!!s&&!s.classList.contains('an')&&(!st||st.hidden) };
  window.addEventListener('beforeunload',e=>{ if(aktiv()){ e.preventDefault(); e.returnValue='' } });
  const dlg=document.createElement('div'); dlg.className='schleier'; dlg.id='verlDlg';
  dlg.innerHTML='<div class="dialog klein" role="dialog" aria-labelledby="verlTitel"><div class="titel kurz"><h2 id="verlTitel">'+Sprache.t('<span>Spiel wirklich</span> verlassen?')+'</h2></div>'+
    '<div class="inhalt"><p class="v-text">'+Sprache.t('Das laufende Spiel wird beendet. Checkpoint und Highscore bleiben gespeichert, der Spielstand dieser Runde geht verloren.')+'</p>'+
    '<div class="v-knoepfe"><button type="button" id="verlNein">WEITERSPIELEN</button><button type="button" class="rot" id="verlJa">'+Sprache.t('VERLASSEN')+'</button></div></div></div>';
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
  if(weg){ const pruef=()=>{ weg.classList.toggle('leer',!co.querySelector('span')||!!co.querySelector('em.naechste')) };
    new MutationObserver(pruef).observe(co,{childList:true,subtree:true,characterData:true}); pruef() } }

// Score band with KORRIGIEREN and OK: correct even for normal visits while the darts are in the board
{ const orig=meldung;
  meldung=function(art,titel,text,ms){ orig.apply(this,arguments);
    if((art==='aufn'||art==='maxi')&&ms===0){ const b=document.getElementById('ergBand'); if(!b||b.querySelector('.aufn-frage')) return;
      b.insertAdjacentHTML('beforeend','<div class="frage aufn-frage"><button type="button" class="a-korr">'+Sprache.t('KORRIGIEREN')+'</button><button type="button" class="ja a-ok">OK</button></div>');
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

// Darts per target as a slider 3 to 30 in steps of three (instead of fixed buttons)
{ const R=[['sDartsR','sDartsW','darts'],['sDartsHochR','sDartsHochW','dartsHoch']].map(([r,w,k])=>[document.getElementById(r),document.getElementById(w),k]).filter(x=>x[0]);
  const bis=document.getElementById('sDartsBis'), bisKnopf=bis&&bis.querySelector('button');
  const merken=()=>{ try{ if(typeof einstSpeichern==='function') einstSpeichern() }catch(e){} };
  const sync=()=>{ R.forEach(([r,w,k])=>{ const v=+E()[k], aus=k==='darts'&&!!bis&&!(v>0), z=v>0?v:(+r.value||9);
      r.value=z; r.style.setProperty('--wert',((z-3)/27*100)+'%'); w.textContent=z; r.closest('.regler').classList.toggle('aus',aus) });
    if(bisKnopf) bisKnopf.classList.toggle('an',!(+E().darts>0)) };
  R.forEach(([r,w,k])=>{ r.addEventListener('input',()=>{ E()[k]=+r.value; sync() }); r.addEventListener('change',()=>{ E()[k]=+r.value; merken(); setupZeigen() }) });
  if(bisKnopf) bisKnopf.onclick=()=>{ E().darts=+E().darts>0?0:(+R[0][0].value||9); merken(); setupZeigen() };
  const orig=setupZeigen; setupZeigen=function(){ const x=orig.apply(this,arguments); sync(); return x }; sync() }

// runden as a slider 5 to 50 in steps of 5 (button ENDLOS = 0)
{ const r=document.getElementById('sRundenR'), w=document.getElementById('sRundenW'), x=document.getElementById('sRundenX'), xk=x&&x.querySelector('button');
  const merken=()=>{ try{ if(typeof einstSpeichern==='function') einstSpeichern(); else if(typeof einstMerken==='function') einstMerken() }catch(e){} };
  const sync=()=>{ const v=+E().runden, aus=!!xk&&String(E().runden)==='0', z=aus?(+r.value||5):v;
    r.value=z; r.style.setProperty('--wert',((z-5)/(50-5)*100)+'%'); w.textContent=z; r.closest('.regler').classList.toggle('aus',aus); if(xk) xk.classList.toggle('an',aus) };
  r.addEventListener('input',()=>{ E().runden=+r.value; sync() }); r.addEventListener('change',()=>{ E().runden=+r.value; merken(); setupZeigen() });
  if(xk) xk.onclick=()=>{ E().runden=String(E().runden)==='0'?(+r.value||5):+'0'; merken(); setupZeigen() };
  const orig=setupZeigen; setupZeigen=function(){ const y=orig.apply(this,arguments); sync(); return y }; sync() }
// ---------- Account: remember last settings, report game to the profile ----------
(()=>{ if(!window.Konto) return;
  Konto.einstellungenAnbinden('random',EINST,()=>{ modusStandard(); if($('setup')&&$('setup').classList.contains('an')) setupZeigen() },undefined,einstPruefen); modusStandard();
  // Link to the profile in the settings (with a server only)
  if(Konto.aktiv&&$('eRaus')&&!$('eProfil')){ const ab=document.createElement('div'); ab.className='abschnitt';
    ab.innerHTML='<div class="lbl">KONTO</div><div class="aktionen"><a id="eProfil" href="/profil"><svg class="ico" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg><span>MEIN PROFIL</span><small>STATISTIK UND VERLAUF</small></a></div>';
    $('eRaus').parentNode.insertBefore(ab,$('eRaus'));
    $('eProfil').onclick=e=>{ e.preventDefault(); einstZu(); const geh=()=>{ window.verlassenFrei&&verlassenFrei(); location.href='/profil' };
      if($('setup')&&$('setup').classList.contains('an')||!window.verlassenFrage) geh(); else verlassenFrage(geh) } }
  const zielVon=w=>w&&w.rest!=null&&w.ia!=null?Konto.doppelZiel(vorschlag(w.rest,3-w.ia)):null;
  Konto.statDoppelAbstand(wer=>sitzung().wuerfe.filter(w=>!wer||w.wer===wer).map(w=>Object.assign({},w,{ziel:zielVon(w)})));
  const melden=entschieden=>{ try{
    const st=sitzung(), team=runde.length?runde:[P()];
    Konto.melde({ spiel:'random', modus:`${E().von} BIS ${E().bis}  ${String(E().modus).toUpperCase()}`, einstellungen:EINST, start:st.start, schluessel:st.start, runde:team, entschieden, wuerfe:st.wuerfe, aufnahmen:'ia', ziel:zielVon,
      ergebnis:(p,i,ws,fort)=>{ const y=pStat(p); return fort?{}:{ versuche:y.vers, checks:y.checks, darts_checks:y.dartsChecks } } });
    }catch(e){} };
  // while a question waits for OK the statistics only owe the report: the answer may end the game
  const konto=Konto.siegMeldung('random',()=>!!spiel().offen,melden);
  const alt=statistikZeigen; statistikZeigen=function(){ try{ konto.statistik() }catch(e){} return alt.apply(this,arguments) };
  { const alt=ergebnis; ergebnis=function(){ const r=alt.apply(this,arguments); if(spielVorbei) try{ konto.entschieden() }catch(e){} return r } }   // the decision reports the game
  { const alt=$('sLos').onclick; $('sLos').onclick=function(){ try{ konto.nachholen() }catch(e){} return alt.apply(this,arguments) } }
})();

// ---------- Running game survives a reload (assets/spielstand.js) ----------
// Saved after every scored throw, after UNDO, at the end of each turn, after a correction and at each round end.
// Deleted at game end, on a fresh start and when the user leaves the game. A stored state whose settings
// or players changed is discarded. Demo previews store nothing.
(() => { if(!window.GameSave||new URLSearchParams(location.search).get('demo')) return;
  const PAGE='random';
  // Bots live in the state, not in the settings: they are rebuilt from it, humans must still be selected
  // FP_KEYS: settings this page itself persists (a change means the stored game is stale). GAME_KEYS: settings the stored game was played with, put back by restore()
  const FP_KEYS=['von','bis','nurCheck','darts','runden'], GAME_KEYS=['von','bis','nurCheck','darts','runden','modus'];
  const fingerprint=()=>JSON.stringify({ e:FP_KEYS.map(k=>[k,E()[k]]), p:D.mit.map(i=>D.profile[i].name) });
  const running=()=>spielLaeuft&&!spielVorbei&&!gesperrt&&!korrOffen;
  const over=()=>spielVorbei;
  const state=()=>({ e:GameSave.pick(E(),GAME_KEYS), bots:BOTS.map(b=>({bot:true,stufe:b.stufe,name:b.name})), dran:dranIdx, rn:rundeNr, rs:rundeStart,
    g:G, gr:GR, ps:runde.map(p=>pStat(p)), sitz:sitzung(), undo:UNDO.slice(-4), halt:!!botHalt&&!!P()&&!!P().bot, botRest:(P()&&P().bot&&!botHalt)?Math.max(0,botNaechste-Date.now()):0 });
  const remove=()=>GameSave.clear(PAGE);
  const save=GameSave.saver(PAGE,fingerprint,running,state,over);
  const SHAPE={ e:'o', bots:'a', dran:'n', rn:'n', rs:'n?', g:'o?', gr:'a?', ps:'a', sitz:'o', undo:'a?', halt:'b?', botRest:'n?' };
  function restore(z){
    { const e=GameSave.pick(z.e,GAME_KEYS); if(e.modus==='zusammen'&&E().modus!=='zusammen'&&typeof MODUS_MEHR!=='undefined') MODUS_MEHR=E().modus; Object.assign(E(),e) }   // a single human forces ZUSAMMEN, the choice for several players stays remembered
    BOTS=(z.bots||[]).map(b=>({bot:true,stufe:+b.stufe||50,name:b.name})); botNamen();
    const gegen=E().modus==='gegen';
    runde=D.mit.map(i=>D.profile[i]).concat(gegen?BOTS.slice():[]);
    runde.forEach(p=>{ if(!p.bot&&!p.name.trim()) p.name='Spieler' });
    (z.ps||[]).forEach((p,i)=>{ if(runde[i]) PS.set(runde[i],p) });
    SITZ=z.sitz; GR=z.gr||null; G=GR?GR[z.dran||0]:z.g; dranIdx=z.dran||0; rundeNr=z.rn||1; rundeStart=z.rs||0; UNDO=z.undo||[];
    spielLaeuft=true; spielVorbei=false; gesperrt=false; wartenAufZiehen=false; korrAus(); meldungWeg(); alteTimerAus(); if(window.TD) TD.matchStart();
    if(P()&&P().bot){ if(z.halt) botAnhalten(); else botNaechste=Date.now()+Math.max(0,z.botRest||0) }
    $('setup').classList.remove('an'); $('stat').hidden=true; document.documentElement.classList.remove('vorstart');
    if(!runde[dranIdx]) throw new Error('stored game has no player to throw');
    speichern(); einstSpeichern(); audio(); zeigen(); if(spiel().offen) frageErneut(); else frageNachholen(true) }
  { const alt=dart; dart=function(){ const r=alt.apply(this,arguments); save(); return r } }
  { const alt=zurueck; zurueck=function(){ const r=alt.apply(this,arguments); save(); return r } }
  { const alt=aufnahmeEnde; aufnahmeEnde=function(){ const r=alt.apply(this,arguments); save(); return r } }
  { const alt=ergebnis; ergebnis=function(){ const r=alt.apply(this,arguments); save(); return r } }
  { const alt=korrigieren; korrigieren=function(){ const r=alt.apply(this,arguments); save(); return r } }
  { const alt=korrOk; korrOk=function(){ const r=alt.apply(this,arguments); save(); return r } }
  { const alt=$('sLos').onclick; $('sLos').onclick=function(){ remove(); const r=alt.apply(this,arguments); save(); return r } }
  { const alt=spielEnde; spielEnde=function(){ remove(); return alt.apply(this,arguments) } }
  { const alt=$('stNeu').onclick; $('stNeu').onclick=function(){ remove(); return alt&&alt.apply(this,arguments) } }
  GameSave.clearOnLeave(PAGE);
  const tiles=z=>[['ZIEL',(z.gr?z.gr[z.dran]:z.g).ziel],['RUNDE',z.rn],['CHECKS',z.ps[z.dran].checks]];
  GameSave.resume(PAGE,fingerprint,SHAPE,{ restore, tiles });
})();
