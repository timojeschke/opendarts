// SPDX-License-Identifier: AGPL-3.0-or-later

"use strict";
const $=id=>document.getElementById(id);
const q=new URLSearchParams(location.search);
const ziel=Konto.sicheresZiel(q.get('rd')||'/');
// The invitation token is in the fragment (#einladung=…) so it does not land in the server log; then remove it from the address
const token=new URLSearchParams(location.hash.slice(1)).get('einladung')||q.get('einladung');
if(token) history.replaceState(null,'',location.pathname+(q.get('rd')?'?rd='+encodeURIComponent(q.get('rd')):''));
// Shows a message; with a field id (the 4th argument) the field is marked aria-invalid and points to the message, so screen readers read it with the field.
function melde(id,text,ok,feld){ const m=$(id); m.textContent=text||''; m.classList.toggle('ok',!!ok);
  const form=m.closest('form')||m.parentElement;
  form.querySelectorAll('[aria-invalid]').forEach(f=>{ f.removeAttribute('aria-invalid'); f.removeAttribute('aria-describedby') });
  const f=feld&&!ok&&text?$(feld):null; if(f){ f.setAttribute('aria-invalid','true'); f.setAttribute('aria-describedby',id); f.focus() } }
// If the guest came to the login with a fellow-player code (/gast#c=123456789), the code goes back in the fragment (never in the query, never to the server).
// Read on load: changing the view (e.g. to #registrieren) overwrites the fragment.
const gastCode=(/(?:^|&)c=(\d{9})(?:&|$)/.exec(location.hash.slice(1))||[])[1];
// Likewise the friend invitation (/profil#freund=<32 characters>): the token stays in the fragment and goes only back to the profile.
const freundToken=(/(?:^|&)freund=([A-Za-z0-9_-]{32})(?:&|$)/.exec(location.hash.slice(1))||[])[1];
function weiter(){ location.replace(gastCode&&/^\/gast(?:\?[^#]*)?$/.test(ziel)?ziel+'#c='+gastCode
  :freundToken&&/^\/profil(?:\.html)?(?:\?[^#]*)?$/.test(ziel)?ziel+'#freund='+freundToken:ziel) }
// Title black|red: word order per language, separator | in the dictionary key
function titel(text){ const [a,b]=text.split('|'); const t=$('titel'); t.textContent=''; const s=document.createElement('span'); s.append(a); const e=document.createElement('em'); e.textContent=b; s.append(e); t.append(s) }

// Views without a session: log in, pair, register, code, forgotten password, new password. The address (#registrieren …) selects the view.
const ANSICHTEN={ anmelden:['fLogin',Sprache.t('Anmel|den.'),'benutzer'], registrieren:['fReg',Sprache.t('Regis|trieren.'),'rName'], code:['fCode',Sprache.t('Mail |prüfen.'),'cCode'],
  koppeln:['fKoppeln',Sprache.t('Handy-|Code.'),'kcode'], vergessen:['fVergessen',Sprache.t('Passwort |vergessen.'),'vKennung'], neu:['fPwNeu',Sprache.t('Neues |Passwort.'),'nMail'],
  deaktiviert:['dDeaktiviert',Sprache.t('Konto |deaktiviert.'),null] };   // result after deleting the account: no form, no field to focus
const MELDUNGEN=['mLogin','mKoppeln','mReg','mCode','mVergessen','mPwNeu'];
// Deletion date (ms) that /profil stored before it sent the user here; without it the result view has nothing to say
function loeschDatum(){ try{ const ms=+sessionStorage.getItem('tjkonto.loeschung'); return ms>0&&!isNaN(new Date(ms))?ms:0 }catch(_){ return 0 } }
// Reached by a page change (profile → /login#deaktiviert), Chromium drops a focus set while the page loads; measured Two frames later it holds
function titelFokus(){ $('titel').focus(); requestAnimationFrame(()=>requestAnimationFrame(()=>$('titel').focus())) }
// Log in and sign up share two tabs instead of a visible title; every other view shows its title.
const TAB_VIEWS=['anmelden','registrieren'];
function showTabs(name){ const tabbed=TAB_VIEWS.includes(name); $('reiter').hidden=!tabbed; $('titel').classList.toggle('nur-vorlesen',tabbed);
  $('reiter').querySelectorAll('a').forEach(a=>{ if(a.hash==='#'+name) a.setAttribute('aria-current','page'); else a.removeAttribute('aria-current') }) }
// The running registration {name, mail}: only in this page's memory (never localStorage or sessionStorage). The confirmation sends the name along,
// so that a code requested by someone else under another name for the same address creates no account
let pending=null;
// The new password exists only in its field, which is emptied and hidden again with every change of the view
function showPassword(shown){ $('cPw').type=shown?'text':'password'; const b=$('cPwShow'); b.setAttribute('aria-pressed',String(shown)); b.textContent=shown?Sprache.t('VERBERGEN'):Sprache.t('ANZEIGEN') }
function clearPassword(){ $('cPw').value=''; showPassword(false) }
function ansicht(name){ if(name==='deaktiviert'&&!loeschDatum()) name='anmelden';
  const a=ANSICHTEN[name]||ANSICHTEN.anmelden;
  Object.values(ANSICHTEN).forEach(v=>{ $(v[0]).hidden=v[0]!==a[0] }); MELDUNGEN.forEach(m=>melde(m,'')); titel(a[1]);
  showTabs(name); clearPassword();
  // After a reload the page knows neither name nor mail: the mail address is then typed again, the server keeps the name
  if(name==='code'){ if(pending) $('cMail').value=pending.mail; $('cMail').readOnly=!!pending }
  $('sprachen').hidden=name==='code';   // changing the language reloads the page: everything typed here and the name of the running registration would be gone
  if(name==='registrieren'||name==='vergessen') Konto.captchaVorbereiten();   // solve already when displaying: the 3 s minimum time runs while the human types
  if(name==='deaktiviert') $('dDatum').textContent=Sprache.datum(new Date(loeschDatum()),{day:'2-digit',month:'2-digit',year:'numeric'});
  if(name==='code'&&!pending&&!$('cMail').value) return $('cMail').focus();   // the first field that is still empty after a reload
  const f=a[2]?$(a[2]):null; if(f&&f.value&&name==='neu'&&$('nCode')) $('nCode').focus(); else if(f) f.focus(); else if(name==='deaktiviert') titelFokus() }   // no field there: focus the title so screen readers announce the result
function viewInAddress(){ const first=location.hash.slice(1).split('&')[0]; return Object.hasOwn(ANSICHTEN,first)?first:'' }   // codes and tokens may follow after & or stand alone
function ansichtAusAdresse(){ ansicht(viewInAddress()||'anmelden') }
// pushState reports no hashchange: that would arrive later and wipe the message the caller sets right after this
function gehe(name){ if(viewInAddress()!==name) history.pushState(null,'','#'+name); ansicht(name) }
const fehlerText=x=>x.code===0&&(x.message==='captcha'||x.message==='kein-crypto')?Sprache.t('Dein Browser kann die Sicherheitsprüfung nicht ausführen. Bitte nutze einen aktuellen Browser.'):
  x.code===0?Sprache.t('Server nicht erreichbar. Bitte später nochmal.'):
  (x.code>=400&&x.code<=503&&x.code!==500&&x.message&&!/^HTTP \d+$/.test(x.message)?x.message:Sprache.t('Das hat nicht geklappt. Bitte später nochmal.'));
// Lock the button, change the text, run the call; errors appear in the message. Result: {wert} on success, otherwise undefined.
async function sende(m,knopf,laeuft,fn){ knopf.disabled=true; knopf.classList.add('laedt'); knopf.setAttribute('aria-busy','true'); knopf.setAttribute('aria-label',laeuft); melde(m,'');   // the label stays, a spinner shows the wait: the button keeps its size
  try{ return {wert:await fn()} } catch(x){ melde(m,fehlerText(x)) } finally{ knopf.disabled=false; knopf.classList.remove('laedt'); knopf.removeAttribute('aria-busy'); knopf.removeAttribute('aria-label') } }
const mailOk=v=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
function codeOk(v){ return /^[0-9]{6}$/.test(v) }
function nurZiffern(id){ $(id).addEventListener('input',()=>{ const i=$(id); const n=i.value.replace(/\D/g,'').slice(0,6); if(n!==i.value) i.value=n }) }

// Language before the login. The page reloads, so the fragment takes along the view and every code that arrived with the address.
function fragmentForReload(){ if(token) return '#einladung='+encodeURIComponent(token);
  return '#'+[viewInAddress(),gastCode&&'c='+gastCode,freundToken&&'freund='+freundToken].filter(Boolean).join('&') }
function chooseLanguage(code){ if(code===Sprache.aktuell) return;
  Konto.spracheSpeichern(code);   // marks the choice as the user's own: the account takes it over at the login
  history.replaceState(null,'',location.pathname+location.search+fragmentForReload()); Sprache.setze(code) }
$('sprachen').querySelectorAll('button').forEach(b=>{ b.setAttribute('aria-pressed',String(b.dataset.sprache===Sprache.aktuell)); b.onclick=()=>chooseLanguage(b.dataset.sprache) });

if(token){
  // Invitation: set the password twice
  $('fLogin').hidden=true; $('fEinladung').hidden=false; $('titel').innerHTML='<span>'+Sprache.t('Willkommen')+'<em>.</em></span>';
  showTabs(''); $('neu1').focus();
  Konto.einladungPruefen(token).then(r=>{ if(r&&r.anzeigename){ $('titel').innerHTML='<span>'+Sprache.t('Hallo')+' <em></em></span>'; const em=$('titel').querySelector('em'); em.setAttribute('data-t-aus',''); em.textContent=String(r.anzeigename).toUpperCase()+'.' } })
    .catch(x=>{ if(x.code===404) melde('mEinladung',Sprache.t('Der Link ist ungültig oder abgelaufen. Bitte einen neuen Link anfordern.')) });
  $('fEinladung').onsubmit=async e=>{ e.preventDefault(); const a=$('neu1').value, b=$('neu2').value;
    if(a.length<8) return melde('mEinladung',Sprache.t('Das Passwort braucht mindestens 8 Zeichen.'),false,'neu1');
    if(a!==b) return melde('mEinladung',Sprache.t('Die beiden Passwörter stimmen nicht überein.'),false,'neu2');
    $('bEinladung').disabled=true; melde('mEinladung','');
    try{ const r=await Konto.einladungAnnehmen(token,a); melde('mEinladung',Sprache.t('Passwort gesetzt. Du wirst angemeldet.'),true);
      // If the server has already set the session, continue directly, otherwise to the normal login
      const ich=await Konto.ich(true); if(ich) setTimeout(weiter,700);
      else setTimeout(()=>{ history.replaceState(null,'',location.pathname+(q.get('rd')?'?rd='+encodeURIComponent(ziel):'')); $('fEinladung').hidden=true; ansichtenStarten(); if(r&&r.konto) $('benutzer').value=r.konto; $('passwort').focus() },900) }
    catch(x){ $('bEinladung').disabled=false;
      melde('mEinladung', x.code===429?Sprache.t('Zu viele Versuche. Bitte kurz warten.'):x.code===0?Sprache.t('Server nicht erreichbar. Bitte später nochmal.'):Sprache.t('Der Link ist ungültig oder abgelaufen. Bitte einen neuen Link anfordern.')) } };
} else {
  // Already logged in? Then continue straight away.
  Konto.ich(true).then(ich=>{ if(ich) weiter() });
  ansichtenStarten();
}

function ansichtenStarten(){
  $('bleiben').onclick=()=>{ const s=$('bleiben'); s.setAttribute('aria-checked',s.getAttribute('aria-checked')==='true'?'false':'true') };
  // Pairing and switcher: own view #koppeln (create a code on the logged-in device, enter it here). No password at the kiosk.
  $('zuKoppeln').onclick=()=>gehe('koppeln'); $('zuLogin').onclick=()=>gehe('anmelden'); $('zuAnmelden').onclick=()=>gehe('anmelden');
  $('kcode').oninput=()=>{ $('kcode').value=$('kcode').value.replace(/\D/g,'').slice(0,9).replace(/(\d{3})(?=\d)/g,'$1 ') };
  $('fKoppeln').onsubmit=async e=>{ e.preventDefault(); const c=$('kcode').value.replace(/\D/g,'');
    if(c.length!==9) return melde('mKoppeln',Sprache.t('Bitte den 9-stelligen Code eingeben.'),false,'kcode');
    $('bKoppeln').disabled=true; melde('mKoppeln','');
    try{ const r=await Konto.koppeln(c); melde('mKoppeln',Sprache.t('Gekoppelt als {name}',{name:String((r&&(r.anzeigename||r.konto))||'')}),true); setTimeout(weiter,1200) }
    catch(x){ $('bKoppeln').disabled=false; $('kcode').value=''; $('kcode').focus();
      melde('mKoppeln', x.code===429?Sprache.t('Zu viele Versuche. Bitte kurz warten.'):x.code===0?Sprache.t('Server nicht erreichbar. Bitte später nochmal.'):Sprache.t('Code falsch oder abgelaufen. Am anderen Gerät einen neuen Code erzeugen.')) } };
  nurZiffern('cCode'); nurZiffern('nCode');
  window.addEventListener('hashchange',ansichtAusAdresse); ansichtAusAdresse();

  $('fLogin').onsubmit=async e=>{ e.preventDefault(); const b=$('benutzer').value.trim(), p=$('passwort').value;
    if(!b||!p) return melde('mLogin',Sprache.t('Bitte Namen oder Mail-Adresse und Passwort eingeben.'),false,b?'passwort':'benutzer');
    $('bLogin').disabled=true; melde('mLogin','');
    try{ const r=await Konto.anmelden(b,p,$('bleiben').getAttribute('aria-checked')==='true');
      // Logged in during the grace period: the server cancelled the deletion; /profil shows the welcome-back banner
      if(r&&r.loeschung_abgebrochen){ try{ sessionStorage.setItem('tjkonto.willkommen','1'); sessionStorage.removeItem('tjkonto.loeschung') }catch(_){} location.replace('/profil'); return }
      try{ sessionStorage.removeItem('tjkonto.loeschung') }catch(_){}   // an old deletion date must not reappear on a later /login#deaktiviert
      weiter() }
    catch(x){ $('bLogin').disabled=false; $('passwort').value=''; $('passwort').focus();
      melde('mLogin', x.code===429?Sprache.t('Zu viele Versuche. Bitte kurz warten.'):x.code===0?Sprache.t('Server nicht erreichbar. Bitte später nochmal.'):Sprache.t('Anmeldung nicht möglich. Bitte Eingaben prüfen.')) } };

  // Register: name, mail + captcha → code by mail → password → account
  const requestCode=(m,button,entry)=>sende(m,button,Sprache.t('PRÜFE …'),()=>Konto.registrieren({...entry,zusatzinfo:$('rHp').value}));
  // The server sends the same person the next code after 60 s at the earliest: until then the button counts down instead of promising a mail
  const RESEND_WAIT_MS=60000, HOUR_MS=3600000, MAILS_PER_HOUR=3; let resendTimer=0;
  function waitUntil(end){ clearInterval(resendTimer);
    const label=left=>left<=0?Sprache.t('Neu anfordern'):left>60?Sprache.t('Neu anfordern in {minuten} min',{minuten:Math.ceil(left/60)}):Sprache.t('Neu anfordern in {sekunden} s',{sekunden:left});
    const tick=()=>{ const left=Math.ceil((end-Date.now())/1000); $('cAgain').disabled=left>0; $('cAgain').textContent=label(left); if(left<=0) clearInterval(resendTimer) };
    resendTimer=setInterval(tick,1000); tick() }
  // After the third mail to one address within an hour the server stays silent on purpose (it must not tell who has an account).
  // The page counts its own requests, so it can say so without asking the server.
  const requestsByMail=new Map();
  function announceCode(mail,text){ const key=mail.toLowerCase(), now=Date.now(), recent=(requestsByMail.get(key)||[]).filter(t=>now-t<HOUR_MS);
    const silent=recent.length>=MAILS_PER_HOUR, times=silent?recent:[...recent,now], last=times.length===MAILS_PER_HOUR;
    requestsByMail.set(key,times); waitUntil(last?times[0]+HOUR_MS:now+RESEND_WAIT_MS);
    if(silent) return melde('mCode',Sprache.t('Mehr als drei Codes pro Stunde schicken wir nicht. Es gilt der neueste, schau auch im Spam-Ordner nach.'));
    melde('mCode',last?Sprache.t('Wenn die Angaben stimmen, ist der dritte Code unterwegs. Mehr als drei pro Stunde schicken wir nicht.'):text,true) }
  $('fReg').onsubmit=async e=>{ e.preventDefault(); const name=$('rName').value.trim(), mail=$('rMail').value.trim();
    if(name.split(/\s+/).length<2) return melde('mReg',Sprache.t('Bitte Vor- und Nachnamen angeben.'),false,'rName');
    if(!mailOk(mail)) return melde('mReg',Sprache.t('Bitte eine gültige Mail-Adresse angeben.'),false,'rMail');
    const entry={name,mail};
    if(!await requestCode('mReg',$('bReg'),entry)) return;
    pending=entry;
    gehe('code'); announceCode(mail,Sprache.t('Wenn die Angaben stimmen, haben wir dir einen Code geschickt.')); $('cCode').focus() };
  $('cPwShow').onclick=()=>showPassword($('cPw').type==='password');
  // Without the details (after a reload) no code can be requested from here: back to the first step, with the address if one was typed
  function backToDetails(){ const mail=$('cMail').value.trim(); if(mail) $('rMail').value=mail; gehe('registrieren') }
  $('cAgain').onclick=async()=>{ if(!pending) return backToDetails();
    if(!await requestCode('mCode',$('cAgain'),pending)) return;
    $('cCode').value=''; announceCode(pending.mail,Sprache.t('Wenn die Angaben stimmen, ist ein neuer Code unterwegs. Es gilt der neueste.')); $('cCode').focus() };
  $('fCode').onsubmit=async e=>{ e.preventDefault(); const mail=$('cMail').value.trim(), code=$('cCode').value.trim(), password=$('cPw').value;
    if(!mailOk(mail)) return melde('mCode',Sprache.t('Bitte eine gültige Mail-Adresse angeben.'),false,'cMail');
    if(!codeOk(code)) return melde('mCode',Sprache.t('Der Code hat 6 Ziffern.'),false,'cCode');
    if(password.length<8) return melde('mCode',Sprache.t('Das Passwort braucht mindestens 8 Zeichen.'),false,'cPw');
    const name=pending?pending.name:undefined;   // left out of the request when unknown
    const r=await sende('mCode',$('bCode'),Sprache.t('PRÜFE …'),()=>Konto.registrierungBestaetigen(mail,code,name,password));
    if(r) { pending=null; clearPassword(); weiter() } };

  // Forgotten password: identifier + captcha → code by mail → new password
  $('fVergessen').onsubmit=async e=>{ e.preventDefault(); const k=$('vKennung').value.trim();
    if(!k) return melde('mVergessen',Sprache.t('Bitte Namen oder Mail-Adresse angeben.'),false,'vKennung');
    if(k.includes('@')&&!mailOk(k)) return melde('mVergessen',Sprache.t('Bitte eine gültige Mail-Adresse angeben.'),false,'vKennung');
    const r=await sende('mVergessen',$('bVergessen'),Sprache.t('PRÜFE …'),()=>Konto.passwortVergessen(k,null,$('vHp').value));
    if(!r) return;
    $('nMail').value=k.includes('@')?k:''; $('nBenutzer').value=k.includes('@')?'':k; gehe('neu'); melde('mPwNeu',Sprache.t('Wenn es ein Konto mit Mail-Adresse gibt, haben wir dir einen Code geschickt.'),true); $(k.includes('@')?'nCode':'nMail').focus() };
  $('fPwNeu').onsubmit=async e=>{ e.preventDefault(); const mail=$('nMail').value.trim(), code=$('nCode').value.trim(), a=$('nPw1').value, b=$('nPw2').value;
    if(!mailOk(mail)) return melde('mPwNeu',Sprache.t('Bitte die Mail-Adresse des Kontos angeben.'),false,'nMail');
    if(!codeOk(code)) return melde('mPwNeu',Sprache.t('Der Code hat 6 Ziffern.'),false,'nCode');
    if(a.length<8) return melde('mPwNeu',Sprache.t('Das Passwort braucht mindestens 8 Zeichen.'),false,'nPw1');
    if(a!==b) return melde('mPwNeu',Sprache.t('Die beiden Passwörter stimmen nicht überein.'),false,'nPw2');
    const r=await sende('mPwNeu',$('bPwNeu'),Sprache.t('PRÜFE …'),()=>Konto.passwortNeu(mail,code,a));
    if(!r) return;
    const j=r.wert, konto=j&&j.konto?String(j.konto):'';
    if(konto) $('nBenutzer').value=konto;   // the password manager assigns the new password to this account
    $('nPw1').value=''; $('nPw2').value=''; $('nCode').value='';
    // Log in directly with the new password: otherwise Chrome fills the old saved password into the login field.
    if(konto){ $('bPwNeu').disabled=true;
      try{ await Konto.anmelden(konto,a,$('bleiben').getAttribute('aria-checked')==='true');
        // On reset Chrome otherwise takes the mail address as the user name (the hidden field is still empty on submit) and leaves the old password in place.
        try{ if(window.PasswordCredential) await navigator.credentials.store(new PasswordCredential({id:konto,password:a})) }catch(_){}
        return weiter() }
      catch(x){ $('bPwNeu').disabled=false; gehe('anmelden'); $('benutzer').value=konto;
        return melde('mLogin', x.code===429?Sprache.t('Zu viele Versuche. Bitte kurz warten.'):x.code===0?Sprache.t('Server nicht erreichbar. Bitte später nochmal.'):Sprache.t('Passwort geändert. Bitte melde dich neu an.'), x.code!==429&&x.code!==0) } }
    gehe('anmelden');
    melde('mLogin',Sprache.t('Passwort geändert. Bitte melde dich neu an.'),true); $('passwort').focus() };
}
