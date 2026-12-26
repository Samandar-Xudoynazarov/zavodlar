// Soxta terminal (Digest kirish, sahifalab javob) → face-id/agent.mjs → haqiqiy API → vaqtinchalik sxema
import assert from 'node:assert/strict';import crypto from 'node:crypto';import http from 'node:http';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {spawn} from 'node:child_process';import {fileURLToPath} from 'node:url';import pg from 'pg';
const source=process.env.DATABASE_URL||process.env.POSTGRES_URL;if(!source)throw new Error('DATABASE_URL required');
const schema=`face_${crypto.randomBytes(8).toString('hex')}`,management=new pg.Pool({connectionString:source});
await management.query(`CREATE SCHEMA ${schema}`);
const url=new URL(source);url.searchParams.set('options',`-c search_path=${schema},public`);
const token=crypto.randomBytes(32).toString('hex');
process.env.DATABASE_URL=url.toString();process.env.AUTH_SECRET=crypto.randomBytes(32).toString('hex');process.env.FACE_ID_TOKEN=token;
const {one,q,migrate,getPool}=await import('../src/db.js');const {issueToken,hashPassword}=await import('../src/auth.js');const {default:app,BACKUP_TABLES}=await import('../src/app.js');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'face-')),md5=s=>crypto.createHash('md5').update(s).digest('hex');
const listen=s=>new Promise(r=>s.listen(0,'127.0.0.1',()=>r(`http://127.0.0.1:${s.address().port}`)));
let server,terminal,logins=0,refuse=0;
const {dayState,workedHours}=await import('../src/face-timesheet.js');
const at=(d,t)=>`${d}T${t}+05:00`,now=new Date(Date.now()+5*3600e3).toISOString().slice(0,10),day=new Date(Date.now()-24*3600e3+5*3600e3).toISOString().slice(0,10);
const names={7:'',12:'Самандар Алижон ўғли Худойназаров',55:'Бир Хил'};const log=[];let serial=100;const add=(time,no,minor=75)=>log.push({major:5,minor,time,serialNo:++serial,...(no?{employeeNoString:no,name:names[no]}:{}),attendanceStatus:'undefined'});
add(at(day,'00:10:00'),'7');add(at(day,'08:00:00'),'12');add(at(day,'08:01:00'),'');add(at(day,'08:02:00'),'12',76);
for(let i=0;i<22;i++)add(at(day,`09:${String(i).padStart(2,'0')}:00`),'55');
add(at(day,'19:50:00'),'12');
try{
 await migrate();assert.ok(BACKUP_TABLES.includes('hr_face_events')&&BACKUP_TABLES.includes('hr_face_links'));
 const f=await one("INSERT INTO factories(code,name) VALUES('face-test','Face') RETURNING *"),other=await one("INSERT INTO factories(code,name) VALUES('face-other','Other') RETURNING *");
 const admin=await one("INSERT INTO users(username,role,password_hash) VALUES('hqa','admin',$1) RETURNING *",[await hashPassword('Test123!')]);
 for(const [code,name] of [['007','Yetti'],['12','Begona'],['8','Худойназаров Самандар Алижон ўғли'],['55','Хил Бир'],['56','Бир Хил']])await q('INSERT INTO hr_employees(factory_id,code,name,hire_date) VALUES($1,$2,$3,$4)',[f.id,code,name,'2026-01-01']);
 server=http.createServer(app);const base=await listen(server);
 terminal=http.createServer((req,res)=>{let body='';req.on('data',d=>body+=d).on('end',()=>{
  const a=req.headers.authorization||'',g=k=>new RegExp(`${k}="?([^",]+)`).exec(a)?.[1];
  const want=a&&md5(`${md5('admin:DS-test:right')}:n1:${g('nc')}:${g('cnonce')}:auth:${md5('POST:'+req.url)}`);
  if(a)logins++;
  if(!a||g('response')!==want||refuse-->0){res.writeHead(401,{'WWW-Authenticate':'Digest qop="auth", realm="DS-test", nonce="n1", stale="false", opaque="", domain="::"'});return res.end();}
  const c=JSON.parse(body).AcsEventCond,all=log.filter(e=>Date.parse(e.time)>=Date.parse(c.startTime)&&Date.parse(e.time)<=Date.parse(c.endTime)),list=all.slice(c.searchResultPosition,c.searchResultPosition+c.maxResults);
  res.end(JSON.stringify({AcsEvent:{searchID:c.searchID,responseStatusStrg:!list.length?'NO MATCH':c.searchResultPosition+list.length<all.length?'MORE':'OK',numOfMatches:list.length,totalMatches:all.length,...(list.length?{InfoList:list}:{})}}));
 });});
 const device=await listen(terminal),state=path.join(dir,'holat.json');
 const run=(extra={})=>new Promise(r=>{const p=spawn(process.execPath,[fileURLToPath(new URL('../../face-id/agent.mjs',import.meta.url)),'--once'],{env:{...process.env,FACE_DEVICE_URL:device,FACE_DEVICE_USER:'admin',FACE_DEVICE_PASSWORD:'right',FACE_DEVICE_NAME:'test',ZAVODLAR_URL:base,FACE_ID_TOKEN:token,FACE_FACTORY_CODE:'face-test',FACE_START_DATE:day,FACE_STATE_FILE:state,...extra}});let out='';p.stdout.on('data',d=>out+=d);p.stderr.on('data',d=>out+=d);p.on('close',code=>r({code,out}));});
 const count=async()=>+(await one('SELECT count(*) AS n FROM hr_face_events')).n;
 const bad=await run({FACE_DEVICE_PASSWORD:'wrong'});assert.equal(bad.code,2,bad.out);assert.equal(logins,1,'wrong password must be tried once');assert.ok(!bad.out.includes('wrong'));
 const down=await run({ZAVODLAR_URL:'http://127.0.0.1:1'});assert.equal(down.code,1);assert.ok(!fs.existsSync(state),'state must not advance when the server is unreachable');
 const denied=await run({FACE_ID_TOKEN:'x'.repeat(40)});assert.equal(denied.code,1);assert.match(denied.out,/403/);
 const first=await run();assert.equal(first.code,0,first.out);assert.equal(await count(),25);
 fs.writeFileSync(state,JSON.stringify({through:at(day,'09:30:00')}));add(new Date(Date.now()-60e3).toISOString().slice(0,19)+'Z','12');
 const second=await run();assert.equal(second.code,0,second.out);assert.equal(await count(),26,'overlap must not duplicate');
 // Doimiy rejim: bir martalik rad etishdan keyin o'zi tiklanadi, ketma-ket uch raddan keyin to'xtaydi
 const loop=(n,done)=>new Promise(r=>{refuse=n;logins=0;const p=spawn(process.execPath,[fileURLToPath(new URL('../../face-id/agent.mjs',import.meta.url))],{env:{...process.env,FACE_DEVICE_URL:device,FACE_DEVICE_USER:'admin',FACE_DEVICE_PASSWORD:'right',FACE_DEVICE_NAME:'test',ZAVODLAR_URL:base,FACE_ID_TOKEN:token,FACE_FACTORY_CODE:'face-test',FACE_STATE_FILE:state,FACE_LOGIN_WAITS:'0.2,0.2'}});let out='';const seen=d=>{out+=d;if(done&&out.includes(done))p.kill();},t=setTimeout(()=>p.kill(),15000);p.stdout.on('data',seen);p.stderr.on('data',seen);p.on('close',code=>{clearTimeout(t);refuse=0;r({code,out});});});
 const healed=await loop(1,'aloqa tiklandi');assert.match(healed.out,/aloqa tiklandi/,'one refused login must not stop the reader for good');
 const locked=await loop(99);assert.equal(locked.code,2,locked.out);assert.equal(logins,3,'must stop after three refusals in a row');
 // Soat qoidalari
 const D=(a,b,date='2026-12-10')=>({first:new Date(at(date,a)),last:new Date(at(date,b))}),hrs=(a,b,dep)=>workedHours(D(a,b).first,D(a,b).last,dep);
 assert.equal(hrs('08:00:00','17:00:00'),8);assert.equal(hrs('08:07:00','17:04:00'),8);assert.equal(hrs('08:00:00','12:00:00'),4);assert.equal(hrs('08:00:00','12:00:00','Ишлаб чиқариш бўлими'),3.5);assert.equal(hrs('08:00:00','12:30:00','Ishlab chiqarish'),3.5);assert.equal(hrs('08:00:00','17:00:00','Ишлаб чиқариш бўлими'),8);assert.equal(hrs('12:30:00','17:00:00','Ишлаб чиқариш бўлими'),4.5);assert.equal(hrs('12:30:00','17:00:00','Бошқарув'),4);assert.equal(hrs('13:00:00','20:00:00'),7,'no lunch when it was not worked through');assert.equal(hrs('08:00:00','19:00:00'),10);
 assert.equal(dayState(D('08:00:00','17:00:00')),'ok');assert.equal(dayState(D('08:00:00','08:00:05')),'one');
 const eve={...D('20:00:00','20:00:00','2026-12-09'),state:'one'};assert.equal(dayState(D('08:00:00','20:00:00'),eve),'night','night shift is not an 11 hour day');assert.equal(dayState(D('08:00:00','20:00:00'),{...eve,state:'night'}),'night');assert.equal(dayState(D('08:00:00','17:00:00'),{...D('08:00:00','08:00:00','2026-12-09'),state:'one'}),'ok');
 const get=async(p,h={})=>{const r=await fetch(base+'/api'+p,{headers:{Authorization:'Bearer '+issueToken(admin),'X-Factory':f.id,...h}});return{status:r.status,body:await r.json()};};
 const view=async()=>(await get('/hr/face-events?date='+day)).body.people,by=(l,n)=>l.find(p=>p.personNo===n);
 let d=await view();assert.equal(d.length,3);assert.equal(by(d,'7').name,'Yetti');assert.equal(by(d,'7').status,'one');assert.equal(by(d,'12').passes,2);assert.equal(by(d,'12').name,'Худойназаров Самандар Алижон ўғли','name wins over an unrelated equal number');assert.equal(by(d,'12').status,'waiting');assert.equal(by(d,'55').status,'unknown','ambiguous name must not be guessed');
 // Kelganda ketma-ket ikki marta tanilgan odamning ketgan vaqti bo'sh turadi
 assert.equal(by(d,'7').lastAt,null);await fetch(base+'/api/face-events',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({factory:'face-test',device:'test',events:[{serialNo:890,time:at(day,'00:10:20'),personNo:'7',personName:names[7],method:75}]})});
 d=await view();assert.equal(by(d,'7').passes,2);assert.equal(by(d,'7').lastAt,null,'a repeated scan is not a departure');assert.equal(by(d,'7').status,'one');assert.ok(by(d,'12').lastAt);
 // Tabel: oy ochilgach to'ladi, qo'lda o'zgartirilganiga tegilmaydi
 const month=day.slice(0,7),n=String(+day.slice(8)),emp=by(d,'12').employeeId,yetti=by(d,'7').employeeId;
 const cell=async(id=emp)=>(await one('SELECT attendance FROM hr_months WHERE factory_id=$1 AND month=$2',[f.id,month])).attendance[id]?.[n];
 const push=(time,no,serialNo)=>fetch(base+'/api/face-events',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({factory:'face-test',device:'test',events:[{serialNo,time:at(day,time),personNo:no,personName:names[no],method:75}]})}).then(r=>r.json());
 await q('INSERT INTO hr_months(factory_id,month,norm_hours) VALUES($1,$2,168)',[f.id,month]);
 assert.equal((await push('12:00:00','12',900)).filled,1);assert.deepEqual(await cell(),{status:'work',hours:11,shift:'day'});assert.equal(await cell(yetti),undefined,'single pass is left for HR');
 assert.equal(by(await view(),'12').status,'filled');
 assert.equal((await push('07:00:00','12',901)).filled,1);assert.equal((await cell()).hours,12,'late record updates its own value');
 await q("UPDATE hr_months SET attendance=jsonb_set(attendance,$2,'{\"status\":\"work\",\"hours\":8,\"shift\":\"day\"}') WHERE factory_id=$1",[f.id,[emp,n]]);
 assert.equal((await push('06:55:00','12',902)).filled,0);assert.equal((await cell()).hours,8,'manual value is kept');assert.equal(by(await view(),'12').status,'manual');
 await q("UPDATE hr_months SET status='approved' WHERE factory_id=$1",[f.id]);assert.equal((await push('09:55:00','7',903)).filled,0,'approved month is frozen');
 assert.equal((await get('/hr/face-events?date='+day,{'X-Factory':other.id})).body.people.length,0);assert.equal((await get('/hr/face-events?date=x')).status,400);
 const post=(b,t=token)=>fetch(base+'/api/face-events',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+t},body:JSON.stringify(b)}).then(r=>r.status);
 const e={serialNo:1,time:at(now,'08:00:00'),personNo:'1',method:75};
 assert.equal(await post({factory:'face-test',device:'t',events:[{...e,time:now+'T08:00:00'}]}),400);assert.equal(await post({factory:'yoq',device:'t',events:[e]}),400);assert.equal(await post({factory:'face-test',device:'t',events:[e]},issueToken(admin)),403);
 // Excel'dan qo'shish: tekshiruv yozmaydi, qayta yuklash takrorlamaydi, ketgan vaqti keyin qo'shiladi
 await q("UPDATE hr_months SET status='draft'");
 const send=async(rows,commit,user=admin)=>{const r=await fetch(base+'/api/hr/face-events/import',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+issueToken(user),'X-Factory':f.id},body:JSON.stringify({rows,commit})});return{status:r.status,body:await r.json()};};
 await q("INSERT INTO hr_employees(factory_id,code,name,hire_date) VALUES($1,'90','Karimov Ali Vali o‘g‘li','2026-01-01')",[f.id]);
 const came={personNo:'9647508693',name:"Ali Vali o'g'li Karimov",inAt:day+' 08:00',outAt:''},stranger={personNo:'77',name:'Notanish Odam',inAt:day+' 08:05',outAt:''},before=await count();
 let x=await send([came,stranger],false);assert.equal(x.status,200,JSON.stringify(x.body));assert.deepEqual(x.body,{from:day,to:day,people:2,unknown:['Notanish Odam'],added:2,existing:0});assert.equal(await count(),before,'preview must not write');
 x=await send([came,stranger],true);assert.equal(x.body.added,2);x=await send([came,stranger],true);assert.equal(x.body.added,0);assert.equal(x.body.existing,2);assert.equal(await count(),before+2);
 x=await send([{...came,outAt:day+' 17:00'}],true);assert.equal(x.body.added,1);assert.equal(x.body.filled,1);const ali=by(await view(),'9647508693');assert.equal(ali.hours,8);assert.equal(ali.status,'filled');
 assert.equal((await send([{personNo:'12',name:names[12],inAt:day+' 08:00',outAt:''}],false)).body.added,0,'terminal already has this pass');
 assert.equal((await send([{...came,inAt:day+' 25:00'}],false)).status,400);assert.equal((await send([{...came,inAt:''}],false)).status,400);
 const hr=await one("INSERT INTO users(username,role,password_hash) VALUES('kadr','kadrlar',$1) RETURNING *",[await hashPassword('Test123!')]),viewer=await one("INSERT INTO users(username,role,password_hash) VALUES('ombor','omborchi',$1) RETURNING *",[await hashPassword('Test123!')]);
 assert.equal((await send([came],false,hr)).status,200);assert.equal((await send([came],false,viewer)).status,403);
 // Ismi mos kelmagan odamni raqami bo'yicha bog'lash
 const {suggestEmployee}=await import('../src/face-names.js');const E=(...n)=>n.map(name=>({name}));
 assert.equal(suggestEmployee('Самандар Алижон ўғли Худойназаров',E("Xudoynazarov Samandar Alijon o'g'li",'Aliyev Olim'))?.name,"Xudoynazarov Samandar Alijon o'g'li");
 assert.equal(suggestEmployee('Karim Maxmadxujayevich Radjabov',E('Ражабов Карим Махмадхўжаевич','Ражабов Салим Махмадхўжаевич'))?.name,'Ражабов Карим Махмадхўжаевич');
 assert.equal(suggestEmployee('Karim Maxmadxujayevich Radjabov',E('Ражабов Салим Махмадхўжаевич')),null,'a brother is not suggested');
 const mk=(code,name)=>one("INSERT INTO hr_employees(factory_id,code,name,hire_date) VALUES($1,$2,$3,'2026-01-01') RETURNING id",[f.id,code,name]),wrong=await mk('91','Boshqa Odam'),right=await mk('92','Ражабов Шерзод');
 const link=async(links,user=admin)=>{const r=await fetch(base+'/api/hr/face-links',{method:'PUT',headers:{'Content-Type':'application/json',Authorization:'Bearer '+issueToken(user),'X-Factory':f.id},body:JSON.stringify({links})});return{status:r.status,body:await r.json()};};
 await send([{personNo:'500',name:'Sherzod Radjabov',inAt:day+' 08:00',outAt:day+' 17:00'}],true);
 let l=(await get('/hr/face-links')).body;assert.equal(l.unknown.find(p=>p.personNo==='500').suggestedId,right.id);assert.equal(l.unknown.find(p=>p.personNo==='77').suggestedId,null);
 assert.equal((await link([{personNo:'500',employeeId:wrong.id}])).body.filled,1);assert.equal((await cell(wrong.id)).hours,8,'earlier passes count after linking');assert.equal(by(await view(),'500').name,'Boshqa Odam');
 assert.equal((await link([{personNo:'500',employeeId:right.id}])).body.filled,1);assert.equal(await cell(wrong.id),undefined,'hours leave the wrong employee');assert.equal((await cell(right.id)).hours,8);
 l=(await get('/hr/face-links')).body;assert.deepEqual(l.links,[{personNo:'500',name:'Sherzod Radjabov',employeeId:right.id}]);assert.ok(!l.unknown.some(p=>p.personNo==='500'));
 assert.deepEqual((await send([{personNo:'500',name:'Butunlay Boshqacha',inAt:day+' 08:00',outAt:''}],false)).body.unknown,[],'number wins over name');
 await link([{personNo:'500',employeeId:null}]);assert.equal(await cell(right.id),undefined);
 assert.equal((await link([{personNo:'500',employeeId:f.id}])).status,400);assert.equal((await link([{personNo:'yoq',employeeId:right.id}])).status,400);assert.equal((await link([{personNo:'500',employeeId:right.id}],viewer)).status,403);assert.equal((await link([])).status,400);
 // Davomat rejimlari
 const from8=(a,b,dep)=>workedHours(D(a,b).first,D(a,b).last,dep,'08:00');assert.equal(from8('07:30:00','17:00:00'),8);assert.equal(from8('08:30:00','17:00:00'),7.5);assert.equal(from8('07:30:00','19:00:00'),10);assert.equal(from8('06:00:00','07:30:00'),0);
 const back=n=>new Date(Date.parse(day)-n*864e5).toISOString().slice(0,10),two=back(1),three=back(2);
 const mode=async(id,m,user=admin,workStart)=>{const r=await fetch(base+'/api/hr/attendance-modes',{method:'PUT',headers:{'Content-Type':'application/json',Authorization:'Bearer '+issueToken(user),'X-Factory':f.id},body:JSON.stringify({changes:[{employeeId:id,mode:m,workStart}]})});return r.status;};
 for(const m of new Set([two,three].map(d=>d.slice(0,7))))await q('INSERT INTO hr_months(factory_id,month,norm_hours) VALUES($1,$2,168) ON CONFLICT DO NOTHING',[f.id,m]);
 const on=async(id,d)=>(await one('SELECT attendance FROM hr_months WHERE factory_id=$1 AND month=$2',[f.id,d.slice(0,7)])).attendance[id]?.[String(+d.slice(8))];
 const boss=await mk('93','Rahbar Bir'),driver=await mk('94','Haydovchi Ikki');
 await send([{personNo:'601',name:'Rahbar Bir',inAt:day+' 09:10',outAt:''}],true);
 assert.equal(await on(boss.id,day),undefined);assert.equal(await mode(boss.id,'single'),200);assert.deepEqual(await on(boss.id,day),{status:'work',hours:8,shift:'day'});
 assert.equal(await mode(boss.id,'hours'),200);assert.equal(await on(boss.id,day),undefined,'going back removes the automatic day');
 // Haydovchi: 14:00 keldi, 02:00 ketdi, shu kuni 13:00 yana keldi, 23:00 ketdi; keyingi kuni 02:00 keldi, 11:00 ketdi
 await send([{personNo:'602',name:'Haydovchi Ikki',inAt:three+' 14:00',outAt:two+' 02:00'},{personNo:'602',name:'Haydovchi Ikki',inAt:two+' 13:00',outAt:two+' 23:00'},{personNo:'602',name:'Haydovchi Ikki',inAt:day+' 02:00',outAt:day+' 11:00'}],true);
 assert.equal(await on(driver.id,two),undefined,'without the mode a night return is left for HR');
 assert.equal(await mode(driver.id,'free'),200);assert.equal((await on(driver.id,three)).hours,12);assert.equal((await on(driver.id,two)).hours,10);assert.equal((await on(driver.id,day)).hours,9);
 const seen=(await get('/hr/face-events?date='+three)).body.people.find(p=>p.personNo==='602');assert.equal(seen.lastAt.slice(0,13),new Date(at(two,'02:00:00')).toISOString().slice(0,13));assert.equal(seen.status,'filled');
 const ali2=ali.employeeId;assert.equal((await on(ali2,day)).hours,8);assert.equal(await mode(ali2,'hours',admin,'09:00'),200);assert.equal((await on(ali2,day)).hours,7,'early arrival counts from the start of work');assert.equal(await mode(ali2,'hours',admin,'9'),400);
 assert.equal(await mode(ali2,'free'),200);assert.equal((await on(ali2,day)).hours,8);assert.equal((await one('SELECT work_start FROM hr_employees WHERE id=$1',[ali2])).workStart,'09:00');
 assert.equal(await mode(driver.id,'boshqa'),400);assert.equal(await mode(driver.id,'single',viewer),403);
 const master=await one("INSERT INTO users(username,role,password_hash) VALUES('usta1','usta',$1) RETURNING *",[await hashPassword('Test123!')]),head=await one("INSERT INTO users(username,role,password_hash) VALUES('rahbar1','rahbar',$1) RETURNING *",[await hashPassword('Test123!')]);
 assert.equal(await mode(driver.id,'single',master),403);assert.equal(await mode(driver.id,'single',head),403,'only HR and admin decide the mode');assert.equal(await mode(driver.id,'free',hr),200);
 assert.equal(await mode(f.id,'free'),400);
 process.env.FACE_ID_TOKEN='';assert.equal(await post({factory:'face-test',device:'t',events:[]},''),403,'unset token must keep the endpoint closed');
 console.log('PASS Face ID: digest login, one attempt on wrong password, paging, retry without loss, no duplicates, employee matching, factory isolation, token checks, hours, night shifts, timesheet fill without overwriting');
}finally{if(terminal)await new Promise(r=>terminal.close(r));if(server)await new Promise(r=>server.close(r));await getPool().end();await management.query('DROP SCHEMA '+schema+' CASCADE');await management.end();fs.rmSync(dir,{recursive:true,force:true});}
