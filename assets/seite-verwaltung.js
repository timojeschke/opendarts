// SPDX-License-Identifier: AGPL-3.0-or-later
"use strict";
/* Admin key figures (template "Four figures"): totals only, never a player. Data: GET /api/verwaltung/zahlen. */
const $=id=>document.getElementById(id);
const el=(tag,klasse,text)=>{ const e=document.createElement(tag); if(klasse) e.className=klasse; if(text!=null) e.textContent=text; return e };
const HOECHSTENS_MODI=6;
let zeitraum='heute', anfrageNr=0;

// 'YYYY-MM-DD' names a calendar day; noon keeps it the same day in every time zone near the server
const tag=(iso,opts)=>Sprache.datum(new Date(iso+'T12:00:00'),opts);
const KURZ={day:'2-digit',month:'2-digit'}, MONAT={month:'2-digit',year:'numeric'}, LANG={day:'2-digit',month:'2-digit',year:'numeric'};

function vergleich(wert){
  if(zeitraum==='heute') return wert.vorher==null?Sprache.t('noch kein Vergleich'):Sprache.t('gestern {n}',{n:Sprache.zahl(wert.vorher)});
  if(zeitraum==='7') return Sprache.t('7 Tage davor: {n}',{n:Sprache.zahl(wert.vorher)});
  return Sprache.t('30 Tage davor: {n}',{n:Sprache.zahl(wert.vorher)}) }

function neuText(nutzer,seit){
  if(zeitraum==='heute') return Sprache.t('{n} neu heute',{n:Sprache.zahl(nutzer.neu)});
  if(zeitraum==='alles') return seit;
  return Sprache.t('{n} neu im Zeitraum',{n:Sprache.zahl(nutzer.neu)}) }

function zahlenZeigen(d){
  const seit=d.seit?Sprache.t('seit {d}',{d:tag(d.seit,LANG)}):Sprache.t('noch kein Spiel');
  const gesamt=zeitraum==='alles';
  const online=zeitraum==='heute'?vergleich(d.online):Sprache.t('im Schnitt {n} am Tag',{n:Sprache.zahl(d.online.schnitt||0,{maximumFractionDigits:1})});
  $('onlineTitel').textContent=zeitraum==='heute'?Sprache.t('NUTZER ONLINE'):Sprache.t('NUTZER AKTIV');
  const karten={ spiele:[d.spiele.anzahl,gesamt?seit:vergleich(d.spiele)], darts:[d.darts.anzahl,gesamt?seit:vergleich(d.darts)],
    online:[d.online.anzahl,online], nutzer:[d.nutzer.anzahl,neuText(d.nutzer,Sprache.t('alle aktiven Konten'))] };
  for(const [name,[wert,zusatz]] of Object.entries(karten)){ const k=document.querySelector(`[data-zahl="${name}"]`);
    k.querySelector('b').textContent=Sprache.zahl(wert); k.querySelector('small').textContent=zusatz } }

function verlaufZeigen(d){
  const monatlich=d.einheit==='monat', hoechster=Math.max(1,...d.verlauf.map(p=>p.anzahl)), letzter=d.verlauf.length-1;
  $('verlaufTitel').textContent=monatlich?Sprache.t('MATCHES PRO MONAT'):Sprache.t('MATCHES PRO TAG');
  $('verlauf').replaceChildren(...d.verlauf.map((p,i)=>{ const li=el('li',i===letzter?'jetzt':''), text=tag(p.ab,monatlich?MONAT:LANG)+': '+Sprache.zahl(p.anzahl);
    li.style.height=(p.anzahl/hoechster*100)+'%'; li.title=text; li.append(el('span','nur-vorlesen',text)); return li }));
  $('verlaufVon').textContent=letzter>0?tag(d.verlauf[0].ab,monatlich?MONAT:KURZ):'';
  $('verlaufBis').textContent=monatlich?Sprache.t('dieser Monat'):Sprache.t('heute') }

const modusName=m=>m.spiel==='x01'&&m.modus?m.modus:spielName(m.spiel);
function modiZeigen(d){
  if(!d.modi.length){ $('modi').replaceChildren(el('li','keine',Sprache.t('Im Zeitraum wurde nichts gespielt.'))); return }
  const oben=d.modi.slice(0,HOECHSTENS_MODI), rest=d.modi.slice(HOECHSTENS_MODI).reduce((s,m)=>s+m.anzahl,0);
  const zeilen=oben.map(m=>[modusName(m),m.anzahl]).concat(rest?[[Sprache.t('Weitere'),rest]]:[]);
  const hoechster=Math.max(...zeilen.map(z=>z[1]));
  $('modi').replaceChildren(...zeilen.map(([name,anzahl])=>{ const li=el('li'), bahn=el('span','bahn'), balken=el('i');
    balken.style.width=(anzahl/hoechster*100)+'%'; bahn.append(balken); li.append(el('span','modusname',name),bahn,el('b','',Sprache.zahl(anzahl))); return li })) }

function zustandZeigen(zustand){ $('laedt').hidden=zustand!=='laedt'; $('zahlen').hidden=zustand!=='zahlen'; $('fehler').hidden=zustand!=='fehler' }
function fehlerZeigen(code,erneut){ zustandZeigen('fehler'); Zustand.fehler($('fehler'),{code,erneut}) }

async function laden(){
  const nr=++anfrageNr; $('zahlen').setAttribute('aria-busy','true');
  if($('zahlen').hidden) zustandZeigen('laedt');
  try{ const d=await Konto.verwaltung.zahlen(zeitraum); if(nr!==anfrageNr) return;   // a later choice has overtaken this answer
    zahlenZeigen(d); verlaufZeigen(d); modiZeigen(d); zustandZeigen('zahlen') }
  catch(e){ if(nr===anfrageNr) fehlerZeigen(e.code,laden) }
  finally{ if(nr===anfrageNr) $('zahlen').removeAttribute('aria-busy') } }

$('zeitraum').onclick=e=>{ const b=e.target.closest('button[data-z]'); if(!b||b.dataset.z===zeitraum) return;
  zeitraum=b.dataset.z; document.querySelectorAll('#zeitraum button').forEach(x=>{ const an=x===b; x.classList.toggle('an',an); x.setAttribute('aria-pressed',an) }); laden() };
$('bAb').onclick=async()=>{ $('bAb').disabled=true; await Konto.abmelden(); location.replace('/login') };

(async()=>{ const ich=await Konto.ich(true);
  if(!ich){ const ausfall=Konto.ichFehler();
    if(ausfall!=null){ $('bereich').hidden=false; fehlerZeigen(ausfall,()=>location.reload()); return }   // server down or offline: no redirect to the login
    location.replace(Konto.loginLink()); return }
  if(!ich.admin){ $('kein').hidden=false; return }
  $('bereich').hidden=false; laden() })();
