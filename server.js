const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const util = require('node:util');
const monitor = require('./monitor');
const webPush = require('web-push');
const core = require('./lib/core');
const log = require('./lib/log');
const { readDonors: loadDonors } = require('./lib/donors');
const ws = require('./lib/workspace');
const { verificationState } = require('./lib/verification');
const { computeReadiness } = require('./lib/readiness');
const { buildSubmissionPackage, classifyChannel, funderBudget, proposalLetter } = require('./lib/submission');
const mailer = require('./lib/mailer');
const giftsLib = require('./lib/gifts');
const funders = require('./lib/funders');
const eligibility = require('./lib/eligibility');
const applicationFileLib = require('./lib/application-file');
const directorLib = require('./lib/director');
const directory = require('./lib/directory');
const siteStudy = require('./lib/site-study');
const standing = require('./lib/standing');
const funderCheck = require('./lib/funder-check');
const documentKit = require('./lib/document-kit');
const focus = require('./lib/focus');
const expectedWindows = require('./lib/expected-windows');
const cycles = require('./lib/cycles');
const { checkConsistency } = require('./lib/consistency');
const mergeLib = require('./lib/merge');
const profileLib = require('./lib/profile');
const { store } = require('./lib/store');
const qalbiLink = require('./lib/qalbi-link');
const caseFunding = require('./lib/case-funding');
const offsite = require('./lib/offsite');
const operations = require('./lib/operations');
const sendingNow = new Set();

const ROOT = __dirname;
const STATIC_ROOT = path.join(ROOT, 'dist');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, '.monitor-data');
const FILES_DIR = path.join(DATA_DIR, 'files');
const FILE_LIMIT = 15 * 1024 * 1024;
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const BACKUP_RECENT_LIMIT = 20;
const BACKUP_DAILY_RETENTION_DAYS = 30;
const PORT = Number(process.env.PORT) || 4173;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const LOGIN_ATTEMPT_TTL_MS = 15 * 60 * 1000;
const LOGIN_ATTEMPT_LIMIT = 8;
const LOGIN_ATTEMPT_MAX_ENTRIES = 10_000;
const COOKIE = 'qalbi_session';
const sessions = require('./lib/sessions').createSessions({ store, ttlMs: SESSION_TTL_MS });
const usageLib = require('./lib/usage');
const usage = usageLib.createUsage({ store });
const loginAttempts = new Map();
const taskStatusValues = new Set(['جديدة','قيد العمل','مكتملة','مؤجلة']);
const appStatusValues = new Set(['غير موثق في ملف المتابعة','لم يقدم','قيد التجهيز','تم التقديم','قيد المراجعة','مرفوض','مقبول']);
const staticTypes = {'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.svg':'image/svg+xml','.webmanifest':'application/manifest+json; charset=utf-8','.woff':'font/woff','.woff2':'font/woff2'};
let dbQueue = Promise.resolve();
let backupRunning = false;

function readDonors() { return loadDonors(DATA_DIR); }

// Text larger than this is gzipped when the browser accepts it (the opportunities list and the bundle are large).
const COMPRESS_MIN_BYTES=1024;
function acceptsGzip(req) { return /\bgzip\b/i.test(String(req?.headers?.['accept-encoding']||'')); }
function maybeGzip(req,body,headers) {
  if(!acceptsGzip(req)||body==null)return {body,headers};
  const buffer=Buffer.isBuffer(body)?body:Buffer.from(String(body));
  if(buffer.length<COMPRESS_MIN_BYTES)return {body,headers};
  return {body:zlib.gzipSync(buffer,{level:6}),headers:{...headers,'Content-Encoding':'gzip','Vary':'Accept-Encoding'}};
}
function send(res, status, body, headers={}) {
  const out=/^(?:application\/json|text\/)/.test(String(headers['Content-Type']||''))?maybeGzip(res.req,body,headers):{body,headers};
  res.writeHead(status, {'X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow','Cache-Control':'no-store',...out.headers});
  res.end(out.body);
}
function json(res,status,data,headers={}) { send(res,status,JSON.stringify(data),{'Content-Type':'application/json; charset=utf-8',...headers}); }
function cookieOptions(req,maxAge) {
  const secure = req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production';
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure?'; Secure':''}`;
}
function sessionFor(req) {
  const value = String(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(`${COOKIE}=`))?.slice(COOKIE.length+1);
  if (!value) return null;
  return sessions.get(value);
}
function sameOrigin(req) {
  const origin=req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}
async function bodyJson(req, limit=1_000_000) {
  // Collect bytes and decode once: decoding chunk by chunk corrupts Arabic characters split across chunks.
  let size=0;const chunks=[];
  for await (const chunk of req) { size+=chunk.length; if(size>limit) throw Object.assign(new Error('حجم الطلب أكبر من المسموح'),{status:413}); chunks.push(Buffer.from(chunk)); }
  const text=Buffer.concat(chunks).toString('utf8');
  let parsed;
  try { parsed=JSON.parse(text||'{}'); } catch { throw Object.assign(new Error('صيغة JSON غير صحيحة'),{status:400}); }
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Object.assign(new Error('صيغة JSON غير صحيحة'),{status:400});
  return parsed;
}
// The funder directory and the team's own funders are large and rarely edited: they live in their own document, so
// saving a task or an application writes the small workspace only. A part is written only when it changed.
const DIRECTORY_KEYS=['funderDirectory','customDonors'];
const SAVED=Symbol('saved');
const splitDb=db=>{const directory={},rest={};for(const [k,v] of Object.entries(db))(DIRECTORY_KEYS.includes(k)?directory:rest)[k]=v;return {directory,workspace:rest};};
async function readDb() {
  const [raw,dirRaw]=await Promise.all([store().readRaw('workspace'),store().readRaw('directory')]);
  if(raw===null&&dirRaw===null)return ws.emptyWorkspace();
  try {
    const db=ws.withDefaults({...(raw===null?{}:JSON.parse(raw)),...(dirRaw===null?{}:JSON.parse(dirRaw))});
    const parts=splitDb(db);
    // Before the first split write the directory is still inside the workspace: both parts count as unsaved.
    Object.defineProperty(db,SAVED,{value:{workspace:dirRaw===null?null:JSON.stringify(parts.workspace),directory:dirRaw===null?null:JSON.stringify(parts.directory)}});
    return db;
  }
  catch {
    log.error('workspace_unreadable',{store:store().kind});
    throw Object.assign(new Error('ملف بيانات العمل غير قابل للقراءة. لم يُعدَّل شيء؛ استعد آخر نسخة احتياطية سليمة.'),{status:503});
  }
}
async function writeDb(db) {
  const parts=splitDb(db),saved=db[SAVED]||{};
  // The directory first: if the process stops between the two writes, the read above still merges a complete set.
  for(const key of ['directory','workspace']){const text=JSON.stringify(parts[key]);if(text!==saved[key])await store().writeRaw(key,store().kind==='file'?JSON.stringify(parts[key],null,2):text);}
}
/**
 * Upgrades the stored workspace to the current schema once at start-up.
 * A full backup is taken first; nothing is deleted (invalid values go to _invalid).
 */
async function migrateStoredWorkspace() {
  let raw;
  try { const [text,dirText]=await Promise.all([store().readRaw('workspace'),store().readRaw('directory')]); if(text===null)return {migrated:false,reason:'no-workspace'}; raw={...JSON.parse(text),...(dirText===null?{}:JSON.parse(dirText))}; }
  catch(error) { log.error('workspace_migration_skipped',{reason:'unreadable',error}); return {migrated:false,reason:'unreadable'}; }
  const {db,changed,notes}=ws.migrateWorkspace(raw);
  if(!changed)return {migrated:false,reason:'up-to-date'};
  const safety=await createBackup({force:true});
  await mutateDb(current=>{const fresh=ws.migrateWorkspace(current).db;for(const key of Object.keys(current))delete current[key];Object.assign(current,fresh);});
  log.info('workspace_migrated',{toSchema:db.schemaVersion,notes,safetyBackup:safety.name});
  return {migrated:true,notes,safetyBackup:safety.name};
}
// Adds the funders confirmed in the December 2026 review once, after a safety backup.
// SEED_DISABLED=1 skips it (tests, or a team that wants an empty workspace).
// On the disk itself, not only in the system's memory, before anyone is told it is saved.
async function writeDurably(target,data) {
  const handle=await fs.open(target,'w',0o600);
  try{await handle.writeFile(data);await handle.sync();}finally{await handle.close();}
}
async function retireFile(stored) {
  if(!/^[\da-f-]{36}(-[\da-f]{12})?\.[a-z]+$/.test(stored))return;
  await fs.mkdir(path.join(FILES_DIR,'trash'),{recursive:true});
  await fs.rename(path.join(FILES_DIR,stored),path.join(FILES_DIR,'trash',stored)).catch(error=>{if(error.code!=='ENOENT')log.warn('file_retire_failed',{code:error.code});});
}
async function seedStoredWorkspace() {
  if(process.env.SEED_DISABLED==='1')return {applied:false,reason:'disabled'};
  const current=await readDb();
  if((current.seeds||[]).includes(funders.SEED_ID))return {applied:false,reason:'already-applied'};
  let fixedDonors;
  try{fixedDonors=await readDonors();}catch(error){log.warn('funder_seed_skipped',{reason:'donors_file_unreadable'});return {applied:false,reason:'donors-unreadable'};}
  const safety=await createBackup({force:true});
  const result=await mutateDb(db=>funders.applyFunderSeed(db,{fixedDonors,newId:()=>crypto.randomUUID()}));
  log.info('funder_seed_applied',{...result.added,safetyBackup:safety.name});
  return {...result,safetyBackup:safety.name};
}
/** Funders found in the December 2026 announcements review that the radar did not have; added once, after a backup. */
async function seedAnnouncedFunders() {
  if(process.env.SEED_DISABLED==='1'||((await readDb()).seeds||[]).includes(funders.ANNOUNCED_SEED_ID))return {applied:false};
  const fixedDonors=await readDonors(),safety=await createBackup({force:true});
  const result=await mutateDb(db=>funders.applyAnnouncedFunders(db,{fixedDonors}));
  log.info('announced_funders_applied',{...result.added,safetyBackup:safety.name});
  return result;
}
// Study files shipped in studies/*.jsonl are imported once at startup, the same way the «دراسة الموقع الرسمي» import does:
// a safety backup first, then only new or newer studies are saved; nothing else in the workspace changes.
const STUDIES_DIR=process.env.STUDIES_DIR||path.join(__dirname,'studies');
async function importBundledStudies() {
  if(process.env.SEED_DISABLED==='1')return {applied:false,reason:'disabled'};
  let names=[];
  try{names=(await fs.readdir(STUDIES_DIR)).filter(name=>/\.(jsonl|json)$/i.test(name)).sort();}catch(error){if(error.code!=='ENOENT')throw error;}
  if(!names.length)return {applied:false,reason:'no-files'};
  const files=await Promise.all(names.map(async name=>({name,text:await fs.readFile(path.join(STUDIES_DIR,name),'utf8')})));
  const parsed=siteStudy.parseStudyFiles(files);
  const dry=siteStudy.planStudyImport(await readDb(),parsed);
  if(!dry.items.some(item=>['new','updated'].includes(item.action))){log.info('funder_study_bundled_unchanged',{files:names.length,...dry.summary});return {applied:false,reason:'unchanged'};}
  const safety=await createBackup({force:true});
  const result=await mutateDb(db=>{
    const applied=siteStudy.applyStudyImport(db,siteStudy.planStudyImport(db,parsed),{fileNames:names});
    if(applied.changed)ws.addActivity(db,{type:'funder-directory',id:`study-${Date.now()}`,action:'import-study',summary:`استيراد دراسة المواقع الرسمية: ${applied.counts.added} دراسة جديدة، ${applied.counts.updated} تحديثًا`});
    return applied;
  });
  log.info('funder_study_imported_bundled',{files:names.length,...result.counts,safetyBackup:safety.name});
  return {applied:true,...result,safetyBackup:safety.name};
}
function backupName(date=new Date()) {
  const stamp=date.toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z');
  return `qalbi-backup-${stamp}.json.gz`;
}
async function listBackups() {
  let names=[];
  try { names=await fs.readdir(BACKUP_DIR); } catch(error) { if(error.code!=='ENOENT') throw error; }
  const files=await Promise.all(names.filter(name=>/^qalbi-backup-20\d{6}T\d{6}Z\.json\.gz$/.test(name)).map(async name=>{
    const info=await fs.stat(path.join(BACKUP_DIR,name));
    return {name,createdAt:info.mtime.toISOString(),bytes:info.size};
  }));
  return files.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
}
async function pruneBackups(now=new Date()) {
  const backups=await listBackups(),keep=new Set(backups.slice(0,BACKUP_RECENT_LIMIT).map(item=>item.name));
  const cutoff=now.getTime()-BACKUP_DAILY_RETENTION_DAYS*86400000,daily=new Set();
  for(const item of backups) {
    const created=Date.parse(item.createdAt);
    if(!Number.isFinite(created)||created<cutoff)continue;
    const day=item.createdAt.slice(0,10);
    if(daily.has(day))continue;
    daily.add(day);keep.add(item.name);
  }
  await Promise.all(backups.filter(item=>!keep.has(item.name)).map(item=>fs.unlink(path.join(BACKUP_DIR,item.name)).catch(()=>{})));
  return listBackups();
}
async function createBackup({force=false}={}) {
  if(backupRunning) throw Object.assign(new Error('يجري إنشاء نسخة احتياطية الآن.'),{status:409});
  backupRunning=true;
  try {
    await fs.mkdir(BACKUP_DIR,{recursive:true,mode:0o700});
    const date=new Date(), name=backupName(date), existing=await listBackups();
    const sameDay=item=>riyadhDate(new Date(item.createdAt))===riyadhDate(date);
    if(!force&&existing.some(sameDay))return {created:false,...existing.find(sameDay)};
    await dbQueue;
    const [workspace,opportunityMonitor,donors]=await Promise.all([
      readDb(),monitor.getBackupData(),readDonors()
    ]);
    const {files,filesSkipped}=await collectBackupFiles(workspace);
    const content=Buffer.from(JSON.stringify({version:1,createdAt:date.toISOString(),workspace,opportunityMonitor,donors,files,filesSkipped}));
    const compressed=zlib.gzipSync(content,{level:zlib.constants.Z_BEST_SPEED});
    const target=path.join(BACKUP_DIR,name),temp=`${target}.${process.pid}.${crypto.randomUUID()}.tmp`;
    await writeDurably(temp,compressed);
    await fs.rename(temp,target);
    await pruneBackups(date);
    return {created:true,...(await listBackups()).find(item=>item.name===name)};
  } finally { backupRunning=false; }
}
// Review item 37: the documents' attached files go into the backup too (up to BACKUP_FILES_MAX_MB, 200 by default;
// any left out are named in filesSkipped and logged), each with its SHA-256 so a restore can be checked.
async function collectBackupFiles(workspace) {
  const max=(Number(process.env.BACKUP_FILES_MAX_MB)||200)*1024*1024,files={},filesSkipped=[];let total=0;
  for(const doc of workspace.documents||[]){
    const stored=doc.file?.stored;
    if(!stored||!/^[\da-f-]{36}(-[\da-f]{12})?\.[a-z]+$/.test(stored)||files[stored])continue;
    let data;try{data=await fs.readFile(path.join(FILES_DIR,stored));}catch{filesSkipped.push({stored,reason:'missing'});continue;}
    if(total+data.length>max){filesSkipped.push({stored,reason:'size-limit'});continue;}
    total+=data.length;files[stored]={sha256:crypto.createHash('sha256').update(data).digest('hex'),data:data.toString('base64')};
  }
  if(filesSkipped.length)log.warn('backup_files_skipped',{count:filesSkipped.length,reasons:[...new Set(filesSkipped.map(f=>f.reason))]});
  return {files,filesSkipped};
}
/** Opens a backup (gzip bytes) and checks it could be restored: readable, the expected shape, every file intact. */
function verifyBackupBytes(bytes) {
  const problems=[];let parsed;
  try{parsed=JSON.parse(zlib.gunzipSync(bytes).toString('utf8'));}catch{return {ok:false,problems:['unreadable']};}
  if(parsed.version!==1||!ws.isPlainObject(parsed.workspace)||!ws.isPlainObject(parsed.opportunityMonitor))problems.push('shape');
  let files=0;
  for(const [stored,f] of Object.entries(parsed.files||{})){files++;const data=Buffer.from(String(f.data||''),'base64');if(crypto.createHash('sha256').update(data).digest('hex')!==f.sha256)problems.push(`file:${stored}`);}
  const referenced=(parsed.workspace?.documents||[]).filter(d=>d.file?.stored).length;
  return {ok:!problems.length,problems,files,referencedFiles:referenced,skipped:(parsed.filesSkipped||[]).length};
}
async function backupOffsiteAndVerify(result) {
  if(!result.created)return;
  const bytes=await fs.readFile(path.join(BACKUP_DIR,result.name));
  const local=verifyBackupBytes(bytes);
  log[local.ok?'info':'error']('backup_verified',{where:'local',name:result.name,ok:local.ok,files:local.files,referencedFiles:local.referencedFiles,skipped:local.skipped,problems:local.problems.slice(0,5)});
  if(!offsite.config().on){log.info('backup_offsite_off',{});return;}
  try{
    const up=await offsite.upload(result.name,bytes);
    log.info('backup_offsite_uploaded',{name:result.name,bytes:up.bytes});
    // Once a month, read the copy back from the bucket and check it as a restore would (the restore drill).
    if(riyadhDate().endsWith('-01')){const copy=verifyBackupBytes(await offsite.download(result.name));log[copy.ok?'info':'error']('backup_verified',{where:'offsite',name:result.name,ok:copy.ok,files:copy.files,problems:copy.problems.slice(0,5)});}
  }catch(error){log.error('backup_offsite_failed',{name:result.name,status:error.status||null,error});}
}
function scheduleBackups() {
  const run=async()=>{try{const result=await createBackup();log.info('scheduled_backup_checked',{created:result.created,name:result.name||null});await backupOffsiteAndVerify(result);}catch(error){log.error('scheduled_backup_failed',{error});}};
  setTimeout(run,30_000).unref();
  setInterval(run,24*60*60*1000).unref();
}
function mutateDb(fn) {
  // Another process wrote in between (deploy overlap): read the newer document and apply the change again, so
  // neither write is lost (review item 13).
  const job=dbQueue.then(async()=>{for(let attempt=1;;attempt++){const db=await readDb();const value=await fn(db);try{await writeDb(db);}catch(error){if(error.code!=='STORE_CONFLICT'||attempt>=3)throw error;continue;}await appendActivity(ws.takePendingEvents(db));return value;}});
  dbQueue=job.catch(()=>{});
  return job;
}
// Review item 35: the saved change's activity lines go to the append-only log. The change itself is already saved,
// so a failure here is logged loudly rather than undoing it.
async function appendActivity(events) {
  if(!events.length)return;
  try{await store().appendEvents(events);}catch(error){log.error('activity_log_append_failed',{count:events.length,error});}
}
/** Once, when the append-only log is empty: copies the workspace's existing activity window into it (oldest first). */
async function seedActivityLog() {
  return store().withLock('radar-activity-seed',async()=>{
    if((await store().readEvents({limit:1})).total>0)return 0;
    const old=((await readDb()).activity||[]).slice().reverse().map(e=>({...e,imported:true}));
    await store().appendEvents(old);
    if(old.length)log.info('activity_log_seeded',{count:old.length});
    return old.length;
  });
}
// Qalbi ⇄ Radar link (lib/qalbi-link.js). Off unless QALBI_RADAR_SECRET and QALBI_URL are set.
const qalbiSync=qalbiLink.createSync({readDb,mutateDb});
const ssoNonces=qalbiLink.createNonceStore();
/** Inside a gift write: an approved grant never changes from here; with the link on, queue what Qalbi should hear. */
function qalbiAfterGiftChange(db) {
  qalbiLink.assertDecidedUnchanged(db);
  if(qalbiLink.config().on)qalbiLink.reconcile(db);
}
/**
 * Inside an application write (item 4): takes the case link, receipt date, proof and any over-the-remaining decision from
 * the request, then refuses the save when the request is not linked to a case, asks more than the case still needs
 * without a named decision, or records money without a date and proof. Throwing leaves nothing saved.
 */
function applyCaseFunding(db,key,old,next,body,funderName) {
  const fields=caseFunding.receiptFields(body,old);
  if(fields.error)throw Object.assign(new Error(fields.error),{status:400});
  Object.assign(next,fields.values);
  if(funderName)next.funderName=text(funderName,160);
  const why=caseFunding.guard(db,key,next);
  if(why)throw Object.assign(new Error(why),{status:400,extra:{caseFunding:true}});
}
/** After an application write: Qalbi hears about received money on a case, and an approved grant never changes from here. */
function qalbiAfterApplicationChange(db) { qalbiAfterGiftChange(db); }
function kickQalbiFlush() { if(qalbiLink.config().on)qalbiSync.flush().catch(error=>log.error('qalbi_flush_failed',{error})); }
const { text, validDate, validWebUrl, validApplicationUrl, pickFields, canonicalUrl, normalizeName, riyadhDate } = core;
function isRecentManualVerification(value,maxDays=7) { return core.isRecentVerification(value,maxDays); }
function idOf(value) { return /^[1-9]\d{0,4}$/.test(String(value))?Number(value):null; }
function canonicalTaskTarget(type,id) {
  const value=String(id||'');
  if(type==='جهة دعم'&&/^[1-9]\d{0,4}$/.test(value))return `donor-${value}`;
  if(type==='مصدر رصد'&&/^[a-z\d-]{1,80}$/i.test(value))return `monitor-source-${value}`;
  if(type==='فرصة'&&/^[\da-f-]{36}$/i.test(value))return `manual-opportunity-${value.toLowerCase()}`;
  if(type==='فرصة مرصودة'&&/^[a-f\d]{20}$/i.test(value))return `monitored-opportunity-${value.toLowerCase()}`;
  return '';
}
/**
 * A non-negative amount: null when empty, NaN when not a plain number. Arabic digits and thousands
 * separators are accepted; money is kept to halalas (2 decimals) so totals never drift.
 */
function validAmount(value,{money=true}={}) {
  if(value===null||value===undefined)return null;
  if(typeof value==='number')return Number.isFinite(value)&&value>=0&&value<=1e12?(money?Math.round(value*100)/100:value):NaN;
  const raw=core.latinDigits(String(value)).replace(/[,٬\s]/g,'').replace('٫','.');
  if(!raw)return null;
  if(!/^\d+(?:\.\d+)?$/.test(raw)||Number(raw)>1e12)return NaN;
  return money?Math.round(Number(raw)*100)/100:Number(raw);
}
function conflict(message,extra={}) { return Object.assign(new Error(message),{status:409,extra}); }
/** Review item 12: an edit form sends the updatedAt it opened with; if someone saved the record since, refuse instead of overwriting their change. */
function assertFresh(old,b) { const base=typeof b?.baseUpdatedAt==='string'?b.baseUpdatedAt.trim():''; if(base&&old?.updatedAt&&String(old.updatedAt)!==base){log.info('edit_stale',{id:old.id});throw conflict('عدّل شخص آخر هذا السجل بعد أن فتحته. أغلق النافذة وافتحه من جديد لترى آخر نسخة، ثم أعد تعديلك.');} }
function newRecord(body, fields) { const item={id:crypto.randomUUID(),createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()}; for(const [key,max] of Object.entries(fields))item[key]=text(body[key],max); return item; }
function requestPath(req) { try{return decodeURIComponent(new URL(req.url,'http://localhost').pathname)}catch{return null} }
function fail(res,error) { json(res,error.status||500,{error:error.status?error.message:'تعذر إتمام العملية',...(error.extra||{})}); }
function loginClientIp(req) {
  const railwayIp=String(req.headers['x-real-ip']||'').trim();
  if(net.isIP(railwayIp))return railwayIp;
  const socketIp=String(req.socket.remoteAddress||'').trim();
  return net.isIP(socketIp)?socketIp:'unknown';
}
function pruneLoginAttempts(now=Date.now()) {
  for(const [ip,entry] of loginAttempts)if(entry.until<=now)loginAttempts.delete(ip);
}
function limited(ip) {
  const now=Date.now();
  let entry=loginAttempts.get(ip);
  if(entry&&entry.until<=now){loginAttempts.delete(ip);entry=null;}
  if(!entry) {
    if(loginAttempts.size>=LOGIN_ATTEMPT_MAX_ENTRIES) {
      const oldest=loginAttempts.keys().next().value;
      if(oldest!==undefined)loginAttempts.delete(oldest);
    }
    entry={count:0,until:now+LOGIN_ATTEMPT_TTL_MS};
  }
  if(entry.count>=LOGIN_ATTEMPT_LIMIT)return true;
  entry.count++;
  loginAttempts.set(ip,entry);
  return false;
}
setInterval(()=>pruneLoginAttempts(),60_000).unref();
function passwordMatches(candidate) {
  const expected=process.env.ADMIN_PASSWORD;
  if(!expected)return false;
  const a=Buffer.from(String(candidate));const b=Buffer.from(expected);
  return a.length===b.length&&crypto.timingSafeEqual(a,b);
}
function donorInput(body) {
  const name=text(body['الجهة'],160),website=text(body['رابط الموقع الرسمي'],500),monitorUrl=text(body['رابط مصدر الرصد'],500),application=text(body['رابط التقديم'],500),registration=text(body['رابط التسجيل'],500),status=text(body['نافذة مفتوحة الآن؟']||'غير محدد',40);
  const valid=Boolean(name&&(website||monitorUrl)&&['نعم','موسمي','لا','غير محدد'].includes(status)&&validDate(body['المتابعة القادمة'])&&[website,monitorUrl].every(validWebUrl)&&validApplicationUrl(application));
  return {valid,name,website,monitorUrl,application,registration,status};
}
// New donors start unverified: window/eligibility come from the team, never assumed.
function buildDonor(body,id,{name,website,monitorUrl,application,registration,status}) {
  return {id,'الجهة':name,'التصنيف':text(body['التصنيف'],100)||'جهة دعم جديدة','المدينة':text(body['المدينة'],100)||'غير محدد','مجالات الدعم':text(body['مجالات الدعم'],700),'ملاءمة قلبي':text(body['ملاءمة قلبي'],40)||'يحتاج تقييم','نوع الدعم':text(body['نوع الدعم'],300)||'غير محدد','طبيعة المسار':text(body['طبيعة المسار'],120)||'يحتاج تصنيف من المصدر الرسمي','طريقة الرصد':text(body['طريقة الرصد'],20)||'آلي','ملاحظة الرصد':text(body['ملاحظة الرصد'],500),'قناة التقديم':text(body['قناة التقديم'],200)||'حسب إعلان الجهة','دورة التقديم':text(body['دورة التقديم'],500)||'تحتاج تحققًا','الموعد النهائي':text(body['الموعد النهائي'],100)||'غير معلن','أبرز المتطلبات':text(body['أبرز المتطلبات'],2500)||'تحتاج تحققًا من المصدر الرسمي','الأولوية':text(body['الأولوية'],10)||'ج','الحالة':'بحث وتحقق','نافذة مفتوحة الآن؟':status,'المتابعة القادمة':text(body['المتابعة القادمة'],10),'المسؤول':text(body['المسؤول'],100),'الخطوة التالية':text(body['الخطوة التالية'],500)||'تحقق من أهلية الجمعية والنافذة والمتطلبات','المصدر/التحقق':text(body['المصدر/التحقق'],500)||'أضيفت إلى المرصد؛ تحتاج تحققًا من الفريق','رابط التقديم':application,'رابط التسجيل':registration,'رابط الموقع الرسمي':website,'رابط التقديم كما ورد':'','حالة التقديم':'غير موثق في ملف المتابعة','آخر تحقق':'','رابط مصدر الرصد':monitorUrl,'createdAt':new Date().toISOString()};
}
// ---- Funder directory («دليل الجهات المانحة») uploaded by the team as .xlsx.
const DIRECTORY_FILE_LIMIT = 10 * 1024 * 1024;
async function bodyBuffer(req, limit) {
  if(Number(req.headers['content-length'])>limit)throw Object.assign(new Error('الملف أكبر من المسموح (10 ميغابايت).'),{status:413});
  let size=0;const chunks=[];
  for await (const chunk of req) { size+=chunk.length; if(size>limit) throw Object.assign(new Error('الملف أكبر من المسموح (10 ميغابايت).'),{status:413}); chunks.push(Buffer.from(chunk)); }
  const buffer=Buffer.concat(chunks);
  if(buffer.length<4||buffer.readUInt32LE(0)!==0x04034b50)throw Object.assign(new Error('الملف ليس ملف Excel (xlsx). صدّر الدليل بصيغة xlsx ثم ارفعه.'),{status:400});
  return buffer;
}
function uploadName(req) { try { return text(decodeURIComponent(String(req.headers['x-file-name']||'')),160); } catch { return ''; } }
/** How each funder is (or is not) monitored, from the monitor's per-source state. */
function funderMonitorInfo(donor,records,sourceStates,bySourceUrl,{entry=null,teamUpdate={}}={}) {
  const {url,from}=siteStudy.monitoringUrl({donor,records:records||[],entry,teamUpdate});
  if(!url){
    const status=(records||[]).find(record=>record.website?.status==='needs-fix')?'needs-fix':(records||[]).some(record=>record.fields?.['حساب التواصل']||record.website?.status==='social')?'social-only':'no-site';
    return {status,url:''};
  }
  let source=sourceStates[`donor-${donor.id}`];
  let sharedWith='';
  if(!source){const key=core.canonicalUrl(url);source=bySourceUrl.get(key)||null;if(source)sharedWith=source.name;}
  if(!source)return {status:'not-scheduled',url};
  return {status:source.manualOnly?'manual':'monitored',failures:Number(source.consecutiveFailures)||0,lastError:source.lastError?String(source.lastError).slice(0,160):'',url,urlFrom:from,sourceId:source.id,tier:source.tier||'normal',sharedWith,lastAttemptAt:source.lastAttemptAt,lastSuccessAt:source.lastSuccessAt,lastResult:source.lastResult||(source.lastAttemptAt?(source.lastError?'error':'success'):'never-checked'),nextDueAt:source.nextDueAt};
}
/** A funder whose recorded scope leaves Riyadh out does so for its opportunities too, unless the announcement names the regions itself. */
async function withFunderScope(db,items) {
  const donors=await allDonorsWithUpdates(db),byDonor=directory.recordsByDonor(db),scopes=new Map();
  const scopeOf=donor=>{const id=String(donor.id);if(!scopes.has(id)){const records=byDonor.get(id)||[];scopes.set(id,funderCheck.geoScope(records,siteStudy.studyForRecords(db,records)?.study||null));}return scopes.get(id);};
  return items.map(item=>{
    if(!item.regionFit||item.regionFit.region||item.windowStatus==='مغلق')return item;
    const donor=donors.find(d=>item.sourceId===`donor-${d.id}`)||donors.find(d=>cycles.nameMatch(d['الجهة'],item.sourceName)===10),scope=donor&&scopeOf(donor);
    return scope?.excludesRiyadh?{...item,regionFit:{...item.regionFit,out:true,region:scope.label,funderScope:scope.text||scope.label}}:item;
  });
}
/** Directory records, each funder's tags and monitoring, and figures for the funders page. */
async function focusData(db) {
  const today=core.riyadhDate(),[view,donors,detected]=await Promise.all([directoryView(db),allDonorsWithUpdates(db),monitor.getOpportunities().catch(()=>[])]);
  const monitored=await withFunderScope(db,detected);
  const funders=donors.map(d=>({id:d.id,name:d['الجهة'],site:d['رابط الموقع الرسمي']||'',...view.funders[d.id]}));
  const apps=focus.collectApplications({donors,db,monitored});
  const cases=(db.needs||[]).filter(n=>n.qalbi?.code&&n.qalbi.state==='active'&&n.qalbi.missing!==true);
  const permits=((await monitor.getStatus().catch(()=>null))?.sources||[]).filter(item=>/^qalbi-permit-/.test(item.id));
  const alerts=focus.documentAlerts({documents:db.documents||[],kitKinds:view.kit.kinds,permits,today});
  const matches=focus.caseMatches({cases,funders});
  const rounds=cycles.allRounds(await monitor.getCycles().catch(()=>({})),db.manualOpportunities||[]);
  const cal=focus.calendar({donors,db,monitored,funders,alerts,cases,today,rounds});
  const steps=focus.todaySteps({apps,funders,alerts,matches,events:cal.events,expected:cal.expected,tasks:db.tasks||[],today});
  const pipe=focus.pipeline(apps);
  const [sourceHealth,changes]=await Promise.all([monitor.getSourceHealth().catch(()=>({sources:[]})),monitor.getChanges().catch(()=>[])]);
  const PREPARING=new Set(['قيد التجهيز','تم التحقق']);
  const prepared=[
    ...monitored.map(o=>({o,r:db.opportunityApplications?.[o.id]})).filter(x=>x.r&&PREPARING.has(x.r.status)).map(({o,r})=>({title:o.title,deadline:r.teamDeadline||o.deadline||'',owner:r.owner||''})),
    ...(db.manualOpportunities||[]).filter(m=>PREPARING.has(m.status)).map(m=>({title:m.title,deadline:m.deadline||'',owner:m.owner||''})),
  ];
  const attention=focus.attention({sources:sourceHealth.sources||[],changes,qalbi:qalbiLink.statusView(db),prepared,today});
  return {today,attention,steps,monthly:focus.monthlyLine({apps,gifts:db.gifts||[],needs:db.needs||[],today}),pipeline:pipe,calendar:cal,matches,alerts,
    counts:{apply:view.summary.standing.counts.apply||0,unverifiedApply:view.summary.standing.unverifiedCounts?.apply||0,fitHigh:view.summary.fit.high||0,cases:cases.length,applications:apps.length},
    shortlist:focus.shortlist(funders,apps),review:focus.reviewQueue(funders),monitorHealth:view.summary.monitorHealth,conflicts:view.summary.conflicts};
}
async function directoryView(db) {
  const donors=await allDonorsWithUpdates(db);
  const byDonor=directory.recordsByDonor(db);
  const [states,monitorStatus]=await Promise.all([monitor.getSourceStates().catch(()=>({bySourceId:{}})),monitor.getStatus().catch(()=>({sources:[]}))]);
  // «بابها مفتوح» and the opportunities page stay hidden until the automatic check has really succeeded recently.
  const monitorHealth=funderCheck.monitorHealth(monitorStatus);
  const bySourceUrl=new Map(Object.values(states.bySourceId||{}).filter(item=>item.url).map(item=>[core.canonicalUrl(item.url),item]));
  const fundersOut={};
  for(const donor of donors){
    const records=byDonor.get(String(donor.id))||[];
    const entry=siteStudy.studyForRecords(db,records);
    fundersOut[donor.id]={relevance:donor['ملاءمة قلبي']||'',tags:directory.tagsForRecords(records),monitor:funderMonitorInfo(donor,records,states.bySourceId||{},bySourceUrl,{entry,teamUpdate:db.donorUpdates?.[String(donor.id)]||{}}),directoryKeys:records.map(record=>record.key),
      ...(entry?{study:{...entry.study,importedAt:entry.importedAt,label:siteStudy.STUDY_LABEL,confirmation:siteStudy.studyConfirmation(donor,entry)}}:{})};
    fundersOut[donor.id].standing=standing.funderStanding({donor,study:entry?.study||null,monitorStatus:fundersOut[donor.id].monitor?.status,today:core.riyadhDate(),openVisible:true});
    const scope=funderCheck.geoScope(records,entry?.study||null);
    fundersOut[donor.id].scope=scope;
    // A funder whose scope leaves Riyadh out is not «يمكن التقديم الآن» for Qalbi, whatever its portal says.
    if(scope.excludesRiyadh&&fundersOut[donor.id].standing.key==='apply')fundersOut[donor.id].standing={...fundersOut[donor.id].standing,key:'closed',label:'لا تشمل الرياض',reason:`${scope.label}؛ بابها مفتوح لغيرنا`,next:'لا تقدّم إلا إن أكدت الجهة أنها تقبل جمعية في الرياض'};
    const gate=funderCheck.conditions(entry?.study||null,{scope});
    fundersOut[donor.id].check={...gate,conflicts:funderCheck.conflicts(records,entry?.study||null)};
    // Shown either way; «غير متحقق» until a named team member approves it (never counted, never «ملاءمة عالية»).
    fundersOut[donor.id].verification=funderCheck.funderVerification({study:entry?.study||null,confirmation:fundersOut[donor.id].study?.confirmation||null,review:db.fitReviews?.[String(donor.id)]||null,standing:fundersOut[donor.id].standing,conflicts:fundersOut[donor.id].check.conflicts});
  }
  const {records,imports}=directory.directoryOf(db);
  // Fit for Qalbi: from the study, the team's own priority, where the funder stands, and the documents it asks for.
  const kitFunders=donors.filter(d=>fundersOut[d.id].study?.requiredDocuments?.length).map(d=>({donorId:d.id,name:d['الجهة'],standing:fundersOut[d.id].standing?.key||'',requiredDocuments:fundersOut[d.id].study.requiredDocuments}));
  const kit=documentKit.documentKit({funders:kitFunders,documents:db.documents||[]}),kitById=new Map(kit.funders.map(f=>[String(f.id),f])),kindLabel=new Map(documentKit.KINDS.map(k=>[k.id,k.label]));
  for(const donor of donors){
    const f=fundersOut[donor.id],k=kitById.get(String(donor.id));
    f.fit=focus.fitOf({study:f.study||null,standing:f.standing,donor,kit:k,review:db.fitReviews?.[String(donor.id)]||null,gate:{...f.check,verified:f.verification.verified}});
    // Outside our region: last in «الأنسب لقلبي أولًا» and never above «ضعيفة» unless the team decided otherwise.
    if(f.scope?.excludesRiyadh&&!f.fit.review)f.fit={...f.fit,level:'low',label:'ملاءمة ضعيفة · لا تشمل الرياض',score:Math.min(f.fit.score,0)-50,cautions:[...(f.fit.cautions||[]),f.scope.label]};
    f.missingLabels=(k?.missing||[]).map(id=>kindLabel.get(id)||id);f.kitKnown=Boolean(k?.kinds?.length);
  }
  // «بابها مفتوح» and every other standing count include verified funders only; unverified ones are counted apart.
  const standingCounts=standing.countStanding(Object.values(fundersOut).filter(f=>f.verification.verified).map(f=>f.standing));
  const unverifiedCounts=standing.countStanding(Object.values(fundersOut).filter(f=>!f.verification.verified).map(f=>f.standing));
  const linked=[...byDonor.keys()].filter(id=>fundersOut[id]);
  const count=fn=>linked.filter(id=>fn(fundersOut[id])).length;
  const sites=new Map();for(const id of linked){const m=fundersOut[id].monitor;if(m.status==='monitored'&&m.sourceId)sites.set(m.sourceId,m.tier);}
  const summary={records:Object.keys(records).length,funders:linked.length,health:count(f=>f.tags.health),supportsCharities:count(f=>f.tags.supportsCharities),
    monitored:count(f=>f.monitor.status==='monitored'),monitoredSites:sites.size,monitoredByTier:Object.fromEntries([...directory.TIERS,'normal'].map(tier=>[tier,[...sites.values()].filter(value=>value===tier).length])),
    sharedSite:count(f=>f.monitor.sharedWith),needsFix:count(f=>f.monitor.status==='needs-fix'),socialOnly:count(f=>f.monitor.status==='social-only'),noSite:count(f=>f.monitor.status==='no-site'),notScheduled:count(f=>f.monitor.status==='not-scheduled')};
  const studied=linked.filter(id=>fundersOut[id].study),studyCount=fn=>studied.filter(id=>fn(fundersOut[id].study)).length;
  summary.monitorHealth=monitorHealth;
  summary.conflicts=Object.values(fundersOut).filter(f=>f.check?.conflicts?.length).length;
  summary.verification={verified:Object.values(fundersOut).filter(f=>f.verification.verified).length,unverified:Object.values(fundersOut).filter(f=>!f.verification.verified).length};
  summary.standing={total:donors.length,counts:standingCounts,unverifiedCounts,labels:standing.LABELS,next:standing.NEXT};
  summary.fit=['high','medium','low','unknown'].reduce((acc,level)=>({...acc,[level]:Object.values(fundersOut).filter(f=>f.fit.level===level).length}),{});
  summary.study={funders:studied.length,health:studyCount(x=>x.health==='yes'),treatment:studyCount(x=>x.treatment==='yes'),portal:studyCount(x=>x.channel==='portal'),openNow:studyCount(x=>x.openNow==='yes'),confirmed:studyCount(x=>x.confirmation?.confirmed),monitorUrl:count(f=>f.monitor.urlFrom==='study')};
  return {kit,provenance:directory.PROVENANCE,typoNote:directory.TYPO_NOTE,unverified:directory.UNVERIFIED,relevant:directory.RELEVANT,batch:monitor.DIRECTORY_BATCH,imports,studyImports:siteStudy.studiesOf(db).studyImports,summary,funders:fundersOut,records:Object.values(records)};
}
/** What an import of this file would do: the plan, and figures from applying it to a copy of the workspace. */
async function directoryPreview(db,parsed) {
  const fixed=await readDonors();
  const plan=directory.planImport(db,{fixedDonors:fixed,parsed});
  const copy=JSON.parse(JSON.stringify(db));
  directory.applyImport(copy,plan,{fixedDonors:fixed});
  const byDonor=directory.recordsByDonor(copy);
  const funderIds=[...new Set(plan.items.filter(item=>item.action!=='skipped').map(item=>directory.directoryOf(copy).records[item.key]?.donorId).filter(id=>id!==undefined).map(String))];
  const tags=funderIds.map(id=>directory.tagsForRecords(byDonor.get(id)||[]));
  // Monitoring figures from the monitor's own source list for the imported workspace (one source per site).
  const ids=new Set(funderIds),sourceList=monitor.buildSources(fixed,copy).filter(source=>source.donorId!==undefined&&ids.has(String(source.donorId))&&!source.manualOnly);
  const tiers=Object.fromEntries(directory.TIERS.map(tier=>[tier,sourceList.filter(source=>source.tier===tier).length]));
  const pick=(action,map,limit=60)=>plan.items.filter(item=>item.action===action).slice(0,limit).map(map);
  return {
    fileHash:plan.fileHash,summary:{...plan.summary,funders:funderIds.length,health:tags.filter(tag=>tag.health).length,supportsCharities:tags.filter(tag=>tag.supportsCharities).length,monitorTiers:tiers,monitoredSites:sourceList.length,batch:monitor.DIRECTORY_BATCH},
    nothingToDo:!plan.items.some(item=>['new','same-name','matched','updated'].includes(item.action)),
    matched:pick('matched',item=>({row:item.rowNumber,name:item.name,matchedName:item.matchedName,matchBy:item.matchBy})),
    sameName:pick('same-name',item=>({row:item.rowNumber,name:item.name,city:item.fields['المدينة']})),
    updated:pick('updated',item=>({row:item.rowNumber,name:item.name,changed:item.changed})),
    skipped:pick('skipped',item=>({row:item.rowNumber,name:item.name,reason:item.reason})),
    urlNeedsFix:plan.items.filter(item=>item.website.status==='needs-fix').map(item=>({row:item.rowNumber,name:item.name,raw:item.website.raw,note:item.website.note})),
    urlExtracted:plan.items.filter(item=>item.website.status==='extracted').map(item=>({row:item.rowNumber,name:item.name,raw:item.website.raw,url:item.website.url,note:item.website.note})),
    similar:plan.items.filter(item=>item.similarTo).map(item=>({row:item.rowNumber,name:item.name,similarTo:item.similarTo.name})),
    sampleNew:pick('new',item=>item.name,8),
  };
}
const STUDY_BODY_LIMIT=25*1024*1024;
/** What importing these study files would do (nothing is saved). */
function studyPreview(db,parsed) {
  const plan=siteStudy.planStudyImport(db,parsed);
  const pick=(action,map,limit=80)=>plan.items.filter(item=>item.action===action).slice(0,limit).map(map);
  const where=item=>item.line?`${item.file} · ${item.line}`:item.file;
  return {
    summary:plan.summary,nothingToDo:!plan.items.some(item=>['new','updated'].includes(item.action)),
    matchedByName:plan.items.filter(item=>['name','number-similar-name'].includes(item.matchBy)&&['new','updated','unchanged'].includes(item.action)).map(item=>({where:where(item),no:item.no,name:item.name,directoryName:item.directoryName,matchBy:item.matchBy})),
    updated:pick('updated',item=>({where:where(item),name:item.name,checkedAt:item.study.checkedAt})),
    older:pick('older',item=>({where:where(item),name:item.name,reason:item.reason})),
    skipped:pick('skipped',item=>({where:where(item),no:item.no||'',name:item.name||'',reason:item.reason}),200),
    siteProblems:plan.items.filter(item=>['new','updated','unchanged'].includes(item.action)&&item.study.siteStatus&&item.study.siteStatus!=='ok').slice(0,80).map(item=>({name:item.name,status:item.study.siteStatusRaw})),
    sampleNew:pick('new',item=>item.name,8),
  };
}
async function allDonorsWithUpdates(db,{withMerged=false}={}) {
  const all=[...await readDonors(),...(db.customDonors||[])].map(item=>({...item,...(db.donorUpdates?.[String(item.id)]||{})}));
  return withMerged?all:all.filter(item=>!item.mergedInto);
}
/**
 * Duplicate rules for manually entered opportunities: same canonical announcement
 * URL (ignoring scheme, www, tracking params, trailing slash), or same normalised
 * title from the same source, or an announcement the monitor already tracks.
 */
function manualOpportunityDuplicate(db,record,ignoreId,monitored=[]) {
  const url=canonicalUrl(record.opportunityUrl),title=normalizeName(record.title),sourceName=normalizeName(record.sourceName);
  const other=(db.manualOpportunities||[]).find(item=>item.id!==ignoreId&&((url&&canonicalUrl(item.opportunityUrl)===url)||(title&&normalizeName(item.title)===title&&normalizeName(item.sourceName)===sourceName)));
  if(other)return {duplicate:true,kind:'manual',existingId:other.id,message:`هذه الفرصة مسجلة من قبل: «${other.title}». حدّث السجل الموجود بدل إنشاء سجل جديد.`};
  const auto=url&&monitored.find(item=>canonicalUrl(item.opportunityUrl)===url);
  if(auto)return {duplicate:true,kind:'monitored',existingId:auto.id,message:`المرصد يتابع هذا الإعلان آليًا باسم «${auto.title}». افتحه من صندوق الفرص وسجّل التحقق والمرحلة عليه.`};
  return null;
}
function monitoredVerification(item,record,sourceStates) {
  const sourceId=item.sourceId||sourceStates.idForName(item.sourceName);
  return verificationState({kind:'auto',detectedWindowStatus:item.windowStatus,teamWindowStatus:record?.windowStatus,teamVerifiedBy:record?.windowVerifiedBy,teamVerifiedAt:record?.windowVerifiedAt,deadline:item.deadline,lastSeen:item.lastSeen,source:sourceStates.bySourceId[sourceId]||null,intervalHours:sourceStates.intervalHours});
}
function donorWindow(donor) {
  const listed=donor['نافذة مفتوحة الآن؟'];
  return listed==='نعم'?'مفتوح':listed==='لا'?'مغلق':listed==='موسمي'?'موسمي':'يحتاج تحقق';
}
/** Optional per-case cost and case count for a project; the cost needs its documented source. */
function caseFields(b) {
  const values={};
  if(Object.hasOwn(b,'costPerCase')){const v=validAmount(b.costPerCase);if(Number.isNaN(v))return {error:'تكلفة الحالة يجب أن تكون رقمًا.'};if(v!==null&&!(text(b.costSource,500)&&validDate(b.costSourceCheckedAt)&&text(b.costSourceCheckedAt,10)))return {error:'تكلفة الحالة تحتاج مصدر التكلفة وتاريخ التحقق.'};values.costPerCase=v;}
  if(Object.hasOwn(b,'caseCount')){const v=validAmount(b.caseCount,{money:false});if(Number.isNaN(v)||(v!==null&&!Number.isInteger(v)))return {error:'عدد الحالات يجب أن يكون عددًا صحيحًا.'};values.caseCount=v;}
  return {values};
}
/** Platform target and raised amounts: numbers; a raised amount needs its check date. */
function partnerAmounts(b) {
  const values={};
  for(const key of ['amountTarget','amountRaised'])if(Object.hasOwn(b,key)){const v=validAmount(b[key]);if(Number.isNaN(v))return {error:'المبالغ يجب أن تكون أرقامًا.'};values[key]=v;}
  if(values.amountRaised!==null&&values.amountRaised!==undefined&&!(validDate(b.raisedCheckedAt)&&text(b.raisedCheckedAt,10)))return {error:'سجّل تاريخ التحقق من المبلغ المجموع.'};
  if(!validWebUrl(b.listingUrl))return {error:'رابط الإدراج غير صالح.'};
  return {values};
}
/** Optional outcome fields on any application record; only sent fields change. */
function outcomeFields(b) {
  const values={};
  for(const key of ['requestedAmount','approvedAmount','receivedAmount'])if(Object.hasOwn(b,key)){const v=validAmount(b[key]);if(Number.isNaN(v))return {error:'المبالغ يجب أن تكون أرقامًا.'};values[key]=v;}
  if(Object.hasOwn(b,'decisionDate')){if(!validDate(b.decisionDate))return {error:'تاريخ القرار غير صالح.'};values.decisionDate=text(b.decisionDate,10);}
  for(const [key,max] of [['rejectionReason',500],['lessonLearned',1000]])if(Object.hasOwn(b,key))values[key]=text(b[key],max);
  return {values};
}
/** Requested / approved / received amounts and success rate per funder, from team-entered outcomes only. */
function outcomeSummary({db,donors,monitored}) {
  const rows=new Map();
  const add=(funder,record,link)=>{
    if(!record||!['تم التقديم','قيد المراجعة','مقبول','مرفوض'].includes(record.status))return;
    const key=normalizeName(funder)||'غير محدد',row=rows.get(key)||{funder:funder||'غير محدد',submitted:0,accepted:0,rejected:0,requested:0,approved:0,received:0,lessons:[],links:[]};
    row.submitted++;if(record.status==='مقبول')row.accepted++;if(record.status==='مرفوض')row.rejected++;
    for(const [field,target] of [['requestedAmount','requested'],['approvedAmount','approved'],['receivedAmount','received']])if(Number.isFinite(record[field]))row[target]+=record[field];
    if(record.rejectionReason||record.lessonLearned)row.lessons.push({reason:record.rejectionReason||'',lesson:record.lessonLearned||'',date:record.decisionDate||'',link});
    row.links.push(link);rows.set(key,row);
  };
  for(const donor of donors)add(donor['الجهة'],db.applications?.[String(donor.id)],`/organization.html?id=${donor.id}`);
  const byId=new Map(monitored.map(item=>[item.id,item]));
  for(const [id,record] of Object.entries(db.opportunityApplications||{}))add(byId.get(id)?.sourceName||'فرصة مرصودة',record,`/opportunities.html#auto-${encodeURIComponent(id)}`);
  for(const item of db.manualOpportunities||[])add(item.sourceName||item.title,item,`/opportunities.html#manual-${item.id}`);
  const funders=[...rows.values()].map(row=>{const decided=row.accepted+row.rejected;return {...row,decided,successRate:decided?Math.round(row.accepted/decided*100):null};}).sort((a,b)=>b.submitted-a.submitted);
  const total=funders.reduce((sum,row)=>({submitted:sum.submitted+row.submitted,accepted:sum.accepted+row.accepted,decided:sum.decided+row.decided,requested:sum.requested+row.requested,approved:sum.approved+row.approved,received:sum.received+row.received}),{submitted:0,accepted:0,decided:0,requested:0,approved:0,received:0});
  return {funders,total:{...total,successRate:total.decided?Math.round(total.accepted/total.decided*100):null}};
}
/** The funder record whose website or monitored page shares the opportunity's host. */
// Shared services (forms, drives, platforms) say nothing about which funder owns a link.
const GENERIC_HOSTS=/(^|\.)(google\.com|forms\.gle|goo\.gl|bit\.ly|microsoft\.com|office\.com|live\.com|sharepoint\.com|typeform\.com|jotform\.com|dropbox\.com|wetransfer\.com|linktr\.ee|x\.com|twitter\.com|linkedin\.com|instagram\.com|youtube\.com|whatsapp\.com|wa\.me|t\.me)$/i;
function funderForUrls(donors,urls) {
  const hosts=new Set(urls.map(core.urlHost).filter(host=>host&&!GENERIC_HOSTS.test(host)));
  return donors.find(donor=>[donor['رابط الموقع الرسمي'],donor['رابط مصدر الرصد'],donor['رابط التقديم']].map(core.urlHost).some(host=>host&&hosts.has(host)))||null;
}
/** The association's e-donation permit as the NCNP public page last showed it ('' if never checked). */
async function currentPermitStatus() {
  const status=await monitor.getStatus().catch(()=>({sources:[]}));
  const permit=(status.sources||[]).find(item=>item.id==='qalbi-permit-main');
  return permit?.permitStatus?`${permit.permitStatus}${permit.permitExpiryDate?` · ينتهي ${permit.permitExpiryDate}`:''}`:'';
}
/** Resolves an opportunity of any kind into one comparable view for readiness checks. */
async function opportunityView(kind,id,db) {
  if(kind==='auto'){
    const [items,sourceStates]=await Promise.all([monitor.getOpportunities(),monitor.getSourceStates()]);
    const item=items.find(x=>x.id===id);if(!item)return null;
    const record=db.opportunityApplications?.[id]||{};
    const funder=funderForUrls(await allDonorsWithUpdates(db),[item.sourceUrl,item.opportunityUrl,item.applicationUrl]);
    return {opportunity:{title:item.title,applicationUrl:item.applicationUrl,applicationMethod:item.applicationMethod,requirements:item.requirements,eligibility:item.eligibility,amount:item.amount,fitCategory:item.fitCategory,fitReason:item.fitReason,owner:record.owner,nextAction:record.nextAction,nextFollowup:record.nextFollowup,stage:record.status||'يحتاج تحقق'},needId:record.needId,funder,verification:monitoredVerification(item,record,sourceStates)};
  }
  if(kind==='manual'){
    const item=(db.manualOpportunities||[]).find(x=>x.id===id);if(!item)return null;
    const funder=funderForUrls(await allDonorsWithUpdates(db),[item.sourceUrl,item.opportunityUrl,item.applicationUrl,item.formUrl]);
    return {funder,opportunity:{title:item.title,applicationUrl:item.applicationUrl||item.formUrl,applicationMethod:item.applicationMethod,requirements:item.requirements,eligibility:item.eligibility,amount:item.amount,owner:item.owner,nextAction:item.nextAction,nextFollowup:item.nextFollowup,stage:item.status},needId:item.needId,verification:verificationState({kind:'manual',detectedWindowStatus:item.windowStatus,teamWindowStatus:item.windowStatus,teamVerifiedBy:item.windowVerifiedBy,teamVerifiedAt:item.windowVerifiedAt,deadline:item.deadline})};
  }
  if(kind==='donor'){
    const donor=(await allDonorsWithUpdates(db)).find(x=>String(x.id)===id);if(!donor)return null;
    const app=db.applications?.[id]||{};
    return {funder:donor,opportunity:{title:donor['الجهة'],applicationUrl:donor['رابط التقديم'],applicationMethod:donor['قناة التقديم'],channelText:donor['رابط التقديم كما ورد'],requirements:donor['أبرز المتطلبات'],eligibility:'',amount:'',owner:app.owner||donor['المسؤول'],nextAction:app.nextAction||donor['الخطوة التالية'],nextFollowup:app.nextFollowup||donor['المتابعة القادمة'],stage:app.status||donor['حالة التقديم']},needId:'',verification:verificationState({kind:'donor',detectedWindowStatus:donorWindow(donor),teamWindowStatus:donorWindow(donor),teamVerifiedBy:donor['آخر تحقق بواسطة الجمعية'],teamVerifiedAt:donor['آخر تحقق'],deadline:donor['الموعد النهائي']})};
  }
  return null;
}
// Writes back attached files the volume no longer has (an existing file is never overwritten); a file whose
// content does not match its recorded SHA-256 is skipped.
async function restoreBackupFiles(files) {
  let restored=0;
  if(!ws.isPlainObject(files))return 0;
  await fs.mkdir(FILES_DIR,{recursive:true});
  for(const [stored,f] of Object.entries(files)){
    if(!/^[\da-f-]{36}(-[\da-f]{12})?\.[a-z]+$/.test(stored))continue;
    const data=Buffer.from(String(f?.data||''),'base64');
    if(crypto.createHash('sha256').update(data).digest('hex')!==f?.sha256){log.warn('backup_file_mismatch',{});continue;}
    try{await fs.writeFile(path.join(FILES_DIR,stored),data,{mode:0o600,flag:'wx'});restored++;}catch(error){if(error.code!=='EEXIST')throw error;}
  }
  return restored;
}
async function restoreFromParsed(res,parsed,confirmed) {
  const sourceWorkspace=parsed?.workspace,monitorState=parsed?.opportunityMonitor;
  if(parsed?.version!==1||!ws.isPlainObject(sourceWorkspace)||!ws.isPlainObject(monitorState))return json(res,400,{error:'صيغة النسخة الاحتياطية غير مدعومة.'});
  const arrayFields=['manualOpportunities','customDonors','partners','tasks','needs','documents','pushSubscriptions','gifts'];
  const objectFields=['applications','opportunityApplications','donorUpdates','sourceReviews','pushEvents','fitReviews'];
  if(arrayFields.some(key=>sourceWorkspace[key]!==undefined&&!Array.isArray(sourceWorkspace[key]))||objectFields.some(key=>sourceWorkspace[key]!==undefined&&!ws.isPlainObject(sourceWorkspace[key])))return json(res,400,{error:'بنية بيانات العمل في النسخة غير صالحة.'});
  const {db:restoredWorkspace,notes}=ws.migrateWorkspace(sourceWorkspace);
  const counts={manualOpportunities:restoredWorkspace.manualOpportunities.length,customDonors:restoredWorkspace.customDonors.length,tasks:restoredWorkspace.tasks.length,needs:restoredWorkspace.needs.length,gifts:(restoredWorkspace.gifts||[]).length,documents:restoredWorkspace.documents.length,partners:restoredWorkspace.partners.length,monitoredOpportunities:Object.keys(monitorState.opportunities||{}).length};
  if(!confirmed)return json(res,200,{dryRun:true,counts,migrationNotes:notes,message:'معاينة فقط. أرسل confirm:true للاستعادة؛ تُنشأ نسخة أمان من البيانات الحالية أولًا.'});
  const safetyBackup=await createBackup({force:true});
  await monitor.restoreBackupData(monitorState,()=>mutateDb(db=>{const seeds=[...new Set([...(db.seeds||[]),...(restoredWorkspace.seeds||[])])];for(const key of Object.keys(db))delete db[key];Object.assign(db,restoredWorkspace,{seeds});ws.addActivity(db,{type:'backup',id:'restore',action:'restore',summary:`استعادة نسخة (نسخة الأمان: ${safetyBackup.name})`});return true;}));
  const filesRestored=await restoreBackupFiles(parsed.files);
  log.info('backup_restored',{counts,safetyBackup:safetyBackup.name,filesRestored});
  return json(res,200,{restored:true,safetyBackup:safetyBackup.name,counts,filesRestored,migrationNotes:notes});
}
async function api(req,res,pathName) {
  // Open access by the association's decision (7 Dec 2026): no login. Same-origin checks still apply to writes.
  // With the Qalbi link on, the radar is entered with the Qalbi admin login (SSO) only; ADMIN_PASSWORD applies only without the link.
  if(pathName==='/api/auth/status'&&req.method==='GET'){
    const link=qalbiLink.config();
    const mode=accessMode(link);
    if(mode==='open')return json(res,200,{authenticated:true,configured:true,open:true});
    if(mode==='password'){const session=sessionFor(req);return json(res,200,{authenticated:Boolean(session),configured:true,open:false,name:session?.name||'',via:session?.via||'',role:session?.role||'',roleLabel:RADAR_ROLES[session?.role]||'',passwordLogin:true});}
    const session=sessionFor(req);
    return json(res,200,{authenticated:Boolean(session),configured:true,open:false,name:session?.name||'',via:session?.via||'',role:session?.role||'',roleLabel:RADAR_ROLES[session?.role]||'',usageLog:seesUsage(session,mode),loginUrl:qalbiLink.loginUrl(link,'/'),passwordLogin:false,caseAdminUrl:link.on&&link.url&&session?.role==='admin'?`${link.url}/admin/cases`:''});
  }
  if(pathName==='/api/auth/login'&&req.method==='POST') {
    const ip=loginClientIp(req);
    if(limited(ip))return json(res,429,{error:'محاولات كثيرة. انتظر ١٥ دقيقة ثم أعد المحاولة.'});
    const body=await bodyJson(req);
    // One admin account for Qalbi and the radar: with the Qalbi link on, only the Qalbi login opens the radar.
    if(qalbiLink.config().on)return json(res,403,{error:'ادخل بحساب لوحة قلبي.',loginUrl:qalbiLink.loginUrl(qalbiLink.config(),'/')});
    if(!process.env.ADMIN_PASSWORD)return json(res,503,{error:'حساب الدخول غير مهيأ. راجع مسؤول المنصة.'});
    if(!passwordMatches(body.password))return json(res,401,{error:'كلمة المرور غير صحيحة.'});
    loginAttempts.delete(ip);
    const token=crypto.randomBytes(32).toString('base64url');
    await sessions.set(token,{role:'admin',name:'حساب الفريق',via:'password'});
    const secure=req.headers['x-forwarded-proto']==='https'||process.env.NODE_ENV==='production';
    return json(res,200,{authenticated:true},{'Set-Cookie':`${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_TTL_MS/1000}${secure?'; Secure':''}`});
  }
  if(pathName==='/api/auth/logout'&&req.method==='POST') {
    const cookie=String(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(`${COOKIE}=`));
    if(cookie)sessions.delete(cookie.slice(COOKIE.length+1));
    return json(res,200,{authenticated:false},{'Set-Cookie':cookieOptions(req,0)});
  }
  if(!sameOrigin(req))return json(res,403,{error:'مصدر الطلب غير مسموح.'});

  if(pathName==='/api/push/config'&&req.method==='GET') {
    const db=await readDb();
    return json(res,200,{publicKey:process.env.VAPID_PUBLIC_KEY||'',enabled:!!(process.env.VAPID_PUBLIC_KEY&&process.env.VAPID_PRIVATE_KEY),subscriptionCount:(db.pushSubscriptions||[]).length});
  }
  if(pathName==='/api/push/subscriptions'&&req.method==='POST') {
    if(!process.env.VAPID_PUBLIC_KEY||!process.env.VAPID_PRIVATE_KEY)return json(res,503,{error:'تنبيهات المتصفح غير مهيأة على الخادم.'});
    const body=await bodyJson(req),endpoint=text(body.endpoint,2000),p256dh=text(body.keys?.p256dh,200),auth=text(body.keys?.auth,200);
    let parsed;try{parsed=new URL(endpoint);}catch{}
    if(!parsed||parsed.protocol!=='https:'||!p256dh||!auth||!/^[A-Za-z0-9_-]{20,200}$/.test(p256dh)||!/^[A-Za-z0-9_-]{12,200}$/.test(auth))return json(res,400,{error:'بيانات اشتراك التنبيهات غير صالحة.'});
    const saved=await mutateDb(db=>{db.pushSubscriptions=db.pushSubscriptions||[];db.pushSubscriptions=db.pushSubscriptions.filter(item=>item.endpoint!==endpoint);db.pushSubscriptions.push({endpoint,keys:{p256dh,auth},createdAt:new Date().toISOString()});db.pushSubscriptions=db.pushSubscriptions.slice(-25);return db.pushSubscriptions.length;});
    return json(res,200,{saved:true,subscriptionCount:saved});
  }
  if(pathName==='/api/push/subscriptions'&&req.method==='DELETE') {
    const body=await bodyJson(req),endpoint=text(body.endpoint,2000);if(!endpoint)return json(res,400,{error:'عنوان الاشتراك غير موجود.'});
    const count=await mutateDb(db=>{db.pushSubscriptions=(db.pushSubscriptions||[]).filter(item=>item.endpoint!==endpoint);return db.pushSubscriptions.length;});
    return json(res,200,{removed:true,subscriptionCount:count});
  }

  if(pathName==='/api/directory'&&req.method==='GET')return json(res,200,await directoryView(await readDb()));
  // «اليوم»: the steps closest to money, the month in one line, the pipeline, the calendar and the case matches.
  // The monthly report for the board: the radar's month and Qalbi's totals (fetched over the link; omitted when off).
  if(pathName==='/api/board-report'&&req.method==='GET'){
    const params=new URL(req.url,'http://localhost').searchParams,today=core.riyadhDate();
    const month=/^\d{4}-(0[1-9]|1[0-2])$/.test(params.get('month')||'')?params.get('month'):today.slice(0,7);
    if(month>today.slice(0,7))return json(res,400,{error:'لا تقرير لشهر لم يأتِ بعد.'});
    const db=await readDb(),[view,donors,monitored]=await Promise.all([directoryView(db),allDonorsWithUpdates(db),monitor.getOpportunities().catch(()=>[])]);
    const funders=donors.map(d=>({id:d.id,name:d['الجهة'],...view.funders[d.id]}));
    const apps=focus.collectApplications({donors,db,monitored});
    const q=await qalbiLink.fetchMonthSummary(qalbiLink.config(),month);
    if(!q.ok&&q.reason!=='off')log.warn('board_report_qalbi_unavailable',{reason:q.reason});
    // Available now: funders whose door is open, plus monitored and recorded opportunities still open and not yet applied for.
    const appliedAuto=new Set(Object.entries(db.opportunityApplications||{}).filter(([,r])=>r.status&&!['لم يقدم','غير موثق في ملف المتابعة'].includes(r.status)).map(([id])=>id));
    // Opportunities open by their source count at once when they suit Qalbi; no approval is waited for. Funders still need theirs.
    const scoped=await withFunderScope(db,monitored);
    const openOpportunities={funders:funders.filter(funderCheck.countsAsOpen).length,unverifiedFunders:funders.filter(f=>f.standing?.key==='apply'&&!funderCheck.countsAsOpen(f)).length,monitored:scoped.filter(o=>{const r=db.opportunityApplications?.[o.id]||{};return !String(o.confidence||'').includes('دليل خدمات')&&!o.summary&&focus.isOpenWindow(o,r,today)&&focus.suitsQalbi(o,r)&&!appliedAuto.has(o.id);}).length,manual:(db.manualOpportunities||[]).filter(o=>focus.isOpenWindow(o,{},today)&&['مرصودة','قيد التجهيز','تم التحقق',''].includes(o.status||'')).length};
    openOpportunities.total=openOpportunities.funders+openOpportunities.monitored+openOpportunities.manual;
    return json(res,200,{...focus.boardReport({apps,gifts:db.gifts||[],needs:db.needs||[],funders,month,today,qalbi:q.ok?q.data:null,openOpportunities}),qalbiStatus:q.ok?'ok':q.reason==='off'?'off':'unavailable',generatedOn:today});
  }
  // «لوحة المدير التنفيذي»: the road to the first grant, early warnings, unknowns and this week's priorities. Read-only.
  if(pathName==='/api/director'&&req.method==='GET'){
    const db=await readDb(),today=core.riyadhDate(),[view,donors,monitored,permitStatus]=await Promise.all([directoryView(db),allDonorsWithUpdates(db),monitor.getOpportunities().catch(()=>[]),currentPermitStatus()]);
    const funders=donors.map(d=>({id:d.id,name:d['الجهة'],registration:d['حالة التسجيل لدى الجهة']||'غير معروف',...view.funders[d.id]}));
    const apps=focus.collectApplications({donors,db,monitored});
    const cases=(db.needs||[]).filter(n=>n.qalbi?.code&&n.qalbi.state==='active'&&n.qalbi.missing!==true);
    const alerts=focus.documentAlerts({documents:db.documents||[],kitKinds:view.kit.kinds,today});
    const out=directorLib.directorView({funders,apps,profile:profileLib.withProfileDefaults(db.organizationProfile),documents:db.documents||[],alerts,monitored,cases,activity:db.activity||[],today,context:{permitStatus}});
    log.info('director_view_built',{roadDone:out.roadDone,warnings:out.warnings.length,unknowns:out.unknowns.length,week:out.week.length});
    return json(res,200,out);
  }
  if(pathName==='/api/consistency'&&req.method==='GET'){
    const db=await readDb(),result=checkConsistency({db,donors:await allDonorsWithUpdates(db)});
    log.info('consistency_checked',{errors:result.errors,warnings:result.warnings});
    return json(res,200,result);
  }
  // «تحقق الجهات»: the official-site check of every funder, its result, and the funders the directory contradicts.
  if((pathName==='/api/funder-checks'||pathName==='/api/funder-checks.csv')&&req.method==='GET'){
    const db=await readDb(),view=await directoryView(db),donors=await allDonorsWithUpdates(db),byDonor=directory.recordsByDonor(db);
    const rows=donors.filter(d=>byDonor.has(String(d.id))).map(d=>funderCheck.reportRow({id:d.id,name:d['الجهة'],records:byDonor.get(String(d.id))||[],study:view.funders[d.id]?.study||null,fit:view.funders[d.id]?.fit}))
      .sort((a,b)=>Number(b.highReady)-Number(a.highReady)||b.conflicts.length-a.conflicts.length||String(a.name).localeCompare(String(b.name),'ar'));
    const summary=funderCheck.reportSummary(rows);
    log.info('funder_checks_built',{...summary,format:pathName.endsWith('.csv')?'csv':'json'});
    if(pathName.endsWith('.csv'))return send(res,200,funderCheck.reportCsv(rows),{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent('تحقق-الجهات.csv')}`,'Cache-Control':'no-store'});
    return json(res,200,{summary,monitorHealth:view.summary.monitorHealth,rows});
  }
  // How long a page took in the team's browser: timings and page/API names only, never content or who opened it.
  if(pathName==='/api/timing'&&req.method==='POST'){
    const b=await bodyJson(req,8000),ms=v=>Number.isFinite(Number(v))&&Number(v)>=0&&Number(v)<600000?Math.round(Number(v)):null;
    const page=/^[a-z-]{1,40}$/.test(String(b.page||''))?b.page:'other';
    const apis=(Array.isArray(b.apis)?b.apis:[]).slice(0,20).map(a=>({path:String(a?.path||'').split('?')[0].replace(/[^\w/.-]/g,'').slice(0,60),ms:ms(a?.ms)})).filter(a=>a.path.startsWith('/api/')&&a.ms!==null);
    log.info('page_timing',{page,ttfb:ms(b.ttfb),dom:ms(b.dom),ready:ms(b.ready),slowestApi:apis.sort((x,y)=>y.ms-x.ms)[0]||null,apis:apis.length,mobile:b.mobile===true});
    res.writeHead(204);return res.end();
  }
  // «متابعة العمليات»: every recorded change with who made it, each request's path, and the opportunities missed.
  if(pathName==='/api/operations'&&req.method==='GET'){
    const db=await readDb(),[donors,monitored]=await Promise.all([allDonorsWithUpdates(db),monitor.getOpportunities().catch(()=>[])]);
    const log35=await store().readEvents({limit:5000});
    return json(res,200,operations.operationsView({db,donors,monitored,today:core.riyadhDate(),events:log35.events,eventsTotal:log35.total}));
  }
  if(pathName==='/api/announcements'&&req.method==='GET')return json(res,200,cycles.archive(await monitor.getCycles(),(await readDb()).manualOpportunities||[],core.riyadhDate()));
  if(pathName==='/api/focus'&&req.method==='GET'){
    const data=await focusData(await readDb());
    log.info('focus_built',{steps:data.steps.length,events:data.calendar.events.length,cases:data.matches.length,alerts:data.alerts.length});
    return json(res,200,data);
  }
  if(pathName==='/api/focus/letter'&&req.method==='GET'){
    const params=new URL(req.url,'http://localhost').searchParams,db=await readDb(),view=await directoryView(db),donors=await allDonorsWithUpdates(db);
    const c=(db.needs||[]).find(n=>n.qalbi?.code&&String(n.id)===String(params.get('case'))),donor=donors.find(d=>String(d.id)===String(params.get('funder')));
    if(!c||!donor)return json(res,404,{error:'الحالة أو الجهة غير موجودة.'});
    const funder={id:donor.id,name:donor['الجهة'],study:view.funders[donor.id]?.study||null,conflicts:view.funders[donor.id]?.check?.conflicts||[]};
    log.info('case_letter_drafted',{funder:donor.id});
    // Same ask as the application file's budget: the funder's reference value caps it when it publishes one.
    const ask=applicationFileLib.budget({q:c.qalbi||{},unitCosts:donor.unitCosts,today:core.riyadhDate()});
    return json(res,200,{text:focus.caseLetter({c,funder,documents:db.documents||[],today:core.riyadhDate(),requested:ask.requested,gap:ask.gap})});
  }
  // «جهّز ملف التقديم كاملًا»: one case, one funder, everything in one printable file. Read-only; nothing is sent.
  if(pathName==='/api/application-file'&&req.method==='GET'){
    const params=new URL(req.url,'http://localhost').searchParams,db=await readDb(),[view,donors,permitStatus]=await Promise.all([directoryView(db),allDonorsWithUpdates(db),currentPermitStatus()]);
    const c=(db.needs||[]).find(n=>n.qalbi?.code&&String(n.id)===String(params.get('case'))),donor=donors.find(d=>String(d.id)===String(params.get('funder')));
    if(!c||!donor)return json(res,404,{error:'الحالة أو الجهة غير موجودة.'});
    const verification=view.funders[donor.id]?.verification||{verified:false,reasons:[]};
    const study=view.funders[donor.id]?.study||null,profile=profileLib.withProfileDefaults(db.organizationProfile),documents=db.documents||[],today=core.riyadhDate();
    const verdict=eligibility.opportunityVerdict({opportunity:{requirements:[...(study?.requiredDocuments||[]),donor['أبرز المتطلبات']||''].join('\n'),windowStatus:donorWindow(donor)},funderCodes:String(donor['شروط الأهلية']||'').split(',').map(x=>x.trim()).filter(Boolean),profile,documents,context:{permitStatus,registrationStatus:donor['حالة التسجيل لدى الجهة']||'غير معروف'}});
    const file=applicationFileLib.applicationFile({c,donor,study,conflicts:view.funders[donor.id]?.check?.conflicts||[],profile,documents,verdict,today});
    log.info('application_file_built',{funder:donor.id,ready:file.ready,todo:file.todo.length,attachments:file.attachments.length});
    return json(res,200,{...file,verification});
  }
  if(pathName==='/api/document-kit'&&req.method==='GET'){
    const db=await readDb(),view=await directoryView(db),donors=await allDonorsWithUpdates(db),names=new Map(donors.map(d=>[String(d.id),d['الجهة']]));
    const funders=Object.entries(view.funders).filter(([,f])=>f.study?.requiredDocuments?.length).map(([id,f])=>({donorId:Number(id),name:names.get(String(id))||f.study.name,standing:f.standing?.key||'',requiredDocuments:f.study.requiredDocuments,applicationUrl:f.study.applicationUrl,officialSite:f.study.officialSite,checkedAt:f.study.checkedAt}));
    const kit=documentKit.documentKit({funders,documents:db.documents||[]});
    log.info('document_kit',{funders:kit.summary.funders,kinds:kit.summary.kinds,ready:kit.summary.ready});
    return json(res,200,kit);
  }
  if(pathName==='/api/standing'&&req.method==='GET'){const view=await directoryView(await readDb()),id=new URL(req.url,'http://localhost').searchParams.get('id');if(id!==null){const funder=view.funders[id];return funder?json(res,200,{standing:funder.standing}):json(res,404,{error:'الجهة غير موجودة.'});}return json(res,200,view.summary.standing);}
  if(pathName==='/api/directory/preview'&&req.method==='POST'){
    const parsed=directory.parseDirectory(await bodyBuffer(req,DIRECTORY_FILE_LIMIT));
    return json(res,200,await directoryPreview(await readDb(),parsed));
  }
  // The team's import: the same file again, after the preview. A safety backup is taken first; existing funders
  // are never changed (rows that match them are attached as «من الدليل»); re-importing the same file changes nothing.
  if(pathName==='/api/directory/import'&&req.method==='POST'){
    const parsed=directory.parseDirectory(await bodyBuffer(req,DIRECTORY_FILE_LIMIT)),fileName=uploadName(req),fixed=await readDonors();
    const dryPlan=directory.planImport(await readDb(),{fixedDonors:fixed,parsed});
    if(!dryPlan.items.some(item=>['new','same-name','matched','updated'].includes(item.action)))return json(res,200,{changed:false,counts:{unchanged:dryPlan.summary.unchanged,skipped:dryPlan.summary.skipped},message:'لا جديد في الملف: كل صفوفه مستوردة من قبل بالقيم نفسها.'});
    const safety=await createBackup({force:true});
    const result=await mutateDb(db=>{
      const plan=directory.planImport(db,{fixedDonors:fixed,parsed});
      const applied=directory.applyImport(db,plan,{fileName,fixedDonors:fixed});
      if(applied.changed)ws.addActivity(db,{type:'funder-directory',id:plan.fileHash.slice(0,12),action:'import',summary:`استيراد دليل الجهات: ${applied.counts.created} جهة جديدة، ${applied.counts.attached} صفًا أُلحق بجهات موجودة، ${applied.counts.updated} تحديثًا`});
      return applied;
    });
    log.info('funder_directory_imported',{...result.counts,safetyBackup:safety.name});
    return json(res,200,{...result,safetyBackup:safety.name});
  }
  // «دراسة الموقع الرسمي»: the website study files (JSON Lines or a JSON array), sent as {files:[{name,text}]}.
  // Preview first; the import attaches each study to its directory record and never changes the funder's own fields.
  if(pathName==='/api/directory/study/preview'&&req.method==='POST'){
    const parsed=siteStudy.parseStudyFiles((await bodyJson(req,STUDY_BODY_LIMIT)).files);
    return json(res,200,studyPreview(await readDb(),parsed));
  }
  if(pathName==='/api/directory/study/import'&&req.method==='POST'){
    const body=await bodyJson(req,STUDY_BODY_LIMIT),parsed=siteStudy.parseStudyFiles(body.files),fileNames=(body.files||[]).map(file=>text(file?.name,160));
    const dry=siteStudy.planStudyImport(await readDb(),parsed);
    if(!dry.items.some(item=>['new','updated'].includes(item.action)))return json(res,200,{changed:false,counts:{unchanged:dry.summary.unchanged,older:dry.summary.older,skipped:dry.summary.skipped},message:'لا جديد: كل الدراسات في الملفات محفوظة من قبل بالقيم نفسها، أو لم تطابق جهة في الدليل.'});
    const safety=await createBackup({force:true});
    const result=await mutateDb(db=>{
      const plan=siteStudy.planStudyImport(db,parsed);
      const applied=siteStudy.applyStudyImport(db,plan,{fileNames});
      if(applied.changed)ws.addActivity(db,{type:'funder-directory',id:`study-${Date.now()}`,action:'import-study',summary:`استيراد دراسة المواقع الرسمية: ${applied.counts.added} دراسة جديدة، ${applied.counts.updated} تحديثًا`});
      return applied;
    });
    log.info('funder_study_imported',{...result.counts,safetyBackup:safety.name});
    return json(res,200,{...result,safetyBackup:safety.name});
  }
  // The team settles a funder's fit for Qalbi when the official site leaves it undecided (or overrides it). DELETE clears it.
  const fitMatch=pathName.match(/^\/api\/donors\/(\d+)\/fit$/);
  if(fitMatch&&(req.method==='PUT'||req.method==='DELETE')){
    const donorId=idOf(fitMatch[1]),body=req.method==='PUT'?await bodyJson(req):{};
    if(!donorId)return json(res,404,{error:'الجهة غير موجودة.'});
    // Signed in through Qalbi: the decision carries the person's own name, not one typed on the device.
    const actor=ws.actorStore.getStore();
    const level=text(body.level,10),by=actor?.via==='qalbi'&&actor.name?text(actor.name,100):text(body.by,100),note=text(body.note,500);
    if(req.method==='PUT'&&!focus.REVIEW_LEVELS.includes(level))return json(res,400,{error:'اختر مستوى الملاءمة.'});
    const saved=await mutateDb(async db=>{
      const donor=(await allDonorsWithUpdates(db)).find(item=>Number(item.id)===donorId);if(!donor)return null;
      db.fitReviews=db.fitReviews||{};
      if(req.method==='DELETE')delete db.fitReviews[String(donorId)];
      else db.fitReviews[String(donorId)]={level,by,note,at:core.riyadhDate()};
      ws.addActivity(db,{type:'donor',id:String(donorId),action:req.method==='DELETE'?'fit-cleared':'fit',summary:text(donor['الجهة'],160)});
      return db.fitReviews[String(donorId)]||{cleared:true};
    });
    if(!saved)return json(res,404,{error:'الجهة غير موجودة.'});
    log.info('fit_review_saved',{donorId,level:level||null,cleared:req.method==='DELETE'});
    return json(res,200,saved);
  }
  // Two records of the same funder: the team keeps one. The other is hidden (never deleted) and its links move over.
  if(pathName==='/api/donors/merge'&&req.method==='POST'){
    const body=await bodyJson(req),keepId=idOf(body.keep),mergeId=idOf(body.merge),by=text(body.by,100);
    if(!keepId||!mergeId||keepId===mergeId)return json(res,400,{error:'اختر جهتين مختلفتين: الجهة التي تبقى والجهة المكررة.'});
    if(!by)return json(res,400,{error:'اكتب اسم من قرر الدمج.'});
    const all=await allDonorsWithUpdates(await readDb());
    if(!all.some(d=>Number(d.id)===keepId)||!all.some(d=>Number(d.id)===mergeId))return json(res,404,{error:'إحدى الجهتين غير موجودة أو مدموجة من قبل.'});
    const safety=await createBackup({force:true});
    const result=await mutateDb(async db=>{
      const donors=await allDonorsWithUpdates(db);
      const keep=donors.find(d=>Number(d.id)===keepId),merge=donors.find(d=>Number(d.id)===mergeId);
      if(!keep||!merge)return null;
      const moved=mergeLib.mergeDonors(db,{keep,merge,by,today:core.riyadhDate()});
      ws.addActivity(db,{type:'donor',id:String(keepId),action:'merge',summary:text(`دمج «${merge['الجهة']}» في «${keep['الجهة']}»`,160)});
      return moved;
    });
    if(!result)return json(res,404,{error:'إحدى الجهتين غير موجودة.'});
    log.info('donors_merged',{keepId,mergeId,...result,safetyBackup:safety.name});
    return json(res,200,{...result,safetyBackup:safety.name});
  }
  if(pathName==='/api/donors/duplicates'&&req.method==='GET'){
    const db=await readDb();
    return json(res,200,mergeLib.duplicateGroups(await allDonorsWithUpdates(db),directory.recordsByDonor(db)));
  }
  // A team member confirms a funder's details: sets «آخر تحقق» (the same fields the full update form uses).
  const verifyMatch=pathName.match(/^\/api\/donors\/(\d+)\/verify$/);
  if(verifyMatch&&req.method==='POST'){
    const donorId=idOf(verifyMatch[1]),body=await bodyJson(req),by=text(body.by,100),note=text(body.note,2000);
    if(!donorId)return json(res,404,{error:'الجهة غير موجودة.'});
    if(!by)return json(res,400,{error:'اكتب اسم من تحقق من بيانات الجهة.'});
    const saved=await mutateDb(async db=>{
      const donor=(await allDonorsWithUpdates(db)).find(item=>Number(item.id)===donorId);if(!donor)return null;
      const checkedOn=core.riyadhDate();
      db.donorUpdates=db.donorUpdates||{};
      const updates={'آخر تحقق':checkedOn,'آخر تحقق بواسطة الجمعية':by,'آخر مراجعة مصدر':checkedOn,'مراجعة المصدر بواسطة':'تحقق فريق الجمعية',...(note?{'ملاحظة التحقق':note}:{}),updatedAt:new Date().toISOString()};
      db.donorUpdates[String(donorId)]={...(db.donorUpdates[String(donorId)]||{}),...updates};
      ws.addActivity(db,{type:'donor',id:String(donorId),action:'verify',summary:text(donor['الجهة'],160)});
      return updates;
    });
    return saved?json(res,200,saved):json(res,404,{error:'الجهة غير موجودة.'});
  }
  if(pathName==='/api/donors'&&req.method==='GET') {
    const db=await readDb();
    return json(res,200,await allDonorsWithUpdates(db));
  }
  if(pathName==='/api/donors'&&req.method==='POST') {
    const body=await bodyJson(req),input=donorInput(body);
    if(!input.valid)return json(res,400,{error:'أدخل اسم الجهة ورابطًا رسميًا صالحًا، وتحقق من حالة النافذة والتاريخ.'});
    const fixed=await readDonors();
    const record=await mutateDb(db=>{
      const all=[...fixed,...(db.customDonors||[])].map(item=>({...item,...(db.donorUpdates?.[String(item.id)]||{})})).filter(item=>!item.mergedInto);
      const duplicate=ws.findDuplicateDonor(all,{'الجهة':input.name,'رابط الموقع الرسمي':input.website});
      if(duplicate)throw conflict(`الجهة مسجلة من قبل باسم «${duplicate['الجهة']}»؛ حدّث سجلها بدل إنشاء سجل جديد.`,{existingId:duplicate.id});
      const id=Math.max(31,...all.map(item=>Number(item.id)||0))+1;
      const donor=buildDonor(body,id,input);
      db.customDonors=db.customDonors||[];db.customDonors.push(donor);ws.addActivity(db,{type:'donor',id:String(id),action:'create',summary:input.name});return donor;
    });
    return json(res,201,record);
  }
  // Bulk import of donor records (e.g. from donors.json) into the workspace, under team control:
  // dry run by default; {"confirm":true} writes after a safety backup. Duplicates are skipped, never merged.
  if(pathName==='/api/donors/import'&&req.method==='POST') {
    const body=await bodyJson(req,5_000_000);
    if(!Array.isArray(body.records)||body.records.length>2000)return json(res,400,{error:'أرسل records كمصفوفة (حتى 2000 جهة).'});
    const fixed=await readDonors();
    const plan=db=>{
      const all=[...fixed,...(db.customDonors||[])].map(item=>({...item,...(db.donorUpdates?.[String(item.id)]||{})})).filter(item=>!item.mergedInto);
      let nextId=Math.max(31,...all.map(item=>Number(item.id)||0))+1;
      const accepted=[],skipped=[];
      body.records.forEach((record,index)=>{
        const input=donorInput(record||{});
        if(!input.valid)return skipped.push({index,name:input.name,reason:'بيانات غير مكتملة أو روابط غير صالحة'});
        const duplicate=ws.findDuplicateDonor([...all,...accepted],{'الجهة':input.name,'رابط الموقع الرسمي':input.website});
        if(duplicate)return skipped.push({index,name:input.name,reason:`مكررة مع «${duplicate['الجهة']}»`,existingId:duplicate.id});
        accepted.push(buildDonor(record,nextId++,input));
      });
      return {accepted,skipped};
    };
    if(body.confirm!==true){const preview=plan(await readDb());return json(res,200,{dryRun:true,wouldAdd:preview.accepted.length,skipped:preview.skipped,sample:preview.accepted.slice(0,5).map(item=>item['الجهة'])});}
    const safety=await createBackup({force:true});
    const result=await mutateDb(db=>{const {accepted,skipped}=plan(db);db.customDonors=[...(db.customDonors||[]),...accepted];ws.addActivity(db,{type:'donor',id:'import',action:'import',summary:`استيراد ${accepted.length} جهة`});return {added:accepted.length,skipped};});
    log.info('donors_imported',{added:result.added,skipped:result.skipped.length});
    return json(res,200,{dryRun:false,safetyBackup:safety.name,...result});
  }
  const donorUpdateMatch=pathName.match(/^\/api\/donors\/(\d+)$/);
  if(donorUpdateMatch&&req.method==='PUT') {
    const donorId=idOf(donorUpdateMatch[1]), records=await readDonors(),db=await readDb();
    if(!donorId||(!records.some(record=>record.id===donorId)&&!(db.customDonors||[]).some(record=>record.id===donorId)))return json(res,404,{error:'الجهة غير موجودة.'});
    const body=await bodyJson(req),fields={'الأولوية':10,'ملاءمة قلبي':300,'نافذة مفتوحة الآن؟':40,'الموعد النهائي':100,'دورة التقديم':500,'أبرز المتطلبات':2500,'رابط التقديم':500,'رابط التسجيل':500,'رابط الموقع الرسمي':500,'رابط مصدر الرصد':500,'مجالات الدعم':700,'نوع الدعم':300,'طبيعة المسار':120,'طريقة الرصد':20,'ملاحظة الرصد':500,'قناة التقديم':200,'المصدر/التحقق':500,'المتابعة القادمة':10,'المسؤول':100,'الخطوة التالية':500};
    const reviewer=text(body['تم التحقق بواسطة'],100),verificationUrl=text(body['رابط مصدر التحقق'],500);
    if(!['أ','ب','ج'].includes(text(body['الأولوية'],10))||!['نعم','موسمي','لا','غير محدد'].includes(text(body['نافذة مفتوحة الآن؟'],40))||(!verificationUrl&&!text(body['المصدر/التحقق'],500))||!validDate(body['المتابعة القادمة'])||!validApplicationUrl(body['رابط التقديم'])||!validWebUrl(body['رابط التسجيل'])||!validWebUrl(body['رابط الموقع الرسمي'])||!validWebUrl(body['رابط مصدر الرصد'])||!validWebUrl(verificationUrl))return json(res,400,{error:'تحقق من أولوية الجهة وحالة النافذة والمصدر الرسمي والروابط وموعد المتابعة.'});
    const updates=Object.fromEntries(Object.entries(fields).map(([key,max])=>[key,text(body[key],max)]));
    updates['رابط مصدر التحقق']=verificationUrl;
    // Optional fields (older forms do not send them): kept unless sent.
    if(Object.hasOwn(body,'حالة التسجيل لدى الجهة')){const reg=text(body['حالة التسجيل لدى الجهة'],40);if(!funders.REGISTRATION_STATUSES.includes(reg))return json(res,400,{error:'حالة التسجيل لدى الجهة غير معروفة.'});updates['حالة التسجيل لدى الجهة']=reg;}
    for(const [key,max] of [['صاحب الحساب في البوابة',100],['النمط السابق',300],['النطاق الجغرافي',100]])if(Object.hasOwn(body,key))updates[key]=text(body[key],max);
    const checkedOn=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Riyadh'}).format(new Date());
    const original=records.find(record=>record.id===donorId)||(db.customDonors||[]).find(record=>record.id===donorId)||{};
    const current={...original,...(db.donorUpdates?.[String(donorId)]||{})};
    const evidenceFields=['نافذة مفتوحة الآن؟','الموعد النهائي','دورة التقديم','أبرز المتطلبات','رابط التقديم','رابط التسجيل','رابط الموقع الرسمي','رابط مصدر الرصد','مجالات الدعم','نوع الدعم','طبيعة المسار','طريقة الرصد','ملاحظة الرصد','قناة التقديم','المصدر/التحقق'];
    const sourceChanged=evidenceFields.some(key=>text(current[key],fields[key]||500)!==text(body[key],fields[key]||500))||text(current['رابط مصدر التحقق'],500)!==verificationUrl||text(current['ملاحظة التحقق'],2000)!==text(body['ملاحظة التحقق'],2000);
    if(reviewer){
      updates['آخر تحقق']=checkedOn;
      updates['آخر تحقق بواسطة الجمعية']=reviewer;
      updates['آخر مراجعة مصدر']=checkedOn;
      updates['مراجعة المصدر بواسطة']='تحقق فريق الجمعية';
    } else if(sourceChanged){
      updates['آخر تحقق']='';
      updates['آخر تحقق بواسطة الجمعية']='';
      updates['آخر مراجعة مصدر']=checkedOn;
      updates['مراجعة المصدر بواسطة']='مراجعة مصدر رسمي';
    } else {
      updates['آخر تحقق']=current['آخر تحقق']||'';
      updates['آخر تحقق بواسطة الجمعية']=current['آخر تحقق بواسطة الجمعية']||'';
      updates['آخر مراجعة مصدر']=current['آخر مراجعة مصدر']||'';
      updates['مراجعة المصدر بواسطة']=current['مراجعة المصدر بواسطة']||'';
    }
    updates['ملاحظة التحقق']=text(body['ملاحظة التحقق'],2000);
    updates.updatedAt=new Date().toISOString();
    await mutateDb(db=>{db.donorUpdates=db.donorUpdates||{};db.donorUpdates[String(donorId)]={...(db.donorUpdates[String(donorId)]||{}),...updates};ws.addActivity(db,{type:'donor',id:String(donorId),action:reviewer?'verify':'update',summary:text(original['الجهة'],160)});});
    return json(res,200,updates);
  }
  if(pathName==='/api/profile'&&req.method==='GET')return json(res,200,profileLib.withProfileDefaults((await readDb()).organizationProfile));
  if(pathName==='/api/profile/facts'&&req.method==='PUT'){
    const body=await bodyJson(req);
    const result=await mutateDb(db=>{const profile=profileLib.withProfileDefaults(db.organizationProfile);const input=profileLib.factsInput(body,profile.facts);if(input.error)return input;profile.facts=input.facts;db.organizationProfile=profile;ws.addActivity(db,{type:'profile',id:'facts',action:'update',summary:'بيانات الجمعية الأساسية'});return {profile};});
    return result.error?json(res,400,{error:result.error}):json(res,200,result.profile);
  }
  const answerMatch=pathName.match(/^\/api\/profile\/answers\/([a-z\d-]{1,40})$/);
  if(answerMatch&&req.method==='PUT'){
    const body=await bodyJson(req);
    const result=await mutateDb(db=>{const profile=profileLib.withProfileDefaults(db.organizationProfile);const index=profile.answers.findIndex(item=>item.key===answerMatch[1]);if(index<0)return null;profile.answers[index]=profileLib.answerInput(body,profile.answers[index]);db.organizationProfile=profile;ws.addActivity(db,{type:'profile',id:answerMatch[1],action:'update',summary:profile.answers[index].label});return profile.answers[index];});
    return result?json(res,200,result):json(res,404,{error:'الإجابة غير موجودة.'});
  }
  if(pathName==='/api/profile/impact'&&req.method==='POST'){
    const input=profileLib.impactInput(await bodyJson(req));if(input.error)return json(res,400,{error:input.error});
    const item=await mutateDb(db=>{const profile=profileLib.withProfileDefaults(db.organizationProfile);const record={id:crypto.randomUUID(),...input.item,createdAt:new Date().toISOString()};profile.impact.unshift(record);db.organizationProfile=profile;ws.addActivity(db,{type:'profile',id:record.id,action:'create',summary:record.label});return record;});
    return json(res,201,item);
  }
  const impactMatch=pathName.match(/^\/api\/profile\/impact\/([\da-f-]{36})$/i);
  if(impactMatch&&req.method==='DELETE'){
    const ok=await mutateDb(db=>{const profile=profileLib.withProfileDefaults(db.organizationProfile);const removed=profile.impact.find(item=>item.id===impactMatch[1]);if(!removed)return false;profile.impact=profile.impact.filter(item=>item.id!==impactMatch[1]);db.organizationProfile=profile;ws.addActivity(db,{type:'profile',id:removed.id,action:'delete',summary:removed.label});return true;});
    return ok?json(res,200,{deleted:true}):json(res,404,{error:'المؤشر غير موجود.'});
  }
  // One readiness line per opportunity (auto, manual) and per funder, for the cards. Read-only.
  if(pathName==='/api/verdicts'&&req.method==='GET'){
    const db=await readDb(),[items,donors,permitStatus]=await Promise.all([monitor.getOpportunities(),allDonorsWithUpdates(db),currentPermitStatus()]);
    const profile=profileLib.withProfileDefaults(db.organizationProfile),documents=db.documents||[];
    const codesOf=donor=>String(donor?.['شروط الأهلية']||'').split(',').map(x=>x.trim()).filter(Boolean);
    const verdict=(opportunity,donor)=>eligibility.opportunityVerdict({opportunity,funderCodes:codesOf(donor),profile,documents,context:{permitStatus,registrationStatus:donor?.['حالة التسجيل لدى الجهة']||'غير معروف'}});
    const out={auto:{},manual:{},donor:{}};
    for(const item of items){const record=db.opportunityApplications?.[item.id]||{};out.auto[item.id]=verdict({...item,windowStatus:record.windowStatus||item.windowStatus},funderForUrls(donors,[item.sourceUrl,item.opportunityUrl,item.applicationUrl]));}
    for(const item of db.manualOpportunities||[])out.manual[item.id]=verdict(item,funderForUrls(donors,[item.sourceUrl,item.opportunityUrl,item.applicationUrl,item.formUrl]));
    for(const donor of donors)out.donor[donor.id]=verdict({requirements:donor['أبرز المتطلبات'],windowStatus:donorWindow(donor),deadline:donor['الموعد النهائي']},donor);
    const all=[...Object.values(out.auto),...Object.values(out.manual)];
    log.info('verdicts_built',{opportunities:all.length,ready:all.filter(v=>v.level.startsWith('ready')).length});
    return json(res,200,out);
  }
  const eligibilityMatch=pathName.match(/^\/api\/eligibility\/donor\/(\d+)$/);
  if(eligibilityMatch&&req.method==='GET'){
    const db=await readDb(),donor=(await allDonorsWithUpdates(db)).find(item=>String(item.id)===eligibilityMatch[1]);
    if(!donor)return json(res,404,{error:'الجهة غير موجودة.'});
    const codes=String(donor['شروط الأهلية']||'').split(',').map(item=>item.trim()).filter(Boolean);
    const permitStatus=await currentPermitStatus();
    const checks=funders.evaluateEligibility(codes,profileLib.withProfileDefaults(db.organizationProfile),{permitStatus,registrationStatus:donor['حالة التسجيل لدى الجهة']||'غير معروف',today:core.riyadhDate()});
    return json(res,200,{donorId:donor.id,checks,ready:checks.length>0&&checks.every(item=>item.status==='جاهز'),missing:checks.filter(item=>item.status!=='جاهز').length,note:'مطابقة مع بيانات الجمعية المسجلة؛ تُراجع مع شروط الجهة الرسمية قبل التقديم.'});
  }
  if(pathName==='/api/workspace'&&req.method==='GET'){
    // Push subscription keys and delivery bookkeeping stay on the server.
    // Funder records (customDonors, donorUpdates, funderDirectory) come once from /api/donors and /api/directory,
    // and review/profile bookkeeping has its own routes: none of it is sent again with every page.
    const {pushSubscriptions,pushEvents,qalbiGrants,qalbiLink:qalbiLinkState,customDonors,donorUpdates,funderDirectory,fitReviews,organizationProfile,sourceReviews,seeds,...workspace}=await readDb();
    return json(res,200,{...workspace,pushSubscriptionCount:(pushSubscriptions||[]).length});
  }
  const sourceReviewMatch=pathName.match(/^\/api\/source-reviews\/([a-z\d-]{1,80})$/i);
  if(sourceReviewMatch&&req.method==='PUT') {
    const sourceId=sourceReviewMatch[1],body=await bodyJson(req),reviewer=text(body.reviewer,100),result=text(body.result,40),notes=text(body.notes,2000),nextReviewDate=text(body.nextReviewDate,10);
    const allowedResults=new Set(['لا يوجد تحديث','رُصد إعلان جديد','متابعة مع الجهة','تعذر التحقق']);
    const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Riyadh'}).format(new Date());
    if(!reviewer||!allowedResults.has(result)||!validDate(nextReviewDate)||!nextReviewDate||nextReviewDate<today)return json(res,400,{error:'أدخل اسم المراجع ونتيجة واضحة وموعد المراجعة القادمة.'});
    if(!notes)return json(res,400,{error:'اكتب ما راجعته أو ملخص الإعلان أو سبب المتابعة حتى تبقى نتيجة الفحص قابلة للمراجعة.'});
    const sourceStatus=await monitor.getStatus(),source=sourceStatus.sources.find(item=>item.id===sourceId);
    if(!source)return json(res,404,{error:'مصدر الرصد غير موجود.'});
    if(!source.manualOnly&&!source.error)return json(res,409,{error:'هذا المصدر يعمل آليًا حاليًا؛ استخدم نتيجة الفحص الآلي.'});
    const checkedAt=new Date().toISOString(),review={sourceId,sourceName:source.name,sourceUrl:source.url,result,reviewer,notes,nextReviewDate,checkedAt};
    const saved=await mutateDb(db=>{
      db.sourceReviews=db.sourceReviews||{};db.tasks=db.tasks||[];db.sourceReviews[sourceId]=review;ws.addActivity(db,{type:'source-review',id:sourceId,action:'review',summary:result});
      const related=db.tasks.filter(task=>task.relatedType==='مصدر رصد'&&String(task.relatedId)===sourceId&&task.status!=='مكتملة');
      const donorId=sourceId.match(/^donor-([1-9]\d{0,4})$/)?.[1],donorRelated=donorId?db.tasks.filter(task=>task.relatedType==='جهة دعم'&&String(task.relatedId)===donorId&&task.status!=='مكتملة'):[];
      const reviewOwner=related[0]?.owner||donorRelated[0]?.owner||'';
      const createdTasks=[];
      const addTask=(title,dueDate,taskNotes)=>{const task=newRecord({title,relatedType:'مصدر رصد',relatedId:sourceId,dueDate,owner:reviewOwner,status:'جديدة',notes:taskNotes},{title:180,relatedType:30,relatedId:80,dueDate:10,owner:100,status:50,notes:2000});db.tasks.unshift(task);createdTasks.push(task);};
      if(result==='رُصد إعلان جديد'){
        const capture=related.shift();
        if(capture){capture.title=`سجّل الفرصة الجديدة من المصدر: ${source.name}`.slice(0,180);capture.status='قيد العمل';capture.dueDate=today;capture.notes=`سُجلت مراجعة بشرية بواسطة ${reviewer}. أضف الإعلان ورابطه إلى صندوق الفرص، ثم تحقق من الموعد والأهلية.\n${notes}\nالمصدر: ${source.url}`;capture.updatedAt=checkedAt;}
        else addTask(`سجّل الفرصة الجديدة من المصدر: ${source.name}`,today,`سُجلت مراجعة بشرية بواسطة ${reviewer}. أضف الإعلان ورابطه إلى صندوق الفرص، ثم تحقق من الموعد والأهلية.\n${notes}\nالمصدر: ${source.url}`);
      }
      for(const task of related){task.status='مكتملة';task.completedAt=checkedAt;task.notes=[task.notes,`نتيجة المراجعة ${today} · ${reviewer}: ${result}`,notes].filter(Boolean).join('\n');}
      if(nextReviewDate)addTask(`مراجعة يدوية للمصدر: ${source.name}`,nextReviewDate,`مراجعة متابعة مجدولة. آخر نتيجة ${today}: ${result}${notes?`\n${notes}`:''}\nالمصدر: ${source.url}`);
      return {review,completedTaskCount:related.filter(task=>task.status==='مكتملة').length,createdTasks};
    });
    return json(res,200,saved);
  }
  if(pathName==='/api/backup'&&req.method==='GET') {const [workspace,opportunityMonitor,donors]=await Promise.all([readDb(),monitor.getBackupData(),readDonors()]);return json(res,200,{...workspace,opportunityMonitor,donors},{'Content-Disposition':'attachment; filename="qalbi-complete-backup.json"'});}
  if(pathName==='/api/backups'&&req.method==='GET')return json(res,200,await listBackups());
  if(pathName==='/api/backups'&&req.method==='POST')return json(res,201,await createBackup({force:true}));
  const backupMatch=pathName.match(/^\/api\/backups\/(qalbi-backup-20\d{6}T\d{6}Z\.json\.gz)$/);
  if(backupMatch&&req.method==='POST') {
    const body=await bodyJson(req);
    if(body.confirm!==true)return json(res,400,{error:'أكد الاستعادة من شاشة النسخ الاحتياطية.'});
    let parsed;
    try {
      const compressed=await fs.readFile(path.join(BACKUP_DIR,backupMatch[1]));
      const content=await new Promise((resolve,reject)=>zlib.gunzip(compressed,{maxOutputLength:50_000_000},(error,value)=>error?reject(error):resolve(value)));
      parsed=JSON.parse(content.toString('utf8'));
    } catch(error) {
      if(error.code==='ENOENT')return json(res,404,{error:'النسخة غير موجودة.'});
      return json(res,400,{error:'تعذر قراءة النسخة الاحتياطية أو أن محتواها غير صالح.'});
    }
    return restoreFromParsed(res,parsed,true);
  }
  if(backupMatch&&req.method==='GET') {
    const target=path.join(BACKUP_DIR,backupMatch[1]);
    try {const content=await fs.readFile(target);return send(res,200,content,{'Content-Type':'application/gzip','Content-Disposition':`attachment; filename="${backupMatch[1]}"`});}
    catch(error){if(error.code==='ENOENT')return json(res,404,{error:'النسخة غير موجودة.'});throw error;}
  }
  if(pathName==='/api/applications'&&req.method==='GET')return json(res,200,(await readDb()).applications);
  // Item 4: each case's remaining amount, the open asks against it, and alerts once money was received on one of them.
  if(pathName==='/api/case-funding'&&req.method==='GET'){
    const db=await readDb(),cases=(db.needs||[]).map(n=>caseFunding.caseSummary(db,n.id)).filter(c=>c&&c.applications.length);
    return json(res,200,{cases,alerts:caseFunding.receiptAlerts(db)});
  }
  const appMatch=pathName.match(/^\/api\/applications\/(\d+)$/);
  if(appMatch&&req.method==='PUT') {
    const donorId=idOf(appMatch[1]);const body=await bodyJson(req);
    const status=text(body.status,80);
    if(!donorId)return json(res,404,{error:'الجهة غير موجودة.'});
    if(!appStatusValues.has(status)||!validDate(body.date)||!validDate(body.nextFollowup))return json(res,400,{error:'حالة الطلب أو التاريخ غير صالح.'});
    const outcome=outcomeFields(body);if(outcome.error)return json(res,400,{error:outcome.error});
    const record=await mutateDb(async db=>{
      const donor=(await allDonorsWithUpdates(db)).find(item=>Number(item.id)===donorId);
      if(!donor)return null;
      const old=db.applications[String(donorId)]||{};
      const next={...old,status,date:text(body.date,10),reference:text(body.reference,100),owner:text(body.owner,100),notes:Object.hasOwn(body,'notes')?text(body.notes,2000):String(old.notes||''),nextAction:Object.hasOwn(body,'nextAction')?text(body.nextAction,500):String(old.nextAction||''),nextFollowup:Object.hasOwn(body,'nextFollowup')?text(body.nextFollowup,10):String(old.nextFollowup||''),...outcome.values,updatedAt:new Date().toISOString()};
      applyCaseFunding(db,`donor-${donorId}`,old,next,body,donor['الجهة']);
      next.history=ws.trackHistory(old,next,['status','date','owner','reference','needId','nextFollowup','approvedAmount','receivedAmount','receivedOn','decisionDate']);
      db.applications[String(donorId)]=next;ws.addActivity(db,{type:'donor-application',id:String(donorId),action:'update',summary:status});qalbiAfterApplicationChange(db);return next;
    });
    kickQalbiFlush();
    return record?json(res,200,record):json(res,404,{error:'الجهة غير موجودة.'});
  }
  const monitoredMatch=pathName.match(/^\/api\/opportunity-applications\/([a-f\d]{20})$/i);
  if(monitoredMatch&&req.method==='PUT') {
    const body=await bodyJson(req),statuses=new Set(['يحتاج تحقق','تم التحقق','قيد التجهيز','تم التقديم','قيد المراجعة','مقبول','مرفوض','لا يناسبنا']);
    // Review item 36: «لا يناسبنا» needs a short reason; the opportunity then leaves the active lists but stays in reports.
    const dismissReason=text(body.dismissReason,300).trim();
    const windowStatuses=new Set(['مفتوح','مغلق','موسمي','يحتاج تحقق']),windowStatus=text(body.windowStatus||'يحتاج تحقق',30),windowVerifiedBy=body.confirmWindowSource===true?signer(body.windowVerifiedBy):text(body.windowVerifiedBy,100);
    if(!statuses.has(text(body.status,80))||!windowStatuses.has(windowStatus)||!validDate(body.date)||!validDate(body.nextFollowup)||!validDate(body.teamDeadline)||windowStatus!=='يحتاج تحقق'&&!windowVerifiedBy)return json(res,400,{error:'تحقق من مرحلة الطلب وحالة النافذة واسم من راجع المصدر.'});
    const needId=text(body.needId,80);
    const outcome=outcomeFields(body);if(outcome.error)return json(res,400,{error:outcome.error});
    const sourceItem=(await monitor.getOpportunities().catch(()=>[])).find(o=>o.id===monitoredMatch[1]);
    const result=await mutateDb(db=>{
      if(needId&&!db.needs.some(need=>need.id===needId))return null;
      const old=db.opportunityApplications[monitoredMatch[1]]||{},now=new Date().toISOString(),windowVerifiedAt=windowStatus==='يحتاج تحقق'?'':body.confirmWindowSource===true?now:old.windowVerifiedAt||'';
      if(text(body.status,80)==='تم التحقق'&&(windowStatus==='يحتاج تحقق'||!windowVerifiedBy||!isRecentManualVerification(windowVerifiedAt)))return 'verification-required';
      const record={...old,dismissReason:text(body.status,80)==='لا يناسبنا'?dismissReason:'',status:text(body.status,80),date:text(body.date,10),reference:text(body.reference,100),owner:text(body.owner,100),needId,windowStatus,windowVerifiedBy,windowVerifiedAt,nextAction:Object.hasOwn(body,'nextAction')?text(body.nextAction,500):String(old.nextAction||''),nextFollowup:Object.hasOwn(body,'nextFollowup')?text(body.nextFollowup,10):String(old.nextFollowup||''),teamDeadline:Object.hasOwn(body,'teamDeadline')?text(body.teamDeadline,10):String(old.teamDeadline||''),...outcome.values,title:sourceItem?.title?text(sourceItem.title,240):String(old.title||''),funderName:sourceItem?.sourceName?text(sourceItem.sourceName,160):String(old.funderName||''),updatedAt:now};
      applyCaseFunding(db,`auto-${monitoredMatch[1]}`,old,record,body,sourceItem?.sourceName||old.funderName);
      record.history=ws.trackHistory(old,record,['status','dismissReason','windowStatus','windowVerifiedBy','owner','date','needId','nextFollowup','teamDeadline','approvedAmount','receivedAmount','receivedOn','decisionDate']);
      db.opportunityApplications[monitoredMatch[1]]=record;ws.addActivity(db,{type:'monitored-opportunity',id:monitoredMatch[1],action:record.status==='لا يناسبنا'?'dismiss':'update',summary:record.status==='لا يناسبنا'?`لا يناسبنا: ${record.dismissReason}`:`${record.status} · ${record.windowStatus}`});qalbiAfterApplicationChange(db);
      if(isApprovedOpen(record.windowStatus,record.windowVerifiedBy,record.windowVerifiedAt)&&!isApprovedOpen(old.windowStatus,old.windowVerifiedBy,old.windowVerifiedAt))record._approvedNow=true;
      return record;
    });
    kickQalbiFlush();
    if(result&&result._approvedNow){delete result._approvedNow;const alerted=(await readDb()).pushEvents?.[focus.openAlertKey({id:monitoredMatch[1],deadline:sourceItem?.deadline})],item=(await monitor.getOpportunities().catch(()=>[])).find(o=>o.id===monitoredMatch[1]);if(!alerted)approvedOpportunityAlert({title:item?.title,url:`/opportunities.html#auto-${encodeURIComponent(monitoredMatch[1])}`,by:result.windowVerifiedBy});}
    if(result==='verification-required')return json(res,400,{error:'تحقق نافذة التقديم صالح لمدة ٧ أيام. افتح المصدر الرسمي وأكد المراجعة وسجّل اسم المراجع قبل اعتماد الفرصة.'});
    if(!result)return json(res,400,{error:'المشروع المرتبط غير موجود؛ حدّث قائمة مشاريع قلبي ثم أعد المحاولة.'});
    return json(res,200,result);
  }
  const manualOpportunityStatuses=new Set(['مرصودة','يحتاج تحقق','تم التحقق','قيد التجهيز','تم التقديم','قيد المراجعة','مقبول','مرفوض','مغلقة']);
  const manualOpportunityWindowStatuses=new Set(['مفتوح','مغلق','موسمي','يحتاج تحقق']);
  const manualOpportunityFields={title:220,sourceName:160,sourceUrl:500,opportunityUrl:500,applicationUrl:500,formUrl:500,windowStatus:30,windowVerifiedBy:100,applicationMethod:500,openingDate:10,deadline:10,amount:100,category:100,needId:80,eligibility:700,requirements:2500,owner:100,status:50,nextAction:500,nextFollowup:10,notes:2500};
  if(pathName==='/api/manual-opportunities'&&req.method==='GET')return json(res,200,(await readDb()).manualOpportunities||[]);
  if(pathName==='/api/manual-opportunities'&&req.method==='POST') {
    const b=await bodyJson(req);
    const windowStatus=text(b.windowStatus||'يحتاج تحقق',30),windowVerifiedBy=windowStatus==='يحتاج تحقق'?text(b.windowVerifiedBy,100):signer(b.windowVerifiedBy),hasOfficialSource=Boolean(text(b.sourceUrl,500)||text(b.opportunityUrl,500));
    const verificationMissing=windowStatus!=='يحتاج تحقق'&&(!windowVerifiedBy||!hasOfficialSource),verifiedStageMissing=text(b.status||'مرصودة',50)==='تم التحقق'&&(windowStatus==='يحتاج تحقق'||!windowVerifiedBy||!hasOfficialSource);
    if(!text(b.title,220)||!text(b.applicationMethod,500)||!manualOpportunityStatuses.has(text(b.status||'مرصودة',50))||!manualOpportunityWindowStatuses.has(windowStatus)||verificationMissing||verifiedStageMissing||!validDate(b.deadline)||!validDate(b.openingDate)||!validDate(b.nextFollowup)||!validWebUrl(b.sourceUrl)||!validWebUrl(b.opportunityUrl)||!validWebUrl(b.formUrl)||!validApplicationUrl(b.applicationUrl))return json(res,400,{error:verificationMissing||verifiedStageMissing?'لا تعتمد الفرصة أو نافذتها قبل فتح المصدر الرسمي وتسجيل الرابط واسم المراجع.':'تحقق من عنوان الفرصة وآلية التقديم وحالة نافذة التقديم والتواريخ والروابط.'});
    const record={...newRecord({...b,status:b.status||'مرصودة',windowStatus,windowVerifiedBy},manualOpportunityFields),windowVerifiedAt:windowStatus==='يحتاج تحقق'?'':new Date().toISOString(),amount:text(b.amount,100),createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
    const monitored=await monitor.getOpportunities().catch(()=>[]);
    const result=await mutateDb(db=>{db.manualOpportunities=db.manualOpportunities||[];const duplicate=manualOpportunityDuplicate(db,record,null,monitored);if(duplicate)return duplicate;const why=caseFunding.guard({...db,manualOpportunities:[record,...db.manualOpportunities]},`manual-${record.id}`,record);if(why)throw Object.assign(new Error(why),{status:400,extra:{caseFunding:true}});db.manualOpportunities.unshift(record);ws.addActivity(db,{type:'manual-opportunity',id:record.id,action:'create',summary:record.title});return record;});
    return result.duplicate?json(res,409,{error:result.message,existingId:result.existingId,existingKind:result.kind}):json(res,201,result);
  }
  const manualOpportunityMatch=pathName.match(/^\/api\/manual-opportunities\/([\da-f-]{36})$/i);
  if(manualOpportunityMatch&&req.method==='PUT') {
    const b=await bodyJson(req);
    const outcome=outcomeFields(b);if(outcome.error)return json(res,400,{error:outcome.error});
    if(!text(b.title,220)||!manualOpportunityStatuses.has(text(b.status,50))||!manualOpportunityWindowStatuses.has(text(b.windowStatus||'يحتاج تحقق',30))||!validDate(b.deadline)||!validDate(b.openingDate)||!validDate(b.nextFollowup)||!validWebUrl(b.sourceUrl)||!validWebUrl(b.opportunityUrl)||!validWebUrl(b.formUrl)||!validApplicationUrl(b.applicationUrl))return json(res,400,{error:'تحقق من عنوان الفرصة وآلية التقديم وحالة نافذة التقديم والتواريخ والروابط.'});
    const result=await mutateDb(db=>{db.manualOpportunities=db.manualOpportunities||[];const i=db.manualOpportunities.findIndex(x=>x.id===manualOpportunityMatch[1]);if(i<0)return null;const old=db.manualOpportunities[i];assertFresh(old,b);if(b.opportunityUrl&&db.manualOpportunities.some((x,index)=>index!==i&&canonicalUrl(x.opportunityUrl)&&canonicalUrl(x.opportunityUrl)===canonicalUrl(b.opportunityUrl)))return false;const windowStatus=text(b.windowStatus||old.windowStatus||'يحتاج تحقق',30),windowVerifiedBy=windowStatus==='يحتاج تحقق'?'':text(b.windowVerifiedBy||old.windowVerifiedBy,100),sourceUrl=Object.hasOwn(b,'sourceUrl')?text(b.sourceUrl,500):String(old.sourceUrl||''),opportunityUrl=Object.hasOwn(b,'opportunityUrl')?text(b.opportunityUrl,500):String(old.opportunityUrl||''),hasOfficialSource=Boolean(sourceUrl||opportunityUrl),verificationMissing=windowStatus!=='يحتاج تحقق'&&(!windowVerifiedBy||!hasOfficialSource);if(verificationMissing)return 'verification-required';const sourceChanged=sourceUrl!==String(old.sourceUrl||'')||opportunityUrl!==String(old.opportunityUrl||''),verificationChanged=windowStatus!==old.windowStatus||windowVerifiedBy!==String(old.windowVerifiedBy||'')||sourceChanged,now=new Date().toISOString(),windowVerifiedAt=windowStatus==='يحتاج تحقق'?'':b.confirmWindowSource===true||verificationChanged?now:old.windowVerifiedAt||'',verifiedStageMissing=text(b.status,50)==='تم التحقق'&&(windowStatus==='يحتاج تحقق'||!windowVerifiedBy||!hasOfficialSource||!isRecentManualVerification(windowVerifiedAt));if(verifiedStageMissing)return 'verification-required';const next={...old,...pickFields({...b,windowStatus,windowVerifiedBy,applicationMethod:(Object.hasOwn(b,'applicationMethod')?b.applicationMethod:old.applicationMethod)||'آلية التقديم غير موثقة؛ تحقق من المصدر الرسمي.'},manualOpportunityFields,old),windowVerifiedAt,id:old.id,createdAt:old.createdAt,updatedAt:now};Object.assign(next,outcome.values);applyCaseFunding(db,`manual-${old.id}`,old,next,b,next.sourceName||next.title);next.history=ws.trackHistory(old,next,['status','windowStatus','windowVerifiedBy','deadline','owner','needId','nextFollowup','approvedAmount','receivedAmount','receivedOn']);db.manualOpportunities[i]=next;qalbiAfterApplicationChange(db);ws.addActivity(db,{type:'manual-opportunity',id:old.id,action:'update',summary:`${next.status} · ${next.windowStatus}`});return next;});
    kickQalbiFlush();
    return result==='verification-required'?json(res,400,{error:'تحقق نافذة التقديم صالح لمدة ٧ أيام. افتح المصدر الرسمي، ثم جدّد التحقق وسجّل اسم المراجع قبل اعتماد الفرصة.'}):result===false?json(res,409,{error:'رابط هذه الفرصة مسجل لسجل آخر.'}):result?json(res,200,result):json(res,404,{error:'الفرصة غير موجودة.'});
  }
  if(manualOpportunityMatch&&req.method==='DELETE') {const ok=await mutateDb(db=>{db.manualOpportunities=db.manualOpportunities||[];const n=db.manualOpportunities.length;const removed=db.manualOpportunities.find(x=>x.id===manualOpportunityMatch[1]);db.manualOpportunities=db.manualOpportunities.filter(x=>x.id!==manualOpportunityMatch[1]);if(removed)ws.addActivity(db,{type:'manual-opportunity',id:removed.id,action:'delete',summary:removed.title});return n!==db.manualOpportunities.length;});return ok?json(res,200,{deleted:true}):json(res,404,{error:'الفرصة غير موجودة.'});}
  if(pathName==='/api/partners'&&req.method==='GET')return json(res,200,(await readDb()).partners);
  if(pathName==='/api/partners'&&req.method==='POST') {
    const b=await bodyJson(req);if(!text(b.name,160))return json(res,400,{error:'اسم الجهة أو الشريك مطلوب.'});
    if(!validDate(b.lastContact)||!validDate(b.nextFollowup))return json(res,400,{error:'صيغة التاريخ غير صحيحة.'});
    const amounts=partnerAmounts(b);if(amounts.error)return json(res,400,{error:amounts.error});
    const item={...newRecord(b,{name:160,contactName:120,contactRole:100,channel:80,lastContact:10,provided:500,nextFollowup:10,need:160,status:80,notes:2000,kind:60,listingUrl:500,raisedCheckedAt:10}),...amounts.values};
    const record=await mutateDb(db=>{const existing=db.partners.find(x=>normalizeName(x.name)===normalizeName(item.name));if(existing)throw conflict(`الشريك «${existing.name}» مسجل من قبل؛ حدّث سجله بدل إنشاء سجل جديد.`,{existingId:existing.id});db.partners.unshift(item);ws.addActivity(db,{type:'partner',id:item.id,action:'create',summary:item.name});return item;});return json(res,201,record);
  }
  const proposalMatch=pathName.match(/^\/api\/partners\/([\da-f-]{36})\/proposal$/i);
  if(proposalMatch&&req.method==='GET'){
    const db=await readDb(),partner=db.partners.find(x=>x.id===proposalMatch[1]);if(!partner)return json(res,404,{error:'السجل غير موجود.'});
    const needId=new URL(req.url,'http://localhost').searchParams.get('needId')||'';
    const need=needId?db.needs.find(x=>x.id===needId)||null:null;
    return json(res,200,proposalLetter({partner,need,profile:profileLib.withProfileDefaults(db.organizationProfile)}));
  }
  const partnerMatch=pathName.match(/^\/api\/partners\/([\da-f-]{36})$/i);
  if(partnerMatch&&req.method==='PUT') {
    const b=await bodyJson(req);if(!text(b.name,160)||!validDate(b.lastContact)||!validDate(b.nextFollowup))return json(res,400,{error:'الاسم أو التاريخ غير صالح.'});
    const result=await mutateDb(db=>{const i=db.partners.findIndex(x=>x.id===partnerMatch[1]);if(i<0)return null;const old=db.partners[i];assertFresh(old,b);if(db.partners.some((x,index)=>index!==i&&normalizeName(x.name)===normalizeName(b.name)))throw conflict('يوجد شريك آخر بالاسم نفسه.');const amounts=partnerAmounts(b);if(amounts.error)throw Object.assign(new Error(amounts.error),{status:400});db.partners[i]={...old,...pickFields(b,{name:160,contactName:120,contactRole:100,channel:80,lastContact:10,provided:500,nextFollowup:10,need:160,status:80,notes:2000,kind:60,listingUrl:500,raisedCheckedAt:10},old),...amounts.values,id:old.id,createdAt:old.createdAt,updatedAt:new Date().toISOString()};ws.addActivity(db,{type:'partner',id:old.id,action:'update',summary:db.partners[i].name});return db.partners[i];});
    return result?json(res,200,result):json(res,404,{error:'السجل غير موجود.'});
  }
  if(partnerMatch&&req.method==='DELETE') {const ok=await mutateDb(db=>{const removed=db.partners.find(x=>x.id===partnerMatch[1]);if(!removed)return false;db.partners=db.partners.filter(x=>x.id!==partnerMatch[1]);ws.addActivity(db,{type:'partner',id:removed.id,action:'delete',summary:removed.name});return true;});return ok?json(res,200,{deleted:true}):json(res,404,{error:'السجل غير موجود.'});}

  if(pathName==='/api/tasks'&&req.method==='GET')return json(res,200,(await readDb()).tasks);
  if(pathName==='/api/tasks'&&req.method==='POST') {
    const b=await bodyJson(req);if(!text(b.title,180)||!validDate(b.dueDate))return json(res,400,{error:'عنوان المهمة أو التاريخ غير صالح.'});
    if(text(b.status,50)&&!taskStatusValues.has(text(b.status,50)))return json(res,400,{error:'حالة المهمة غير معروفة.'});
    const relatedType=text(b.relatedType,30),relatedId=text(b.relatedId,80);
    const result=await mutateDb(db=>{
      if(relatedType==='احتياج'&&relatedId){
        if(!db.needs.some(need=>String(need.id)===relatedId))return {error:'الاحتياج المرتبط غير موجود.'};
        const existing=db.tasks.find(task=>task.relatedType===relatedType&&String(task.relatedId)===relatedId&&task.status!=='مكتملة');
        if(existing)return {item:existing,duplicate:true};
      }
      const canonicalTarget=canonicalTaskTarget(relatedType,relatedId);
      if(canonicalTarget){
        const existing=db.tasks.find(task=>task.status!=='مكتملة'&&canonicalTaskTarget(task.relatedType,task.relatedId)===canonicalTarget);
        if(existing)return {item:existing,duplicate:true};
      }
      const sameTitle=db.tasks.find(task=>task.status!=='مكتملة'&&normalizeName(task.title)===normalizeName(b.title)&&String(task.relatedType||'')===relatedType&&String(task.relatedId||'')===relatedId);
      if(sameTitle)return {item:sameTitle,duplicate:true};
      const item=newRecord({...b,relatedType,relatedId,status:text(b.status,50)||'جديدة'},{title:180,relatedType:30,relatedId:80,dueDate:10,owner:100,status:50,notes:2000});
      if(item.status==='مكتملة')item.completedAt=item.createdAt;
      db.tasks.unshift(item);ws.addActivity(db,{type:'task',id:item.id,action:'create',summary:item.title});return {item,duplicate:false};
    });
    if(result.error)return json(res,400,{error:result.error});
    return json(res,result.duplicate?200:201,result.item);
  }
  const taskMatch=pathName.match(/^\/api\/tasks\/([\da-f-]{36})$/i);
  if(taskMatch&&req.method==='PUT') {
    const b=await bodyJson(req);if(!text(b.title,180)||!validDate(b.dueDate))return json(res,400,{error:'عنوان المهمة أو التاريخ غير صالح.'});
    if(Object.hasOwn(b,'status')&&text(b.status,50)&&!taskStatusValues.has(text(b.status,50)))return json(res,400,{error:'حالة المهمة غير معروفة.'});
    const result=await mutateDb(db=>{const i=db.tasks.findIndex(x=>x.id===taskMatch[1]);if(i<0)return null;const old=db.tasks[i],now=new Date().toISOString();assertFresh(old,b);const next={...old,...pickFields(b,{title:180,relatedType:30,relatedId:80,dueDate:10,owner:100,status:50,notes:2000},old),id:old.id,createdAt:old.createdAt,updatedAt:now};if(!next.status)next.status='جديدة';next.completedAt=next.status==='مكتملة'?(old.status==='مكتملة'&&old.completedAt?old.completedAt:now):'';next.history=ws.trackHistory(old,next,['status','owner','dueDate']);db.tasks[i]=next;ws.addActivity(db,{type:'task',id:old.id,action:'update',summary:`${next.title} · ${next.status}`});return next;});
    return result?json(res,200,result):json(res,404,{error:'المهمة غير موجودة.'});
  }
  if(taskMatch&&req.method==='DELETE') {const ok=await mutateDb(db=>{const removed=db.tasks.find(x=>x.id===taskMatch[1]);if(!removed)return false;db.tasks=db.tasks.filter(x=>x.id!==taskMatch[1]);ws.addActivity(db,{type:'task',id:removed.id,action:'delete',summary:removed.title});return true;});return ok?json(res,200,{deleted:true}):json(res,404,{error:'المهمة غير موجودة.'});}


  // Restricted donations (lib/gifts.js): each gift keeps the donor's condition and where its money went.
  if(pathName==='/api/gifts'&&req.method==='GET'){const db=await readDb();return json(res,200,{gifts:db.gifts||[],summary:giftsLib.summarize(db.gifts||[],db.needs||[]),purposes:giftsLib.PURPOSES});}
  if(pathName==='/api/gifts'&&req.method==='POST'){
    const b=await bodyJson(req);
    const record=await mutateDb(db=>{
      db.gifts||=[];
      let created=null;
      if(b.restriction==='احتياج'&&!b.needId&&b.newNeed&&typeof b.newNeed==='object'){
        // A new need written with the gift, in the same write, so a gift never points at a need that was not saved.
        const name=String(b.newNeed.name||'').trim().slice(0,180);if(!name)throw Object.assign(new Error('اكتب اسم الاحتياج الجديد.'),{status:400});
        const existing=db.needs.find(x=>normalizeName(x.name)===normalizeName(name));if(existing)throw conflict(`الاحتياج «${existing.name}» مسجل من قبل؛ اختره من القائمة.`,{existingId:existing.id});
        const required=giftsLib.parseAmount(b.newNeed.requiredAmount);if(Number.isNaN(required))throw Object.assign(new Error('المبلغ المطلوب للاحتياج غير صحيح.'),{status:400});
        const now=new Date().toISOString();created={id:crypto.randomUUID(),name,category:String(b.newNeed.category||'').trim().slice(0,100),unit:'ريال',requiredAmount:required,availableAmount:null,createdAt:now,updatedAt:now};
        db.needs.unshift(created);ws.addActivity(db,{type:'need',id:created.id,action:'create',summary:`${name} (مع تبرع مقيد)`});
      }
      const r=giftsLib.normalizeGift({...b,needId:created?created.id:b.needId},{needs:db.needs});
      if(r.error){if(created)db.needs.shift();throw Object.assign(new Error(r.error),{status:400});}
      db.gifts.unshift(r.value);ws.addActivity(db,{type:'gift',id:r.value.id,action:'create',summary:`${r.value.amount} ريال · ${r.value.restriction}`});
      qalbiAfterGiftChange(db);
      return r.value;
    });
    log.info('gift_recorded',{id:record.id,restriction:record.restriction,status:record.status});
    kickQalbiFlush();
    return json(res,201,record);
  }
  const giftMatch=pathName.match(/^\/api\/gifts\/([\da-f-]{36})$/i);
  if(giftMatch&&req.method==='PUT'){
    const b=await bodyJson(req);
    const result=await mutateDb(db=>{const i=(db.gifts||[]).findIndex(x=>x.id===giftMatch[1]);if(i<0)return null;assertFresh(db.gifts[i],b);const r=giftsLib.normalizeGift(b,{needs:db.needs,previous:db.gifts[i]});if(r.error)throw Object.assign(new Error(r.error),{status:400});db.gifts[i]=r.value;ws.addActivity(db,{type:'gift',id:r.value.id,action:'update',summary:`${r.value.amount} ريال`});qalbiAfterGiftChange(db);return r.value;});
    kickQalbiFlush();
    return result?json(res,200,result):json(res,404,{error:'التبرع غير موجود.'});
  }
  if(giftMatch&&req.method==='DELETE'){const ok=await mutateDb(db=>{const n=(db.gifts||[]).length;db.gifts=(db.gifts||[]).filter(x=>x.id!==giftMatch[1]);if(n!==db.gifts.length)ws.addActivity(db,{type:'gift',id:giftMatch[1],action:'delete',summary:'حذف تبرع'});qalbiAfterGiftChange(db);return n!==db.gifts.length;});kickQalbiFlush();return ok?json(res,200,{deleted:true}):json(res,404,{error:'التبرع غير موجود.'});}
  const allocMatch=pathName.match(/^\/api\/gifts\/([\da-f-]{36})\/allocations(?:\/([\da-f-]{36}))?$/i);
  if(allocMatch&&!allocMatch[2]&&req.method==='POST'){
    const b=await bodyJson(req);
    const result=await mutateDb(db=>{const i=(db.gifts||[]).findIndex(x=>x.id===allocMatch[1]);if(i<0)return null;const r=giftsLib.allocate(db.gifts[i],{needId:b.needId,amount:b.amount,purposeConfirmed:b.purposeConfirmed===true},db.needs);if(r.error)throw Object.assign(new Error(r.error),{status:400});db.gifts[i]=r.gift;const a=r.gift.allocations.at(-1);ws.addActivity(db,{type:'gift',id:r.gift.id,action:'allocate',summary:`${a.amount} ريال ← ${(db.needs.find(n=>String(n.id)===a.needId)||{}).name||''}`});qalbiAfterGiftChange(db);return r.gift;});
    kickQalbiFlush();
    return result?json(res,201,result):json(res,404,{error:'التبرع غير موجود.'});
  }
  if(allocMatch&&allocMatch[2]&&req.method==='DELETE'){
    const result=await mutateDb(db=>{const i=(db.gifts||[]).findIndex(x=>x.id===allocMatch[1]);if(i<0)return null;const r=giftsLib.unallocate(db.gifts[i],allocMatch[2]);if(r.error)throw Object.assign(new Error(r.error),{status:404});db.gifts[i]=r.gift;ws.addActivity(db,{type:'gift',id:r.gift.id,action:'unallocate',summary:'إلغاء تخصيص'});qalbiAfterGiftChange(db);return r.gift;});
    kickQalbiFlush();
    return result?json(res,200,result):json(res,404,{error:'التبرع غير موجود.'});
  }
  // Qalbi link: status for the needs and gifts pages, «تحديث من قلبي», and a deliberate retry of one grant.
  if(pathName==='/api/qalbi'&&req.method==='GET')return json(res,200,qalbiLink.statusView(await readDb()));
  if(pathName==='/api/qalbi/refresh'&&req.method==='POST'){
    if(!qalbiLink.config().on)return json(res,404,{error:'الربط مع قلبي غير مفعّل.'});
    const result=await qalbiSync.syncAll({force:true});
    return json(res,200,{...qalbiLink.statusView(await readDb()),pull:result.pull});
  }
  const qalbiRetryMatch=pathName.match(/^\/api\/qalbi\/grants\/([A-Za-z0-9_-]{1,80})\/retry$/);
  if(qalbiRetryMatch&&req.method==='POST'){
    if(!qalbiLink.config().on)return json(res,404,{error:'الربط مع قلبي غير مفعّل.'});
    const ok=await qalbiSync.retry(qalbiRetryMatch[1]);
    return ok?json(res,200,qalbiLink.statusView(await readDb())):json(res,409,{error:'لا تحتاج هذه المنحة إعادة إرسال.'});
  }
  if(pathName==='/api/needs'&&req.method==='GET')return json(res,200,(await readDb()).needs);
  if(pathName==='/api/needs/import-qalbi-store'&&req.method==='POST') {
    const sourceUrl='https://qalbi-store.sa/latest-products',checkedAt=riyadhDate();
    const catalog=[
      ['مشروع عمليات جراحة القلب','مشروع صحي · المتجر الإلكتروني','مشروع تبرع منشور في متجر جمعية قلبي لدعم عمليات جراحة القلب. نطاق التنفيذ، الفجوة الحالية، ومؤشرات المشروع تحتاج تأكيدًا من الفريق.','ظاهر في المتجر عند الرصد؛ تأكيد الاستمرار مطلوب'],
      ['مشروع عيادة القلب الاستشارية','مشروع صحي · المتجر الإلكتروني','مشروع تبرع منشور في متجر جمعية قلبي لدعم عيادة القلب الاستشارية. نطاق التنفيذ، الفجوة الحالية، ومؤشرات المشروع تحتاج تأكيدًا من الفريق.','ظاهر في المتجر عند الرصد؛ تأكيد الاستمرار مطلوب'],
      ['مشروع قسطرة القلب','مشروع صحي · المتجر الإلكتروني','مشروع تبرع منشور في متجر جمعية قلبي لدعم خدمات قسطرة القلب. نطاق التنفيذ، الفجوة الحالية، ومؤشرات المشروع تحتاج تأكيدًا من الفريق.','ظاهر في المتجر عند الرصد؛ تأكيد الاستمرار مطلوب'],
      ['مبادرة كفالة حالة','مبادرة دعم صحي · المتجر الإلكتروني','مبادرة تبرع منشورة في متجر جمعية قلبي لكفالة حالة. الفئة المستفيدة، شروط الكفالة، والفجوة الحالية تحتاج تأكيدًا من الفريق.','ظاهر في المتجر عند الرصد؛ تأكيد الاستمرار مطلوب'],
      ['الزكاة','قناة تبرع · المتجر الإلكتروني','قناة الزكاة معروضة في متجر جمعية قلبي. تُسجل هنا كقناة دعم، ويجب التحقق من ضوابط الصرف والمشاريع المؤهلة قبل الربط بأي طلب.','ظاهر في المتجر عند الرصد؛ ضوابط الصرف تحتاج تأكيدًا'],
      ['تبرع عام','قناة تبرع · المتجر الإلكتروني','قناة التبرع العام معروضة في متجر جمعية قلبي. وجهة التخصيص والأرصدة المتاحة تحتاج تأكيدًا من الفريق المالي قبل احتسابها ضمن تمويل مشروع.','ظاهر في المتجر عند الرصد؛ التخصيص يحتاج تأكيدًا'],
      ['عمليات الأطفال','مسار تبرع صحي · المتجر الإلكتروني','مسار للتبرع لعمليات الأطفال ظاهر في متجر جمعية قلبي. لا تُنقل أسماء الحالات أو معلوماتها الطبية إلى المرصد؛ يؤكد الفريق الحالات المؤهلة والمبلغ المتبقي.','المسار ظاهر في المتجر؛ الحملات الفردية وحالتها تحتاج تأكيدًا','https://qalbi-store.sa/-/c1221953451'],
      ['عمليات كبار السن','مسار تبرع صحي · المتجر الإلكتروني','مسار تبرع لعمليات كبار السن ظاهر في واجهة متجر جمعية قلبي. لا تتوفر في الرصد قيمة الفجوة أو تاريخ الإغلاق؛ تأكيد الفريق مطلوب.','المسار ظاهر في المتجر عند الرصد؛ تأكيد الاستمرار مطلوب','https://qalbi-store.sa/'],
      ['الحالات العلاجية الطارئة (مجموعة)','مجموعة حملات صحية · المتجر الإلكتروني','المتجر يعرض قسمًا للحالات العلاجية الطارئة. يسجل المرصد القسم كمجموعة دون استيراد أسماء المرضى أو تفاصيلهم الصحية؛ راجع المتجر والفريق لتحديد الحالات النشطة والفجوات.','قسم الحالات ظاهر؛ حالة الحملات الفردية تتغير وتحتاج تحققًا','https://qalbi-store.sa/-/c243657904'],
    ];
    const result=await mutateDb(db=>{
      const known=new Set((db.needs||[]).map(item=>String(item.name||'').trim().toLocaleLowerCase('ar')));
      const added=[];
      for(const [name,category,projectSummary,sourceStatus,itemSourceUrl] of catalog){
        if(known.has(name.toLocaleLowerCase('ar')))continue;
        const item={...newRecord({name,category,projectSummary,sourceUrl:itemSourceUrl||sourceUrl,sourceStatus,sourceCheckedAt:checkedAt,unit:'ريال سعودي',notes:'رُصد العنصر في متجر جمعية قلبي. لم يُعثر في صفحة المتجر على مبلغ مطلوب أو متوفر أو موعد إغلاق؛ يرجى تأكيد استمرار المشروع وفجوته المالية وضوابط الصرف مع الفريق قبل استخدامه في طلب تمويل.'},{name:180,category:100,projectSummary:2000,sourceUrl:1000,sourceStatus:100,sourceCheckedAt:40,unit:40,notes:2000}),requiredAmount:null,availableAmount:null};
        db.needs.unshift(item);known.add(name.toLocaleLowerCase('ar'));added.push(item);
      }
      return {added,existingCount:catalog.length-added.length,total:db.needs.length};
    });
    return json(res,200,result);
  }
  if(pathName==='/api/needs'&&req.method==='POST') {
    const b=await bodyJson(req),required=validAmount(b.requiredAmount),available=validAmount(b.availableAmount);
    const requiredEvidence=required===null||Boolean(text(b.costSource,500)&&validDate(b.costSourceCheckedAt)&&text(b.costSourceCheckedAt,10)),availableEvidence=available===null||Boolean(text(b.availableAmountSource,500)&&validDate(b.availableAmountCheckedAt)&&text(b.availableAmountCheckedAt,10));
    if(!text(b.name,180)||Number.isNaN(required)||Number.isNaN(available)||!requiredEvidence||!availableEvidence||!validWebUrl(b.sourceUrl)||!validWebUrl(b.historicalBudgetSource))return json(res,400,{error:'لإدخال مبلغ حالي، سجّل مصدره وتاريخ التحقق معه. المبلغ المطلوب يحتاج مصدر التكلفة، والمتوفر يحتاج مصدرًا ماليًا مستقلًا.'});
    const perCase=caseFields(b);if(perCase.error)return json(res,400,{error:perCase.error});
    const item={...perCase.values,...newRecord(b,{name:180,category:100,unit:40,projectSummary:2000,targetBeneficiaries:500,expectedImpact:1000,duration:120,budgetBreakdown:2000,costSource:500,costSourceCheckedAt:10,availableAmountSource:500,availableAmountCheckedAt:10,serviceProvider:240,serviceCapacity:240,projectOwner:180,historicalBudgetYear:10,historicalBudgetReference:1600,historicalBudgetSource:1000,notes:2000,sourceUrl:1000,sourceStatus:100,sourceCheckedAt:40}),requiredAmount:required,availableAmount:available};
    const record=await mutateDb(db=>{const existing=db.needs.find(x=>normalizeName(x.name)===normalizeName(item.name));if(existing)throw conflict(`المشروع «${existing.name}» مسجل من قبل؛ حدّث سجله بدل إنشاء سجل مكرر.`,{existingId:existing.id});db.needs.unshift(item);ws.addActivity(db,{type:'need',id:item.id,action:'create',summary:item.name});return item;});return json(res,201,record);
  }
  const needMatch=pathName.match(/^\/api\/needs\/([\da-f-]{36})$/i);
  if(needMatch&&req.method==='PUT') {
    const b=await bodyJson(req);
    // A need linked to a Qalbi case: title, amounts, stage and their sources come from Qalbi; only team fields change.
    const linked=(await readDb()).needs.find(x=>x.id===needMatch[1]&&x.qalbi);
    if(linked)for(const key of ['name','category','unit','requiredAmount','availableAmount','costSource','costSourceCheckedAt','availableAmountSource','availableAmountCheckedAt','sourceUrl','sourceStatus','sourceCheckedAt'])b[key]=linked[key]??'';
    const required=validAmount(b.requiredAmount),available=validAmount(b.availableAmount);
    const requiredEvidence=required===null||Boolean(text(b.costSource,500)&&validDate(b.costSourceCheckedAt)&&text(b.costSourceCheckedAt,10)),availableEvidence=available===null||Boolean(text(b.availableAmountSource,500)&&validDate(b.availableAmountCheckedAt)&&text(b.availableAmountCheckedAt,10));
    if(!text(b.name,180)||Number.isNaN(required)||Number.isNaN(available)||!requiredEvidence||!availableEvidence||!validWebUrl(b.sourceUrl)||!validWebUrl(b.historicalBudgetSource))return json(res,400,{error:'لإدخال مبلغ حالي، سجّل مصدره وتاريخ التحقق معه. المبلغ المطلوب يحتاج مصدر التكلفة، والمتوفر يحتاج مصدرًا ماليًا مستقلًا.'});
    const perCase=caseFields(b);if(perCase.error)return json(res,400,{error:perCase.error});
    const result=await mutateDb(db=>{const i=db.needs.findIndex(x=>x.id===needMatch[1]);if(i<0)return null;const old=db.needs[i];assertFresh(old,b);Object.assign(old,perCase.values);if(db.needs.some((x,index)=>index!==i&&normalizeName(x.name)===normalizeName(b.name)))throw conflict('يوجد مشروع آخر بالاسم نفسه.');db.needs[i]={...old,...pickFields(b,{name:180,category:100,unit:40,projectSummary:2000,targetBeneficiaries:500,expectedImpact:1000,duration:120,budgetBreakdown:2000,costSource:500,costSourceCheckedAt:10,availableAmountSource:500,availableAmountCheckedAt:10,serviceProvider:240,serviceCapacity:240,projectOwner:180,historicalBudgetYear:10,historicalBudgetReference:1600,historicalBudgetSource:1000,notes:2000,sourceUrl:1000,sourceStatus:100,sourceCheckedAt:40},old),id:old.id,createdAt:old.createdAt,updatedAt:new Date().toISOString(),requiredAmount:Object.hasOwn(b,'requiredAmount')?required:old.requiredAmount??null,availableAmount:Object.hasOwn(b,'availableAmount')?available:old.availableAmount??null};qalbiLink.keepLockedFields(db.needs[i],old);ws.addActivity(db,{type:'need',id:old.id,action:'update',summary:db.needs[i].name});return db.needs[i];});
    return result?json(res,200,result):json(res,404,{error:'الاحتياج غير موجود.'});
  }
  if(needMatch&&req.method==='DELETE'&&(await readDb()).needs.some(x=>x.id===needMatch[1]&&x.qalbi))return json(res,409,{error:'هذا الاحتياج حالة منشورة في قلبي؛ يبقى في المرصد ما دامت الحالة موجودة.'});
  if(needMatch&&req.method==='DELETE') {const held=giftsLib.giftsForNeed((await readDb()).gifts,needMatch[1]);if(held.length)return json(res,409,{error:`على هذا الاحتياج ${held.length===2?'تبرعان مقيدان':`${held.length} ${held.length===1?'تبرع مقيد':held.length<=10?'تبرعات مقيدة':'تبرعًا مقيدًا'}`}؛ ألغِ تخصيصاتها أو انقلها قبل حذفه، حفاظًا على شرط المتبرع.`});const ok=await mutateDb(db=>{if(giftsLib.giftsForNeed(db.gifts,needMatch[1]).length)throw conflict('على هذا الاحتياج تبرعات مقيدة.');const removed=db.needs.find(x=>x.id===needMatch[1]);if(!removed)return false;db.needs=db.needs.filter(x=>x.id!==needMatch[1]);ws.addActivity(db,{type:'need',id:removed.id,action:'delete',summary:removed.name});return true;});return ok?json(res,200,{deleted:true}):json(res,404,{error:'الاحتياج غير موجود.'});}

  const documentFields={category:120,displayName:180,periodLabel:40,url:1000,issuedDate:10,expiresAt:10,status:30,notes:1500,donationReportsStatus:30};
  const documentKey=doc=>`${normalizeName(doc.category)}|${normalizeName(doc.displayName)}|${normalizeName(doc.periodLabel)}`;
  const documentStatuses=new Set(['جاهز','قيد التحديث','غير متوفر']);
  const donationReportsStatuses=new Set(['غير متحقق','متأخرة','محدثة']);
  const validDocument=(b,hasFile=false)=>text(b.category,120)&&text(b.displayName,180)&&documentStatuses.has(text(b.status,30))&&validDate(b.issuedDate)&&validDate(b.expiresAt)&&validWebUrl(b.url)&&!(text(b.status,30)==='جاهز'&&!text(b.url,1000)&&!hasFile)&&(!text(b.donationReportsStatus,30)||donationReportsStatuses.has(text(b.donationReportsStatus,30)));
  if(pathName==='/api/documents'&&req.method==='GET')return json(res,200,(await readDb()).documents||[]);
  if(pathName==='/api/documents'&&req.method==='POST') {
    const b=await bodyJson(req);if(!validDocument(b))return json(res,400,{error:'أدخل اسم الوثيقة وحالتها وتأكد من الرابط والتواريخ. يلزم رابط لمستند حالته جاهز.'});
    const item=newRecord(b,documentFields);
    const saved=await mutateDb(db=>{db.documents=db.documents||[];const existing=db.documents.find(x=>documentKey(x)===documentKey(item));if(existing)throw conflict(`الوثيقة «${existing.displayName}» للفترة نفسها مسجلة من قبل؛ حدّثها بدل تكرارها.`,{existingId:existing.id});db.documents.unshift(item);ws.addActivity(db,{type:'document',id:item.id,action:'create',summary:item.displayName});return item;});
    return json(res,201,saved);
  }
  // Stored document files: uploaded once, downloaded for each application. Kept on the data volume.
  // A replaced or deleted file moves to files/trash, so restoring a backup can still find it.
  const documentFileMatch=pathName.match(/^\/api\/documents\/([\da-f-]{36})\/file$/i);
  if(documentFileMatch&&req.method==='POST'){
    const id=documentFileMatch[1].toLowerCase();
    const name=(()=>{try{return decodeURIComponent(String(req.headers['x-file-name']||''));}catch{return '';}})().replace(/[\\/\r\n"]/g,' ').trim().slice(0,160);
    const ext=(path.extname(name).toLowerCase().match(/^\.(pdf|png|jpe?g|docx|xlsx)$/)||[])[0];
    if(!name||!ext)return json(res,400,{error:'الملفات المسموحة: PDF وصور PNG/JPG ومستندات DOCX/XLSX.'});
    if(!(await readDb()).documents?.some(x=>x.id===id))return json(res,404,{error:'الوثيقة غير موجودة.'});
    const tooLarge=()=>{res.setHeader('Connection','close');req.resume();return json(res,413,{error:'حجم الملف أكبر من 15 ميجابايت.'});};
    if(Number(req.headers['content-length'])>FILE_LIMIT)return tooLarge();
    const chunks=[];let size=0;
    for await(const chunk of req){size+=chunk.length;if(size>FILE_LIMIT)return tooLarge();chunks.push(chunk);}
    if(!size)return json(res,400,{error:'الملف فارغ.'});
    const data=Buffer.concat(chunks),sha256=crypto.createHash('sha256').update(data).digest('hex'),stored=`${id}-${sha256.slice(0,12)}${ext}`;
    await fs.mkdir(FILES_DIR,{recursive:true});
    const temp=path.join(FILES_DIR,`${stored}.${crypto.randomUUID()}.tmp`);
    await writeDurably(temp,data);await fs.rename(temp,path.join(FILES_DIR,stored));
    const file={name,stored,size,type:ext.slice(1),sha256,uploadedAt:new Date().toISOString()};
    const saved=await mutateDb(db=>{const doc=(db.documents||[]).find(x=>x.id===id);if(!doc)return null;const old=doc.file;doc.file=file;doc.updatedAt=file.uploadedAt;ws.addActivity(db,{type:'document',id,action:'upload',summary:`${doc.displayName} · ${name}`});return {doc,old};});
    if(!saved){await fs.unlink(path.join(FILES_DIR,stored)).catch(()=>{});return json(res,404,{error:'الوثيقة غير موجودة.'});}
    if(saved.old?.stored&&saved.old.stored!==stored)await retireFile(saved.old.stored);
    return json(res,200,saved.doc);
  }
  if(documentFileMatch&&req.method==='GET'){
    const doc=(await readDb()).documents?.find(x=>x.id===documentFileMatch[1].toLowerCase());
    if(!doc?.file?.stored||!/^[\da-f-]{36}(-[\da-f]{12})?\.(pdf|png|jpe?g|docx|xlsx)$/.test(doc.file.stored))return json(res,404,{error:'لا يوجد ملف مرفوع لهذه الوثيقة.'});
    const types={pdf:'application/pdf',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'};
    let data;try{data=await fs.readFile(path.join(FILES_DIR,doc.file.stored)).catch(()=>fs.readFile(path.join(FILES_DIR,'trash',doc.file.stored)));}catch{return json(res,404,{error:'ملف الوثيقة غير موجود على الخادم.'});}
    res.writeHead(200,{'Content-Type':types[doc.file.type]||'application/octet-stream','Content-Length':data.length,'Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent(doc.file.name)}`,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow'});
    return res.end(data);
  }
  const documentMatch=pathName.match(/^\/api\/documents\/([\da-f-]{36})$/i);
  if(documentMatch&&req.method==='PUT') {
    const b=await bodyJson(req),hasFile=Boolean((await readDb()).documents?.find(x=>x.id===documentMatch[1])?.file);if(!validDocument(b,hasFile))return json(res,400,{error:'أدخل اسم الوثيقة وحالتها وتأكد من الرابط والتواريخ. يلزم رابط لمستند حالته جاهز.'});
    const saved=await mutateDb(db=>{db.documents=db.documents||[];const i=db.documents.findIndex(x=>x.id===documentMatch[1]);if(i<0)return null;const old=db.documents[i];assertFresh(old,b);const next={...old,...pickFields(b,documentFields,old),id:old.id,createdAt:old.createdAt,updatedAt:new Date().toISOString()};if(db.documents.some((x,index)=>index!==i&&documentKey(x)===documentKey(next)))throw conflict('توجد وثيقة أخرى بالاسم والفترة نفسيهما.');db.documents[i]=next;ws.addActivity(db,{type:'document',id:old.id,action:'update',summary:next.displayName});return next;});
    return saved?json(res,200,saved):json(res,404,{error:'الوثيقة غير موجودة.'});
  }
  if(documentMatch&&req.method==='DELETE') {const removed=await mutateDb(db=>{db.documents=db.documents||[];const doc=db.documents.find(x=>x.id===documentMatch[1]);db.documents=db.documents.filter(x=>x.id!==documentMatch[1]);if(doc)ws.addActivity(db,{type:'document',id:doc.id,action:'delete',summary:doc.displayName});return doc||null;});if(removed?.file?.stored)await retireFile(removed.file.stored);const ok=Boolean(removed);return ok?json(res,200,{deleted:true}):json(res,404,{error:'الوثيقة غير موجودة.'});}

  if(pathName==='/api/monitor/sources'&&req.method==='GET'){
    const health=await monitor.getSourceHealth();
    log.info('source_health_built',{priority:health.priority.total,succeeded:health.priority.succeeded,rate:health.priority.rate});
    return json(res,200,health);
  }
  // «تحتاج تحقق»: everything the monitor detected that no named team member has approved yet.
  if(pathName==='/api/review'&&req.method==='GET'){
    const [db,opportunities,changes]=await Promise.all([readDb(),monitor.getOpportunities(),monitor.getChanges()]);
    const today=riyadhDate();
    const pending=opportunities.filter(o=>!String(o.confidence||'').includes('دليل خدمات ممكني القطاع')&&o.windowStatus!=='مغلق'&&!(o.deadline&&o.deadline<today)).filter(o=>{const r=db.opportunityApplications?.[o.id]||{};return !(String(r.windowVerifiedBy||'').trim()&&r.windowStatus&&r.windowStatus!=='يحتاج تحقق');})
      .map(o=>({id:o.id,title:o.title,sourceName:o.sourceName,sourceUrl:o.sourceUrl,opportunityUrl:o.opportunityUrl,detectedWindowStatus:o.windowStatus,deadline:o.deadline||null,publishedOn:o.publishedOn||null,applicationUrl:o.applicationUrl||null,firstSeen:o.firstSeen,lastSeen:o.lastSeen,excerpt:String(o.excerpt||'').slice(0,400)}));
    return json(res,200,{opportunities:pending,changes:changes.filter(c=>c.status==='تحتاج تحقق'),decided:changes.filter(c=>c.status!=='تحتاج تحقق').slice(0,30)});
  }
  const changeMatch=pathName.match(/^\/api\/monitor\/changes\/([a-f\d]{20})$/i);
  if(changeMatch&&req.method==='POST'){
    const b=await bodyJson(req),decision=b.decision==='approve'?'approve':b.decision==='dismiss'?'dismiss':'',by=signer(b.by);
    if(!decision||!by)return json(res,400,{error:'اختر اعتماد التغيير أو استبعاده، واكتب اسم من راجع المصدر.'});
    const change=(await monitor.getChanges()).find(c=>c.id===changeMatch[1]);
    if(!change)return json(res,404,{error:'التغيير غير موجود.'});
    // Decide before writing anything: during a scan the decision is refused, so no opportunity is left behind for a
    // change that stays pending (review item 15). A change approved before keeps its one opportunity.
    if(monitor.isRunning())return json(res,409,{error:'الفحص الآلي جارٍ الآن. أعد المحاولة بعد انتهائه.'});
    if(change.status!=='تحتاج تحقق')return json(res,409,{error:`سبق البت في هذا التغيير (${change.status}).`});
    let opportunityId='';
    if(decision==='approve'){
      const windowStatus=text(b.windowStatus,30),title=text(b.title,220),opportunityUrl=text(b.opportunityUrl||change.url,500);
      if(!title||!['مفتوح','موسمي','مغلق'].includes(windowStatus)||!validDate(b.deadline)||!validWebUrl(opportunityUrl))return json(res,400,{error:'للاعتماد: اكتب عنوان الفرصة كما في المصدر، وحالة التقديم (مفتوح/موسمي/مغلق)، والموعد إن كان معلنًا.'});
      const now=new Date().toISOString();
      const record={...newRecord({title,sourceName:change.sourceName,sourceUrl:change.url,opportunityUrl,windowStatus,windowVerifiedBy:by,applicationMethod:text(b.applicationMethod,500)||'آلية التقديم كما في المصدر الرسمي؛ راجع الرابط.',deadline:text(b.deadline,10),status:'تم التحقق',notes:`اعتُمدت من تغيير رصده المرصد في «${change.sourceName}» بتاريخ ${String(change.detectedAt).slice(0,10)}.`},manualOpportunityFields),windowVerifiedAt:now,createdAt:now,updatedAt:now,fromChange:change.id};
      const kept=await mutateDb(db=>{db.manualOpportunities=db.manualOpportunities||[];const earlier=db.manualOpportunities.find(x=>x.fromChange===change.id);if(earlier)return earlier;db.manualOpportunities.unshift(record);ws.addActivity(db,{type:'manual-opportunity',id:record.id,action:'approve-change',summary:`${record.title} · ${windowStatus} · ${by}`});return record;});
      opportunityId=kept.id;
      if(windowStatus==='مفتوح')approvedOpportunityAlert({title,url:`/opportunities.html#manual-${encodeURIComponent(record.id)}`,by});
    }
    const decided=await monitor.decideChange(change.id,{decision,by,note:text(b.note,500),opportunityId});
    if(decision==='dismiss')await mutateDb(db=>{ws.addActivity(db,{type:'monitor-change',id:change.id,action:'dismiss',summary:`${change.sourceName} · ${by}`});return true;});
    log.info('monitor_change_decided',{decision});
    return json(res,200,{change:decided,opportunityId});
  }
  if(pathName==='/api/monitor/refresh'&&req.method==='POST') {
    const body=await bodyJson(req);let sourceIds=null;
    if(body.sourceIds!==undefined) {
      if(!Array.isArray(body.sourceIds)||!body.sourceIds.length||body.sourceIds.length>50||body.sourceIds.some(id=>typeof id!=='string'||! /^[a-z\d-]{1,80}$/i.test(id)))return json(res,400,{error:'قائمة مصادر إعادة الفحص غير صالحة.'});
      sourceIds=[...new Set(body.sourceIds)];
      // Every automatic source can be re-checked, the directory funders' own pages included.
      const sourceStatus=await monitor.getSourceHealth(),knownSources=new Map(sourceStatus.sources.map(source=>[source.id,source]));
      if(sourceIds.some(id=>!knownSources.has(id)))return json(res,400,{error:'تتضمن القائمة مصدرًا غير مراقب.'});
      if(sourceIds.some(id=>knownSources.get(id).manualOnly))return json(res,400,{error:'يتضمن الطلب مصدرًا مخصصًا للمراجعة اليدوية.'});
    }
    if(monitor.isRunning())return json(res,202,{running:true,alreadyRunning:true,scope:'current',message:'يوجد فحص جارٍ الآن؛ ستظهر نتيجته عند اكتماله.'});
    monitor.runMonitor(sourceIds).catch(error=>log.error('manual_monitor_scan_failed',{error}));
    log.info('monitor_scan_requested',{scope:sourceIds?'selected':'all',sourceCount:sourceIds?.length||null});
    return json(res,202,{running:true,scope:sourceIds?'selected':'all'});
  }
  if(pathName==='/api/opportunities'&&req.method==='GET') {
    const [opportunities,db,sourceStates]=await Promise.all([monitor.getOpportunities(),readDb(),monitor.getSourceStates()]);
    // previousVersions (title/URL history) and summaryOf are kept in the monitor state and backups; the page does not use them.
    return json(res,200,(await withFunderScope(db,opportunities)).map(({previousVersions,summaryOf,...item})=>{
      const record=db.opportunityApplications?.[item.id];
      const view=record?.windowStatus&&record.windowStatus!=='يحتاج تحقق'?{...item,windowStatus:record.windowStatus,windowVerifiedBy:record.windowVerifiedBy,windowVerifiedAt:record.windowVerifiedAt}:item;
      return {...view,detectedWindowStatus:item.windowStatus||'يحتاج تحقق',verification:monitoredVerification(item,record,sourceStates)};
    }));
  }
  if(pathName==='/api/monitor/status'&&req.method==='GET'){
    const [status,db]=await Promise.all([monitor.getStatus(),readDb()]);
    // The per-check history stays on the server (the page shows the latest result only).
    return json(res,200,{...status,sources:status.sources.map(({checkHistory,...source})=>({...source,review:db.sourceReviews?.[source.id]||null}))});
  }
  // Read-only operational views (no UI change; usable from reports or the API).
  if(pathName==='/api/integrity'&&req.method==='GET') {
    const db=await readDb();
    const [donors,monitored,status]=await Promise.all([allDonorsWithUpdates(db),monitor.getOpportunities().catch(()=>[]),monitor.getStatus().catch(()=>({sources:[]}))]);
    return json(res,200,ws.integrityReport({db,donors,monitored,sourceIds:status.sources.map(source=>source.id)}));
  }
  const readinessMatch=pathName.match(/^\/api\/readiness\/(auto|manual|donor)\/([a-z\d-]{1,80})$/i);
  if(readinessMatch&&req.method==='GET') {
    const db=await readDb(),kind=readinessMatch[1].toLowerCase(),id=kind==='auto'?readinessMatch[2].toLowerCase():readinessMatch[2];
    const view=await opportunityView(kind,id,db);
    if(!view)return json(res,404,{error:'الفرصة غير موجودة.'});
    const need=view.needId?(db.needs||[]).find(item=>item.id===view.needId)||null:null;
    return json(res,200,computeReadiness({opportunity:view.opportunity,verification:view.verification,need,documents:db.documents||[]}));
  }
  // Submission package for manual submission by the authorised representative. Nothing is sent.
  const packageMatch=pathName.match(/^\/api\/submission-package\/(auto|manual|donor)\/([a-z\d-]{1,80})$/i);
  if(packageMatch&&req.method==='GET') {
    const db=await readDb(),kind=packageMatch[1].toLowerCase(),id=kind==='auto'?packageMatch[2].toLowerCase():packageMatch[2];
    const view=await opportunityView(kind,id,db);
    if(!view)return json(res,404,{error:'الفرصة غير موجودة.'});
    const need=view.needId?(db.needs||[]).find(item=>item.id===view.needId)||null:null;
    const readiness=computeReadiness({opportunity:view.opportunity,verification:view.verification,need,documents:db.documents||[]});
    const pkg=buildSubmissionPackage({opportunity:view.opportunity,readiness,need});
    const profile=profileLib.withProfileDefaults(db.organizationProfile);
    const funder=view.funder||null;
    pkg.funder=funder?{id:funder.id,name:funder['الجهة'],registrationStatus:funder['حالة التسجيل لدى الجهة']||'غير معروف',registrationUrl:funder['رابط التسجيل']||'',applicationUrl:funder['رابط التقديم']||''}:null;
    pkg.funderBudget=funder?funderBudget({funder,need}):null;
    pkg.answers=profile.answers.filter(item=>item.text).map(({key,label,text:body,status,approvedBy})=>({key,label,text:body,status,approvedBy}));
    pkg.impact=profile.impact;
    if(funder){const codes=String(funder['شروط الأهلية']||'').split(',').map(item=>item.trim()).filter(Boolean);pkg.eligibility=funders.evaluateEligibility(codes,profile,{permitStatus:await currentPermitStatus(),registrationStatus:funder['حالة التسجيل لدى الجهة']||'غير معروف',today:core.riyadhDate()});}
    return json(res,200,pkg);
  }
  if(pathName==='/api/submissions/config'&&req.method==='GET'){const {enabled,from}=mailer.config();return json(res,200,{email:{enabled,from:enabled?from:''}});}
  if(pathName==='/api/submissions'&&req.method==='GET')return json(res,200,(await readDb()).submissions||[]);
  // Sends an application by email on the explicit order of a named authorised person.
  // Only for opportunities whose recorded channel is email, whose window was verified by the
  // team in the last 7 days, and only once. Nothing is recorded unless the send succeeds.
  const sendMatch=pathName.match(/^\/api\/submissions\/(auto|manual|donor)\/([a-z\d-]{1,80})\/email$/i);
  if(sendMatch&&req.method==='POST') {
    const body=await bodyJson(req),kind=sendMatch[1].toLowerCase(),id=kind==='auto'?sendMatch[2].toLowerCase():sendMatch[2],key=`${kind}:${id}`;
    const subject=text(body.subject,250),message=String(body.body??'').trim().slice(0,20000),authorizedBy=text(body.authorizedBy,100);
    if(body.confirm!==true||body.declaration!==true||!authorizedBy)return json(res,400,{error:'اكتب اسم المفوّض الذي يأمر بالإرسال، وأكّد مراجعة الرسالة والموافقة على إرسالها باسم الجمعية.'});
    if(!subject||!message)return json(res,400,{error:'موضوع الرسالة ونصها مطلوبان.'});
    if(/\[(?:يُستكمل|اسم ممثل|لا توجد وثائق)/.test(message))return json(res,400,{error:'في الرسالة حقول معلّمة لم تُستكمل؛ أكملها قبل الإرسال.'});
    if(!mailer.config().enabled)return json(res,503,{error:'الإرسال بالبريد غير مهيأ على الخادم. أضف إعدادات بريد الجمعية في متغيرات البيئة السرية.'});
    if(sendingNow.has(key))return json(res,409,{error:'يجري إرسال هذا الطلب الآن.'});
    sendingNow.add(key);
    try {
      const db=await readDb();
      const view=await opportunityView(kind,id,db);
      if(!view)return json(res,404,{error:'الفرصة غير موجودة.'});
      if((db.submissions||[]).some(item=>item.kind===kind&&item.opportunityId===id&&item.status==='sent')||view.opportunity.stage==='تم التقديم')return json(res,409,{error:'سُجّل تقديم هذا الطلب من قبل؛ لن يُرسل مرة ثانية.'});
      const need=view.needId?(db.needs||[]).find(item=>item.id===view.needId)||null:null;
      const pkg=buildSubmissionPackage({opportunity:view.opportunity,readiness:computeReadiness({opportunity:view.opportunity,verification:view.verification,need,documents:db.documents||[]}),need});
      if(pkg.channel.channel!=='email'||!pkg.channel.target)return json(res,400,{error:'قناة التقديم المسجلة لهذه الفرصة ليست بريدًا إلكترونيًا.'});
      if(pkg.blockers.length)return json(res,409,{error:`لا يمكن الإرسال الآن: ${pkg.blockers.join(' ')}`,blockers:pkg.blockers});
      const sent=await mailer.sendMail({to:pkg.channel.target,subject,text:message});
      const now=new Date().toISOString(),day=riyadhDate();
      const record={id:crypto.randomUUID(),kind,opportunityId:id,title:pkg.title,channel:'email',to:pkg.channel.target,subject,sentAt:now,messageId:sent.messageId,authorizedBy,status:'sent'};
      try {
        await mutateDb(current=>{
          current.submissions=Array.isArray(current.submissions)?current.submissions:[];current.submissions.unshift(record);
          const stage={status:'تم التقديم',date:day,reference:text(`بريد ${sent.messageId}`,100),updatedAt:now};
          if(kind==='auto'){const old=current.opportunityApplications[id]||{};const next={...old,...stage,owner:old.owner||authorizedBy};next.history=ws.trackHistory(old,next,['status','date','owner']);current.opportunityApplications[id]=next;}
          else if(kind==='manual'){const i=current.manualOpportunities.findIndex(x=>x.id===id);if(i>=0){const old=current.manualOpportunities[i];const next={...old,status:'تم التقديم',updatedAt:now,notes:[old.notes,`أُرسل بالبريد ${day} إلى ${pkg.channel.target} بأمر ${authorizedBy}.`].filter(Boolean).join('\n').slice(0,2500)};next.history=ws.trackHistory(old,next,['status']);current.manualOpportunities[i]=next;}}
          else {const old=current.applications[id]||{};const next={...old,...stage,owner:old.owner||authorizedBy,notes:String(old.notes||'')};next.history=ws.trackHistory(old,next,['status','date','owner']);current.applications[id]=next;}
          ws.addActivity(current,{type:'submission',id:key,action:'email-sent',summary:`${pkg.title} → ${pkg.channel.target} بأمر ${authorizedBy}`});
        });
      } catch(error) {
        log.error('submission_sent_but_not_recorded',{kind,id,messageId:sent.messageId,error});
        return json(res,500,{error:`أُرسلت الرسالة (المعرّف ${sent.messageId}) لكن تعذر تسجيلها في المرصد. سجّل التقديم يدويًا ولا تعد الإرسال.`,sent:true});
      }
      log.info('submission_email_sent',{kind,id,messageId:sent.messageId});
      return json(res,201,record);
    } finally { sendingNow.delete(key); }
  }
  // How each registered donor/opportunity accepts applications (email, login portal, web form, unknown).
  if(pathName==='/api/outcomes'&&req.method==='GET') {
    const db=await readDb();const [donors,monitored]=await Promise.all([allDonorsWithUpdates(db),monitor.getOpportunities().catch(()=>[])]);
    return json(res,200,outcomeSummary({db,donors,monitored}));
  }
  if(pathName==='/api/submission-channels'&&req.method==='GET') {
    const db=await readDb();
    const [donors,monitored]=await Promise.all([allDonorsWithUpdates(db),monitor.getOpportunities().catch(()=>[])]);
    const rows=[
      ...donors.map(d=>({kind:'donor',id:String(d.id),title:d['الجهة'],...classifyChannel({applicationUrl:d['رابط التقديم'],applicationMethod:d['قناة التقديم'],channelText:d['رابط التقديم كما ورد']})})),
      ...(db.manualOpportunities||[]).map(o=>({kind:'manual',id:o.id,title:o.title,...classifyChannel({applicationUrl:o.applicationUrl||o.formUrl,applicationMethod:o.applicationMethod})})),
      ...monitored.filter(o=>!String(o.confidence||'').includes('دليل خدمات ممكني القطاع')).map(o=>({kind:'auto',id:o.id,title:o.title,...classifyChannel({applicationUrl:o.applicationUrl,applicationMethod:o.applicationMethod})})),
    ];
    const counts=rows.reduce((acc,row)=>({...acc,[row.channel]:(acc[row.channel]||0)+1}),{});
    return json(res,200,{counts,rows});
  }
  // A page opened by a person. The browser says which; nothing else about the visit is taken from it.
  if(pathName==='/api/visit'&&req.method==='POST') {
    const page=text((await bodyJson(req,2000)).page,40);
    usage.touch(sessionFor(req),{page:/^[a-z][a-z-]*$/.test(page)?page:'',userAgent:req.headers['user-agent']});
    return send(res,204,'');
  }
  if(pathName==='/api/usage'&&req.method==='GET') {
    const session=sessionFor(req);
    if(!seesUsage(session,accessMode(qalbiLink.config())))return json(res,403,{error:'سجل الاستخدام لمدير لوحة قلبي فقط.'});
    const asked=Number(new URL(req.url,'http://localhost').searchParams.get('days')),days=[7,30,90,180].includes(asked)?asked:30;
    await usage.settled();
    const since=new Date(Date.now()-days*86400000).toISOString();
    const [visits,log,recordingSince]=await Promise.all([store().readVisits({since}),store().readEvents({limit:10000}),store().firstVisitAt()]);
    return json(res,200,{days,recordingSince,keepDays:usageLib.KEEP_DAYS,...usageLib.usageView({visits,events:log.events,me:session,since})});
  }
  if(pathName==='/api/activity'&&req.method==='GET') {
    // The full history from the append-only log, filtered by who (by), the record (ref) or its type (review item 35).
    const url=new URL(req.url,'http://localhost'),limit=Math.min(500,Math.max(1,Number(url.searchParams.get('limit'))||100));
    const {events}=await store().readEvents({limit,by:url.searchParams.get('by')||'',ref:url.searchParams.get('ref')||'',type:url.searchParams.get('type')||''});
    return json(res,200,events);
  }
  if(pathName==='/api/backups/import'&&req.method==='POST') {
    const body=await bodyJson(req,60_000_000);
    const snapshot=body.backup;
    if(!snapshot||typeof snapshot!=='object')return json(res,400,{error:'أرسل محتوى النسخة في الحقل backup.'});
    // Accept both the scheduled-backup format and the /api/backup download format.
    const parsed=snapshot.workspace?snapshot:{version:1,workspace:Object.fromEntries(Object.entries(snapshot).filter(([key])=>!['opportunityMonitor','donors'].includes(key))),opportunityMonitor:snapshot.opportunityMonitor};
    return restoreFromParsed(res,parsed,body.confirm===true);
  }
  return json(res,404,{error:'المسار غير موجود.'});
}

// Built files do not change while the server runs; their compressed form is made once per file and encoding.
// Brotli (smaller, for browsers that accept it) is made off the main thread so the first request does not stall others.
const compressedStatic=new Map();
const brotli=util.promisify(zlib.brotliCompress);
function acceptedEncoding(req) { const v=String(req?.headers?.['accept-encoding']||''); return /\bbr\b/i.test(v)?'br':/\bgzip\b/i.test(v)?'gzip':''; }
async function staticContent(target,encoding) {
  if(!encoding)return {body:await fs.readFile(target),encoding:''};
  const info=await fs.stat(target),key=`${target}|${info.mtimeMs}|${info.size}|${encoding}`;
  let body=compressedStatic.get(key);
  if(!body){
    const raw=await fs.readFile(target);
    if(raw.length<COMPRESS_MIN_BYTES)return {body:raw,encoding:''};
    body=encoding==='br'?await brotli(raw,{params:{[zlib.constants.BROTLI_PARAM_QUALITY]:11,[zlib.constants.BROTLI_PARAM_SIZE_HINT]:raw.length}}):zlib.gzipSync(raw,{level:9});
    if(compressedStatic.size>200)compressedStatic.clear();
    compressedStatic.set(key,body);
  }
  return {body,encoding};
}
// What stays reachable without a session while the Qalbi link is on: sign-in, health, the bundle and fonts the
// sign-in page needs, and the PWA manifest, icons and service worker.
// Radar roles. Qalbi's radar-only roles map to «موظف رصد» (does the work) and «متابعة» (sees everything, changes
// nothing). Every other Qalbi staff role keeps the full access it had before these roles existed.
let closedLogged=false;
// Who verified or decided: the signed-in person's own name (review item 34). A name typed in the form counts only
// in open mode, where nobody is signed in.
function signer(typed){const actor=ws.actorStore.getStore();return actor?.signedIn&&actor.name?String(actor.name).slice(0,100):text(typed,100);}
const RADAR_ROLES={admin:'مدير',monitor:'موظف رصد',viewer:'متابعة'};
// An allow-list: a Qalbi role not named here opens nothing (it used to fall through to admin).
const QALBI_TO_RADAR={admin:'admin',cases:'admin',medical:'admin',finance:'admin',comms:'admin',radar_monitor:'monitor',radar_oversight:'viewer'};
function radarRoleOf(qalbiRole){return Object.hasOwn(QALBI_TO_RADAR,String(qalbiRole))?QALBI_TO_RADAR[qalbiRole]:'';}
// Who may enter when the Qalbi link is off. Outside production nothing changes (open, for local work and tests).
// In production a broken or missing link no longer opens the radar to everyone: the team password is asked for,
// and with no password set the radar stays closed. RADAR_OPEN_ACCESS=1 restores open access on purpose.
function accessMode(link,env=process.env){
  if(link.on)return 'link';
  const production=env.NODE_ENV==='production'||Boolean(env.RAILWAY_ENVIRONMENT_NAME||env.RAILWAY_ENVIRONMENT);
  if(!production||env.RADAR_OPEN_ACCESS==='1')return 'open';
  return env.ADMIN_PASSWORD?'password':'closed';
}
// Sign-in times of named staff: the Qalbi administrator alone. The radar's own «admin» is wider (cases, medical,
// finance and communications staff have it too), so the Qalbi role is what counts. Local open mode shows it for work on it.
function seesUsage(session,mode){return session?.via==='qalbi'?session.qalbiRole==='admin':mode==='open'&&process.env.RADAR_OPEN_ACCESS!=='1';}
// What a role may not do. The oversight account only reads (it may still sign out, report page timings and turn
// notifications on for its own device); bulk imports, merges and backups stay with the admin.
const VIEWER_WRITES=new Set(['/api/auth/logout','/api/timing','/api/visit','/api/push/subscriptions']);
const ADMIN_ONLY=[/^\/api\/backup$/,/^\/api\/backups(?:\/|$)/,/^\/api\/directory\/(?:import|study\/import)$/,/^\/api\/donors\/(?:import|merge)$/];
function roleRefusal(role,method,pathname){
  if(role==='viewer'&&method!=='GET'&&!VIEWER_WRITES.has(pathname))return 'حساب المتابعة للاطلاع فقط؛ التعديل من حساب موظف الرصد.';
  if(role!=='admin'&&ADMIN_ONLY.some(re=>re.test(pathname))&&(method!=='GET'||/^\/api\/backup$|^\/api\/backups\/./.test(pathname)))return 'هذا الإجراء لمدير المرصد فقط.';
  return '';
}
const OPEN_PATHS=new Set(['/sso','/healthz','/login.html','/manifest.webmanifest','/sw.js','/apple-touch-icon.png','/logo.jpg','/favicon.ico','/api/auth/status','/api/auth/login','/api/auth/logout']);
function openWithoutSession(pathname) { return OPEN_PATHS.has(pathname)||/^\/(?:assets|fonts)\/[\w.-]+$/.test(pathname); }
function ssoPage(res,status,title,message,link) {
  const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const body=`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>${escape(title)} | مرصد فرص قلبي</title><style>:root{--ink:#0E1F1D;--muted:#5E6E6B;--teal:#0B5D57;--canvas:#FBF9F6;--card:#fff;--line:#ECE6DC}@media (prefers-color-scheme:dark){:root{--ink:#EAF2F0;--muted:#93A6A2;--teal:#5CC2B6;--canvas:#0C1513;--card:#14201E;--line:#24332F}}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--canvas);color:var(--ink);font-family:system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif}main{max-width:420px;margin:24px;padding:28px;border:1px solid var(--line);border-radius:20px;background:var(--card);text-align:center}h1{font-size:20px;margin:0 0 8px}p{color:var(--muted);line-height:1.8;margin:0 0 20px}a{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 20px;border-radius:999px;background:var(--teal);color:#fff;font-weight:700;text-decoration:none}@media (prefers-color-scheme:dark){a{color:#0C1513}}</style></head><body><main><h1>${escape(title)}</h1><p>${escape(message)}</p><a href="${escape(link)}">العودة إلى لوحة قلبي</a></main></body></html>`;
  res.writeHead(status,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"});
  res.end(body);
}
/** /sso?t=<token>[&next=/path]: the Qalbi admin panel's signed hand-off (HMAC, expiry, single-use nonce). */
async function ssoLogin(req,res,link) {
  if(req.method!=='GET'&&req.method!=='HEAD')return send(res,405,'Method not allowed',{'Allow':'GET','Content-Type':'text/plain; charset=utf-8'});
  const url=new URL(req.url,'http://radar.invalid');
  const result=qalbiLink.verifySsoToken(url.searchParams.get('t'),link.secret,ssoNonces);
  if(!result.ok) {
    log.warn('sso_rejected',{reason:result.reason});
    const message=result.reason==='expired'?'انتهت صلاحية رابط الدخول. ادخل من جديد من لوحة قلبي.':result.reason==='replay'?'استُخدم رابط الدخول هذا من قبل. ادخل من جديد من لوحة قلبي.':'رابط الدخول غير صالح. ادخل من لوحة قلبي.';
    return ssoPage(res,403,'تعذّر الدخول إلى المرصد',message,`${link.url}/admin/radar`);
  }
  const role=radarRoleOf(result.claims.role);
  if(!role){log.warn('sso_rejected',{reason:'unknown_role'});return ssoPage(res,403,'تعذّر الدخول إلى المرصد','دورك في لوحة قلبي لا يمنح دخول المرصد. راجع مدير المنصة.',`${link.url}/admin`);}
  const token=crypto.randomBytes(32).toString('base64url');
  await sessions.set(token,{role,name:result.claims.name,sub:result.claims.sub,qalbiRole:result.claims.role,via:'qalbi'});
  log.info('sso_login',{via:'qalbi'});
  if(req.method==='GET')usage.touch({role,name:result.claims.name,sub:result.claims.sub},{signIn:true,userAgent:req.headers['user-agent']});
  const secure=req.headers['x-forwarded-proto']==='https'||process.env.NODE_ENV==='production';
  // Lax (not Strict): the hand-off arrives as a top-level navigation from the Qalbi admin panel.
  res.writeHead(302,{'Location':qalbiLink.safeNext(url.searchParams.get('next')),'Set-Cookie':`${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_MS/1000}${secure?'; Secure':''}`,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
  res.end();
}
async function handler(req,res) {
  const pathname=requestPath(req);
  if(!pathname)return send(res,400,'Bad request',{'Content-Type':'text/plain; charset=utf-8'});
  if(pathname==='/healthz'&&req.method==='GET')return json(res,200,{ok:true});
  const link=qalbiLink.config(),mode=accessMode(link);
  if(pathname==='/sso')return link.on?ssoLogin(req,res,link):send(res,404,'Not found',{'Content-Type':'text/plain; charset=utf-8'});
  if(mode==='closed'){
    if(!closedLogged){closedLogged=true;log.error('radar_closed',{reason:'qalbi_link_off_and_no_password'});}
    if(pathname.startsWith('/api/'))return json(res,503,{error:'المرصد مغلق مؤقتاً: الربط مع لوحة قلبي غير مهيأ. راجع مسؤول المنصة.'});
    return ssoPage(res,503,'المرصد مغلق مؤقتاً','الربط مع لوحة قلبي غير مهيأ، فأُغلق المرصد حمايةً للبيانات. راجع مسؤول المنصة.',link.url?`${link.url}/admin`:'/');
  }
  // Password mode (production, link off): the app shell loads and shows the sign-in; every API but sign-in needs a session.
  if(mode==='password'&&pathname.startsWith('/api/')&&!openWithoutSession(pathname)&&!sessionFor(req))return json(res,401,{error:'سجّل الدخول بكلمة مرور الفريق.'});
  // Link on: every page and API needs a session, except what the sign-in itself needs.
  if(link.on&&!openWithoutSession(pathname)&&!sessionFor(req)) {
    if(pathname.startsWith('/api/'))return json(res,401,{error:'سجّل الدخول إلى المرصد من لوحة إدارة قلبي.',loginUrl:qalbiLink.loginUrl(link,'/')});
    const url=new URL(req.url,'http://radar.invalid');
    return send(res,302,'',{'Location':qalbiLink.loginUrl(link,`${url.pathname}${url.search}`)});
  }
  if(pathname.startsWith('/api/')) {
    const started=Date.now(),session=mode==='open'?null:sessionFor(req),role=session?.role||(mode==='open'||openWithoutSession(pathname)?'admin':'viewer');
    const refused=roleRefusal(role,req.method,pathname);
    if(refused){log.warn('role_refused',{role,method:req.method,path:pathname});return json(res,403,{error:refused,role});}
    try { await ws.actorStore.run({name:session?.name||(mode==='open'?'حساب الفريق':''),role,signedIn:Boolean(session),via:session?.via||''},()=>api(req,res,pathname)); }
    catch(error) { if(!error.status||error.status>=500)log.error('request_failed',{method:req.method,path:pathname,error}); fail(res,error); }
    // A saved change also shows the person is at work, even on a page opened long ago.
    if(session&&req.method!=='GET'&&res.statusCode<300&&!['/api/timing','/api/visit'].includes(pathname)&&!pathname.startsWith('/api/auth/'))usage.touch(session,{userAgent:req.headers['user-agent']});
    // Operational log for writes only: method, path, status, duration. Never bodies, cookies or passwords.
    if(req.method==='GET')log.info('api_read',{path:pathname.replace(/[\da-f]{8}-[\da-f-]{27}/gi,':id'),status:res.statusCode,ms:Date.now()-started});
    else if(!['/api/timing','/api/visit'].includes(pathname)&&!pathname.startsWith('/api/auth/'))log.info('api_write',{method:req.method,path:pathname.replace(/[\da-f]{8}-[\da-f-]{27}/gi,':id'),status:res.statusCode,ms:Date.now()-started});
    else if(pathname==='/api/auth/login'&&req.method==='POST'&&res.statusCode!==200)log.warn('login_rejected',{status:res.statusCode});
    return;
  }
  if(pathname==='/donors.json')return send(res,404,'Not found',{'Content-Type':'text/plain; charset=utf-8'});
  const requested=pathname==='/'?'index.html':pathname.replace(/^\/+/, '');
  const isHtmlRoute=path.extname(requested)==='.html'||!path.extname(requested);
  const routeFile=isHtmlRoute?'index.html':requested;
  const target=path.resolve(STATIC_ROOT,routeFile);
  if(!target.startsWith(STATIC_ROOT+path.sep)&&target!==path.join(STATIC_ROOT,'index.html'))return send(res,403,'Forbidden',{'Content-Type':'text/plain; charset=utf-8'});
  if(path.basename(requested)==='login.html'&&!link.on)return send(res,302,'',{'Location':'/'});
  if(req.method!=='GET'&&req.method!=='HEAD')return send(res,405,'Method not allowed',{'Allow':'GET, HEAD','Content-Type':'text/plain; charset=utf-8'});
  try {
    const ext=path.extname(target).toLowerCase(),type=staticTypes[ext]||'application/octet-stream';
    // Vite names files under /assets/ by content hash, so they never change under the same name.
    const cache=ext==='.html'?'no-store':routeFile.startsWith('assets/')?'public, max-age=31536000, immutable':'public, max-age=3600';
    const headers={'Content-Type':type,'X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow','X-Frame-Options':'DENY','Referrer-Policy':'strict-origin-when-cross-origin','Permissions-Policy':'camera=(), microphone=(), geolocation=()','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",'Cache-Control':cache};
    const compressible=/^(?:text\/|application\/(?:json|manifest))|svg|javascript/.test(type);
    let content=await staticContent(target,compressible?acceptedEncoding(req):'');
    if(content.encoding)Object.assign(headers,{'Content-Encoding':content.encoding,'Vary':'Accept-Encoding'});
    else if(compressible)headers.Vary='Accept-Encoding';
    headers['Content-Length']=content.body.length;
    res.writeHead(200,headers);
    if(req.method==='HEAD')return res.end();
    res.end(content.body);
  } catch(error) { send(res,error.code==='ENOENT'?404:500,error.code==='ENOENT'?'Not found':'Server error',{'Content-Type':'text/plain; charset=utf-8'}); }
}

const pushConfigured=!!(process.env.VAPID_PUBLIC_KEY&&process.env.VAPID_PRIVATE_KEY);
function configurePush(){if(pushConfigured)webPush.setVapidDetails(process.env.VAPID_SUBJECT||'mailto:care@qalbi.sa',process.env.VAPID_PUBLIC_KEY,process.env.VAPID_PRIVATE_KEY);}
async function deliverPush(payload) {
  if(!pushConfigured)return false;
  const db=await readDb(),subscriptions=db.pushSubscriptions||[];
  if(!subscriptions.length)return false;
  const results=await Promise.allSettled(subscriptions.map(subscription=>webPush.sendNotification(subscription,JSON.stringify(payload),{TTL:86400,urgency:'normal'})));
  const expiredEndpoints=new Set(results.flatMap((result,index)=>result.status==='rejected'&&[404,410].includes(result.reason?.statusCode)?[subscriptions[index].endpoint]:[]));
  if(expiredEndpoints.size)await mutateDb(current=>{current.pushSubscriptions=(current.pushSubscriptions||[]).filter(subscription=>!expiredEndpoints.has(subscription.endpoint));});
  for(const result of results)if(result.status==='rejected'&&!([404,410].includes(result.reason?.statusCode)))log.warn('push_delivery_failed',{statusCode:result.reason?.statusCode||'unknown'});
  return results.some(result=>result.status==='fulfilled');
}
// Automatic follow-up tasks: a relevant new opportunity, or an expired donation permit,
// becomes a dated task so it does not depend on someone noticing it.
const AUTO_TASK_DAILY_LIMIT=10;
function addDays(iso,days){const d=new Date(`${iso}T00:00:00Z`);d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);}
async function createOpportunityTask(opportunity) {
  if(!opportunity||!monitor.isUsefulOpportunity(opportunity)||monitor.isRetiredSourceItem(opportunity))return null;
  const fit=monitor.enrichQalbiFit(opportunity);
  if((fit.fitPriority??9)>2)return null;
  const day=core.riyadhDate();
  // Judge the opportunity as the page shows it (official calendars close grants the raw page still lists).
  const found=(await monitor.getOpportunities().catch(()=>[])).filter(item=>String(item.id)===String(opportunity.id));
  const [shown]=await withFunderScope(await readDb(),found);
  if(shown?.windowStatus==='مغلق'||shown?.regionFit?.out)return null;
  if(opportunity.summary||opportunity.windowStatus==='مغلق'||(/^\d{4}-\d{2}-\d{2}$/.test(String(opportunity.deadline||''))&&opportunity.deadline<day))return null;
  return mutateDb(db=>{
    if(db.tasks.some(task=>task.relatedType==='فرصة مرصودة'&&String(task.relatedId)===String(opportunity.id)))return null;
    if(db.tasks.filter(task=>task.source==='monitor'&&task.relatedType==='فرصة مرصودة'&&core.riyadhDate(new Date(task.createdAt))===day).length>=AUTO_TASK_DAILY_LIMIT)return null;
    const now=new Date().toISOString();
    const task={id:crypto.randomUUID(),title:`تحقق من فرصة: ${String(opportunity.title||'').slice(0,140)}`,relatedType:'فرصة مرصودة',relatedId:String(opportunity.id),dueDate:addDays(day,3),owner:'',status:'جديدة',notes:`أنشأها المرصد آليًا (${fit.fitCategory}). افتح المصدر الرسمي وتحقق من النافذة والأهلية وشرط التسجيل المسبق.`,source:'monitor',createdAt:now,updatedAt:now};
    db.tasks.unshift(task);ws.addActivity(db,{type:'task',id:task.id,action:'create',summary:task.title});return task;
  });
}
// An automatic «تحقق من فرصة» nobody has touched is closed by itself once the opportunity closes: nothing left to check.
async function closeStaleOpportunityTasks() {
  const closed=new Set((await monitor.getOpportunities().catch(()=>[])).filter(item=>item.windowStatus==='مغلق').map(item=>String(item.id)));
  if(!closed.size)return 0;
  return mutateDb(db=>{
    const now=new Date().toISOString();let n=0;
    for(const task of db.tasks||[]){
      if(task.source!=='monitor'||task.relatedType!=='فرصة مرصودة'||task.status!=='جديدة'||String(task.owner||'').trim()||!closed.has(String(task.relatedId)))continue;
      Object.assign(task,{status:'مكتملة',completedAt:now,updatedAt:now,notes:`${task.notes||''}\nأُغلقت آليًا: الفرصة مغلقة الآن.`.trim()});n++;
    }
    if(n)ws.addActivity(db,{type:'task',id:'auto-close',action:'update',summary:`إغلاق ${n} من مهام التحقق الآلية لفرص مغلقة`});
    return n;
  });
}
async function ensurePermitTask() {
  const status=await monitor.getStatus().catch(()=>null);
  // Expired, late reports, or ending within two months: renewal starts before the permit lapses, not after.
  const soon=item=>/^20\d{2}-\d{2}-\d{2}$/.test(String(item.permitExpiryDate||''))&&item.permitExpiryDate<=addDays(core.riyadhDate(),focus.RENEW_DAYS);
  const permits=(status?.sources||[]).filter(item=>/^qalbi-permit-/.test(item.id)&&(/منته/.test(item.permitStatus||'')||/متأخر/.test(item.permitReportsStatus||'')||soon(item)));
  if(!permits.length)return null;
  return mutateDb(db=>{
    const now=new Date().toISOString(),day=core.riyadhDate(),recent=addDays(day,-30);
    if(db.tasks.some(task=>task.relatedType==='ترخيص'&&task.relatedId==='donation-site-license'&&(task.status!=='مكتملة'||String(task.completedAt||task.updatedAt||'').slice(0,10)>=recent)))return null;
    const task={id:crypto.randomUUID(),title:'تجديد تصريح التبرع الإلكتروني وتسليم التقارير المتأخرة',relatedType:'ترخيص',relatedId:'donation-site-license',dueDate:addDays(day,7),owner:'',status:'جديدة',notes:`حسب صفحة المركز الوطني العامة: ${permits.map(item=>`${item.name}: ${item.permitStatus||''}${item.permitReportsStatus?` · التقارير: ${item.permitReportsStatus}`:''}`).join('؛ ')}`,source:'monitor',createdAt:now,updatedAt:now};
    db.tasks.unshift(task);ws.addActivity(db,{type:'task',id:task.id,action:'create',summary:task.title});return task;
  });
}
/** For what the team approves itself (a page change, or one the automatic alert left out): sent once a named team member has approved it as open. */
function approvedOpportunityAlert({title,url,by}) {
  log.info('opportunity_approved',{hasUrl:Boolean(url)});
  if(pushConfigured)deliverPush({title:'فرصة دعم معتمدة',body:`${String(title||'فرصة دعم').slice(0,110)} — اعتمدها ${String(by||'').slice(0,40)} من المصدر الرسمي.`,url}).catch(error=>log.error('push_dispatch_failed',{error}));
}
const isApprovedOpen=(windowStatus,by,at)=>windowStatus==='مفتوح'&&Boolean(String(by||'').trim())&&isRecentManualVerification(at);
function registerMonitorHandlers() {
  monitor.setNewOpportunityHandler(opportunity=>{
    // A detected opportunity only opens a review task (the «تحتاج تحقق» list). The alert for a suitable open one
    // goes out from dispatchDeadlineReminders within the hour, without waiting for anyone's approval.
    createOpportunityTask(opportunity).catch(error=>log.error('auto_task_failed',{error}));
  });
  monitor.setSourceFailureHandler(({id,name,failures})=>{
    log.warn('priority_source_failing',{source:id,failures});
    if(pushConfigured)deliverPush({title:'مصدر رصد أساسي متوقف',body:`${String(name||'مصدر').slice(0,80)}: تعذّر فحصه ${failures===2?'مرتين متتاليتين':`${failures} مرات متتالية`}. افتحه يدويًا حتى لا تفوتنا فرصة.`,url:'/sources.html'}).catch(error=>log.error('push_dispatch_failed',{error}));
  });
  const check=()=>ensurePermitTask().catch(error=>log.error('permit_task_failed',{error}));
  setTimeout(check,5*60*1000).unref?.();setInterval(check,12*3600*1000).unref?.();
}
let deadlineDispatchRunning=false;
async function dispatchDeadlineReminders() {
  if(!pushConfigured||deadlineDispatchRunning)return;
  deadlineDispatchRunning=true;
  try {
    const db=await readDb();if(!(db.pushSubscriptions||[]).length)return;
    const opportunities=await withFunderScope(db,await monitor.getOpportunities()),donors=await allDonorsWithUpdates(db),day=core.riyadhDate(),alertedBefore=key=>{const at=db.pushEvents?.[key];return Boolean(at)&&core.riyadhDate(new Date(at))<day;}; // a reminder never follows its first alert on the same day
   
    const candidates=[
      ...opportunities.filter(item=>!String(item.confidence||'').includes('دليل خدمات ممكني القطاع')).map(item=>{const record=db.opportunityApplications?.[item.id]||{},by=String(record.windowVerifiedBy||'').trim(),deadline=record.teamDeadline||item.deadline;return {id:`auto-${item.id}`,title:item.title,deadline,status:record.status||item.status,due:focus.isOpenWindow(item,record,day)&&focus.suitsQalbi(item,record)&&record.status!=='لا يناسبنا'&&(Boolean(by)||alertedBefore(focus.openAlertKey(item))),by,stale:!isRecentManualVerification(record.windowVerifiedAt),url:`/opportunities.html#auto-${encodeURIComponent(item.id)}`};}),
      ...(db.manualOpportunities||[]).map(item=>({id:`manual-${item.id}`,title:item.title,deadline:item.deadline,status:item.status,due:focus.isOpenWindow(item,{},day),by:String(item.windowVerifiedBy||'').trim(),stale:!isRecentManualVerification(item.windowVerifiedAt),url:`/opportunities.html#manual-${encodeURIComponent(item.id)}`})),
      ...donors.map(item=>{const listedWindow=item['نافذة مفتوحة الآن؟'],verified=listedWindow==='نعم'&&Boolean(String(item['آخر تحقق بواسطة الجمعية']||'').trim())&&isRecentManualVerification(item['آخر تحقق']);return {id:`donor-${item.id}`,title:item['الجهة'],deadline:item['الموعد النهائي'],status:db.applications?.[String(item.id)]?.status||item['حالة التقديم'],due:verified,by:'team',url:`/organization.html?id=${encodeURIComponent(item.id)}`};})
    ];
    const now=new Date(),today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Riyadh'}).format(now),todayMs=Date.parse(`${today}T12:00:00Z`),events=[];
    const localHour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Riyadh',hour:'2-digit',hourCycle:'h23'}).format(now));
    if(localHour<8)return; // what falls due overnight is told in the morning, not at half past midnight
    const activeTasks=(db.tasks||[]).filter(task=>task.status!=='مكتملة'),dueToday=activeTasks.filter(task=>task.dueDate===today).length,overdueTasks=activeTasks.filter(task=>task.dueDate&&task.dueDate<today).length,digestKey=`tasks|${today}`;
    if(localHour===8&&(dueToday||overdueTasks)&&!db.pushEvents?.[digestKey]) {
      const delivered=await deliverPush({title:'ملخص مهام قلبي لليوم',body:`مهام مستحقة اليوم: ${dueToday} · مهام متأخرة: ${overdueTasks}. افتح قائمة المهام لمراجعة المسؤول والموعد.`,url:'/tasks.html'});
      if(delivered)events.push(digestKey);
    }
    for(const item of candidates) {
      if(!/^20\d{2}-\d{2}-\d{2}$/.test(String(item.deadline||''))||item.deadline<today||['تم التقديم','قيد المراجعة','مقبول','مرفوض','مغلقة'].includes(item.status))continue;
      const days=Math.round((Date.parse(`${item.deadline}T12:00:00Z`)-todayMs)/86400000);
      const dayLabel=focus.CLOSING_REMINDERS[days];if(!dayLabel)continue;
      // An opportunity needs no approval (its first message comes before its reminders); a funder's own window still does.
      if(!item.due)continue;
      const key=`${item.id}|${item.deadline}|${days}|verified`;if(db.pushEvents?.[key])continue;
      const sent=await deliverPush({title:`تذكير: إغلاق ${dayLabel}`,body:`${String(item.title||'فرصة دعم').slice(0,110)} · ${!item.by?'مفتوحة بحسب الإعلان؛ راجع الشروط ورابط التقديم.':item.stale?'آخر تحقق من النافذة أقدم من ٧ أيام؛ افتح المصدر وأعد التحقق قبل التقديم.':'النافذة مؤكدة بتحقق حديث؛ راجع المتطلبات ورابط التقديم.'}`,url:item.url});
      if(sent)events.push(key);
    }
    // Newly open and suitable: one message for all of them, once per opportunity, without waiting for an approval.
    if(localHour>=8){
      const fresh=focus.openToAlert({monitored:opportunities,db,today}).map(item=>({item,key:item.key})).filter(({key})=>!db.pushEvents?.[key]);
      if(fresh.length&&await deliverPush(focus.openMessage(fresh.map(({item})=>item))))events.push(...fresh.map(({key})=>key));
      const announced=focus.announcedToAlert({monitored:opportunities,db,today}).filter(({key})=>!db.pushEvents?.[key]);
      if(announced.length&&await deliverPush(focus.announcedMessage(announced)))events.push(...announced.map(({key})=>key));
    }
    // Documents that end soon (30, 14, 7 days, the day itself) and yearly windows a funder's own site names (30 and 7 days before).
    const focusNow=await focusData(db);
    for(const doc of focusNow.alerts){
      if(![60,30,14,7,0].includes(doc.daysLeft))continue;
      const key=`doc|${doc.id}|${doc.expiresAt}|${doc.daysLeft}`;if(db.pushEvents?.[key])continue;
      const sent=await deliverPush(focus.documentReminder(doc));
      if(sent)events.push(key);
    }
    // Windows expected from past years: always sent as «متوقعة», and not tied to the team's approval of the funder.
    // One message per stage, however many windows reach it together.
    if(localHour>=8)for(const stage of [14,60]){
      const reached=focusNow.calendar.expected.filter(w=>expectedWindows.reminderStage(w.opensIn)===stage).map(w=>({w,key:`expected|${w.key}|${w.from}|${stage}`})).filter(({key})=>!db.pushEvents?.[key]);
      if(reached.length&&await deliverPush(expectedWindows.reminderMessage(reached.map(({w})=>w))))events.push(...reached.map(({key})=>key));
    }
    for(const cycle of focusNow.calendar.cycles){
      if(!cycle.opens||![30,7].includes(cycle.opensIn)||!cycle.verified)continue;
      const key=`season|${cycle.id}|${cycle.opens}|${cycle.opensIn}`;if(db.pushEvents?.[key])continue;
      const sent=await deliverPush({title:`تقترب دورة ${String(cycle.name).slice(0,60)}`,body:`حسب موقعها الرسمي: ${String(cycle.cycle).replace(/[«»]/g,'').slice(0,120)}. جهّز وثائقك الآن.`,url:cycle.href});
      if(sent)events.push(key);
    }
    if(events.length)log.info('reminders_sent',{count:events.length});
    // A first alert is remembered for 300 days: no repeat while a window stays open, and next year's round is news again.
    if(events.length)await mutateDb(current=>{current.pushEvents=current.pushEvents||{};for(const key of events)current.pushEvents[key]=new Date().toISOString();for(const [key,date] of Object.entries(current.pushEvents))if(Date.now()-Date.parse(date)>(/^(?:open|new)\|/.test(key)?300:90)*86400000)delete current.pushEvents[key];});
  } catch(error) { log.error('deadline_reminder_failed',{error}); }
  finally { deadlineDispatchRunning=false; }
}
function startDeadlineReminders() {
  if(!pushConfigured)return;
  setTimeout(()=>dispatchDeadlineReminders(),60_000).unref();
  setInterval(()=>dispatchDeadlineReminders(),60*60*1000).unref();
}
// Hourly «سلامة الأرقام»: counts and areas only in the log, never amounts or names.
async function logConsistency() {
  try {
    const db=await readDb(),r=checkConsistency({db,donors:await allDonorsWithUpdates(db)});
    log[r.errors?'warn':'info'](r.errors?'consistency_failed':'consistency_checked',{errors:r.errors,warnings:r.warnings,areas:[...new Set(r.issues.map(i=>i.area))]});
  } catch(error) { log.error('consistency_error',{error}); }
}
function startConsistencyChecks() { setTimeout(logConsistency,2*60*1000).unref(); setInterval(logConsistency,60*60*1000).unref(); }
function createAppServer() { return http.createServer(handler); }
async function main() {
  await fs.mkdir(DATA_DIR,{recursive:true});
  try { await migrateStoredWorkspace(); } catch(error) { log.error('workspace_migration_failed',{error}); }
  try { await seedActivityLog(); } catch(error) { log.error('activity_log_seed_failed',{error}); }
  try { await seedStoredWorkspace(); } catch(error) { log.error('funder_seed_failed',{error}); }
  try { await seedAnnouncedFunders(); } catch(error) { log.error('announced_funders_failed',{error}); }
  try { await importBundledStudies(); } catch(error) { log.error('funder_study_bundled_failed',{error}); }
  const donors=await readDonors().catch(()=>[]);
  log.info('startup',{port:PORT,dataDirConfigured:!!process.env.DATA_DIR,donorFileRecords:donors.length,pushConfigured});
  configurePush();
  registerMonitorHandlers();
  startDeadlineReminders();
  closeStaleOpportunityTasks().catch(error=>log.error('auto_task_close_failed',{error}));
  setInterval(()=>closeStaleOpportunityTasks().catch(error=>log.error('auto_task_close_failed',{error})),6*3600_000).unref();
  startConsistencyChecks();
  if(qalbiSync.start())log.info('qalbi_link',{on:true});
  await sessions.load();
  const server=createAppServer();
  server.listen(PORT,'0.0.0.0',()=>log.info('listening',{port:PORT,storage:store().kind}));
  // A deploy sends SIGTERM: stop taking new connections, let requests in flight finish (at most 8 s), then exit 0.
  let stopping=false;
  const stop=signal=>{if(stopping)return;stopping=true;log.info('shutdown',{signal});server.close(()=>process.exit(0));server.closeIdleConnections?.();setTimeout(()=>process.exit(0),8000).unref();};
  process.on('SIGTERM',()=>stop('SIGTERM'));process.on('SIGINT',()=>stop('SIGINT'));
  if(process.env.MONITOR_DISABLED!=='1')monitor.start();
  scheduleBackups();
}
if(require.main===module)main().catch(error=>{log.error('startup_failed',{error});process.exit(1);});
module.exports={verifyBackupBytes,collectBackupFiles,accessMode,radarRoleOf,qalbiSync,handler,createAppServer,readDb,mutateDb,createBackup,listBackups,migrateStoredWorkspace,seedStoredWorkspace,seedAnnouncedFunders,importBundledStudies,createOpportunityTask,ensurePermitTask,sessions,DATA_DIR};
