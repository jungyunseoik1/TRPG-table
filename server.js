const http=require('http'),fs=require('fs'),crypto=require('crypto'),path=require('path');
const PORT=process.env.PORT||3000,PASS=process.env.GM_PASSWORD,FILE=process.env.DATA_FILE||path.join(__dirname,'data.json');
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
// 방마다 문서를 따로 저장합니다: rooms[코드]={name,pw,members,docs}
let rooms={};try{rooms=JSON.parse(fs.readFileSync(FILE,'utf8')).rooms||{}}catch{}
const save=()=>fs.writeFile(FILE,JSON.stringify({rooms}),()=>{});
const sheet=r=>{try{return JSON.parse(r.docs['sheet/main'].json)}catch{return{}}};
const find=c=>Object.hasOwn(rooms,c)?rooms[c]:null;
const allowed=(r,id)=>!r.pw||r.members.includes(id);
const LETTERS='ABCDEFGHJKMNPQRSTUVWXYZ23456789';

// ---- 대미지 계산 (화면과 같은 규칙) ----
function damage(S,u,base,roll,monster){const stats=(S.stats||[]).map(s=>s[0]),has=k=>stats.includes(k);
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
function throwDice(room,list,text,tags){const roll=Date.now(),dice=list.map((d,i)=>({d,...(tags&&{tag:tags[i]}),v:crypto.randomInt(1,d+1),x:-300+(i%6)*120,y:-120+Math.floor(i/6)%3*120}));
room.docs['sheet/table']={json:JSON.stringify({dice,text:text(dice.map(o=>o.v)),roll})};save();return{values:dice.map(o=>o.v),roll}}

// 방 밖에서 쓰는 요청
const lobby={
 create(b,me){if(Object.keys(rooms).length>=500)return[503,{}];let code;do code=Array.from({length:6},()=>LETTERS[crypto.randomInt(LETTERS.length)]).join('');while(find(code));
  rooms[code]={name:String(b.name||'새 방').slice(0,30),pw:b.password?sha(String(b.password)):'',members:[me.id],docs:{'room/host':{uid:me.id}}};save();return[200,{code}]},
 join(b,me){const code=String(b.code||'').toUpperCase(),r=find(code);if(!r)return[404,{}];
  if(!allowed(r,me.id)){if(sha(String(b.password||''))!==r.pw)return[403,{}];r.members.push(me.id);save()}return[200,{code,name:r.name}]}
};
const api={
 login(b,me,room){if(!PASS||b.password!==PASS)return[403,{}];room.docs['room/host']={uid:me.id};save();return[200,{}]},
 transfer(b,me,room){const docs=room.docs;if(!me.gm)return[403,{}];if(b.to===me.id||!(Date.now()-room.seen[b.to]<5000))return[400,{}];
  for(const p in docs)if(p.startsWith('slots/')&&docs[p].uid===b.to)delete docs[p];
  docs['gm/hand']={to:b.to,local:b.local};docs['room/host']={uid:b.to};save();return[200,{}]},
 taken(b,me,room){if(!me.gm)return[403,{}];delete room.docs['gm/hand'];save();return[200,{}]},
 write(b,me,room){const docs=room.docs,{path:p,data}=b;
  if(p==='sheet/main'||p==='sheet/table'){if(!me.gm)return[403,{}]}
  else if(/^slots\/p[0-7]$/.test(p)){const cur=docs[p]?.uid;if(!me.gm&&((cur&&cur!==me.id)||(data.uid&&data.uid!==me.id)))return[409,{}]}
  else return[403,{}];
  docs[p]=data;save();return[200,{}]},
 roll(b,me,room){if(!me.gm)return[403,{}];
  if(b.stats){const names=(b.stats.names||[]).slice(0,18).map(n=>String(n).slice(0,12));if(!names.length)return[400,{}];
   return[200,throwDice(room,names.map(()=>20),v=>`${String(b.stats.who).slice(0,40)} 스탯: `+names.map((n,i)=>n+' '+v[i]).join(' · '),names)]}
  const list=(b.dice||[]).filter(d=>SIDES.includes(d)).slice(0,18);if(!list.length)return[400,{}];
  throwDice(room,list,v=>{const s=v.reduce((a,c)=>a+c,0);if(b.label){const n=Number(b.bonus)||0;return`${String(b.label).slice(0,60)}: ${s} + ${n} = ${s+n}`}return v.length>1?v.join(' + ')+' = '+s:`D${list[0]}: ${s}`});return[200,{}]},
 skill(b,me,room){const docs=room.docs,S=sheet(room);let u,s,monster=false;
  if(b.monster){if(!me.gm)return[403,{}];u={};s=b.monster;monster=true}
  else{if(!me.gm&&docs['slots/p'+b.slot]?.uid!==me.id)return[403,{}];u=S.players?.[b.slot];s=u?.skills?.[b.k]}
  if(!s)return[404,{}];const base=Number(s.dmg)||0,name=String(s.name||'기술').slice(0,60);
  throwDice(room,[6],([r])=>`${name}: 대미지 ${damage(S,u,base,r,monster)} (기본 ${base}, D6 ${r})`);return[200,{}]}
};

const page=f=>fs.readFileSync(path.join(__dirname,'public',f));
http.createServer((req,res)=>{
 const jar=Object.fromEntries((req.headers.cookie||'').split(';').map(c=>c.trim().split('=')));
 const sid=/^[a-f0-9]{32}$/.test(jar.sid)?jar.sid:crypto.randomBytes(16).toString('hex');
 const id=sha(sid).slice(0,24);
 const send=(code,body,type,extra)=>{res.writeHead(code,{'Content-Type':type||'application/json; charset=utf-8','Cache-Control':'no-store',...(sid!==jar.sid&&{'Set-Cookie':`sid=${sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`}),...extra});res.end(typeof body==='string'||Buffer.isBuffer(body)?body:JSON.stringify(body))};
 const url=new URL(req.url,'http://x'),p=url.pathname,code=(url.searchParams.get('room')||'').toUpperCase(),room=find(code);
 if(req.method==='GET'&&p==='/'){if(!code)return send(200,page('lobby.html'),'text/html; charset=utf-8');
  if(!room||!allowed(room,id))return send(302,'',null,{Location:'/?join='+encodeURIComponent(code)});
  return send(200,page('index.html'),'text/html; charset=utf-8')}
 // 접속 시각은 저장하지 않고 메모리에만 둡니다
 if(room&&!room.seen)Object.defineProperty(room,'seen',{value:{},writable:true});
 const me={id,gm:room?.docs['room/host']?.uid===id};
 if(req.method==='GET'&&p==='/api/state'){if(!room||!allowed(room,id))return send(404,{});room.seen[id]=Date.now();const docs=room.docs;
  return send(200,{me,room:{code,name:room.name},hosted:!!docs['room/host'],online:me.gm?Object.keys(room.seen).filter(k=>Date.now()-room.seen[k]<5000):[],docs:me.gm?docs:Object.fromEntries(Object.entries(docs).filter(([k])=>!k.startsWith('gm/')))})}
 const name=p.startsWith('/api/')?p.slice(5):'',out=Object.hasOwn(lobby,name),fn=out?lobby[name]:Object.hasOwn(api,name)&&api[name];
 if(req.method!=='POST'||!fn||!out&&(!room||!allowed(room,id)))return send(404,{});
 let raw='';req.on('data',c=>{raw+=c;if(raw.length>500000)req.destroy()});
 req.on('end',()=>{try{const[status,body]=fn(JSON.parse(raw||'{}'),me,room);send(status,body)}catch{send(400,{})}});
}).listen(PORT,()=>console.log('TRPG 서버 실행 중: 포트 '+PORT));
