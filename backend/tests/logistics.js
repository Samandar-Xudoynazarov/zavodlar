// Logistika: Excel import (oldindan ko'rish, tasdiqlash, takrorlansa qo'shmaydi), «oldin jo'natilgan» kamayishi, reys summasi, Приход
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import pg from 'pg';
const source=process.env.DATABASE_URL||process.env.POSTGRES_URL;
if(!source)throw new Error('DATABASE_URL is required');
const schema='logistics_test_'+crypto.randomBytes(8).toString('hex');
const management=new pg.Pool({connectionString:source,connectionTimeoutMillis:10000});
await management.query('CREATE SCHEMA '+schema);
const url=new URL(source);url.searchParams.set('options','-c search_path='+schema+',public');process.env.DATABASE_URL=url.toString();process.env.AUTH_SECRET=crypto.randomBytes(32).toString('hex');
const {one,getPool,migrate}=await import('../src/db.js');
const {issueToken,hashPassword}=await import('../src/auth.js');
const {default:app,BACKUP_TABLES}=await import('../src/app.js');
let server;
try {
 await migrate();
 for(const t of ['logistics_costs','logistics_incoming'])assert.ok(BACKUP_TABLES.includes(t));
 const f=await one("INSERT INTO factories(code,name) VALUES('logi','Logi') RETURNING *");
 const r1=await one("INSERT INTO products(factory_id,code) VALUES($1,'Р1-А') RETURNING *",[f.id]),lk=await one("INSERT INTO products(factory_id,code) VALUES($1,'ЛК-20.5') RETURNING *",[f.id]);
 const hash=await hashPassword('LogiTest123!');
 const admin=await one("INSERT INTO users(username,role,factory_id,password_hash) VALUES('logiadmin','admin',$1,$2) RETURNING *",[f.id,hash]),pto=await one("INSERT INTO users(username,role,factory_id,password_hash) VALUES('logipto','pto',$1,$2) RETURNING *",[f.id,hash]);
 const order=await one("INSERT INTO orders(factory_id,no,customer,contract_no,date,status,items) VALUES($1,1,'Mijoz','ЕКМ 14','2026-06-01','jarayonda',$2) RETURNING *",[f.id,JSON.stringify([{productId:r1.id,qty:20,price:0,shippedBefore:10},{productId:lk.id,qty:5,price:0,shippedBefore:0}])]);
 // kunlik hisobotda bitta jo'natma bor
 await one("INSERT INTO days(factory_id,date,shipments) VALUES($1,'2026-07-02',$2) RETURNING date",[f.id,JSON.stringify([{productId:r1.id,qty:3,orderId:order.id,customer:'Samarqand',vehicle:'75 W 330 VA'}])]);
 server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port+'/api';
 const call=async(path,method='GET',body,user=admin)=>{const r=await fetch(base+path,{method,headers:{Authorization:'Bearer '+issueToken(user),'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,body:await r.json()};};
 const rows=[
  {sheet:'ЕКМ-№14',row:6,kind:'out',date:'2026-06-17',prod:'Р1-А',qty:6,place:'САМАРКАНД',no:'№61/06',car:'75 W 777 GB',cost:5000000},
  {sheet:'ЕКМ-№14',row:7,kind:'out',date:'2026-06-17',prod:'Лоток Л 20,5',qty:2,place:'САМАРКАНД',no:'№61/06',car:'75 W 777 GB',cost:5000000},
  {sheet:'ЕКМ-№14',row:8,kind:'out',date:'2026-07-02',prod:'P1-A',qty:3,place:'САМАРКАНД',no:'№63/07',car:'75  W 330 VA',cost:'own'},
  {sheet:'ЕКМ-№14',row:9,kind:'out',date:'2026-07-05',prod:'Р1-А',qty:30,place:'САМАРКАНД',no:'№70/07',car:'01 A',cost:1},
  {sheet:'ЕКМ-№14',row:10,kind:'out',date:'2026-07-06',prod:'Пк1-А',qty:1,place:'X',no:'№71/07',car:'01 B',cost:null},
  {sheet:'ЕКМ-№99',row:5,kind:'out',date:'2026-07-06',prod:'Р1-А',qty:1,place:'X',no:'№1',car:'',cost:null},
  {sheet:'Приход',row:3,kind:'in',date:'2026-07-03',prod:'АР-5',qty:46,place:'КАМАШИ',no:'№309',car:'75 S 888 BB',cost:4000000},
 ];
 const P='/finance/logistics/import';
 assert.equal((await call(P,'POST',{rows},pto)).status,403);
 const pre=await call(P,'POST',{rows});assert.equal(pre.status,200,JSON.stringify(pre.body));
 assert.deepEqual(pre.body.rows.map(r=>r.status),['new','new','day','over','no-product','no-order','in-new']);
 assert.equal(pre.body.rows[1].code,'ЛК-20.5','Лоток Л 20,5 ≈ ЛК-20.5');
 assert.equal((await one('SELECT count(*) AS n FROM legacy_shipments')).n,0,'oldindan ko‘rish hech narsa yozmaydi');
 // qo'lda mahsulot tanlash
 const fixed=rows.map((r,i)=>i===4?{...r,productId:lk.id}:r);
 const done=await call(P,'POST',{rows:fixed,commit:true});assert.equal(done.status,200,JSON.stringify(done.body));
 assert.equal(done.body.created,3);assert.equal(done.body.incoming,1);
 const o=await one('SELECT items FROM orders WHERE id=$1',[order.id]);assert.equal(o.items[0].shippedBefore,4,'10 − 6');
 const orders=(await call('/orders')).body;assert.equal(orders[0].items[0].shipped,4+6+3);
 // takrorlansa hech narsa qo'shilmaydi
 const again=await call(P,'POST',{rows:fixed,commit:true});assert.equal(again.body.created,0);assert.equal(again.body.incoming,0);assert.equal(again.body.costs,0);
 // ro'yxat va reys summasi
 const list=(await call('/finance/logistics')).body;assert.equal(list.orders.length,1);assert.equal(list.incoming.length,1);
 const trip=list.orders[0].rows.find(r=>r.dispatchNo==='61/06');assert.equal(trip.cost.amount,5000000);
 assert.equal(list.orders[0].rows.find(r=>r.date==='2026-07-02').cost.own,true);
 assert.equal((await call('/finance/logistics/costs','PUT',{orderId:order.id,tripKey:trip.tripKey,amount:5500000})).status,200);
 assert.equal((await call('/finance/logistics')).body.orders[0].rows.find(r=>r.dispatchNo==='61/06').cost.amount,5500000);
 assert.equal((await call('/finance/logistics/costs','PUT',{orderId:order.id,tripKey:'bad',amount:1})).status,400);
 // Приход tahrirlash va o'chirish
 const inc=list.incoming[0];assert.equal(inc.amount,4000000);
 assert.equal((await call('/finance/logistics/incoming/'+inc.id,'PUT',{...inc,qty:40,amount:null,own:true})).body.own,true);
 assert.equal((await call('/finance/logistics/incoming/'+inc.id,'DELETE')).status,200);
 const backup=await call('/backup');assert.equal(backup.body.data.logistics_costs.length,2);
 console.log('PASS: logistika — Excel import (ko‘rish, tasdiqlash, takrorlanmaydi), «oldin jo‘natilgan» kamayishi, reys summasi, Приход');
} finally {if(server)await new Promise(r=>server.close(r));await getPool().end();await management.query('DROP SCHEMA '+schema+' CASCADE');await management.end();}
