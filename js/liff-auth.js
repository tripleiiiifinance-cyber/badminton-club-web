var BadmintonLiffAuth=(function(){'use strict';var G=typeof globalThis!=='undefined'?globalThis:this;var SKEW_MS=60000,RELOGIN_GAP_MS=120000,RELOGIN_KEY='bdm-liff-relogin-at',INIT_TIMEOUT_MS=15000;var MESSAGES={LIFF_NOT_CONFIGURED:'ระบบยังไม่ได้ตั้งค่าการล็อกอิน LINE (LIFF ID) แจ้งผู้ดูแลก๊วน',LIFF_SDK_MISSING:'โหลดระบบล็อกอิน LINE ไม่สำเร็จ ตรวจสัญญาณเน็ตแล้วเปิดหน้านี้ใหม่',LIFF_INIT_FAILED:'เริ่มระบบล็อกอิน LINE ไม่สำเร็จ ปิดหน้านี้แล้วเปิดใหม่จากลิงก์ในกลุ่ม LINE',LOGIN_REDIRECT:'กำลังพาไปล็อกอิน LINE…',TOKEN_EXPIRED:'การล็อกอินหมดอายุ กำลังล็อกอินใหม่…',RELOGIN_LOOP:'ล็อกอิน LINE ใหม่แล้วแต่ระบบยังยืนยันตัวตนไม่ได้ จึงหยุดล็อกอินอัตโนมัติ กด "ล็อกอินใหม่" เพื่อลองอีกครั้ง (ถ้ายังไม่ได้ แจ้งผู้ดูแลก๊วน)',LOGIN_MANUAL:'เบราว์เซอร์นี้ปิดการเก็บข้อมูลชั่วคราว ระบบจึงไม่ล็อกอินให้อัตโนมัติ กด "ล็อกอินใหม่" เพื่อล็อกอิน LINE',NO_ID_TOKEN:'ไม่ได้รับข้อมูลยืนยันตัวตนจาก LINE (ต้องอนุญาตสิทธิ์ openid) แจ้งผู้ดูแลก๊วน',ACCOUNT_CHANGED:'บัญชี LINE ในเครื่องนี้เปลี่ยนไป คำสั่งนี้จึงยังไม่ถูกส่ง ระบบกำลังโหลดข้อมูลของบัญชีปัจจุบัน ตรวจแล้วกดใหม่อีกครั้ง',LIFF_INIT_TIMEOUT:'ระบบล็อกอิน LINE ไม่ตอบ ตรวจสัญญาณเน็ตแล้วกด "ลองใหม่" (ถ้ายังไม่ได้ ปิดหน้านี้แล้วเปิดใหม่จากลิงก์ในกลุ่ม LINE)',LOGIN_REDIRECT_TIMEOUT:'ยังไปหน้าล็อกอิน LINE ไม่ได้ กด "ลองใหม่" (ถ้ายังไม่ได้ ปิดหน้านี้แล้วเปิดใหม่จากลิงก์ในกลุ่ม LINE)'};function messageOf(code){return MESSAGES[code]||'ล็อกอิน LINE ไม่สำเร็จ ลองเปิดหน้านี้ใหม่';}
function fail(code){var e=new Error(code);e.code=code;e.messageTh=messageOf(code);return e;}
function tokenPayload(token){try{var part=String(token).split('.')[1];if(!part)return null;var b64=part.replace(/-/g,'+').replace(/_/g,'/');while(b64.length%4)b64+='=';var json=typeof atob==='function'?atob(b64):Buffer.from(b64,'base64').toString('binary');var p=JSON.parse(json);return p&&typeof p==='object'?p:null;}catch(e){return null;}}
function tokenExpMs(token){var p=tokenPayload(token),exp=p&&p.exp;return typeof exp==='number'?exp*1000:null;}
function tokenSub(token){var p=tokenPayload(token),s=p&&p.sub;return typeof s==='string'&&s?s:null;}
function create(o){o=o||{};var liff=o.liff||G.liff||null;var now=o.now||function(){return Date.now();};var loc=o.location||G.location||null;var store=o.storage!==undefined?o.storage:(function(){try{return G.sessionStorage||null;}catch(e){return null;}})();var onState=typeof o.onState==='function'?o.onState:function(){};var ready=null,leaving=false,stopped=null,expired=false,noToken=false,initDone=false,accountChanged=false;var EARLY_KEY='bdm-liff-idt';function readEarly(){try{var o=JSON.parse((store&&store.getItem(EARLY_KEY))||'null');if(!o||typeof o.t!=='string'||!o.t)return null;var exp=tokenExpMs(o.t);if(exp==null||exp-SKEW_MS<=now()){dropEarly();return null;}
return o.t;}catch(e){return null;}}
function saveEarly(t){try{if(store)store.setItem(EARLY_KEY,JSON.stringify({t:t,exp:tokenExpMs(t)}));}catch(e){}}
function dropEarly(){try{if(store&&typeof store.removeItem==='function')store.removeItem(EARLY_KEY);}catch(e){}}
var early=readEarly(),stored=early,earlyRejected=false,savedTok=early;function earlyToken(){return!initDone&&!earlyRejected&&!leaving&&!stopped&&!noToken?early:null;}
function redirectUri(){return o.redirectUri||(loc?String(loc.href).split('#')[0]:undefined);}
function never(){return new Promise(function(){});}
function recentRelogin(){try{var t=+(store&&store.getItem(RELOGIN_KEY));return!!t&&now()-t<RELOGIN_GAP_MS;}catch(e){return false;}}
function markRelogin(){try{if(!store)return false;var v=String(now());store.setItem(RELOGIN_KEY,v);return store.getItem(RELOGIN_KEY)===v;}catch(e){return false;}}
function stop(code){if(!stopped){stopped=code;dropEarly();early=null;onState({state:'error',stopped:true,code:code,message:messageOf(code)});}
return stopped;}
function autoLogin(code){if(stopped)return null;if(recentRelogin()){stop('RELOGIN_LOOP');return null;}
if(!markRelogin()){stop('LOGIN_MANUAL');return null;}
return goLogin(code);}
function goLogin(code){if(leaving)return never();leaving=true;dropEarly();early=null;onState({state:'redirecting',code:code,message:messageOf(code)});var inClient=false;try{inClient=typeof liff.isInClient==='function'&&liff.isInClient();}catch(e){inClient=false;}
if(inClient&&loc&&typeof loc.reload==='function'){loc.reload();return never();}
if(code==='TOKEN_EXPIRED'&&typeof liff.logout==='function'){try{liff.logout();}catch(e){}}
liff.login({redirectUri:redirectUri()});return never();}
function loginNow(){if(leaving)return false;markRelogin();if(!o.liffId||!liff||typeof liff.login!=='function'){if(loc&&typeof loc.reload==='function'){leaving=true;loc.reload();return true;}
return false;}
var loggedIn=false;try{loggedIn=typeof liff.isLoggedIn==='function'&&liff.isLoggedIn();}catch(e){loggedIn=false;}
if(loggedIn)goLogin('TOKEN_EXPIRED');else goLogin('LOGIN_REDIRECT');return true;}
function withDeadline(p){var ms=+o.initTimeoutMs>0?+o.initTimeoutMs:INIT_TIMEOUT_MS;var setT=o.setTimeout||setTimeout,clearT=o.clearTimeout||clearTimeout;return new Promise(function(resolve,reject){var done=false;var t=setT(function(){if(done)return;done=true;expired=true;reject(fail(leaving?'LOGIN_REDIRECT_TIMEOUT':'LIFF_INIT_TIMEOUT'));},ms);if(t&&typeof t.unref==='function')t.unref();p.then(function(v){if(done)return;done=true;clearT(t);resolve(v);},function(e){if(done)return;done=true;clearT(t);reject(e);});});}
function init(){if(ready)return ready;if(!o.liffId)ready=Promise.reject(fail('LIFF_NOT_CONFIGURED'));else if(!liff||typeof liff.init!=='function')ready=Promise.reject(fail('LIFF_SDK_MISSING'));else{onState({state:'initializing'});var inner=Promise.resolve().then(function(){return liff.init({liffId:o.liffId});})
.then(function(){if(expired)return false;if(!liff.isLoggedIn()){var go=autoLogin('LOGIN_REDIRECT');if(!go)throw fail(stopped);return go;}
initDone=true;var cur=null;try{cur=liff.getIDToken();}catch(e){cur=null;}
if(stored&&cur&&tokenSub(cur)!==tokenSub(stored)){accountChanged=true;dropEarly();early=null;savedTok=null;onState({state:'account-changed'});}
onState({state:'ready'});return true;},function(){throw fail('LIFF_INIT_FAILED');});ready=withDeadline(inner);}
ready.catch(function(e){initDone=true;if(!stopped)onState({state:'error',code:e.code,message:e.messageTh||messageOf(e.code)});});return ready;}
function idToken(opts){var forWrite=!!(opts&&opts.forWrite),before=!initDone;var e0=forWrite?null:earlyToken();if(e0)return Promise.resolve(e0);return init().then(function(){if(forWrite&&before&&accountChanged)throw fail('ACCOUNT_CHANGED');if(stopped||noToken)return null;var t=liff.getIDToken();if(!t){if(!noToken){noToken=true;dropEarly();early=null;onState({state:'error',code:'NO_ID_TOKEN',message:messageOf('NO_ID_TOKEN')});}
return null;}
var exp=tokenExpMs(t);if(exp!=null&&exp-SKEW_MS<=now())return autoLogin('TOKEN_EXPIRED');if(t!==savedTok){savedTok=t;saveEarly(t);}
return t;},function(){return null;});}
function onUnauthenticated(res,usedToken,retried){if(!ready||leaving||stopped)return;if(res&&res.code&&res.code!=='UNAUTHENTICATED')return;if(!retried&&stored&&usedToken===stored){if(!earlyRejected){earlyRejected=true;early=null;if(savedTok===stored){savedTok=null;dropEarly();}}
return'retry';}
ready.then(function(){autoLogin('TOKEN_EXPIRED');},function(){});}
return{init:init,idToken:idToken,onUnauthenticated:onUnauthenticated,loginNow:loginNow,hasEarlyToken:function(){return!!earlyToken();},isLeaving:function(){return leaving;},isStopped:function(){return!!stopped||noToken;},isNoToken:function(){return noToken;}};}
var INVITE_RE=/^[A-Za-z0-9_-]{8,64}$/;var LIFF_ID_RE=/^\d{6,20}-[A-Za-z0-9]{4,40}$/;function buildInviteUrl(target,inv){if(typeof inv!=='string'||!INVITE_RE.test(inv)||typeof target!=='string')return null;var q='?page=event&inv='+inv;if(LIFF_ID_RE.test(target))return'https://liff.line.me/'+target+q;var m=/^https:\/\/([A-Za-z0-9.-]{1,253})(\/[A-Za-z0-9\/._~-]{0,200})?(?:[?#].*)?$/.exec(target);if(!m)return null;return'https://'+m[1]+(m[2]||'/')+q;}
return{create:create,tokenExpMs:tokenExpMs,tokenSub:tokenSub,messageOf:messageOf,MESSAGES:MESSAGES,buildInviteUrl:buildInviteUrl,INVITE_RE:INVITE_RE};})();if(typeof module!=='undefined'&&module.exports)module.exports=BadmintonLiffAuth;
