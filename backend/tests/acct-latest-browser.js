// Material hisoboti: saqlanmagan oy narxni oxirgi kalkulyatsiyadan oladi, saqlangan hisobot o'zgarmaydi.
// Vaqtinchalik schema va lokal server; jonli API'ga so'rov ketmaydi.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const require=createRequire(import.meta.url);
const {chromium}=require(path.join(process.env.USERPROFILE||'C:/Users/SAMANDAR','.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'));
const source=process.env.DATABASE_URL||process.env.POSTGRES_URL,schema='acct_ui_'+crypto.randomBytes(8).toString('hex');
const management=new pg.Pool({connectionString:source});await management.query('CREATE SCHEMA '+schema);
const url=new URL(source);url.searchParams.set('options','-c search_path='+schema+',public');process.env.DATABASE_URL=url.toString();process.env.AUTH_SECRET=crypto.randomBytes(32).toString('hex');process.env.CORS_ORIGIN='*';
const {one,q,migrate,getPool}=await import('../src/db.js');
const {issueToken,hashPassword}=await import('../src/auth.js');
const {currentMonth,prevMonth}=await import('../src/price-history.js');
const {default:app}=await import('../src/app.js');let server,web,browser;
try {
 await migrate();const now=currentMonth(),prev=prevMonth(now);
 const f=await one("INSERT INTO factories(code,name) VALUES('acct-ui','Acct UI') RETURNING *");
 const u=await one("INSERT INTO users(username,role,factory_id,password_hash) VALUES('acct-ui','admin',$1,$2) RETURNING *",[f.id,await hashPassword('Demo123!')]);
 server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const backend='http://127.0.0.1:'+server.address().port,token=issueToken(u);
 const call=async(p,method='GET',body)=>{const r=await fetch(backend+'/api'+p,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body&&JSON.stringify(body)});assert.ok(r.ok,p+' '+r.status);return r.json();};
 const mat=await call('/materials','POST',{name:'Sement',unit:'t',group:'xomashyo',price:100});
 const p=await one("INSERT INTO products(factory_id,code,name,norms,calc) VALUES($1,'Л 13-11','Lotok',$2,$3) RETURNING *",[f.id,JSON.stringify([{materialId:mat.id,norm:1}]),JSON.stringify({items:[{materialId:mat.id,norm:1}],prodRows:[],otherRows:[],margin:0,vat:0})]);
 await call('/materials/'+mat.id,'PUT',{price:200});
 for(const m of [prev,now])await call('/days/'+m+'-01','PUT',{production:[{productId:p.id,plan:2,fact:2}]});
 // tarixga yozilmasdan o'zgargan narx (zaxiradan tiklash, import) — oxirgi kalkulyatsiyada 300
 await q('UPDATE materials SET price=300 WHERE id=$1',[mat.id]);
 web=spawn(process.execPath,[path.join(root,'frontend/node_modules/next/dist/bin/next'),'dev','-p','3107','-H','127.0.0.1'],{cwd:path.join(root,'frontend'),windowsHide:true,stdio:['ignore','pipe','pipe']});let out='';web.stdout.on('data',d=>out+=d);web.stderr.on('data',d=>out+=d);
 for(let i=0;;i++){if(web.exitCode!==null||i>240)throw new Error(out);try{if((await fetch('http://127.0.0.1:3107')).ok)break;}catch{}await new Promise(r=>setTimeout(r,500));}
 browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 const context=await browser.newContext({viewport:{width:1366,height:900}});const errors=[];
 await context.addInitScript(([t,m])=>{localStorage.setItem('pto.token',t);localStorage.setItem('pto.lang','uz');localStorage.setItem('pto.tab',JSON.stringify('acct'));if(!localStorage.getItem('pto.acct.month'))localStorage.setItem('pto.acct.month',JSON.stringify(m));},[token,now]);
 await context.route('**/api/**',async route=>{const x=new URL(route.request().url());await route.fulfill({response:await route.fetch({url:backend+x.pathname+x.search})});});
 const page=await context.newPage();page.setDefaultTimeout(60000);page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 const cost=page.getByLabel('1 dona material xarajati',{exact:true}),banner=page.locator('.ph-seal b');
 const see=async(value,text)=>{await cost.first().waitFor();assert.equal(await cost.first().inputValue(),value);assert.match(await banner.innerText(),text);};
 await page.goto('http://127.0.0.1:3107');await see('300',/oxirgi kalkulyatsiyadan/);
 await page.screenshot({path:process.env.ACCT_SHOT||path.join(root,'tmp/acct-latest.png')});
 // boshqa foydalanuvchi narxni o'zgartirdi: oyni qayta tanlaganda ham yangi narx
 await call('/materials/'+mat.id,'PUT',{price:400});
 await page.getByLabel('Oy',{exact:true}).fill(prev);await see('400',/oxirgi kalkulyatsiyadan/);
 await page.getByLabel('Oy',{exact:true}).fill(now);await see('400',/oxirgi kalkulyatsiyadan/);
 // saqlangach narx o'zgarsa ham hisobot o'zgarmaydi
 await page.getByRole('button',{name:'Saqlash',exact:true}).click();await page.locator('.acct-ver li').first().waitFor();
 assert.match(await page.locator('.acct-ver').innerText(),/oxirgi kalkulyatsiya/);
 await call('/materials/'+mat.id,'PUT',{price:500});await page.reload();await see('400',/oxirgi kalkulyatsiyadan/);
 // oldin oy narxi (tarix) bilan saqlangan hisobot — avvalgidek
 await call('/acct-reports/'+prev,'PUT',{date:now+'-01',rows:[{productId:p.id,name:'Lotok',qty:2,m3:0,unitCost:123,unitPrice:0}],priceSource:'history'});
 await page.getByLabel('Oy',{exact:true}).fill(prev);await see('123',/narx tarixidan/);
 assert.deepEqual(errors,[]);
 console.log('PASS: saqlanmagan oy — oxirgi kalkulyatsiya, saqlangan hisobot narxi o‘zgarmaydi');
} finally {await browser?.close();if(web&&web.exitCode===null){web.kill();await new Promise(r=>web.once('exit',r));}if(server)await new Promise(r=>server.close(r));await getPool().end();await management.query('DROP SCHEMA '+schema+' CASCADE');await management.end();}
