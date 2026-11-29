import { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open, save } from '@tauri-apps/plugin-dialog';
import { ArrowLeft, ArrowRight, Check, CheckCircle2, ChevronLeft, ChevronRight, CircleAlert, ClipboardList, Download, FileCheck2, Film, FolderOpen, HardDrive, Image, LoaderCircle, Pause, Play, Plus, Search, Settings as SettingsIcon, Settings2, SlidersHorizontal, RefreshCw, X } from 'lucide-react';
import { en, zh, type Key } from './i18n';
import DirectoryTree from './DirectoryTree';
import PresetEditor from './PresetEditor';
import SettingsDialog from './SettingsDialog';
import AppIcon from './AppIcon';
import SimpleImportOptions from './SimpleImportOptions';
import {suggestedTimezone} from './importOptions';
import {videoCodecChoices} from './videoCodecs';
import {phaseProgress} from './taskProgress';
import './workflow.css';
import {applyImportDefaults} from './preferences';
import {normalizeOptions,normalizePresets} from './rules';
import { defaults, historyItem, type Bootstrap, type HistoryTask, type ScanInventory, type SelectionSummary, type Catalog, type Options, type Preview, type Settings, type Task, type TaskProgressUpdate, type VerificationRecommendation } from './types';

const steps:Key[]=['source','filter','preset','preview','import'];
const icons=[HardDrive,SlidersHorizontal,Settings2,ClipboardList,Download];
const emptySettings:Settings={language:'zh',sources:[],destinations:[],presets:[]};
export function formatBytes(bytes:number){const units=['B','KB','MB','GB','TB'];let i=0;while(bytes>=1024&&i<4){bytes/=1024;i++;}return `${bytes.toLocaleString(undefined,{maximumFractionDigits:i?1:0})} ${units[i]}`;}
const nameOf=(path:string)=>path.split(/[\\/]/).filter(Boolean).at(-1)||path;
const recent=(next:string,items:string[])=>[next,...items.filter(v=>v!==next)].filter(Boolean).slice(0,8);

export default function App(){
  const mainRef=useRef<HTMLElement>(null),scanActive=useRef(false),scanId=useRef(''),simpleRef=useRef(true);
  const [cancelling,setCancelling]=useState(false),[refreshing,setRefreshing]=useState(false),[detailsRequest,setDetailsRequest]=useState(0);
  const [previewView,setPreviewView]=useState<'tree'|'files'>('tree'),[onlyIssues,setOnlyIssues]=useState(false),[issueFilter,setIssueFilter]=useState('');
  const [settingsOpen,setSettingsOpen]=useState(false),[version,setVersion]=useState('');
  const [recommendation,setRecommendation]=useState<VerificationRecommendation|null>(null);
  const [inventory,setInventory]=useState<ScanInventory|null>(null);
  const [settings,setSettings]=useState<Settings>(emptySettings),[loaded,setLoaded]=useState(false);
  const [source,setSource]=useState(''),[options,setOptions]=useState<Options>(()=>normalizeOptions({...defaults,timezone:suggestedTimezone()}));
  const [step,setStep]=useState(0),[catalog,setCatalog]=useState<Catalog|null>(null),[preview,setPreview]=useState<Preview|null>(null),[task,setTask]=useState<Task|null>(null);
  const [layoutState,setLayoutState]=useState<{key:string;value:Preview|null;error:string}>({key:'',value:null,error:''});
  const [selection,setSelection]=useState<{key:string;summary:SelectionSummary|null}|null>(null);
  const selectionKey=JSON.stringify({catalog:catalog?.id,from:options.from,to:options.to,photos:options.photos,videos:options.videos,others:options.others,unknown_dates:options.unknown_dates,codec:options.codec,time_mode:options.time_mode,timezone:options.timezone,shift_minutes:options.shift_minutes});
  const layoutKey=JSON.stringify({catalog:catalog?.id,options});
  useEffect(()=>{if(mainRef.current)mainRef.current.scrollTop=0;},[step]);
  const [showAllHistory,setShowAllHistory]=useState(false);
  const [blockerLimit,setBlockerLimit]=useState(30);
  const [history,setHistory]=useState<HistoryTask[]>([]),[locations,setLocations]=useState<string[]>([]);
  const [busy,setBusy]=useState(''),[scanProgress,setScanProgress]=useState({done:0,total:0}),[ack,setAck]=useState(false),[pausing,setPausing]=useState(false);
  const [error,setError]=useState(''),[notice,setNotice]=useState<Key|null>(null),[search,setSearch]=useState(''),[page,setPage]=useState(0);
  const t=(key:Key)=>(settings.language==='zh'?zh:en)[key];
  const simple=settings.import_view!=='detailed';simpleRef.current=simple;
  const visibleSteps=simple?[{index:0,label:'configure' as Key},{index:3,label:'confirmImport' as Key},{index:4,label:'import' as Key}]:steps.map((label,index)=>({index,label}));
  const running=task?.status==='running';
  const locked=!!busy||!!running;
  const verificationOff=settings.verification?.enabled===false;
  const taskUnverified=step===4&&task?.verification?.enabled===false;
  const warningNewTasks=step===4&&task&&!taskUnverified&&verificationOff;
  const configuring=busy==='scanning'&&!!inventory&&!running;
  const fail=(e:unknown)=>{setError(String(e));};
  const refreshTask=useCallback((next:Task|TaskProgressUpdate)=>{
    if(!('preview' in next)){
      setTask(current=>current?.id===next.id&&current.status==='running'?{...current,...next}:current);
      return;
    }
    setTask(next);
    if(next.status!=='running'){
      setPausing(false);
      const item=historyItem(next);
      setHistory(items=>[item,...items.filter(entry=>entry.id!==item.id)]);
    }
  },[]);
  useEffect(()=>{
    if(!isTauri()){setError('desktopOnly');setLoaded(true);return;}
    invoke<Bootstrap>('bootstrap',{historyOnly:true}).then(data=>{
      setSettings({...emptySettings,...data.settings,presets:normalizePresets(data.settings.presets||[])});setSource(data.settings.source||'');setOptions(applyImportDefaults(data.settings,{timezone:suggestedTimezone(),...data.settings.options}));
      setVersion(data.version);setLocations(data.locations);setHistory(data.tasks);setLoaded(true);if(!data.metadata_ready)setError('metadataMissing');
    }).catch(fail);
    const listeners=[listen<ScanInventory&{scan_id?:string}>('scan-inventory',e=>{if(scanActive.current&&(!e.payload.scan_id||e.payload.scan_id===scanId.current)){setInventory(e.payload);if(!simpleRef.current)setStep(1);}}),listen<{done:number;total:number;scan_id?:string}>('scan-progress',e=>{if(scanActive.current&&(!e.payload.scan_id||e.payload.scan_id===scanId.current))setScanProgress(e.payload);}),
      listen<Task|TaskProgressUpdate>('task-progress',e=>refreshTask(e.payload)),listen('close-deferred',()=>{setNotice('closeDeferred');setPausing(true);})];
    return ()=>{listeners.forEach(p=>{void p.then(fn=>fn());});};
  },[refreshTask]);
  useEffect(()=>{
    if(!loaded||!isTauri())return;
    const timer=setTimeout(()=>{void invoke('save_settings',{settings:{...settings,source,options}}).catch(fail);},400);
    return ()=>clearTimeout(timer);
  },[settings,source,options,loaded]);
  useEffect(()=>{
    if(!loaded||!isTauri())return;
    let active=true;setRecommendation(null);
    const timer=setTimeout(()=>{void invoke<VerificationRecommendation>('verification_recommendation',{source,destination:options.destination}).then(value=>{if(active)setRecommendation(value);}).catch(()=>{if(active)setRecommendation(null);});},250);
    return ()=>{active=false;clearTimeout(timer);};
  },[loaded,source,options.destination]);
  useEffect(()=>{document.documentElement.dataset.theme=settings.appearance||'system';},[settings.appearance]);
  useEffect(()=>{document.documentElement.lang=settings.language==='zh'?'zh-CN':'en';document.title=settings.language==='zh'?zh.appName:en.appName;},[settings.language]);
  useEffect(()=>{
    if(!running||!task)return;
    let active=true;
    const timer=setInterval(()=>{void invoke<Task|TaskProgressUpdate>('get_task',{taskId:task.id,progressOnly:true}).then(next=>{if(active)refreshTask(next);}).catch(e=>{if(active)fail(e);});},2500);
    return ()=>{active=false;clearInterval(timer);};
  },[running,task?.id,refreshTask]);
  useEffect(()=>{
    if((step!==2&&!(simple&&step===0))||!catalog)return;
    let active=true;
    const timer=setTimeout(()=>{void invoke<Preview>('preview_layout',{catalogId:catalog.id,options}).then(value=>{if(active)setLayoutState({key:layoutKey,value,error:''});}).catch(e=>{if(active)setLayoutState({key:layoutKey,value:null,error:String(e)});});},250);
    return ()=>{active=false;clearTimeout(timer);};
  },[step,simple,catalog?.id,options,layoutKey]);
  useEffect(()=>{
    const shortcut=(event:KeyboardEvent)=>{
      if((event.metaKey||event.ctrlKey)&&event.key===','&&!event.altKey&&!document.querySelector('dialog[open]')){
        event.preventDefault();setSettingsOpen(true);
      }
    };
    window.addEventListener('keydown',shortcut);return ()=>window.removeEventListener('keydown',shortcut);
  },[]);
  function patch(change:Partial<Options>){setOptions(v=>({...v,...change}));setPreview(null);setAck(false);setError('');}
  function changeSource(value:string){setSource(value);setInventory(null);setCatalog(null);setPreview(null);setAck(false);setError('');}
  async function choose(which:'source'|'destination'){
    try{const path=await open({directory:true,multiple:false,defaultPath:which==='source'?source||undefined:options.destination||undefined});
      if(typeof path==='string'){if(which==='source')changeSource(path);else patch({destination:path});}}
    catch(e){fail(e);}
  }
  async function scan(){
    if(!source||locked)return;
    scanId.current=crypto.randomUUID();scanActive.current=true;setCancelling(false);setNotice(null);setInventory(null);setCatalog(null);setBusy('scanning');setScanProgress({done:0,total:0});setError('');setPreview(null);setAck(false);
    try{const next=await invoke<Catalog>('scan_source',{source,scanId:scanId.current});setCatalog(next);setInventory(null);if(!simpleRef.current)setStep(s=>s===0?1:s);setSettings(s=>({...s,sources:recent(source,s.sources),destinations:recent(options.destination,s.destinations)}));}
    catch(e){setInventory(null);setCatalog(null);setStep(0);if(String(e)==='scan_cancelled')setNotice('scanCancelled');else fail(e);}finally{scanActive.current=false;scanId.current='';setCancelling(false);setBusy('');}
  }
  async function cancelScan(){if(!scanId.current||cancelling)return;setCancelling(true);try{await invoke('cancel_scan',{scanId:scanId.current});}catch(e){setCancelling(false);fail(e);}}
  async function refreshLocations(){if(refreshing)return;setRefreshing(true);try{setLocations(await invoke<string[]>('refresh_locations'));}catch(e){fail(e);}finally{setRefreshing(false);}}
  function changeView(view:'simple'|'detailed'){setSettings(s=>({...s,import_view:view}));if(view==='simple'&&step<3)setStep(0);}
  function editConfiguration(section:'filters'|'rules'){setStep(simple?0:section==='filters'?1:2);if(simple)setDetailsRequest(n=>n+1);}
  async function openHistoryTask(id:string){
    if(locked)return;
    setBusy('loadingHistory');
    setError('');
    setNotice(null);
    try{
      setTask(await invoke<Task>('get_task',{taskId:id}));
      setStep(4);
      setPausing(false);
    }catch(e){fail(e);}finally{setBusy('');}
  }
  async function openDestination(){if(!task)return;try{await invoke('open_task_destination',{taskId:task.id});}catch(e){fail(e);}}
  async function makePreview(){
    if(!catalog||!options.destination||locked)return;setBusy('building');setError('');setAck(false);
    try{const next=await invoke<Preview>('build_preview',{catalogId:catalog.id,options});setPreview(next);setBlockerLimit(30);setSearch('');setOnlyIssues(false);setIssueFilter('');setPreviewView('tree');setPage(0);setStep(3);}
    catch(e){fail(e);}finally{setBusy('');}
  }
  async function begin(){
    if(!preview||locked)return;setBusy('starting');setError('');
    try{await invoke('save_settings',{settings:{...settings,source,options}});const next=await invoke<Task>('start_import',{previewId:preview.id,acknowledged:ack,verification:settings.verification||{readers:null}});refreshTask(next);setStep(4);}
    catch(e){fail(e);}finally{setBusy('');}
  }
  async function resume(){if(!task||locked)return;setBusy('starting');setPausing(false);setError('');try{await invoke('save_settings',{settings:{...settings,source,options}});refreshTask(await invoke<Task>('resume_task',{taskId:task.id}));}catch(e){fail(e);}finally{setBusy('');}}
  async function pause(){setPausing(true);try{await invoke('pause_import');}catch(e){setPausing(false);fail(e);}}
  async function exportReport(){if(!task)return;try{const path=await save({defaultPath:`framemoor-${task.id.slice(0,8)}.json`,filters:[{name:'JSON',extensions:['json']}]});if(path){setError('');setNotice(null);await invoke('export_report',{taskId:task.id,path});setNotice(task.verification?.enabled===false?'importReportSaved':'reportSaved');}}catch(e){fail(e);}}
  function newImport(){setDetailsRequest(0);setOptions(applyImportDefaults(settings,{...options,content:''}));setTask(null);setPreview(null);setInventory(null);setCatalog(null);setStep(0);setAck(false);setPausing(false);setError('');setNotice(null);}
  function savePreset(name:string){setSettings(s=>({...s,presets:[{name,rules:structuredClone(normalizeOptions(options).rules!)},...s.presets.filter(p=>p.name!==name)].slice(0,30)}));setNotice('settingsSaved');}
  useEffect(()=>{
    if(!catalog)return;
    let active=true;
    const timer=setTimeout(()=>{void invoke<SelectionSummary>('selection_summary',{catalogId:catalog.id,options}).then(value=>{if(active)setSelection({key:selectionKey,summary:value});}).catch(()=>{if(active)setSelection({key:selectionKey,summary:null});});},120);
    return ()=>{active=false;clearTimeout(timer);};
  },[selectionKey]);
  const summary=selection?.key===selectionKey?selection.summary:null;
  const dates=summary?.dates??[];
  const footerStatus=step===4&&task?`${task.total_files.toLocaleString()} ${t('files')} · ${formatBytes(task.total_bytes)}`:busy==='scanning'?t('scanning'):!catalog?t('notScanned'):step===0&&!simple?`${catalog.file_count.toLocaleString()} ${t('files')} · ${formatBytes(catalog.bytes)}`:selection?.key!==selectionKey?t('selectionUpdating'):!summary?t('selectionUnavailable'):`${t('selected')} ${summary.files.toLocaleString()} ${t('files')} · ${formatBytes(summary.bytes)}`;
  const counts=summary??(!catalog&&!options.from&&!options.to?inventory:null);
  const filtered=useMemo(()=>preview?.rows.filter(r=>(!onlyIssues||r.issues.length>0)&&(!issueFilter||r.issues.some(value=>value.split('|')[0]===issueFilter))&&(r.source+' '+r.destination).toLowerCase().includes(search.toLowerCase()))||[],[preview,search,onlyIssues,issueFilter]);
  const filteredPreview=useMemo(()=>preview?{...preview,rows:filtered}:null,[preview,filtered]);
  const progress=task?phaseProgress(task):null;
  const pages=Math.max(1,Math.ceil(filtered.length/40));
  const warningEntries=Object.entries(preview?.warnings||{});
  const hasTimeWarnings=warningEntries.some(([key])=>['missing_date','missing_offset','timezone_mismatch','future_date','cannot_convert_timezone','quicktime_assumed_utc'].includes(key));
  const errorCode=error.split(':')[0];
  const issue=(value:string)=>{const [key,...rest]=value.split('|');return `${key in zh?t(key as Key):key}${rest.length?' · '+rest.join('|'):''}`;};
  const stat=(label:string,value:string,sub?:string)=><div className="stat"><span>{label}</span><strong>{value}</strong>{sub&&<small>{sub}</small>}</div>;
  const heading=(title:Key,_desc:Key)=><header className="page-heading"><h1>{t(title)}</h1></header>;
  return <div className="app-shell">
    <aside className="sidebar"><div className="brand" aria-label={t('appName')}><AppIcon className="brand-mark"/><div className="brand-name"><b>{settings.language==='zh'?'泊影':'Framemoor'}</b>{settings.language==='zh'&&<small>Framemoor</small>}</div></div>
      <div className="side-label">{t('workspace')}</div><nav aria-label={t('workspace')}>{visibleSteps.map(({label,index:i},position)=>{const Icon=icons[i];return <button key={label} className={`step-item ${step===i?'active':''}`} aria-current={step===i?'step':undefined} disabled={locked&&i!==step&&!(configuring&&(i===1||i===2))||i>0&&i<3&&!catalog&&!inventory||i===3&&!preview||i===4&&!task} onClick={()=>setStep(i)}><span className="step-icon">{i<step&&catalog?<Check size={18}/>:<Icon size={18}/>}</span><span><b>{t(label)}</b></span><span className="step-number">{String(position+1).padStart(2,'0')}</span></button>;})}</nav>
      <div className="history">
        <div className="side-label">{t('history')}</div>
        {history.length===0&&<p className="empty-history">{t('noTasks')}</p>}
        {history.length>4&&<button className="text-button" aria-expanded={showAllHistory} aria-controls="history-tasks" onClick={()=>setShowAllHistory(v=>!v)}>
          {t(showAllHistory?'showRecentTasks':'showAllTasks')}{!showAllHistory&&` (${history.length})`}
        </button>}
        <div id="history-tasks">{(showAllHistory?history:history.slice(0,4)).map(item=>{
          const title=item.content||(item.project!=='My Shoot'?item.project:'')||nameOf(item.source);
          return <button key={item.id} disabled={locked} onClick={()=>void openHistoryTask(item.id)}>
            <span className={`status-dot ${item.status}`}/><span><b title={title}>{title}</b>
              <small>{item.date.slice(0,10)}</small>
              <small>{t((item.status in zh?item.status:'failed') as Key)} · {item.total_files} {t('files')}{item.verification?.enabled===false?` · ${t('unverified')}`:''}</small>
            </span><ChevronRight size={14}/>
          </button>;
        })}</div>
      </div>
      <button className="sidebar-settings" aria-keyshortcuts="Meta+, Control+," onClick={()=>setSettingsOpen(true)}><SettingsIcon size={17}/>{t('settingsTitle')}</button><div className="sidebar-version">{version||'—'} <span>{t('offline')}</span></div>
    </aside>
    <section className="workspace"><div className="topbar"><div className="toolbar-title">{t('workspace')}{catalog&&<span>{nameOf(catalog.root)}</span>}</div><div className="view-switch" role="group" aria-label={t('importView')}>{(['simple','detailed'] as const).map(view=><button key={view} aria-pressed={simple===(view==='simple')} disabled={locked} onClick={()=>changeView(view)}>{t(view==='simple'?'simpleView':'detailedView')}</button>)}</div></div>
      {(verificationOff||taskUnverified)&&<div className="verification-warning" role="status"><CircleAlert size={20}/><div><strong>{t(warningNewTasks?'verificationOffNewTasks':'verificationOffBanner')}</strong><p>{t('verificationOffDetail')}</p></div></div>}
      <main ref={mainRef}><div className="content">
      {error&&<div role="alert" className="banner error"><CircleAlert size={19}/><div><b>{errorCode in zh?t(errorCode as Key):t('error')}</b>{!(errorCode in zh)&&<p>{t('diagnosticHint')}</p>}{error!==errorCode&&<details><summary>{t('details')}</summary><pre>{error}</pre></details>}{!(errorCode in zh)&&error===errorCode&&<details><summary>{t('details')}</summary><pre>{error}</pre></details>}</div><button aria-label={t('dismiss')} onClick={()=>setError('')}><X size={16}/></button></div>}
      {notice&&<div role="status" className="banner notice"><CheckCircle2 size={18}/><div>{t(notice)}</div><button aria-label={t('dismiss')} onClick={()=>setNotice(null)}><X size={16}/></button></div>}
      {busy==='scanning'&&<div className="scan-status" role="status"><LoaderCircle className="spin" size={18}/><span>{t('scanning')}</span><b>{scanProgress.done.toLocaleString()} / {scanProgress.total.toLocaleString()}</b><progress aria-label={t('scanning')} max={scanProgress.total||1} value={scanProgress.done}/><button className="text-button" disabled={cancelling} onClick={()=>void cancelScan()}>{t(cancelling?'cancellingScan':'cancelScan')}</button></div>}
      {step===0&&<>
        {heading(simple?'configure':'sourceTitle','sourceDesc')}
        <section className="panel source-form">
          <div className="folder-row"><label htmlFor="source-path">{t('sourceFolder')}</label><div className="folder-controls"><div className="path-field"><HardDrive size={17}/><input id="source-path" value={source} placeholder={t('sourcePlaceholder')} disabled={locked} onChange={e=>changeSource(e.target.value)}/></div><button className="secondary" disabled={locked} onClick={()=>void choose('source')}>{t('browse')}</button></div>{settings.sources.length>0&&<select aria-label={`${t('recent')} ${t('source')}`} value="" disabled={locked} onChange={e=>changeSource(e.target.value)}><option value="">{t('recent')}</option>{settings.sources.map(p=><option key={p}>{p}</option>)}</select>}</div>
          <div className="folder-row"><label htmlFor="destination-path">{t('destination')}</label><div className="folder-controls"><div className="path-field"><FolderOpen size={17}/><input id="destination-path" value={options.destination} placeholder={t('destinationPlaceholder')} disabled={locked} onChange={e=>patch({destination:e.target.value})}/></div><button className="secondary" disabled={locked} onClick={()=>void choose('destination')}>{t('browse')}</button></div>{settings.destinations.length>0&&<select aria-label={`${t('recent')} ${t('destination')}`} value="" disabled={locked} onChange={e=>patch({destination:e.target.value})}><option value="">{t('recent')}</option>{settings.destinations.map(p=><option key={p}>{p}</option>)}</select>}</div>
          <p className="hint">{t('sourceCopyHint')}</p>
        </section>

        <section className="locations"><div className="section-title"><h2>{t('volumes')}</h2><button className="text-button" disabled={refreshing||locked} onClick={()=>void refreshLocations()}><RefreshCw size={14} className={refreshing?'spin':''}/>{t('refreshDevices')}</button></div><div className="location-list">{locations.map(p=><button className={source===p?'chosen':''} key={p} disabled={locked} onClick={()=>changeSource(p)}><HardDrive size={21}/><span><b>{nameOf(p)}</b><small>{p}</small></span>{source===p?<Check size={17}/>:<Plus size={17}/>}</button>)}</div></section>

        {catalog&&<div className="inline-success"><CheckCircle2 size={18}/>{t('scanDone')} · {catalog.file_count.toLocaleString()} {t('files')} · {formatBytes(catalog.bytes)} · {catalog.cameras.join(', ')}</div>}
        {catalog&&<button className="text-button rescan-button" disabled={locked} onClick={()=>void scan()}><RefreshCw size={14}/>{t('rescan')}</button>}
        {simple&&<div className="simple-workspace"><SimpleImportOptions options={options} settings={settings} catalog={catalog} counts={counts} dates={summary?.dates} detailsRequest={detailsRequest} disabled={locked&&!configuring} onChange={patch} onSave={savePreset} onRemove={name=>setSettings(s=>({...s,presets:s.presets.filter(p=>p.name!==name),default_preset:s.default_preset===`saved:${name}`?'':s.default_preset}))}/>{(catalog||inventory)&&<DirectoryTree layout={layoutState.key===layoutKey?layoutState.value:null} destination={options.destination} waitingForScan={!catalog} error={layoutState.key===layoutKey&&layoutState.error?issue(layoutState.error):''} t={t}/>}</div>}

      </>}
      {step===1&&(catalog||inventory)&&<>
        {heading('filterTitle','filterDesc')}
        <div className="catalog-summary"><span className="camera-icon"><Image size={21}/></span><div><strong>{catalog?catalog.cameras.join(', ')||t('genericProfile'):nameOf(inventory!.root)}</strong><small>{catalog?(catalog.profile==='canon_r5m2'?t('canonProfile'):t('genericProfile')):t('preliminary')} · {(catalog?.file_count??inventory!.file_count).toLocaleString()} {t('files')}</small></div><b>{formatBytes(catalog?.bytes??inventory!.bytes)}</b></div>
        <section className="panel"><div className="section-title"><h2>{t('dateRange')}</h2><button className="text-button" onClick={()=>patch({from:'',to:''})}>{t('allDates')}</button></div><div className="two-col"><label>{t('from')}<input type="date" value={options.from} onChange={e=>patch({from:e.target.value})}/></label><label>{t('to')}<input type="date" value={options.to} onChange={e=>patch({to:e.target.value})}/></label></div><div className="date-chips">{dates.slice(-12).map(day=><button key={day} className={options.from===day&&options.to===day?'chosen':''} onClick={()=>patch({from:day,to:day})}>{day}</button>)}</div><p className="hint">{catalog?t('rangeHint'):t('datesPending')}</p></section>
        <section className="panel"><h2>{t('mediaType')}</h2><div className="media-options">{([{key:'photos',kind:'photo',icon:Image},{key:'videos',kind:'video',icon:Film},{key:'others',kind:'other',icon:ClipboardList}] as const).map(({key,kind,icon:Icon})=><label className={`media-option ${options[key]?'selected':''}`} key={key}><Icon size={22}/><span><b>{t(key)}</b><small>{counts?.[`${kind}_groups`].toLocaleString()??'—'} {t('groups')}</small></span><input type="checkbox" checked={options[key]} onChange={e=>patch({[key]:e.target.checked})}/></label>)}</div><p className="hint">{t('otherHint')}</p><div className="filter-bottom"><label className="check-label"><input type="checkbox" checked={options.unknown_dates} onChange={e=>patch({unknown_dates:e.target.checked})}/>{t('unknownDates')}</label><label className="inline-select">{t('codec')}<select aria-label={t('codec')} disabled={!catalog} value={catalog?options.codec:'__loading'} onChange={e=>patch({codec:e.target.value})}>{!catalog?<option value="__loading">{t('reading')}</option>:<><option value="">{t('allCodecs')}</option>{videoCodecChoices(catalog.codecs,options.codec).map(c=><option key={c} value={c}>{c==='RAW'?t('rawVideoCodecs'):c}</option>)}</>}</select></label></div></section>
        <section className="panel"><div className="section-title"><h2>{t('timeRules')}</h2></div><p className="hint">{t('timeHint')}</p><div className="time-modes"><label className="check-label"><input type="radio" name="time-mode" checked={options.time_mode==='camera'} onChange={()=>patch({time_mode:'camera'})}/>{t('cameraTime')}</label><label className="check-label"><input type="radio" name="time-mode" checked={options.time_mode==='location'} onChange={()=>patch({time_mode:'location'})}/>{t('locationTime')}</label></div><div className="two-col"><label>{t('timezone')}<input value={options.timezone} list="timezones" onChange={e=>patch({timezone:e.target.value})}/><datalist id="timezones">{['Australia/Melbourne','Australia/Sydney','Asia/Shanghai','Asia/Tokyo','Europe/London','America/Los_Angeles','UTC'].map(z=><option key={z}>{z}</option>)}</datalist></label><label>{t('shift')}<input type="number" min={-525600} max={525600} value={options.shift_minutes} onChange={e=>patch({shift_minutes:Number(e.target.value)})}/></label></div></section>
      </>}
      {step===2&&<>
        {heading('presetTitle','presetDesc')}
        <div className="preset-workspace"><div className="preset-controls">
        <PresetEditor verificationDisabled={verificationOff} options={options} presets={settings.presets} codecs={Array.from(new Set(catalog?.groups.flatMap(g=>g.files.map(f=>f.codec))||['RAW','JPEG','HEVC','H264','Canon_RAW']))} t={t} onChange={patch} onSave={savePreset} onRemove={name=>setSettings(s=>({...s,presets:s.presets.filter(p=>p.name!==name),default_preset:s.default_preset===`saved:${name}`?'':s.default_preset}))}/>
        </div><DirectoryTree layout={layoutState.key===layoutKey?layoutState.value:null} destination={options.destination} waitingForScan={!catalog} error={layoutState.key===layoutKey&&layoutState.error?issue(layoutState.error):''} t={t}/></div>
      </>}
      {step===3&&preview&&<>
        {heading(simple?'confirmImport':'previewTitle','previewDesc')}
        <div className="stats-row">{stat(t('selected'),`${preview.rows.length.toLocaleString()} ${t('files')}`,`${preview.groups.toLocaleString()} ${t('groups')} · ${formatBytes(preview.bytes)}`)}{stat(t('excluded'),preview.excluded_files.toLocaleString())}{stat(t('capacity'),formatBytes(preview.available_bytes),`${t('required')} ${formatBytes(preview.required_bytes)}`)}</div>
        <div className="destination-root"><FolderOpen size={16}/><span>{preview.destination}</span><span className="verification-summary">{t(verificationOff?'verificationOff':'verificationOn')}</span></div>
        {preview.blockers.length>0&&<section className="review-box blocked" role="alert"><h2><CircleAlert size={18}/>{t('blockers')} <span>{preview.blockers.length}</span></h2><ul>{preview.blockers.slice(0,blockerLimit).map((value,i)=><li key={i}>{issue(value)}</li>)}</ul>{preview.blockers.length>blockerLimit&&<button className="text-button" onClick={()=>setBlockerLimit(n=>n+30)}>{t('moreBlockers')} ({preview.blockers.length-blockerLimit})</button>}<div className="review-actions"><button className="text-button" onClick={()=>editConfiguration('rules')}>{t('editRules')}</button><button className="text-button" onClick={()=>editConfiguration('filters')}>{t('editFilters')}</button></div></section>}
        {warningEntries.length>0?<section className="review-box"><h2><CircleAlert size={18}/>{t('warnings')}<span>{warningEntries.reduce((n,[,count])=>n+count,0)}</span></h2><ul>{warningEntries.map(([key,count])=><li key={key}>{key==='generic_profile'?<span>{issue(key)}</span>:<button className="warning-filter" onClick={()=>{setOnlyIssues(true);setIssueFilter(key);setPreviewView('files');setPage(0);}}>{issue(key)}</button>}<b>{count}</b></li>)}</ul>{hasTimeWarnings&&<button className="text-button" onClick={()=>editConfiguration('filters')}>{t('adjustTime')}</button>}</section>:preview.blockers.length===0&&<div className="inline-success"><CheckCircle2 size={18}/>{t('noWarnings')}</div>}
        <section className="preview-browser"><div className="preview-toolbar"><div className="view-switch" role="group" aria-label={t('previewDisplay')}><button aria-pressed={previewView==='tree'} onClick={()=>setPreviewView('tree')}>{t('directoryView')}</button><button aria-pressed={previewView==='files'} onClick={()=>setPreviewView('files')}>{t('fileView')}</button></div><label className="check-label"><input type="checkbox" checked={onlyIssues} onChange={e=>{setOnlyIssues(e.target.checked);setIssueFilter('');setPage(0);}}/>{t('onlyIssues')}</label>{issueFilter&&<button className="issue-filter-chip" onClick={()=>{setIssueFilter('');setPage(0);}} aria-label={`${t('remove')}: ${issue(issueFilter)}`}>{issue(issueFilter)}<X size={13}/></button>}<div className="search-box"><Search size={16}/><input aria-label={t('search')} placeholder={t('search')} value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}}/></div></div>{previewView==='tree'?<DirectoryTree layout={filteredPreview} destination={preview.destination} waitingForScan={false} error="" t={t}/>:<div className="file-table"><table><thead><tr><th>{t('originalPath')}</th><th>{t('targetPath')}</th><th>{t('size')}</th></tr></thead><tbody>{filtered.slice(page*40,(page+1)*40).map((r,i)=><tr key={`${r.source}-${i}`}><td><div className="file-cell">{r.kind==='video'?<Film size={16}/>:r.kind==='photo'?<Image size={16}/>:<ClipboardList size={16}/>}<div><span title={r.source}>{r.source}</span><small>{r.original_time}</small></div></div></td><td><span className="target-path" title={r.destination}>{r.destination}</span><small>{r.resolved_time}{r.issues.length>0&&<em title={r.issues.map(issue).join('\n')}>{t('reviewBadge')}</em>}</small></td><td className="file-size">{formatBytes(r.bytes)}</td></tr>)}</tbody></table>{filtered.length===0&&<p className="empty-table">{t('emptySearch')}</p>}<div className="pagination"><span>{t('page')} {page+1} {t('of')} {pages}</span><button aria-label={t('back')} disabled={page===0} onClick={()=>setPage(p=>p-1)}><ChevronLeft size={17}/></button><button aria-label={t('next')} disabled={page+1>=pages} onClick={()=>setPage(p=>p+1)}><ChevronRight size={17}/></button></div></div>}</section>
        {warningEntries.length>0&&<label className="acknowledgement"><input type="checkbox" checked={ack} onChange={e=>setAck(e.target.checked)}/><span>{t('ack')}</span></label>}
      </>}
      {step===4&&task&&<>
        {heading(task.status==='complete'?(taskUnverified?'completeUnverified':'completeTitle'):task.status==='paused'?'pausedTitle':task.status==='failed'||task.status==='interrupted'?'failedTitle':'importTitle',task.status==='complete'?'completeDesc':task.status==='running'?'importDesc':'resumeHint')}
        <section className={`import-card ${task.status==='complete'?'finished':''}`}><div className="import-top"><div className="large-status">{task.status==='complete'?<CheckCircle2 size={36}/>:running?<LoaderCircle className="spin" size={32}/>:task.status==='paused'?<Pause size={32}/>:<CircleAlert size={32}/>}</div><div><h2>{t(taskUnverified&&task.phase==='complete'?'completeUnverified':taskUnverified&&task.phase==='publishing'?'publishingUnverified':(task.phase in zh?task.phase:'checking') as Key)}</h2></div><strong className="percent">{progress?.percent==null?'—':progress.percent}{progress?.percent!=null&&<span>%</span>}</strong></div><div className="phase-progress"><span>{t('currentStage')}</span><progress aria-label={t('currentStage')} max={100} value={progress?.percent??undefined}/></div><div className="import-stats">{stat(t('completedFiles'),`${task.completed_files} / ${task.total_files}`)}{stat(t(task.status==='complete'?'total':'transferred'),`${formatBytes(task.copied)} / ${formatBytes(task.total_bytes)}`)}</div>{!!task.verification_total&&running&&!taskUnverified&&<p className="verification-progress" role="status">{t('verificationProgress')} · {task.verification_done||0} / {task.verification_total}</p>}<div className="current-file"><span>{t(task.status==='complete'?'lastFile':'currentFile')}</span><code>{task.current_path||'—'}</code></div><div className="import-actions">{task.status==='complete'&&<button className="primary" onClick={()=>void openDestination()}><FolderOpen size={17}/>{t('openDestination')}</button>}{running?<button className="secondary" disabled={pausing} onClick={()=>void pause()}><Pause size={17}/>{pausing?t('pausing'):t('pause')}</button>:task.status!=='complete'&&<button className="primary" disabled={!!busy} onClick={()=>void resume()}><Play size={17}/>{task.status==='failed'?t('retry'):t('resume')}</button>}<button className="secondary" onClick={()=>void exportReport()}><FileCheck2 size={17}/>{t(taskUnverified?'exportUnverified':'export')}</button></div>{taskUnverified&&task.status==='complete'&&<p className="hint">{t('completeUnverifiedDetail')}</p>}{running&&<p className="hint">{t(taskUnverified?'pauseUnverifiedHint':'pauseHint')}{task.sleep_prevented&&` · ${t('sleepActive')}`}</p>}</section>
        {task.system_warning&&<p className="system-warning" role="status">{issue(task.system_warning)}</p>}
        {task.error&&<div className="banner error" role="alert"><CircleAlert size={18}/><div><b>{t('error')}</b><p>{t('diagnosticHint')}</p><details><summary>{t('details')}</summary><pre>{task.error}</pre></details></div></div>}
        <section className="panel import-details"><div><span>{t('sourceFolder')}</span><code>{task.preview.source}</code></div><div><span>{t('destination')}</span><code>{task.preview.destination}</code></div><div><span>{t('verificationMode')}</span><code>{t(taskUnverified?'verificationOff':'verificationOn')}</code></div>{!taskUnverified&&(task.verification_readers||0)>0&&<div><span>{t('verificationConcurrency')}</span><code>{task.verification_readers}{task.verification?.readers==null?` · ${t('automatic')}`:''}</code></div>}<div><span>{t('taskId')}</span><code>{task.id}</code></div></section>
      </>}
      </div></main>
      <footer className="actionbar"><div className="footer-status"><span className={`status-dot ${catalog?'complete':''}`}/>{footerStatus}</div><div className="footer-actions">{step>0&&step<4&&<button className="secondary" disabled={locked&&!configuring} onClick={()=>setStep(s=>simple?0:s-1)}><ArrowLeft size={16}/>{t('back')}</button>}{step===0&&!(simple&&catalog)&&<button className="primary" disabled={!loaded||!source||locked} onClick={()=>void scan()}>{busy?<LoaderCircle className="spin" size={17}/>:<Search size={17}/>} {busy==='scanning'?t('scanning'):t('scan')}<ArrowRight size={17}/></button>}{step===1&&<button className="primary" disabled={locked&&!configuring} onClick={()=>setStep(2)}>{t('next')}<ArrowRight size={17}/></button>}{(step===2||simple&&step===0&&!!catalog)&&<button className="primary" disabled={locked||!catalog||!options.destination} onClick={()=>void makePreview()}>{busy?<LoaderCircle className="spin" size={17}/>:<ClipboardList size={17}/>} {busy==='scanning'?t('scanning'):busy==='building'?t('building'):t('buildPreview')}<ArrowRight size={17}/></button>}{step===3&&<button className="primary" disabled={locked||!preview||preview.blockers.length>0||warningEntries.length>0&&!ack} onClick={()=>void begin()}><Download size={17}/>{t(verificationOff?'beginUnverified':'beginImport')}</button>}{step===4&&<button className="primary" disabled={locked} onClick={newImport}><Plus size={17}/>{t('newImport')}</button>}</div></footer>
    </section>
  <SettingsDialog open={settingsOpen} settings={settings} recommendation={recommendation} locked={locked} version={version} t={t} formatBytes={formatBytes} onChange={change=>setSettings(s=>({...s,...change}))} onClose={()=>setSettingsOpen(false)}/>
  </div>;
}
