// SPDX-License-Identifier: AGPL-3.0-or-later

"use strict";
const $=id=>document.getElementById(id);
const uhr=ms=>Sprache.datum(ms,{hour:'2-digit',minute:'2-digit'});
const gruppiert=c=>String(c||'').replace(/\D/g,'').slice(0,9).replace(/(\d{3})(?=\d)/g,'$1 ');
const ziffern=()=>$('code').value.replace(/\D/g,'');
const ohneText=e=>!e.message||/^HTTP \d+$/.test(e.message);   // Answer without JSON text, e.g. 401 from nginx
const fehlerText=e=>e.code===0?Sprache.t('Server nicht erreichbar. Bitte später nochmal.'):e.code===401&&(e.message==='abgemeldet'||ohneText(e))?Sprache.t('Du bist abgemeldet. Bitte melde dich neu an.')
  :(!ohneText(e)?e.message:Sprache.t('Das hat nicht geklappt. Bitte später nochmal.'));
// Code from the address (#c=123456789). The fragment never goes to the server.
const codeAusAdresse=()=>{ const m=/(?:^|&)c=(\d{9})(?:&|$)/.exec(location.hash.slice(1)); return m?m[1]:'' };
const hashWeg=()=>{ try{ history.replaceState(null,'',location.pathname+location.search) }catch(e){} };

async function freigabenLaden(){
  let liste=[]; $('mListe').textContent='';
  try{ const j=await Konto.gast.freigaben(); liste=(j&&j.freigaben)||[] }catch(e){ $('mListe').textContent=fehlerText(e) }
  const box=$('freigaben'); box.textContent='';
  $('freigabenBox').hidden=!liste.length&&!$('mListe').textContent;
  liste.forEach(f=>{
    const z=document.createElement('div'); z.className='freigabe';
    const wer=document.createElement('div'); wer.className='wer';
    const b=document.createElement('b'); b.setAttribute('data-t-aus',''); b.textContent=f.anzeigename||f.gastgeber;
    const s=document.createElement('small'); s.textContent=Sprache.t('BIS {zeit} UHR',{zeit:uhr(f.bis)});
    wer.append(b,s);
    const k=document.createElement('button'); k.type='button'; k.className='knopf klein'; k.textContent=Sprache.t('BEENDEN');
    k.setAttribute('aria-label',Sprache.t('Freigabe für {name} beenden',{name:f.anzeigename||f.gastgeber}));
    k.onclick=async()=>{ k.disabled=true; try{ await Konto.gast.beenden(f.gastgeber) }catch(e){ $('mListe').textContent=fehlerText(e); k.disabled=false; return } freigabenLaden() };
    z.append(wer,k); box.appendChild(z) });
}

$('code').oninput=()=>{ $('code').value=gruppiert($('code').value); $('mCode').textContent='' };
$('fCode').onsubmit=async e=>{ e.preventDefault();
  const c=ziffern(); if(c.length!==9) return $('mCode').textContent=Sprache.t('Der Code hat 9 Ziffern.');
  $('bOk').disabled=true; $('mCode').textContent='';
  try{
    const j=await Konto.gast.annehmen(c);
    const name=(j&&j.gastgeber&&(j.gastgeber.anzeigename||j.gastgeber.name))||Sprache.t('deinem Freund');
    const box=$('erfolg'); box.textContent='';
    const b=document.createElement('b'); b.textContent=name;
    const bis=j&&j.bis?Sprache.t('{zeit} Uhr',{zeit:uhr(j.bis)}):Sprache.t('in 12 Stunden');
    const teile=Sprache.t('Du spielst bei {name} mit. Deine Statistik läuft bis {bis} in dein Konto.',{name:'\u0000',bis}).split('\u0000');   // Name in bold, word order per language
    box.append(teile[0],b,teile[1]||'');
    box.hidden=false; $('code').value=''; hashWeg(); await freigabenLaden() }
  catch(x){ $('mCode').textContent=fehlerText(x) }
  finally{ $('bOk').disabled=false } };

(async()=>{
  if(!Konto.aktiv){ $('offline').hidden=false; return }
  const ich=await Konto.ich(true);
  if(!ich&&Konto.ichFehler()!=null){ $('verbindung').hidden=false; Zustand.fehler($('verbindungKarte'),{code:Konto.ichFehler(),erneut:()=>location.reload()}); return }   // server down or offline: not "logged out"
  if(!ich){ $('anmelden').href='/login?rd='+encodeURIComponent('/gast')+(codeAusAdresse()?'#c='+codeAusAdresse():''); $('abgemeldet').hidden=false; return }
  $('wer').textContent=String(ich.anzeigename||ich.konto||'').toUpperCase();
  $('angemeldet').hidden=false;
  const c=codeAusAdresse(); if(c){ $('code').value=gruppiert(c); $('bOk').focus() } else $('code').focus();
  freigabenLaden() })();
