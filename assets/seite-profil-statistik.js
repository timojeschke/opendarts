// SPDX-License-Identifier: AGPL-3.0-or-later
"use strict";
/* Profile page, statistics tab: one game mode and one period decide the figures, the heatmap and the lists. */
// Mode: 'x01:<start score>' (API: startwert), a game key (API: spiel) or '' for all games
const CHIPS=['x01:501','x01:301','cricket','121','random'];
const WEITERE=['x01:170','x01:701','x01:1001',...Object.keys(SPIELE).filter(k=>!['x01',...CHIPS].includes(k)),''];
const ZEITRAEUME=[['heute',Sprache.t('Heute')],['7',Sprache.t('7 Tage')],['30',Sprache.t('30 Tage')],['365',Sprache.t('Jahr')],['alles',Sprache.t('Alles')],['bereich',Sprache.t('Zeitraum wählen')]];
const AUSWAHL_KEY='tjkonto.statwahl';   // not the key of the old filter: an old "all games" choice must not override 501
let modus=CHIPS[0], zeitraum='30', seite=0, ladeNr=0;
const spielKey=m=>m.startsWith('x01:')?'x01':m;
// A figure is shown only for games in which it means something: finish and visit classes need a countdown, marks need cricket
const COUNTDOWN=['x01','121','61','random','leiter170'];
const DOPPEL_SPIELE=[...COUNTDOWN,'bobs27','doppelrunde'];
function modusName(m){ return m.startsWith('x01:')?m.slice(4):m===''?Sprache.t('Alle Spiele'):m==='121'?'121':m==='random'?Sprache.t('Random'):spielName(m) }
const spielLink=m=>'/'+spielKey(m);

// ---------- Period ----------
// Calendar day of the device, as YYYY-MM-DD
function lokalerTag(d){ return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}` }
function grenzen(){ const jetzt=new Date();
  if(zeitraum==='alles') return {};
  if(zeitraum==='heute') return { von:lokalerTag(jetzt), bis:lokalerTag(jetzt) };
  if(zeitraum==='bereich') return { von:$('dVon').value||undefined, bis:$('dBis').value||undefined };
  const v=new Date(jetzt); v.setDate(v.getDate()-(+zeitraum-1)); return { von:lokalerTag(v), bis:lokalerTag(jetzt) } }
function param(extra){ const wahl=modus.startsWith('x01:')?{startwert:modus.slice(4)}:{spiel:modus||undefined};
  return Object.assign(wahl, grenzen(), extra||{}) }
function merken(){ try{ localStorage.setItem(AUSWAHL_KEY,JSON.stringify({modus,zeitraum,von:$('dVon').value,bis:$('dBis').value})) }catch(e){} }
function erinnern(){ try{ const f=JSON.parse(localStorage.getItem(AUSWAHL_KEY)||'null'); if(!f) return;
  if(CHIPS.includes(f.modus)||WEITERE.includes(f.modus)) modus=f.modus;
  if(ZEITRAEUME.some(z=>z[0]===f.zeitraum)) zeitraum=f.zeitraum;
  $('dVon').value=f.von||''; $('dBis').value=f.bis||'' }catch(e){} }

// ---------- Choice of mode and period ----------
function wahlZeigen(){ const weitere=!CHIPS.includes(modus), w=$('mWeitere');
  document.querySelectorAll('#chips button[data-m]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.m===modus)));
  w.classList.toggle('an',weitere); w.textContent=(weitere?modusName(modus):Sprache.t('Weitere'))+' ▾';
  $('mZeit').textContent=ZEITRAEUME.find(z=>z[0]===zeitraum)[1]+' ▾'; $('bereich').hidden=zeitraum!=='bereich'; chipZeigen() }
// Phone: the row of chips scrolls sideways; keep the chosen chip 16 px inside its edges, also after its label has grown
function chipZeigen(){ const zeile=$('chips'), chip=zeile.querySelector('.an,[aria-pressed="true"]'); if(!chip) return;
  const c=chip.getBoundingClientRect(), z=zeile.getBoundingClientRect();
  if(c.right>z.right-16) zeile.scrollLeft+=c.right-z.right+16; else if(c.left<z.left+16) zeile.scrollLeft-=z.left+16-c.left }
function modusWaehlen(m){ modus=m; wahlZeigen(); merken(); laden() }
function zeitraumWaehlen(z){ zeitraum=z;
  if(z==='bereich'&&!$('dVon').value){ const g=new Date(); $('dBis').value=lokalerTag(g); g.setDate(g.getDate()-29); $('dVon').value=lokalerTag(g) }
  wahlZeigen(); merken(); laden() }
// Small menu below a button; the panel lives outside the scrolling chip row so it is never clipped
function menue(knopf,tafel,eintraege,wert,waehlen){
  const zu=fokus=>{ tafel.hidden=true; knopf.setAttribute('aria-expanded','false'); if(fokus) knopf.focus() };
  knopf.onclick=()=>{ if(!tafel.hidden){ zu(); return }
    tafel.textContent=''; eintraege().forEach(([k,l])=>{ const b=ael('button',null,l); b.type='button'; b.setAttribute('role','menuitemradio'); b.setAttribute('aria-checked',String(k===wert())); b.onclick=()=>{ zu(true); waehlen(k) }; tafel.appendChild(b) });
    tafel.hidden=false; knopf.setAttribute('aria-expanded','true'); (tafel.querySelector('[aria-checked="true"]')||tafel.firstChild).focus() };
  tafel.addEventListener('keydown',e=>{ const l=[...tafel.children], i=l.indexOf(document.activeElement);
    const ziel={ArrowDown:l[(i+1)%l.length],ArrowUp:l[(i-1+l.length)%l.length],Home:l[0],End:l[l.length-1]}[e.key];
    if(ziel){ e.preventDefault(); ziel.focus() } else if(e.key==='Tab') zu() });
  // On the document: a click on the panel's own edge takes the focus away from it
  document.addEventListener('keydown',e=>{ if(e.key==='Escape'&&!tafel.hidden){ e.preventDefault(); zu(true) } });
  document.addEventListener('click',e=>{ if(!tafel.hidden&&!tafel.contains(e.target)&&!knopf.contains(e.target)) zu() }) }
function wahlVerdrahten(){
  document.getElementById('chips').addEventListener('click',e=>{ const b=e.target.closest('button[data-m]'); if(b) modusWaehlen(b.dataset.m) });
  menue($('mWeitere'),$('listeWeitere'),()=>WEITERE.map(m=>[m,modusName(m)]),()=>modus,modusWaehlen);
  menue($('mZeit'),$('listeZeit'),()=>ZEITRAEUME,()=>zeitraum,zeitraumWaehlen);
  $('dVon').onchange=$('dBis').onchange=()=>{ merken(); laden() } }

// ---------- Figure cards ----------
// Visit classes of the chosen countdown game, for "all games" the sum over all of them; null for any other game
function aufnahmenCountdown(s){ const k=spielKey(modus), spiele=k?COUNTDOWN.filter(x=>x===k):COUNTDOWN; if(!spiele.length) return null;
  return spiele.map(x=>((s.je_spiel||{})[x]||{}).aufnahmen).filter(Boolean).reduce((sum,a)=>({ anzahl:sum.anzahl+(a.anzahl||0),
    hoechste:a.hoechste==null?sum.hoechste:Math.max(a.hoechste,sum.hoechste||0),
    baender:Object.entries(a.baender||{}).reduce((b,[l,n])=>({ ...b,[l]:(b[l]||0)+n }),sum.baender) }),{ anzahl:0, hoechste:null, baender:{} }) }
// Candidates in the order of their weight for the mode; the first three plus the number of games are shown, never an empty value
function kartenWerte(s){ const g=s.gesamt||{}, k=spielKey(modus), v=(s.je_spiel||{})[k||'x01']||{}, w=v.werte||{}, su=v.summen||{}, m=v.maxima||{};
  const auf=aufnahmenCountdown(s)||{}, countdown=!k||COUNTDOWN.includes(k), mitDoppel=!k||DOPPEL_SPIELE.includes(k);
  const ab=(k?v.doppel_abstand:g.doppel_abstand)||{}, d=(mitDoppel&&(k?{treffer:su.doppel_treffer,darts:su.doppel_darts}:g.doppel))||{};
  const spiele=g.spiele||0, darts=g.darts||0, prozent=x=>Math.round(x)+' %', liste=[];
  const dazu=(icon,titel,wert,klein)=>liste.push({icon,titel,wert,klein});
  if(w.mpr!=null&&k==='cricket') dazu('chart',Sprache.t('MPR'),komma(w.mpr,2),Sprache.t('{m} Marks in {r} Runden',{m:su.marks,r:su.runden}));
  if(w.average!=null&&(k==='x01'||!k)) dazu('chart',k?Sprache.t('AVERAGE'):Sprache.t('AVERAGE X01'),komma(w.average),w.first9!=null?Sprache.t('First 9: {w}',{w:komma(w.first9)}):Sprache.t('Punkte je Aufnahme'));
  if(w.checkquote!=null) dazu('ziel',Sprache.t('CHECK-QUOTE'),prozent(w.checkquote),Sprache.t('{t} Treffer, {v} Versuche',{t:su.checks||0,v:su.versuche}));
  if(d.darts) dazu('ziel',Sprache.t('DOPPEL'),prozent((d.treffer||0)/d.darts*100),ab.inkl_cm!=null?Sprache.t('Ø {n} mm daneben',{n:Math.round(ab.inkl_cm*10)}):Sprache.t('{t} von {d} Darts',{t:d.treffer||0,d:d.darts}));
  if(w.darts_pro_check!=null) dazu('ziel',Sprache.t('DARTS PRO CHECK'),komma(w.darts_pro_check),Sprache.t('im Schnitt'));
  if(countdown&&m.hoechstes_finish) dazu('stern',Sprache.t('BESTES FINISH'),m.hoechstes_finish,auf.hoechste!=null?Sprache.t('Höchste Aufnahme {n}',{n:auf.hoechste}):Sprache.t('in einem Spiel'));
  if(w.score_schnitt!=null) dazu('chart',Sprache.t('SCORE IM SCHNITT'),komma(w.score_schnitt,0),Sprache.t('je Spiel'));
  if(m.high) dazu('stern',Sprache.t('HIGHSCORE'),m.high,Sprache.t('in einem Spiel'));
  if(m.cp) dazu('stern',Sprache.t('CHECKPOINT'),m.cp,Sprache.t('am weitesten'));
  if(m.score) dazu('stern',Sprache.t('BESTER SCORE'),m.score,Sprache.t('in einem Spiel'));
  if(!(countdown&&m.hoechstes_finish)&&auf.hoechste!=null) dazu('stern',Sprache.t('HÖCHSTE AUFNAHME'),auf.hoechste,Sprache.t('{n} Aufnahmen',{n:auf.anzahl}));
  if(darts) dazu('ziel',Sprache.t('DARTS'),Sprache.zahl(darts),Sprache.t('Ø {n} je Spiel',{n:komma(darts/spiele,0)}));
  return liste.slice(0,3).concat({icon:'play',titel:Sprache.t('SPIELE'),wert:spiele,klein:Sprache.t('{n} Siege',{n:g.siege||0}),klasse:'gruen'}) }
function zahlenZeigen(s){ const box=$('zahlen'); box.textContent='';
  kartenWerte(s).forEach(k=>{ const d=ael('div','zahlkarte'), h=ael('h2'); h.append(symbol(k.icon),ael('span',null,k.titel)); d.append(h,ael('b',null,k.wert),ael('small',k.klasse,k.klein)); box.appendChild(d) }) }

// ---------- Fields, bands, per game ----------
function felderZeigen(fe){ const e=Object.entries(fe||{}).sort((a,b)=>b[1]-a[1]).slice(0,7), max=e.length?e[0][1]:1, sum=Object.values(fe||{}).reduce((a,b)=>a+b,0)||1;
  const box=$('felder'); box.textContent='';
  if(!e.length){ box.appendChild(ael('li','keine',Sprache.t('Noch keine Würfe.'))); return }
  e.forEach(([f,n])=>{ const li=ael('li'), bahn=ael('span','bahn'), i=ael('i'); i.style.width=Math.max(2,n/max*100)+'%'; bahn.appendChild(i);
    li.append(ael('span',null,f),bahn,ael('b',null,Math.round(n/sum*100)+' %')); box.appendChild(li) }) }
function baenderZeigen(a){ $('abAuf').hidden=!a; if(!a) return;
  const b=a.baender||{}, L=Konto.BAENDER.map(x=>x[0]);
  const box=$('baender'); box.textContent='';
  L.forEach(l=>{ const d=ael('div',l==='170+'&&b[l]?'max':''); d.append(ael('small',null,l),ael('b',null,b[l]||0)); box.appendChild(d) });
  $('aufnInfo').textContent=a.anzahl?Sprache.t('{n} AUFNAHMEN GEZÄHLT  ·  HÖCHSTE {max}  ·  BUSTS ZÄHLEN NICHT',{n:a.anzahl,max:a.hoechste||0}):Sprache.t('Noch keine Aufnahmen in diesem Zeitraum.') }
// Fixed columns, one row per game; a value never wraps, on the phone every row becomes a card
function jeWerte(s,v){ const w=v.werte||{}, m=v.maxima||{};
  const schnitt=s==='x01'&&w.average!=null?'Ø '+komma(w.average):s==='cricket'&&w.mpr!=null?komma(w.mpr,2)+' '+Sprache.t('MPR'):w.checkquote!=null?Math.round(w.checkquote)+' % '+Sprache.t('CHECK'):w.score_schnitt!=null?'Ø '+komma(w.score_schnitt,0):'–';
  const best=COUNTDOWN.includes(s)&&m.hoechstes_finish?Sprache.t('FINISH')+' '+m.hoechstes_finish:m.high?Sprache.t('HIGHSCORE')+' '+m.high:m.cp?Sprache.t('CHECKPOINT')+' '+m.cp:m.score?Sprache.t('SCORE')+' '+m.score:'–';
  return [v.spiele||0,v.siege||0,schnitt,w.first9!=null&&s==='x01'?'Ø '+komma(w.first9):'–',DOPPEL_SPIELE.includes(s)&&w.doppelquote!=null?Math.round(w.doppelquote)+' %':'–',best] }
function jeZeigen(je){ const box=$('je'), koepfe=[Sprache.t('SPIELE'),Sprache.t('SIEGE'),Sprache.t('SCHNITT'),Sprache.t('FIRST 9'),Sprache.t('DOPPEL'),Sprache.t('BESTWERT')];
  const t=ael('table','je-tafel'), kopf=ael('tr'); [Sprache.t('SPIEL'),...koepfe].forEach(x=>{ const th=ael('th',null,x); th.scope='col'; kopf.appendChild(th) });
  const oben=ael('thead'); oben.appendChild(kopf); const unten=ael('tbody');
  Object.entries(je||{}).sort((a,b)=>(b[1].spiele||0)-(a[1].spiele||0)).forEach(([s,v])=>{ const tr=ael('tr'), th=ael('th',null,spielName(s)); th.scope='row'; tr.appendChild(th);
    jeWerte(s,v).forEach((x,i)=>{ const td=ael('td',x==='–'?'ohne':null,x); td.dataset.l=koepfe[i]; tr.appendChild(td) }); unten.appendChild(tr) });
  t.append(oben,unten); box.textContent=''; box.appendChild(t) }
function kurveZeigen(tage,mitSchnitt){ const box=$('kurve'), achse=$('achse'); box.textContent=''; achse.textContent='';
  const t=(tage||[]).slice().sort((a,b)=>a.tag<b.tag?-1:1); const mitAvg=mitSchnitt&&t.some(x=>x.average!=null);
  $('kurveTitel').textContent=mitAvg?Sprache.t('AVERAGE IM VERLAUF'):Sprache.t('SPIELE PRO TAG');
  if(!t.length){ box.textContent=''; box.appendChild(ael('div','leer',Sprache.t('Noch keine Daten in diesem Zeitraum.'))); return }
  const pkt=t.map(x=>({tag:x.tag,v:mitAvg?x.average:x.spiele})).filter(x=>x.v!=null);
  const NS='http://www.w3.org/2000/svg', s=document.createElementNS(NS,'svg'); s.setAttribute('viewBox','0 0 1000 220'); s.setAttribute('preserveAspectRatio','none'); box.appendChild(s);
  const vs=pkt.map(p=>p.v), lo=mitAvg?Math.max(0,Math.min(...vs)-5):0, hi=Math.max(...vs)+(mitAvg?5:1), X=i=>pkt.length<2?500:10+i*(980/(pkt.length-1)), Y=v=>205-(v-lo)/((hi-lo)||1)*185;
  const mk=(n,a)=>{ const e=document.createElementNS(NS,n); for(const k in a) e.setAttribute(k,a[k]); s.appendChild(e); return e };
  [0,.5,1].forEach(f=>mk('line',{x1:0,x2:1000,y1:20+f*185,y2:20+f*185,stroke:'#262626','stroke-width':1,'vector-effect':'non-scaling-stroke'}));
  mk('polyline',{points:pkt.map((p,i)=>`${X(i)},${Y(p.v)}`).join(' '),fill:'none',stroke:'#fff','stroke-width':2.5,'vector-effect':'non-scaling-stroke','stroke-linejoin':'round'});
  // Points as HTML so they stay round
  pkt.forEach((p,i)=>{ const d=document.createElement('i'); d.title=`${p.tag}: ${mitAvg?'Ø '+komma(p.v):p.v}`;
    d.style.cssText=`position:absolute;left:${X(i)/10}%;top:${Y(p.v)/220*100}%;width:9px;height:9px;margin:-4.5px 0 0 -4.5px;border-radius:50%;background:${i===pkt.length-1?'var(--rot)':'#fff'}`; box.appendChild(d) });
  const f=d=>{ const [y,m,t]=d.split('-'); return Sprache.datum(new Date(+y,m-1,+t),{day:'2-digit',month:'2-digit'}) };
  achse.replaceChildren(ael('span',null,f(pkt[0].tag)),ael('span',null,mitAvg?'Ø '+komma(Math.min(...vs))+' – '+komma(Math.max(...vs)):''),ael('span',null,f(pkt[pkt.length-1].tag))) }
// ---------- Heatmap (same palette as the game statistics) ----------
const ORDER=[20,1,18,4,13,6,10,15,2,17,3,19,7,16,8,11,14,9,12,5], R={bi:6.35,bo:15.9,ti:99,to:107,di:162,do:170}, NS='http://www.w3.org/2000/svg';
function el(t,a,p){ const e=document.createElementNS(NS,t); for(const k in a) e.setAttribute(k,a[k]); p.appendChild(e); return e }
function pol(r,grad){ const a=(grad-90)*Math.PI/180; return [r*Math.cos(a),r*Math.sin(a)] }
function sektor(p,r1,r2,a1,a2,fill){ const[x1,y1]=pol(r2,a1),[x2,y2]=pol(r2,a2),[x3,y3]=pol(r1,a2),[x4,y4]=pol(r1,a1);
  return el('path',{d:`M${x1} ${y1}A${r2} ${r2} 0 0 1 ${x2} ${y2}L${x3} ${y3}A${r1} ${r1} 0 0 0 ${x4} ${y4}Z`,fill},p) }
function brett(){ const heat=$('heat'); heat.textContent=''; el('circle',{r:236,fill:'#0d0d0d'},heat); el('circle',{r:R.do,fill:'#161616'},heat);
  ORDER.forEach((n,i)=>{ const a1=i*18-9,a2=a1+18,d=i%2===0; [[R.bo,R.ti],[R.to,R.di]].forEach(([a,b])=>sektor(heat,a,b,a1,a2,d?'#17191d':'#222'));
    [[R.ti,R.to],[R.di,R.do]].forEach(([a,b])=>sektor(heat,a,b,a1,a2,d?'#262626':'#303030'));
    const[x,y]=pol(203,i*18); const t=el('text',{x,y:y+10,'text-anchor':'middle','font-size':28,'font-family':'Barlow Condensed, Arial Narrow, sans-serif',fill:'#9a9a9a'},heat); t.textContent=n });
  el('circle',{r:R.bo,fill:'#2a2a2a'},heat); el('circle',{r:R.bi,fill:'#3a3a3a'},heat);
  const dr=el('g',{stroke:'#555','stroke-width':.7,fill:'none'},heat); [R.bi,R.bo,R.ti,R.to,R.di,R.do].forEach(r=>el('circle',{r},dr));
  ORDER.forEach((n,i)=>{ const[x1,y1]=pol(R.bo,i*18-9),[x2,y2]=pol(R.do,i*18-9); el('line',{x1,y1,x2,y2},dr) }) }
// Throws without coordinates: centre of the field
function punkt(w){ let [x,y,n,m]=w; if(x!=null&&y!=null) return [x,y]; if(!n) return null;
  if(n===25) return m===2?[0,0]:[0,-11]; const i=ORDER.indexOf(n); if(i<0) return null; const r=m===3?103:m===2?166:135; return pol(r,i*18) }
function heatmap(w){ brett(); const c=$('heatC'), g=c.getContext('2d'); g.clearRect(0,0,480,480); if(!w.length) return;
  const roh=document.createElement('canvas'); roh.width=roh.height=480; const r=roh.getContext('2d');
  const st=Math.max(.04,Math.min(.32,9/Math.sqrt(w.length)));
  w.forEach(p=>{ const q=punkt(p); if(!q) return; const [x,y]=q, gr=r.createRadialGradient(x+240,y+240,0,x+240,y+240,20); gr.addColorStop(0,`rgba(0,0,0,${st})`); gr.addColorStop(1,'rgba(0,0,0,0)'); r.fillStyle=gr; r.fillRect(x+220,y+220,40,40) });
  const pal=document.createElement('canvas'); pal.width=256; pal.height=1; const pg=pal.getContext('2d'), lg=pg.createLinearGradient(0,0,256,0);
  [[0,'#1446ff'],[.22,'#00d0ff'],[.45,'#2bff6a'],[.65,'#ffe600'],[.82,'#ff7a00'],[1,'#ff1a1a']].forEach(([o,f])=>lg.addColorStop(o,f)); pg.fillStyle=lg; pg.fillRect(0,0,256,1);
  const P8=pg.getImageData(0,0,256,1).data, bild=r.getImageData(0,0,480,480), d=bild.data; let max=1;
  for(let i=3;i<d.length;i+=4) if(d[i]>max) max=d[i];
  for(let i=0;i<d.length;i+=4){ const a=d[i+3]; if(!a) continue; const k=Math.min(255,Math.round(a/max*255)), j=k*4; d[i]=P8[j]; d[i+1]=P8[j+1]; d[i+2]=P8[j+2]; d[i+3]=Math.min(235,40+k*1.1) }
  g.putImageData(bild,0,0) }

// ---------- Recent games ----------
const datum=t=>Sprache.datum(new Date(t),{day:'2-digit',month:'2-digit',year:'2-digit',hour:'2-digit',minute:'2-digit'});
function spieleZeigen(liste,anhaengen){ const box=$('spiele'); const ich=ICH.konto;
  if(!anhaengen) box.textContent='';
  liste.forEach(s=>{ const sp=s.spieler||[], meins=sp.find(p=>p.konto===ich), b=ael('button'); b.type='button'; b.dataset.id=s.id;
    const name=ael('span','sname'); name.appendChild(ael('span',null,spielName(s.spiel)));
    const wer=ael('span','wer',sp.map(p=>p.name+(p.bot?' ('+Sprache.t('BOT')+')':'')).join(' · ')); wer.setAttribute('data-t-aus','');
    if(s.modus) wer.append(' · ',ael('span','wmodus',String(s.modus).toUpperCase()));   // the mode wraps as a whole, never inside a value
    const mitte=ael('span'); mitte.append(name,wer);
    b.append(ael('span','zeit',datum(s.ende||s.start)),mitte,ael('span','sieg',meins&&meins.sieg?Sprache.t('SIEG'):'')); box.appendChild(b) });
  $('mehr').hidden=liste.length<20 }
// The page number moves only when the page has arrived; while this or a new choice loads, the button is locked
document.getElementById('mehr').onclick=async()=>{ const b=$('mehr'); if(b.disabled) return; const nr=ladeNr, naechste=seite+1; b.disabled=true;
  try{ const r=await Konto.spiele(param({limit:20,offset:naechste*20})); if(nr===ladeNr){ seite=naechste; spieleZeigen(r.spiele||[],true) } }catch(e){ /* the button stays for another try */ }
  if(nr===ladeNr) b.disabled=false };
document.getElementById('spiele').onclick=async e=>{ const b=e.target.closest('button[data-id]'); if(!b) return;
  $('spT').textContent=Sprache.t('Lädt ...'); $('spInhalt').textContent=''; offen('dlgSpiel');
  try{ const s=await Konto.spielDetail(b.dataset.id); detailZeigen(nurSinnvoll(s)) }catch(x){ $('spInhalt').textContent=''; $('spInhalt').appendChild(ael('div','leer',Sprache.t('Spiel konnte nicht geladen werden.'))) } };
const ERG_LABEL={ sieg:null, platz:Sprache.t('PLATZ'), darts:Sprache.t('DARTS'), punkte:Sprache.t('PUNKTE'), legs_gewonnen:Sprache.t('LEGS'), sets_gewonnen:Sprache.t('SETS'), hoechstes_finish:Sprache.t('BESTES FINISH'), versuche:Sprache.t('VERSUCHE'), checks:Sprache.t('CHECKS'),
  cp:Sprache.t('CHECKPOINT'), high:Sprache.t('HIGHSCORE'), marks:Sprache.t('MARKS'), score:Sprache.t('SCORE') };
// The detail window gets only what means something in this game (same rules as the figures)
function ergSinnvoll(spiel,[k,v]){
  if(k==='marks') return spiel==='cricket';
  if(k==='hoechstes_finish') return COUNTDOWN.includes(spiel)&&v>0;
  if(k==='score') return !COUNTDOWN.includes(spiel);
  return k!=='doppel_darts'||DOPPEL_SPIELE.includes(spiel) }
function nurSinnvoll(s){
  return { ...s, aufnahmen:COUNTDOWN.includes(s.spiel)?s.aufnahmen:[],
    spieler:(s.spieler||[]).map(p=>({ ...p, ergebnis:Object.fromEntries(Object.entries(p.ergebnis||{}).filter(e=>ergSinnvoll(s.spiel,e))) })) } }
// One entry per player: name with the marks BOT and SIEG, then the values and the visit bands
function detailSpieler(p,aufnahmen){ const e=p.ergebnis||{}, w=[];
  if(e.darts&&e.punkte!=null) w.push('Ø '+komma(e.punkte/e.darts*3));
  Object.entries(ERG_LABEL).forEach(([k,l])=>{ if(l&&e[k]!=null&&e[k]!=='') w.push(`${l} ${e[k]}`) });
  if(e.doppel_darts) w.push(Sprache.t('{t} VON {d} DARTS AUFS DOPPEL',{t:e.doppel_treffer||0,d:e.doppel_darts}));
  const ba=Konto.baender(aufnahmen).filter(x=>x[1]).map(([l,n])=>`${n}× ${l}`);
  const box=ael('div'), kopf=ael('b'), name=ael('span',null,p.name); name.setAttribute('data-t-aus',''); kopf.appendChild(name);
  const marke=(text,farbe)=>{ const m=ael('span',null,text); m.style.color=farbe; m.style.fontSize='.7em'; kopf.append(' ',m) };
  if(p.bot) marke(Sprache.t('BOT'),'var(--grau)');
  if(e.sieg) marke(Sprache.t('SIEG'),'var(--gruen-hell)');
  const werte=ael('div','werte',w.join('  ·  ')||'–'); if(ba.length) werte.append(ael('br'),ba.join('  ·  '));
  box.append(kopf,werte); return box }
function detailZeigen(s){ const titel=ael('span',null,spielName(s.spiel)); $('spT').textContent=''; $('spT').appendChild(titel);
  const auf=s.aufnahmen||[], inhalt=$('spInhalt'); inhalt.textContent='';
  const zeit=Sprache.t('{von} BIS {bis}',{von:datum(s.start),bis:datum(s.ende)})+(s.modus?'  ·  '+String(s.modus).toUpperCase():'')+'  ·  '+Sprache.einzahl((s.wuerfe||[]).length+' DARTS');
  const hinweis=ael('div','hinweis',zeit), teile=ael('div','detail-sp'); hinweis.style.paddingTop='0';
  (s.spieler||[]).forEach((p,i)=>teile.appendChild(detailSpieler(p,auf.filter(a=>a.spieler===i))));
  inhalt.appendChild(hinweis); inhalt.appendChild(teile);
  // Only in the own profile and only for games that others have written into the statistics (the server checks the same)
  if(!ICH.geraet&&s.gesendet_von!==ICH.konto&&s.gesendet_von!=='online'){ const b=ael('button','knopf klein',Sprache.t('AUS MEINER STATISTIK ENTFERNEN')); b.type='button'; b.id='bEntf'; b.dataset.id=s.id; b.style.marginTop='20px'; inhalt.appendChild(b) } }
let entfernId='';
document.getElementById('spInhalt').onclick=e=>{ const b=e.target.closest('#bEntf'); if(!b) return;
  entfernId=b.dataset.id; $('mEntf').textContent=''; $('enOk').disabled=false; offen('dlgEntfernen'); $('enAb').focus() };
document.getElementById('enOk').onclick=async()=>{ const b=$('enOk'); b.disabled=true; $('mEntf').textContent='';
  try{ await Konto.teilnahmeEntfernen(entfernId); zu('dlgEntfernen'); zu('dlgSpiel'); laden() }
  catch(e){ $('mEntf').textContent=e&&e.message?e.message:Sprache.t('Das Spiel konnte nicht entfernt werden.'); b.disabled=false } };

// ---------- Loading ----------
function bereit(...p){ const an=()=>document.documentElement.classList.remove('laedt'); setTimeout(an,2500); Promise.allSettled(p).then(an) }
function leerZeigen(){ const name=modusName(modus);
  Zustand.leer($('statLeer'),{titel:modus===''?Sprache.t('NOCH KEINE SPIELE'):Sprache.t('NOCH KEIN SPIEL IN {m}',{m:name.toUpperCase()}),text:Sprache.t('In diesem Zeitraum gibt es kein Spiel.'),knopf:Sprache.t('SPIEL STARTEN'),href:spielLink(modus)}) }
function statistikZeigen(st,liste,wu){ const k=spielKey(modus), name=modusName(modus).toUpperCase();
  zahlenZeigen(st); $('heatTitel').textContent=Sprache.t('HEATMAP {m}',{m:name}); $('felderTitel').textContent=Sprache.t('HÄUFIGSTE FELDER {m}',{m:name});
  $('jeModus').hidden=modus==='';   // throws of different games in one heatmap say nothing
  const w=wu.wuerfe||[]; heatmap(w); $('heatInfo').textContent=w.length?Sprache.t('{n} WÜRFE',{n:wu.anzahl||w.length})+(wu.gekuerzt?Sprache.t(', DIE NEUESTEN {n}',{n:w.length}):''):Sprache.t('Noch keine Würfe in diesem Zeitraum.');
  felderZeigen((st.gesamt||{}).felder); baenderZeigen(aufnahmenCountdown(st)); kurveZeigen(st.tage,k==='x01');
  $('abJe').hidden=modus!==''; if(modus==='') jeZeigen(st.je_spiel); spieleZeigen(liste) }
async function laden(){ const nr=++ladeNr, inhalt=$('statInhalt'); $('mLaden').textContent=''; seite=0; inhalt.setAttribute('aria-busy','true'); $('mehr').disabled=true;
  try{ const [st,sp,wu]=await Promise.all([Konto.statistik(param()),Konto.spiele(param({limit:20})),modus===''?{}:Konto.wuerfe(param({limit:20000}))]);
    if(nr!==ladeNr) return;
    const leer=!(st&&st.gesamt&&st.gesamt.spiele); inhalt.hidden=leer; $('statLeer').hidden=!leer;
    if(leer) leerZeigen(); else statistikZeigen(st,(sp&&sp.spiele)||[],wu||{}) }
  catch(e){ if(nr!==ladeNr) return; if(e.code===401){ location.href=Konto.loginLink(); return }
    inhalt.hidden=true; $('statLeer').hidden=true;   // never show the figures of the previous choice under the new one
    Zustand.fehler($('mLaden'),{code:e.code,text:e.code===0?'':Sprache.t('Daten konnten nicht geladen werden.'),erneut:laden}) }
  inhalt.removeAttribute('aria-busy'); $('mehr').disabled=false }
