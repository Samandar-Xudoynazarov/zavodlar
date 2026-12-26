"use client";
import { show } from '@/lib/i18n';
import { matches } from '@/lib/script';
import HrEmployeeImport from './HrEmployeeImport';
import HrStaff from './HrStaff';
import HrAttendanceFields from './HrAttendanceFields';
import {ATTENDANCE_MODES,emptyAttendance,updateAttendance,compareTimesheetEmployees} from '@/lib/attendance';
import HrDeadlineNotice from './HrDeadlineNotice';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useUser } from '@/lib/role';
import { useT } from '@/lib/i18n';
import { today, fmtN, lsGet, lsSet, fmtDate } from '@/lib/calc';
import { avatarColor, initials, DAY_STATUS } from '@/lib/hr-ui';
import HrMonthGrid from './HrMonthGrid';
import HrTimesheetPrint from './HrTimesheetPrint';
import { setUnsaved, confirmLeave } from '@/lib/dirty';
import { exportSheets } from '@/lib/xlsx-export';
import Icon from './Icon';
import HrWorkforce from './HrWorkforce';
import HrNavigation from './HrNavigation';
import HrEmployeeProfile from './HrEmployeeProfile';
import HrDocuments from './HrDocuments';
import HrSignedTimesheet from './HrSignedTimesheet';
import HrFaceDay from './HrFaceDay';
import HrDaySheet from './HrDaySheet';
import { exportTimesheet } from '@/lib/hr-timesheet';

const PAY=['admin','rahbar','buxgalter'];
const STATUS=[['work','Ishda'],['off','Dam olish'],['leave',"Ta'til"],['sick','Kasallik'],['absent','Kelmagan'],['trip','Xizmat safari']];
const MONTH_STATUS={draft:'Qoralama',approved:'Tasdiqlangan',closed:'Yopilgan'};
const sum=(list,key)=>list.reduce((s,r)=>s+(+r[key]||0),0);
const endOf=m=>new Date(+m.slice(0,4),+m.slice(5),0).getDate();
const employed=(e,date)=>!!e.hireDate&&e.hireDate<=date&&(!e.endDate||e.endDate>=date);
const monthEmployees=(list,month)=>list.filter(e=>e.hireDate&&e.hireDate<=`${month}-${endOf(month)}`&&(!e.endDate||e.endDate>=month+'-01'));

export default function HrTab({notify,openForm,initialView,onViewChange,company}) {
  const t=useT();const {user}=useUser();const pay=PAY.includes(user?.role),manage=pay||user?.role==='kadrlar';
  // ko'rish hammaga (o'z zavodi): maosh va oylik ham ko'rinadi; o'zgartirish — pay/manage rollari
  const seePay=true;
  const editAttendance=manage||user?.role==='usta';
  const [view,setView]=useState(initialView||(user?.role==='usta'?'time':'employees'));
  const [entryShiftCount,setEntryShiftCount]=useState(1);
  const [timeMode,setTimeMode]=useState('list'),[listDay,setListDay]=useState(()=>+today().slice(8)),[face,setFace]=useState(null),[listEdits,setListEdits]=useState({});
  const [month,setMonth]=useState(()=>today().slice(0,7));
  const [employees,setEmployees]=useState([]),[months,setMonths]=useState([]),[doc,setDoc]=useState(null);
  const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [query,setQuery]=useState(''),[selected,setSelected]=useState(''),[days,setDays]=useState({}),[dirty,setDirty]=useState(false);
  const [profileId,setProfileId]=useState('');
  const [departments,setDepartments]=useState([]),[departmentFilter,setDepartmentFilter]=useState('');
  const [layout,setLayoutState]=useState(()=>lsGet('hr.layout','cards')),[stateFilter,setStateFilter]=useState('active'),[printing,setPrinting]=useState(false);
  const setLayout=v=>{setLayoutState(v);lsSet('hr.layout',v);};
  const employeeAdmin=['admin','kadrlar'].includes(user?.role),headAdmin=user?.role==='admin'&&!user?.factoryId;
  const [rates,setRates]=useState(null),[history,setHistory]=useState(null),[ratesOpen,setRatesOpen]=useState(false);
  const ratesDialog=useRef(null);
  useEffect(()=>{if(initialView){setView(initialView);setDirty(false);setListEdits({});setDays(doc?.attendance?.[selected]||{});}},[initialView]);
  useEffect(()=>{setListDay(day=>Math.min(day,endOf(month)));},[month]);
  const request=useRef(0),ratesRequest=useRef(0);
  const load=useCallback(async()=>{
    const id=++request.current;setLoading(true);setError('');setDoc(null);
    try {
      const [es,ms,ds]=await Promise.all([api('/hr/employees'),api('/hr/months'),api('/hr/departments')]);
      const m=ms.some(x=>x.month===month)?await api(`/hr/months/${month}`):null;
      if(id!==request.current)return;
      setEmployees([...es].sort(compareTimesheetEmployees));setDepartments(ds);setMonths(ms);setDoc(m);setDirty(false);
    } catch(e){if(id===request.current)setError(e.message);}
    finally {if(id===request.current)setLoading(false);}
  },[month]);
  useEffect(()=>{load();return()=>{request.current++;ratesRequest.current++;};},[load]);
  useEffect(()=>{setUnsaved(dirty);return()=>setUnsaved(false);},[dirty]);
  useEffect(()=>{setDays(doc?.attendance?.[selected]||{});setListEdits({});setDirty(false);},[selected,doc]);
  useEffect(()=>{
    setRates(null);setHistory(null);const id=++ratesRequest.current;
    if(selected&&seePay&&view==='employees') api(`/hr/rates/${selected}`).then(list=>{if(id===ratesRequest.current)setRates(list);}).catch(e=>{if(id===ratesRequest.current)notify(e.message);});
    return()=>{ratesRequest.current++;};
  },[selected,month,pay,view,notify]);
  useEffect(()=>{const d=ratesDialog.current;if(ratesOpen&&d&&!d.open)d.showModal();},[ratesOpen,selected,employees]);
  useEffect(()=>{if(view!=='employees'||profileId)setRatesOpen(false);},[view,profileId]);
  // Kunlik ro'yxatdagi sana bo'yicha Face ID yozuvlari (terminal ulanmagan zavodda enabled=false)
  const listDate=`${month}-${String(Math.min(listDay,endOf(month))).padStart(2,'0')}`,faceDate=listDate>today()?today():listDate;
  useEffect(()=>{if(view!=='time')return;let live=true;api(`/hr/face-events?date=${faceDate}`).then(d=>{if(live)setFace(d);}).catch(()=>{if(live)setFace(null);});return()=>{live=false;};},[view,faceDate,doc]);
  const facePeople=face?.enabled&&face.date===listDate?face.people:[],faceUnknown=facePeople.filter(p=>p.status==='unknown').length;
  const askLeave=()=>!dirty||confirmLeave(t("Saqlanmagan o'zgarishlar bor. Ularni tashlab ketasizmi?"));
  const run=async(fn)=>{if(busy)return;setBusy(true);setError('');try{await fn();}catch(e){setError(e.message);notify(e.message);}finally{setBusy(false);}};
  const goMonth=m=>{if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)||m<'2000-01'||m>'2100-12'||m===month||!askLeave())return;setDoc(null);setLoading(true);setMonth(m);setDirty(false);};
  const stepMonth=n=>{const d=new Date(Date.UTC(+month.slice(0,4),+month.slice(5)-1+n,1));goMonth(d.toISOString().slice(0,7));};
  const discard=()=>{setListEdits({});setDays(doc?.attendance?.[selected]||{});setDirty(false);};
  const pickMode=m=>{if(m!==timeMode&&askLeave()){setTimeMode(m);discard();}};
  const refresh=()=>{if(askLeave())load();};
  const changeView=v=>{if(askLeave()){setProfileId('');if(onViewChange){onViewChange(v);return;}setView(v);setDirty(false);setDays(doc?.attendance?.[selected]||{});}};
  const choose=id=>{if(askLeave()){setSelected(id);setDirty(false);}};
  const ended=e=>!!e.endDate&&e.endDate<=today();
  const visible=employees.filter(e=>matches([e.name,e.code,e.position,e.department],query)&&(!departmentFilter||(departmentFilter==='__none'? !e.department:e.department===departmentFilter))&&(stateFilter==='all'||(stateFilter==='ended'?ended(e):!ended(e))));
  const eligible=useMemo(()=>monthEmployees(employees,month),[employees,month]);
  const employee=employees.find(e=>e.id===selected);
  const canProfile=true,todayMonth=month===today().slice(0,7);
  const payroll=doc?.payroll||[];const person=payroll.find(p=>p.employeeId===selected);
  const editable=editAttendance&&doc?.status==='draft'&&!loading&&!busy;
  const dayList=Array.from({length:endOf(month)},(_,i)=>i+1);
  const emptyRows=doc?eligible.filter(e=>!Object.values(doc.attendance[e.id]||{}).some(v=>v?.status)):[];
  const unmarkedDays=doc?eligible.reduce((n,e)=>n+dayList.filter(d=>{const date=`${month}-${String(d).padStart(2,'0')}`;return employed(e,date)&&doc.workDays.includes(new Date(date+'T00:00:00Z').getUTCDay())&&!doc.holidays.includes(date)&&!doc.attendance[e.id]?.[d]?.status;}).length,0):0;
  const tabs=[['overview','Kadrlar nazorati'],['leaves','Ta’tillar'],['shifts','Smena rejasi'],['orders','Buyruqlar'],['documents','Hujjat muddatlari'],['equipment','Himoya vositalari'],['employees','Xodimlar'],['staff','Shtat jadvali'],['reminders','Muddat eslatmalari'],['time','Tabel'],['archive','Hujjatlar'],...(seePay?[['payroll','Oylik hisoblash'],['payments',"To'lovlar"]]:[]),['reports','Hisobotlar']];
  const checkReady=()=>{if(loading||error)throw new Error(t("Avval ma'lumotlarni qayta yuklang"));};

  function employeeForm(e) {
    if(!askLeave())return;
    const fields=[['birthDate','Tug‘ilgan sana','date'],['passport','Pasport / ID raqami'],['pinfl','JShShIR'],['passportIssued','Berilgan sana','date'],['passportExpiry','Amal qilish muddati','date'],['passportIssuer','Kim tomonidan berilgan'],['phone2','Ikkinchi telefon'],['birthPlace','Tug‘ilgan joy'],['citizenship','Fuqaroligi'],['gender','Jinsi'],['maritalStatus','Oilaviy holati'],['address','Doimiy manzil'],['currentAddress','Hozirgi manzil'],['education','Ma’lumoti'],['specialty','Mutaxassisligi'],['diplomaNumber','Diplom raqami'],['previousEmployment','Avvalgi ish joyi va staji'],['emergencyName','Yaqin kishisi'],['emergencyPhone','Yaqin kishisining telefoni']];
    openForm({title:e?'Xodim kartochkasi':'Yangi xodim',description:'Avval ish ma’lumotlarini kiriting, keyin pasport va aloqalarni to‘ldiring. Qolgan ma’lumotlarni keyin ham tahrirlash mumkin.',values:e?{...e,...e.profile}:{hireDate:today(),attendanceMode:'hours'},fields:[
      {name:'code',label:'Tabel raqami',req:true},{name:'name',label:'F.I.Sh.',req:true},
      {name:'position',label:'Lavozim'},
      {name:'department',label:'Sex / bo‘lim',type:'select',raw:true,options:[['','Bo‘limsiz'],...Array.from(new Set([...departments.map(d=>d.name),...employees.map(x=>x.department)].filter(Boolean))).sort().map(n=>[n,n])]},
      ...(employeeAdmin?[{name:'attendanceMode',label:'Davomat rejimi',type:'select',options:Object.entries(ATTENDANCE_MODES).map(([k,[l]])=>[k,l])}]:[]),{name:'phone',label:'Telefon'},...fields.map(([name,label,type])=>({name,label,type})),
      {name:'hireDate',label:'Ishga kirish sanasi',type:'date',req:true},...(employeeAdmin?[{name:'endDate',label:'Oxirgi ish kuni',type:'date'}]:[]),{name:'notes',label:'Izoh',wide:true}].map(f=>({...f,section:['code','name','position','department','attendanceMode','hireDate','endDate','notes'].includes(f.name)?'1. Ish ma’lumotlari':['phone','phone2','emergencyName','emergencyPhone'].includes(f.name)?'3. Aloqa ma’lumotlari':['education','specialty','diplomaNumber','previousEmployment'].includes(f.name)?'4. Ma’lumoti va tajribasi':'2. Shaxsiy ma’lumotlar'})).sort((a,b)=>a.section.localeCompare(b.section)),onSubmit:async v=>{
        const profile={...e?.profile,...Object.fromEntries(fields.map(([key])=>[key,v[key]]))};
        const saved=await api(e?`/hr/employees/${e.id}`:'/hr/employees',{method:e?'PUT':'POST',body:{...v,...(e?{endDate:employeeAdmin?v.endDate:e.endDate,version:e.version}:{}),profile}});
        if(employeeAdmin&&v.attendanceMode!==(e?.attendanceMode||'hours'))await api('/hr/attendance-modes',{method:'PUT',body:{changes:[{employeeId:saved.id,mode:v.attendanceMode}]}});
        await load();if(['admin','rahbar','kadrlar'].includes(user?.role))setProfileId(saved.id);notify('Saqlandi');
      }});
  }
  function departmentForm(d=null){
    openForm({title:d?'Bo‘limni tahrirlash':'Yangi bo‘lim',values:d||{},fields:[{name:'name',label:'Bo‘lim nomi',req:true}],onSubmit:async v=>{
      await api(d?'/hr/departments/'+d.id:'/hr/departments',{method:d?'PUT':'POST',body:{...v,...(d?{version:d.version}:{})}});
      if(d&&departmentFilter===d.name)setDepartmentFilter(v.name);await load();notify('Saqlandi');
    }});
  }
  function assignDepartment(){
    openForm({title:'Xodimni bo‘limga biriktirish',values:{department:departmentFilter==='__none'?'':departmentFilter},fields:[
      {name:'employeeId',label:'Xodim',type:'select',req:true,raw:true,options:[['','Tanlang'],...employees.map(e=>[e.id,e.name+' · '+e.code])]},
      {name:'department',label:'Bo‘lim',type:'select',raw:true,options:[['','Bo‘limsiz'],...departments.map(d=>[d.name,d.name])]}
    ],onSubmit:async v=>{const e=employees.find(e=>e.id===v.employeeId);if(!e)throw new Error('Xodim topilmadi');await api('/hr/employees/'+e.id,{method:'PUT',body:{...e,department:v.department}});await load();notify('Saqlandi');}});
  }
  function deleteEmployee(e){
    openForm({title:'Xodimni butunlay o‘chirish',description:e.name+' — kartochka, shaxsiy fayllar, kadrlar hujjatlari, maosh tarixi va qoralama tabel yozuvlari o‘chadi. Amal qaytarilmaydi. Tasdiqlangan hisob yoki amaldagi to‘lov bo‘lsa o‘chirish bloklanadi.',submitLabel:'Butunlay o‘chirish',fields:[{name:'confirmName',label:'Tasdiqlash uchun xodimning to‘liq F.I.Sh.ini kiriting',req:true,wide:true}],onSubmit:async v=>{
      await api('/hr/employees/'+e.id,{method:'DELETE',body:{version:e.version,confirmName:v.confirmName}});
      if(selected===e.id)setSelected('');setProfileId('');await load();notify('Xodim o‘chirildi');
    }});
  }
  function newMonth() {
    const workDays=dayList.filter(d=>{const wd=new Date(`${month}-${String(d).padStart(2,'0')}T00:00:00Z`).getUTCDay();return wd>0&&wd<6;}).length;
    openForm({title:'Hisob oyini ochish',values:{month,normHours:workDays*8,overtimeRate:1.5},fields:[
      {name:'month',label:'Oy (YYYY-MM)',req:true},
      {name:'normHours',label:'Oy ish soati normasi',type:'number',min:.01,step:.01,req:true},
      {name:'overtimeRate',label:'8 soatdan ortiq ish haqi, necha barobar',type:'number',min:1,max:5,step:.01,req:true},
    ],onSubmit:async v=>{await api('/hr/months',{method:'POST',body:v});if(v.month!==month)setMonth(v.month);else await load();notify('Saqlandi');}});
  }
  function settings() {
    openForm({title:'Oy sozlamalari',values:{...doc,workDays:doc.workDays.join(','),holidays:doc.holidays.join(',')},fields:[
      {name:'normHours',label:'Oy ish soati normasi',type:'number',min:.01,step:.01,req:true},
      ...(pay?[{name:'taxRate',label:'Daromad solig‘i, %',type:'number',min:0,step:.01,req:true},{name:'overtimeRate',label:'8 soatdan ortiq ish haqi, necha barobar',type:'number',min:1,max:5,step:.01,req:true}]:[]),
      {name:'workDays',label:'Ish haftasi (1=Du, 7 o‘rniga 0=Ya)',req:true,wide:true},
      {name:'holidays',label:'Dam olish sanalari (vergul bilan)',wide:true}
    ],onSubmit:async v=>{await api(`/hr/months/${month}/settings`,{method:'PUT',body:{...v,version:doc.version,workDays:v.workDays.split(',').map(x=>Number(x.trim())),holidays:v.holidays.split(',').map(x=>x.trim()).filter(Boolean)}});await load();notify('Saqlandi');}});
  }
  function closeRates() { setRatesOpen(false);setSelected(''); }
  function showRates(e) { if(askLeave()){setSelected(e.id);setDirty(false);setRatesOpen(true);} }
  function rateForm(e,editing=null) {
    const latest=editing||rates?.[0];
    openForm({title:'Maosh belgilash',values:{effectiveDate:editing?editing.effectiveDate:latest?(e.hireDate>today()?e.hireDate:today()):e.hireDate,salary:latest?.salary||0,coefficient:latest?.coefficient??247500,grade:latest?.grade||''},fields:[
      {name:'effectiveDate',label:'Amal qilish sanasi',type:'date',req:true},
      {name:'salary',label:'Lavozim maoshi',type:'number',min:0,step:.01,req:true},
      {name:'coefficient',label:'To‘liq oy uchun koeffitsiyent haqi',type:'number',min:0,step:.01,req:true},
      {name:'grade',label:'Razryad'}, {name:'reason',label:'O‘zgarish sababi',wide:true}
    ],onSubmit:async v=>{await api(`/hr/rates/${editing?editing.id:e.id}`,{method:editing?'PUT':'POST',body:{...v,...(editing?{version:editing.version}:{})}});await load();setRates(await api(`/hr/rates/${e.id}`));notify('Saqlandi');}});
  }
  function adjustment(row) {
    openForm({title:'Oylik qo‘shimchalari',values:{extra:0,tripPay:0,deductions:0,openingBalance:0,...doc.adjustments[row.employeeId]},fields:[
      {name:'extra',label:'Qo‘shimcha haq',type:'number',min:0,step:.01},
      {name:'tripPay',label:'Xizmat safari haqi',type:'number',min:0,step:.01},
      {name:'deductions',label:'Boshqa ushlanmalar',type:'number',min:0,step:.01},
      ...(!row.openingCarried?[{name:'openingBalance',label:'Boshlang‘ich qarzdorlik',type:'number',step:.01}]:[]),
      {name:'note',label:'Hisob izohi',wide:true}
    ],onSubmit:async v=>{await api(`/hr/months/${month}/adjustments/${row.employeeId}`,{method:'PUT',body:{...v,openingBalance:v.openingBalance||0,version:doc.version}});await load();notify('Saqlandi');}});
  }
  function paymentForm() {
    const requestId=crypto.randomUUID();
    openForm({title:'To‘lov yozish',values:{employeeId:person?.employeeId||payroll[0]?.employeeId,date:today(),method:'card',kind:'advance'},fields:[
      {name:'employeeId',label:'Xodim',type:'select',options:payroll.map(p=>[p.employeeId,p.name]),req:true,wide:true},
      {name:'date',label:'To‘lov sanasi',type:'date',req:true},
      {name:'amount',label:'Summa',type:'number',min:.01,step:.01,req:true},
      {name:'method',label:'To‘lov usuli',type:'select',options:[['cash','Naqd'],['card','Bank kartasi']]},
      {name:'kind',label:'To‘lov maqsadi',type:'select',options:[['advance','Avans'],['salary','Oylik']]},
      {name:'note',label:'Izoh',wide:true}
    ],onSubmit:async v=>{await api(`/hr/months/${month}/payments`,{method:'POST',body:{...v,requestId,version:doc.version}});await load();notify('Saqlandi');}});
  }
  function reopenMonth() {
    openForm({title:'Oylikni qayta ochish',description:'Oy qoralamaga qaytadi: tabel va qo‘shimchalarni tuzatib, qayta tasdiqlaysiz. Kiritilgan to‘lovlar saqlanadi. Sabab tarixga yoziladi.',submitLabel:'Qayta ochish',fields:[{name:'reason',label:'Qayta ochish sababi',req:true,wide:true}],onSubmit:async v=>{
      await api(`/hr/months/${month}/reopen`,{method:'POST',body:{version:doc.version,reason:v.reason}});await load();notify('Oy qayta ochildi');
    }});
  }
  function voidPayment(p) {
    openForm({title:'To‘lovni bekor qilish',fields:[{name:'reason',label:'Bekor qilish sababi',req:true,wide:true}],onSubmit:async v=>{
      await api(`/hr/months/${month}/payments/${p.id}/void`,{method:'POST',body:{...v,version:doc.version}});await load();notify('Saqlandi');
    }});
  }
  function fillSchedule() {
    if(Object.keys(days).length&&!window.confirm(t('Mavjud tabelni ish jadvali bilan almashtirasizmi?')))return;
    const out={};dayList.forEach(d=>{const date=`${month}-${String(d).padStart(2,'0')}`;if(!employed(employee,date))return;
      const work=doc.workDays.includes(new Date(date+'T00:00:00Z').getUTCDay())&&!doc.holidays.includes(date);
      out[d]=updateAttendance(emptyAttendance(entryShiftCount),'status',work?'work':'off');
    });setDays(out);setDirty(true);
  }
  function changeDay(d,key,value) {
    const old=days[d]||emptyAttendance(entryShiftCount);
    const v=updateAttendance(old,key,value);
    const next={...days};if(key==='status'&&value==='')delete next[d];else next[d]=v;
    setDays(next);setDirty(true);
  }
  async function exportReport(onlyPerson=false) {
    checkReady();if(!doc)return; if(dirty)throw new Error(t('Avval tabelni saqlang'));
    const timeRows=eligible.filter(e=>!onlyPerson||e.id===selected).map(e=>{
      const ds=doc.attendance[e.id]||{};const vals=Object.values(ds);return {name:e.name,code:e.code,department:e.department,...Object.fromEntries(dayList.map(d=>{const v=ds[d];return [`d${d}`,v?(['work','trip'].includes(v.status)?v.hours:t(STATUS.find(x=>x[0]===v.status)?.[1])):''];})),workedDays:vals.filter(v=>v.hours>0).length,hours:vals.reduce((s,v)=>s+v.hours,0)};
    });
    const sheets=[{name:t('Tabel'),title:`${t('Tabel')} - ${month}`,columns:[{key:'code',header:t('Tabel raqami'),width:14},{key:'name',header:t('F.I.Sh.'),width:28},{key:'department',header:t('Sex / bo‘lim')},...dayList.map(d=>({key:`d${d}`,header:String(d),width:11})),{key:'workedDays',header:t('Ish kuni'),type:'num',total:'sum'},{key:'hours',header:t('Ish soati'),type:'num',total:'sum'}],rows:timeRows}];
    if(pay)sheets.unshift({name:t('Oylik'),title:`${t('Oylik hisoblash')} - ${month}`,subtitle:t(MONTH_STATUS[doc.status]),columns:[{key:'code',header:t('Tabel raqami')},{key:'name',header:t('F.I.Sh.'),width:28},{key:'department',header:t('Sex / bo‘lim')},...['hours','overtimeHours','openingBalance','base','coefficient','overtime','extra','tripPay','gross','tax','deductions','net','cash','card','balance'].map(key=>({key,header:t(labels[key]),type:['hours','overtimeHours'].includes(key)?'num':'money',total:'sum'}))],rows:payroll.filter(p=>!onlyPerson||p.employeeId===selected)});
    await exportSheets({filename:`Kadrlar_${month}${onlyPerson?'_'+person?.code:''}.xlsx`,sheets,company});
  }
  const labels={hours:'Ish soati',overtimeHours:'Ortiqcha soat',openingBalance:'Oldingi qarz',base:'Ishlangan vaqt haqi',coefficient:'Koeffitsiyent haqi',overtime:'Ortiqcha soat ustamasi',extra:'Qo‘shimcha haq',tripPay:'Xizmat safari haqi',gross:'Jami hisoblandi',tax:'Daromad solig‘i',deductions:'Boshqa ushlanmalar',net:'Sof hisoblangan',cash:'Naqd',card:'Bank kartasi',balance:'To‘lanishi lozim'};

  if(view==='employees'&&profileId)return <HrEmployeeProfile employeeId={profileId} refreshKey={employees.find(e=>e.id===profileId)?.version} onBack={()=>setProfileId('')} onEdit={employeeForm} onOpenArchive={()=>changeView('archive')} notify={notify} openForm={openForm}/>;
  if(['staff','reminders'].includes(view))return <HrStaff company={company} view={view} tabs={tabs} onViewChange={changeView} openForm={openForm} notify={notify} onOpenEmployee={id=>{changeView('employees');setProfileId(id);}}/>;
  if(view==='archive')return <HrDocuments notify={notify} openForm={openForm} onViewChange={changeView} tabs={tabs} onOpenEmployee={id=>{changeView('employees');setProfileId(id);}} onOpenMonth={m=>{if(m!==month){setDoc(null);setLoading(true);setMonth(m);}changeView('time');}}/>;
  if(['overview','leaves','shifts','orders','documents','equipment'].includes(view))return <HrWorkforce canWrite={manage} tabs={tabs} view={view} onViewChange={changeView} notify={notify} openForm={openForm}/>;
  return <section className="sheet hr-module" aria-busy={loading}>
    <HrNavigation view={view} onChange={changeView} tabs={tabs} onRefresh={refresh} busy={busy}/>
    <HrDeadlineNotice onOpen={()=>changeView('reminders')}/>
    {view!=='employees'&&<div className="hr-toolbar hrt-bar hr-no-print">
      <div className="hrt-month"><button className="btn" aria-label={t('Oldingi oy')} title={t('Oldingi oy')} onClick={()=>stepMonth(-1)}><Icon name="chevL"/></button><input type="month" aria-label={t('Hisob oyi')} min="2000-01" max="2100-12" value={month} onChange={e=>goMonth(e.target.value)}/><button className="btn" aria-label={t('Keyingi oy')} title={t('Keyingi oy')} onClick={()=>stepMonth(1)}><Icon name="chevR"/></button></div>
      {doc&&<span className={`hr-state ${doc.status}`}>{t(MONTH_STATUS[doc.status])}</span>}
      {manage&&!loading&&!doc&&!error&&<button className="btn primary" onClick={newMonth}>{t('Hisob oyini ochish')}</button>}
      {months.length>1&&<select aria-label={t('Saqlangan oylar')} title={t('Saqlangan oylar')} value={months.some(m=>m.month===month)?month:''} onChange={e=>goMonth(e.target.value)}><option value="">{t('Saqlangan oylar')}</option>{months.map(m=><option key={m.month} value={m.month}>{m.month} · {t(MONTH_STATUS[m.status])}</option>)}</select>}
      <div className="hrt-acts">
        {manage&&editable&&<button className="btn" onClick={settings}>{t('Oy sozlamalari')}</button>}
        {doc&&view==='time'&&<><button className="btn" title={t('Oylik tabel')+' · Excel'} disabled={busy||loading||dirty||!!error} onClick={()=>run(()=>exportTimesheet({month,employees:eligible,doc,company,t}))}><Icon name="download"/>Excel</button><button className="btn" title={t('Qog‘oz shakli: imzo va muhr joylari bilan, A4 albom')} disabled={busy||loading||dirty||!!error||!eligible.length} onClick={()=>setPrinting(true)}><Icon name="print"/>{t('Chop etish')}</button></>}
      </div>
    </div>}
    {error&&<p role="alert" className="err">{t(error)}</p>}
    {seePay&&ratesOpen&&employee&&<dialog ref={ratesDialog} className="wide-dlg" onClose={closeRates} onCancel={closeRates}><div style={{padding:22,display:'grid',gap:14,maxHeight:'calc(100vh - 40px)',overflow:'auto'}}><div className="hr-heading"><h3>{t('Maosh tarixi')} · {show(employee.name)}</h3><div className="acts"><button className="btn primary" disabled={!rates||!pay} onClick={()=>rateForm(employee)}>{t('Maosh belgilash')}</button><button className="btn" onClick={closeRates}>{t('Yopish')}</button></div></div><p className="hint">{t('Har bir maosh o‘z sanasidan amal qiladi. Tasdiqlangan davr o‘zgarmaydi.')}</p>{!rates?<div className="loading">{t("Ma'lumotlar yuklanmoqda…")}</div>:<><div className="tbl-wrap"><table><thead><tr>{['Amal qilish sanasi','Lavozim maoshi','Koeffitsiyent haqi','Razryad','Sabab','Amallar'].map(x=><th key={x}>{t(x)}</th>)}</tr></thead><tbody>{rates.map(r=><tr key={r.id}><td>{r.effectiveDate}</td><td>{fmtN(r.salary,2)}</td><td>{fmtN(r.coefficient,2)}</td><td>{r.grade}</td><td>{r.reason}</td><td><button className="btn sm" disabled={!pay||months.some(m=>m.status!=='draft'&&m.month>=r.effectiveDate.slice(0,7))} onClick={()=>rateForm(employee,r)}>{t('Tahrirlash')}</button></td></tr>)}</tbody></table></div>{!rates.length&&<p>{t('Maosh belgilanmagan')}</p>}</>}</div></dialog>}
    {printing&&doc&&<HrTimesheetPrint employees={eligible} doc={doc} month={month} company={company} onClose={()=>setPrinting(false)}/>}
    {loading?<div className="loading">{t("Ma'lumotlar yuklanmoqda…")}</div>:<div role="tabpanel" id="hr-panel" aria-label={t(tabs.find(([id])=>id===view)?.[1]||'Kadrlar bo‘limi')}>
      {view==='employees'&&<>
        <div className="hr-list-intro"><div><span className="hr-eyebrow">{t('Xodimlar ro‘yxati')}</span><h3>{t('Har bir xodimning ma’lumoti bir joyda')}</h3><p>{t('Kartochkani bosing — xodim kabineti ochiladi. Boshqa amallar «⋯» ichida.')}</p></div><div className="hr-list-total"><strong>{employees.filter(e=>!ended(e)).length}</strong><span>{t('faol xodim')}</span></div></div>
        <div className="hr-toolbar hr-no-print"><input type="search" aria-label={t('Xodim qidirish')} placeholder={t('Ism, tabel raqami yoki lavozim')} value={query} onChange={e=>setQuery(e.target.value)}/><label>{t('Bo‘lim bo‘yicha')}<select value={departmentFilter} onChange={e=>setDepartmentFilter(e.target.value)}><option value="">{t('Barcha bo‘limlar')}</option><option value="__none">{t('Bo‘limsiz')}</option>{Array.from(new Set([...departments.map(d=>d.name),...employees.map(e=>e.department)].filter(Boolean))).sort().map(n=><option key={n} value={n}>{show(n)}</option>)}</select></label>
          <div className="hrx-chips" role="group" aria-label={t('Holat')}>{[['active','Faol'],['ended','Ishdan chiqqan'],['all','Hammasi']].map(([k,l])=><button key={k} className="hrx-chip" aria-pressed={stateFilter===k} onClick={()=>setStateFilter(k)}>{t(l)}</button>)}</div>
          <div className="hrx-chips" role="group" aria-label={t('Ko‘rinish')}>{[['cards','Kartochkalar'],['table','Jadval']].map(([k,l])=><button key={k} className="hrx-chip" aria-pressed={layout===k} onClick={()=>setLayout(k)}>{t(l)}</button>)}</div>
          <button className="btn" onClick={()=>changeView('archive')}><Icon name="acct"/>{t('Hujjatlar markazi')}</button>{manage&&<button className="btn primary" onClick={()=>employeeForm(null)}><Icon name="plus"/>{t('Yangi xodim')}</button>}</div>
        {employeeAdmin&&<details className="hrx-settings hr-no-print"><summary>{t('Sozlamalar: Exceldan import va bo‘limlar')} · {departments.length}</summary>
          <HrEmployeeImport notify={notify} onDone={load}/>
          <div className="hr-list-guide"><Icon name="inv" size={21}/><p><strong>{t('Yangi xodim olasizmi?')}</strong> {t('Yangi xodim → Ma’lumotlar → Shartnoma → Qabul buyrug‘i')}</p></div>
          <div className="hr-toolbar"><button className="btn" disabled={busy} onClick={()=>departmentForm()}><Icon name="plus"/>{t('Yangi bo‘lim')}</button><button className="btn" disabled={busy||!employees.length} onClick={assignDepartment}>{t('Bo‘limga biriktirish')}</button></div>
          <div className="tbl-wrap"><table><thead><tr><th>{t('Bo‘lim')}</th><th>{t('Xodimlar')}</th><th>{t('Amallar')}</th></tr></thead><tbody>{departments.map(d=><tr key={d.id}><td>{show(d.name)}</td><td>{d.employeeCount}</td><td><div className="acts"><button className="btn sm" disabled={busy} onClick={()=>departmentForm(d)}>{t('Tahrirlash')}</button><button className="btn sm" disabled={busy||d.employeeCount>0} onClick={()=>{if(window.confirm(d.name+' — '+t('Bo‘lim o‘chirilsinmi?')))run(async()=>{await api('/hr/departments/'+d.id,{method:'DELETE',body:{version:d.version}});if(departmentFilter===d.name)setDepartmentFilter('');await load();});}}>{t('O‘chirish')}</button></div></td></tr>)}</tbody></table></div>{!departments.length&&<p className="hint">{t('Avval bo‘lim yarating, keyin xodim kartochkasida bo‘limni tanlang.')}</p>}</details>}
        {layout==='cards'?<div className="hrx-people">{visible.map(e=>{const st=ended(e)?['Ishdan chiqqan','']:!e.hireDate?['Ma’lumotlar to‘ldirilmagan','warn']:(todayMonth&&DAY_STATUS[doc?.attendance?.[e.id]?.[+today().slice(8)]?.status])||['Faol','ok'];const actions=[
            manage&&['Tahrirlash',()=>employeeForm(e)],['Tabel',()=>{choose(e.id);changeView('time');}],seePay&&['Maosh tarixi',()=>showRates(e)],headAdmin&&['Butunlay o‘chirish',()=>deleteEmployee(e),'danger']].filter(Boolean);
          return <article key={e.id} className={`hrx-card hrx-person${canProfile?' click':''}${ended(e)?' ended':''}`} onClick={ev=>{if(canProfile&&!ev.target.closest('.hrx-more'))setProfileId(e.id);}} onKeyDown={ev=>{if(canProfile&&ev.key==='Enter'&&ev.target===ev.currentTarget)setProfileId(e.id);}} tabIndex={canProfile?0:undefined} aria-label={canProfile?`${e.name} — ${t('Xodim kabineti')}`:undefined}>
            <div className="hrx-ptop"><span className="hrx-av" style={{background:avatarColor(e.id)}} aria-hidden="true">{initials(show(e.name))}</span><div><b>{show(e.name)}</b><small>{show(e.position)||'—'}</small></div>
              <details className="hrx-more hr-no-print" onClick={ev=>ev.stopPropagation()}><summary aria-label={t('Amallar')}>⋯</summary><div className="hrx-menu">{actions.map(([l,f,c])=><button key={l} className={c||''} disabled={busy} onClick={ev=>{ev.currentTarget.closest('details').open=false;f();}}>{t(l)}</button>)}</div></details></div>
            <div className="hrx-pmeta"><span>№ {e.code} · {show(e.department)||t('Bo‘limsiz')}</span><span className={`hrx-pill ${st[1]}`}>{t(st[0])}</span></div>
            {e.phone&&<div className="hrx-pmeta"><span>{e.phone}</span><span>{e.hireDate?fmtDate(e.hireDate):''}</span></div>}
          </article>;})}</div>
        :<div className="tbl-wrap"><table><thead><tr>{['Tabel raqami','F.I.Sh.','Lavozim','Sex / bo‘lim','Ishga kirish sanasi','Holat','Amallar'].map(x=><th key={x}>{t(x)}</th>)}</tr></thead><tbody>{visible.map(e=><tr key={e.id}><td>{e.code}</td><td><strong>{show(e.name)}</strong>{e.phone&&<div className="hint">{e.phone}</div>}</td><td>{show(e.position)}</td><td>{show(e.department)}</td><td>{e.hireDate}</td><td><span className={`hr-state ${ended(e)?'personnel-inactive':'personnel-active'}`}>{t(!e.hireDate?'Ma’lumotlar to‘ldirilmagan':ended(e)?'Ishdan chiqqan':'Faol')}</span></td><td className="hr-no-print"><div className="acts">{canProfile&&<button className="btn sm primary" onClick={()=>setProfileId(e.id)}>{t('Ko‘rish')}</button>}{manage&&<button className="btn sm" onClick={()=>employeeForm(e)}>{t('Tahrirlash')}</button>}<button className="btn sm" onClick={()=>{choose(e.id);changeView('time');}}>{t('Tabel')}</button>{pay&&<button className="btn sm" onClick={()=>showRates(e)}>{t('Maosh tarixi')}</button>}</div></td></tr>)}</tbody></table></div>}
        {!visible.length&&<div className="empty">{t('Xodimlar hali kiritilmagan')}</div>}
        {employee&&!ratesOpen&&<div className="hr-card"><h3>{show(employee.name)}</h3><p>{show(employee.position)} · {show(employee.department)}</p><p className="hint">{employee.notes}</p>{employee.endDate&&<p>{t('Oxirgi ish kuni')}: {employee.endDate}</p>}</div>}
      </>}
      {view==='time'&&<div className="hrt-modes hr-no-print">
        <div className="hrt-tabs" role="group" aria-label={t('Ko‘rinish')}>{[['list','Kunlik ro‘yxat'],['grid','Oylik jadval'],['calendar','Oylik kalendar'],...(face?.enabled||editAttendance?[['face','Face ID keldi-ketdi']]:[]),['signed','Imzolangan tabel']].map(([k,l])=><button key={k} aria-pressed={timeMode===k} onClick={()=>pickMode(k)}>{t(l)}{k==='face'&&faceUnknown>0&&<b title={t('Bunday ismli xodim topilmadi')}>{faceUnknown}</b>}</button>)}</div>
        {doc&&editable&&['list','calendar'].includes(timeMode)&&<label title={t('Har bir kun uchun smenalar soni alohida tanlanadi. Ikki smenaning soatlarini alohida kiriting; jami avtomatik hisoblanadi.')}>{t('Yangi yozuvlar rejimi')}<select value={entryShiftCount} onChange={e=>setEntryShiftCount(+e.target.value)}><option value='1'>{t('1 smena')}</option><option value='2'>{t('2 smena')}</option></select></label>}
      </div>}
      {view!=='employees'&&!doc&&!error&&!(view==='time'&&['face','signed'].includes(timeMode))&&<div className="empty"><h3>{t('Bu oy hali ochilmagan')}</h3><p>{t('Mas’ul xodim oy normasini tekshirib, hisob oyini ochadi.')}</p></div>}
      {view==='time'&&timeMode==='face'&&<HrFaceDay initialDate={faceDate} canImport={editAttendance} canSetModes={employeeAdmin} onEmployees={es=>setEmployees([...es].sort(compareTimesheetEmployees))}/>}
      {view==='time'&&timeMode==='signed'&&!error&&<HrSignedTimesheet month={month} status={doc?.status} onPrint={doc&&eligible.length?()=>setPrinting(true):null} onOpenArchive={()=>changeView('archive')} notify={notify}/>}
      {doc&&view==='time'&&<>
        {timeMode==='grid'&&<HrMonthGrid employees={eligible} doc={doc} month={month} onPick={id=>{setSelected(id);setTimeMode('calendar');}}/>}
        {timeMode==='list'&&<HrDaySheet employees={eligible} doc={doc} month={month} day={listDay} edits={listEdits} shiftCount={entryShiftCount} editable={editable} busy={busy} dirty={dirty} face={face?.enabled?facePeople:null}
          onDay={d=>{if(d!==listDay&&askLeave()){setListDay(d);setListEdits({});setDirty(false);}}}
          onToday={()=>{const date=today();if(!askLeave())return;setListEdits({});setDirty(false);setListDay(+date.slice(8));if(month!==date.slice(0,7)){setDoc(null);setLoading(true);setMonth(date.slice(0,7));}}}
          onChange={(id,value)=>{setListEdits(prev=>({...prev,[id]:value}));setDirty(true);}}
          onDiscard={discard}
          onSave={()=>run(async()=>{let version=doc.version;for(const [id,value] of Object.entries(listEdits)){const updated={...doc.attendance[id]};if(value.status)updated[listDay]=value;else delete updated[listDay];const result=await api(`/hr/months/${month}/attendance/${id}`,{method:'PUT',body:{version,days:updated}});version=result.version;}await load();notify('Saqlandi');})}/>}
        {timeMode==='calendar'&&<>
        <div className="hr-toolbar hr-no-print"><label>{t('Xodim')}<select value={eligible.some(e=>e.id===selected)?selected:''} onChange={e=>choose(e.target.value)}><option value="">{t('Tanlang')}</option>{eligible.map(e=><option value={e.id} key={e.id}>{e.code} · {show(e.name)}</option>)}</select></label>
          {employee&&eligible.some(e=>e.id===selected)&&<><button className="btn" title={t('Jadvaldan to‘ldirish namuna hisoblanadi. Haqiqiy kelish-ketish va soatlarni tekshirib saqlang.')} disabled={!editable} onClick={fillSchedule}>{t(entryShiftCount===2?'Ish jadvalidan to‘ldirish (1-smena 8 soat)':'Ish jadvalidan to‘ldirish (8 soat)')}</button>
          <span className="hrt-sum" aria-live="polite">{t('Ish kuni')}: <b>{Object.values(days).filter(d=>+d.hours>0).length}</b> · {t('Ish soati')}: <b>{fmtN(Object.values(days).reduce((s,d)=>s+(+d.hours||0),0),2)}</b> / {doc.normHours}</span></>}</div>
        {employee&&eligible.some(e=>e.id===selected)?<>
          <div className='hrt-cal'>{dayList.map(d=>{const date=`${month}-${String(d).padStart(2,'0')}`,wd=new Date(date+'T00:00:00Z').getUTCDay(),v=days[d]||emptyAttendance(entryShiftCount),off=!employed(employee,date),rest=!doc.workDays.includes(wd)||doc.holidays.includes(date);return <div key={d} style={{'--col':(wd+6)%7+1}} className={`hrt-day${rest?' rest':''}${off?' out':''}`}><strong>{d}<small>{t(['Ya','Du','Se','Ch','Pa','Ju','Sh'][wd])}</small></strong><HrAttendanceFields compact value={v} disabled={!editable||off} label={String(d)} onChange={(key,value)=>changeDay(d,key,value)}/></div>;})}</div>
          {dirty&&<div className="hrt-save hr-no-print" role="status"><span>{t('Saqlanmagan o‘zgarishlar')}</span><button className="btn" disabled={busy} onClick={discard}>{t('Bekor qilish')}</button><button className="btn primary" disabled={!editable} onClick={()=>run(async()=>{await api(`/hr/months/${month}/attendance/${selected}`,{method:'PUT',body:{version:doc.version,days:Object.fromEntries(Object.entries(days).filter(([,v])=>v.status))}});await load();notify('Saqlandi');})}><Icon name="save"/>{t('Tabelni saqlash')}</button></div>}
        </>:<p className="empty">{t('Tabel uchun xodimni tanlang')}</p>}
        </>}
      </>}
      {seePay&&doc&&view==='payroll'&&<>
        <div className="hr-summary">{['gross','tax','cash','card','balance'].map(k=><div className="hr-card" key={k}><span>{t(labels[k])}</span><strong>{fmtN(sum(payroll,k),2)}</strong></div>)}</div>
        <p className="hint">{t('Ish haqi = lavozim maoshi ÷ oy normasi × ishlangan soat. Koeffitsiyent haqi ham soatga mutanosib.')}</p>
        <p className="hint">{t('Manfiy qoldiq xodimga ortiqcha to‘langan avansni bildiradi. U keyingi oyga ham o‘tadi.')}</p>
        <p className="hint">{t('Ta’til, kasallik, tungi va ortiqcha ish uchun alohida avtomatik ustama hisoblanmaydi. Tegishli summalarni buxgalter tekshirib qo‘shimcha haqda kiritadi.')}</p>
        <div className="hr-toolbar hr-no-print"><span>{t('Oy normasi')}: {doc.normHours} · {t('Daromad solig‘i')}: {doc.taxRate}% · {t('8 soatdan ortiq ish haqi, necha barobar')}: {fmtN(doc.overtimeRate,2)}</span><button className="btn" disabled={busy||!!error} onClick={()=>run(()=>exportReport())}>Excel</button>
          {pay&&doc.status==='draft'&&<button className="btn primary" disabled={busy||!!error||!doc.previousClosed||!payroll.length||emptyRows.length>0} onClick={()=>{const warn=unmarkedDays?t('Diqqat: {n} ta ish kuni tabelda belgilanmagan.',{n:unmarkedDays})+'\n\n':'';if(window.confirm(warn+t('Hisob tekshirildimi? Tasdiqlangach tabel va oylik tahrirlanmaydi.')))run(async()=>{await api(`/hr/months/${month}/approve`,{method:'POST',body:{version:doc.version}});await load();});}}>{t('Oylikni tasdiqlash')}</button>}
          {doc.status==='approved'&&['admin','rahbar'].includes(user?.role)&&<button className="btn" disabled={busy||!!error} onClick={reopenMonth}>{t('Qayta ochish')}</button>}
          {pay&&doc.status==='approved'&&<button className="btn primary" disabled={busy||!!error} onClick={()=>{if(window.confirm(t('Oy yopilgach to‘lovlar o‘zgarmaydi, qoldiq keyingi oyga o‘tadi. Davom etasizmi?')))run(async()=>{await api(`/hr/months/${month}/close`,{method:'POST',body:{version:doc.version}});await load();});}}>{t('Oyni yopish')}</button>}</div>
        {doc.status==='draft'&&emptyRows.length>0&&<p className="notice">{t('Tabeli bo‘sh xodimlar bor')}: {emptyRows.slice(0,5).map(e=>show(e.name)).join(', ')}{emptyRows.length>5?` +${emptyRows.length-5}`:''}. {t('Oylikni tasdiqlashdan oldin ularning tabelini to‘ldiring: dam olish, ta’til yoki kasallik bo‘lsa ham belgilang.')}</p>}
        {!doc.previousClosed&&<p className="notice">{t('Oldingi oy yopilmagan. Qarzni ko‘chirish va tasdiqlash uchun avval uni yoping.')}</p>}
        <div className="tbl-wrap"><table className="hr-pay-table"><thead><tr><th>{t('Xodim')}</th>{Object.keys(labels).map(k=><th className="n" key={k}>{t(labels[k])}</th>)}<th className="hr-no-print">{t('Amallar')}</th></tr></thead><tbody>{payroll.map(row=><tr key={row.employeeId}><td><strong>{show(row.name)}</strong><div className="hint">{row.code} · {show(row.department)}</div>{!!row.missingRates.length&&<span className="err">{t('Maosh belgilanmagan')}</span>}{row.hours>doc.normHours&&<span className="hint">{t('Soat normadan yuqori')}</span>}</td>{Object.keys(labels).map(k=><td className={`n ${k==='balance'?'strong':''}`} key={k}>{fmtN(row[k],2)}</td>)}<td className="hr-no-print"><div className="acts"><button className="btn sm" disabled={!editable||!pay} onClick={()=>adjustment(row)}>{t('Qo‘shimchalar')}</button><button className="btn sm" onClick={()=>{choose(row.employeeId);changeView('reports');}}>{t('Hisob varaqasi')}</button></div></td></tr>)}</tbody></table></div>
      </>}
      {seePay&&doc&&view==='payments'&&<>
        <div className="hr-toolbar hr-no-print"><button className="btn primary" disabled={!pay||doc.status==='closed'||busy||!payroll.length||!!error} onClick={paymentForm}>{t('To‘lov yozish')}</button><p className="hint">{t('To‘lov oyning hisobiga yoziladi. Sana pul berilgan haqiqiy sanadir.')}</p></div>
        <div className="tbl-wrap"><table><thead><tr>{['Sana','Xodim','To‘lov maqsadi','To‘lov usuli','Summa','Izoh','Holat','Amallar'].map(x=><th key={x}>{t(x)}</th>)}</tr></thead><tbody>{doc.payments.map(p=><tr key={p.id} className={p.voidedAt?'hr-void':''}><td>{p.date}</td><td>{payroll.find(r=>r.employeeId===p.employeeId)?.name||employees.find(e=>e.id===p.employeeId)?.name}</td><td>{t(p.kind==='advance'?'Avans':'Oylik')}</td><td>{t(p.method==='cash'?'Naqd':'Bank kartasi')}</td><td>{fmtN(p.amount,2)}</td><td>{show(p.note)}{p.voidReason&&<p>{p.voidReason}</p>}</td><td>{t(p.voidedAt?'Bekor qilingan':'Yozilgan')}</td><td className="hr-no-print">{pay&&!p.voidedAt&&doc.status!=='closed'&&<button className="btn sm" disabled={busy} onClick={()=>voidPayment(p)}>{t('Bekor qilish')}</button>}</td></tr>)}</tbody></table></div>{!doc.payments.length&&<p className="empty">{t('To‘lovlar hali kiritilmagan')}</p>}
      </>}
      {doc&&view==='reports'&&<>
        <div className="hr-toolbar hr-no-print"><button className="btn primary" disabled={busy||!!error||dirty} onClick={()=>run(()=>exportReport())}>{t('Tabel va vedomost')} · Excel</button>{seePay&&<><label>{t('Xodim')}<select value={person?selected:''} onChange={e=>choose(e.target.value)}><option value="">{t('Tanlang')}</option>{payroll.map(p=><option key={p.employeeId} value={p.employeeId}>{show(p.name)}</option>)}</select></label><button className="btn" disabled={!person||busy||!!error} onClick={()=>run(()=>exportReport(true))}>{t('Hisob varaqasi')} · Excel</button><button className="btn" disabled={!person||!!error} onClick={()=>window.print()}><Icon name="print"/>{t('Chop etish')}</button></>}</div>
        {seePay&&person&&<article className="hr-payslip"><span className="hr-eyebrow">{[company,month].filter(Boolean).join(' · ')}</span><h2>{t('Hisob varaqasi')}</h2><h3>{show(person.name)}</h3><p>{person.code} · {show(person.position)} · {show(person.department)}</p><p>{t(MONTH_STATUS[doc.status])} · {t('Oy normasi')}: {doc.normHours}</p><table><tbody>{Object.keys(labels).map(k=><tr key={k}><th>{t(labels[k])}</th><td className="n">{fmtN(person[k],2)}</td></tr>)}</tbody></table>{person.segments.map((s,i)=><p className="hint" key={i}>{s.effectiveDate} · {t('Lavozim maoshi')}: {fmtN(s.salary,2)} · {t('Koeffitsiyent haqi')}: {fmtN(s.coefficient,2)} · {s.hours} {t('soat')}</p>)}{person.note&&<p>{show(person.note)}</p>}</article>}
        
        {seePay&&<div className="hr-no-print"><button className="btn" onClick={()=>run(async()=>setHistory(await api('/hr/events')))}>{t('O‘zgarishlar tarixi')}</button>{history&&<div className="tbl-wrap"><table><thead><tr><th>{t('Sana')}</th><th>{t('Mas’ul')}</th><th>{t('Amal')}</th></tr></thead><tbody>{history.map(h=><tr key={h.id}><td>{new Date(h.createdAt).toLocaleString('ru-RU',{timeZone:'Asia/Tashkent'})}</td><td>{show(h.actor.name)}</td><td>{t(eventLabel[h.action]||h.action)}<div className="hint">{employees.find(e=>e.id===h.entityId)?.name||h.entityId}</div></td></tr>)}</tbody></table></div>}</div>}
      </>}
    </div>}
  </section>;
}
const eventLabel={'employee.delete':'Xodim o‘chirildi','department.create':'Bo‘lim yaratildi','department.update':'Bo‘lim o‘zgardi','department.delete':'Bo‘lim o‘chirildi','employee.create':'Xodim qo‘shildi','employee.update':'Xodim kartochkasi o‘zgardi','rate.create':'Maosh belgilandi','rate.update':'Maosh o‘zgartirildi','month.create':'Hisob oyi ochildi','month.settings':'Oy sozlamalari o‘zgardi','attendance.save':'Tabel saqlandi','attendance.mode':'Davomat rejimi o‘zgartirildi','face.link':'Face ID raqami xodimga bog‘landi','face.import':'Face ID yozuvlari Excel’dan qo‘shildi','attendance.face':'Tabel Face ID’dan to‘ldirildi','payroll.adjust':'Oylik qo‘shimchalari o‘zgardi','payroll.approve':'Oylik tasdiqlandi','payroll.reopen':'Oylik qayta ochildi','payroll.close':'Oy yopildi','payment.create':'To‘lov yozildi','payment.void':'To‘lov bekor qilindi','workforce.create':'Kadrlar yozuvi yaratildi','workforce.update':'Kadrlar yozuvi o‘zgardi','workforce.decision':'Kadrlar yozuvi holati o‘zgardi','workforce.apply':'Reja tabelga qo‘llandi','workforce.allowance':'Ta’til limiti o‘zgardi'};
