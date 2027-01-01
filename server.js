const http=require('http'),fs=require('fs'),crypto=require('crypto'),path=require('path');
const PORT=process.env.PORT||3000,PASS=process.env.GM_PASSWORD,FILE=process.env.DATA_FILE||path.join(__dirname,'data.json');
if(!PASS){console.error('GM_PASSWORD 환경 변수를 정해 주세요.');process.exit(1)}
const sha=s=>crypto.createHash('sha256').update(s).digest('hex'),seen={};
let docs={};try{docs=JSON.parse(fs.readFileSync(FILE,'utf8'))}catch{}
if(process.env.RESET_HOST)delete docs['room/host'];
const save=()=>fs.writeFile(FILE,JSON.stringify(docs),()=>{});
const sheet=()=>{try{return JSON.parse(docs['sheet/main'].json)}catch{return{}}};

// ---- 대미지 계산 (화면과 같은 규칙) ----
function damage(u,base,roll,monster){const S=sheet(),stats=(S.stats||[]).map(s=>s[0]),has=k=>stats.includes(k);
const final=k=>Math.floor((u.mods||[]).filter(m=>m.stat===k).reduce((v,m)=>{const n=Number(m.num)||0;return m.op==='+'?v+n:m.op==='-'?v-n:m.op==='×'?v*n:n?v/n:v},(Number(u.base?.[k])||0)+(Number(S.adj?.[u.race]?.[k])||0)));
const bonus=k=>{if(monster||!has(k))return 0;const v=final(k),t=[...(S.bonus||[])].sort((a,b)=>a[0]-b[0]);return Number(t.reduce((r,[min,b])=>v>=Number(min)?b:r,t[0]?t[0][1]:0))||0};
const t=String((S.dmg||[])[0]||'기술대미지 / 3 × 주사위 + STR보정').replace(/\s+보정/g,'보정').match(/\d+(\.\d+)?|[A-Za-z가-힣_]+|\S/g)||[];let i=0;
const atom=()=>{const x=t[i++];if(x==='-'||x==='−')return-atom();if(x==='('){const v=sum();return t[i++]===')'?v:NaN}
if(/^\d/.test(x))return Number(x);if(x==='기술대미지')return base;if(x==='주사위')return roll;if(x==='방어구')return Number(u.armor)||0;
if(has(x))return monster?0:final(x);if(x?.endsWith('보정')&&has(x.slice(0,-2)))return bonus(x.slice(0,-2));return NaN};
const prod=()=>{let v=atom();while(['*','×','/','÷'].includes(t[i])){const o=t[i++],n=atom();v=o==='*'||o==='×'?v*n:v/n}return v};
const sum=()=>{let v=prod();while(['+','-','−'].includes(t[i])){const o=t[i++],n=prod();v=o==='+'?v+n:v-n}return v};
const v=sum();return i===t.length&&Number.isFinite(v)?Math.floor(v):'?'}

// ---- 주사위: 값은 항상 서버가 정합니다 ----
const SIDES=[2,4,6,8,10,12,20,100];
function throwDice(list,text,tags){const roll=Date.now(),dice=list.map((d,i)=>({d,...(tags&&{tag:tags[i]}),v:crypto.randomInt(1,d+1),x:-300+(i%6)*120,y:-120+Math.floor(i/6)%3*120}));
docs['sheet/table']={json:JSON.stringify({dice,text:text(dice.map(o=>o.v)),roll})};save();return{values:dice.map(o=>o.v),roll}}

const api={
 login(b,me){if(b.password!==PASS)return[403,{}];if(docs['room/host'])return[409,{}];docs['room/host']={uid:me.id};save();return[200,{}]},
 transfer(b,me){if(!me.gm)return[403,{}];if(b.to===me.id||!(Date.now()-seen[b.to]<5000))return[400,{}];
  for(const p in docs)if(p.startsWith('slots/')&&docs[p].uid===b.to)delete docs[p];
  docs['gm/hand']={to:b.to,local:b.local};docs['room/host']={uid:b.to};save();return[200,{}]},
 taken(b,me){if(!me.gm)return[403,{}];delete docs['gm/hand'];save();return[200,{}]},
 write(b,me){const{path:p,data}=b;
  if(p==='sheet/main'||p==='sheet/table'){if(!me.gm)return[403,{}]}
  else if(/^slots\/p[0-7]$/.test(p)){const cur=docs[p]?.uid;if(!me.gm&&((cur&&cur!==me.id)||(data.uid&&data.uid!==me.id)))return[409,{}]}
  else return[403,{}];
  docs[p]=data;save();return[200,{}]},
 roll(b,me){if(!me.gm)return[403,{}];
  if(b.stats){const names=(b.stats.names||[]).slice(0,18).map(n=>String(n).slice(0,12));if(!names.length)return[400,{}];
   return[200,throwDice(names.map(()=>20),v=>`${String(b.stats.who).slice(0,40)} 스탯: `+names.map((n,i)=>n+' '+v[i]).join(' · '),names)]}
  const list=(b.dice||[]).filter(d=>SIDES.includes(d)).slice(0,18);if(!list.length)return[400,{}];
  throwDice(list,v=>{const s=v.reduce((a,c)=>a+c,0);if(b.label){const n=Number(b.bonus)||0;return`${String(b.label).slice(0,60)}: ${s} + ${n} = ${s+n}`}return v.length>1?v.join(' + ')+' = '+s:`D${list[0]}: ${s}`});return[200,{}]},
 skill(b,me){let u,s,monster=false;
  if(b.monster){if(!me.gm)return[403,{}];u={};s=b.monster;monster=true}
  else{if(!me.gm&&docs['slots/p'+b.slot]?.uid!==me.id)return[403,{}];u=sheet().players?.[b.slot];s=u?.skills?.[b.k]}
  if(!s)return[404,{}];const base=Number(s.dmg)||0,name=String(s.name||'기술').slice(0,60);
  throwDice([6],([r])=>`${name}: 대미지 ${damage(u,base,r,monster)} (기본 ${base}, D6 ${r})`);return[200,{}]}
};

http.createServer((req,res)=>{
 const jar=Object.fromEntries((req.headers.cookie||'').split(';').map(c=>c.trim().split('=')));
 const sid=/^[a-f0-9]{32}$/.test(jar.sid)?jar.sid:crypto.randomBytes(16).toString('hex');
 const id=sha(sid).slice(0,24),me={id,gm:docs['room/host']?.uid===id};
 const cookie=c=>`${c}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`;
 const send=(code,body,type,extra)=>{const set=[];if(sid!==jar.sid)set.push(cookie('sid='+sid));if(extra)set.push(cookie(extra));
  res.writeHead(code,{'Content-Type':type||'application/json; charset=utf-8','Cache-Control':'no-store',...(set.length&&{'Set-Cookie':set})});res.end(typeof body==='string'||Buffer.isBuffer(body)?body:JSON.stringify(body))};
 const url=req.url.split('?')[0];
 if(req.method==='GET'&&url==='/')return send(200,fs.readFileSync(path.join(__dirname,'public/index.html')),'text/html; charset=utf-8');
 if(req.method==='GET'&&url==='/api/state'){seen[id]=Date.now();return send(200,{me,hosted:!!docs['room/host'],online:me.gm?Object.keys(seen).filter(k=>Date.now()-seen[k]<5000):[],docs:me.gm?docs:Object.fromEntries(Object.entries(docs).filter(([p])=>!p.startsWith('gm/')))})}
 const fn=url.startsWith('/api/')&&api[url.slice(5)];
 if(req.method!=='POST'||!fn||!Object.hasOwn(api,url.slice(5)))return send(404,{});
 let raw='';req.on('data',c=>{raw+=c;if(raw.length>500000)req.destroy()});
 req.on('end',()=>{try{const[code,body,extra]=fn(JSON.parse(raw||'{}'),me);send(code,body,null,extra)}catch{send(400,{})}});
}).listen(PORT,()=>console.log('TRPG 서버 실행 중: 포트 '+PORT));
