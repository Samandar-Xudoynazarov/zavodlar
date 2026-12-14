// Bazadagi eski fayllarni (base64) diskka ko'chirish skripti va eski zaxiradan tiklash: hech narsa yo'qolmasligi
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import pg from 'pg';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
const run=promisify(execFile);
const source=process.env.DATABASE_URL||process.env.POSTGRES_URL;
if(!source)throw new Error('DATABASE_URL is required');
const schema='files_disk_test_'+crypto.randomBytes(8).toString('hex');
const management=new pg.Pool({connectionString:source,connectionTimeoutMillis:10000});
await management.query('CREATE SCHEMA '+schema);
const url=new URL(source);url.searchParams.set('options','-c search_path='+schema+',public');process.env.DATABASE_URL=url.toString();process.env.AUTH_SECRET=crypto.randomBytes(32).toString('hex');
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'files-disk-test-'));process.env.FILES_DIR=path.join(dir,'fayllar');
const {one,q,getPool,migrate}=await import('../src/db.js');
const store=await import('../src/file-store.js');
const script=f=>fileURLToPath(new URL('../scripts/'+f,import.meta.url));
try{
 await migrate();
 const f=await one("INSERT INTO factories(code,name) VALUES('a','A') RETURNING *");
 const pdfA=Buffer.from('%PDF-1.4\nA nakladnaya\n%%EOF').toString('base64'),pdfB=Buffer.from('%PDF-1.4\nB imzolangan\n%%EOF').toString('base64'),img=Buffer.from([137,80,78,71,13,10,26,10,1,2,3]).toString('base64');
 const disp=await one("INSERT INTO dispatch_documents(id,factory_id,number,date,name,content_base64,size_bytes,payload,created_by) VALUES(gen_random_uuid(),$1,'N1','2026-11-01','n.pdf',$2,30,'{}','{}') RETURNING id",[f.id,pdfA]);
 const tab=await one("INSERT INTO hr_timesheet_files(factory_id,month,title,name,size_bytes,content_base64,uploaded_by) VALUES($1,'2026-10','t','t.pdf',30,$2,'{}') RETURNING id",[f.id,pdfA]);
 const comp=await one("INSERT INTO hr_company_files(factory_id,category,title,name,mime,size_bytes,content_base64,uploaded_by) VALUES($1,'other','r','r.png','image/png',11,$2,'{}') RETURNING id",[f.id,img]);
 const emp=await one("INSERT INTO hr_employees(factory_id,code,name,hire_date) VALUES($1,'T1','Ali','2026-01-01') RETURNING id",[f.id]);
 let doc=null;
 if(emp)doc=await one("INSERT INTO hr_employment_docs(factory_id,employee_id,kind,number,date,effective_date,payload,created_by,signed_pdf) VALUES($1,$2,'contract','1','2026-11-01','2026-11-01','{}','{}',$3) RETURNING id",[f.id,emp.id,JSON.stringify({name:'s.pdf',contentBase64:pdfB,sizeBytes:20})]).catch(e=>{console.log('signed_pdf qatori qo‘shilmadi: '+e.message);return null;});
 assert.ok(doc,'signed_pdf test qatori');const env={...process.env};const opts={cwd:dir,env,windowsHide:true,timeout:120000};
 // 1) ko'rib chiqish rejimi hech narsani o'zgartirmaydi
 await run(process.execPath,[script('files-to-disk.js')],opts);
 assert.equal((await one('SELECT content_base64 FROM dispatch_documents WHERE id=$1',[disp.id])).contentBase64,pdfA);
 // 2) ko'chirish + siqish
 const out=(await run(process.execPath,[script('files-to-disk.js'),'--yes','--vacuum'],opts)).stdout;
 assert.match(out,/Xato: 0/);
 for(const [t,id,b64] of [['dispatch_documents',disp.id,pdfA],['hr_timesheet_files',tab.id,pdfA],['hr_company_files',comp.id,img]]){
  const v=(await one(`SELECT content_base64 FROM ${t} WHERE id=$1`,[id])).contentBase64;assert.ok(store.isRef(v),t);assert.equal((await store.readContent(v)).toString('base64'),b64,t);
 }
 if(doc){const v=(await one('SELECT signed_pdf FROM hr_employment_docs WHERE id=$1',[doc.id])).signedPdf;assert.ok(store.isRef(v.contentBase64));assert.equal(v.name,'s.pdf');assert.equal((await store.readContent(v.contentBase64)).toString('base64'),pdfB);}
 // 3) qayta ishga tushirish xavfsiz, tekshiruv hammasi joyida deydi
 assert.match((await run(process.execPath,[script('files-to-disk.js'),'--yes'],opts)).stdout,/Ko'chirildi: 0 ta/);
 assert.match((await run(process.execPath,[script('files-to-disk.js'),'--check'],opts)).stdout,/diskda yo'q: 0/);
 // 4) eski zaxira (fayllar base64 ichida) tiklanganda fayllar diskka tushadi
 const D={factories:[f]};
 const {BACKUP_TABLES}=await import('../src/backup-tables.js');
 for(const t of BACKUP_TABLES)if(t!=='factories')D[t]=(await q(`SELECT * FROM ${t}`)).rows;
 const legacy=JSON.parse(JSON.stringify(D));
 legacy.dispatch_documents[0].content_base64=pdfA;legacy.hr_company_files[0].content_base64=img;
 const otherPdf=Buffer.from('%PDF-1.4\nfaqat zaxirada\n%%EOF').toString('base64');legacy.hr_timesheet_files[0].content_base64=otherPdf;
 const file=path.join(dir,'zavod-backup-test.json');
 await fs.writeFile(file,JSON.stringify({app:'zavodlar',format:2,db:'postgres',createdAt:new Date().toISOString(),createdBy:'test',counts:{},data:legacy}));
 await run(process.execPath,[script('restore.js'),file,'--yes'],opts);
 const t2=(await one('SELECT content_base64 FROM hr_timesheet_files WHERE id=$1',[tab.id])).contentBase64;
 assert.ok(store.isRef(t2));assert.equal((await store.readContent(t2)).toString('base64'),otherPdf);
 // 5) yangi zaxira (havolalar) + files: fayllar o'chirilgan diskka ham tiklanadi
 const files=(await store.exportFiles(D)).files;
 await fs.rm(process.env.FILES_DIR,{recursive:true,force:true});
 await fs.writeFile(file,JSON.stringify({app:'zavodlar',format:2,db:'postgres',createdAt:new Date().toISOString(),createdBy:'test',counts:{},data:D,files}));
 await run(process.execPath,[script('restore.js'),file,'--yes'],opts);
 const d2=(await one('SELECT content_base64 FROM dispatch_documents WHERE id=$1',[disp.id])).contentBase64;
 assert.equal((await store.readContent(d2)).toString('base64'),pdfA);
 console.log('PASS: bazadagi fayllar diskka ko‘chirildi (tekshirib), qayta ishga tushirish xavfsiz, eski va yangi zaxiradan tiklash');
}finally{await getPool().end();await management.query('DROP SCHEMA '+schema+' CASCADE');await management.end();await fs.rm(dir,{recursive:true,force:true});}
