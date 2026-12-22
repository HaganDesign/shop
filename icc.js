"use strict";
// F-030 ICC Orbit Sheet - online log. Same lock, key and admin password as the F-031 log (shared config.js).
// Its own file in the private data repo; it also reads the F-031 log (never writes it) for the machine list,
// the company name/logo and the last filter change on the ICC machine.

const APP="F-030 ICC Orbit Log";
const $=id=>document.getElementById(id);
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);
const today=()=>{const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0")};
const dayOf=iso=>{ const d=new Date(iso); return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0"); };
const fmtDate=s=>{const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(s||"");return m?`${+m[2]}/${+m[3]}/${m[1]}`:esc(s)};
const shortDate=s=>{const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(s||"");return m?`${+m[2]}/${+m[3]}/${m[1].slice(2)}`:esc(s)};
const say=(el,cls,txt)=>{el.innerHTML=txt?`<div class="msg ${cls}">${txt}</div>`:"";};
const LS={get:k=>{try{return localStorage.getItem(k)}catch(e){return null}},set:(k,v)=>{try{localStorage.setItem(k,v)}catch(e){}},del:k=>{try{localStorage.removeItem(k)}catch(e){}}};
const CFG=window.F031_CONFIG||null;
const ICC_PATH=(CFG&&CFG.iccPath)||"f030-icc-log.json";
const f4=v=>(Math.round(v*10000)/10000).toFixed(4);
const num=v=>{ const x=parseFloat(String(v).trim()); return isFinite(x)?x:NaN; };

// No part number or orbit values here: this file is public. They're set in Setup and saved encrypted.
function blank(){ return {app:APP,v:1,pn:"",form:"F-030",rev:"-",mach:"",
  spec:{orbit:0,yp:0,ym:0,step:0,burns:5,per:8,filt:10},
  sets:[],stockLog:[],lowSets:8,boxSets:12,stockAt:new Date().toISOString(),deleted:[]}; }
let I=blank(), SHA=null, F=null, S=null, TOKEN=null, adminOK=false;
const mySign=()=>LS.get("f031sign")||"";

// ---------- GitHub ----------
const b64e=s=>{ const b=new TextEncoder().encode(s); let t=""; for(let i=0;i<b.length;i+=0x8000) t+=String.fromCharCode.apply(null,b.subarray(i,i+0x8000)); return btoa(t); };
const b64d=s=>new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g,"")),c=>c.charCodeAt(0)));
const enc=p=>encodeURIComponent(p).replace(/%2F/g,"/");
const api=(path,opt={})=>fetch(`https://api.github.com/repos/${CFG.owner}/${CFG.repo}/${path}`,{...opt,headers:{"Authorization":"Bearer "+TOKEN,"Accept":"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28",...(opt.headers||{})}});
// Files over 1 MB: GitHub's normal read returns no content for them, so read through the "object" form
// (gives the sha and, for small files, the content) and fetch big ones as a raw blob (good to 100 MB).
const OBJ={"Accept":"application/vnd.github.object"};
async function jText(j){ if(j.encoding!=="none") return b64d(j.content||"");
  const b=await api(`git/blobs/${j.sha}`,{cache:"no-store",headers:{"Accept":"application/vnd.github.raw+json"}});
  if(b.status===401||b.status===403) throw Object.assign(new Error("auth"),{auth:true});
  if(!b.ok) throw new Error("GitHub answered "+b.status); return await b.text(); }
async function pullFile(path){
  const r=await api(`contents/${enc(path)}?ref=${encodeURIComponent(CFG.branch||"main")}&t=${Date.now()}`,{cache:"no-store",headers:OBJ});
  if(r.status===404) return {d:null,sha:null};
  if(r.status===401||r.status===403) throw Object.assign(new Error("auth"),{auth:true});
  if(!r.ok) throw new Error("GitHub answered "+r.status);
  const j=await r.json(); try{ return {d:JSON.parse(await jText(j)),sha:j.sha}; }catch(e){ throw new Error("A log file on GitHub isn't readable."); }
}
// ---------- encryption ----------
// The ICC log is stored on GitHub encrypted (AES-256-GCM): part number, orbits, depths, serial numbers, everything.
// Only an electrode count summary ("alert") stays readable, for the reorder emails. The data key is random; the
// file keeps it wrapped with a key made from the shop password, so any device that knows the shop password can
// open it, and GitHub can't. A device that's remembered keeps the data key next to its GitHub key.
const u8=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const b64u=a=>{ a=new Uint8Array(a); let t=""; for(let i=0;i<a.length;i+=0x8000) t+=String.fromCharCode.apply(null,a.subarray(i,i+0x8000)); return btoa(t); };
let PW=null, OLDPW=null, KEY=null, KW=null, FILEKW=null, WAS_PLAIN=false;
async function kek(pw,salt,iter){ const base=await crypto.subtle.importKey("raw",new TextEncoder().encode(pw),"PBKDF2",false,["deriveKey"]);
  return crypto.subtle.deriveKey({name:"PBKDF2",salt,iterations:iter,hash:"SHA-256"},base,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]); }
async function wrapKey(raw,pw){ const salt=crypto.getRandomValues(new Uint8Array(16)), iv=crypto.getRandomValues(new Uint8Array(12)), iter=600000;
  return {alg:"AES-256-GCM, key from PBKDF2-SHA256",iter,salt:b64u(salt),iv:b64u(iv),ct:b64u(await crypto.subtle.encrypt({name:"AES-GCM",iv},await kek(pw,salt,iter),raw))}; }
async function unwrapKey(w,pw){ return new Uint8Array(await crypto.subtle.decrypt({name:"AES-GCM",iv:u8(w.iv)},await kek(pw,u8(w.salt),w.iter),u8(w.ct))); }
const importRaw=raw=>crypto.subtle.importKey("raw",raw,{name:"AES-GCM"},false,["encrypt","decrypt"]);
async function aesEnc(K,txt){ const iv=crypto.getRandomValues(new Uint8Array(12)); return {iv:b64u(iv),ct:b64u(await crypto.subtle.encrypt({name:"AES-GCM",iv},K,new TextEncoder().encode(txt)))}; }
async function aesDec(K,e){ return new TextDecoder().decode(await crypto.subtle.decrypt({name:"AES-GCM",iv:u8(e.iv)},K,u8(e.ct))); }
const needPw=why=>Object.assign(new Error("password"),{needPw:why});
function keepKey(raw){ if(LS.get("f031token")) LS.set("f031iccKey",b64u(raw)); }
async function dataKey(kw){   // kw: the wrapped key in the file (null if the file isn't encrypted yet)
  if(KEY) return KEY;
  const saved=LS.get("f031iccKey"); if(saved){ KEY=await importRaw(u8(saved)); return KEY; }
  if(!kw){ if(!PW) throw needPw("encrypt"); const raw=crypto.getRandomValues(new Uint8Array(32)); KW=await wrapKey(raw,PW); KEY=await importRaw(raw); keepKey(raw); return KEY; }
  if(!PW) throw needPw("open");
  let raw; try{ raw=await unwrapKey(kw,PW); }
  catch(e){ if(!OLDPW) throw needPw("old"); try{ raw=await unwrapKey(kw,OLDPW); }catch(e2){ OLDPW=null; throw needPw("old"); } KW=await wrapKey(raw,PW); }   // shop password changed: re-lock the key with the new one
  KEY=await importRaw(raw); keepKey(raw); return KEY; }
function alertOf(d){ const keep=I; I=d; try{ const h=eHand(); return {qty:h.qty,per:d.spec.per||8,lowSets:d.lowSets||0,at:new Date().toISOString()}; } finally{ I=keep; } }
async function pull(){ const [a,b,sh]=await Promise.all([pullFile(ICC_PATH),pullFile(CFG.path),pullFile(window.SHOP_SETTINGS_PATH||"shop-settings.json").catch(()=>({d:null}))]); S=sh.d; if(window.devBlocked&&window.devBlocked(S)) throw new Error("This device no longer has access.");
  let raw=a.d; WAS_PLAIN=!!(raw&&!raw.enc);
  if(raw&&raw.enc){ FILEKW=raw.kw; let txt;
    try{ txt=await aesDec(await dataKey(raw.kw),raw.enc); }
    catch(e){ if(e.needPw) throw e; KEY=null; LS.del("f031iccKey"); txt=await aesDec(await dataKey(raw.kw),raw.enc); }   // a stale saved key: get it again
    raw=JSON.parse(txt); }
  const d=Object.assign(blank(),raw||{}); d.spec=Object.assign(blank().spec,d.spec||{}); return {d,sha:a.sha,f:b.d}; }
async function push(d,sha,msg){
  const K=await dataKey(FILEKW), kw=KW||FILEKW;
  const out={app:APP,v:2,form:d.form,rev:d.rev,note:"Encrypted. Open it on the F-030 ICC page with the shop password.",kw,alert:alertOf(d),enc:await aesEnc(K,JSON.stringify(d))};
  const body={message:msg,content:b64e(JSON.stringify(out,null,1)),branch:CFG.branch||"main"}; if(sha) body.sha=sha;
  const r=await api(`contents/${enc(ICC_PATH)}`,{method:"PUT",body:JSON.stringify(body),headers:{"Content-Type":"application/json"}});
  if(r.status===409||r.status===422) return null;
  if(r.status===401||r.status===403) throw Object.assign(new Error("auth"),{auth:true});
  if(!r.ok) throw new Error("GitHub answered "+r.status);
  FILEKW=kw; KW=null; WAS_PLAIN=false;
  return (await r.json()).content.sha;
}
let busy=false;
// saves line up one after another, so a change made while another is still saving is never lost
let saveChain=Promise.resolve();
function commit(op,msg){ const p=saveChain.then(()=>commitNow(op,msg)); saveChain=p.catch(()=>{}); return p; }
async function commitNow(op,msg){
  busy=true; document.body.classList.add("busy"); setSync("Saving...");
  try{
    for(let tries=0;tries<4;tries++){
      let d,sha; if(tries){ const p=await pull(); d=p.d; sha=p.sha; F=p.f||F; } else { d=JSON.parse(JSON.stringify(I)); sha=SHA; }
      const snap=window.devBefore?window.devBefore(d):null; if(op(d)===false) return "skip"; if(snap) window.devStamp(snap,d);
      const ns=await push(d,sha,msg);
      if(ns){ I=d; SHA=ns; setSync(); renderAll(); return true; }
    }
    throw new Error("The log kept changing while saving. Try again.");
  }catch(e){ failed(e); return false; }
  finally{ busy=false; document.body.classList.remove("busy"); }
}
async function refresh(quiet){
  if(busy||!TOKEN) return; try{ const p=await pull(); I=p.d; SHA=p.sha; F=p.f; renderAll(); setSync(); }
  catch(e){ if(!quiet) failed(e); else setSync("Couldn't reach the log. Check the Wi-Fi."); }
}
let lockMode="token";
const PWMSG={encrypt:"The ICC records are moving to encrypted storage. Enter the shop password once on this device to finish.",
  open:"The ICC records are encrypted. Enter the shop password once on this device to open them.",
  old:"The ICC records were locked while an earlier shop password was in use. Enter that earlier password once, and they'll be re-locked with the current one."};
function failed(e){
  if(e&&e.needPw){ lockMode=e.needPw==="old"?"old":"key"; showLock(PWMSG[e.needPw]); return; }
  if(e&&e.auth){ TOKEN=null; LS.del("f031token"); LS.del("f031iccKey"); KEY=null; showLock("The log refused this device's key, probably because the key was changed. Enter the shop password again."); return; }
  setSync(`<span style="color:var(--bad)">Not saved: ${esc(e&&e.message||e)}. Nothing was lost on this screen; try again.</span>`);
}
function setSync(t){ $("syncLine").innerHTML=t||`Online log &middot; up to date ${new Date().toLocaleTimeString([], {hour:"numeric",minute:"2-digit"})} &middot; <a href="#" id="syncNow">refresh</a>`;
  const a=$("syncNow"); if(a) a.onclick=ev=>{ev.preventDefault();refresh(false);}; }

// ---------- unlock / admin ----------
async function unlockToken(pw){ const L=CFG.lock, u=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
  const base=await crypto.subtle.importKey("raw",new TextEncoder().encode(pw),"PBKDF2",false,["deriveKey"]);
  const key=await crypto.subtle.deriveKey({name:"PBKDF2",salt:u(L.salt),iterations:L.iter,hash:"SHA-256"},base,{name:"AES-GCM",length:256},false,["decrypt"]);
  return new TextDecoder().decode(await crypto.subtle.decrypt({name:"AES-GCM",iv:u(L.iv)},key,u(L.ct))); }
async function adminHash(pw){ const A=CFG.admin, u=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
  const base=await crypto.subtle.importKey("raw",new TextEncoder().encode(pw),"PBKDF2",false,["deriveBits"]);
  const bits=new Uint8Array(await crypto.subtle.deriveBits({name:"PBKDF2",salt:u(A.salt),iterations:A.iter,hash:"SHA-256"},base,256));
  return btoa(String.fromCharCode(...bits)); }
function adminView(){ $("sAdminLock").hidden=adminOK; $("sAdmin").hidden=!adminOK; }
function showBrand(src){ const co=((src&&src.company)||"").trim(), lg=(src&&src.logo)||"";
  [["coBrand","coLogo","coName"],["lkBrand","lkLogo","lkCo"]].forEach(([b,i,n])=>{ $(n).textContent=co; $(n).hidden=!co; $(i).hidden=!lg; if(lg) $(i).src=lg; else $(i).removeAttribute("src"); $(b).hidden=!co&&!lg; }); }
function showLock(msg){ try{ showBrand(JSON.parse(LS.get("f031brand")||"null")); }catch(e){}
  $("app").hidden=true; $("lockScreen").hidden=false; say($("lkMsg"),msg?"warn":"",msg||""); setTimeout(()=>$("lkPw").focus(),50); }
async function open_(){ $("lockScreen").hidden=true; $("app").hidden=false; setSync("Loading the log...");
  try{ const p=await pull(); I=p.d; SHA=p.sha; F=p.f; setSync(); renderAll();
    if(WAS_PLAIN||KW){ const ok=await commit(()=>{},WAS_PLAIN?"ICC: encrypt the log":"ICC: re-lock the data key with the current shop password"); if(ok===true) say($("bMsg"),"good","The ICC records are now stored encrypted."); } }
  catch(e){ failed(e); } }
$("lkGo").addEventListener("click",async()=>{ const pw=$("lkPw").value; if(!pw) return;
  if(lockMode==="old"){ OLDPW=pw; lockMode="token"; $("lkPw").value=""; hidePw(); return open_(); }
  let tok; try{ tok=await unlockToken(pw); }catch(e){ return say($("lkMsg"),"bad","That isn't the shop password."); }
  TOKEN=tok; PW=pw; lockMode="token";
  if($("lkRemember").checked) LS.set("f031token",TOKEN); $("lkPw").value=""; hidePw(); open_(); });
$("lkPw").addEventListener("keydown",e=>{ if(e.key==="Enter") $("lkGo").click(); });
$("sAdGo").addEventListener("click",async()=>{ const pw=$("sAdPw").value; if(!pw) return;
  const h=await adminHash(pw); if(h!==CFG.admin.hash) return say($("sAdMsg"),"bad","That isn't the admin password.");
  adminOK=true; $("sAdPw").value=""; hidePw(); say($("sAdMsg")); if($("sAdKeep").checked) LS.set("f031admin",h); adminView(); renderSetup(); });
$("sAdPw").addEventListener("keydown",e=>{ if(e.key==="Enter") $("sAdGo").click(); });
$("sAdLock").addEventListener("click",()=>{ adminOK=false; LS.del("f031admin"); adminView(); });
$("sForget").addEventListener("click",()=>{ LS.del("f031token"); LS.del("f031iccKey"); TOKEN=null; KEY=null; PW=null; showLock("Signed out on this device."); });
$("sSign").addEventListener("change",()=>{ LS.set("f031sign",$("sSign").value.trim().toUpperCase()); if(!editId) $("bSign").value=mySign(); });

// ---------- tabs ----------
document.querySelectorAll("nav button").forEach(b=>b.addEventListener("click",()=>{
  document.querySelectorAll("nav button").forEach(x=>x.classList.toggle("on",x===b));
  ["entry","records","setup"].forEach(t=>$("tab-"+t).hidden=t!==b.dataset.tab);
  renderAll();
}));

// ---------- the rules: sets, expected values, electrodes, filters ----------
const curSet=()=>I.sets[I.sets.length-1]||null;
const setFull=s=>!s||s.burns.length>=s.spec.burns;
const expect=(spec,k)=>({orbit:spec.orbit+spec.step*(k-1), yp:spec.yp+spec.step*(k-1), ym:spec.ym-spec.step*(k-1)});
const setNo=s=>I.sets.indexOf(s)+1;
// Run timing: minutes from "h:mm", recent completed run times, clock times off the phone
const rtMin=s=>{ const m=/^(\d+):(\d{1,2})$/.exec(String(s||"").trim()); return m?(+m[1])*60+(+m[2]):NaN; };
const hm=min=>`${Math.floor(min/60)}:${String(Math.round(min%60)).padStart(2,"0")}`;
const clock=d=>d.toLocaleTimeString([],{hour:"numeric",minute:"2-digit"});
function recentRuns(){ const L=[]; I.sets.forEach(s=>s.burns.forEach(b=>{ const m=rtMin(b.rt); if(m>0) L.push({m,at:b.at}); })); return L.sort((x,y)=>x.at<y.at?1:-1).slice(0,20).map(x=>x.m).sort((a,b)=>a-b); }
// ---------- Phone alerts (ntfy) ----------
// Shift hours decide how loud: inside the shift the during-shift priority (urgent keeps alerting),
// after hours / non-work days / days off the after-hours one, and the hose notice is skipped.
const ALERT_DEF={topic:"",who:"",people:[],on:true,dur:"5",aft:"4",start:"",end:"",days:[1,2,3,4,5],off:[]};
const AL=()=>Object.assign({},ALERT_DEF,I.alerts||{});
// People who can get alerts, each with their own topic. A.topic/A.who is the one picked now (what gets sent to).
// An older log with just a topic shows it as one row with no initials yet.
const peopleOf=A=>(A.people&&A.people.length)?A.people:(A.topic?[{sign:"",topic:A.topic}]:[]);
const TOPIC_OK=t=>/^[A-Za-z0-9_-]{1,64}$/.test(t);
const ymd=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
const tmin=s=>{ const m=/^(\d{1,2}):(\d{2})$/.exec(s||""); return m?(+m[1])*60+(+m[2]):NaN; };
function inShift(t){ const A=AL(), day=ymd(t);
  if((A.off||[]).some(o=>day>=o.from&&day<=o.to)) return false;
  if(!(A.days||[]).includes(t.getDay())) return false;
  const s=tmin(A.start), e=tmin(A.end); if(!(s>=0&&e>s)) return true;
  const m=t.getHours()*60+t.getMinutes(); return m>=s&&m<e; }
const PRI={"5":"urgent","4":"high","3":"normal"};
// What each check-back gets, for a run started at st. mode: auto | urgent | quiet | off
function alertPlan(st,mode){ const A=AL(), run=I.runMin>0?I.runMin:0; if(!A.topic||A.on===false||!run||mode==="off") return [];
  const half=Math.round(run/2), L=[];
  [["hose",new Date(st.getTime()+half*60000)],["done",new Date(st.getTime()+run*60000)]].forEach(([k,t])=>{
    const shift=inShift(t); let pri=mode==="urgent"?"5":mode==="quiet"?"3":shift?A.dur:(k==="hose"?"0":A.aft);
    L.push({k,at:t.toISOString(),pri,after:!shift}); });
  return L; }
// Phone notices go out through GitHub: ntfy.sh stopped accepting sends from web pages (Dec 2026), so the page
// asks GitHub (repository_dispatch "icc-notify" on the data repo) and the workflow there sends to ntfy.sh.
// Each notice gets its own id (sid) so it can be cancelled later with a delete job.
async function relay(jobs){ const r=await api("dispatches",{method:"POST",body:JSON.stringify({event_type:"icc-notify",client_payload:{jobs}})});
  if(r.status!==204) throw new Error("github "+r.status); }
const newSid=k=>"icc"+Date.now().toString(36)+Math.random().toString(36).slice(2,6)+(k||"");
async function ntfySend(topic,title,body,pri,at){ const sid=newSid("t");
  await relay([{op:"send",topic,sid,title,body,pri:String(pri),tags:pri==="5"?"rotating_light":"hourglass",at:at||""}]); return sid; }
// Cancel notices still waiting (part logged early, restarted, or alerts turned off). If it fails the notice just comes.
async function ntfyCancel(list){ const L=(list||[]).filter(a=>a.sent==="yes"&&a.id&&a.id!=="sent"&&new Date(a.at)>Date.now()+5000);
  if(!L.length) return [];
  try{ await relay(L.map(a=>({op:"delete",topic:a.tp||AL().topic,sid:a.id}))); return L.map(a=>a.id); }catch(e){ return []; } }
const markCancelled=(b,ids)=>{ if(ids.length&&b.alerts) b.alerts.forEach(a=>{ if(ids.includes(a.id)) a.sent="cancelled"; }); };
async function sendPlan(plan){ const A=AL(), go=[];
  for(const a of plan){ if(a.pri==="0"){ a.sent="skip"; continue; } a.id=newSid(a.k); a.tp=A.topic; go.push(a); }
  if(!go.length) return plan;
  try{ await relay(go.map(a=>({op:"send",topic:A.topic,sid:a.id,title:a.k==="hose"?"ICC: move the flush hose":"ICC: part should be close to done",
      body:a.k==="hose"?"About half way through the cut. Time to move the flush hose to the other side.":"The ICC cut should be done or close to it.",
      pri:a.pri,tags:a.pri==="5"?"rotating_light":"hourglass",at:a.at})));
    go.forEach(a=>{ a.sent="yes"; delete a.err; }); }
  catch(e){ go.forEach(a=>{ a.sent="no"; a.err=String((e&&e.message)||e).slice(0,60); delete a.id; }); }
  return plan; }
// Why a notice failed, in plain words (shown in the run box).
function sendWhy(err){ err=err||"";
  const m=err.match(/github (\d+)/);
  if(m&&m[1]==="404") return "GitHub couldn't find the notice sender. The icc-notify workflow needs to be in the data repo";
  if(m&&(m[1]==="403"||m[1]==="401")) return "GitHub refused: the site's access key isn't allowed to send notices";
  if(m&&m[1]==="429") return "GitHub is limiting requests right now";
  if(m) return `GitHub answered with error ${m[1]}`;
  return "this device couldn't reach GitHub: no connection, or something on this browser blocked it"; }
// Resend notices that failed and are still ahead (a passed hose time isn't worth sending late).
async function retryAlerts(id){ const ob=openBurn(); if(!ob||ob.b.id!==id) return;
  const redo=(ob.b.alerts||[]).filter(a=>a.sent==="no"&&new Date(a.at)>Date.now()+30000).map(a=>Object.assign({},a));
  if(!redo.length) return; await sendPlan(redo);
  if(await commit(d=>{ for(const s of d.sets){ const b=s.burns.find(x=>x.id===id); if(b){ b.alerts=(b.alerts||[]).map(a=>redo.find(r=>r.k===a.k)||a); return; } } return false; },"ICC phone notices resent")) renderEntry(); }
// Master on/off for phone alerts, shown at a glance on the burn screen and in Setup. Anyone can flip it;
// who and when is kept so it's clear why the phone went quiet.
function renderAlertSw(){ const A=AL(), when=iso=>{ const d=new Date(iso); return `${d.getMonth()+1}/${d.getDate()} ${d.toLocaleTimeString([],{hour:"numeric",minute:"2-digit"})}`; };
  // Burn screen: a small bell + initials tucked into the right end of the tally box (no extra height).
  // Tap the bell to turn alerts on/off; tap the initials to hand off when more than one person is listed.
  const tl=document.querySelector("#bTally .tally");
  if(tl){ const old=tl.querySelector("[data-alchip]"); if(old) old.remove(); const P=peopleOf(A); if(A.topic&&P.length){ const on=A.on!==false;
    const ci=Math.max(0,P.findIndex(p=>p.topic===A.topic&&(p.sign||"")===(A.who||"")));
    const nm=esc(P[ci].sign||"?"), tip=A.onBy?` (${on?"set":"off"} by ${esc(A.onBy)})`:"";
    tl.insertAdjacentHTML("beforeend",`<span data-alchip style="margin-left:auto;display:flex;align-items:center;gap:4px">
      <button type="button" data-albell title="Phone alerts ${on?"on":"off"}${tip}. Tap to turn ${on?"off":"on"}." aria-label="Phone alerts ${on?"on":"off"}, tap to turn ${on?"off":"on"}"
        style="font-size:20px;line-height:1;padding:5px 7px;border-radius:8px;cursor:pointer;border:2px solid ${on?"var(--good)":"var(--line)"};background:${on?"#eef7f1":"#f3f5f7"};${on?"":"filter:grayscale(1);opacity:.7"}">${on?"&#128276;":"&#128277;"}</button>
      ${P.length>1?`<select data-alwho aria-label="Who gets the phone alerts" style="font-weight:700;padding:4px;color:${on?"var(--good)":"var(--soft)"}">${P.map((p,i)=>`<option value="${i}"${i===ci?" selected":""}>${esc(p.sign||"?")}</option>`).join("")}</select>`
        :`<b style="color:${on?"var(--good)":"var(--soft)"}">${nm}</b>`}</span>`);
    tl.querySelector("[data-albell]").onclick=()=>flipAlerts(!on);
    const s=tl.querySelector("[data-alwho]"); if(s) s.onchange=()=>pickAlerts(P[+s.value]); } }
  ["aSw"].forEach(id=>{ const el=$(id); if(!el) return;
    if(!A.topic){ el.innerHTML=""; return; }
    const P=peopleOf(A), cur=P.findIndex(p=>p.topic===A.topic&&(p.sign||"")===(A.who||"")), ci=cur<0?P.findIndex(p=>p.topic===A.topic):cur;
    const pick=P.length>1?`<select data-alwho aria-label="Who gets the alerts" style="max-width:150px">${P.map((p,i)=>`<option value="${i}"${i===ci?" selected":""}>To ${esc(p.sign||"(no initials)")}</option>`).join("")}</select>`
      :`<span>to <b>${esc((P[0]&&P[0].sign)||"(no initials)")}</b></span>`;
    const on=A.on!==false, who=A.onBy?` <span class="hint">(${on?"set":"off"} by ${A.onBy}${A.onAt?" "+when(A.onAt):""})</span>`:"";
    el.innerHTML=`<div class="stockcard" style="margin:8px 0;display:flex;gap:10px;align-items:center;flex-wrap:wrap;border-color:${on?"var(--good)":"var(--line)"};background:${on?"#eef7f1":"#f3f5f7"}">
      <span style="font-weight:700;color:${on?"var(--good)":"var(--soft)"}">${on?"&#128276; Phone alerts ON":"&#128277; Phone alerts OFF"}</span>${pick}${who}
      <button type="button" class="btn alt small" data-alsw style="margin-left:auto">${on?"Turn off":"Turn on"}</button></div>`;
    el.querySelector("[data-alsw]").onclick=()=>flipAlerts(!on);
    const s=el.querySelector("[data-alwho]"); if(s) s.onchange=()=>pickAlerts(P[+s.value]); }); }
async function pickAlerts(p){ if(!p) return; const by=mySign()||"?", at=new Date().toISOString();
  if(await commit(d=>{ d.alerts=Object.assign({},ALERT_DEF,d.alerts||{},{topic:p.topic,who:p.sign||"",onBy:by,onAt:at}); },`ICC phone alerts to ${p.sign||"?"}`)) { renderEntry(); if(adminOK) renderSetup(); } }
async function flipAlerts(on){ const ob=openBurn(), pend=ob&&(ob.b.alerts||[]).some(a=>a.sent==="yes"&&new Date(a.at)>Date.now());
  if(!on&&pend&&!confirm("Turn phone alerts off?\n\nNotices still waiting for the part running now will be cancelled. New starts won't send any.")) return;
  const by=mySign()||"?", at=new Date().toISOString(), canc=!on&&ob?await ntfyCancel(ob.b.alerts):[], bid=ob&&ob.b.id;
  if(await commit(d=>{ if(canc.length) for(const s of d.sets){ const b=s.burns.find(x=>x.id===bid); if(b) markCancelled(b,canc); } d.alerts=Object.assign({},ALERT_DEF,d.alerts||{},{on,onBy:by,onAt:at}); },`ICC phone alerts ${on?"on":"off"}`)) renderEntry(); }
function renderRun(ob){ const el=$("bRun"); if(!el) return; clearInterval(window._runTick);
  const run=I.runMin>0?I.runMin:0, half=Math.round(run/2);
  if(!ob.b.start){ el.innerHTML=`<div class="stockcard" style="margin:10px 0"><div class="btns" style="margin:0"><button type="button" class="btn" id="bStartGo">Machine started</button></div>
    <div class="hint" style="margin-top:6px">Tap when you press start on the machine.${run?` It works out when to move the flush hose (about ${hm(half)} in) and when it should be done (about ${hm(run)}).`:" Set a typical burn time in Setup to get check-back times."}</div></div>`;
    if(AL().topic&&AL().on!==false&&run) $("bStartGo").insertAdjacentHTML("afterend",`<select id="bAlertMode" aria-label="Phone alerts for this run" style="max-width:220px"><option value="auto">Alerts: by shift hours</option><option value="urgent">Alerts: urgent</option><option value="quiet">Alerts: quiet (normal)</option><option value="off">Alerts: none this run</option></select>`);
    $("bStartGo").onclick=()=>setStart(ob.b.id,false); return; }
  const aTxt=k=>{ const a=(ob.b.alerts||[]).find(x=>x.k===k); if(!a) return "";
    if(a.sent==="skip") return k==="hose"?"After hours: no hose notice.":a.after?"After hours: no done notice (set in Setup).":"No notice.";
    if(a.sent==="no") return `<span style="color:var(--bad)">The phone notice couldn't be sent: ${esc(sendWhy(a.err))}.</span>`;
    if(a.sent==="cancelled") return "Phone notice cancelled.";
    const p=PRI[a.pri], col=a.pri==="5"?"var(--bad)":a.pri==="4"?"var(--acc)":"";
    const t=`${a.after?"After hours: "+p:p[0].toUpperCase()+p.slice(1)} phone notice scheduled${a.pri==="5"?", keeps alerting until opened":""}.`;
    return col?`<span style="color:${col};font-weight:600">${t}</span>`:t; };
  const st=new Date(ob.b.start), hose=new Date(st.getTime()+half*60000), done=new Date(st.getTime()+run*60000);
  const paint=()=>{ const now=Date.now(), left=t=>t-now>60000?` <span class="hint">(in ${hm((t-now)/60000)})</span>`:t>now?` <span class="hint">(any minute)</span>`:` <span class="hint">(now)</span>`;
    el.innerHTML=`<div class="stockcard" style="margin:10px 0"><div><b>Started ${clock(st)}</b>${ob.b.restarts?` <span class="hint">(restarted)</span>`:""}</div>
      ${run?`<div style="margin-top:6px">Move the flush hose around <b>${clock(hose)}</b>${left(hose.getTime())}<span class="hint" style="display:block">${aTxt("hose")||`Set a timer for ${hm(half)} to come back and move the hose. The cut keeps running while you do.`}</span></div>
      <div style="margin-top:6px">Should be done around <b>${clock(done)}</b>${left(done.getTime())}${aTxt("done")?`<span class="hint" style="display:block">${aTxt("done")}</span>`:""}</div>`
        :`<div class="hint" style="margin-top:6px">Set a typical burn time in Setup to get check-back times.</div>`}
      ${(ob.b.alerts||[]).some(a=>a.sent==="no"&&new Date(a.at)>Date.now()+30000)?`<div class="btns" style="margin-top:6px"><button type="button" class="btn alt small" id="bAlRetry">Try sending the phone notice again</button></div>`:""}
      <details style="margin-top:6px"><summary class="hint" style="cursor:pointer">Stopped and started it again?</summary><div class="btns"><button type="button" class="btn alt small" id="bRestartGo">It started again now</button></div></details></div>`;
    $("bRestartGo").onclick=()=>setStart(ob.b.id,true);
    if($("bAlRetry")) $("bAlRetry").onclick=async e=>{ e.target.disabled=true; e.target.textContent="Sending..."; await retryAlerts(ob.b.id); }; };
  paint(); if(run) window._runTick=setInterval(()=>{ if(document.body.contains(el)&&openBurn()&&openBurn().b.id===ob.b.id) paint(); else clearInterval(window._runTick); },30000); }
async function setStart(id,again){ const ob=openBurn(), had=ob&&(ob.b.alerts||[]).some(a=>a.sent==="yes");
  if(again&&!confirm("Set the start time to now? The check-back times start over from here."+(had?"\n\nPhone notices still waiting from the first start will be cancelled.":""))) return;
  const canc=again&&ob?await ntfyCancel(ob.b.alerts):[];
  const mode=($("bAlertMode")&&$("bAlertMode").value)||"auto", nowD=new Date(), now=nowD.toISOString();
  let plan=alertPlan(nowD,mode); if(plan.length) plan=await sendPlan(plan);
  if(await commit(d=>{ for(const s of d.sets){ const b=s.burns.find(x=>x.id===id); if(b){ if(again) b.restarts=(b.restarts||0)+1; b.start=now; if(plan.length) b.alerts=plan; else delete b.alerts; return; } } return false; },`ICC run ${again?"restarted":"started"}`)) renderEntry(); }
const setsOf=q=>{ const n=Math.floor(Math.max(0,q)/(I.spec.per||8)); return `${n} set${n===1?"":"s"}`; };
const openBurn=()=>{ const s=curSet(); const b=s&&s.burns[s.burns.length-1]; return b&&!b.rt&&!b.noTime?{s,b}:null; };
function nextBurn(){ const s=curSet(); if(setFull(s)) return {newSet:true,k:1,spec:I.spec}; return {newSet:false,set:s,k:s.burns.length+1,spec:s.spec}; }
// electrodes: last count + received - a full set per new set - chipped swaps - scrapped, since the count
// Good electrodes: last count + received - a full set per new set - chipped (set changes and found) - other scrap, since the count.
// Chipped pile: chipped at the last count + chipped since - reported/sent back to the maker since.
function eBase(){ const c=I.stockLog.filter(e=>e.kind==="count").sort((x,y)=>x.at<y.at?-1:1).pop(); return c?{qty:c.qty,chipped:c.chipped||0,at:c.at,by:c.by}:{qty:0,chipped:0,at:I.stockAt,by:""}; }
function chipList(after){ const L=[]; I.sets.forEach(s=>{ if(s.chip&&s.at>after) L.push({at:s.at,date:s.burns[0]?s.burns[0].date:dayOf(s.at),qty:s.chip,by:s.by,where:`Set ${setNo(s)} change`}); });
  I.stockLog.forEach(e=>{ if(e.kind==="chip"&&e.at>after) L.push({at:e.at,date:dayOf(e.at),qty:e.qty,by:e.by,where:e.note||"Found"}); }); return L.sort((x,y)=>x.at<y.at?-1:1); }
function eHand(){ const b=eBase(), day=dayOf(b.at); let recv=0, scrap=0, used=0, sets=0, chip=0, found=0, sent=0;
  I.stockLog.forEach(e=>{ if(e.at<=b.at) return; if(e.kind==="recv") recv+=e.qty; if(e.kind==="scrap") scrap+=e.qty; if(e.kind==="chip") found+=e.qty; if(e.kind==="vendor") sent+=e.qty; });
  I.sets.forEach(s=>{ const first=s.burns[0]; if(s.at>b.at&&(!first||first.date>=day)){ sets++; used+=s.per||s.spec.per; chip+=s.chip||0; } });
  return {qty:b.qty+recv-used-chip-found-scrap, pile:b.chipped+chip+found-sent, base:b,recv,scrap,sets,used,chip,found,sent}; }
// Parts waiting to be cut: the last parts count + deliveries since - parts started since.
// Every new burn is one part loaded (re-cuts aren't new parts). null until the first count.
function pHand(){ const c=I.stockLog.filter(e=>e.kind==="pcount").sort((x,y)=>x.at<y.at?-1:1).pop(); if(!c) return null;
  let recv=0, started=0; I.stockLog.forEach(e=>{ if(e.kind==="precv"&&e.at>c.at) recv+=e.qty; });
  I.sets.forEach(s=>s.burns.forEach(b=>{ if(b.at>c.at) started++; }));
  return {qty:c.qty+recv-started, base:c, recv, started}; }
function renderParts(){ const p=pHand(), ob=openBurn(), fmt=iso=>{ const d=new Date(iso); return `${d.getMonth()+1}/${d.getDate()} ${d.toLocaleTimeString([],{hour:"numeric",minute:"2-digit"})}`; };
  const left=p?Math.max(0,p.qty):0, plog=I.stockLog.filter(e=>e.kind==="pcount"||e.kind==="precv").sort((x,y)=>x.at<y.at?1:-1).slice(0,6);
  const line=!p?`<b>Parts waiting:</b> not counted yet. Count the parts on the floor below to start keeping track.`
    :`<b>${left} part${left===1?"":"s"} waiting to be cut</b>${ob?` + 1 in the machine = <b>${left+1} left</b>`:""}<span class="hint" style="display:block">Counted ${p.base.qty} on ${fmt(p.base.at)} by ${esc(p.base.by)}${p.recv?`, +${p.recv} came in`:""}${p.started?`, ${p.started} loaded since`:""}.</span>`
      +(p.qty<0?`<span class="hint" style="display:block;color:var(--bad)">More parts were loaded than counted. Count the parts again.</span>`:!left&&!ob?`<span class="hint" style="display:block">No parts waiting, by the count.</span>`:"");
  $("bParts").innerHTML=`<div class="stockcard" style="margin:0 0 12px">${line}
    <details id="bPartsBox"${p?"":" open"}><summary style="cursor:pointer;font-size:14px;color:var(--acc);margin-top:6px">Count parts or log a delivery</summary>
      <div class="row3"><label class="f">Parts on the floor, not cut yet<input type="number" min="0" step="1" id="pCnt" inputmode="numeric" placeholder="how many"></label><button type="button" class="btn alt small" id="pCntGo">Set count</button></div>
      <div class="hint" style="margin:-4px 0 10px">Count the parts waiting to be cut. Don't count the one in the machine.</div>
      <div class="row3"><label class="f">Parts that came in<input type="number" min="1" step="1" id="pIn" inputmode="numeric" placeholder="how many"></label><button type="button" class="btn alt small" id="pInGo">Add</button></div>
      ${plog.length?`<details><summary class="hint" style="cursor:pointer">Recent counts and deliveries</summary>${plog.map(e=>`<div class="hint">${fmt(e.at)} &middot; ${e.kind==="pcount"?`counted ${e.qty}`:`${e.qty} came in`} &middot; ${esc(e.by)}</div>`).join("")}</details>`:""}
      <div id="pMsg"></div></details></div>`;
  const n=id=>Math.round(+$(id).value), who=()=>mySign()||"?", now=()=>new Date().toISOString();
  $("pCntGo").onclick=async()=>{ const q=n("pCnt"); if($("pCnt").value===""||!(q>=0)) return say($("pMsg"),"bad","Enter how many parts are waiting to be cut (0 or more).");
    if(p&&q!==left&&!confirm(`The log shows ${left} waiting. Set it to ${q}, as counted? Everything from now on counts from here.`)) return;
    if(await commit(d=>{ d.stockLog.push({id:uid(),kind:"pcount",qty:q,at:now(),by:who()}); },`ICC parts: counted ${q} waiting`)){ $("bPartsBox").open=false; renderEntry(); } };
  $("pInGo").onclick=async()=>{ const q=n("pIn"); if(!(q>0)) return say($("pMsg"),"bad","Enter how many parts came in.");
    if(await commit(d=>{ d.stockLog.push({id:uid(),kind:"precv",qty:q,at:now(),by:who()}); },`ICC parts: ${q} came in`)){ $("bPartsBox").open=false; renderEntry(); } };
}
const lastVendor=()=>I.stockLog.filter(e=>e.kind==="vendor").sort((x,y)=>x.at<y.at?-1:1).pop()||null;
// filters: burns on the ICC machine since its last F-031 filter change
function lastFilter(){ if(!F||!I.mach) return null; const others=F.others||[];
  return (F.entries||[]).filter(e=>e.mach===I.mach&&(e.filters||[]).some(n=>!others.includes(n))).sort((a,b)=>a.at<b.at?-1:1).pop()||null; }
// A part counts against the filters that were in when it STARTED (Machine started, or when the burn was
// entered if it never got a start). Filters swapped partway through a cut leave that part on the old ones,
// and when the run time gets typed in doesn't matter.
const burnT=b=>b.start||b.at;
const onFilters=(b,lf)=>{ const t=burnT(b); return t>lf.at&&(b.date>=lf.date||t.slice(0,10)>=lf.date); };
function burnsSinceFilter(){ const lf=lastFilter(); if(!lf) return null; let n=0;
  I.sets.forEach(s=>s.burns.forEach(b=>{ if(onFilters(b,lf)) n++; })); return {n,lf}; }
// where a set sits in the filter cycle: set 1 of 2, set 2 of 2, then back to 1 when the filters change.
// Records and the printouts keep the running set number, so every sheet still has its own number.
function cycleOf(set){ const lf=lastFilter(); if(!lf) return null; const of=Math.max(1,Math.ceil((I.spec.filt||10)/(I.spec.burns||5)));
  const on=b=>onFilters(b,lf);
  const first=I.sets.findIndex(x=>x.burns.some(on));
  if(!set) return {k:first<0?1:I.sets.length-first+1,of};          // the next, not yet started, set
  const i=I.sets.indexOf(set); if(first<0||i<first) return null; return {k:i-first+1,of}; }
const setLabel=set=>{ const c=cycleOf(set); return c?`Set ${c.k} of ${c.of}${c.k>c.of?" (filters overdue)":""}`:`Set ${set?setNo(set):I.sets.length+1}`; };
const lowAt=()=>(I.lowSets||0)*(I.spec.per||8);   // reorder point, in electrodes
const machName=()=>{ const m=F&&(F.machines||[]).find(x=>x.id===I.mach); return m?m.name:""; };
const f031Link=()=>`index.html${I.mach?`?m=${encodeURIComponent(I.mach)}`:""}`;

// ---------- tally board: the dry-erase marks the shop used, four up and one across, two rows = filter change ----------
function tallyRow(n){ let s=""; for(let i=0;i<Math.min(n,4);i++) s+=`<line x1="${10+i*14}" y1="6" x2="${10+i*14}" y2="46"/>`;
  if(n>=5) s+=`<line x1="2" y1="40" x2="62" y2="12"/>`; return `<svg viewBox="0 0 66 52" width="66" height="52" aria-hidden="true"><g stroke="currentColor" stroke-width="4" stroke-linecap="round">${s}</g></svg>`; }
function tallyHtml(){ const fs=burnsSinceFilter(), s=curSet(), per=I.spec.burns||5, filt=I.spec.filt||10;
  const k=s&&!setFull(s)?s.burns.length:(s&&s.burns.length>=per&&openBurn()?per:0);
  let n=fs?fs.n:null;
  if(n===null){ return `<div class="tally"><div class="trow">${tallyRow(k)}<span>${k} of ${per} on this set</span></div></div>`; }
  const r1=Math.min(n,per), r2=Math.max(0,Math.min(n-per,per));
  const cut=!!openBurn();
  const msg=n>=filt?(cut&&n===filt?"Last burn before filters and electrodes":"Filters and electrodes due"):n>=per&&n%per===0?(cut?"Last burn on this set":"Electrodes due"):`${n} of ${filt} on these filters`;
  return `<div class="tally${n>=filt?" due":""}"><div class="trow">${tallyRow(r1)}${n>=per||r2?tallyRow(r2):""}</div><div class="tmsg">${msg}</div></div>`; }

// run time: two boxes (phone number pads have no colon), stored as h:mm
const rtGet=p=>{ const h=$(p+"h").value.trim(), m=$(p+"m").value.trim(); if(!h&&!m) return ""; if(!/^\d{0,3}$/.test(h)||!/^\d{0,2}$/.test(m)) return "x"; return `${+h||0}:${String(+m||0).padStart(2,"0")}`; };
const rtOk=s=>!s||(/^\d{1,3}:\d{2}$/.test(s)&&+s.split(":")[1]<60&&/^\d*$/.test(s.replace(":","")));
const rtSet=(p,s)=>{ const [h,m]=String(s||"").split(":"); $(p+"h").value=h||""; $(p+"m").value=m||""; };
// ---------- new burn ----------
let editId=null;
function fillVals(v){ $("bOrb").value=f4(v.orbit); $("bYp").value=f4(v.yp); $("bYm").value=f4(v.ym); }
function setDiff(on){ $("bDiff").checked=on; ["bOrb","bYp","bYm"].forEach(id=>$(id).readOnly=!on); }
function renderEntry(){
  document.querySelectorAll(".nBurns").forEach(e=>e.textContent=I.spec.burns); document.querySelectorAll(".nSet").forEach(e=>e.textContent=I.spec.per);
  const fs=burnsSinceFilter(), h=eHand();
  let ban="";
  const cutting=!!openBurn();
  if(fs&&I.spec.filt&&fs.n>=I.spec.filt&&!(cutting&&fs.n===I.spec.filt)) ban+=`<div class="banner bad"><b>Filters are due.</b> ${fs.n} burns since the last filter change on ${esc(machName())} (${fmtDate(fs.lf.date)}). Change them before the next burn and log it on F-031: <a href="${f031Link()}">open F-031 for ${esc(machName())}</a>.</div>`;
  else if(fs&&I.spec.filt&&fs.n>=I.spec.filt-(cutting?0:1)) ban+=`<div class="banner warn"><b>Filters are due after ${cutting?"this":"the next"} burn</b> (burn ${I.spec.filt} since the last change on ${fmtDate(fs.lf.date)}). Change them with the electrodes.</div>`;
  if(h.qty<(I.spec.per||8)) ban+=`<div class="banner bad">Only ${h.qty} electrodes on hand, less than one set. Tell the admin.</div>`;
  else if(lowAt()&&h.qty<=lowAt()) ban+=`<div class="banner warn"><b>Order electrodes.</b> ${h.qty} on hand, ${Math.floor(h.qty/I.spec.per)} set${Math.floor(h.qty/I.spec.per)===1?"":"s"} left (the reorder point is ${I.lowSets}). Let the admin know.</div>`;
  $("bBanner").innerHTML=ban; $("bTally").innerHTML=tallyHtml(); renderAlertSw();
  const pOpen=$("bPartsBox")&&$("bPartsBox").open; renderParts(); if(pOpen&&$("bPartsBox")) $("bPartsBox").open=true;
  if(editId){ const {s,b}=findBurn(editId)||{}; if(!s) return stopEdit();
    $("bHead").innerHTML=`<b>Editing burn ${s.burns.indexOf(b)+1} of set ${setNo(s)}</b><span class="hint">Change what you need and tap Save changes.</span>`; $("bNew").hidden=true; $("bChipBox").hidden=true; $("bFinish").hidden=true; $("bForm").hidden=false; $("rcBox").hidden=true; $("bOp5").hidden=true; return; }
  $("bOp5").hidden=false;
  const ob=openBurn();
  $("bFinish").hidden=!ob; $("bForm").hidden=!!ob; $("rcBox").hidden=!!ob; if(ob){ $("bNew").hidden=true; $("bChipBox").hidden=true; }
  if(ob){ const k=ob.s.burns.length;
    $("bHead").innerHTML=`<b>${setLabel(ob.s)} &middot; burn ${k} of ${ob.s.spec.burns}</b><span class="hint">P/N ${esc(I.pn)}${machName()?` &middot; ${esc(machName())}`:""} &middot; ${h.qty} electrodes on hand (${setsOf(h.qty)})</span>`;
    $("bFinTxt").innerHTML=`<b>Cutting now: S/N ${esc(ob.b.sn)}</b><br>Orbit ${f4(ob.b.orbit)} &middot; Y+ ${f4(ob.b.yp)} &middot; Y- ${f4(ob.b.ym)} &middot; started by ${esc(ob.b.sign)} ${shortDate(ob.b.date)}<br>When it's done cutting, enter the run time. The next part comes after that.`;
    renderRun(ob);
    if(!$("bFinSign").value) $("bFinSign").value=mySign(); return; }
  renderRecut();
  const nb=nextBurn();
  $("bHead").innerHTML=`<b>${setLabel(nb.newSet?null:nb.set)} &middot; burn ${nb.k} of ${nb.spec.burns}</b><span class="hint">P/N ${esc(I.pn)}${machName()?` &middot; ${esc(machName())}`:""} &middot; ${h.qty} electrodes on hand (${setsOf(h.qty)})</span>`;
  $("bNew").hidden=!nb.newSet; $("bChipBox").hidden=!nb.newSet; if(!nb.newSet) $("bChipBox").open=false;
  if(!$("bDiff").checked) fillVals(expect(nb.spec,nb.k));
  if(!$("bDate").value) $("bDate").value=today();
  if(!$("bSign").value) $("bSign").value=mySign();
  $("bStock").innerHTML=nb.newSet?`Starting this set takes ${I.spec.per} electrodes, plus any chipped ones swapped. Keep the chipped ones aside for the maker.`:"";
}
$("bDiff").addEventListener("change",()=>{ setDiff($("bDiff").checked); if(!$("bDiff").checked&&!editId){ const nb=nextBurn(); fillVals(expect(nb.spec,nb.k)); } });
async function finishBurn(rt,note){ const ob=openBurn(); if(!ob) return; const id=ob.b.id, by=$("bFinSign").value.trim().toUpperCase()||mySign(), now=new Date().toISOString();
  const canc=await ntfyCancel(ob.b.alerts);
  const ok=await commit(d=>{ for(const s of d.sets){ const b=s.burns.find(x=>x.id===id); if(b){ if(b.rt||b.noTime) return false; markCancelled(b,canc); if(rt) b.rt=rt; else b.noTime=true; if(note) b.note=[b.note,note].filter(Boolean).join(" / "); b.rtBy=by; b.rtAt=now; return; } } return false; },
    rt?`ICC run time: ${ob.b.sn} ${rt} ${by}`:`ICC no time: ${ob.b.sn} ${by}`);
  if(ok==="skip"){ say($("bMsg"),"warn","Someone already closed that burn. Here's the latest."); renderEntry(); return; }
  if(!ok) return; rtSet("bFinRT",""); $("bFinNote").value=""; $("bFinRtNote").value=""; document.querySelector("#bFinish details").open=false; window.scrollTo(0,0);
  say($("bMsg"),"good",rt?`Run time ${esc(rt)} saved for S/N ${esc(ob.b.sn)}.`:`S/N ${esc(ob.b.sn)} closed without a time.`); renderEntry();
  const s=curSet(); if(setFull(s)){ const fs=burnsSinceFilter(); await dialog("Set finished",`<p>That was burn ${s.spec.burns}. The next part starts a new set of ${I.spec.per} electrodes, back at orbit ${f4(I.spec.orbit)}.</p>${fs&&I.spec.filt&&fs.n>=I.spec.filt?`<p><b>Filters are due now.</b> Change them and log it on F-031 before the next burn.</p>`:""}`,[{t:"OK",v:0}]); } }
$("bFinGo").addEventListener("click",()=>{ const rt=rtGet("bFinRT"); if(!rt||!rtOk(rt)) return say($("bMsg"),"bad","Enter the hours and minutes it ran (minutes 0 to 59)."); finishBurn(rt,$("bFinRtNote").value.trim()); });
["bFinRTh","bFinRTm"].forEach(id=>$(id).addEventListener("keydown",e=>{ if(e.key==="Enter") $("bFinGo").click(); }));
$("bFinNo").addEventListener("click",()=>{ const n=$("bFinNote").value.trim(); if(!n) return say($("bMsg"),"bad","Write what happened before closing it without a time."); finishBurn("",n); });
function findBurn(id){ for(const s of I.sets){ const b=s.burns.find(x=>x.id===id); if(b) return {s,b}; } return null; }
function startEdit(id){ const f=findBurn(id); if(!f) return; editId=id; document.querySelector('nav button[data-tab="entry"]').click();
  const b=f.b; $("bSN").value=b.sn; fillVals(b); setDiff(!!b.diff); rtSet("bRT",b.rt); $("bSign").value=b.sign; $("bDate").value=b.date; $("bNote").value=b.note||"";
  $("bSave").textContent="Save changes"; $("bCancel").hidden=false; document.querySelector('nav button[data-tab="entry"]').textContent="Edit burn"; say($("bMsg")); renderEntry(); window.scrollTo(0,0); }
function stopEdit(){ editId=null; $("bSave").textContent="Save burn"; $("bCancel").hidden=true; document.querySelector('nav button[data-tab="entry"]').textContent="New burn";
  ["bSN","bRTh","bRTm","bNote"].forEach(id=>$(id).value=""); $("bChip").value="0"; setDiff(false); $("bDate").value=today(); $("bSign").value=mySign(); }
$("bCancel").addEventListener("click",()=>{ stopEdit(); say($("bMsg")); renderEntry(); });

function dialog(title,html,buttons){ return new Promise(res=>{ $("dlgT").textContent=title; $("dlgB").innerHTML=html;
  $("dlgBtns").innerHTML=buttons.map((b,i)=>`<button type="button" class="btn${b.alt?" alt":""}" data-i="${i}">${esc(b.t)}</button>`).join("");
  $("dlg").hidden=false; $("dlgBtns").querySelectorAll("button").forEach(x=>x.onclick=()=>{ $("dlg").hidden=true; res(buttons[+x.dataset.i].v); }); }); }

$("bSave").addEventListener("click",async()=>{
  const sn=$("bSN").value.trim().toUpperCase(), rt=rtGet("bRT"), sign=$("bSign").value.trim().toUpperCase(), date=$("bDate").value, note=$("bNote").value.trim(), diff=$("bDiff").checked;
  const orbit=num($("bOrb").value), yp=num($("bYp").value), ym=num($("bYm").value);
  if(!sn) return say($("bMsg"),"bad","Enter the part serial number.");
  if(![orbit,yp,ym].every(isFinite)) return say($("bMsg"),"bad","The orbit and both depths have to be numbers.");
  if(!rtOk(rt)) return say($("bMsg"),"bad","Run time: hours in the first box, minutes (0 to 59) in the second.");
  if(!sign) return say($("bMsg"),"bad","Enter your initials.");
  if(!date) return say($("bMsg"),"bad","Enter the date.");
  if(diff&&!note) return say($("bMsg"),"bad","Different values were used, so write why in the note.");
  if(!mySign()) LS.set("f031sign",sign);
  const now=new Date().toISOString();
  if(editId){ const id=editId;
    const ok=await commit(d=>{ for(const s of d.sets){ const b=s.burns.find(x=>x.id===id); if(b){ (b.hist=b.hist||[]).push({sn:b.sn,orbit:b.orbit,yp:b.yp,ym:b.ym,diff:b.diff,rt:b.rt,sign:b.sign,date:b.date,note:b.note,ed:b.ed||b.at}); Object.assign(b,{sn,orbit,yp,ym,diff,rt,sign,date,note,ed:now}); return; } } return false; },`ICC edit: ${sn} ${sign}`);
    if(ok===true){ stopEdit(); say($("bMsg"),"good",`Changes saved for S/N ${esc(sn)}.`); renderEntry(); } return; }
  const due=burnsSinceFilter();
  if(due&&I.spec.filt&&due.n>=I.spec.filt){ const v=await dialog("Filters are overdue",`<p>${due.n} burns since the last filter change on ${esc(machName())} (${fmtDate(due.lf.date)}). The filters should be changed before this burn.</p><p>If they were changed, log it on F-031 first so the count resets.</p>`,[{t:"Open F-031 to log it",v:"f031"},{t:"Save this burn anyway",v:"go",alt:true},{t:"Cancel",v:"no",alt:true}]);
    if(v==="f031"){ location.href=f031Link(); return; } if(v!=="go") return; }
  const nb=nextBurn(), chip=nb.newSet?Math.max(0,Math.round(+$("bChip").value||0)):0, ex=expect(nb.spec,nb.k);
  if(nb.newSet){ const h=eHand().qty, take=I.spec.per+chip;
    const go=await dialog("Start a new electrode set?",`<p>${setLabel(null)}, burn 1. Load a fresh set of ${I.spec.per} electrodes and run the start values:</p><p class="big"><b>Orbit ${f4(ex.orbit)} &middot; Y+ ${f4(ex.yp)} &middot; Y- ${f4(ex.ym)}</b></p><p>This takes ${take} good electrode${take===1?"":"s"} from stock${chip?` (${chip} chipped go on the chipped pile for the maker)`:""}: ${h} on hand, ${h-take} after.</p>`,[{t:"Start the new set",v:true},{t:"Cancel",v:false,alt:true}]);
    if(!go) return; }
  const burn={id:uid(),sn,orbit,yp,ym,diff:diff||undefined,rt,sign,date,note,at:now};
  const ok=await commit(d=>{ const s=d.sets[d.sets.length-1], lb=s&&s.burns[s.burns.length-1];
    if(lb&&!lb.rt&&!lb.noTime) return false;   // another phone started a burn that's still cutting
    if(nb.newSet){ if(s&&s.burns.length<s.spec.burns) return false; d.sets.push({id:uid(),at:now,by:sign,spec:JSON.parse(JSON.stringify(d.spec)),per:d.spec.per,chip,burns:[burn]}); }
    else { if(!s||s.id!==nb.set.id||s.burns.length!==nb.k-1) return false; s.burns.push(burn); } },`ICC burn ${nb.k}: ${sn} ${sign}`);
  if(ok==="skip"){ say($("bMsg"),"warn","Someone else saved a burn at the same moment. Check the set and burn number above, then save again."); renderEntry(); return; }
  if(!ok) return;
  ["bSN","bRTh","bRTm","bNote"].forEach(id=>$(id).value=""); $("bChip").value="0"; $("bChipBox").open=false; setDiff(false);
  say($("bMsg"),"good",`Saved: burn ${nb.k} of ${setLabel(curSet()).toLowerCase()}, S/N ${esc(sn)}.${rt?"":" Enter the run time here when it's done cutting."}`); renderEntry();
  if(!rt) return;   // still cutting: the set-finished and filter messages come when the run time goes in
  const fs=burnsSinceFilter(), s=curSet();
  if(fs&&I.spec.filt&&fs.n>=I.spec.filt) await dialog("Filters are due",`<p>${fs.n} burns since the last filter change on ${esc(machName())}. Change the filters before the next burn, then log it on F-031.</p>`,[{t:"Open F-031",v:1},{t:"Later",v:0,alt:true}]).then(v=>{ if(v) location.href=f031Link(); });
  else if(setFull(s)) await dialog("Set finished",`<p>That was burn ${s.spec.burns}. The next burn starts a new set of ${I.spec.per} electrodes, back at orbit ${f4(I.spec.orbit)}.</p>`,[{t:"OK",v:0}]);
});

// ---------- re-cut: an undersize part opened up to size; part of that part's burn, not a new burn ----------
function recentBurns(){ const out=[]; for(let i=I.sets.length-1;i>=0&&out.length<10;i--){ const s=I.sets[i]; for(let j=s.burns.length-1;j>=0&&out.length<10;j--){ const b=s.burns[j]; if(b.rt||b.noTime) out.push({s,b,k:j+1}); } } return out; }
function rcFill(){ const f=findBurn($("rcPick").value); if(!f) return; const r=(f.b.recuts||[]).slice(-1)[0]||f.b; fillRc(r); }
function fillRc(v){ $("rcOrb").value=f4(v.orbit); $("rcYp").value=f4(v.yp); $("rcYm").value=f4(v.ym); }
function renderRecut(){ const L=recentBurns(), cur=$("rcPick").value;
  $("rcPick").innerHTML=L.length?L.map(x=>`<option value="${esc(x.b.id)}">S/N ${esc(x.b.sn)} &middot; burn ${x.k} &middot; ${shortDate(x.b.date)}${(x.b.recuts||[]).length?` &middot; re-cut ${x.b.recuts.length}x`:""}</option>`).join(""):`<option value="">No finished burns yet</option>`;
  if(L.some(x=>x.b.id===cur)) $("rcPick").value=cur; else if(L.length) rcFill();
  if(!$("rcDate").value) $("rcDate").value=today(); if(!$("rcSign").value) $("rcSign").value=mySign(); }
$("rcPick").addEventListener("change",rcFill);
$("rcSave").addEventListener("click",async()=>{ const id=$("rcPick").value, f=findBurn(id);
  if(!f) return say($("rcMsg"),"bad","Pick the part that was re-cut.");
  const orbit=num($("rcOrb").value), yp=num($("rcYp").value), ym=num($("rcYm").value), rt=rtGet("rcRT"), sign=$("rcSign").value.trim().toUpperCase(), date=$("rcDate").value, note=$("rcNote").value.trim();
  if(![orbit,yp,ym].every(isFinite)) return say($("rcMsg"),"bad","The orbit and both depths have to be numbers.");
  if(!rt||!rtOk(rt)) return say($("rcMsg"),"bad","Enter the re-cut's run time: hours, then minutes (0 to 59).");
  if(!sign) return say($("rcMsg"),"bad","Enter your initials.");
  if(!date) return say($("rcMsg"),"bad","Enter the date.");
  if(!note) return say($("rcMsg"),"bad","Write why it was re-cut. It prints on the sheet.");
  if(!mySign()) LS.set("f031sign",sign);
  const rc={id:uid(),orbit,yp,ym,rt,sign,date,note,at:new Date().toISOString()};
  const ok=await commit(d=>{ for(const s of d.sets){ const b=s.burns.find(x=>x.id===id); if(b){ (b.recuts=b.recuts||[]).push(rc); return; } } return false; },`ICC re-cut: ${f.b.sn} ${rt} ${sign}`);
  if(ok!==true) return;
  ["rcRTh","rcRTm","rcNote"].forEach(k=>$(k).value=""); $("rcDate").value=today();
  say($("rcMsg"),"good",`Re-cut saved for S/N ${esc(f.b.sn)}: orbit ${f4(orbit)}, ${esc(rt)}. It stays part of that burn.`); renderEntry(); });

// ---------- records / print ----------
const inRange=s=>{ const fr=$("pFrom").value, to=$("pTo").value, ok=d=>(!fr||d>=fr)&&(!to||d<=to); return s.burns.some(b=>ok(b.date)||(b.recuts||[]).some(r=>ok(r.date))); };
// Records shows the newest sets unless dates are picked, so it never turns into one long scroll
let rLimit=10;
function renderRecords(){ const last=curSet(), fr=$("pFrom").value, to=$("pTo").value, ranged=!!(fr||to);
  const L=(ranged?I.sets.filter(inRange):I.sets).slice().reverse(), shown=ranged?L:L.slice(0,rLimit), n=L.length, pl=k=>`${k} set${k===1?"":"s"}`;
  $("rInfo").textContent=!I.sets.length?"":ranged?`${pl(n)} with a burn from ${fr?fmtDate(fr):"the first burn"} to ${to?fmtDate(to):"the latest"}, newest first.`:n>shown.length?`The newest ${shown.length} of ${pl(n)}. Pick dates above to see a stretch, like everything since the last audit.`:`${pl(n)}, newest first.`;
  $("rMore").innerHTML=!ranged&&n>shown.length?`<button type="button" class="btn alt small" id="rOlder">Show ${Math.min(10,n-shown.length)} older sets</button>`:"";
  if($("rOlder")) $("rOlder").onclick=()=>{ rLimit+=10; renderRecords(); };
  $("rList").innerHTML=shown.map(s=>`<h3 style="margin:18px 0 6px">Set ${setNo(s)} <span class="hint" style="font-weight:normal">started ${fmtDate(s.burns[0]?s.burns[0].date:dayOf(s.at))} by ${esc(s.by)}${s.chip?` &middot; ${s.chip} chipped swapped`:""}</span></h3>
    <div class="tbl"><table class="log runtbl"><thead><tr><th>#</th><th>Serial Number</th><th>Orbit</th><th>Y+</th><th>Y-</th><th>Run Time</th><th>Initial/Date</th><th></th></tr></thead><tbody>
    ${s.burns.map((b,i)=>`<tr><td>${i+1}</td><td class="l">${esc(b.sn)}${b.note?`<div class="hint">${esc(b.note)}</div>`:""}</td><td class="${b.diff?"off":""}">${f4(b.orbit)}</td><td class="${b.diff?"off":""}">${f4(b.yp)}</td><td class="${b.diff?"off":""}">${f4(b.ym)}</td><td>${b.rt?esc(b.rt):b.noTime?`<span class="hint">no time</span>`:`<span class="hint">cutting</span>`}</td><td>${esc(b.sign)} ${shortDate(b.date)}${b.ed?` <span class="hint">(edited)</span>`:""}</td>
      <td style="white-space:nowrap"><button type="button" class="btn alt small" data-edit="${esc(b.id)}">Edit</button>${s===last&&i===s.burns.length-1?` <button type="button" class="btn danger small" data-del="${esc(b.id)}">Delete</button>`:""}</td></tr>`+(b.recuts||[]).map(r=>`<tr class="rcrow"><td>&#8627;</td><td class="l">${esc(b.sn)} <b>*</b> re-cut<div class="hint">${esc(r.note)}</div></td><td>${f4(r.orbit)}</td><td>${f4(r.yp)}</td><td>${f4(r.ym)}</td><td>${esc(r.rt)}</td><td>${esc(r.sign)} ${shortDate(r.date)}</td><td><button type="button" class="btn danger small" data-rcdel="${esc(b.id)}|${esc(r.id)}">Delete</button></td></tr>`).join("")).join("")}
    </tbody></table></div>`).join("")||`<p class="hint">${ranged&&I.sets.length?"No sets with a burn in those dates.":"No burns yet."}</p>`;
  $("rList").querySelectorAll("[data-edit]").forEach(b=>b.addEventListener("click",()=>startEdit(b.dataset.edit)));
  $("rList").querySelectorAll("[data-rcdel]").forEach(x=>x.addEventListener("click",async()=>{ const [bid,rid]=x.dataset.rcdel.split("|"), f=findBurn(bid); if(!f) return;
    if(!confirm(`Delete this re-cut of S/N ${f.b.sn}? The burn itself stays. It stays in the log's history on GitHub.`)) return;
    await commit(d=>{ for(const s of d.sets){ const b=s.burns.find(y=>y.id===bid); if(b){ const n=(b.recuts||[]).length; b.recuts=(b.recuts||[]).filter(r=>r.id!==rid); if(b.recuts.length===n) return false; if(!b.recuts.length) delete b.recuts; d.deleted.push(rid); return; } } return false; },`ICC delete re-cut: ${f.b.sn}`); }));
  $("rList").querySelectorAll("[data-del]").forEach(b=>b.addEventListener("click",async()=>{ const f=findBurn(b.dataset.del); if(!f) return;
    if(!confirm(`Delete burn ${f.s.burns.length}, S/N ${f.b.sn}?${f.s.burns.length===1?` That removes set ${setNo(f.s)} too, and its electrodes go back on the count.`:""} It stays in the log's history on GitHub.`)) return;
    await commit(d=>{ const s=d.sets[d.sets.length-1]; if(!s||!s.burns.length||s.burns[s.burns.length-1].id!==f.b.id) return false; s.burns.pop(); if(!s.burns.length) d.sets.pop(); d.deleted.push(f.b.id); },`ICC delete: ${f.b.sn}`); })); }
function sheetHtml(s){ const rows=[]; for(let i=0;i<s.spec.burns;i++){ const b=s.burns[i];
    rows.push(b?`<tr><td>${i+1}</td><td class="sn">S/N ${esc(b.sn)}${(b.recuts||[]).length?" *":""}</td><td>${f4(b.orbit)}</td><td>${f4(b.yp)}</td><td>${f4(b.ym)}</td><td>${b.rt?esc(b.rt):b.noTime?`<span class="hint">no time</span>`:`<span class="hint">cutting</span>`}</td><td>${esc(b.sign)} ${shortDate(b.date)}</td></tr>`:`<tr><td>${i+1}</td><td class="sn">S/N</td><td></td><td></td><td></td><td></td><td></td></tr>`);
    if(b) (b.recuts||[]).forEach(r=>rows.push(`<tr class="rc"><td></td><td class="sn">S/N ${esc(b.sn)} * re-cut</td><td>${f4(r.orbit)}</td><td>${f4(r.yp)}</td><td>${f4(r.ym)}</td><td>${esc(r.rt)}</td><td>${esc(r.sign)} ${shortDate(r.date)}</td></tr>`)); }
  const anyRc=s.burns.some(b=>(b.recuts||[]).length);
  const notes=(anyRc?["* Re-cut of an undersize part: part of that part's burn, not counted as another burn."]:[]).concat(s.burns.flatMap((b,i)=>[b.note?`Burn ${i+1}: ${esc(b.note)}`:"",...(b.recuts||[]).map(r=>`Burn ${i+1} re-cut: ${esc(r.note)}`)]).filter(Boolean));
  return `<div class="f30"><div class="ttl">ICC ORBIT SHEET P/N ${esc(I.pn)}</div>
    <table><colgroup><col style="width:5%"><col style="width:20%"><col style="width:13%"><col style="width:13%"><col style="width:13%"><col style="width:16%"><col style="width:20%"></colgroup>
    <tr><th></th><th>Serial Number</th><th>ORBIT</th><th>Y+ Depth</th><th>Y- Depth</th><th>Run Time</th><th>OPR. Initial/Date</th></tr>${rows.join("")}</table>
    ${notes.length?`<div class="sub">${notes.join(" &nbsp; ")}</div>`:""}
    <div class="ftr"><span>${esc(I.form)} Rev ${esc(I.rev)}</span><span>Confidential and Proprietary</span></div></div>`; }
$("pPrint").addEventListener("click",()=>{ const L=I.sets.filter(inRange); if(!L.length) return say($("rMsg"),"bad","No sets in those dates.");
  say($("rMsg")); $("printArea").innerHTML=L.map(sheetHtml).join(""); window.print(); });

// ---------- setup ----------
function renderSetup(){ adminView(); renderAlertSw(); $("sSign").value=mySign(); if(!adminOK) return;
  $("sPN").value=I.pn; $("sForm").value=I.form; $("sRev").value=I.rev;
  $("sOrb").value=f4(I.spec.orbit); $("sYp").value=f4(I.spec.yp); $("sYm").value=f4(I.spec.ym); $("sStep").value=f4(I.spec.step);
  $("sBurns").value=I.spec.burns; $("sPer").value=I.spec.per; $("sFilt").value=I.spec.filt; $("sRunH").value=I.runMin>0?Math.floor(I.runMin/60):""; $("sRunM").value=I.runMin>0?String(I.runMin%60).padStart(2,"0"):"";
  { const A=AL(); renderPeople(); $("aDur").value=A.dur; $("aAft").value=A.aft; $("aStart").value=A.start; $("aEnd").value=A.end;
    $("aDays").innerHTML=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].map((n,i)=>`<label style="display:flex;gap:4px;align-items:center;font-weight:400"><input type="checkbox" data-aday="${i}"${A.days.includes(i)?" checked":""}>${n}</label>`).join("");
    $("aDays").querySelectorAll("[data-aday]").forEach(c=>c.onchange=()=>saveAlerts({days:[...$("aDays").querySelectorAll("[data-aday]:checked")].map(x=>+x.dataset.aday)}));
    const md=s=>{ const [y,m,d]=s.split("-"); return `${+m}/${+d}/${y.slice(2)}`; };
    $("aOff").innerHTML=(A.off||[]).length?A.off.slice().sort((a,b)=>a.from<b.from?-1:1).map(o=>`<div class="hint" style="display:flex;justify-content:space-between;align-items:center;padding:3px 0">${md(o.from)}${o.to!==o.from?` to ${md(o.to)}`:""}<button type="button" class="btn alt small" data-aoff="${o.from}|${o.to}">Remove</button></div>`).join(""):`<div class="hint">None. Add the dates the shop is closed, like holidays.</div>`;
    $("aOff").querySelectorAll("[data-aoff]").forEach(b=>b.onclick=()=>{ const [f,t]=b.dataset.aoff.split("|"); saveAlerts({off:AL().off.filter(o=>!(o.from===f&&o.to===t))}); }); }
  { const R=recentRuns(); $("sRunHint").textContent=(R.length?`Last ${R.length} run time${R.length===1?"":"s"}: shortest ${hm(R[0])}, middle ${hm(R[Math.floor(R.length/2)])}. `:"")+"The typical burn sets the check-back times on Machine started: move the flush hose at half, done at the full time. Pick about the shortest normal run, so the alert comes a little early, not late."; }
  const ms=(F&&F.machines)||[]; $("sMachF").innerHTML=`<option value="">Pick the ICC machine</option>`+ms.map(m=>`<option value="${esc(m.id)}"${m.id===I.mach?" selected":""}>${esc(m.name)}</option>`).join("");
  const h=eHand(), fmt=iso=>{ const d=new Date(iso); return `${d.getMonth()+1}/${d.getDate()}/${d.getFullYear()}`; }, per=I.spec.per, box=I.boxSets||12;
  const log=I.stockLog.filter(e=>e.kind!=="pcount"&&e.kind!=="precv").sort((x,y)=>x.at<y.at?1:-1).slice(0,8), lv=lastVendor(), CL=chipList(lv&&lv.at>h.base.at?lv.at:h.base.at);
  if(h.base.chipped&&!(lv&&lv.at>h.base.at)) CL.unshift({at:h.base.at,date:dayOf(h.base.at),qty:h.base.chipped,by:h.base.by,where:"Already held at the physical count"});
  const since=[h.recv?`+${h.recv} received`:"",h.sets?`-${h.used} in ${h.sets} new set${h.sets===1?"":"s"}`:"",h.chip+h.found?`-${h.chip+h.found} chipped`:"",h.scrap?`-${h.scrap} other scrap`:""].filter(Boolean).join(", ");
  const calc=(p)=>`<span class="hint" id="${p}Tot"></span>`;
  $("sStock").innerHTML=`<div class="stockcard"><div class="onhand${h.qty<per||(lowAt()&&h.qty<=lowAt())?" low":""}"><b>${h.qty}</b> good electrodes on hand <span class="hint">(${Math.floor(Math.max(0,h.qty)/per)} full set${Math.floor(Math.max(0,h.qty)/per)===1?"":"s"} worth)</span></div>
    <div class="hint">${h.base.by?`Counted ${h.base.qty} good on ${fmt(h.base.at)} by ${esc(h.base.by)}`:`Starting from 0, ${fmt(h.base.at)}`}${since?`. Since then: ${since}`:""}.</div>
    <div class="onhand" style="margin-top:12px"><b>${h.pile}</b> chipped held for the maker</div>
    <div class="hint">${lv?`Last reported ${lv.qty} on ${fmt(lv.at)} by ${esc(lv.by)}. `:""}${CL.length?`On the list: ${CL.reduce((t,x)=>t+x.qty,0)} chipped.`:""}</div>
    ${CL.length?`<details><summary>Chipped list for the maker</summary>${CL.map(x=>`<div class="hint">${fmtDate(x.date)} &middot; ${x.qty} &middot; ${esc(x.where)} &middot; ${esc(x.by)}</div>`).join("")}<div class="btns"><button type="button" class="btn alt small" id="sChipPrint">Print the chipped list</button></div></details>`:""}

    <h3 style="margin:16px 0 4px">Received</h3>
    <div class="cnt3"><label class="f">Boxes<input type="number" min="0" step="1" id="sRbx" inputmode="numeric"></label><label class="f">Sets<input type="number" min="0" step="1" id="sRst" inputmode="numeric"></label><label class="f">Loose<input type="number" min="0" step="1" id="sRls" inputmode="numeric"></label></div>
    <div class="row3">${calc("sR")}<button type="button" class="btn alt small" id="sRb">Add received</button></div>

    <h3 style="margin:16px 0 4px">Physical count</h3>
    <div class="cnt3"><label class="f">Full sets<input type="number" min="0" step="1" id="sCst" inputmode="numeric"></label><label class="f">Loose good<input type="number" min="0" step="1" id="sCls" inputmode="numeric"></label><label class="f">Chipped held<input type="number" min="0" step="1" id="sCch" inputmode="numeric"></label></div>
    <div class="row3">${calc("sC")}<button type="button" class="btn alt small" id="sCb">Set count</button></div>
    <div class="hint">Count wrapped sets, loose good ones (spares left from covering chipped ones) and the chipped ones kept aside. Chipped are never counted as good.</div>

    <h3 style="margin:16px 0 4px">Take off</h3>
    <div class="row3"><label class="f">Chipped found<input type="number" min="1" step="1" id="sKq" inputmode="numeric" placeholder="how many"></label><button type="button" class="btn alt small" id="sKb">Move to chipped</button></div>
    <div class="row3"><label class="f">Other scrap (broken, lost)<input type="number" min="1" step="1" id="sXq" inputmode="numeric" placeholder="how many"></label><button type="button" class="btn alt small" id="sXb">Take off</button></div>
    <div class="row3"><label class="f">Chipped reported or sent to the maker<input type="number" min="1" step="1" id="sVq" inputmode="numeric" value="${h.pile>0?h.pile:""}"></label><button type="button" class="btn alt small" id="sVb">Mark reported</button></div>

    <h3 style="margin:16px 0 4px">Settings</h3>
    <div class="cnt3"><label class="f">Sets per box<input type="number" min="1" step="1" id="sBox" value="${box}"></label><label class="f">Order more at (sets)<input type="number" min="0" step="1" id="sLow" value="${I.lowSets??""}"></label><span></span></div>
    <div class="hint">${I.lowSets?`Warns at ${lowAt()} good electrodes or fewer (${I.lowSets} sets of ${per}), so there is time to make and ship more.`:"Order more at 0 turns the reorder warning off."} Electrodes per set is under Start values.</div>
    ${log.length?`<details><summary>Counts, deliveries and take-offs</summary>${log.map(e=>`<div class="hint">${fmt(e.at)} &middot; ${e.kind==="count"?`counted ${e.qty} good, ${e.chipped||0} chipped`:e.kind==="recv"?`received ${e.qty}`:e.kind==="chip"?`${e.qty} chipped found`:e.kind==="vendor"?`${e.qty} chipped reported to the maker`:`${e.qty} other scrap`} &middot; ${esc(e.by)}</div>`).join("")}</details>`:""}</div>`;
  const who=()=>mySign()||"ADMIN", S=(op,msg)=>adminOK?commit(op,msg):(adminView(),false), n=id=>Math.max(0,Math.round(+$(id).value||0)), now=()=>new Date().toISOString();
  const rTot=()=>n("sRbx")*box*per+n("sRst")*per+n("sRls"), cTot=()=>n("sCst")*per+n("sCls");
  const showTot=()=>{ $("sRTot").textContent=rTot()?`= ${rTot()} electrodes (${n("sRbx")} x ${box} x ${per} + ${n("sRst")} x ${per} + ${n("sRls")})`:""; $("sCTot").textContent=(cTot()||n("sCch"))?`= ${cTot()} good (${n("sCst")} x ${per} + ${n("sCls")}), ${n("sCch")} chipped`:""; };
  ["sRbx","sRst","sRls","sCst","sCls","sCch"].forEach(id=>$(id).addEventListener("input",showTot));
  $("sRb").onclick=()=>{ const q=rTot(); if(!(q>0)) return say($("sMsg"),"bad","Enter the boxes, sets or loose electrodes that came in.");
    S(d=>{ d.stockLog.push({id:uid(),kind:"recv",qty:q,at:now(),by:who()}); },`ICC stock: received ${q}`); };
  $("sCb").onclick=()=>{ const q=cTot(), c=n("sCch"); if(["sCst","sCls","sCch"].every(id=>$(id).value==="")) return say($("sMsg"),"bad","Enter the full sets, loose good ones and chipped ones counted.");
    if((q!==h.qty||c!==h.pile)&&!confirm(`The log shows ${h.qty} good and ${h.pile} chipped. Set it to ${q} good and ${c} chipped, as counted? Everything from now on counts from here.`)) return;
    S(d=>{ d.stockLog.push({id:uid(),kind:"count",qty:q,chipped:c,at:now(),by:who()}); },`ICC stock: counted ${q} good, ${c} chipped`); };
  $("sKb").onclick=()=>{ const q=n("sKq"); if(!(q>0)) return say($("sMsg"),"bad","Enter how many chipped ones were found.");
    S(d=>{ d.stockLog.push({id:uid(),kind:"chip",qty:q,at:now(),by:who(),note:"Found in stock"}); },`ICC stock: ${q} chipped found`); };
  $("sXb").onclick=()=>{ const q=n("sXq"); if(!(q>0)) return say($("sMsg"),"bad","Enter how many to take off.");
    S(d=>{ d.stockLog.push({id:uid(),kind:"scrap",qty:q,at:now(),by:who()}); },`ICC stock: ${q} other scrap`); };
  $("sVb").onclick=()=>{ const q=n("sVq"); if(!(q>0)) return say($("sMsg"),"bad","Enter how many chipped ones were reported or sent back.");
    if(q>h.pile&&!confirm(`Only ${h.pile} chipped are held. Mark ${q} reported anyway?`)) return;
    S(d=>{ d.stockLog.push({id:uid(),kind:"vendor",qty:q,at:now(),by:who()}); },`ICC stock: ${q} chipped reported to the maker`); };
  $("sBox").onchange=()=>{ const q=n("sBox"); if(!(q>0)) return renderSetup(); S(d=>{ d.boxSets=q; },`ICC stock: ${q} sets per box`); };
  if($("sChipPrint")) $("sChipPrint").onclick=()=>{ const tot=CL.reduce((t,x)=>t+x.qty,0);
    $("printArea").innerHTML=`<div style="font-family:Arial,sans-serif;color:#000;width:7.5in"><h2 style="margin:0 0 4pt">Chipped electrodes, P/N ${esc(I.pn)}</h2><div style="margin:0 0 10pt">${lv?`Since the last report on ${fmt(lv.at)}`:"All recorded"} &middot; ${tot} chipped</div>
      <table style="width:100%;border-collapse:collapse">${["<tr><th>Date</th><th>Qty</th><th>Where found</th><th>By</th></tr>",...CL.map(x=>`<tr><td>${fmtDate(x.date)}</td><td>${x.qty}</td><td>${esc(x.where)}</td><td>${esc(x.by)}</td></tr>`)].join("").replace(/<t([hd])>/g,'<t$1 style="border:1px solid #000;padding:4pt 6pt;text-align:left">')}</table></div>`; window.print(); };
  $("sLow").onchange=()=>{ const q=Math.max(0,Math.round(+$("sLow").value||0)); S(d=>{ d.lowSets=q; delete d.low; },`ICC stock: reorder at ${q} sets`); };
}
const setSpec=(key,id,isInt)=>$(id).addEventListener("change",()=>{ if(!adminOK) return; const v=isInt?Math.round(+$(id).value):num($(id).value);
  if(!isFinite(v)||(isInt&&v<(key==="filt"?0:1))){ say($("sMsg"),"bad","That has to be a number."); return renderSetup(); }
  commit(d=>{ d.spec[key]=v; },`ICC setup: ${key} ${v}`); });
setSpec("orbit","sOrb"); setSpec("yp","sYp"); setSpec("ym","sYm"); setSpec("step","sStep"); setSpec("burns","sBurns",1); setSpec("per","sPer",1); setSpec("filt","sFilt",1);
[["pn","sPN"],["form","sForm"],["rev","sRev"]].forEach(([k,id])=>$(id).addEventListener("change",()=>{ if(!adminOK) return; const v=$(id).value.trim()||blank()[k]; commit(d=>{ d[k]=v; },`ICC setup: ${k}`); }));
function saveAlerts(patch){ if(!adminOK) return; commit(d=>{ d.alerts=Object.assign({},ALERT_DEF,d.alerts||{},patch); },"ICC setup: phone alerts"); }
// Who gets the alerts: list in Setup (admin). Editing or removing the picked person keeps topic/who in step.
function renderPeople(){ const A=AL(), P=peopleOf(A), el=$("aPeople"); if(!el) return;
  el.innerHTML=P.length?P.map((p,i)=>{ const act=p.topic===A.topic&&(p.sign||"")===(A.who||"");
    return `<div class="row3" style="align-items:end"><label class="f">Initials<input data-ps="${i}" type="text" maxlength="8" autocapitalize="characters" value="${esc(p.sign||"")}"${p.sign?"":` placeholder="add initials"`}></label>
      <label class="f">ntfy topic${act?` <span style="color:var(--good)">(picked)</span>`:""}<input data-pt="${i}" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(p.topic)}"></label>
      <button type="button" class="btn alt small" data-pdel="${i}">Remove</button></div>`; }).join(""):`<p class="hint">Nobody yet. Add initials and a topic below. No one listed = no phone alerts.</p>`;
  const save=(L,extra)=>saveAlerts(Object.assign({people:L},extra||{}));
  el.querySelectorAll("[data-ps]").forEach(x=>x.onchange=()=>{ const i=+x.dataset.ps, L=P.map(p=>Object.assign({},p)), v=x.value.trim().toUpperCase(), was=L[i];
    const act=was.topic===A.topic&&(was.sign||"")===(A.who||""); L[i]=Object.assign({},was,{sign:v}); save(L,act?{who:v}:null); });
  el.querySelectorAll("[data-pt]").forEach(x=>x.onchange=()=>{ const i=+x.dataset.pt, t=x.value.trim(), L=P.map(p=>Object.assign({},p)), was=L[i];
    if(!TOPIC_OK(t)) { x.value=was.topic; return say($("aMsg"),"bad","The topic can only have letters, numbers, - and _."); }
    const act=was.topic===A.topic&&(was.sign||"")===(A.who||""); L[i]=Object.assign({},was,{topic:t}); save(L,act?{topic:t}:null); });
  el.querySelectorAll("[data-pdel]").forEach(x=>x.onclick=()=>{ const i=+x.dataset.pdel, was=P[i];
    if(!confirm(`Remove ${was.sign||"this person"} from phone alerts?`)) return;
    const L=P.filter((_,j)=>j!==i), act=was.topic===A.topic&&(was.sign||"")===(A.who||"");
    save(L,act?(L[0]?{topic:L[0].topic,who:L[0].sign||""}:{topic:"",who:""}):null); }); }
$("aPAdd").addEventListener("click",()=>{ if(!adminOK) return; const s=$("aNewSign").value.trim().toUpperCase(), t=$("aNewTopic").value.trim(), A=AL(), P=peopleOf(A);
  if(!s) return say($("aMsg"),"bad","Enter their initials.");
  if(!TOPIC_OK(t)) return say($("aMsg"),"bad","Enter their ntfy topic (letters, numbers, - and _ only).");
  if(P.some(p=>(p.sign||"")===s)) return say($("aMsg"),"bad",`${s} is already on the list.`);
  $("aNewSign").value=""; $("aNewTopic").value=""; say($("aMsg"),"","");
  saveAlerts(Object.assign({people:P.concat([{sign:s,topic:t}])},A.topic?{}:{topic:t,who:s})); });
["aDur","aAft"].forEach(id=>$(id).addEventListener("change",()=>saveAlerts({[id==="aDur"?"dur":"aft"]:$(id).value})));
["aStart","aEnd"].forEach(id=>$(id).addEventListener("change",()=>saveAlerts({[id==="aStart"?"start":"end"]:$(id).value})));
$("aOffAdd").addEventListener("click",()=>{ const f=$("aOffFrom").value, t=$("aOffTo").value||f;
  if(!f) return say($("aMsg"),"bad","Pick the first day off.");
  if(t<f) return say($("aMsg"),"bad","The last day off can't be before the first.");
  $("aOffFrom").value=""; $("aOffTo").value=""; saveAlerts({off:AL().off.concat([{from:f,to:t}])}); });
$("aTest").addEventListener("click",async()=>{ const A=AL(); if(!A.topic) return say($("aMsg"),"bad","Add someone to the list first.");
  say($("aMsg"),"","Sending...");
  try{ const ok=await ntfySend(A.topic,"ICC: test notice","This is how the check-back notices will come in.",A.dur);
    say($("aMsg"),ok?"good":"bad",ok?`Sent to ${esc(A.who||"the picked topic")} at ${PRI[A.dur]} priority, by way of GitHub. It should arrive within a minute.`:"ntfy didn't take it. Check the topic name."); }
  catch(e){ say($("aMsg"),"bad",`Not sent: ${esc(sendWhy(String((e&&e.message)||e)))}.`); } });
["sRunH","sRunM"].forEach(id=>$(id).addEventListener("change",()=>{ if(!adminOK) return;
  const h=$("sRunH").value.trim(), mi=$("sRunM").value.trim(), m=(h||mi)?(+h||0)*60+(+mi||0):0;
  if((h||mi)&&(!/^\d*$/.test(h)||!/^\d*$/.test(mi)||+mi>59||!(m>0))){ say($("sMsg"),"bad","Typical burn: hours in the first box, minutes (0 to 59) in the second. Leave both blank to turn it off."); return renderSetup(); }
  if(m===(I.runMin||0)) return;
  commit(d=>{ if(m) d.runMin=m; else delete d.runMin; },`ICC setup: typical burn ${m?hm(m):"cleared"}`); }));
$("sMachF").addEventListener("change",()=>{ if(!adminOK) return; const v=$("sMachF").value; commit(d=>{ d.mach=v; },"ICC setup: machine"); });
function qrSvg(text){ const B=window.shopBrand(S,F); return window.shopQr(text,B.logo,'width:3in;height:3in;display:block;margin:0 auto',B.qrShape); }
$("sQr").addEventListener("click",()=>{ if(!adminOK) return; if(location.protocol==="file:") return say($("sMsg"),"bad","Open the log from its web address first; the code points at whatever address this page has.");
  $("printArea").innerHTML=`<div style="text-align:center;font-family:Arial,sans-serif;padding-top:.5in">${qrSvg(location.href.split(/[?#]/)[0])}<div style="font-size:20pt;font-weight:bold;margin-top:.15in">ICC Orbit Sheet</div><div style="font-size:12pt">P/N ${esc(I.pn)} &middot; scan to log a burn (${esc(I.form)})</div></div>`; window.print(); });

window.formDirty=()=>!!($("bSN").value.trim()||$("bFinRtNote").value.trim()||$("bFinRTh").value.trim()||$("bFinRTm").value.trim()||$("bNote").value.trim()||editId);
function renderAll(){ const B=window.shopBrand(S,F); showBrand(B); if(F||S) LS.set("f031brand",JSON.stringify({company:B.company,logo:B.logo}));
  $("ttl").textContent=`ICC Orbit Sheet P/N ${I.pn}`; formNav($("formLine"),I.rev,I.mach?{"index.html":"?m="+encodeURIComponent(I.mach)}:null);
  renderEntry(); renderRecords(); renderSetup(); }

// ---------- start ----------
const hidePw=()=>document.querySelectorAll(".pwwrap").forEach(w=>{ const i=w.querySelector("input"), b=w.querySelector("button"); i.type="password"; b.textContent="Show"; b.setAttribute("aria-label","Show password"); });
document.querySelectorAll('input[type="password"]').forEach(inp=>{ const w=document.createElement("span"); w.className="pwwrap";
  inp.parentNode.insertBefore(w,inp); w.appendChild(inp); const b=document.createElement("button"); b.type="button"; b.className="pwbtn"; b.textContent="Show"; b.setAttribute("aria-label","Show password");
  b.addEventListener("click",()=>{ const show=inp.type==="password"; inp.type=show?"text":"password"; b.textContent=show?"Hide":"Show"; b.setAttribute("aria-label",(show?"Hide":"Show")+" password"); inp.focus(); });
  w.appendChild(b); });
// Pull the latest log when the page comes back into view: switching tabs or waking a phone (visibilitychange),
// and clicking back into a browser window on a computer that was only behind other windows (focus, which
// visibilitychange doesn't report). The 15-second guard keeps the two from pulling twice for one return.
let lastBack=0;
const comeBack=()=>{ if(document.visibilityState!=="visible"||editId||Date.now()-lastBack<15000) return; lastBack=Date.now(); refresh(true); };
document.addEventListener("visibilitychange",comeBack); window.addEventListener("focus",comeBack);
if(!CFG||!CFG.lock){ document.body.innerHTML='<div class="lock"><h2>Not set up yet</h2><p class="hint">config.js is missing. It is the same config.js the F-031 log uses; put this page next to it.</p></div>'; }
else { adminOK=!CFG.admin||LS.get("f031admin")===CFG.admin.hash; TOKEN=LS.get("f031token"); if(TOKEN) open_(); else showLock(); }

["pFrom","pTo"].forEach(k=>$(k).addEventListener("change",renderRecords));
