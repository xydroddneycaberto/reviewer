import * as E from "../js/exam-utils.js";
let ok=0,bad=0;const t=(n,c)=>{c?ok++:(bad++,console.log("FAIL",n))};
t("clock 0",E.fmtClock(0)==="0:00");t("clock 65",E.fmtClock(65)==="1:05");t("clock 3600",E.fmtClock(3600)==="1:00:00");t("clock 3725",E.fmtClock(3725)==="1:02:05");t("clock negative",E.fmtClock(-5)==="0:00");
const base=Date.parse("2026-12-07T10:00:00Z");
t("remaining",E.remainingSeconds("2026-12-07T10:30:00Z",0,base)===1800);
t("remaining ceil",E.remainingSeconds("2026-12-07T10:00:00.400Z",0,base)===1);
t("remaining expired",E.remainingSeconds("2026-12-07T09:00:00Z",0,base)===0);
t("remaining untimed",E.remainingSeconds(null,0,base)===null);
const off=E.clockOffset("2026-12-07T10:00:00Z",base-120000);
t("offset fast server",off===120000);
t("skewed client clock cannot add time",E.remainingSeconds("2026-12-07T10:30:00Z",off,base-120000)===1800);
t("answer mc",JSON.stringify(E.buildAnswer("multiple_choice","x"))==='{"choice":"x"}');t("answer mc empty",JSON.stringify(E.buildAnswer("multiple_choice",""))==="{}");
t("answer tf",E.buildAnswer("true_false","True").value==="True");t("answer tf junk",JSON.stringify(E.buildAnswer("true_false","maybe"))==="{}");
t("answer text",E.buildAnswer("identification","ATP").text==="ATP");t("answer blank text",JSON.stringify(E.buildAnswer("short_answer","   "))==="{}");
t("answer matching",JSON.stringify(E.buildAnswer("matching",{a:"1",b:""}))==='{"pairs":{"a":"1"}}');t("answer matching empty",JSON.stringify(E.buildAnswer("matching",{a:"",b:" "}))==="{}");
t("answered mc",E.isAnswered({choice:"x"}));t("answered empty",!E.isAnswered({}));t("answered null",!E.isAnswered(null));t("answered ws",!E.isAnswered({text:"  "}));t("answered pairs",E.isAnswered({pairs:{a:"1"}}));
t("tally",JSON.stringify(E.tally([{answer:{choice:"x"},marked:true},{answer:{},marked:false},{answer:null,marked:true}]))==='{"total":3,"answered":1,"marked":2}');
t("error map",E.errorMessage("attempt_limit_reached")==="You have used all attempts for this assessment."&&E.errorMessage("weird")==="weird");
t("fatal set",E.FATAL.has("time_expired")&&!E.FATAL.has("network"));
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
{ const saved=[];const q=new E.SaveQueue(async(k,p)=>{saved.push([k,p])},{delay:20}); q.set("a",{answer:{text:"1"}});q.set("a",{answer:{text:"2"}});q.set("b",{marked:true}); await sleep(80);
  t("debounce keeps latest only",saved.length===2&&saved[0][1].answer.text==="2"); t("not dirty after save",!q.dirty); }
{ const saved=[];const q=new E.SaveQueue(async(k,p)=>{saved.push(p)},{delay:500}); q.set("a",{answer:{x:1}});q.set("a",{marked:true}); await q.flush();
  t("merges partials",saved.length===1&&saved[0].answer.x===1&&saved[0].marked===true); }
{ let fail=2,calls=0,states=[];const q=new E.SaveQueue(async()=>{calls++;if(fail-->0)throw new Error("offline")},{delay:10,retryMs:30,onState:s=>states.push(s)}); q.set("a",{answer:{text:"x"}}); await sleep(200);
  t("retries until success",calls===3&&!q.dirty&&states.includes("error")&&states.at(-1)==="saved"); }
{ const q=new E.SaveQueue(async()=>{throw Object.assign(new Error("closed"),{fatal:true})},{delay:10}); let fatal=false;q.onState=s=>{if(s==="fatal")fatal=true};q.set("a",{answer:{}}); await sleep(60);
  t("fatal drops pending",fatal&&!q.dirty); q.set("a",{answer:{}}); t("dead queue ignores sets",!q.dirty); }
{ const order=[];const q=new E.SaveQueue(async(k)=>{await sleep(k==="slow"?30:1);order.push(k)},{delay:5}); q.set("slow",{answer:{}});q.set("fast",{answer:{}}); await q.flush();
  t("sequential order",order.join()==="slow,fast"); }
{ let n=0;const q=new E.SaveQueue(async(k,p)=>{ if(n++===0) q.set("a",{answer:{text:"newer"}}); await sleep(5)},{delay:500}); q.set("a",{answer:{text:"older"}}); await q.flush();
  t("edit during save is not lost",!q.dirty&&n===2); }
console.log(`${ok} passed, ${bad} failed`);
