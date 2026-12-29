// SPDX-License-Identifier: AGPL-3.0-or-later
"use strict";
/* Profile page, shared basics: loaded before the other profile scripts (statistics, settings, page). */
const $=id=>document.getElementById(id);
const komma=(v,n=1)=>v==null||isNaN(v)?'–':Sprache.zahl(+v,{minimumFractionDigits:n,maximumFractionDigits:n,useGrouping:false});
let ICH=null, KONTEN=[];
// Players on the PC: admins assign only their own account and guests of this device (approvals from Konto.gast, remembered in the browser), never foreign accounts
function zuordKonten(konten,ich,gaeste,jetzt){ const alle=Array.isArray(konten)?konten:[];
  const liste=ich.admin?alle.filter(k=>k.name===ich.konto||(gaeste&&typeof gaeste[k.name]==='number'&&jetzt<gaeste[k.name])):alle;
  return liste.some(k=>k.name===ich.konto)?liste:[{name:ich.konto,anzeigename:ich.anzeigename||ich.konto}].concat(liste) }
function gaesteLesen(){ try{ const m=JSON.parse(localStorage.getItem('tjkonto.gaeste')||'{}'); return m&&typeof m==='object'?m:{} }catch(e){ return {} } }

// ---------- Window ----------
function offen(id){ document.getElementById(id).classList.add('an') }   // dialog-baustein.js sets the focus
function zu(id){ if(id==='dlgLoeschen'&&loLaeuft) return;   // a running delete must not lose its error message in a closed dialog
  if(id==='dlgProfil') dateiVerwerfen();
  document.getElementById(id).classList.remove('an'); if(id==='dlgFreund') feLeeren(); if(id==='dlgFreundAnnehmen') faToken='' }
document.querySelectorAll('.schleier').forEach(s=>s.addEventListener('click',e=>{ if(e.target===s||e.target.closest('[data-zu]')) zu(s.id) }));
// Esc, focus trap and focus return: assets/dialog-baustein.js

function ael(tag,klasse,text){ const e=document.createElement(tag); if(klasse) e.className=klasse; if(text!=null) e.textContent=String(text); return e }
// Icon from the hidden symbol sheet in profil.html
function symbol(name){ const NS='http://www.w3.org/2000/svg', s=document.createElementNS(NS,'svg'), u=document.createElementNS(NS,'use');
  u.setAttribute('href','#i-'+name); s.setAttribute('aria-hidden','true'); s.appendChild(u); return s }
