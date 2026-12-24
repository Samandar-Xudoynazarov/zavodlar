// Narx tarixi, oylik narx muhri, material hisoboti versiyalari va yopilgan oy himoyasi
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import pg from 'pg';
const source=process.env.DATABASE_URL||process.env.POSTGRES_URL;
if(!source)throw new Error('DATABASE_URL is required');
const schema='price_test_'+crypto.randomBytes(8).toString('hex');
const management=new pg.Pool({connectionString:source,connectionTimeoutMillis:10000});
await management.query('CREATE SCHEMA '+schema);
const url=new URL(source);url.searchParams.set('options','-c search_path='+schema+',public');process.env.DATABASE_URL=url.toString();process.env.AUTH_SECRET=crypto.randomBytes(32).toString('hex');
const {one,q,getPool,migrate}=await import('../src/db.js');
const {issueToken,hashPassword}=await import('../src/auth.js');
const {default:app,BACKUP_TABLES}=await import('../src/app.js');
const {priceForMonth,currentMonth,prevMonth}=await import('../src/price-history.js');
const {acctTotals}=await import('../src/routes/reports.js');
const {acctCheck}=await import('../src/routes/finance-periods.js');
let server;
try {
 await migrate();
 for(const t of ['material_price_history','finance_month_snapshots','acct_report_versions'])assert.ok(BACKUP_TABLES.includes(t),t);

 // --- sof funksiyalar ---
 const E=(month,oldPrice,newPrice,t)=>({month,oldPrice,newPrice,changedAt:'2026-01-01T00:00:0'+t+'Z'});
 const hist=[E('0000-00',null,100,0),E('2026-10',100,120,1),E('2026-11',120,130,2)];
 assert.equal(priceForMonth(hist,'2026-09',999),100,'boshlang‘ich narx');
 assert.equal(priceForMonth(hist,'2026-10',999),120);
 assert.equal(priceForMonth(hist,'2026-12',999),130,'keyingi oyga o‘tadi');
 assert.equal(priceForMonth([E('2026-10',80,120,1)],'2026-09',999),80,'tarixdan oldingi oy — birinchi o‘zgarishdagi eski narx');
 assert.equal(priceForMonth([],'2026-09',77),77,'tarix yo‘q — hozirgi narx');
 assert.equal(priceForMonth([E('2026-10',100,110,1),E('2026-10',110,115,2)],'2026-10',0),115,'bir oyda ikki marta — oxirgisi');
 assert.deepEqual(acctTotals([{qty:3,unitCost:100.4,unitPrice:150},{qty:2,unitCost:50,unitPrice:0}]),{qty:5,material:400,other:150});
 assert.equal(acctCheck({acctReport:null}).status,'bad');
 assert.equal(acctCheck({acctReport:{version:2,updatedAt:'2026-11-02T10:00:00Z'},lastPriceChange:'2026-11-03T10:00:00Z'}).status,'warn');
 assert.equal(acctCheck({acctReport:{version:2,updatedAt:'2026-11-04T10:00:00Z'},lastPriceChange:'2026-11-03T10:00:00Z'}).status,'ok');
 console.log('PASS: oy narxi tarixdan, hisobot jamilari, tekshiruv holatlari');

 const now=currentMonth(),prev=prevMonth(now),prev2=prevMonth(prev);
 const f=await one("INSERT INTO factories(code,name) VALUES('price-a','Price A') RETURNING *"),other=await one("INSERT INTO factories(code,name) VALUES('price-b','Price B') RETURNING *");
 const hash=await hashPassword('PriceTest123!');const users={};
 for(const role of ['admin','rahbar','buxgalter','pto','kuzatuvchi'])users[role]=await one('INSERT INTO users(username,role,factory_id,password_hash) VALUES($1,$1,$2,$3) RETURNING *',[role,f.id,hash]);
 users.other=await one("INSERT INTO users(username,role,factory_id,password_hash) VALUES('other','admin',$1,$2) RETURNING *",[other.id,hash]);
 server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port+'/api';
 const call=async(path,method='GET',body,user=users.admin)=>{const r=await fetch(base+path,{method,headers:{Authorization:'Bearer '+issueToken(user),'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const ct=r.headers.get('content-type');return {status:r.status,body:ct?.includes('application/json')?await r.json():await r.text()};};

 // --- narx tarixi yoziladi ---
 const sem=(await call('/materials','POST',{name:'Sement',unit:'t',group:'xomashyo',price:100})).body;
 assert.equal((await call('/materials/'+sem.id,'PUT',{price:120,priceMonth:prev})).status,200);
 assert.equal((await call('/materials/'+sem.id,'PUT',{price:130})).status,200);
 assert.equal((await call('/materials/'+sem.id,'PUT',{name:'Sement M400'})).status,200,'narx o‘zgarmasa tarix yozilmaydi');
 let h=(await call('/finance/prices/material/'+sem.id+'/history')).body;
 assert.deepEqual(h.map(x=>[x.month,x.oldPrice,x.newPrice]),[[now,120,130],[prev,100,120],['0000-00',null,100]]);
 assert.equal(h[0].changedBy.username,'admin');
 assert.equal((await call('/materials/'+sem.id,'PUT',{price:125,priceMonth:prev})).status,409,'keyingi oy narxi bor — o‘tgan oy narxi o‘zgarmaydi');
 assert.equal((await call('/materials/'+sem.id,'PUT',{price:125,priceMonth:prev2})).status,400,'faqat joriy yoki o‘tgan oy');
 assert.equal((await one('SELECT price FROM materials WHERE id=$1',[sem.id])).price,130,'rad etilgan o‘zgarish katalogga tushmagan');
 let P=(m)=>call('/finance/prices/'+m);
 assert.equal((await P(prev2)).body.materials.find(m=>m.id===sem.id).price,100);
 let pPrev=(await P(prev)).body;assert.equal(pPrev.source,'history');assert.equal(pPrev.materials.find(m=>m.id===sem.id).price,120);assert.equal(pPrev.materials.find(m=>m.id===sem.id).prevPrice,100);
 let pNow=(await P(now)).body.materials.find(m=>m.id===sem.id);assert.equal(pNow.price,130);assert.equal(pNow.prevPrice,120);assert.equal(pNow.changes,1);
 assert.equal((await call('/finance/prices/'+prev,'GET',undefined,users.pto)).status,200,'narx tarixini hamma ko‘radi');
 assert.equal((await call('/finance/prices/'+prev,'GET',undefined,users.kuzatuvchi)).status,200);
 assert.equal((await call('/finance/prices/material/'+sem.id+'/history','GET',undefined,users.other)).body.length,0,'boshqa zavod ko‘rmaydi');
 assert.equal((await call('/finance/prices/2026-13')).status,400);
 console.log('PASS: narx o‘zgarishi oy bilan yoziladi, o‘tgan oy narxini buzib bo‘lmaydi, ruxsatlar');

 // --- material hisoboti versiyalari ---
 const prod=await one("INSERT INTO products(factory_id,code,norms,calc) VALUES($1,'Л 5-15',$2,$3) RETURNING *",[f.id,JSON.stringify([{materialId:sem.id,norm:0.5}]),JSON.stringify({items:[{materialId:sem.id,norm:0.5}],prodRows:[],otherRows:[],margin:20,vat:12})]);
 const rows1=[{productId:prod.id,name:'Л 5-15',qty:10,m3:1,unitCost:60,unitPrice:90}];
 const v1=await call('/acct-reports/'+prev,'PUT',{date:now+'-02',rows:rows1,withBrak:true,priceSource:'history',prices:{[sem.id]:120}},users.buxgalter);
 assert.equal(v1.status,200,JSON.stringify(v1.body));assert.equal(v1.body.version,1);assert.equal(v1.body.withBrak,true);assert.equal(v1.body.otherCosts,300);
 const v2=await call('/acct-reports/'+prev,'PUT',{date:now+'-03',rows:[{...rows1[0],qty:12}],priceSource:'history',reason:'Kunlik hisobotdan qayta to‘ldirildi'},users.buxgalter);
 assert.equal(v2.body.version,2);
 let rep=(await call('/acct-reports/'+prev,'GET',undefined,users.buxgalter)).body;
 assert.deepEqual(rep.versions.map(v=>[v.version,v.materialTotal,v.otherTotal,v.qtyTotal]),[[2,720,360,12],[1,600,300,10]]);
 assert.equal(rep.versions[0].reason,'Kunlik hisobotdan qayta to‘ldirildi');assert.equal(rep.versions[1].reason,'Birinchi saqlash');assert.equal(rep.locked,false);
 const old1=(await call('/acct-reports/'+prev+'/versions/1')).body;assert.equal(old1.rows[0].qty,10);assert.equal(old1.prices[sem.id],120);
 assert.equal((await call('/acct-reports/'+prev+'/versions/9')).status,404);
 assert.equal((await call('/acct-reports/'+prev+'/versions/1','GET',undefined,users.other)).status,404,'boshqa zavod');
 console.log('PASS: har saqlash alohida versiya, jamilar serverda hisoblanadi');

 const calcRep=await call('/acct-reports/'+now,'PUT',{date:now+'-03',rows:rows1,priceSource:'calc'},users.buxgalter);
 assert.equal(calcRep.body.priceSource,'calc','oxirgi kalkulyatsiya manbasi saqlanadi');
 assert.equal((await call('/acct-reports/'+now,'DELETE')).status,200);await q("DELETE FROM acct_report_versions WHERE factory_id=$1 AND month=$2",[f.id,now]);

 // --- oyni yopish: hisobot majburiy, muhr olinadi, yopilgan oy himoyalangan ---
 const fresh=(await call('/materials','POST',{name:'Qum',unit:'m³',group:'xomashyo',price:50})).body;
 assert.equal((await call('/materials/'+fresh.id,'PUT',{price:55,priceMonth:prev})).status,200);
 let chk=(await call('/finance/periods/'+prev+'/checklist')).body;
 assert.equal(chk.checks.find(c=>c.key==='acctReport').status,'warn','hisobotdan keyin shu oy narxi o‘zgardi');
 assert.equal((await call('/acct-reports/'+prev,'PUT',{date:now+'-03',rows:[{...rows1[0],qty:12}],priceSource:'history'},users.buxgalter)).status,200);
 chk=(await call('/finance/periods/'+prev+'/checklist')).body;assert.equal(chk.checks.find(c=>c.key==='acctReport').status,'ok');
 assert.match(chk.checks.find(c=>c.key==='priceSnapshot').title,/muhrlanadi/);
 const day=prev+'-15';
 assert.equal((await call('/days/'+day,'PUT',{production:[{productId:prod.id,plan:10,fact:10}]})).status,200,'ochiq oy');
 assert.equal((await call('/finance/periods/'+prev2+'/lock','POST',{})).status,400,'material hisobotisiz yopilmaydi');
 assert.equal((await call('/finance/periods/'+prev+'/lock','POST',{note:'topshirildi'},users.buxgalter)).status,200);
 pPrev=(await P(prev)).body;assert.equal(pPrev.source,'snapshot');assert.equal(pPrev.locked,true);assert.equal(pPrev.materials.find(m=>m.id===sem.id).price,120);assert.equal(pPrev.materials.find(m=>m.id===fresh.id).price,55);
 assert.equal(pPrev.products.find(p=>p.id===prod.id).norms[0].norm,0.5);
 chk=(await call('/finance/periods/'+prev+'/checklist')).body;assert.match(chk.checks.find(c=>c.key==='priceSnapshot').title,/muhrlangan/);
 // B: yopilgan oyni o'zgartirib bo'lmaydi
 assert.equal((await call('/acct-reports/'+prev,'PUT',{rows:[]},users.buxgalter)).status,409);
 assert.equal((await call('/acct-reports/'+prev,'DELETE')).status,409);
 assert.equal((await call('/days/'+day,'PUT',{production:[{productId:prod.id,plan:10,fact:11}]})).status,409);
 assert.equal((await call('/days/'+day,'DELETE')).status,409);
 assert.equal((await call('/materials/'+fresh.id,'PUT',{price:56,priceMonth:prev})).status,409);
 assert.equal((await one('SELECT production FROM days WHERE factory_id=$1 AND date=$2',[f.id,day])).production[0].fact,10);
 assert.equal((await call('/acct-reports/'+prev,'GET',undefined,users.buxgalter)).body.locked,true);
 // joriy oy narxi o'zgarsa ham yopilgan oy narxi o'zgarmaydi
 assert.equal((await call('/materials/'+sem.id,'PUT',{price:140})).status,200);
 assert.equal((await P(prev)).body.materials.find(m=>m.id===sem.id).price,120);
 // qayta ochish → tuzatish → qayta yopish: narx yangilanadi, kalkulyatsiya birinchi muhrdagicha qoladi
 await q("UPDATE products SET norms=$2 WHERE id=$1",[prod.id,JSON.stringify([{materialId:sem.id,norm:0.9}])]);
 assert.equal((await call('/finance/periods/'+prev+'/reopen','POST',{reason:'Qum narxi tuzatiladi'})).status,200);
 assert.equal((await call('/materials/'+fresh.id,'PUT',{price:57,priceMonth:prev})).status,200);
 assert.equal((await call('/acct-reports/'+prev,'PUT',{rows:rows1,priceSource:'snapshot'},users.buxgalter)).status,200);
 assert.equal((await call('/finance/periods/'+prev+'/lock','POST',{})).status,200);
 pPrev=(await P(prev)).body;assert.equal(pPrev.materials.find(m=>m.id===fresh.id).price,57);assert.equal(pPrev.products.find(p=>p.id===prod.id).norms[0].norm,0.5,'kalkulyatsiya birinchi muhrdagicha');
 assert.equal((await call('/acct-reports/'+prev,'GET',undefined,users.buxgalter)).body.versions.length,4);
 console.log('PASS: oy yopishda hisobot majburiy, narx va kalkulyatsiya muhri, yopilgan oyda hisobot/kunlik hisobot/narx himoyalangan');

 // --- zaxira ---
 const backup=(await call('/backup')).body;
 assert.equal(backup.data.material_price_history.filter(x=>x.material_id===sem.id||x.materialId===sem.id).length,4);
 assert.equal(backup.data.finance_month_snapshots.length,1);assert.equal(backup.data.acct_report_versions.length,4);

 // --- migratsiya: eski jurnal (audit_log) dan tiklash va mavjud hisobot 1-versiya bo'ladi ---
 const g=await one("INSERT INTO factories(code,name) VALUES('price-c','Price C') RETURNING *");
 const old=await one("INSERT INTO materials(factory_id,name,unit,price) VALUES($1,'Armatura','kg',11000) RETURNING *",[g.id]);
 await q(`INSERT INTO audit_log(factory_id,"user",action,entity,entity_id,label,changes,created_at) VALUES
   ($1,'{"name":"pto"}','create','material',$2,'Armatura','[{"p":"price","a":null,"b":9800}]','2026-08-20T08:00:00Z'),
   ($1,'{"name":"pto"}','update','material',$2,'Armatura','[{"p":"price","a":9800,"b":10500},{"p":"name","a":"A","b":"B"}]','2026-09-30T20:00:00Z'),
   ($1,'{"name":"pto"}','update','material',$2,'Armatura','[{"p":"price","a":10500,"b":11000}]','2026-10-15T08:00:00Z')`,[g.id,old.id]);
 await q("INSERT INTO acct_reports(factory_id,month,date,rows,other_costs) VALUES($1,'2026-09','2026-10-02',$2,500)",[g.id,JSON.stringify([{name:'A',qty:4,unitCost:100.6,unitPrice:0},{name:'B',qty:1,unitCost:50,unitPrice:0}])]);
 await q(fs.readFileSync(new URL('../sql/042_price_history.sql',import.meta.url),'utf8'));
 const back=(await q("SELECT month,old_price,new_price,source FROM material_price_history WHERE material_id=$1 ORDER BY month",[old.id])).rows;
 assert.deepEqual(back.map(x=>[x.month,x.old_price,x.new_price,x.source]),[['0000-00',null,9800,'audit'],['2026-10',9800,10500,'audit'],['2026-10',10500,11000,'audit']],'30-sentabr 20:00 UTC — Toshkentda 1-oktabr');
 const seeded=await one("SELECT * FROM acct_report_versions WHERE factory_id=$1",[g.id]);
 assert.equal(seeded.version,1);assert.equal(seeded.materialTotal,454,'round(100.6)*4 + 50');assert.equal(seeded.otherTotal,500);
 assert.equal((await one("SELECT version FROM acct_reports WHERE factory_id=$1",[g.id])).version,1);
 await q(fs.readFileSync(new URL('../sql/042_price_history.sql',import.meta.url),'utf8'));
 assert.equal((await one("SELECT count(*) AS n FROM material_price_history WHERE material_id=$1",[old.id])).n,3,'qayta ishga tushsa takrorlanmaydi');
 assert.equal((await one("SELECT count(*) AS n FROM acct_report_versions WHERE factory_id=$1",[g.id])).n,1);
 console.log('PASS: zaxira, eski jurnaldan narx tarixini tiklash, mavjud hisobot 1-versiya, migratsiya takrorlansa ham buzilmaydi');
} finally {if(server)await new Promise(r=>server.close(r));await getPool().end();await management.query('DROP SCHEMA '+schema+' CASCADE');await management.end();}
