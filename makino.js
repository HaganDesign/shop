"use strict";
// F-035 daily maintenance sign-off (Makino) - online log, same storage and passwords as the F-031 log.
// The page is public and holds no records. The log is one JSON file in a private GitHub repo, read and written with a
// token that only reaches that repo. The token is stored here encrypted with the shop password (config.js), and
// "Remember me" keeps the unlocked token on this device only. Every save is a commit, so GitHub keeps the full history.

const APP="F-035 Daily Maintenance Log";
const $=id=>document.getElementById(id);
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);
const today=()=>{const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0")};
const fmtDate=s=>{const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(s||"");return m?`${+m[2]}/${+m[3]}/${m[1]}`:esc(s)};
const say=(el,cls,txt)=>{el.innerHTML=txt?`<div class="msg ${cls}">${txt}</div>`:"";};
const LS={get:k=>{try{return localStorage.getItem(k)}catch(e){return null}},set:(k,v)=>{try{localStorage.setItem(k,v)}catch(e){}},del:k=>{try{localStorage.removeItem(k)}catch(e){}}};
const CFG=window.F031_CONFIG||null;
const LOG_PATH=(CFG&&CFG.makinoPath)||"f035-makino-log.json";

// ---------- the shared log ----------
function blank(){ return {app:APP,v:1,machines:[],form:"F-035",rev:"-",title:"Makino Maintenance Log",entries:[],deleted:[]}; }
let D=blank(), SHA=null, TOKEN=null;
const mySign=()=>LS.get("f031sign")||"";
const nowHM=()=>{ const d=new Date(); return String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0"); };
const fmtTime=t=>{ const m=/^(\d{1,2}):(\d{2})$/.exec(t||""); if(!m) return esc(t||""); const h=+m[1]; return `${h%12||12}:${m[2]} ${h<12?"AM":"PM"}`; };
const shortDate=s=>{ const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(s||""); return m?`${+m[2]}-${+m[3]}-${m[1].slice(2)}`:esc(s); };   // 8-20-26, like the paper
const dayName=s=>{ const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(s||""); return m?["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][new Date(+m[1],+m[2]-1,+m[3]).getDay()]:""; };
const machName=id=>(D.machines.find(m=>m.id===id)||{}).name||"(removed machine)";
const sorted=mid=>D.entries.filter(e=>e.mach===mid).sort((a,b)=>(a.date<b.date?-1:a.date>b.date?1:0)||((a.time||"")<(b.time||"")?-1:(a.time||"")>(b.time||"")?1:0)||(a.at<b.at?-1:1));

// ---------- GitHub ----------
const b64e=s=>{ const b=new TextEncoder().encode(s); let t=""; for(let i=0;i<b.length;i+=0x8000) t+=String.fromCharCode.apply(null,b.subarray(i,i+0x8000)); return btoa(t); };
const b64d=s=>new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g,"")),c=>c.charCodeAt(0)));
const api=(path,opt={})=>fetch(`https://api.github.com/repos/${CFG.owner}/${CFG.repo}/${path}`,{...opt,headers:{"Authorization":"Bearer "+TOKEN,"Accept":"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28",...(opt.headers||{})}});
// Files over 1 MB: GitHub's normal read returns no content for them, so read through the "object" form
// (gives the sha and, for small files, the content) and fetch big ones as a raw blob (good to 100 MB).
const OBJ={"Accept":"application/vnd.github.object"};
async function jText(j){ if(j.encoding!=="none") return b64d(j.content||"");
  const b=await api(`git/blobs/${j.sha}`,{cache:"no-store",headers:{"Accept":"application/vnd.github.raw+json"}});
  if(b.status===401||b.status===403) throw Object.assign(new Error("auth"),{auth:true});
  if(!b.ok) throw new Error("GitHub answered "+b.status); return await b.text(); }
let SH=null;   // shop-wide settings (Shop settings page): company name, logo, QR logo shape
async function pullShop(){ try{ const r=await api(`contents/${encodeURIComponent(window.SHOP_SETTINGS_PATH||"shop-settings.json")}?ref=${encodeURIComponent(CFG.branch||"main")}&t=${Date.now()}`,{cache:"no-store",headers:OBJ});
  if(!r.ok) return null; const j=await r.json(); return JSON.parse(await jText(j)); }catch(e){ return null; } }
async function pull(){ // read the log; a missing file is an empty log
  pullShop().then(s=>{ if(window.devBlocked&&window.devBlocked(s)) return; SH=s; if(TOKEN&&!$("app").hidden) showBrand(); });
  const r=await api(`contents/${encodeURIComponent(LOG_PATH).replace(/%2F/g,"/")}?ref=${encodeURIComponent(CFG.branch||"main")}&t=${Date.now()}`,{cache:"no-store",headers:OBJ});
  if(r.status===404) return {d:blank(),sha:null};
  if(r.status===401||r.status===403) throw Object.assign(new Error("auth"),{auth:true});
  if(!r.ok) throw new Error("GitHub answered "+r.status);
  const j=await r.json(); let d; try{ d=JSON.parse(await jText(j)); }catch(e){ throw new Error("The log file on GitHub isn't readable."); }
  return {d:Object.assign(blank(),d),sha:j.sha};
}
async function push(d,sha,msg){
  const body={message:msg,content:b64e(JSON.stringify(d,null,1)),branch:CFG.branch||"main"}; if(sha) body.sha=sha;
  const r=await api(`contents/${encodeURIComponent(LOG_PATH).replace(/%2F/g,"/")}`,{method:"PUT",body:JSON.stringify(body),headers:{"Content-Type":"application/json"}});
  if(r.status===409||r.status===422) return null;          // someone saved first: pull and apply again
  if(r.status===401||r.status===403) throw Object.assign(new Error("auth"),{auth:true});
  if(!r.ok) throw new Error("GitHub answered "+r.status);
  return (await r.json()).content.sha;
}
// every change is a small function applied to the newest log; if another device saved in between, it's applied again on top of theirs
let busy=false;
// saves line up one after another, so a change made while another is still saving is never lost
let saveChain=Promise.resolve();
function commit(op,msg){ const p=saveChain.then(()=>commitNow(op,msg)); saveChain=p.catch(()=>{}); return p; }
async function commitNow(op,msg){
  busy=true; document.body.classList.add("busy"); setSync("Saving...");
  try{
    for(let tries=0;tries<4;tries++){
      const {d,sha}=tries?await pull():{d:JSON.parse(JSON.stringify(D)),sha:SHA};
      const snap=window.devBefore?window.devBefore(d):null; if(op(d)===false) return false; if(snap) window.devStamp(snap,d);
      const ns=await push(d,sha,msg);
      if(ns){ D=d; SHA=ns; setSync(); renderAll(); return true; }
    }
    throw new Error("The log kept changing while saving. Try again.");
  }catch(e){ failed(e); return false; }
  finally{ busy=false; document.body.classList.remove("busy"); }
}
async function refresh(quiet){
  if(busy||!TOKEN) return; try{ const {d,sha}=await pull(); if(sha!==SHA){ D=d; SHA=sha; renderAll(); } setSync(); }
  catch(e){ if(!quiet) failed(e); else setSync("Couldn't reach the log. Check the Wi-Fi."); }
}
function failed(e){
  if(e&&e.auth){ TOKEN=null; LS.del("f031token"); showLock("The log refused this device's key, probably because the key was changed. Enter the shop password again."); return; }
  setSync(`<span style="color:var(--bad)">Not saved: ${esc(e&&e.message||e)}. Nothing was lost on this screen; try again.</span>`);
}
function setSync(t){ $("syncLine").innerHTML=t||`Online log &middot; up to date ${new Date().toLocaleTimeString([], {hour:"numeric",minute:"2-digit"})} &middot; <a href="#" id="syncNow">refresh</a>`;
  const a=$("syncNow"); if(a) a.onclick=ev=>{ev.preventDefault();refresh(false);}; }

// ---------- unlock ----------
async function unlockToken(pw){ const L=CFG.lock, u=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
  const base=await crypto.subtle.importKey("raw",new TextEncoder().encode(pw),"PBKDF2",false,["deriveKey"]);
  const key=await crypto.subtle.deriveKey({name:"PBKDF2",salt:u(L.salt),iterations:L.iter,hash:"SHA-256"},base,{name:"AES-GCM",length:256},false,["decrypt"]);
  return new TextDecoder().decode(await crypto.subtle.decrypt({name:"AES-GCM",iv:u(L.iv)},key,u(L.ct))); }
// settings (machines, buttons, form, import) need the admin password; its check value is in config.js, which the shop key can't change
let adminOK=false;
async function adminHash(pw){ const A=CFG.admin, u=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
  const base=await crypto.subtle.importKey("raw",new TextEncoder().encode(pw),"PBKDF2",false,["deriveBits"]);
  const bits=new Uint8Array(await crypto.subtle.deriveBits({name:"PBKDF2",salt:u(A.salt),iterations:A.iter,hash:"SHA-256"},base,256));
  return btoa(String.fromCharCode(...bits)); }
function adminView(){ $("sAdminLock").hidden=adminOK; $("sAdmin").hidden=!adminOK; document.querySelectorAll(".adminOnly").forEach(e=>e.hidden=!adminOK); }
function showLock(msg){ try{ const c=JSON.parse(LS.get("f031brand")||"null"); if(c&&!TOKEN){ const k=D; D=Object.assign(blank(),c); showBrand(); D=k; } }catch(e){} $("app").hidden=true; $("lockScreen").hidden=false; say($("lkMsg"),msg?"warn":"",msg||""); setTimeout(()=>$("lkPw").focus(),50); }
async function open_(){ $("lockScreen").hidden=true; $("app").hidden=false; setSync("Loading the log...");
  try{ const {d,sha}=await pull(); D=d; SHA=sha; setSync(); renderAll(); pickFromLink();
    if(!D.machines.length){ document.querySelector('nav button[data-tab="setup"]').click(); say($("sMsg"),"warn",adminOK?"First time here: add your machines, then go to Today.":"No machines yet. Unlock settings with the admin password to add them."); } }
  catch(e){ failed(e); } }
$("sAdGo").addEventListener("click",async()=>{ const pw=$("sAdPw").value; if(!pw) return;
  const h=await adminHash(pw); if(h!==CFG.admin.hash) return say($("sAdMsg"),"bad","That isn't the admin password.");
  adminOK=true; $("sAdPw").value=""; hidePw(); say($("sAdMsg")); if($("sAdKeep").checked) LS.set("f031admin",h); adminView(); renderSetup(); });
$("sAdPw").addEventListener("keydown",e=>{ if(e.key==="Enter") $("sAdGo").click(); });
$("sAdLock").addEventListener("click",()=>{ adminOK=false; LS.del("f031admin"); adminView(); say($("sMsg")); });
$("lkGo").addEventListener("click",async()=>{ const pw=$("lkPw").value; if(!pw) return;
  try{ TOKEN=await unlockToken(pw); }catch(e){ return say($("lkMsg"),"bad","That isn't the shop password."); }
  if($("lkRemember").checked) LS.set("f031token",TOKEN); $("lkPw").value=""; hidePw(); open_(); });
$("lkPw").addEventListener("keydown",e=>{ if(e.key==="Enter") $("lkGo").click(); });
$("sForget").addEventListener("click",()=>{ LS.del("f031token"); TOKEN=null; showLock("Signed out on this device."); });

// ---------- tabs ----------
document.querySelectorAll("nav button").forEach(b=>b.addEventListener("click",()=>{
  document.querySelectorAll("nav button").forEach(x=>x.classList.toggle("on",x===b));
  ["entry","records","setup"].forEach(t=>$("tab-"+t).hidden=t!==b.dataset.tab);
  renderAll();
}));
function fillMach(sel,keep){ const cur=keep||sel.value||LS.get("f035mach");
  sel.innerHTML=D.machines.length?D.machines.map(m=>`<option value="${esc(m.id)}">${esc(m.name)}</option>`).join(""):`<option value="">Add a machine in Setup first</option>`;
  if(D.machines.some(m=>m.id===cur)) sel.value=cur; }

// ---------- today: sign off ----------
let editId=null;
function rowHtml(e,act){ return `<tr><td class="mono">${fmtDate(e.date)}</td><td>${dayName(e.date)}</td><td class="mono">${fmtTime(e.time)}</td><td>${esc(e.sign)}</td><td>${esc(e.note)}${e.ed?` <span class="hint">(edited)</span>`:""}</td>${act?`<td style="white-space:nowrap"><button type="button" class="btn alt small" data-edit="${esc(e.id)}">Edit</button> <button type="button" class="btn danger small" data-del="${esc(e.id)}">Delete</button></td>`:""}</tr>`; }
function renderEntry(){ fillMach($("eMach"));
  if(!$("eDate").value) $("eDate").value=today();
  if(!$("eSign").value) $("eSign").value=mySign();
  const mid=$("eMach").value, L=sorted(mid), t=L.filter(e=>e.date===today()), last=L[L.length-1];
  $("eStatus").innerHTML=!mid?"":t.length?`<div class="msg good"><b>Signed off today</b> by ${t.map(e=>`${esc(e.sign)} at ${fmtTime(e.time)}`).join(", ")}.</div>`
    :`<div class="msg warn"><b>Not signed off yet today.</b>${last?` Last sign-off: ${dayName(last.date)} ${fmtDate(last.date)} by ${esc(last.sign)}.`:""}</div>`;
  const R=D.entries.filter(e=>e.mach===mid).sort((a,b)=>(a.ed||a.at||"")<(b.ed||b.at||"")?1:-1).slice(0,5);
  $("eRecent").innerHTML=R.length?R.map(e=>rowHtml(e,false)).join(""):`<tr><td colspan="5" class="hint">No sign-offs yet for this machine.</td></tr>`; }
$("eMach").addEventListener("change",()=>{ LS.set("f035mach",$("eMach").value); $("rMach").value=$("eMach").value; if(!editId) say($("eMsg")); renderEntry(); });
function editMode(on){ $("eSave").textContent=on?"Save changes":"Sign off"; $("eCancel").hidden=!on; document.querySelector('nav button[data-tab="entry"]').textContent=on?"Edit":"Today"; }
function startEdit(id){ const e=D.entries.find(x=>x.id===id); if(!e) return; editId=id; document.querySelector('nav button[data-tab="entry"]').click();
  $("eMach").value=e.mach; $("eDate").value=e.date; $("eTime").value=e.time||""; $("eSign").value=e.sign; $("eNote").value=e.note||""; editMode(true);
  say($("eMsg"),"warn",`Editing the ${fmtDate(e.date)} sign-off by ${esc(e.sign)}. Change what you need and tap Save changes.`); window.scrollTo(0,0); }
function stopEdit(){ editId=null; editMode(false); $("eNote").value=""; $("eTime").value=""; $("eDate").value=today(); $("eSign").value=mySign(); }
$("eCancel").addEventListener("click",()=>{ stopEdit(); say($("eMsg")); renderEntry(); });
$("eSave").addEventListener("click",async()=>{
  const mach=$("eMach").value, date=$("eDate").value, tIn=$("eTime").value.trim(), sign=$("eSign").value.trim().toUpperCase(), note=$("eNote").value.trim();
  if(!mach) return say($("eMsg"),"bad","Add a machine in Setup first.");
  if(!date) return say($("eMsg"),"bad","Enter the date.");
  if(tIn&&!/^\d{1,2}:\d{2}$/.test(tIn)) return say($("eMsg"),"bad","Enter the time like 7:30, or leave it blank for now.");
  if(!sign) return say($("eMsg"),"bad","Enter your initials.");
  const time=tIn?tIn.padStart(5,"0"):editId?((D.entries.find(x=>x.id===editId)||{}).time||""):date===today()?nowHM():"";   // an earlier day with no time typed stays blank
  const dup=D.entries.find(e=>e.mach===mach&&e.date===date&&e.id!==editId);
  if(dup&&!note&&!confirm(`${machName(mach)} was already signed off on ${fmtDate(date)} by ${dup.sign}. Sign it again anyway?`)) return;
  if(!mySign()) LS.set("f031sign",sign);
  const now=new Date().toISOString(), id=editId;
  const ok=await commit(d=>{
    if(id){ const e=d.entries.find(x=>x.id===id); if(!e) return false;
      (e.hist=e.hist||[]).push({mach:e.mach,date:e.date,time:e.time,sign:e.sign,note:e.note,ed:e.ed||e.at});
      Object.assign(e,{mach,date,time,sign,note,ed:now}); }
    else d.entries.push({id:uid(),mach,date,time,sign,note,at:now});
  },`${id?"Edit":"Sign-off"}: ${machName(mach)} ${fmtDate(date)} ${sign}`);
  if(!ok) return;
  if(id){ stopEdit(); say($("eMsg"),"good",`Changes saved: ${esc(machName(mach))}, ${fmtDate(date)}.`); }
  else { $("eNote").value=""; $("eTime").value=""; say($("eMsg"),"good",`Signed off: ${esc(machName(mach))}, ${dayName(date)} ${fmtDate(date)}${time?` at ${fmtTime(time)}`:""}, ${esc(sign)}.`); }
  if(D.machines.some(m=>m.id===mach)) $("rMach").value=mach;
  renderEntry();
});

// ---------- records ----------
// Records shows the newest few unless dates are picked, so it never turns into one long scroll
let rLimit=31;
function renderRecords(){ fillMach($("rMach")); const fr=$("pFrom").value, to=$("pTo").value, ranged=!!(fr||to);
  const L=sorted($("rMach").value).filter(e=>(!fr||e.date>=fr)&&(!to||e.date<=to)).reverse(), shown=ranged?L:L.slice(0,rLimit), n=L.length, pl=k=>`${k} sign-off${k===1?"":"s"}`;
  $("rInfo").textContent=ranged?`${pl(n)} from ${fr?fmtDate(fr):"the first one"} to ${to?fmtDate(to):"the latest"}, newest first.`:n>shown.length?`The newest ${shown.length} of ${pl(n)}, newest first. Pick dates above to see a stretch, like everything since the last audit.`:`${pl(n)}, newest first.`;
  $("rMore").innerHTML=!ranged&&n>shown.length?`<button type="button" class="btn alt small" id="rOlder">Show ${Math.min(31,n-shown.length)} older</button>`:"";
  if($("rOlder")) $("rOlder").onclick=()=>{ rLimit+=31; renderRecords(); };
  $("rBody").innerHTML=shown.length?shown.map(e=>rowHtml(e,true)).join(""):`<tr><td colspan="6" class="hint">${ranged?"No sign-offs in those dates.":"No sign-offs for this machine."}</td></tr>`;
  $("rBody").querySelectorAll("[data-edit]").forEach(b=>b.addEventListener("click",()=>startEdit(b.dataset.edit)));
  $("rBody").querySelectorAll("[data-del]").forEach(b=>b.addEventListener("click",async()=>{ const e=D.entries.find(x=>x.id===b.dataset.del); if(!e) return;
    if(!confirm(`Delete the ${fmtDate(e.date)} sign-off by ${e.sign}? It stays in the log's history on GitHub.`)) return;
    if(await commit(d=>{ d.entries=d.entries.filter(x=>x.id!==e.id); if(!d.deleted.includes(e.id)) d.deleted.push(e.id); },`Delete: ${machName(e.mach)} ${fmtDate(e.date)} ${e.sign}`)) say($("rMsg"),"good","Deleted."); })); }
$("rMach").addEventListener("change",()=>{ rLimit=31; renderRecords(); });
["pFrom","pTo"].forEach(k=>$(k).addEventListener("change",renderRecords));

// ---------- print: each page filled by measuring ----------
const PAGE_H=9.6*96;
function sheetsFor(mid,meas){ const fr=$("pFrom").value, to=$("pTo").value, L=sorted(mid).filter(e=>(!fr||e.date>=fr)&&(!to||e.date<=to)), m=D.machines.find(x=>x.id===mid)||{};
  const rng=fr||to?`${fr?fmtDate(fr):"first entry"} to ${to?fmtDate(to):"latest entry"}`:"";
  const row=e=>`<tr><td>${shortDate(e.date)}</td><td>${dayName(e.date)}</td><td>${esc(e.sign)}</td><td>${esc(e.note)}</td></tr>`;
  const empty="<tr><td></td><td></td><td></td><td></td></tr>";
  const shell=()=>{ const d=document.createElement("div"); d.className="sheet"; d.innerHTML=`<div class="hd"><span class="ttl">${esc(D.title||"Makino Maintenance Log")}</span></div>
    <div class="mach">MACHINE: <b>${esc((m.serial||"").trim()||m.name||"")}</b></div>
    <table><colgroup><col style="width:14%"><col style="width:10%"><col style="width:11%"><col style="width:65%"></colgroup>
    <tbody><tr><th>DATE</th><th>Day</th><th>SIGN</th><th>COMMENTS / NOTABLE MAINTENANCE</th></tr></tbody></table>
    <div class="ftr"><span>${esc(D.form)} Rev ${esc(D.rev)}</span><span class="pg">${rng?esc(rng)+" &nbsp; ":""}Page 0 of 0</span><span>Confidential and Proprietary</span></div>`; meas.appendChild(d); return d; };
  const pages=[]; let pg=shell(), tb=pg.querySelector("tbody"), n=0; pages.push(pg);
  L.forEach(e=>{ tb.insertAdjacentHTML("beforeend",row(e)); n++;
    if(pg.offsetHeight>PAGE_H&&n>1){ tb.lastElementChild.remove(); pg=shell(); tb=pg.querySelector("tbody"); pages.push(pg); tb.insertAdjacentHTML("beforeend",row(e)); n=1; } });
  pages.forEach(p=>{ const b=p.querySelector("tbody"); for(;;){ b.insertAdjacentHTML("beforeend",empty); if(p.offsetHeight>PAGE_H){ b.lastElementChild.remove(); break; } } });
  pages.forEach((p,i)=>{ const t=p.querySelector(".pg"); t.innerHTML=t.innerHTML.replace("Page 0 of 0",`Page ${i+1} of ${pages.length}`); });
  return pages.map(p=>p.outerHTML).join(""); }
function sheetHtml(mid){ const meas=document.createElement("div"); meas.className="measure"; document.body.appendChild(meas); try{ return sheetsFor(mid,meas); } finally{ meas.remove(); } }
function doPrint(ids){ if(!ids.length) return say($("rMsg"),"bad","Add a machine in Setup first."); $("printArea").innerHTML=ids.map(sheetHtml).join(""); window.print(); }
$("pOne").addEventListener("click",()=>doPrint($("rMach").value?[$("rMach").value]:[]));
$("pAll").addEventListener("click",()=>doPrint(D.machines.map(m=>m.id)));
$("xSave").addEventListener("click",()=>{ const blob=new Blob([JSON.stringify(D,null,1)],{type:"application/json"}), a=document.createElement("a");
  a.href=URL.createObjectURL(blob); a.download=`${D.form||"F-035"}_log_${today()}.json`; document.body.appendChild(a); a.click(); setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove();},1500);
  say($("xMsg"),"good",`Saved a backup of ${D.entries.length} sign-off${D.entries.length===1?"":"s"}.`); });

// ---------- setup ----------
function renderSetup(){
  adminView(); $("sSign").value=mySign(); formNav($("formLine"),D.rev); if(!adminOK) return;
  const ud=(i,n)=>`<button type="button" class="btn alt small" data-up="${i}" aria-label="Move up"${i?"":" disabled"}>&#9650;</button><button type="button" class="btn alt small" data-dn="${i}" aria-label="Move down"${i<n-1?"":" disabled"}>&#9660;</button>`;
  $("sMach").innerHTML=D.machines.map((m,i)=>`<div class="item">${ud(i,D.machines.length)}<input data-mi="${i}" value="${esc(m.name)}" aria-label="Machine name"><button type="button" class="btn danger small" data-mdel="${i}">Remove</button></div><div class="shows">Serial (prints after MACHINE:): <input data-ms="${i}" value="${esc(m.serial||"")}" aria-label="Serial number for ${esc(m.name)}" class="tybox" placeholder="e.g. W150908"></div>`).join("")||`<p class="hint">No machines yet.</p>`;
  $("sForm").value=D.form; $("sRev").value=D.rev; $("sTitle").value=D.title||"";
  const S=(op,msg)=>adminOK?commit(op,msg):(adminView(),false);
  document.querySelectorAll("#sMach [data-up],#sMach [data-dn]").forEach(b=>b.addEventListener("click",()=>{ const up=!!b.dataset.up, i=+(b.dataset.up||b.dataset.dn), key=D.machines[i].id;
    S(d=>{ const x=d.machines.findIndex(m=>m.id===key), y=x+(up?-1:1); if(x<0||y<0||y>=d.machines.length) return false; [d.machines[x],d.machines[y]]=[d.machines[y],d.machines[x]]; },"Setup: reorder"); }));
  $("sMach").querySelectorAll("[data-mi]").forEach(el=>el.addEventListener("change",()=>{ const m=D.machines[+el.dataset.mi], v=el.value.trim(); if(!v){ el.value=m.name; return; }
    S(d=>{ const x=d.machines.find(q=>q.id===m.id); if(!x) return false; x.name=v; },`Setup: rename machine to ${v}`); }));
  $("sMach").querySelectorAll("[data-ms]").forEach(el=>el.addEventListener("change",()=>{ const m=D.machines[+el.dataset.ms], v=el.value.trim();
    S(d=>{ const x=d.machines.find(q=>q.id===m.id); if(!x) return false; x.serial=v; },`Setup: ${m.name} serial ${v}`); }));
  $("sMach").querySelectorAll("[data-mdel]").forEach(b=>b.addEventListener("click",()=>{ const m=D.machines[+b.dataset.mdel], n=D.entries.filter(e=>e.mach===m.id).length;
    if(n) return say($("sMsg"),"bad",`${esc(m.name)} has ${n} sign-off${n===1?"":"s"}, so it stays. Rename it instead if it changed.`);
    S(d=>{ d.machines=d.machines.filter(q=>q.id!==m.id); },`Setup: remove machine ${m.name}`); }));
}
$("sMachAdd").addEventListener("click",async()=>{ if(!adminOK) return adminView(); const ok=await commit(d=>{ d.machines.push({id:uid(),name:"New machine",serial:""}); },"Setup: add machine");
  if(!ok) return; const ins=$("sMach").querySelectorAll("[data-mi]"), i=ins[ins.length-1]; if(i){ i.focus(); i.select(); } });
$("sSign").addEventListener("change",()=>{ LS.set("f031sign",$("sSign").value.trim().toUpperCase()); if(!editId) $("eSign").value=mySign(); });
$("sForm").addEventListener("change",()=>{ if(!adminOK) return; const v=$("sForm").value.trim()||"F-035"; commit(d=>{ d.form=v; },"Setup: form ID"); });
$("sRev").addEventListener("change",()=>{ if(!adminOK) return; const v=$("sRev").value.trim()||"-"; commit(d=>{ d.rev=v; },"Setup: revision"); });
$("sTitle").addEventListener("change",()=>{ if(!adminOK) return; const v=$("sTitle").value.trim()||"Makino Maintenance Log"; commit(d=>{ d.title=v; },"Setup: sheet title"); });

// ---------- QR codes: one per machine; ?m= picks the machine when scanned ----------
function qrSvg(text){ const B=brand(); return window.shopQr(text,B.logo,'',B.qrShape); }
const pageUrl=()=>location.href.split(/[?#]/)[0];
$("sQr").addEventListener("click",()=>{ if(!adminOK) return;
  if(location.protocol==="file:") return say($("sMsg"),"bad","Open the log from its web address first; the codes point at whatever address this page has.");
  if(!D.machines.length) return say($("sMsg"),"bad","Add a machine first.");
  $("printArea").innerHTML=`<div class="qrs">${D.machines.map(m=>`<div class="qc">${qrSvg(pageUrl()+"?m="+encodeURIComponent(m.id))}<div class="qn">${esc(m.name)}</div><div class="qt">Scan to sign off daily maintenance (${esc(D.form)})</div></div>`).join("")}</div>`;
  window.print(); });
function pickFromLink(){ const m=new URLSearchParams(location.search).get("m"); if(!m||editId) return;
  const x=D.machines.find(q=>q.id===m); if(!x) return; LS.set("f035mach",x.id); $("eMach").value=x.id; $("rMach").value=x.id; renderEntry(); renderRecords(); }

// ---------- company name and logo come from Shop settings ----------
const brand=()=>window.shopBrand(SH,D);
function showBrand(){ const B=brand(), co=B.company, lg=B.logo;
  [["coBrand","coLogo","coName"],["lkBrand","lkLogo","lkCo"]].forEach(([b,i,n])=>{ $(n).textContent=co; $(n).hidden=!co; $(i).hidden=!lg; if(lg) $(i).src=lg; else $(i).removeAttribute("src"); $(b).hidden=!co&&!lg; });
  if(TOKEN&&(co||lg)) LS.set("f031brand",JSON.stringify({company:co,logo:lg})); }

window.formDirty=()=>!!($("eNote").value.trim()||editId);
function renderAll(){ showBrand(); renderEntry(); renderRecords(); renderSetup(); }
// the day rolls over while the page sits open: keep "signed today" honest
let dayAt=today();
setInterval(()=>{ if(today()===dayAt) return; if(!editId&&$("eDate").value===dayAt) $("eDate").value=today(); dayAt=today(); if(!$("app").hidden) renderEntry(); },60000);

const hidePw=()=>document.querySelectorAll(".pwwrap").forEach(w=>{ const i=w.querySelector("input"), b=w.querySelector("button"); i.type="password"; b.textContent="Show"; b.setAttribute("aria-label","Show password"); });
// ---------- start ----------
document.querySelectorAll('input[type="password"]').forEach(inp=>{ const w=document.createElement("span"); w.className="pwwrap";
  inp.parentNode.insertBefore(w,inp); w.appendChild(inp); const b=document.createElement("button"); b.type="button"; b.className="pwbtn"; b.textContent="Show"; b.setAttribute("aria-label","Show password");
  b.addEventListener("click",()=>{ const show=inp.type==="password"; inp.type=show?"text":"password"; b.textContent=show?"Hide":"Show"; b.setAttribute("aria-label",(show?"Hide":"Show")+" password"); inp.focus(); });
  w.appendChild(b); });

document.addEventListener("visibilitychange",()=>{ if(document.visibilityState==="visible") refresh(true); });
if(!CFG||!CFG.lock) { document.body.innerHTML='<div class="lock"><h2>Not set up yet</h2><p class="hint">config.js is missing. Use the same config.js as the F-031 log: put a copy next to this page.</p></div>'; }
else { adminOK=!CFG.admin||LS.get("f031admin")===CFG.admin.hash; TOKEN=LS.get("f031token"); if(TOKEN) open_(); else showLock(); }

// ---------- add several machines at once: one per line, pasted from a list ----------
$("sBulkGo").addEventListener("click",async()=>{ if(!adminOK) return adminView();
  const lines=$("sBulk").value.split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
  if(!lines.length) return say($("sBulkMsg"),"bad","Paste or type the names first, one per line.");
  const key=s=>s.toLowerCase().replace(/\s+/g," "), seen=new Set(D.machines.map(m=>key(m.name))), add=[], skip=[];
  lines.forEach(l=>{ const [n,x]=l.split(/\t|\s\|\s?|\|/).map(s=>(s||"").trim()); if(!n) return; if(seen.has(key(n))) skip.push(n); else { seen.add(key(n)); add.push([n,x||""]); } });
  if(!add.length) return say($("sBulkMsg"),"warn",`All of those are already in the list: ${esc(skip.join(", "))}.`);
  const ok=await commit(d=>{ const have=new Set(d.machines.map(m=>key(m.name))); let n=0; add.forEach(([nm,x])=>{ if(have.has(key(nm))) return; have.add(key(nm)); d.machines.push({id:uid(),name:nm,serial:x}); n++; }); if(!n) return false; },`Setup: add ${add.length} machines`);
  if(!ok) return; $("sBulk").value="";
  say($("sBulkMsg"),"good",`Added ${add.length}: ${esc(add.map(a=>a[0]).join(", "))}.${skip.length?` Already there, so skipped: ${esc(skip.join(", "))}.`:""} Rename or reorder them above any time.`); });
