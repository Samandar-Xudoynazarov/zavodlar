// Prixod tovar: boshqa zavoddan olib mijozga jo'natilgan mahsulot («resale» belgili jo'natish).
// Buyurtma qoldig'ini kamaytiradi, bizning tayyor mahsulot omboriga tegmaydi; накладная umumiy raqamda,
// Приход narxi bilan qoldiq va foyda (xarajat) hisoblanadi.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import pg from 'pg';
const source=process.env.DATABASE_URL||process.env.POSTGRES_URL;
if(!source)throw new Error('DATABASE_URL is required');
const schema='resale_test_'+crypto.randomBytes(8).toString('hex');
const management=new pg.Pool({connectionString:source,connectionTimeoutMillis:10000});
await management.query('CREATE SCHEMA '+schema);
const url=new URL(source);url.searchParams.set('options','-c search_path='+schema+',public');process.env.DATABASE_URL=url.toString();process.env.AUTH_SECRET=crypto.randomBytes(32).toString('hex');
const {one,getPool,migrate}=await import('../src/db.js');
const {issueToken,hashPassword}=await import('../src/auth.js');
const {default:app}=await import('../src/app.js');
const {stockReport}=await import('../src/stock.js');
let server;
try {
 await migrate();
 const f=await one("INSERT INTO factories(code,name) VALUES('resale','Resale') RETURNING *");
 const own=await one("INSERT INTO products(factory_id,code) VALUES($1,'Р1') RETURNING *",[f.id]),buy=await one("INSERT INTO products(factory_id,code) VALUES($1,'АР-5') RETURNING *",[f.id]);
 const hash=await hashPassword('ResaleTest123!');
 const mk=(role)=>one('INSERT INTO users(username,role,factory_id,password_hash) VALUES($1,$2,$3,$4) RETURNING *',['rs_'+role,role,f.id,hash]);
 const admin=await mk('admin'),pto=await mk('pto'),usta=await mk('usta');
 const order=await one("INSERT INTO orders(factory_id,no,customer,contract_no,date,status,items) VALUES($1,1,'Mijoz','ЕКМ 5','2026-11-01','jarayonda',$2) RETURNING *",[f.id,JSON.stringify([{productId:own.id,qty:10,price:100,shippedBefore:0},{productId:buy.id,qty:50,price:300,shippedBefore:0}])]);
 server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port+'/api';
 const call=async(path,method='GET',body,user=admin)=>{const r=await fetch(base+path,{method,headers:{Authorization:'Bearer '+issueToken(user),'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const ct=r.headers.get('content-type')||'';return {status:r.status,body:ct.includes('json')?await r.json():await r.text()};};

 // 1) bitta kunda: o'z mahsulotimiz (№200) va prixod tovar (№201) — ikki накладная, bitta mashina
 const date='2026-12-02',pdf=Buffer.from('%PDF-1.4\nresale\n%%EOF').toString('base64');
 const d1=crypto.randomUUID(),d2=crypto.randomUUID();
 const ownShip={productId:own.id,qty:4,orderId:order.id,customer:'Obyekt',vehicle:'75 A 1',dispatchId:d1,dispatchNo:'200'};
 const rsShip={productId:buy.id,qty:30,orderId:order.id,customer:'Obyekt',vehicle:'75 A 1',dispatchId:d2,dispatchNo:'201',resale:true};
 let res=await call('/days/'+date,'PUT',{shipments:[ownShip],dispatchDocument:{id:d1,date,number:'200',receiver:'Obyekt',vehicle:'75 A 1',name:'N200.pdf',contentBase64:pdf}},pto);
 assert.equal(res.status,200,JSON.stringify(res.body));
 res=await call('/days/'+date,'PUT',{shipments:[ownShip,rsShip],dispatchDocument:{id:d2,date,number:'201',receiver:'Obyekt',vehicle:'75 A 1',name:'N201.pdf',contentBase64:pdf}},pto);
 assert.equal(res.status,200,JSON.stringify(res.body));
 const day=await one('SELECT shipments FROM days WHERE factory_id=$1 AND date=$2',[f.id,date]);
 assert.equal(day.shipments[0].resale,false);assert.equal(day.shipments[1].resale,true,'belgi saqlanadi');
 assert.equal(day.shipments[1].dispatchNo,'201');

 // 2) buyurtma: prixod ham «jo'natildi» ga kiradi (qoldiq kamayadi)
 const o=(await call('/orders')).body[0];
 assert.equal(o.items.find(i=>i.productId===buy.id).shipped,30);assert.equal(o.items.find(i=>i.productId===buy.id).left,20);
 assert.equal(o.items.find(i=>i.productId===own.id).shipped,4);

 // 3) ombor: prixod tovar tayyor mahsulot omboridan chiqmaydi (minus bo'lmaydi)
 const stock=(await call('/stock?from=2026-12-01&to=2026-12-31')).body;
 assert.equal(stock.products[own.id].shipped,4);
 assert.equal(stock.products[buy.id]?.shipped||0,0,'prixod omborga ta’sir qilmaydi');
 assert.equal(stock.products[buy.id]?.end||0,0);
 assert.equal(stockReport({},[{date,shipments:[{productId:'x',qty:5,resale:true},{productId:'x',qty:2}]}],date,date).products.x.shipped,2);

 // 4) belgi PDF'da chiqmaydi: накладнаяsi bor jo'natishda ham keyin qo'yish/olib tashlash mumkin, накладная saqlanib qoladi
 res=await call('/days/'+date,'PUT',{shipments:[ownShip,{...rsShip,resale:false}]},pto);
 assert.equal(res.status,200,JSON.stringify(res.body));
 assert.equal((await one('SELECT shipments FROM days WHERE factory_id=$1 AND date=$2',[f.id,date])).shipments[1].resale,false);
 res=await call('/days/'+date,'PUT',{shipments:[ownShip,rsShip]},pto);
 assert.equal(res.status,200,JSON.stringify(res.body));
 const again=(await one('SELECT shipments FROM days WHERE factory_id=$1 AND date=$2',[f.id,date])).shipments[1];
 assert.equal(again.resale,true);assert.equal(again.dispatchId,d2,'накладная bog‘lanishi saqlanadi');
 // usta jo'natishni o'zgartira olmaydi (avvalgidek)
 res=await call('/days/'+date,'PUT',{shipments:[]},usta);assert.equal(res.status,200);
 assert.equal((await one('SELECT jsonb_array_length(shipments) AS n FROM days WHERE factory_id=$1 AND date=$2',[f.id,date])).n,2);

 // 5) Приход: katalog mahsuloti va narxi; qoldiq = kelgan − jo'natilgan
 assert.equal((await call('/finance/logistics/incoming','POST',{date:'2026-12-01',product:'АР-5 (Камаши)',productId:buy.id,qty:40,price:250,source:'Камаши',dispatchNo:'309',vehicle:'75 S 8'},pto)).status,403,'Приход — faqat moliya rollari');
 res=await call('/finance/logistics/incoming','POST',{date:'2026-12-01',product:'АР-5 (Камаши)',productId:buy.id,qty:40,price:250,source:'Камаши',dispatchNo:'309',vehicle:'75 S 8'});
 assert.equal(res.status,201,JSON.stringify(res.body));assert.equal(+res.body.price,250);
 assert.equal((await call('/finance/logistics/incoming','POST',{date:'2026-12-01',product:'X',productId:crypto.randomUUID(),qty:1})).status,400,'boshqa zavod mahsuloti emas');
 assert.equal((await call('/finance/logistics/incoming','POST',{date:'2026-12-01',product:'X',qty:1,price:-5})).status,400);
 const list=(await call('/finance/logistics')).body;
 const rs=list.resale.find(x=>x.productId===buy.id);
 assert.deepEqual({inQty:rs.inQty,shipped:rs.shipped,left:rs.left,bought:rs.bought,avgPrice:rs.avgPrice,shippedCost:rs.shippedCost},{inQty:40,shipped:30,left:10,bought:10000,avgPrice:250,shippedCost:7500});
 assert.equal(list.orders[0].rows.find(r=>r.productId===buy.id).resale,true);
 assert.equal(list.orders[0].rows.find(r=>r.productId===own.id).resale,false);
 assert.ok(list.products.some(p=>p.id===buy.id));
 // Приход qatori va bizning prixod накладнаямиз — bitta yuk: sana, mahsulot, son mos kelsa bog'lanadi
 assert.equal(list.incoming[0].ours,null,'40 ≠ 30 — bog‘lanmaydi');assert.equal(list.resaleUnmatched.length,1);assert.equal(list.resaleUnmatched[0].dispatchNo,'201');
 const same=await call('/finance/logistics/incoming','POST',{date,product:'АР-5',qty:30,source:'Камаши',dispatchNo:'K-77',vehicle:'75 A 1'});assert.equal(same.status,201);
 const linked=(await call('/finance/logistics')).body;const row=linked.incoming.find(x=>x.id===same.body.id);
 assert.equal(row.ours.dispatchNo,'201');assert.equal(row.ours.order.no,1);assert.equal(linked.resaleUnmatched.length,0);
 await call('/finance/logistics/incoming/'+same.body.id,'DELETE');
 // katalog tanlanmagan eski qator: nomi kodga mos kelsa — avtomatik shu mahsulot
 await one("INSERT INTO logistics_incoming(factory_id,date,product,qty) VALUES($1,'2026-11-20','ар 5',2)",[f.id]);
 const auto=(await call('/finance/logistics')).body;
 const old=auto.incoming.find(x=>x.product==='ар 5');assert.equal(old.productId,buy.id);assert.equal(old.autoProduct,true);
 assert.equal(auto.resale.find(x=>x.productId===buy.id).inQty,42);
 await one("DELETE FROM logistics_incoming WHERE product='ар 5'");
 // tahrirlash
 const inc=list.incoming[0];
 res=await call('/finance/logistics/incoming/'+inc.id,'PUT',{...inc,price:260});assert.equal(res.status,200);assert.equal(+res.body.price,260);

 // 6) foyda: prixod tovar xaridi xarajatga kiradi
 const profit=(await call('/finance/profit?month=2026-12')).body.factories[0].months.at(-1);
 assert.equal(profit.resale,40*260);assert.equal(profit.costs,40*260);

 // 7) Приходda ishlatilgan mahsulotni katalogdan o'chirib bo'lmaydi
 const lone=await one("INSERT INTO products(factory_id,code) VALUES($1,'Faqat-prixod') RETURNING *",[f.id]);
 await call('/finance/logistics/incoming','POST',{date:'2026-12-03',product:'Faqat-prixod',productId:lone.id,qty:1});
 assert.equal((await call('/products/'+lone.id,'DELETE')).status,409);

 console.log('PASS: prixod tovar — buyurtmadan ayiriladi, omborga tegmaydi, накладная belgisi, Приход narxi, qoldiq va foyda');
} finally {
 if(server)await new Promise(r=>server.close(r));
 await getPool().end().catch(()=>{});
 await management.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');await management.end();
}
