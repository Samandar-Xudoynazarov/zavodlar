// Zavod bo'yicha ruxsatlar: har kim faqat o'z zavodini ko'radi va o'zgartiradi; o'z zavodining hamma bo'limini
// (Moliya va maosh bilan) ko'radi va yuklab oladi, o'zgartirishi — faqat roliga tegishli joyda.
// Kuzatuvchi va kurator — hamma zavodni ko'radi (Moliya bilan), hech narsani o'zgartirmaydi. Telegramga hamma ulanadi.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import pg from 'pg';
const source=process.env.DATABASE_URL||process.env.POSTGRES_URL;
if(!source)throw new Error('DATABASE_URL is required');
const schema='access_test_'+crypto.randomBytes(8).toString('hex');
const management=new pg.Pool({connectionString:source,connectionTimeoutMillis:10000});
await management.query('CREATE SCHEMA '+schema);
const url=new URL(source);url.searchParams.set('options','-c search_path='+schema+',public');process.env.DATABASE_URL=url.toString();process.env.AUTH_SECRET=crypto.randomBytes(32).toString('hex');
process.env.TELEGRAM_BOT_TOKEN='test-only-token';process.env.TELEGRAM_WEBHOOK_SECRET='test_secret_1234567890123456789012';process.env.TELEGRAM_BOT_USERNAME='test_bot';
const sends=[];const nativeFetch=globalThis.fetch;
globalThis.fetch=async(input,options={})=>{const u=new URL(String(input));if(u.hostname!=='api.telegram.org')return nativeFetch(input,options);sends.push(JSON.parse(options.body));return Response.json({ok:true,result:{message_id:1}});};
const {one,q,getPool,migrate}=await import('../src/db.js');
const {issueToken,hashPassword}=await import('../src/auth.js');
const {default:app}=await import('../src/app.js');
const {sendDailyDigests}=await import('../src/digest.js');
const {todayTashkent}=await import('../src/common.js');
let server;
try{
 await migrate();
 const today=todayTashkent();
 const f1=await one("INSERT INTO factories(code,name) VALUES('a-1','Birinchi zavod') RETURNING *");
 const f2=await one("INSERT INTO factories(code,name) VALUES('a-2','Ikkinchi zavod') RETURNING *");
 const hash=await hashPassword('AccessTest123!');
 const mk=(u,role,fid)=>one('INSERT INTO users(username,role,factory_id,password_hash) VALUES($1,$2,$3,$4) RETURNING *',[u,role,fid,hash]);
 const pto1=await mk('pto1','pto',f1.id),usta1=await mk('usta1','usta',f1.id),omb1=await mk('omb1','omborchi',f1.id),bux1=await mk('bux1','buxgalter',f1.id);
 const rah1=await mk('rah1','rahbar',f1.id),rah2=await mk('rah2','rahbar',f2.id),kad2=await mk('kad2','kadrlar',f2.id);
 const kuz=await mk('kuz','kuzatuvchi',null),kur=await mk('kur','kurator',null),kuzF1=await mk('kuzf1','kuzatuvchi',f1.id);
 const data={};
 for(const f of [f1,f2]){
  const m=await one("INSERT INTO materials(factory_id,name,unit,price) VALUES($1,$2,'t',1200000) RETURNING *",[f.id,'Sement '+f.code]);
  const p=await one("INSERT INTO products(factory_id,code,name,excel_price) VALUES($1,$2,'Blok',900000) RETURNING *",[f.id,'FBS-'+f.code]);
  const o=await one("INSERT INTO orders(factory_id,no,customer,items,date,deadline) VALUES($1,1,$2,$3,$4,$4) RETURNING *",[f.id,'Mijoz '+f.code,JSON.stringify([{productId:p.id,qty:10,price:950000}]),today]);
  const e=await one("INSERT INTO hr_employees(factory_id,code,name,position,department,phone,hire_date) VALUES($1,'1',$2,'Usta','Sex','+998900000000','2026-01-01') RETURNING *",[f.id,'Xodim '+f.code]);
  data[f.id]={m,p,o,e};
 }
 server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port+'/api';
 const call=async(path,user,fid,method='GET',body)=>{const h={Authorization:'Bearer '+issueToken(user),'Content-Type':'application/json'};if(fid)h['X-Factory']=fid;const r=await nativeFetch(base+path,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body)});const ct=r.headers.get('content-type')||'';const b=ct.includes('json')?await r.json():null;return {status:r.status,body:b,text:JSON.stringify(b)};};
 const A=data[f1.id],B=data[f2.id];

 // 1) Zavod xodimi boshqa zavodni ko'ra olmaydi: X-Factory va ?factory= e'tiborga olinmaydi
 for(const u of [pto1,usta1,omb1,bux1,rah1,kuzF1]){
  for(const path of ['/materials','/products','/orders','/hr/employees','/finance/orders','/finance/material-invoices?month='+today.slice(0,7),'/me']){
   for(const r of [await call(path,u,f2.id),await call(path+(path.includes('?')?'&':'?')+'factory='+f2.id,u)]){
    assert.equal(r.status,200,u.username+' '+path+' '+r.text);
    assert.ok(!r.text.includes(f2.code)&&!r.text.includes(f2.id),u.username+' '+path+' boshqa zavod ko‘rindi');
   }
  }
  const fl=await call('/factories',u,f2.id);assert.deepEqual(fl.body.map(f=>f.id),[f1.id]);
  for(const p of ['/pulse/all','/overview'])assert.equal((await call(p,u)).status,403,u.username+' '+p);
  const profit=await call('/finance/profit?all=1',u);assert.equal(profit.status,200);assert.deepEqual(profit.body.factories?.map?.(f=>f.id)??[f1.id],[f1.id]);
 }
 // boshqa zavod yozuvini o'zgartira olmaydi (hatto to'liq huquqli rahbar ham)
 for(const u of [rah1,pto1]){
  assert.equal((await call('/materials/'+B.m.id,u,f2.id,'PUT',{name:'Buzildi'})).status,404);
  assert.equal((await call('/orders/'+B.o.id,u,f2.id,'DELETE')).status,404);
  assert.equal((await call('/products/'+B.p.id,u,f2.id,'DELETE')).status,404);
  assert.notEqual((await call('/hr/employees/'+B.e.id,u,f2.id,'PUT',{code:'9',name:'X',hireDate:'2026-01-01',version:B.e.version})).status,200);
 }
 assert.equal((await call('/hr/rates/'+B.e.id,rah1,f2.id)).status,400,'boshqa zavod xodimi maoshi ko‘rinmaydi');
 assert.equal((await one('SELECT name FROM materials WHERE id=$1',[B.m.id])).name,B.m.name);
 assert.ok(await one('SELECT id FROM orders WHERE id=$1',[B.o.id]));

 // 2) O'z zavodining hamma ma'lumotini ko'radi va yuklab oladi (Moliya va maosh bilan)
 for(const u of [usta1,omb1,pto1]){
  for(const p of ['/finance/orders','/finance/cash','/finance/customers','/finance/material-invoices?month='+today.slice(0,7),'/finance/supplier-settlements','/finance/profit','/reconciliation','/acct-reports/'+today.slice(0,7),'/hr/employees','/hr/months','/hr/rates/'+A.e.id,'/hr/events','/hr/personnel-documents','/hr/personnel-documents/timesheets','/hr/personnel/'+A.e.id,'/pulse']){
   const r=await call(p,u);assert.equal(r.status,200,u.username+' '+p+' '+r.text);
  }
  const emp=await call('/hr/employees',u);assert.equal(emp.body[0].phone,'+998900000000','to‘liq xodim ma‘lumoti');
  const mats=await call('/materials',u);assert.equal(mats.body[0].price,1200000,'narx ko‘rinadi');
  assert.equal((await call('/pulse',u)).body.canMoney,true);
  // lekin roliga tegishli bo'lmagan joyni o'zgartira olmaydi
  assert.equal((await call('/finance/cash/accounts',u,null,'POST',{name:'Kassa',kind:'naqd',openingDate:today})).status,403,u.username+' moliya yozuvi');
  assert.equal((await call('/hr/employees',u,null,'POST',{code:'5',name:'Yangi',hireDate:today})).status,403,u.username+' kadr yozuvi');
  assert.equal((await call('/hr/rates/'+A.e.id,u,null,'POST',{})).status,403,u.username+' maosh');
 }
 assert.equal((await call('/orders/'+A.o.id,usta1,null,'DELETE')).status,403,'usta buyurtmani o‘chira olmaydi');
 // roliga tegishli joy ishlaydi
 assert.equal((await call('/finance/cash/accounts',bux1,null,'POST',{name:'Kassa',kind:'naqd',openingDate:today,openingBalance:0})).status<300,true,'buxgalter moliyani yozadi');
 assert.equal((await call('/materials/'+A.m.id,pto1,null,'PUT',{name:'Sement M400'})).status,200,'PTO o‘z zavodini o‘zgartiradi');

 // 3) Kuzatuvchi/kurator: hamma zavod, Moliya bilan; faqat ko'rish
 for(const u of [kuz,kur]){
  for(const f of [f1,f2]){
   const o=await call('/finance/orders',u,f.id);assert.equal(o.status,200,u.username+' '+o.text);assert.ok(o.text.includes('Mijoz '+f.code));
   const m=await call('/materials',u,f.id);assert.equal(m.body[0].price,1200000);
   assert.equal((await call('/hr/employees',u,f.id)).body[0].phone,'+998900000000');
   assert.equal((await call('/finance/cash',u,f.id)).status,200);
  }
  assert.equal((await call('/pulse/all',u)).status,200);assert.equal((await call('/overview',u)).status,200);
  const all=await call('/finance/profit?all=1',u);assert.equal(all.status,200);
  const writes=[['PUT','/materials/'+B.m.id,{name:'X'}],['POST','/materials',{name:'Yangi',unit:'t'}],['DELETE','/orders/'+B.o.id],['PUT','/days/'+today,{production:[]}],['POST','/movements',{type:'in',materialId:B.m.id,qty:1,date:today}],
   ['POST','/finance/cash/accounts',{name:'K',kind:'naqd',openingDate:today}],['POST','/hr/employees',{code:'7',name:'Y',hireDate:today}],['PUT','/month-plans/'+today.slice(0,7),{}],['POST','/quality',{}],['POST','/glossary',{}],['PUT','/factory-profile',{}]];
  for(const [method,p,body] of writes)assert.equal((await call(p,u,f2.id,method,body)).status,403,u.username+' '+method+' '+p);
  // parol, Telegram va xabarnomani o'qish — ruxsat
  assert.equal((await call('/notifications/telegram/link',u,null,'POST',{})).status,200,u.username+' telegram');
 }
 assert.equal((await one('SELECT name FROM materials WHERE id=$1',[B.m.id])).name,B.m.name);
 // bitta zavodga biriktirilgan kuzatuvchi — faqat o'sha zavod
 assert.ok(!(await call('/finance/orders',kuzF1,f2.id)).text.includes(f2.code));
 assert.equal((await call('/pulse/all',kuzF1)).status,403);

 // 4) Telegram: hamma rol ulanadi; xodim — o'z zavodi, bosh ofis — barcha zavodlar
 for(const u of [usta1,omb1,pto1,bux1,kad2])assert.equal((await call('/notifications/telegram/link',u,null,'POST',{})).status,200,u.username+' telegram');
 await q("INSERT INTO telegram_subscriptions(user_id,chat_id) VALUES($1,'101'),($2,'102'),($3,'103'),($4,'104')",[usta1.id,kad2.id,kuz.id,kuzF1.id]);
 const res=await sendDailyDigests();assert.equal(res.sent,4,JSON.stringify(res));
 const msg=id=>sends.find(s=>s.chat_id===id).text;
 assert.ok(msg('101').includes('Birinchi zavod')&&!msg('101').includes('Ikkinchi zavod'),msg('101'));
 assert.ok(msg('102').includes('Ikkinchi zavod')&&!msg('102').includes('Birinchi zavod'),msg('102'));
 assert.ok(msg('103').includes('Birinchi zavod')&&msg('103').includes('Ikkinchi zavod'),msg('103'));
 assert.ok(msg('104').includes('Birinchi zavod')&&!msg('104').includes('Ikkinchi zavod'),msg('104'));
 console.log('PASS: zavodlar bir-birini ko‘rmaydi va o‘zgartirmaydi; xodim o‘z zavodining hammasini (Moliya, maosh) ko‘radi, roliga tegishli joyni o‘zgartiradi; kuzatuvchi/kurator hamma zavodni ko‘radi, hech narsani o‘zgartirmaydi; Telegram hamma rol uchun, zavodga qarab');
}finally{server?.close();await getPool().end();await management.query('DROP SCHEMA '+schema+' CASCADE');await management.end();}
