import { Router } from 'express';
import { one,rows,tx } from '../db.js';
import { isId,validDate,ValidationError,ConflictError } from '../valid.js';
import { money,number,text } from '../payroll.js';
import { FINANCE_ROLES,pdfContent,sendPdf,actor } from '../dispatch.js';
import { saveBase64 } from '../file-store.js';
import { itemsOf,orderView } from '../orders.js';
import { shippedByOrder } from './production.js';
import { audit } from '../audit.js';
import { writeRoles } from '../access.js';
import supplierSettlements from './supplier-settlements.js';
import contracts from './contracts.js';
import salesArchive from './sales-archive.js';
import logistics from './logistics.js';
import customers,{createReceipt,voidReceipt,receiptCols} from './finance-customers.js';
import acts from './finance-acts.js';
import periods from './finance-periods.js';
import cash from './finance-cash.js';
import profit from './finance-profit.js';
import prices from './finance-prices.js';
import { assertMonthOpen } from '../finance-period-lock.js';
import { validMonth } from '../valid.js';
const r=Router();
// Ko'rish va yuklab olish — hamma; o'zgartirish — admin, buxgalter va rahbar
r.use(writeRoles(FINANCE_ROLES,'Moliyada o‘zgartirishni faqat admin, buxgalter va rahbar qiladi'));
r.use((req,res,next)=>{res.set('Cache-Control','no-store');next();});
r.use('/supplier-settlements', supplierSettlements);
r.use('/contracts',contracts);
r.use('/archive',salesArchive);
r.use('/logistics',logistics);
r.use('/customers',customers);
r.use('/acts',acts);
r.use('/periods',periods);
r.use('/cash',cash);
r.use('/profit',profit);
r.use('/prices',prices);
const invoiceCols='id,order_id,number,date,due_date,items,net,vat,amount,note,name,size_bytes,created_at,voided_at,void_reason';
const scopedOrder=async(c,req)=>{
 if(!isId(req.params.id))throw new ValidationError('Buyurtma topilmadi');
 const o=await one('SELECT * FROM orders WHERE factory_id=$1 AND id=$2 FOR UPDATE',[req.factoryId,req.params.id],c);
 if(!o)throw new ValidationError('Buyurtma topilmadi');return o;
};
const mutate=fn=>async(req,res)=>{
 const result=await tx(async c=>{await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,9473))',[req.factoryId]);const o=await scopedOrder(c,req);return fn(c,req,o);});
 await audit(req,{action:'update',entity:'finance',entityId:req.params.id,label:'Buyurtma moliyasi',after:{id:result?.id||null,action:req.path}});
 res.json(result);
};
r.get('/orders',async(req,res)=>res.json(await tx(async c=>{
 await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
 const fid=[req.factoryId];
 const orders=await rows('SELECT * FROM orders WHERE factory_id=$1 ORDER BY no DESC',fid,c);
 const shipped=await shippedByOrder(req.factoryId,null,c);
 return {contracts:await rows("SELECT id,order_id,number,original_total,items,name FROM finance_contracts WHERE factory_id=$1 AND order_id IS NOT NULL",fid,c),orders:orders.map(o=>orderView(o,shipped)),progress:await rows('SELECT * FROM finance_order_progress WHERE factory_id=$1',fid,c),invoices:await rows('SELECT '+invoiceCols+' FROM finance_invoices WHERE factory_id=$1 ORDER BY date DESC,created_at DESC',fid,c),receipts:await rows('SELECT '+receiptCols+' FROM finance_receipts WHERE factory_id=$1 ORDER BY date DESC,created_at DESC',fid,c)};
})));
r.put('/orders/:id/status',mutate(async(c,req,o)=>{
 if(!['yangi','jarayonda','topshirildi','tayyor','bekor'].includes(req.body.status))throw new ValidationError('Holatni tanlang');
 return one('UPDATE orders SET status=$3,updated_at=now() WHERE factory_id=$1 AND id=$2 RETURNING id,status',[req.factoryId,o.id,req.body.status],c);
}));
r.put('/orders/:id/progress',mutate(async(c,req,o)=>{
 if(!Array.isArray(req.body.items)||req.body.items.length>100)throw new ValidationError('Mahsulotlar noto‘g‘ri');
 const shipped=orderView(o,await shippedByOrder(req.factoryId,[o.id],c));const seen=new Set();
 for(const it of req.body.items){const line=shipped.items.find(i=>i.productId===it.productId);if(!line||seen.has(it.productId))throw new ValidationError('Mahsulot topilmadi yoki takrorlangan');seen.add(it.productId);
 const qty=number(it.readyQty,'Tayyor soni',line.shipped,Math.max(line.qty,line.shipped));
 await c.query('INSERT INTO finance_order_progress(factory_id,order_id,product_id,ready_qty) VALUES($1,$2,$3,$4) ON CONFLICT(factory_id,order_id,product_id) DO UPDATE SET ready_qty=EXCLUDED.ready_qty,updated_at=now()',[req.factoryId,o.id,it.productId,qty]);}
 return {ok:true};
}));
r.post('/orders/:id/invoices',mutate(async(c,req,o)=>{
 const b=req.body;if(!isId(b.requestId))throw new ValidationError('So‘rov raqami noto‘g‘ri');
 const old=await one('SELECT '+invoiceCols+' FROM finance_invoices WHERE factory_id=$1 AND request_id=$2',[req.factoryId,b.requestId],c);if(old){if(old.orderId!==o.id)throw new ConflictError('So‘rov boshqa buyurtmaga tegishli');return old;}
 const no=text(b.number,80);if(!no||!validDate(b.date))throw new ValidationError('Faktura raqami va sanasi majburiy');
 const dueDate=b.dueDate||null;if(dueDate&&(!validDate(dueDate)||dueDate<b.date))throw new ValidationError('To‘lov muddati faktura sanasidan oldin bo‘lmasin');
 await assertMonthOpen(c,req.factoryId,b.date);
 if(!Array.isArray(b.items)||!b.items.length||b.items.length>100)throw new ValidationError('Faktura mahsulotlarini kiriting');
 const pdf=pdfContent(b.contentBase64);const view=orderView(o,await shippedByOrder(req.factoryId,[o.id],c));
 const invoices=await rows('SELECT items FROM finance_invoices WHERE factory_id=$1 AND order_id=$2 AND voided_at IS NULL',[req.factoryId,o.id],c);
 const seen=new Set(),items=[];
 for(const it of b.items){const line=view.items.find(l=>l.productId===it.productId);if(!line||seen.has(it.productId))throw new ValidationError('Faktura mahsuloti noto‘g‘ri');seen.add(it.productId);
 const qty=number(it.qty,'Soni',.001,1e9),price=number(it.price,'Narx',0,1e12),vatRate=number(it.vatRate??b.vatRate??0,'QQS stavkasi',0,100),inclusive=!!(it.priceIncludesVat??b.priceIncludesVat);
 if(!(price>0))throw new ValidationError('Sotuv narxi kiritilmagan. Faktura uchun har bir mahsulot narxini kiriting');
 const used=invoices.reduce((sum,x)=>sum+x.items.filter(i=>i.productId===it.productId).reduce((s,i)=>s+i.qty,0),0);
 if(qty+used>line.shipped+.00001)throw new ValidationError('Faktura soni jo‘natilgan, hali faktura qilinmagan sondan oshmasin');
 items.push({productId:it.productId,qty,price,...vatLine(qty,price,vatRate,inclusive)});}
 const amount=money(items.reduce((s,i)=>s+i.amount,0)),net=money(items.reduce((s,i)=>s+i.net,0)),vat=money(amount-net);if(amount<=0)throw new ValidationError('Faktura summasi noldan katta bo‘lsin');
 const doc=await one('INSERT INTO finance_invoices(factory_id,order_id,request_id,number,date,items,amount,net,vat,due_date,note,name,content_base64,size_bytes,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING '+invoiceCols,[req.factoryId,o.id,b.requestId,no,b.date,JSON.stringify(items),amount,net,vat,dueDate,text(b.note,1000),text(b.name,160)||'Faktura.pdf',await saveBase64(b.contentBase64),pdf.length,actor(req)],c);return doc;
}));
r.get('/invoices/:id/pdf',async(req,res)=>{
 if(!isId(req.params.id))throw new ValidationError('Faktura topilmadi');
 const file=await one('SELECT * FROM finance_invoices WHERE factory_id=$1 AND id=$2',[req.factoryId,req.params.id]);if(!file)return res.status(404).json({error:'Faktura topilmadi'});await sendPdf(res,file);
});
r.post('/orders/:id/receipts',mutate((c,req,o)=>createReceipt(c,req,req.body||{},o)));
r.post('/orders/:id/receipts/:entryId/void',mutate((c,req,o)=>voidReceipt(c,req,req.params.entryId,req.body?.reason,o.id)));
r.post('/orders/:id/invoices/:entryId/void',mutate(async(c,req,o)=>{
 if(!isId(req.params.entryId)||!text(req.body.reason,500))throw new ValidationError('Bekor qilish sababi majburiy');
 if(await one('SELECT id FROM finance_receipts WHERE factory_id=$1 AND invoice_id=$2 AND voided_at IS NULL',[req.factoryId,req.params.entryId],c))throw new ConflictError('Avval shu fakturaga bog‘langan to‘lovlarni bekor qiling');
 const inv=await one('SELECT id,date FROM finance_invoices WHERE factory_id=$1 AND order_id=$2 AND id=$3 AND voided_at IS NULL FOR UPDATE',[req.factoryId,o.id,req.params.entryId],c);
 if(!inv)throw new ConflictError('Yozuv topilmadi yoki bekor qilingan');
 await assertMonthOpen(c,req.factoryId,inv.date);
 return one('UPDATE finance_invoices SET voided_at=now(),void_reason=$3 WHERE factory_id=$1 AND id=$2 RETURNING id',[req.factoryId,inv.id,text(req.body.reason,500)],c);
}));
// Oylik: ish beruvchi to'laydigan ijtimoiy soliq foizi (faqat ko'rsatish uchun, sof maosh o'zgarmaydi)
r.put('/payroll/:month/social-tax',async(req,res)=>{
 if(!validMonth(req.params.month))throw new ValidationError('Oy formati YYYY-MM');
 const rate=number(req.body?.rate,'Ijtimoiy soliq foizi',0,100);
 const m=await one("UPDATE hr_months SET social_tax_rate=$3 WHERE factory_id=$1 AND month=$2 AND status<>'closed' RETURNING month,social_tax_rate",[req.factoryId,req.params.month,rate]);
 if(!m)throw new ConflictError('Oy topilmadi yoki yopilgan');
 await audit(req,{action:'update',entity:'finance',entityId:m.month,label:'Ijtimoiy soliq foizi · '+m.month,changes:[{p:'socialTaxRate',a:null,b:rate}]});
 res.json(m);
});
/** QQS: narx QQSsiz (inclusive=false) yoki QQS bilan (inclusive=true) */
export function vatLine(qty,price,vatRate,inclusive=false){
 if(inclusive){const amount=money(qty*price),vat=money(amount*vatRate/(100+vatRate));return {vatRate,priceIncludesVat:true,net:money(amount-vat),vat,amount};}
 const net=money(qty*price),vat=money(net*vatRate/100);return {vatRate,priceIncludesVat:false,net,vat,amount:money(net+vat)};
}
export default r;
