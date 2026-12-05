import { createServer } from 'node:http';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { openDatabase } from './database.mjs';

const production = process.env.RENDER === 'true' || process.env.NODE_ENV === 'production';
const publicOrigin = process.env.RENDER_EXTERNAL_URL ? new URL(process.env.RENDER_EXTERNAL_URL).origin : null;
const dataDir = process.env.DATA_DIR || './data';
const accounts = [
  ['sandeep', process.env.OWNER_PASSWORD],
  ['vinay', process.env.VINAY_PASSWORD]
];
if (accounts.some(([, password]) => !password || password.length < 16 || password.length > 128) || accounts[0][1] === accounts[1][1]) {
  throw Error('Set two distinct passwords, each 16–128 characters.');
}
const salts = new Map(accounts.map(([user]) => [user, randomBytes(16)]));
const verifiers = new Map(accounts.map(([user, password]) => [user, scryptSync(password, salts.get(user), 32)]));
const hash = value => createHash('sha256').update(value).digest('hex');
process.env.OWNER_HASH = hash('sandeep@ledger.invalid');
const { default: ledger } = await import('./ledger.mjs');

const connectionString=process.env.DATABASE_URL;
if(process.env.RENDER==='true'&&!connectionString)throw Error('DATABASE_URL must be set on Render.');
const db=await openDatabase({connectionString,dataDir});
const env={DB:db.ledger};
const sessionAge = 7 * 24 * 60 * 60;
const cookieFlags = 'Path=/; HttpOnly; SameSite=Strict' + (production ? '; Secure' : '');
const cookieName = production ? '__Host-vinay_session' : 'vinay_session';
const tokenFrom = req => (req.headers.cookie || '').match(new RegExp('(?:^|; )'+cookieName+'=([a-f0-9]{64})(?:;|$)'))?.[1];
const now = () => Math.floor(Date.now() / 1000);
const attempts = new Map();
const unknownSalt = randomBytes(16);
function allowAttempt(key, limit) {
  const time = now();
  const previous = attempts.get(key);
  const current = previous && previous.until > time ? previous : { until:time+60, count:0 };
  // Bound memory even if clients send many distinct keys.
  if (!attempts.has(key) && attempts.size >= 4096) {
    for (const [id, value] of attempts) if (value.until <= time) attempts.delete(id);
    if (attempts.size >= 4096) return false;
  }
  attempts.set(key,current);
  return ++current.count <= limit;
}
async function readBody(req, limit) {
  const pieces=[];
  let size=0;
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    size+=chunk.length;
    if(size>limit) { req.resume(); return null; }
    pieces.push(chunk);
  }
  return Buffer.concat(pieces);
}
function reply(res, status, body, extra={}) {
  res.writeHead(status, {
    'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
    'X-Frame-Options':'DENY','Referrer-Policy':'same-origin',
    'Content-Type':'text/plain; charset=utf-8',...extra
  });
  res.end(body);
}
function loginPage(res, status=200, message='') {
  reply(res,status,`<!doctype html><html lang="hi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>विनय भैया कलेक्शन</title><style>
  *{box-sizing:border-box}body{margin:0;padding:18px;min-height:100svh;display:grid;place-items:center;background:#f3f7ff;font:16px system-ui;color:#18253b}main{width:min(100%,400px);padding:25px;background:white;border:1px solid #dce5f0;border-radius:18px;box-shadow:0 8px 30px #243d6418}b{display:inline-grid;place-items:center;width:44px;height:44px;border-radius:12px;background:#2452b5;color:white;font-size:24px}h1{font-size:24px}label{display:grid;gap:5px;margin:14px 0}input,button{font:inherit;width:100%;padding:12px;border-radius:9px;border:1px solid #a9bbd4}button{background:#2452b5;color:white;border:0;font-weight:700;cursor:pointer}p{color:#a32727}
  </style><main><b aria-hidden="true">₹</b><h1>विनय भैया कलेक्शन</h1><form method="post" action="/login"><label>यूज़रनेम / Username<input name="username" autocomplete="username" required maxlength="30"></label><label>पासवर्ड / Password<input name="password" type="password" autocomplete="current-password" required maxlength="128"></label>${message?'<p role="alert">'+message+'</p>':''}<button type="submit">लॉगिन / Sign in</button></form></main></html>`,{'Content-Type':'text/html; charset=utf-8'});
}
const server=createServer(async (req,res)=>{
  try {
    const requestOrigin = new URL((production ? 'https://' : 'http://') + req.headers.host).origin;
    const browserOrigin = req.headers.origin;
    const knownOrigin = browserOrigin === requestOrigin || (publicOrigin !== null && browserOrigin === publicOrigin);
    // A browser can suppress Origin on a same-origin form POST.
    const sameOriginForm = (!browserOrigin || browserOrigin === 'null') && req.headers['sec-fetch-site'] === 'same-origin';
    const origin = knownOrigin ? browserOrigin : (publicOrigin || requestOrigin);
    const url = new URL(req.url, origin);
    if(url.pathname==='/health'&&req.method==='GET')return reply(res,200,'ok');
    if(req.method==='POST'&&(!knownOrigin&&!sameOriginForm || url.origin!==origin))return reply(res,403,'Forbidden');
    const token=tokenFrom(req);
    const session=token?await db.one('SELECT username FROM login_sessions WHERE id=? AND expires>?',hash(token),now()):null;
    if(url.pathname==='/login'){
      if(req.method==='GET')return session?reply(res,303,'',{Location:'/'}):loginPage(res);
      if(req.method!=='POST')return reply(res,405,'Method not allowed');
      const form=await readBody(req,4096);
      if(!form)return reply(res,413,'Request too large');
      const values=new URLSearchParams(form.toString('utf8'));
      const user=(values.get('username')||'').trim().toLowerCase();
      const password=values.get('password')||'';
      const ip=String(req.headers['x-forwarded-for']||req.socket.remoteAddress||'').split(',').at(-1).trim().slice(0,100);
      if(!allowAttempt('ip:'+ip,12)||!allowAttempt('all',100))return loginPage(res,429,'एक मिनट बाद फिर कोशिश करें।');
      const check=scryptSync(password.slice(0,128),salts.get(user)||unknownSalt,32);
      if(password.length>128||!timingSafeEqual(check,verifiers.get(user)||Buffer.alloc(32))||!verifiers.has(user))return loginPage(res,401,'यूज़रनेम या पासवर्ड सही नहीं है।');
      const fresh=randomBytes(32).toString('hex');
      await db.run('DELETE FROM login_sessions WHERE expires<=? OR id=?',now(),token?hash(token):'');
      await db.run('INSERT INTO login_sessions VALUES (?,?,?)',hash(fresh),user,now()+sessionAge);
      return reply(res,303,'',{Location:'/', 'Set-Cookie':cookieName+'='+fresh+'; Max-Age='+sessionAge+'; '+cookieFlags});
    }
    if(url.pathname==='/logout'&&req.method==='POST'){
      if(token)await db.run('DELETE FROM login_sessions WHERE id=?',hash(token));
      return reply(res,303,'',{Location:'/login','Set-Cookie':cookieName+'=; Max-Age=0; '+cookieFlags});
    }
    if(!session)return url.pathname==='/api/ledger'
      ?reply(res,401,JSON.stringify({code:'sign_in'}),{'Content-Type':'application/json'})
      :reply(res,303,'',{Location:'/login'});
    if(!['GET','POST'].includes(req.method))return reply(res,405,'Method not allowed');
    const body=req.method==='POST'?await readBody(req,800000):undefined;
    if(body===null)return reply(res,413,'Request too large');
    // Identity comes exclusively from the validated local session.
    const headers=new Headers({
      'oai-authenticated-user-id':session.username,
      'oai-authenticated-user-email':session.username+'@ledger.invalid'
    });
    if(req.method==='POST')headers.set('origin',origin);
    if(req.headers['content-type'])headers.set('content-type',req.headers['content-type']);
    const result=await ledger.fetch(new Request(url,{method:req.method,headers,body}),env);
    const output=Object.fromEntries(result.headers);
    reply(res,result.status,result.body?Buffer.from(await result.arrayBuffer()):undefined,output);
  }catch(error){
    console.error('Request failed:',error.message);
    if(!res.headersSent)reply(res,500,'Server error');
    else res.end();
  }
});
server.listen(Number(process.env.PORT || 3000),'0.0.0.0');
