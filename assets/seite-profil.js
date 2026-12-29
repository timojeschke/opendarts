// SPDX-License-Identifier: AGPL-3.0-or-later
"use strict";
/* Profile page: tabs, badges, friends and the start of the page. Loaded after the other profile scripts. */
// ---------- Tabs ----------
const REITER=['statistik','abzeichen','freunde','einstellungen'];
const reiterAusHash=hash=>{ const m=/^#(statistik|abzeichen|freunde|einstellungen)$/.exec(String(hash||'')); return m?m[1]:'' };   // never matches #freund=<token>
function reiterZeigen(name,merkenInAdresse){ REITER.forEach(r=>{ const an=r===name, t=document.getElementById('tab-'+r); t.setAttribute('aria-selected',String(an)); t.tabIndex=an?0:-1; document.getElementById('p-'+r).hidden=!an });
  if(merkenInAdresse) history.replaceState(null,'',location.pathname+location.search+'#'+name) }
$('reiter').addEventListener('click',e=>{ const b=e.target.closest('[role="tab"]'); if(b) reiterZeigen(b.id.slice(4),true) });
$('reiter').addEventListener('keydown',e=>{ const i=REITER.indexOf(String(document.activeElement.id).slice(4)); if(i<0) return;
  const j={ArrowRight:(i+1)%REITER.length,ArrowLeft:(i-1+REITER.length)%REITER.length,Home:0,End:REITER.length-1}[e.key]; if(j===undefined) return;
  e.preventDefault(); reiterZeigen(REITER[j],true); document.getElementById('tab-'+REITER[j]).focus() });
window.addEventListener('hashchange',()=>{ const r=reiterAusHash(location.hash); if(r) reiterZeigen(r,false) });

// ---------- Abzeichen und Sammlungen (badges and collections; only createElement/textContent, never innerHTML with data) ----------
let abzNr=0;
function abzErreicht(a){ return a.art==='quote'?a.stufe!=null:a.art==='ja'?a.wert>0:a.stufe!=null }
function abzAngefangen(a){ return a.art==='quote'?a.versuche>0:a.wert>0 }
function abzProzent(a){
  if(a.art==='ja') return a.wert>0?100:0;
  if(a.naechste==null) return 100;
  if(a.art==='quote'&&a.versuche<a.min_versuche) return Math.min(99,Math.floor(a.versuche*100/a.min_versuche));
  const von=a.art==='quote'?0:(a.stufe||0);
  return Math.max(0,Math.min(99,Math.floor((a.wert-von)*100/(a.naechste-von)))) }
function abzTexte(a){
  if(a.art==='ja') return [a.wert>0?Sprache.t('JA'):'–', a.wert>0?Sprache.t('{n}× GESCHAFFT',{n:a.wert}):Sprache.t('NOCH NICHT GESCHAFFT')];
  if(a.art==='quote'){ const gross=a.stufe!=null?a.stufe+' %':'–';
    if(a.versuche<a.min_versuche) return [gross, Sprache.t('{t} / {v} · WERTUNG AB {min} VERSUCHEN',{t:a.treffer,v:a.versuche,min:a.min_versuche})];
    return [gross, komma(a.wert)+' %'+' · '+(a.naechste!=null?Sprache.t('NÄCHSTE STUFE {n} %',{n:a.naechste}):Sprache.t('HÖCHSTE STUFE'))] }
  return [a.stufe!=null?a.stufe:'–', a.wert+' · '+(a.naechste!=null?Sprache.t('NÄCHSTE STUFE {n}',{n:a.naechste}):Sprache.t('HÖCHSTE STUFE'))] }
function abzZeile(a){ const z=ael('div','abz-zeile'+(abzErreicht(a)?' da':'')), t=abzTexte(a);
  // The API names the badges in German; the literals put the names into the dictionary check of tests/sprache.test.mjs
  const namen={ '180er':Sprache.t('180er'), ton:Sprache.t('Ton-plus-Checkouts'), finish170:Sprache.t('170er-Finish'), bull:Sprache.t('Bull-Finish'),
    legs:Sprache.t('Legs gewonnen'), siege:Sprache.t('Spiele gewonnen'), doppelquote:Sprache.t('Doppelquote'), online:Sprache.t('Online-Siege') };
  const kopf=ael('div','abz-kopf'); kopf.append(ael('b',null,namen[a.id]||a.name),ael('strong',null,t[0]));
  const balken=ael('span','abz-balken'); const i=document.createElement('i'); i.style.width=abzProzent(a)+'%'; balken.appendChild(i);
  z.append(kopf,ael('small',null,t[1]),balken); return z }
function abzListeZeigen(box,leer,liste){ box.textContent=''; liste.forEach(a=>box.appendChild(abzZeile(a))); leer.hidden=liste.some(abzAngefangen) }
function sammlungZeigen(box,zaehler,s){ box.textContent=''; const da=new Set(s.erreicht), nein=new Set(s.unmoeglich);
  for(let n=s.von;n<=s.bis;n++){ if(nein.has(n)) continue; const c=ael('span','samm'+(da.has(n)?' da':''),n); c.setAttribute('aria-label',da.has(n)?Sprache.t('{n} erreicht',{n}):Sprache.t('{n} offen',{n})); box.appendChild(c) }
  zaehler.textContent=s.erreicht.length+' / '+s.moeglich }
function abzeichenZeigen(j){ abzListeZeigen($('abzListe'),$('abzLeer'),j.abzeichen||[]);
  const s=j.sammlungen; $('abSamm').hidden=!s; if(!s) return;
  sammlungZeigen($('sammScore'),$('sammScoreZ'),s.score); sammlungZeigen($('sammFinish'),$('sammFinishZ'),s.finish);
  $('sammLeer').hidden=s.score.erreicht.length>0||s.finish.erreicht.length>0 }
async function abzeichenLaden(){ const nr=++abzNr, k=ICH.konto; $('mAbz').textContent='';
  try{ const j=await Konto.abzeichen(k); if(nr===abzNr) abzeichenZeigen(j) }
  catch(e){ if(nr!==abzNr) return; $('abzListe').textContent=''; $('abzLeer').hidden=true; $('abSamm').hidden=true;
    $('mAbz').textContent=e.code===429?Sprache.t('Zu viele Anfragen, bitte kurz warten.'):Sprache.t('Abzeichen konnten nicht geladen werden.') } }
async function freundAbzeichen(k){ $('abName').textContent=k.spitzname||k.anzeigename||k.name; $('mAbF').textContent=''; $('abFListe').textContent=''; $('abFLeer').hidden=true; offen('dlgAbzeichen');
  try{ const j=await Konto.abzeichen(k.name); abzListeZeigen($('abFListe'),$('abFLeer'),j.abzeichen||[]) }
  catch(e){ $('mAbF').textContent=e.code===404?Sprache.t('Diese Abzeichen sind nicht sichtbar.'):e.code===429?Sprache.t('Zu viele Anfragen, bitte kurz warten.'):Sprache.t('Abzeichen konnten nicht geladen werden.') } }

// ---------- Freunde ----------
function frZeile(k,knoepfe){ const d=document.createElement('div'); d.className='fr-zeile';
  const a=document.createElement('span'); Konto.avatar(a,k); const t=document.createElement('div'); const b=document.createElement('b'); b.setAttribute('data-t-aus',''); b.textContent=(k.spitzname||k.anzeigename||k.name).toUpperCase();
  const s=document.createElement('small'); s.setAttribute('data-t-aus',''); s.textContent='@'+k.name+(k.anzeigename&&k.anzeigename!==(k.spitzname||'')?'  ·  '+k.anzeigename:''); t.append(b,s);
  const ak=document.createElement('div'); ak.className='akt'; knoepfe.forEach(([txt,fn,rot])=>{ const x=document.createElement('button'); x.type='button'; x.className='knopf klein'+(rot?' rot':''); x.textContent=txt; x.onclick=()=>fn(x); ak.appendChild(x) });
  d.append(a,t,ak); return d }
function frListe(id,liste,leer,knoepfe){ const el=$(id); el.textContent=''; if(!liste.length){ const l=document.createElement('div'); l.className='leer'; l.textContent=leer; el.appendChild(l); return } liste.forEach(k=>el.appendChild(frZeile(k,knoepfe(k)))) }
async function frAktion(p){ try{ frZeigen(await p) }catch(e){ $('mFr').textContent=e.code===404?Sprache.t('Diese Anfrage gibt es nicht mehr.'):Sprache.t('Das hat nicht geklappt.'); frLaden() } }
function frZeigen(j){ j=j||{freunde:[],eingang:[],ausgang:[]};
  $('frEinTeil').hidden=!j.eingang.length; $('frAusTeil').hidden=!j.ausgang.length; const z=$('frZahl'), n=j.eingang.length; z.hidden=!n; z.textContent=n||''; z.setAttribute('aria-label',Sprache.t('{n} NEU',{n}));
  frListe('frEin',j.eingang,'',k=>[[Sprache.t('ANNEHMEN'),()=>frAktion(Konto.freunde.annehmen(k.name)),k===j.eingang[0]],[Sprache.t('ABLEHNEN'),()=>frAktion(Konto.freunde.ablehnen(k.name))]]);
  frListe('frListe',j.freunde,Sprache.t('Noch keine Freunde. Schick eine Anfrage mit dem Benutzernamen.'),k=>[[Sprache.t('ABZEICHEN'),()=>freundAbzeichen(k)],[Sprache.t('ENTFERNEN'),b=>{ if(b.dataset.scharf){ frAktion(Konto.freunde.entfernen(k.name)); return } b.dataset.scharf='1'; b.textContent=Sprache.t('WIRKLICH?'); b.classList.add('rot'); setTimeout(()=>{ delete b.dataset.scharf; b.textContent=Sprache.t('ENTFERNEN'); b.classList.remove('rot') },4000) }]]);
  frListe('frAus',j.ausgang,'',k=>[[Sprache.t('ZURÜCKZIEHEN'),()=>frAktion(Konto.freunde.entfernen(k.name))]]) }
async function frLaden(){ try{ frZeigen(await Konto.freunde.liste()) }catch(e){ frZeigen(null) } }
$('frPlus').onclick=async()=>{ const n=$('frName').value.trim().toLowerCase(), m=$('mFr'); m.textContent='';
  if(!/^[a-z0-9][a-z0-9._-]{1,31}$/.test(n)){ m.textContent=Sprache.t('Bitte einen gültigen Benutzernamen eingeben.'); return }
  try{ await Konto.freunde.anfragen(n); $('frName').value=''; m.textContent=Sprache.t('Anfrage gesendet, falls es das Konto gibt.'); frLaden() }
  catch(e){ m.textContent=e.code===429?Sprache.t('Zu viele Anfragen, bitte später noch einmal.'):e.code===400?Sprache.t('Dich selbst kannst du nicht hinzufügen.'):Sprache.t('Senden fehlgeschlagen.') } };

// ---------- Freund einladen (QR-Code und Link): invite a friend ----------
// The token is only in the fragment (/profil#freund=…): it never goes to the server or into a log and is removed from the address right after reading.
const FREUND_TOKEN_RE=/(?:^|&)freund=([A-Za-z0-9_-]{32})(?:&|$)/;
const FREUND_UNGUELTIG=Sprache.t('EINLADUNG UNGÜLTIG ODER ABGELAUFEN');
function freundTokenLesen(hash){ const m=FREUND_TOKEN_RE.exec(String(hash||'').replace(/^#/,'')); return m?m[1]:'' }
function freundHashWeg(){ history.replaceState(null,'',location.pathname+location.search) }
let feLink='';
function qrZeichnen(text){
  const qr=window.qrcode(0,'M'); qr.addData(text); qr.make();
  const n=qr.getModuleCount(), RAND=4, NS='http://www.w3.org/2000/svg'; let d='';
  for(let r=0;r<n;r++) for(let c=0;c<n;){
    if(!qr.isDark(r,c)){ c++; continue }
    let l=0; while(c+l<n&&qr.isDark(r,c+l)) l++;
    d+=`M${c+RAND} ${r+RAND}h${l}v1h-${l}z`; c+=l }
  const svg=document.createElementNS(NS,'svg'), g=n+2*RAND;
  svg.setAttribute('viewBox',`0 0 ${g} ${g}`); svg.setAttribute('shape-rendering','crispEdges'); svg.setAttribute('role','img'); svg.setAttribute('aria-label',Sprache.t('QR-Code zur Freundschaftseinladung'));
  const pfad=document.createElementNS(NS,'path'); pfad.setAttribute('d',d); pfad.setAttribute('fill','#0c0d0f'); svg.appendChild(pfad);
  return svg }
function feMeldung(text,ok){ const m=$('mFe'); m.textContent=text||''; m.classList.toggle('ok',!!ok) }
function feLinkZeigen(){ $('feLink').textContent=feLink; $('feLink').hidden=false }
function feLeeren(){ feLink=''; $('feQr').textContent=''; $('feQr').hidden=true; $('feLink').textContent=''; $('feLink').hidden=true; feMeldung('') }
$('frEinladen').onclick=async()=>{ feLeeren(); $('feKopie').disabled=true; $('feTeilen').disabled=true; $('feTeilen').hidden=typeof navigator.share!=='function'; offen('dlgFreund');
  try{ const j=await Konto.freunde.einladung(); feLink=location.origin+'/profil#freund='+j.token;
    try{ $('feQr').appendChild(qrZeichnen(feLink)); $('feQr').hidden=false }catch(e){ feLinkZeigen(); feMeldung(Sprache.t('Der QR-Code lässt sich nicht zeichnen. Nutze den Link.')) }
    $('feKopie').disabled=false; $('feTeilen').disabled=false }
  catch(e){ feMeldung(e.code===429?Sprache.t('Zu viele neue Einladungen, bitte später noch einmal.'):e.code===403?Sprache.t('Mit einem gekoppelten Gerät geht das nicht. Melde dich mit deinem Passwort an.'):Sprache.t('Die Einladung konnte nicht erstellt werden.')) } };
$('feZurueck').onclick=async()=>{ $('feZurueck').disabled=true;
  try{ const j=await Konto.freunde.einladungenZurueckziehen(); feLeeren(); $('feKopie').disabled=true; $('feTeilen').disabled=true;
    feMeldung(j.anzahl?Sprache.t('Alle offenen Einladungen sind zurückgezogen.'):Sprache.t('Es gibt keine offenen Einladungen.'),true) }
  catch(e){ feMeldung(e.code===429?Sprache.t('Zu viele Versuche, bitte später noch einmal.'):Sprache.t('Das Zurückziehen hat nicht geklappt. Bitte später noch einmal.')) }
  finally{ $('feZurueck').disabled=false } };
$('feKopie').onclick=async()=>{ try{ await navigator.clipboard.writeText(feLink); feMeldung(Sprache.t('Link kopiert.'),true) }
  catch(e){ feLinkZeigen(); feMeldung(Sprache.t('Kopieren ist hier nicht möglich. Markiere den Link und kopiere ihn von Hand.')) } };
$('feTeilen').onclick=async()=>{ try{ await navigator.share({title:Sprache.t('Freundschaft bei Darts'),url:feLink}) }
  catch(e){ if(e&&e.name!=='AbortError'){ feLinkZeigen(); feMeldung(Sprache.t('Teilen ist hier nicht möglich. Kopiere den Link.')) } } };

let faToken='';
const NAME_PLATZ='\u0000';   // Placeholder for the bold name: translate the sentence, split at the placeholder (word order per language)
function faZeigen(text,name,knopfJa,knopfNein,konto){ const p=$('faText'); p.textContent='';
  if(name===null) p.append(text); else { const b=document.createElement('b'); b.className='fname'; b.setAttribute('data-t-aus',''); b.textContent=name; p.append(text[0],b); if(konto) p.append(' (@'+konto+')'); p.append(text[1]) }
  $('faJa').hidden=!knopfJa; $('faJa').disabled=!knopfJa; if(knopfJa) $('faJa').textContent=knopfJa;
  $('faNein').hidden=!knopfNein; $('faNein').textContent=knopfNein||Sprache.t('SCHLIESSEN') }
function faFehler(e){ faToken=''; $('faJa').hidden=true;
  const t=e.code===400?Sprache.t('DAS IST DEINE EIGENE EINLADUNG.'):e.code===403?Sprache.t('MIT EINEM GEKOPPELTEN GERÄT GEHT DAS NICHT. MELDE DICH MIT DEINEM PASSWORT AN.'):e.code===429?Sprache.t('ZU VIELE VERSUCHE, BITTE SPÄTER NOCH EINMAL.'):e.code===404?FREUND_UNGUELTIG:Sprache.t('DAS HAT NICHT GEKLAPPT. BITTE SPÄTER NOCH EINMAL.');
  faZeigen(t,null,'',Sprache.t('SCHLIESSEN')) }
async function freundAnnehmenOeffnen(token){ faToken=token; $('mFa').textContent=''; faZeigen(Sprache.t('Einladung wird geprüft ...'),null,'',Sprache.t('ABBRECHEN')); offen('dlgFreundAnnehmen');
  try{ const v=await Konto.freunde.einladungVorschau(token), n=String(v.anzeigename||'').toUpperCase(), k=String(v.konto||'').toUpperCase();
    if(v.bereits_befreundet) faZeigen(Sprache.t('DU BIST SCHON MIT {name} BEFREUNDET.',{name:NAME_PLATZ}).split(NAME_PLATZ),n,Sprache.t('OK'),'',k)
    else faZeigen(Sprache.t('FREUNDSCHAFT MIT {name} ANNEHMEN?',{name:NAME_PLATZ}).split(NAME_PLATZ),n,Sprache.t('ANNEHMEN'),Sprache.t('ABLEHNEN'),k) }
  catch(e){ faFehler(e) } }
$('faJa').onclick=async()=>{ if(!faToken) return; const t=faToken; $('faJa').disabled=true;
  try{ const j=await Konto.freunde.einladungAnnehmen(t); faToken=''; frLaden();
    faZeigen(Sprache.t('DU BIST JETZT MIT {name} BEFREUNDET.',{name:NAME_PLATZ}).split(NAME_PLATZ),String((j.freund&&(j.freund.anzeigename||j.freund.name))||'').toUpperCase(),'',Sprache.t('SCHLIESSEN')) }
  catch(e){ faFehler(e) } };

// ---------- Angemeldet bei (logged in at; approvals as a fellow player, textContent only: the display name comes from the host) ----------
const uhr=ms=>Sprache.datum(ms,{hour:'2-digit',minute:'2-digit'});
// Same value as GAST_KULANZ in api/gast.py: for this long a running game still counts after the approval has expired
const GAST_KULANZ_MS=3*3600*1000;
function gastZeigen(liste){ const box=$('gastListe'); box.textContent=''; $('abGast').hidden=!liste.length;
  liste.forEach(f=>{ const name=f.anzeigename||f.gastgeber;
    const z=document.createElement('div'); z.className='freigabe';
    const wer=document.createElement('div'); wer.className='wer';
    const b=document.createElement('b'); b.setAttribute('data-t-aus',''); b.textContent=name;
    const s=document.createElement('small'); s.textContent=f.bis>Date.now()?Sprache.t('BIS {zeit} UHR',{zeit:uhr(f.bis)}):Sprache.t('ABGELAUFEN · LAUFENDES SPIEL ZÄHLT BIS {zeit} UHR',{zeit:uhr(f.bis+GAST_KULANZ_MS)});
    wer.append(b,s);
    const k=document.createElement('button'); k.type='button'; k.className='knopf klein'; k.textContent=Sprache.t('BEENDEN');
    k.setAttribute('aria-label',Sprache.t('Freigabe für {name} beenden',{name}));
    k.onclick=async()=>{ k.disabled=true; $('mGast').textContent='';
      try{ await Konto.gast.beenden(f.gastgeber) }catch(e){ $('mGast').textContent=Sprache.t('Das Beenden hat nicht geklappt. Bitte später nochmal.'); k.disabled=false; return }
      gastLaden() };
    z.append(wer,k); box.appendChild(z) }) }
async function gastLaden(){
  try{ const j=await Konto.gast.freigaben(); gastZeigen((j&&j.freigaben)||[]) }
  catch(e){ gastZeigen([]) } }   // without an answer the section is omitted

// ---------- Start ----------
function ausfallZeigen(code){ document.documentElement.classList.remove('laedt'); document.documentElement.classList.add('ausfall'); reiterZeigen('statistik',false);
  Zustand.fehler(document.getElementById('mLaden'),{code,text:code===0?'':Sprache.t('Daten konnten nicht geladen werden.'),erneut:()=>location.reload()}) }
(async()=>{ const freundToken=freundTokenLesen(location.hash); if(/(?:^|[#&])freund=/.test(location.hash)) freundHashWeg();
  ICH=await Konto.ich(true);
  if(!ICH){ const ausfall=Konto.ichFehler();
    if(ausfall!=null){ ausfallZeigen(ausfall); return }   // server down or offline: no redirect to the login
    location.replace(Konto.loginLink()+(freundToken?'#freund='+freundToken:'')); return }
  if(ICH.geraet){ $('rowGeraete').hidden=true; $('frEinl').hidden=true }
  $('abGefahr').hidden=!!ICH.geraet; $('rowVerwaltung').hidden=!ICH.admin; willkommenZeigen();   // a paired device cannot delete the account (server: 403)
  erinnern(); $('skJeModus').hidden=modus==='';   // the placeholder shows only what will follow
  wahlVerdrahten(); wahlZeigen(); reiterZeigen(freundToken?'freunde':reiterAusHash(location.hash)||'statistik',false);
  try{ KONTEN=await Konto.konten() }catch(e){ KONTEN=[] }
  zuordZeigen(); stimmeWertZeigen(); const gp=ICH.geraet?null:geraeteLaden(); if(!ICH.geraet) gastLaden(); brett(); kopfZeigen(); bereit(abzeichenLaden(),frLaden(),gp,laden()); if(freundToken) freundAnnehmenOeffnen(freundToken) })()
  .catch(fehler=>{ console.error(fehler); if(document.documentElement.classList.contains('laedt')) ausfallZeigen() });   // a failed start ends in the error card, not in endless placeholders
