// Eski jo'natmalar (legacy_shipments) va oy bo'yicha hisob-kitob testi
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import pg from 'pg';
const source=process.env.DATABASE_URL||process.env.POSTGRES_URL;
if(!source)throw new Error('DATABASE_URL is required');
const schema='archive_test_'+crypto.randomBytes(8).toString('hex');
const management=new pg.Pool({connectionString:source,connectionTimeoutMillis:10000});
await management.query('CREATE SCHEMA '+schema);
const url=new URL(source);url.searchParams.set('options','-c search_path='+schema+',public');process.env.DATABASE_URL=url.toString();process.env.AUTH_SECRET=crypto.randomBytes(32).toString('hex');
const {one,getPool,migrate}=await import('../src/db.js');
const {issueToken,hashPassword}=await import('../src/auth.js');
const {default:app,BACKUP_TABLES}=await import('../src/app.js');
const {monthlySummary}=await import('../src/routes/sales-archive.js');
let server;
try {
 await migrate();
 assert.ok(BACKUP_TABLES.includes('legacy_shipments'));
 const f=await one("INSERT INTO factories(code,name) VALUES('arch-a','Arch A') RETURNING *"),other=await one("INSERT INTO factories(code,name) VALUES('arch-b','Arch B') RETURNING *");
 const p1=await one("INSERT INTO products(factory_id,code) VALUES($1,'P1') RETURNING *",[f.id]),p2=await one("INSERT INTO products(factory_id,code) VALUES($1,'P2') RETURNING *",[f.id]);
 const hash=await hashPassword('ArchiveTest123!');const users={};
 for(const role of ['admin','buxgalter','pto'])users[role]=await one('INSERT INTO users(username,role,factory_id,password_hash) VALUES($1,$1,$2,$3) RETURNING *',[role,f.id,hash]);
 const otherAdmin=await one("INSERT INTO users(username,role,factory_id,password_hash) VALUES('other','admin',$1,$2) RETURNING *",[other.id,hash]);
 const order=await one("INSERT INTO orders(factory_id,no,customer,date,status,items) VALUES($1,1,'Eski mijoz','2025-03-01','topshirildi',$2) RETURNING *",[f.id,JSON.stringify([{productId:p1.id,qty:10,price:1000,shippedBefore:3},{productId:p2.id,qty:5,price:0,shippedBefore:0}])]);
 server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port+'/api';
 const call=async(path,method='GET',body,user=users.admin)=>{const r=await fetch(base+path,{method,headers:{Authorization:'Bearer '+issueToken(user),'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const ct=r.headers.get('content-type');return {status:r.status,body:ct?.includes('application/json')?await r.json():await r.text()};};
 const pdf=Buffer.from('%PDF-1.4\narchive\n%%EOF').toString('base64');
 const P='/finance/archive/orders/'+order.id+'/legacy-shipments';
 const body={requestId:crypto.randomUUID(),productId:p1.id,qty:4,date:'2025-03-15',dispatchNo:'N-15',vehicle:'01 A 111 AA',receiver:'Obyekt',name:'N15.pdf',contentBase64:pdf};
 // huquqlar
 assert.equal((await call(P,'POST',body,users.pto)).status,403);
 // sana va son tekshiruvlari
 assert.equal((await call(P,'POST',{...body,requestId:crypto.randomUUID(),date:'2024-12-31'})).status,400);
 assert.equal((await call(P,'POST',{...body,requestId:crypto.randomUUID(),date:'2099-01-01'})).status,400);
 assert.equal((await call(P,'POST',{...body,requestId:crypto.randomUUID(),qty:8})).status,400,'3 oldin + 8 > 10');
 assert.equal((await call(P,'POST',{...body,requestId:crypto.randomUUID(),contentBase64:'aGVsbG8='})).status,400,'PDF emas');
 assert.equal((await call(P,'POST',{...body,requestId:crypto.randomUUID(),productId:crypto.randomUUID()})).status,400);
 const created=await call(P,'POST',body,users.buxgalter);assert.equal(created.status,201,JSON.stringify(created.body));
 assert.equal((await call(P,'POST',body)).body.id,created.body.id,'takroriy so‘rov bitta yozuv');
 // PDFsiz kiritib, keyin biriktirish
 const noPdf=await call(P,'POST',{requestId:crypto.randomUUID(),productId:p2.id,qty:2,date:'2025-04-02',dispatchNo:'N-20'});assert.equal(noPdf.status,201);assert.equal(noPdf.body.sizeBytes,0);
 assert.equal((await call('/finance/archive/legacy-shipments/'+noPdf.body.id+'/pdf')).status,404);
 assert.equal((await call('/finance/archive/legacy-shipments/'+noPdf.body.id+'/pdf','POST',{name:'N20.pdf',contentBase64:pdf})).status,200);
 assert.equal((await call('/finance/archive/legacy-shipments/'+noPdf.body.id+'/pdf','POST',{name:'N20.pdf',contentBase64:pdf})).status,409,'ikkinchi PDF yo‘q');
 assert.equal((await call('/finance/archive/legacy-shipments/'+created.body.id+'/pdf')).body,Buffer.from(pdf,'base64').toString());
 assert.equal((await call('/finance/archive/legacy-shipments/'+created.body.id+'/pdf','GET',undefined,otherAdmin)).status,404);
 assert.equal((await call(P,'GET',undefined,otherAdmin)).status,400);
 // buyurtma soni: 3 oldin + 4 eski = 7
 let orders=(await call('/orders')).body;let o=orders.find(x=>x.id===order.id);
 assert.equal(o.items[0].shipped,7);assert.equal(o.items[0].left,3);assert.equal(o.items[1].shipped,2);
 const hist=(await call('/orders/'+order.id+'/products/'+p1.id+'/shipments')).body;assert.equal(hist.legacy.length,1);assert.equal(hist.legacy[0].dispatchNo,'N-15');
 // ombor/kunlik hisobotga tegmaydi
 assert.equal((await one('SELECT count(*) AS n FROM days')).n,0);
 // faktura eski jo'natmaga yoziladi, keyin jo'natmani bekor qilib bo'lmaydi
 const inv=await call('/finance/orders/'+order.id+'/invoices','POST',{requestId:crypto.randomUUID(),number:'F-1',date:'2025-03-20',name:'F.pdf',contentBase64:pdf,items:[{productId:p1.id,qty:7,price:1000}]});assert.equal(inv.status,200,JSON.stringify(inv.body));
 assert.equal((await call('/finance/archive/legacy-shipments/'+created.body.id+'/void','POST',{reason:'xato'})).status,409);
 assert.equal((await call('/finance/orders/'+order.id+'/receipts','POST',{requestId:crypto.randomUUID(),date:'2025-05-10',amount:5000})).status,200);
 // buyurtmani o'chirish / mahsulotni olib tashlash bloklanadi
 assert.equal((await call('/orders/'+order.id,'PUT',{items:[{productId:p1.id,qty:10,price:1000,shippedBefore:3}]})).status,400);
 // oy bo'yicha hisob-kitob
 const m=(await call('/finance/archive/monthly?from=2025-03&to=2025-05')).body;
 const c=m.customers.find(x=>x.customer==='Eski mijoz');assert.ok(c);
 const mar=c.months.find(x=>x.month==='2025-03'),apr=c.months.find(x=>x.month==='2025-04'),may=c.months.find(x=>x.month==='2025-05');
 assert.equal(mar.shipped,4000);assert.equal(mar.invoiced,7000);assert.equal(mar.debt,7000);
 assert.equal(apr.unpricedQty,2);assert.equal(may.paid,5000);assert.equal(may.debt,2000);assert.equal(m.undatedShippedBefore,3);
 // bekor qilish (fakturasiz yozuv)
 assert.equal((await call('/finance/archive/legacy-shipments/'+noPdf.body.id+'/void','POST',{reason:''})).status,400);
 assert.equal((await call('/finance/archive/legacy-shipments/'+noPdf.body.id+'/void','POST',{reason:'Xato kiritildi'})).status,200);
 o=(await call('/orders')).body.find(x=>x.id===order.id);assert.equal(o.items[1].shipped,0);
 assert.equal((await call('/finance/archive/legacy-shipments/'+noPdf.body.id+'/void','POST',{reason:'yana'})).status,409);
 assert.equal((await call('/orders/'+order.id,'DELETE')).status,409);
 // mijozning boshlang'ich qoldig'i (finance_customer_openings) oylik hisobotga qo'shiladi
 const op=await call('/finance/customers/openings','POST',{requestId:crypto.randomUUID(),customer:' eski  MIJOZ ',date:'2025-02-01',kind:'debt',amount:1500});assert.equal(op.status,200,JSON.stringify(op.body));
 const m2=(await call('/finance/archive/monthly?from=2025-02&to=2025-05')).body.customers.find(x=>x.customer==='Eski mijoz');
 assert.equal(m2.months.find(x=>x.month==='2025-02').opening,1500);assert.equal(m2.months.find(x=>x.month==='2025-05').debt,3500,'1500 + 7000 − 5000');
 // buyurtmaga bog'lanmagan (mijoz bo'yicha) to'lov ham qarzni kamaytiradi
 const free=await call('/finance/customers/receipts','POST',{requestId:crypto.randomUUID(),customer:'Eski mijoz',date:'2025-05-20',amount:500,method:'naqd'});assert.equal(free.status,200,JSON.stringify(free.body));
 assert.equal((await call('/finance/archive/monthly?from=2025-05&to=2025-05')).body.customers.find(x=>x.customer==='Eski mijoz').months[0].debt,3000);
 // yopilgan oyga eski jo'natma kiritib bo'lmaydi (finance-period-lock.js)
 assert.equal((await call('/acct-reports/2025-04','PUT',{rows:[]})).status,200);
 assert.equal((await call('/finance/periods/2025-04/lock','POST',{})).status,200);
 assert.equal((await call(P,'POST',{requestId:crypto.randomUUID(),productId:p1.id,qty:1,date:'2025-04-10'})).status,409);
 assert.equal((await call('/finance/periods/2025-04/reopen','POST',{reason:'Test uchun qayta ochildi'})).status,200);
 // sof funksiya: oraliqdan oldingi summa qarzga kiradi
 const s=monthlySummary({orders:[{id:'o',customer:'X',items:[{productId:'p',qty:9,price:10}]}],shipments:[{orderId:'o',productId:'p',qty:2,date:'2025-01-05'}],invoices:[{orderId:'o',amount:20,date:'2025-01-06'}],receipts:[{orderId:'o',amount:5,date:'2025-02-01'}],from:'2025-02',to:'2025-02'});
 assert.equal(s[0].months.length,1);assert.equal(s[0].months[0].debt,15);
 const s2=monthlySummary({orders:[{id:'o',customer:'X',items:[]}],shipments:[],invoices:[],receipts:[{orderId:null,customer:' x ',amount:30,date:'2025-03-01'}],openings:[{customer:'x',kind:'advance',amount:10,date:'2025-01-01'}],from:'2025-01',to:'2025-03'});
 assert.equal(s2.length,1);assert.equal(s2[0].months[0].opening,-10);assert.equal(s2[0].months.at(-1).debt,-40,'avans 10 + to‘lov 30');
 // kunlik hisobotdagi eski (PDFsiz) jo'natmaga keyin накладная biriktirish
 await one("INSERT INTO days(factory_id,date,shipments) VALUES($1,'2025-06-03',$2) RETURNING date",[f.id,JSON.stringify([{productId:p2.id,qty:1,orderId:order.id,customer:'Eski mijoz',vehicle:'40 F 485 PB'},{productId:p2.id,qty:1,orderId:order.id,customer:'Eski mijoz',vehicle:'40 Z 783 NB'}])]);
 let dh=(await call('/orders/'+order.id+'/products/'+p2.id+'/shipments')).body.shipments;const dl=dh.find(x=>x.vehicle==='40 Z 783 NB');assert.equal(dl.index,1);assert.equal(dl.dispatchId,null);
 const DP='/finance/archive/orders/'+order.id+'/day-shipments/pdf',dbody={productId:p2.id,date:'2025-06-03',index:1,dispatchNo:'N-77',name:'N77.pdf',contentBase64:pdf};
 assert.equal((await call(DP,'POST',dbody,users.pto)).status,403);
 assert.equal((await call(DP,'POST',{...dbody,index:5})).status,409);
 assert.equal((await call(DP,'POST',{...dbody,productId:p1.id})).status,409);
 assert.equal((await call(DP,'POST',{...dbody,contentBase64:'aGVsbG8='})).status,400);
 const att=await call(DP,'POST',dbody,users.buxgalter);assert.equal(att.status,200,JSON.stringify(att.body));
 assert.equal((await call(DP,'POST',dbody)).status,409,'ikkinchi marta yo‘q');
 dh=(await call('/orders/'+order.id+'/products/'+p2.id+'/shipments')).body.shipments;
 assert.equal(dh.find(x=>x.vehicle==='40 Z 783 NB').dispatchNo,'N-77');assert.equal(dh.find(x=>x.vehicle==='40 F 485 PB').dispatchId,null);
 assert.equal((await call('/dispatch-documents/'+att.body.dispatchId+'/pdf')).body,Buffer.from(pdf,'base64').toString());
 assert.ok((await one('SELECT content_base64 FROM dispatch_documents WHERE id=$1',[att.body.dispatchId])).contentBase64.startsWith('disk:'),'fayl diskda');
 // hisobotni qayta saqlash biriktirilgan накладнаяni buzmaydi
 const dday=(await call('/days/2025-06-03')).body;const resave=await call('/days/2025-06-03','PUT',{shipments:dday.shipments,baseVersion:dday.version});assert.equal(resave.status,200,JSON.stringify(resave.body));
 assert.equal(resave.body.shipments[1].dispatchId,att.body.dispatchId);
 // eski jo'natma: PDF butun reysga (shu kun + shu накладная raqami), almashtirish
 const lg=[];for(let k=0;k<2;k++){const x=await call(P,'POST',{requestId:crypto.randomUUID(),productId:p2.id,qty:0.01,date:'2025-06-10',dispatchNo:'№ L-9',vehicle:'10 A 100 AA'});assert.equal(x.status,201,JSON.stringify(x.body));lg.push(x.body.id);}
 const lgOther=(await call(P,'POST',{requestId:crypto.randomUUID(),productId:p2.id,qty:0.01,date:'2025-06-10',dispatchNo:'L-10',vehicle:'10 A 100 AA'})).body.id;
 const la=await call('/finance/archive/legacy-shipments/'+lg[0]+'/pdf','POST',{name:'L9.pdf',contentBase64:pdf});assert.equal(la.status,200,JSON.stringify(la.body));assert.equal(la.body.count,2);
 assert.ok((await one('SELECT size_bytes FROM legacy_shipments WHERE id=$1',[lg[1]])).sizeBytes>0,'reysdagi ikkinchi yozuvga ham');
 assert.equal((await one('SELECT size_bytes FROM legacy_shipments WHERE id=$1',[lgOther])).sizeBytes,0,'boshqa накладная tegilmaydi');
 assert.equal((await call('/finance/archive/legacy-shipments/'+lg[1]+'/pdf','POST',{name:'L9.pdf',contentBase64:pdf})).status,409);
 const pdf2=Buffer.from('%PDF-1.4\nscan\n%%EOF').toString('base64');
 const lr=await call('/finance/archive/legacy-shipments/'+lg[1]+'/pdf','POST',{name:'L9-scan.pdf',contentBase64:pdf2,replace:true});assert.equal(lr.status,200,JSON.stringify(lr.body));assert.equal(lr.body.count,2);
 assert.equal((await call('/finance/archive/legacy-shipments/'+lg[0]+'/pdf')).body,Buffer.from(pdf2,'base64').toString());
 for(const id of [...lg,lgOther])assert.equal((await call('/finance/archive/legacy-shipments/'+id+'/void','POST',{reason:'test'})).status,200);
 // kunlik hisobot: PDF butun mashinaga, ogohlantirishlar, almashtirish (09.11 dagi holat)
 await one("INSERT INTO days(factory_id,date,shipments) VALUES($1,'2025-06-04',$2) RETURNING date",[f.id,JSON.stringify([
  {productId:p1.id,qty:6,orderId:order.id,customer:'TTC',vehicle:'75 T 962 OA'},{productId:p2.id,qty:6,orderId:order.id,customer:'TTC',vehicle:'75T962OA'},
  {productId:p2.id,qty:4,orderId:order.id,customer:'TTC',vehicle:'75 M 424 AB'},{productId:p1.id,qty:4,orderId:order.id,customer:'TTC',vehicle:'75 M 424 AB'},
  {productId:p1.id,qty:1,orderId:order.id,customer:'Boshqa',vehicle:'75 M 424 AB'}])]);
 const D4={date:'2025-06-04',name:'n.pdf',contentBase64:pdf},dayLines=async()=>(await one("SELECT shipments FROM days WHERE factory_id=$1 AND date='2025-06-04'",[f.id])).shipments;
 const a175=await call(DP,'POST',{...D4,productId:p1.id,index:0,dispatchNo:'175/11'});assert.equal(a175.status,200,JSON.stringify(a175.body));assert.equal(a175.body.count,2,'mashinaning ikkala qatori');
 let dl4=await dayLines();assert.equal(dl4[1].dispatchId,a175.body.dispatchId);assert.equal(dl4[1].dispatchNo,'175/11');assert.equal(dl4[2].dispatchId,undefined);
 const dup=await call(DP,'POST',{...D4,productId:p2.id,index:2,dispatchNo:'№ 175/11'});assert.equal(dup.status,409);assert.equal(dup.body.confirm,true,'boshqa mashinada shu raqam');assert.match(dup.body.error,/75 T 962 OA/);
 assert.equal((await dayLines())[2].dispatchId,undefined,'ogohlantirishda hech narsa yozilmaydi');
 const a174=await call(DP,'POST',{...D4,productId:p2.id,index:2,dispatchNo:'174/11'});assert.equal(a174.status,200,JSON.stringify(a174.body));assert.equal(a174.body.count,2,'qabul qiluvchisi boshqa qator kirmaydi');
 dl4=await dayLines();assert.equal(dl4[3].dispatchId,a174.body.dispatchId);assert.equal(dl4[4].dispatchId,undefined);
 const again=await call(DP,'POST',{...D4,productId:p1.id,index:3,dispatchNo:'174/11'});assert.equal(again.status,409);assert.notEqual(again.body.confirm,true);
 const rep=await call(DP,'POST',{...D4,contentBase64:pdf2,productId:p1.id,index:3,dispatchNo:'174/11',replace:true});assert.equal(rep.status,200,JSON.stringify(rep.body));assert.equal(rep.body.count,2);
 dl4=await dayLines();assert.equal(dl4[2].dispatchId,rep.body.dispatchId);assert.equal(dl4[3].dispatchId,rep.body.dispatchId);assert.equal(dl4[0].dispatchId,a175.body.dispatchId);
 assert.equal((await call('/dispatch-documents/'+rep.body.dispatchId+'/pdf')).body,Buffer.from(pdf2,'base64').toString());
 // eski ma'lumot: bitta mashina qatorlarida har xil raqam (накладная hujjatisiz) — ogohlantirish, keyin force
 await one("INSERT INTO days(factory_id,date,shipments) VALUES($1,'2025-06-05',$2) RETURNING date",[f.id,JSON.stringify([
  {productId:p1.id,qty:1,orderId:order.id,customer:'TTC',vehicle:'01 B 222 BB',dispatchNo:'X-1'},{productId:p2.id,qty:1,orderId:order.id,customer:'TTC',vehicle:'01 B 222 BB',dispatchNo:'X-2'}])]);
 const mix={date:'2025-06-05',name:'x.pdf',contentBase64:pdf,productId:p1.id,index:0,dispatchNo:'X-1'};
 const mw=await call(DP,'POST',mix);assert.equal(mw.status,409);assert.equal(mw.body.confirm,true);assert.match(mw.body.error,/X-2/);
 const mf=await call(DP,'POST',{...mix,force:true});assert.equal(mf.status,200,JSON.stringify(mf.body));assert.equal(mf.body.count,2);
 assert.equal((await one("SELECT shipments FROM days WHERE factory_id=$1 AND date='2025-06-05'",[f.id])).shipments[1].dispatchNo,'X-1');
 console.log('PASS: eski jo‘natmalar, PDF накладная, buyurtma soni, faktura bog‘liqligi, oy bo‘yicha hisob-kitob, boshlang‘ich qoldiq, oy qulfi');
} finally {if(server)await new Promise(r=>server.close(r));await getPool().end();await management.query('DROP SCHEMA '+schema+' CASCADE');await management.end();}
