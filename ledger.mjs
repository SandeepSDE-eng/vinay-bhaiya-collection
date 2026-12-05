import { readFileSync } from "node:fs";
const html = readFileSync(new URL("./dashboard.html", import.meta.url), "utf8");
const ownerHash = process.env.OWNER_HASH;
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const json=(data,status=200)=>Response.json(data,{status,headers});
const fail=(code,status=400)=>json({code},status);
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const dateOk=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const idOk=v=>typeof v==='string'&&/^[a-zA-Z0-9-]{1,80}$/.test(v)&&!v.startsWith('demo');
const amountOk=v=>Number.isSafeInteger(v)&&v>0&&v<=100000000000;
const textOk=(v,max)=>v==null||(typeof v==='string'&&v.length<=max);
const loanOk=l=>l&&idOk(l.id)&&typeof l.name==='string'&&l.name.trim()&&textOk(l.name,100)&&textOk(l.phone,20)&&textOk(l.area,100)&&textOk(l.note,300)&&amountOk(l.principal)&&amountOk(l.total)&&l.total>=l.principal&&dateOk(l.issue)&&l.issue<=today()&&dateOk(l.start)&&l.start>=l.issue&&Number.isInteger(l.term)&&l.term>=1&&l.term<=3650;
const paymentOk=(p,l)=>p&&l&&idOk(p.id)&&amountOk(p.amount)&&dateOk(p.date)&&p.date>=l.issue&&p.date<=today()&&['cash','upi'].includes(p.mode)&&textOk(p.note,200);
const toLoan=({id,name,phone,area,note,principal,total,issue,start,term})=>({id,name,phone,area,note,principal,total,issue,start,term});
const toPayment=({id,loan,date,amount,mode,note})=>({id,loan,date,amount,mode,note});
async function isOwner(request){
  const email=request.headers.get('oai-authenticated-user-email')?.trim().toLowerCase()||'';
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(email));
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')===ownerHash;
}
function merge(state,operation,actor,owner){
  if(!operation||typeof operation!=='object')return 'invalid';
  const {kind,item}=operation;
  const loans=new Map(state.loans.map(l=>[l.id,l]));
  const payments=new Map(state.payments.map(p=>[p.id,p]));
  function addLoan(l){
    if(!loanOk(l))return 'invalid';
    const record=toLoan(l),existing=loans.get(l.id);
    if(existing)return JSON.stringify(toLoan(existing))===JSON.stringify(record)?null:'conflict';
    loans.set(l.id,record);
  }
  function addPayment(p){
    if(!paymentOk(p,loans.get(p?.loan)))return 'invalid';
    const record=toPayment(p),existing=payments.get(p.id);
    if(existing)return JSON.stringify(toPayment(existing))===JSON.stringify(record)?null:'conflict';
    payments.set(p.id,{...record,recordedBy:actor,recordedAt:new Date().toISOString()});
  }
  let error;
  if(kind==='loan')error=addLoan(item);
  else if(kind==='payment')error=addPayment(item);
  else if(kind==='paymentBatch'){
    if(!Array.isArray(item)||!item.length||item.length>100||new Set(item.map(p=>p?.id)).size!==item.length)return 'invalid';
    for(const payment of item){error=addPayment(payment);if(error)return error}
  }
  else if(kind==='import'&&owner){
    if(!Array.isArray(item?.loans)||!Array.isArray(item?.payments))return 'invalid';
    for(const l of item.loans){error=addLoan(l);if(error)return error}
    for(const p of item.payments){
      error=addPayment(p);if(error)return error;
      if(p.voided&&!payments.get(p.id).voided){
        payments.set(p.id,{...payments.get(p.id),voided:{reason:textOk(p.voided.reason,200)&&p.voided.reason||'Imported correction',by:typeof p.voided.by==='string'&&textOk(p.voided.by,200)?p.voided.by:actor,at:typeof p.voided.at==='string'&&textOk(p.voided.at,40)&&Number.isFinite(Date.parse(p.voided.at))?p.voided.at:new Date().toISOString()}});
      }
    }
  }else if(kind==='void'&&owner){
    const payment=payments.get(item?.id);
    if(!payment||typeof item.reason!=='string'||!item.reason.trim()||item.reason.length>200)return 'invalid';
    if(!payment.voided)payments.set(payment.id,{...payment,voided:{reason:item.reason,by:actor,at:new Date().toISOString()}});
  }else return 'forbidden';
  if(error)return error;
  const totals=new Map();
  for(const p of payments.values()){
    if(p.voided)continue;
    const total=(totals.get(p.loan)||0)+p.amount;
    if(total>loans.get(p.loan).total)return 'overpayment';
    totals.set(p.loan,total);
  }
  return {loans:[...loans.values()],payments:[...payments.values()]};
}
export default {
  async fetch(request,env){
    const url=new URL(request.url),actor=request.headers.get('oai-authenticated-user-id');
    if(url.pathname==='/'&&request.method==='GET')return new Response(html,{headers:{...headers,'Content-Type':'text/html; charset=utf-8'}});
    if(url.pathname!=='/api/ledger')return fail('not_found',404);
    if(!actor)return fail('sign_in',401);
    const owner=await isOwner(request);
    try{
      const revisionQuery=()=>env.DB.prepare('SELECT revision FROM ledger WHERE id = 1');
      const read=async()=>{
        const [meta,records]=await env.DB.batch([revisionQuery(),env.DB.prepare('SELECT kind, data FROM records ORDER BY rowid')]);
        const state={loans:[],payments:[]};
        for(const row of records.results)state[row.kind].push(JSON.parse(row.data));
        return {revision:meta.results[0].revision,state};
      };
      if(request.method==='GET'){
        const since=url.searchParams.get('since');
        if(since!==null&&(await revisionQuery().first()).revision===Number(since))return new Response(null,{status:304,headers});
        return json({...await read(),owner});
      }
      if(request.method!=='POST')return fail('method',405);
      if(request.headers.get('Origin')!==url.origin||!request.headers.get('Content-Type')?.startsWith('application/json'))return fail('forbidden',403);
      const body=await request.text();
      if(body.length>750000)return fail('too_large',413);
      let operation;
      try{operation=JSON.parse(body)}catch{return fail('invalid')}
      for(let attempt=0;attempt<5;attempt++){
        const row=await read();
        const data=merge(row.state,operation,actor,owner);
        if(typeof data==='string')return fail(data,{forbidden:403,conflict:409,overpayment:409}[data]||400);
        const changes=[];
        for(const kind of ['loans','payments']){
          const current=new Map(row.state[kind].map(record=>[record.id,JSON.stringify(record)]));
          for(const record of data[kind]){
            const serialized=JSON.stringify(record);
            if(current.get(record.id)!==serialized)changes.push({kind,id:record.id,data:serialized});
          }
        }
        if(!changes.length)return json({...row,owner});
        const token=crypto.randomUUID();
        const statements=[env.DB.prepare('UPDATE ledger SET revision = revision + 1, token = ? WHERE id = 1 AND revision = ?').bind(token,row.revision)];
        // JSON chunks keep large imports within D1 statement and parameter limits.
        for(let offset=0;offset<changes.length;offset+=50){
          statements.push(env.DB.prepare(`INSERT INTO records (kind,id,data)
            SELECT json_extract(value,'$.kind'),json_extract(value,'$.id'),json_extract(value,'$.data')
            FROM json_each(?) WHERE (SELECT token FROM ledger WHERE id=1)=?
            ON CONFLICT(kind,id) DO UPDATE SET data=excluded.data`).bind(JSON.stringify(changes.slice(offset,offset+50)),token));
        }
        const results=await env.DB.batch(statements);
        if(results[0].meta.changes===1)return json({revision:row.revision+1,state:data,owner});
      }
      return fail('retry',409);
    }catch(error){
      console.error('Ledger storage error',error.message);
      return fail('unavailable',503);
    }
  }
};
