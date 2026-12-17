"use client";
import {useEffect,useState} from 'react';
import {api} from '@/lib/api';
import {useUser} from '@/lib/role';
import {useT} from '@/lib/i18n';
import {headerLines} from '@/lib/letterhead';
// Rasmni brauzerda kichraytiradi: PNG (katta bo'lsa JPEG) data-URL
async function shrinkImage(file,maxW,maxH){
 if(!['image/png','image/jpeg'].includes(file.type)||file.size>5*1024*1024)throw new Error('PNG yoki JPEG rasm tanlang (5 MB gacha)');
 const url=URL.createObjectURL(file);try{const img=new Image();await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=()=>reject(new Error('Rasm ochilmadi'));img.src=url;});
  const k=Math.min(1,maxW/img.width,maxH/img.height),c=document.createElement('canvas');c.width=Math.max(1,Math.round(img.width*k));c.height=Math.max(1,Math.round(img.height*k));const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);g.drawImage(img,0,0,c.width,c.height);
  const png=c.toDataURL('image/png');return png.length<650000?png:c.toDataURL('image/jpeg',0.88);}finally{URL.revokeObjectURL(url);}
}
const HEADER=[['headerLeft','Chap ustun (o‘zbekcha rekvizitlar)','O‘ZBEKISTON RESPUBLIKASI\n191100 SURXONDARYO VILOYATI\n…\nH/R : …\nMFO : …  INN : …'],['headerCenter','O‘rtadagi yozuv (logo bo‘lmasa)','ЭКМ\nМЧЖ'],['headerRight','O‘ng ustun (ruscha rekvizitlar)','РЕСПУБЛИКИ УЗБЕКИСТАН\n191100 СУРХАНДАРЬИНСКАЯ ОБЛАСТЬ\n…\nР/С : …\nМФО : …  ИНН : …']];
function LetterheadPreview({d}){
 if(d.letterhead)return <img src={d.letterhead} alt="" style={{width:'100%',maxHeight:180,objectFit:'contain'}}/>;
 const col=t=><div style={{fontSize:10,lineHeight:1.25,whiteSpace:'pre-line'}}>{headerLines(t).join('\n')}</div>;
 const center=d.logo?<img src={d.logo} alt="" style={{maxWidth:'100%',maxHeight:80,objectFit:'contain'}}/>:<div style={{fontSize:26,fontWeight:700,color:'#2E6E7E',whiteSpace:'pre-line',lineHeight:1.1}}>{(headerLines(d.headerCenter).length?headerLines(d.headerCenter):[d.shortName||d.company||'']).join('\n')}</div>;
 const bottom=(d.headerBottom||'').trim()||[d.address,d.phone&&('Тел. '+d.phone)].filter(Boolean).join('. ');
 return <div style={{background:'#fff',color:'#000',padding:'12px 14px',fontFamily:'"Times New Roman",serif'}}>
  <div style={{display:'grid',gridTemplateColumns:'39% 22% 39%',alignItems:'center'}}><div style={{borderRight:'1px solid #000',paddingRight:8}}>{col(d.headerLeft)}</div><div style={{borderRight:'1px solid #000',textAlign:'center',padding:'0 6px'}}>{center}</div><div style={{paddingLeft:10}}>{col(d.headerRight)}</div></div>
  {bottom&&<div style={{borderTop:'3px double #000',marginTop:8,paddingTop:3,textAlign:'center',fontSize:12}}>{bottom}</div>}
 </div>;
}
const FIELDS=[['company','Hujjatdagi to‘liq korxona nomi'],['shortName','Qisqa nomi'],['legalForm','Tashkiliy shakli'],['address','Manzil'],['phone','Telefon'],['tin','STIR'],['city','Shahar / tuman'],['director','Rahbar F.I.Sh.'],['directorTitle','Rahbar lavozimi'],['hrName','Kadrlar mas’uli'],['bankDetails','Bank rekvizitlari']];
export default function FactoryIdentity({notify,onSaved}){
 const {user,isAdmin}=useUser(),t=useT();const [data,setData]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{let live=true;setData(null);api('/factory-profile').then(d=>{if(live)setData(d);}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[user?.factory?.id]);
 async function image(field,file,maxW,maxH){if(!file)return;setBusy(true);setError('');try{const url=await shrinkImage(file,maxW,maxH);setData(d=>({...d,[field]:url}));}catch(e){setError(e.message);}finally{setBusy(false);}}
 const logo=file=>image('logo',file,600,300);
 async function save(e){e.preventDefault();setBusy(true);setError('');try{setData(await api('/factory-profile',{method:'PUT',body:data}));await onSaved?.();notify('Zavod rekvizitlari saqlandi');}catch(e){setError(e.message);}finally{setBusy(false);}}
 if (!isAdmin) return <div className="hr-card">
   <h2>{t('Zavod rekvizitlari')}</h2>
   {error&&<p className="err" role="alert">{t(error)}</p>}
   {data&&<>{data.logo&&<img src={data.logo} alt={data.company} style={{maxWidth:160,maxHeight:70}}/>}
     <dl>{FIELDS.filter(([key])=>data[key]).map(([key,label])=><div key={key}><dt>{t(label)}</dt><dd>{data[key]}</dd></div>)}</dl>
     {!FIELDS.some(([key])=>data[key])&&<p className="hint">{t('Rekvizitlar kiritilmagan')}</p>}</>}
 </div>;
 return <div className="hr-card"><h3>{t('Zavod nomi, logo va hujjat rekvizitlari')}</h3><p className="hint">{user?.factory?.name} · {t('Har bir zavod alohida sozlanadi. Yangi hujjatlar shu rekvizitlardan foydalanadi; tasdiqlangan kadrlar hujjatlari o‘zgarmaydi.')}</p>{error&&<p className="err" role="alert">{t(error)}</p>}{data&&<form onSubmit={save}><div className="form-grid">{FIELDS.map(([name,label])=><label className="field" key={name}>{t(label)}<input required={name==='company'} maxLength={['address','bankDetails'].includes(name)?500:200} value={data[name]||''} onChange={e=>setData({...data,[name]:e.target.value})}/></label>)}<div className="field"><label>{t('Zavod logosi')}<input type="file" accept="image/png,image/jpeg" disabled={busy} onChange={e=>logo(e.target.files?.[0])}/></label>{data.logo&&<><img src={data.logo} alt={data.company} style={{maxWidth:240,maxHeight:100,objectFit:'contain'}}/><button type="button" className="btn sm" onClick={()=>setData({...data,logo:''})}>{t('Logoni olib tashlash')}</button></>}</div></div><div className="hr-card"><h3>{t('Hujjat blanki (xat boshi)')}</h3>
  <p className="hint">{t('Tijorat taklifi, hisobotlar va boshqa chiqariladigan hujjatlarning tepasiga qo‘yiladi. Har qator — alohida satr. Logo yuklangan bo‘lsa, o‘rtada logo turadi. Yoki tayyor blankni rasm qilib yuklang — shunda u qo‘yiladi.')}</p>
  <div className="form-grid">{HEADER.map(([name,label,ph])=><label className="field" key={name} style={name==='headerCenter'?undefined:{gridColumn:'span 1'}}>{t(label)}<textarea rows={name==='headerCenter'?2:11} maxLength={name==='headerCenter'?100:1500} placeholder={ph} value={data[name]||''} onChange={e=>setData({...data,[name]:e.target.value})} style={{fontFamily:'monospace',fontSize:12}}/></label>)}
   <label className="field" style={{gridColumn:'1/-1'}}>{t('Chiziq ostidagi qator (manzil, telefon)')}<input maxLength={300} placeholder={[data.address,data.phone].filter(Boolean).join('. ')} value={data.headerBottom||''} onChange={e=>setData({...data,headerBottom:e.target.value})}/></label>
   <div className="field" style={{gridColumn:'1/-1'}}><label>{t('Yoki tayyor blank rasmi (PNG/JPEG, butun kenglik)')}<input type="file" accept="image/png,image/jpeg" disabled={busy} onChange={e=>image('letterhead',e.target.files?.[0],2000,700)}/></label>{data.letterhead&&<button type="button" className="btn sm" onClick={()=>setData({...data,letterhead:''})}>{t('Blank rasmini olib tashlash')}</button>}</div>
  </div>
  <p className="hint">{t('Ko‘rinishi')}:</p><div style={{border:'1px solid var(--line, #ccc)',borderRadius:6,overflow:'hidden'}}><LetterheadPreview d={data}/></div>
 </div><button className="btn primary" disabled={busy}>{t(busy?'Saqlanmoqda…':'Rekvizitlarni saqlash')}</button></form>}</div>;
}
