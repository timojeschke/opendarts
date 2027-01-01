// SPDX-License-Identifier: AGPL-3.0-or-later
"use strict";
/* Profile page, settings tab: every row opens a window with its content. */
const wertSetzen=(id,text)=>{ document.getElementById(id).textContent=text };
function spracheWertZeigen(){ wertSetzen('wSprache',Sprache.aktuell==='en'?'English':'Deutsch') }
// The row shows the voice that will speak: the stored choice, or the default of the caller
async function stimmeWertZeigen(){ let id=null; try{ id=localStorage.getItem('tjdarts.stimme') }catch(e){}
  if(id===''){ wertSetzen('wStimme',Sprache.t('Aus')); return }
  if(id&&id.startsWith('eigen-')){ wertSetzen('wStimme',Sprache.t('Eigene')); return }
  let pakete=[]; try{ pakete=(await CALLER.liste())||[] }catch(e){}
  const p=pakete.find(x=>x.id===id)||pakete.find(x=>x.id==='en-GB-Brian-Male'); wertSetzen('wStimme',p?p.stimme:'') }

// ---------- Profile header ----------
let PROFIL=null;   // only what the server has sent: saving a stand-in would wipe the names
let kopfNr=0;      // numbers the profile requests: only the newest one may answer
async function kopfZeigen(){ const k=ICH.konto, nr=++kopfNr; let geladen=null;
  try{ geladen=Object.assign({name:k},await Konto.meinProfil()) }catch(e){ /* the header falls back to the account name, the profile window loads again */ }
  if(nr!==kopfNr) return;
  if(geladen) PROFIL=geladen;
  const kopf=PROFIL||{name:k,anzeigename:k};
  Konto.avatar($('pBild'),kopf); Konto.avatar($('kopfBild'),kopf);
  const teile=String(kopf.spitzname||kopf.anzeigename||kopf.name).trim().split(/\s+/);
  $('pSpitz').textContent=teile[0]; $('pSpitz2').textContent=teile.slice(1).join(' ');
  $('pKonto').textContent='@'+(kopf.konto||kopf.name);
  $('rowName').hidden=!!(ICH.geraet||ICH.admin||ICH.rolle==='admin');   // the API refuses both
  $('abTd').hidden=!!ICH.geraet; if(!ICH.geraet) tdLaden() }   /* Consent only in the own login session (API: 403 on the paired device) */

// ---------- Profile and picture ----------
// `bereit`: the fields show a loaded profile. `liest`: a chosen file is not decoded yet. `oeffnung` and `dateiNr` number the requests, late answers are dropped.
const Z={ img:null, vorhanden:null, zoom:1, dx:0, dy:0, weg:false, ziehen:null, gezogen:false, speichert:false, bereit:false, liest:false, oeffnung:0, dateiNr:0 };
function zZeichnen(){ const c=$('zCanvas'), x=c.getContext('2d'), g=c.width; x.clearRect(0,0,g,g);
  if(!Z.img&&!Z.vorhanden){ x.fillStyle='#c81f26'; x.fillRect(0,0,g,g); x.fillStyle='#fff'; x.font='800 '+Math.round(g*.41)+'px "Barlow Condensed", Arial Narrow, sans-serif'; x.textAlign='center'; x.textBaseline='middle';
    x.fillText(Konto.initialen(PROFIL||{name:ICH.konto}),g/2,g/2+g*.02) }
  else if(!Z.img) x.drawImage(Z.vorhanden,0,0,g,g);
  else { const w=Z.img.naturalWidth, h=Z.img.naturalHeight, s=Math.min(w,h)/Z.zoom;
    const sx=Math.max(0,Math.min(w-s,(w-s)/2*(1+Z.dx))), sy=Math.max(0,Math.min(h-s,(h-s)/2*(1+Z.dy)));
    x.imageSmoothingQuality='high'; x.drawImage(Z.img,sx,sy,s,s,0,0,g,g) }
  zBedienung() }
function zBedienung(){ const fest=Z.speichert||!Z.bereit;
  $('zZoom').disabled=!Z.img||fest; $('zZoom').value=Z.zoom; $('zCanvas').classList.toggle('ziehbar',!!Z.img);
  $('zWeg').disabled=fest||(!Z.img&&!Z.vorhanden); $('zWahl').disabled=fest; $('prOk').disabled=fest||Z.liest;
  ['prVoll','prSpitz','prAnz'].forEach(i=>{ document.getElementById(i).disabled=!Z.bereit });
  $('prOk').textContent=Z.speichert?Sprache.t('SPEICHERT …'):Sprache.t('SPEICHERN') }
function dateiVerwerfen(){ Z.dateiNr++; Z.liest=false }
function profilFuellen(nr){ Z.bereit=true; $('mProfil').textContent='';
  $('prVoll').value=PROFIL.voller_name||''; $('prSpitz').value=PROFIL.spitzname||''; $('prAnz').value=PROFIL.spitzname&&PROFIL.anzeigename===PROFIL.spitzname?'':(PROFIL.anzeigename||'');
  if(PROFIL.bild){ const i=new Image(), meldung=text=>{ if(nr===Z.oeffnung) wertSetzen('mProfil',text) }; meldung(Sprache.t('Bild wird geladen …'));
    i.onload=()=>{ meldung(''); if(nr===Z.oeffnung&&!Z.img&&!Z.weg){ Z.vorhanden=i; zZeichnen() } }; i.onerror=()=>meldung(Sprache.t('Das Bild konnte nicht geladen werden.')); i.src=PROFIL.bild }
  zZeichnen() }
async function profilOeffnen(){ if(!ICH) return; const nr=++Z.oeffnung; dateiVerwerfen();
  Object.assign(Z,{img:null,vorhanden:null,zoom:1,dx:0,dy:0,weg:false,gezogen:false,bereit:false});
  ['prVoll','prSpitz','prAnz'].forEach(i=>{ document.getElementById(i).value='' });
  if(PROFIL){ profilFuellen(nr); offen('dlgProfil'); return }
  wertSetzen('mProfil',Sprache.t('Lädt ...')); zZeichnen(); offen('dlgProfil');
  await kopfZeigen(); if(nr!==Z.oeffnung) return;
  if(PROFIL) profilFuellen(nr); else wertSetzen('mProfil',Sprache.t('Daten konnten nicht geladen werden.')) }
$('rowProfil').onclick=profilOeffnen;
$('zWahl').onclick=()=>$('zDatei').click();
$('zDatei').onchange=e=>{ const f=e.target.files&&e.target.files[0]; e.target.value=''; if(!f||!Z.bereit) return;
  dateiVerwerfen(); const nr=Z.dateiNr; zBedienung();
  if(!/^image\/(png|jpeg|webp)$/.test(f.type)){ $('mProfil').textContent=Sprache.t('Bitte ein PNG-, JPEG- oder WebP-Bild wählen.'); return }
  if(f.size>15*1024*1024){ $('mProfil').textContent=Sprache.t('Das Bild ist zu groß.'); return }
  const i=new Image(), leser=new FileReader();   // data: URL instead of blob: (img-src allows only 'self' data:)
  Z.liest=true; zBedienung();
  i.onload=()=>{ if(nr!==Z.dateiNr) return; Z.liest=false; Z.img=i; Z.weg=false; Z.zoom=1; Z.dx=0; Z.dy=0; $('mProfil').textContent=''; zZeichnen() };
  const kaputt=()=>{ if(nr!==Z.dateiNr) return; Z.liest=false; $('mProfil').textContent=Sprache.t('Das Bild konnte nicht gelesen werden.'); zBedienung() };
  i.onerror=kaputt; leser.onerror=kaputt; leser.onload=()=>{ i.src=leser.result }; leser.readAsDataURL(f) };
$('zZoom').oninput=e=>{ Z.zoom=+e.target.value; zZeichnen() };
$('zWeg').onclick=()=>{ dateiVerwerfen(); Z.img=null; Z.vorhanden=null; Z.weg=true; Z.zoom=1; zZeichnen() };
// Dragging moves the picture, a plain tap opens the file selection
$('zCanvas').addEventListener('pointerdown',e=>{ Z.gezogen=false; if(!Z.img) return; Z.ziehen={x:e.clientX,y:e.clientY,dx:Z.dx,dy:Z.dy}; e.target.setPointerCapture(e.pointerId) });
$('zCanvas').addEventListener('pointermove',e=>{ if(!Z.ziehen) return; const k=2/220, wx=e.clientX-Z.ziehen.x, wy=e.clientY-Z.ziehen.y;
  if(Math.hypot(wx,wy)>5) Z.gezogen=true;
  Z.dx=Math.max(-1,Math.min(1,Z.ziehen.dx-wx*k)); Z.dy=Math.max(-1,Math.min(1,Z.ziehen.dy-wy*k)); zZeichnen() });
['pointerup','pointercancel'].forEach(n=>$('zCanvas').addEventListener(n,()=>{ Z.ziehen=null }));
$('zCanvas').addEventListener('click',()=>{ if(!Z.gezogen&&!Z.speichert&&Z.bereit) $('zDatei').click(); Z.gezogen=false });
$('fProfil').onsubmit=async e=>{ e.preventDefault(); if(Z.speichert||Z.liest||!Z.bereit) return; const m=$('mProfil'); Z.speichert=true; m.textContent=''; zBedienung();
  const namen={ voller_name:$('prVoll').value, spitzname:$('prSpitz').value, anzeigename:$('prAnz').value };   // read now: reopening the window during the upload refills the fields
  try{
    if(Z.img){ const blob=await Konto.bildZuschneiden(Z.img,Z.zoom,Z.dx,Z.dy,512); if(!blob) throw new Error('kodieren'); await Konto.bildHochladen(blob) }
    else if(Z.weg&&PROFIL.bild) await Konto.bildLoeschen();
    await Konto.meinProfilSpeichern(namen);
    PROFIL=null; Z.bereit=false;   // outdated from here on: if reloading fails, the window has to load it again
    ICH=await Konto.ich(true)||ICH; await kopfZeigen(); zu('dlgProfil') }
  catch(x){ m.textContent=x.code===400||x.code===415||x.code===413?(x.message||Sprache.t('Eingabe ungültig.')):x.code===429?Sprache.t('Zu viele Änderungen, bitte später noch einmal.'):x.code===503?Sprache.t('Bilder sind auf dem Server gerade nicht möglich.'):x.code===0?Sprache.t('Keine Verbindung. Bitte später noch einmal.'):Sprache.t('Speichern fehlgeschlagen.') }
  finally{ Z.speichert=false; zBedienung() } };

// ---------- Players on the PC ----------
function zuordZeigen(){ const z=Konto.zuordnung(), e=Object.entries(z).filter(([,k])=>k);
  wertSetzen('wZuord',e.length===1?Sprache.t('1 Name'):Sprache.t('{n} Namen',{n:e.length}));
  const name=k=>{ const x=KONTEN.find(y=>y.name===k); return x?`${x.anzeigename} (${k})`:k };
  const box=$('zuord'), wahl=$('zKonto'); box.textContent=''; wahl.textContent='';
  if(!e.length){ const leer=ael('div','leer',Sprache.t('Keine Zuordnungen.')); leer.style.display='block'; box.appendChild(leer) }
  e.forEach(([n,k])=>{ const zeile=ael('div'), wer=ael('b',null,n.toUpperCase()), ziel=ael('span','lbl',name(k)), weg=ael('button',null,'×');
    wer.setAttribute('data-t-aus',''); ziel.setAttribute('data-t-aus',''); weg.type='button'; weg.dataset.n=n; weg.setAttribute('aria-label',Sprache.t('Zuordnung entfernen'));
    zeile.append(wer,ziel,weg); box.appendChild(zeile) });
  zuordKonten(KONTEN,ICH,gaesteLesen(),Date.now()).forEach(k=>{ const o=ael('option',null,`${k.anzeigename} (${k.name})`); o.value=k.name; o.setAttribute('data-t-aus',''); wahl.appendChild(o) }) }
document.getElementById('zuord').onclick=e=>{ const b=e.target.closest('button[data-n]'); if(!b) return; Konto.zuordnen(b.dataset.n,''); zuordZeigen() };
$('zPlus').onclick=()=>{ const n=$('zName').value.trim(); if(!n||!$('zKonto').value) return; Konto.zuordnen(n,$('zKonto').value); $('zName').value=''; zuordZeigen() };
$('rowZuord').onclick=()=>offen('dlgZuord');

// ---------- Gerät koppeln (pair a device) ----------
let kEnde=0, kTimer=0, kNr=0;   // kNr numbers the code requests: only the newest one may answer
function kStopp(){ clearInterval(kTimer); kTimer=0 }
function kAus(text,knapp){ $('kCode').textContent='––– ––– –––'; $('kCode').classList.add('aus'); $('kZeit').textContent=text||''; $('kZeit').classList.toggle('knapp',!!knapp) }
function kTick(){ const rest=Math.max(0,Math.ceil((kEnde-Date.now())/1000));
  if(!rest){ kStopp(); kAus(Sprache.t('ABGELAUFEN. NEUEN CODE ERZEUGEN.'),true); return }
  $('kZeit').textContent=Sprache.t('noch {zeit} Minuten gültig',{zeit:Math.floor(rest/60)+':'+String(rest%60).padStart(2,'0')}); $('kZeit').classList.toggle('knapp',rest<=20) }
async function kNeu(){ const nr=++kNr; kStopp(); kAus(Sprache.t('CODE WIRD ERZEUGT …')); $('mKoppeln').textContent=''; $('kNeu').disabled=true;
  try{ const r=await Konto.koppelcode(); if(nr!==kNr) return; const c=String(r.code||'');
    $('kCode').textContent=c.replace(/(\d{3})(?=\d)/g,'$1 '); $('kCode').classList.remove('aus');
    kEnde=Date.now()+(+r.gueltig_s||120)*1000; kTick(); kTimer=setInterval(kTick,500) }
  catch(x){ if(nr!==kNr) return; kAus(''); $('mKoppeln').textContent=x.code===429?Sprache.t('Zu viele neue Codes. Bitte kurz warten.'):x.code===401?Sprache.t('Nicht angemeldet.'):x.code===0?Sprache.t('Keine Verbindung. Bitte später noch einmal.'):Sprache.t('Der Code konnte nicht erzeugt werden.') }
  finally{ if(nr===kNr) $('kNeu').disabled=false } }
$('rowGeraete').onclick=()=>{ $('kAdresse').textContent=location.host; offen('dlgKoppeln'); kNeu(); geraeteLaden() };
$('kNeu').onclick=kNeu;
$('dlgKoppeln').addEventListener('click',e=>{ if(e.target===$('dlgKoppeln')||e.target.closest('[data-zu]')){ kNr++; kStopp(); kAus(''); geraeteLaden() } });   // closing: stop the clock and count the devices again

// ---------- Training data (own profile only) ----------
// Version of the explanatory text (the server rejects an outdated Yes with 409)
const TD_FASSUNG=2;
let tdAn=false, tdBusy=false;
const tdZahl=n=>Sprache.zahl(Number(n||0));
function tdZeigen(an,n){ tdAn=!!an; const s=$('tdSchalter'); s.setAttribute('aria-checked',tdAn?'true':'false'); $('tdStand').textContent=tdAn?Sprache.t('AN'):Sprache.t('AUS'); $('wTd').textContent=tdAn?Sprache.t('An'):Sprache.t('Aus');
  $('tdAnzahl').textContent=tdZahl(n); $('tdZaehler').classList.toggle('aus',!n); $('tdLoeschen').disabled=!(n>0) }
const tdAnzahlJetzt=()=>Number(($('tdAnzahl').textContent||'0').replace(/\D/g,''))||0;   // reads the whole number back from the displayed text: Sprache.zahl sets a thousands separator per language (de: dot, en: comma), \D removes it
async function tdLaden(){ $('mTd').textContent='';
  try{ const j=await Konto._anfrage('GET','ich/trainingsdaten'); tdZeigen(j&&j.an,j&&j.anzahl) }
  catch(e){ $('mTd').textContent=Sprache.t('Die Trainingsdaten konnten nicht geladen werden.') } }
// On: the shared question (assets/td-frage.js) with its age box; the switch moves only after the Yes, its errors stay in the question
async function tdEinschalten(){ const j=await TDFrage.oeffnen(ICH.konto); if(j&&typeof j.an==='boolean') tdZeigen(j.an,j.anzahl!=null?j.anzahl:tdAnzahlJetzt()) }
const tdFremdesKonto=()=>Sprache.t('Inzwischen ist ein anderes Konto angemeldet. Bitte lade die Seite neu.');
async function tdAusschalten(){ tdZeigen(false,tdAnzahlJetzt());
  try{ const j=await Konto._anfrage('PUT','ich/trainingsdaten',{an:false,fassung:TD_FASSUNG,fuer_konto:ICH.konto}); TDFrage.widerrufen(ICH.konto); if(j&&typeof j.an==='boolean') tdZeigen(j.an,j.anzahl!=null?j.anzahl:tdAnzahlJetzt()) }
  catch(e){ tdZeigen(true,tdAnzahlJetzt()); $('mTd').textContent=e.code===412?tdFremdesKonto():e.code===429?Sprache.t('Zu viele Änderungen, bitte später noch einmal.'):Sprache.t('Das Speichern hat nicht geklappt. Der Schalter steht wieder wie vorher.') } }
async function tdSchalten(){ if(tdBusy) return; tdBusy=true; const s=$('tdSchalter'); s.disabled=true; $('mTd').textContent='';
  try{ await (tdAn?tdAusschalten():tdEinschalten()) }
  finally{ tdBusy=false; s.disabled=false; s.focus() } }   // a disabled button and the closed question both drop the focus
$('tdSchalter').onclick=tdSchalten;
$('tdLoeschen').onclick=()=>{ $('mTdDlg').textContent=''; $('tdOk').disabled=false; offen('dlgTd'); $('tdAb').focus() };
$('tdOk').onclick=async()=>{ const b=$('tdOk'); b.disabled=true; $('mTdDlg').textContent='';
  try{ await Konto._anfrage('DELETE','ich/trainingsdaten',{fuer_konto:ICH.konto}); tdZeigen(tdAn,0); $('mTd').textContent=''; zu('dlgTd') }
  catch(e){ $('mTdDlg').textContent=e.code===412?tdFremdesKonto():Sprache.t('Das Löschen hat nicht geklappt. Bitte später noch einmal.'); b.disabled=false } };
$('abTd').onclick=()=>offen('dlgTdInfo');

// ---------- Gekoppelte Geräte (paired devices; textContent only: the label comes from the device's user agent) ----------
function geraeteZeigen(liste){ const box=$('geraete'); box.textContent=''; wertSetzen('wGeraete',Sprache.t('{n} verbunden',{n:liste.length}));
  if(!liste.length){ const l=document.createElement('div'); l.className='leer'; l.style.display='block'; l.textContent=Sprache.t('Keine gekoppelten Geräte.'); box.appendChild(l); return }
  liste.forEach(g=>{ const z=document.createElement('div'), t=document.createElement('span'), n=document.createElement('b'), d=document.createElement('small'), b=document.createElement('button');
    n.textContent=(g.geraet||Sprache.t('Unbekanntes Gerät'))+(g.aktuell?' ('+Sprache.t('DIESES GERÄT')+')':'');
    d.textContent=Sprache.t('GEKOPPELT {a}  ·  ZULETZT {b}',{a:datum(g.erstellt),b:datum(g.zuletzt)});
    b.type='button'; b.textContent=Sprache.t('ABMELDEN'); b.dataset.id=g.id; if(g.aktuell) b.dataset.aktuell='1'; b.setAttribute('aria-label',Sprache.t('Gerät abmelden'));
    t.append(n,d); z.append(t,b); box.appendChild(z) }) }
async function geraeteLaden(){ $('mGeraete').textContent='';
  try{ const r=await Konto.geraete(); geraeteZeigen((r&&r.geraete)||[]) }
  catch(x){ $('mGeraete').textContent=Sprache.t('Die Geräteliste konnte nicht geladen werden.') } }
$('geraete').onclick=async e=>{ const b=e.target.closest('button[data-id]'); if(!b) return; b.disabled=true; $('mGeraete').textContent='';
  try{ await Konto.geraetAbmelden(b.dataset.id); if(b.dataset.aktuell){ location.replace('/login'); return } }
  catch(x){ $('mGeraete').textContent=x.code===404?Sprache.t('Dieses Gerät ist schon abgemeldet.'):Sprache.t('Abmelden fehlgeschlagen.') }
  geraeteLaden() };

// ---------- Account: password, log out ----------
$('rowPasswort').onclick=()=>{ $('fPw').reset(); $('mPw').textContent=''; $('mPw').classList.remove('ok'); offen('dlgPw') };
$('fPw').onsubmit=async e=>{ e.preventDefault(); const a=$('pwAlt').value, n=$('pwNeu').value, n2=$('pwNeu2').value, m=$('mPw');
  if(n.length<8){ m.textContent=Sprache.t('Das neue Passwort braucht mindestens 8 Zeichen.'); return } if(n!==n2){ m.textContent=Sprache.t('Die beiden neuen Passwörter stimmen nicht überein.'); return }
  $('pwOk').disabled=true;
  try{ await Konto.passwortAendern(a,n); m.textContent=Sprache.t('Passwort geändert.'); m.classList.add('ok'); setTimeout(()=>zu('dlgPw'),1000) }
  catch(x){ m.textContent=x.code===403?Sprache.t('Das aktuelle Passwort stimmt nicht.'):x.code===400?Sprache.t('Das neue Passwort passt nicht (8 bis 200 Zeichen).'):Sprache.t('Ändern fehlgeschlagen.') }
  finally{ $('pwOk').disabled=false } };
// ---------- Account: username ----------
$('rowName').onclick=()=>{ $('fName').reset(); $('mName').textContent=''; $('mName').classList.remove('ok'); $('bnOk').disabled=false; offen('dlgName') };
$('fName').onsubmit=async e=>{ e.preventDefault(); const n=$('bnNeu').value, p=$('bnPw').value, m=$('mName'); m.classList.remove('ok');
  if(!n.trim()||!p){ m.textContent=Sprache.t('Bitte Benutzername und Passwort eingeben.'); return }
  $('bnOk').disabled=true;
  try{ const r=await Konto.benutzernameAendern(n,p); m.textContent=Sprache.t('Benutzername geändert: @{name}',{name:r.konto}); m.classList.add('ok'); setTimeout(()=>location.reload(),2000) }
  catch(x){ $('bnOk').disabled=false
    m.textContent=x.code===403?Sprache.t('Das aktuelle Passwort stimmt nicht.'):[400,409,429].includes(x.code)&&!/^HTTP \d+$/.test(x.message)?x.message:Sprache.t('Ändern fehlgeschlagen.') } };
$('bAb').onclick=async()=>{ await Konto.abmelden(); location.replace('/login') };

// ---------- Delete account (7 days grace) ----------
// The server locks the account and ends the session; the account stays recoverable by logging in again until the date.
const LOESCH_FRIST_MS=7*24*3600*1000;
const LOESCH_KEY='tjkonto.loeschung', WILLKOMMEN_KEY='tjkonto.willkommen';   // sessionStorage: deletion date for the result page, welcome-back flag from the login
const loDatum=ms=>Sprache.datum(new Date(ms),{day:'2-digit',month:'2-digit',year:'numeric'});
const loNameOk=()=>{ const n=String((ICH&&ICH.konto)||'').toLowerCase(); return !!n&&$('loName').value.trim().toLowerCase()===n };
let loLaeuft=false;   // zu() reads it too: no close while the request runs
function loKnopf(){ $('loOk').disabled=loLaeuft||!loNameOk() }
function loFehlerLeeren(){ ['mLoName','mLoPw'].forEach(i=>{ document.getElementById(i).textContent='' }); $('loPw').classList.remove('fehler'); $('loPw').removeAttribute('aria-invalid'); $('loName').classList.remove('fehler'); $('loName').removeAttribute('aria-invalid'); $('mLoNetz').hidden=true }
function loNetz(titel,text){ $('mLoNetzT').textContent=titel; $('mLoNetzX').textContent=text; $('mLoNetz').hidden=false }
function loOeffnen(){ const jetzt=Date.now();
  $('loKonto').textContent=(ICH&&ICH.konto)||''; $('loHeute').textContent=Sprache.t('HEUTE · {d}',{d:loDatum(jetzt)}); $('loAm').textContent=Sprache.t('AM {d}',{d:loDatum(jetzt+LOESCH_FRIST_MS)});
  $('fLoeschen').reset(); loFehlerLeeren(); loLaeuft=false; loKnopf(); offen('dlgLoeschen') }
function loFehler(x){
  if(x.code===401){ location.replace(Konto.loginLink()); return }
  if(x.code===403){ $('loPw').classList.add('fehler'); $('loPw').setAttribute('aria-invalid','true'); $('mLoPw').textContent=Sprache.t('Das Passwort stimmt nicht.'); $('loPw').focus(); return }
  if(x.code===400){ $('loName').classList.add('fehler'); $('loName').setAttribute('aria-invalid','true'); $('mLoName').textContent=x.message&&!/^HTTP \d+$/.test(x.message)?x.message:Sprache.t('Der Benutzername stimmt nicht.'); $('loName').focus(); return }
  if(x.code===409&&x.message&&!/^HTTP \d+$/.test(x.message)) return loNetz(Sprache.t('NICHT MÖGLICH'),x.message)
  if(x.code===429) return loNetz(Sprache.t('ZU VIELE VERSUCHE'),wartenText(x.retryAfter))
  loNetz(x.code===0?Sprache.t('KEINE VERBINDUNG'):Sprache.t('FEHLGESCHLAGEN'),Sprache.t('Dein Konto wurde nicht verändert. Bitte versuche es gleich nochmal.')) }
function wartenText(s){ const m=Math.ceil(s/60);
  return !(s>0)?Sprache.t('Bitte versuche es später nochmal.'):m<=1?Sprache.t('Bitte versuche es in etwa einer Minute nochmal.'):Sprache.t('Bitte versuche es in etwa {m} Minuten nochmal.',{m}) }   // the account limit locks for up to an hour, "kurz" would mislead
$('bLoeschen').onclick=loOeffnen;
$('loName').oninput=()=>{ loKnopf(); $('mLoName').textContent=''; $('loName').classList.remove('fehler'); $('loName').removeAttribute('aria-invalid') };
$('loPw').oninput=()=>{ $('mLoPw').textContent=''; $('loPw').classList.remove('fehler'); $('loPw').removeAttribute('aria-invalid') };
$('fLoeschen').onsubmit=async e=>{ e.preventDefault(); if(loLaeuft||!loNameOk()) return;
  const pw=$('loPw').value; if(!pw){ $('mLoPw').textContent=Sprache.t('Bitte dein Passwort eingeben.'); $('loPw').focus(); return }
  loFehlerLeeren(); loLaeuft=true; loKnopf();
  try{ const r=await Konto.kontoLoeschen($('loName').value.trim(),pw);
    const ab=r&&r.loeschen_ab; try{ sessionStorage.setItem(LOESCH_KEY,String(ab>0&&!isNaN(new Date(ab))?ab:Date.now()+LOESCH_FRIST_MS)) }catch(_){}
    location.replace('/login#deaktiviert'); return }
  catch(x){ loFehler(x) }
  loLaeuft=false; loKnopf() };
$('willkommenOk').onclick=()=>{ $('willkommen').hidden=true };
function willkommenZeigen(){ let an=false; try{ an=!!sessionStorage.getItem(WILLKOMMEN_KEY); sessionStorage.removeItem(WILLKOMMEN_KEY) }catch(_){} $('willkommen').hidden=!an }   // shown once, a later visit in this tab stays quiet

// ---------- Language (switch Deutsch | English) ----------
// The choice is stored in localStorage (Sprache.setze) and reloads the page; the active button shows Sprache.aktuell (saved or detected from the browser).
function sprachWahlZeigen(){ document.querySelectorAll('#sprachWahl button').forEach(b=>{ const an=b.dataset.sprache===Sprache.aktuell; b.classList.toggle('an',an); b.setAttribute('aria-pressed',an?'true':'false') }) }
const SPRACHE_WARTE_MS=1500;   // wait for the account at most this long, then the page reloads anyway (429 and network errors: language stays local)
$('sprachWahl').onclick=async e=>{ const b=e.target.closest('button[data-sprache]'); if(!b) return; const code=b.dataset.sprache;
  try{ await Promise.race([Konto.spracheSpeichern(code),new Promise(ok=>setTimeout(ok,SPRACHE_WARTE_MS))]) }catch(x){ /* silent: the choice applies locally */ }
  Sprache.setze(code) };
sprachWahlZeigen();
spracheWertZeigen(); $('rowSprache').onclick=()=>offen('dlgSprache');

// ---------- Caller voice ----------
$('rowStimme').onclick=()=>offen('dlgStimme');
// The choice is made inside the window: every click in it refreshes the value of the row
$('dlgStimme').addEventListener('click',()=>{ stimmeWertZeigen() });
