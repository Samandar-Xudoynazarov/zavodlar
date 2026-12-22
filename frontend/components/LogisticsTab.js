"use client";
// Logistika: shartnoma bo'yicha jo'natmalar (kunlik hisobot + eski jo'natmalar), reys yo'l haqi, накладная PDF,
// boshqa zavoddan kelgan mahsulot (Приход). «Накладная_Логистика.xlsx» dan import va xuddi shu shaklda Excel.
import { show } from '@/lib/i18n';
import { matches } from '@/lib/script';
import { useCallback,useEffect,useMemo,useRef,useState } from 'react';
import { api } from '@/lib/api';
import { fmt,fmtN,fmtDate,today } from '@/lib/calc';
import { openPdf } from '@/lib/finance-files';
import { attachDayPdf,attachLegacyPdf,pdfMsg } from '@/lib/dispatch-attach';
import { newWorkbook,deliver } from '@/lib/excel';
import { readLogistics,buildLogistics,contractTitle } from '@/lib/logistics-excel';

const costText=c=>c?.own?'O‘z mashinasi':c?.amount!=null?fmt(c.amount):'';
function groupTrips(rows){const list=[],map=new Map();for(const r of rows){let t=map.get(r.tripKey);if(!t){t={key:r.tripKey,rows:[],first:r};map.set(r.tripKey,t);list.push(t);}t.rows.push(r);}return list;}
// Приход: bir reys (sana + накладная/mashina) summasi bir marta hisoblanadi
const incomingCost=list=>{const seen=new Set();let s=0;for(const x of list){const k=x.date+'|'+(x.dispatchNo||x.vehicle);if(seen.has(k))continue;seen.add(k);s+=x.amount||0;}return s;};
const tripCost=trips=>trips.reduce((s,t)=>s+(t.first.cost?.amount||0),0);

export default function LogisticsTab({notify}) {
 const [data,setData]=useState(null),[error,setError]=useState(''),[q,setQ]=useState(''),[open,setOpen]=useState(()=>new Set()),[busy,setBusy]=useState(false);
 const [importRows,setImportRows]=useState(null),[inForm,setInForm]=useState(null);
 const fileRef=useRef(null);
 const load=useCallback(()=>api('/finance/logistics').then(d=>{setData(d);setError('');}).catch(e=>setError(e.message)),[]);
 useEffect(()=>{load();},[load]);
 const s=q.trim().toLowerCase();
 const orders=useMemo(()=>{
  const list=[...(data?.orders||[])].map(o=>({...o,title:contractTitle(o)}));
  if(data?.unlinked?.length)list.push({id:'',no:'',title:'Buyurtmaga bog‘lanmagan',customer:'',rows:data.unlinked});
  return list.map(o=>{const rows=!s||matches(o.title+' '+(o.customer||''),s)?o.rows:o.rows.filter(r=>matches([r.code,r.place,r.dispatchNo,r.vehicle,fmtDate(r.date)].join(' '),s));return {...o,rows,trips:groupTrips(rows)};}).filter(o=>o.rows.length);
 },[data,s]);
 const totals=useMemo(()=>{let trips=0,sum=0,noPdf=0;for(const o of orders){trips+=o.trips.length;sum+=tripCost(o.trips);noPdf+=o.rows.filter(r=>!r.pdf).length;}return {trips,sum,noPdf};},[orders]);
 // Приход qatori = boshqa zavod mijozga o'zidan jo'natgan yuk; unga bog'langan bizning «Prixod» накладнаямиз (ours).
 // Приход yozilmagan prixod накладнаялар ham shu jadvalda, sana bo'yicha
 const inRows=useMemo(()=>[...(data?.incoming||[]).map(x=>({...x,kind:'in'})),...(data?.resaleUnmatched||[]).map(x=>({...x,kind:'out'}))].sort((a,b)=>a.date.localeCompare(b.date)),[data]);
 const noOurs=(data?.incoming||[]).filter(x=>!x.ours).length;
 const ourNo=o=><>{o.dispatchNo?'№'+o.dispatchNo:'raqamsiz'}{o.pdf&&<> {pdfLink(o)}</>}</>;
 const ourOrder=o=>o.order?<>{o.place||show(o.order.customer)}<span className="muted"> · {o.order.contractNo?'Shartnoma '+o.order.contractNo:'№'+o.order.no}</span></>:(o.place||'—');
 const prodCode=useMemo(()=>new Map((data?.products||[]).map(p=>[p.id,p.code])),[data]);
 const toggle=k=>setOpen(x=>{const n=new Set(x);n.has(k)?n.delete(k):n.add(k);return n;});

 async function exportExcel(){
  setBusy(true);try{const fresh=await api('/finance/logistics');const wb=await newWorkbook();buildLogistics(wb,fresh);await deliver(wb,`Накладная_Логистика_${today()}.xlsx`);}catch(e){notify(e.message);}finally{setBusy(false);}
 }
 async function pickExcel(file){
  if(!file)return;setBusy(true);
  try{
   if(file.size>10*1024*1024||!file.name.toLowerCase().endsWith('.xlsx'))throw new Error('XLSX fayl tanlang (10 MB gacha)');
   const m=await import('exceljs'),wb=new (m.default||m).Workbook();await wb.xlsx.load(await file.arrayBuffer());
   const rows=readLogistics(wb);if(!rows.length)throw new Error('Faylda «Дата отправки» ustunli jadval topilmadi');
   setImportRows(rows);
  }catch(e){notify(e.message);}finally{setBusy(false);}
 }
 async function editCost(order,trip){
  const cur=trip.first.cost;
  const v=window.prompt(`Reys ${fmtDate(trip.first.date)} ${trip.first.dispatchNo?'№'+trip.first.dispatchNo:trip.first.vehicle}: logistika summasi (so‘m).\n«Свои» — o‘z mashinasi, bo‘sh — o‘chirish`,cur?.own?'Свои':cur?.amount??'');
  if(v===null)return;
  const own=/^\s*(свои|o[‘'`]?z)/i.test(v),amount=own||!v.trim()?null:Number(v.replace(/[\s,]/g,''));
  if(!own&&v.trim()&&!(amount>=0)){notify('Summani raqam bilan yozing');return;}
  try{await api('/finance/logistics/costs',{method:'PUT',body:{orderId:order.id||null,tripKey:trip.key,amount,own}});await load();}catch(e){notify(e.message);}
 }
 // PDF butun reysga yoziladi (server shu mashina / shu накладная qatorlarini o'zi topadi); replace — almashtirish
 async function attach(order,t,r,file,replace=false){
  if(!file)return;
  try{
   const res=r.source==='legacy'?await attachLegacyPdf({id:r.ref,file,replace})
    :await attachDayPdf({orderId:order.id,productId:r.productId,date:r.date,index:r.index,dispatchNo:r.dispatchNo||t.rows.find(x=>x.dispatchNo)?.dispatchNo||'',file,replace});
   if(!res)return;
   await load();notify(pdfMsg(res,replace));
  }catch(e){notify(e.message);}
 }
 const pickPdf=(label,fn)=><label className="linkbtn" style={{cursor:'pointer'}}>{label}<input type="file" accept="application/pdf" hidden onChange={e=>{const f=e.target.files?.[0];e.target.value='';fn(f);}}/></label>;
 const pdfLink=r=>r.pdf?<button className="linkbtn" onClick={()=>openPdf(r.pdf.kind==='day'?'/dispatch-documents/'+r.pdf.id+'/pdf':'/finance/archive/legacy-shipments/'+r.pdf.id+'/pdf').catch(e=>notify(e.message))}>PDF ↗</button>:null;

 return <div className="logistics">
  <div className="bar"><div className="l"><h2 style={{margin:0}}>Logistika</h2><input className="search" placeholder="Qidirish: shartnoma, mahsulot, накладная, mashina…" value={q} onChange={e=>setQ(e.target.value)} style={{minWidth:260}}/></div>
   <div className="r" style={{display:'flex',gap:8,flexWrap:'wrap'}}>
    <button className="btn" disabled={busy} onClick={()=>fileRef.current?.click()}>⇪ Excel'dan yuklash</button>
    <input ref={fileRef} type="file" accept=".xlsx" hidden onChange={e=>{const f=e.target.files?.[0];e.target.value='';pickExcel(f);}}/>
    <button className="btn primary" disabled={busy||!data} onClick={exportExcel}>⇩ Excel yuklab olish</button>
   </div></div>
  {error&&<p className="err" role="alert">{error}</p>}{!data&&!error&&<p className="loading">Yuklanmoqda…</p>}
  {data&&<>
   <div className="finance-kpis"><div><span>Reyslar</span><strong>{fmtN(totals.trips)}</strong></div><div><span>Logistika summasi</span><strong>{fmt(totals.sum)} so‘m</strong></div><div><span>PDF yo‘q jo‘natmalar</span><strong>{fmtN(totals.noPdf)}</strong></div></div>
   <section className="card" style={{marginTop:12}}>
    <div className="bar"><div className="l"><button className="linkbtn" onClick={()=>toggle('in')}><h3 style={{margin:0}}>{open.has('in')?'▾':'▸'} Приход (boshqa zavoddan olib jo‘natilgan) · {data.incoming.length} qator{noOurs?` · ${noOurs} tasida bizning накладная yo‘q`:''}{(data.resaleUnmatched||[]).length?` · ${data.resaleUnmatched.length} ta prixod накладнаямиз Приходсиз`:''} · {fmt(incomingCost(data.incoming))} so‘m</h3></button></div>
     <div className="r">{open.has('in')&&!inForm&&<button className="btn" onClick={()=>setInForm({date:today(),product:'',productId:'',unit:'Шт',qty:'',price:'',source:'',dispatchNo:'',vehicle:'',amount:''})}>+ Qo‘shish</button>}</div></div>
    {open.has('in')&&<>
     {inForm&&<IncomingForm value={inForm} products={data.products||[]} onCancel={()=>setInForm(null)} onSaved={async()=>{setInForm(null);await load();}} notify={notify}/>}
     <p className="hint">Boshqa zavod yukni mijozga o‘zidan jo‘natadi. «Ularning накладная» — o‘sha zavodning raqami, «Bizning накладная» — kunlik hisobotda «Prixod» belgisi bilan yozilgan o‘z накладнаямиз. Ikkalasi sana, mahsulot va son bo‘yicha o‘zi bog‘lanadi.</p>
     <div className="tbl-wrap"><table><thead><tr>{['Sana','Mahsulot','Soni','Qayerdan','Ularning накладная','Bizning накладная','Mijoz / shartnoma','Mashina','Logistika','Narxi (1 dona)','Summa',''].map((h,i)=><th key={i}>{h}</th>)}</tr></thead>
      <tbody>{inRows.map((x,i,l)=>{
       if(x.kind==='out')return <tr key={'o'+x.source+x.ref} className="warn-row"><td>{fmtDate(x.date)}</td><td>{x.code}</td><td className="n">{fmtN(x.qty)} Шт</td><td className="muted">—</td><td><span className="err">Приход yozilmagan</span></td><td>{ourNo(x)}</td><td>{ourOrder(x)}</td><td>{x.vehicle||'—'}</td><td className="n">{costText(x.cost)}</td><td className="n">—</td><td className="n">—</td>
        <td style={{whiteSpace:'nowrap'}}><button className="linkbtn" onClick={()=>setInForm({date:x.date,product:x.code,productId:x.productId,unit:'Шт',qty:x.qty,price:'',source:'',dispatchNo:'',vehicle:x.vehicle,amount:''})}>+ Приход yozish</button></td></tr>;
       const p=l[i-1],same=i>0&&p.kind==='in'&&!!x.dispatchNo&&p.date===x.date&&p.dispatchNo===x.dispatchNo;
       return <tr key={x.id} className={same?'same-trip':''} title={same?'Shu накладнаяdagi keyingi mahsulot (takror emas)':undefined}><td>{same?'':fmtDate(x.date)}</td><td>{x.product}{x.productId?(x.autoProduct?(prodCode.get(x.productId)===x.product?null:<span className="muted" title="Nomi bo‘yicha katalogdan topildi"> → {prodCode.get(x.productId)||'?'}</span>):<span className="muted"> → {prodCode.get(x.productId)||'?'}</span>):<span className="muted" title="Katalogdagi mahsulot tanlanmagan"> · katalogsiz</span>}</td><td className="n">{fmtN(x.qty)} {x.unit}</td><td>{same?'':x.source}</td><td>{same?<span className="muted">〃</span>:x.dispatchNo&&'№'+x.dispatchNo}</td>
        <td>{x.ours?ourNo(x.ours):<span className="muted" title="Kunlik hisobotda shu sana, mahsulot va son bilan «Prixod» jo‘natma topilmadi">yo‘q</span>}</td><td>{x.ours?ourOrder(x.ours):'—'}</td><td>{same?'':x.vehicle}</td><td className="n">{same?'':costText(x)}</td><td className="n">{x.price!=null?fmt(x.price):'—'}</td><td className="n">{x.price!=null?fmt(x.price*x.qty):'—'}</td>
       <td style={{whiteSpace:'nowrap'}}><button className="linkbtn" onClick={()=>setInForm({...x,productId:x.productId||'',price:x.price??'',amount:x.own?'Свои':x.amount??''})}>Tahrirlash</button> <button className="linkbtn" onClick={async()=>{if(!window.confirm('O‘chirilsinmi?'))return;try{await api('/finance/logistics/incoming/'+x.id,{method:'DELETE'});await load();}catch(e){notify(e.message);}}}>O‘chirish</button></td></tr>;})}</tbody></table></div>
     {!inRows.length&&<div className="empty">Приход yo‘q.</div>}
    </>}
   </section>
   {orders.map(o=>{const k=o.id||'none',isOpen=open.has(k)||!!s;return <section key={k} className="card" style={{marginTop:12}}>
    <button className="linkbtn" style={{textAlign:'left',width:'100%'}} onClick={()=>toggle(k)}><h3 style={{margin:0}}>{isOpen?'▾':'▸'} {o.title} <span className="muted" style={{fontWeight:400}}>{show(o.customer)} · {o.trips.length} reys · {fmtN(o.rows.reduce((a,r)=>a+r.qty,0))} dona · {fmt(tripCost(o.trips))} so‘m{o.rows.some(r=>!r.pdf)?` · ${o.rows.filter(r=>!r.pdf).length} ta PDF yo‘q`:''}</span></h3></button>
    {isOpen&&<div className="tbl-wrap"><table><thead><tr>{['№','Sana','Mahsulot','Soni','Obyekt','Накладная','Mashina','Logistika','PDF'].map(h=><th key={h}>{h}</th>)}</tr></thead>
     <tbody>{o.trips.map((t,ti)=>t.rows.map((r,ri)=><tr key={r.source+r.ref}>
      {ri===0&&<><td rowSpan={t.rows.length}>{ti+1}</td><td rowSpan={t.rows.length}>{fmtDate(t.first.date)}</td></>}
      <td>{r.code}{r.resale&&<span className="pill st-tayyor" title="Prixod tovar: boshqa zavoddan olingan, omborimizga tegmaydi" style={{marginLeft:6}}>Prixod</span>}</td><td className="n"><strong>{fmtN(r.qty)}</strong></td>
      {ri===0&&<><td rowSpan={t.rows.length}>{t.first.place||'—'}</td><td rowSpan={t.rows.length}>{t.first.dispatchNo?'№'+t.first.dispatchNo:'—'}</td><td rowSpan={t.rows.length}>{t.first.vehicle||'—'}</td>
       <td rowSpan={t.rows.length} className="n"><button className="linkbtn" title="Summani o‘zgartirish" onClick={()=>editCost(o,t)}>{costText(t.first.cost)||'+ summa'}</button></td></>}
      <td>{r.pdf?<>{pdfLink(r)}{o.id&&<span className="muted" style={{marginLeft:6,fontSize:12}}>{pickPdf('almashtirish',f=>attach(o,t,r,f,true))}</span>}</>:(o.id?pickPdf('PDF biriktirish',f=>attach(o,t,r,f)):<span className="muted">—</span>)}</td>
     </tr>))}</tbody></table></div>}
   </section>;})}
   {!orders.length&&<div className="empty">{s?'Hech narsa topilmadi.':'Jo‘natmalar yo‘q.'}</div>}
  </>}
  {importRows&&<ImportDialog rows={importRows} onClose={()=>setImportRows(null)} onDone={async msg=>{setImportRows(null);await load();notify(msg);}}/>}
 </div>;
}

function IncomingForm({value,products,onCancel,onSaved,notify}) {
 const [f,setF]=useState(value),[busy,setBusy]=useState(false);
 const set=k=>e=>setF(x=>({...x,[k]:e.target.value}));
 async function save(e){
  e.preventDefault();setBusy(true);
  try{const own=/^\s*(свои|o[‘'`]?z)/i.test(String(f.amount)),amount=own||String(f.amount).trim()===''?null:Number(String(f.amount).replace(/[\s,]/g,''));
   const price=String(f.price??'').trim()===''?null:Number(String(f.price).replace(/[\s,]/g,''));
   if(price!==null&&!(price>=0))throw new Error('Narxni raqam bilan yozing');
   const body={date:f.date,product:f.product,productId:f.productId||null,price,unit:f.unit,qty:Number(f.qty),source:f.source,dispatchNo:String(f.dispatchNo||'').replace(/^№\s*/,''),vehicle:f.vehicle,amount,own};
   await api('/finance/logistics/incoming'+(f.id?'/'+f.id:''),{method:f.id?'PUT':'POST',body});await onSaved();
  }catch(err){notify(err.message);}finally{setBusy(false);}
 }
 return <form onSubmit={save} className="finance-form" style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(140px,1fr))',gap:8,alignItems:'end',margin:'8px 0'}}>
  <label className="field">Sana *<input type="date" required value={f.date} onChange={set('date')}/></label>
  <label className="field">Mahsulot *<input required value={f.product} maxLength={120} onChange={set('product')}/></label>
  <label className="field">Katalogdagi mahsulot<select value={f.productId||''} onChange={e=>{const id=e.target.value,code=products.find(p=>p.id===id)?.code;setF(x=>({...x,productId:id,product:x.product||code||''}));}}><option value="">— tanlanmagan —</option>{products.map(p=><option key={p.id} value={p.id}>{p.code}</option>)}</select></label>
  <label className="field">Soni *<input type="number" required min="0.001" step="any" value={f.qty} onChange={set('qty')}/></label>
  <label className="field">Narxi, 1 dona (QQSsiz)<input inputMode="decimal" value={f.price??''} onChange={set('price')}/></label>
  <label className="field">Qayerdan<input value={f.source} maxLength={160} onChange={set('source')}/></label>
  <label className="field">Накладная №<input value={f.dispatchNo} maxLength={80} onChange={set('dispatchNo')}/></label>
  <label className="field">Mashina<input value={f.vehicle} maxLength={40} onChange={set('vehicle')}/></label>
  <label className="field">Logistika (so‘m yoki «Свои»)<input value={f.amount} onChange={set('amount')}/></label>
  <div style={{display:'flex',gap:8}}><button className="btn primary" disabled={busy}>{busy?'Saqlanmoqda…':'Saqlash'}</button><button type="button" className="btn" onClick={onCancel}>Bekor</button></div>
 </form>;
}

const ORDER=['no-product','no-order','over','locked','early','bad','new','in-new','day','legacy','in-exists'];
const TONE={new:'ok','in-new':'ok','no-product':'bad','no-order':'bad',over:'bad',locked:'bad',early:'bad',bad:'bad'};
function ImportDialog({rows,onClose,onDone}) {
 const ref=useRef(null);
 const [input,setInput]=useState(rows),[plan,setPlan]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[filter,setFilter]=useState('');
 useEffect(()=>{ref.current?.showModal();},[]);
 useEffect(()=>{let live=true;setBusy(true);setError('');api('/finance/logistics/import',{method:'POST',body:{rows:input,commit:false}}).then(p=>{if(live){setPlan(p);setFilter(f=>f||(['no-product','no-order','over'].some(k=>p.summary[k])?'problem':'new'));}}).catch(e=>live&&setError(e.message)).finally(()=>live&&setBusy(false));return()=>{live=false;};},[input]);
 const choose=(i,productId)=>setInput(list=>list.map((x,k)=>k===i?{...x,productId:productId||undefined}:x));
 async function commit(){
  setBusy(true);setError('');
  try{const p=await api('/finance/logistics/import',{method:'POST',body:{rows:input,commit:true}});onDone(`Yuklandi: ${p.created} ta eski jo‘natma, ${p.incoming} ta приход, ${p.costs} ta reys summasi. Endi PDF'larni biriktirasiz.`);}catch(e){setError(e.message);setBusy(false);}
 }
 const list=(plan?.rows||[]).filter(r=>filter==='problem'?TONE[r.status]==='bad':filter?r.status===filter:true).sort((a,b)=>ORDER.indexOf(a.status)-ORDER.indexOf(b.status));
 const willWrite=plan?(plan.summary.new||0)+(plan.summary['in-new']||0)+plan.costs:0;
 return <dialog ref={ref} className="wide-dlg finance-dialog" onClose={onClose} onCancel={onClose}>
  <div className="finance-dialog-head"><div><span className="finance-eyebrow">LOGISTIKA · EXCEL IMPORT</span><h2>Avval tekshiring: nima qo‘shiladi</h2><p>Hali hech narsa yozilmadi. Allaqachon bor jo‘natmalarga tegilmaydi.</p></div><button className="btn" onClick={()=>ref.current.close()} aria-label="Yopish">✕</button></div>
  {error&&<p className="err" role="alert">{error}</p>}
  {!plan&&!error&&<p className="loading">Solishtirilmoqda…</p>}
  {plan&&<>
   <div style={{display:'flex',gap:6,flexWrap:'wrap',margin:'8px 0'}}>
    <button className={'btn'+(filter===''?' primary':'')} onClick={()=>setFilter('')}>Hammasi · {plan.rows.length}</button>
    {Object.values(plan.summary).some(Boolean)&&ORDER.filter(k=>plan.summary[k]).map(k=><button key={k} className={'btn'+(filter===k?' primary':'')} onClick={()=>setFilter(k)}>{plan.labels[k]} · {plan.summary[k]}</button>)}
   </div>
   {plan.cuts.length>0&&<p className="notice">Bu mahsulotlar buyurtmada «oldin jo‘natilgan» bo‘lib turibdi. Ikki marta hisoblanmasligi uchun shu son kamaytiriladi: {plan.cuts.map(c=>`№${c.orderNo}: −${fmtN(c.cut)}`).join(', ')}.</p>}
   <p className="hint">Reys summasi yoziladi: {plan.costs} ta (dasturda hali summa yo‘q reyslar).</p>
   <div className="tbl-wrap" style={{maxHeight:'50vh'}}><table><thead><tr>{['Varaq / qator','Sana','Mahsulot','Soni','Obyekt','Накладная','Mashina','Buyurtma','Natija'].map(h=><th key={h}>{h}</th>)}</tr></thead>
    <tbody>{list.map(r=><tr key={r.i}><td>{r.sheet} · {r.row}</td><td>{fmtDate(r.date)}</td><td>{r.prod}{r.code&&r.code!==r.prod?<span className="muted"> → {r.code}</span>:''}</td><td className="n">{fmtN(r.qty)}</td><td>{r.place}</td><td>{r.no}</td><td>{r.car}</td><td>{r.orderNo?'№'+r.orderNo:'—'}</td>
     <td className={TONE[r.status]==='bad'?'err':''}>{plan.labels[r.status]}{r.status==='over'&&r.left!=null?` (qolgan: ${fmtN(r.left)})`:''}{(r.status==='day'||r.status==='legacy')&&!r.hasPdf?' · PDF yo‘q':''}
      {r.status==='no-product'&&r.options?.length>0&&<select style={{marginLeft:6}} value="" onChange={e=>choose(r.i,e.target.value)}><option value="">Mahsulotni tanlang…</option>{r.options.map(o=><option key={o.id} value={o.id}>{o.code}</option>)}</select>}</td></tr>)}</tbody></table></div>
   <div style={{display:'flex',gap:8,justifyContent:'flex-end',marginTop:12}}>
    <button className="btn" disabled={busy} onClick={()=>ref.current.close()}>Bekor</button>
    <button className="btn primary" disabled={busy||!willWrite} onClick={commit}>{busy?'Bajarilmoqda…':willWrite?`Tasdiqlash: ${plan.summary.new||0} jo‘natma, ${plan.summary['in-new']||0} приход qo‘shish`:'Qo‘shiladigan yangi narsa yo‘q'}</button>
   </div>
  </>}
 </dialog>;
}
