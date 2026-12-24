const headers = {"content-type":"application/json; charset=utf-8"};
const out=(data,status=200)=>new Response(JSON.stringify(data),{status,headers});
async function mac(keyBytes,message){const k=await crypto.subtle.importKey("raw",keyBytes,{name:"HMAC",hash:"SHA-256"},false,["sign"]);return new Uint8Array(await crypto.subtle.sign("HMAC",k,new TextEncoder().encode(message)));}
const hex=b=>[...b].map(x=>x.toString(16).padStart(2,"0")).join("");
async function verify(raw,token,maxAge){if(!raw||!token)return null;const p=new URLSearchParams(raw),hash=p.get("hash"),date=Number(p.get("auth_date"));if(!hash||!/^[a-f0-9]{64}$/i.test(hash)||!Number.isFinite(date))return null;const now=Math.floor(Date.now()/1000);if(date>now+60||now-date>maxAge)return null;p.delete("hash");const check=[...p.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+"="+v).join("\n");const secret=await mac(new TextEncoder().encode("WebAppData"),token),expected=hex(await mac(secret,check));let diff=expected.length^hash.length;for(let i=0;i<Math.min(expected.length,hash.length);i++)diff|=expected.charCodeAt(i)^hash.toLowerCase().charCodeAt(i);if(diff)return null;try{const u=JSON.parse(p.get("user")||"null");return u?.id?u:null}catch{return null}}
function cors(req,env){const o=req.headers.get("Origin");return o&&o===(env.ALLOWED_ORIGIN||"https://alisa-fox2011.github.io")?{"Access-Control-Allow-Origin":o,"Access-Control-Allow-Methods":"GET, POST, PUT, PATCH, DELETE, OPTIONS","Access-Control-Allow-Headers":"Content-Type, X-Telegram-Init-Data","Vary":"Origin"}:{}}
function finish(r,req,env){const h=new Headers(r.headers);h.set("Cache-Control","no-store");h.set("X-Content-Type-Options","nosniff");for(const [k,v] of Object.entries(cors(req,env)))h.set(k,v);return new Response(r.body,{status:r.status,headers:h})}
const fail=(s,n)=>out({error:s},n),time=x=>typeof x==="string"&&/^([01]\d|2[0-3]):[0-5]\d$/.test(x);
const STUDIO_TIME_ZONE="Europe/Moscow";
function studioDateParts(date){const p=new Intl.DateTimeFormat("en-CA",{timeZone:STUDIO_TIME_ZONE,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).formatToParts(date);return Object.fromEntries(p.filter(x=>x.type!=="literal").map(x=>[x.type,Number(x.value)]))}
function studioLocalToUtcIso(y,m,d,h=0,n=0){const target=Date.UTC(y,m-1,d,h,n),p=studioDateParts(new Date(target)),shown=Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second);return new Date(target+target-shown).toISOString()}
function studioDateKey(p){return String(p.year).padStart(4,"0")+"-"+String(p.month).padStart(2,"0")+"-"+String(p.day).padStart(2,"0")}
function studioDateTimeLabel(iso){return new Intl.DateTimeFormat("ru-RU",{timeZone:STUDIO_TIME_ZONE,dateStyle:"long",timeStyle:"short"}).format(new Date(iso))}
function localMonthBounds(month){const [y,m]=month.split("-").map(Number);return {start:studioLocalToUtcIso(y,m,1),end:studioLocalToUtcIso(y,m+1,1)}}
async function body(req){try{return await req.json()}catch{return null}}
async function admin(req,env,url){const adminIds=[env.ADMIN_TELEGRAM_USER_ID,...String(env.ADMIN_TELEGRAM_USER_IDS||"").split(",")].map(x=>String(x||"").trim()).filter(Boolean);if(!env.TELEGRAM_BOT_TOKEN||!adminIds.length)return fail("Панель мастера ещё не настроена.",503);const user=await verify(req.headers.get("X-Telegram-Init-Data"),env.TELEGRAM_BOT_TOKEN,Number(env.TELEGRAM_INIT_DATA_MAX_AGE||86400));if(!user)return fail("Откройте панель через Telegram.",401);if(!adminIds.includes(String(user.id)))return fail("Доступ разрешён только мастеру.",403);
if(url.pathname==="/api/admin/test-telegram"&&req.method==="POST"){
 const recipients=[...new Set(String(env.ADMIN_TELEGRAM_USER_IDS||"").split(",").map(x=>x.trim()).filter(x=>/^\d{1,20}$/.test(x)))];
 if(!env.TELEGRAM_BOT_TOKEN||!recipients.length)return fail("Не настроен список получателей контрольного сообщения.",503);
 const results=await Promise.all(recipients.map(async chat_id=>{try{const response=await fetch("https://api.telegram.org/bot"+env.TELEGRAM_BOT_TOKEN+"/sendMessage",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({chat_id,text:"ALICE — контрольное сообщение. Проверка связи с Telegram выполнена. Онлайн-запись остаётся отключённой.",disable_web_page_preview:true})});return response.ok}catch{return false}}));
 const sent=results.filter(Boolean).length;
 return sent===recipients.length?out({sent:true,recipients:sent}):out({sent:false,recipients:sent,total:recipients.length},502);
}
const db=env.DB,p=url.pathname,m=req.method;
if(p==="/api/admin/overview"&&m==="GET"){const [s,w,e,c,b]=await Promise.all([db.prepare("SELECT id,name,price_rub,duration_minutes,is_active FROM services ORDER BY id").all(),db.prepare("SELECT weekday,is_working,start_time,end_time FROM weekly_schedule ORDER BY weekday").all(),db.prepare("SELECT exception_date,is_working,start_time,end_time,note FROM schedule_exceptions WHERE exception_date>=date('now') ORDER BY exception_date").all(),db.prepare("SELECT telegram_user_id,client_name,is_allowed,created_at FROM allowed_clients ORDER BY client_name,telegram_user_id").all(),db.prepare("SELECT b.id,b.client_name,b.client_phone,b.starts_at,b.ends_at,b.status,s.name AS service_name FROM bookings b JOIN services s ON s.id=b.service_id WHERE b.status IN ('pending','confirmed','rejected') ORDER BY b.starts_at DESC LIMIT 200").all()]);return out({bookingEnabled:env.BOOKING_ENABLED==="true",services:s.results,weeklySchedule:w.results,exceptions:e.results,clients:c.results,bookings:b.results})}
let bm=p.match(/^\\/api\\/admin\\/bookings\\/([A-Za-z0-9-]+)$/);
if(bm&&m==="PATCH"){
 const b=await body(req)||{};
 if(!["confirm","reject"].includes(b.decision))return fail("Некорректное решение по заявке.",400);
 const id=bm[1],current=await db.prepare("SELECT b.id,b.telegram_user_id,b.starts_at,s.name AS service_name FROM bookings b JOIN services s ON s.id=b.service_id WHERE b.id=? AND b.status='pending'").bind(id).first();
 if(!current)return fail("Заявка не найдена или уже обработана.",409);
 const status=b.decision==="confirm"?"confirmed":"rejected";
 const updated=await db.prepare("UPDATE bookings SET status=? WHERE id=? AND status='pending' RETURNING id,status").bind(status,id).first();
 if(!updated)return fail("Заявка уже обработана. Обновите список.",409);
 const message=b.decision==="confirm"?"Ваша запись в ALICE подтверждена.\\nУслуга: "+current.service_name+"\\nДата и время: "+studioDateTimeLabel(current.starts_at):"К сожалению, мастер не смог подтвердить вашу запись в ALICE.\\nУслуга: "+current.service_name+"\\nДата и время: "+studioDateTimeLabel(current.starts_at)+"\\nСвяжитесь с мастером, чтобы выбрать другое время.";
 const notificationSent=await notifyClient(env,current.telegram_user_id,message);
 return out({ok:true,booking:updated,notificationSent});
}
let x=p.match(/^\/api\/admin\/weekly-schedule\/([0-6])$/);if(x&&m==="PUT"){const b=await body(req)||{},v=b.isWorking;if(typeof v!=="boolean"||(v&&(!time(b.startTime)||!time(b.endTime)||b.startTime>=b.endTime))||(!v&&(b.startTime!=null||b.endTime!=null)))return fail("Проверьте день и рабочие часы.",400);await db.prepare("INSERT INTO weekly_schedule(weekday,is_working,start_time,end_time) VALUES(?,?,?,?) ON CONFLICT(weekday) DO UPDATE SET is_working=excluded.is_working,start_time=excluded.start_time,end_time=excluded.end_time").bind(Number(x[1]),v?1:0,v?b.startTime:null,v?b.endTime:null).run();return out({ok:true})}
x=p.match(/^\/api\/admin\/exceptions\/(\d{4}-\d{2}-\d{2})$/);if(x&&m==="DELETE"){const d=new Date(x[1]+"T00:00:00Z");if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==x[1])return fail("Проверьте дату.",400);await db.prepare("DELETE FROM schedule_exceptions WHERE exception_date=?").bind(x[1]).run();return out({ok:true})}
x=p.match(/^\/api\/admin\/exceptions\/(\d{4}-\d{2}-\d{2})$/);if(x&&m==="PUT"){const b=await body(req)||{},v=b.isWorking,n=b.note??"";if((()=>{const d=new Date(x[1]+"T00:00:00Z");return !Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==x[1]})()||typeof v!=="boolean"||typeof n!=="string"||n.length>160||(v&&(!time(b.startTime)||!time(b.endTime)||b.startTime>=b.endTime))||(!v&&(b.startTime!=null||b.endTime!=null)))return fail("Проверьте дату и часы исключения.",400);await db.prepare("INSERT INTO schedule_exceptions(exception_date,is_working,start_time,end_time,note) VALUES(?,?,?,?,?) ON CONFLICT(exception_date) DO UPDATE SET is_working=excluded.is_working,start_time=excluded.start_time,end_time=excluded.end_time,note=excluded.note").bind(x[1],v?1:0,v?b.startTime:null,v?b.endTime:null,n.trim()).run();return out({ok:true})}
if(p==="/api/admin/services"&&m==="POST"){const b=await body(req)||{};if(typeof b.name!=="string"||b.name.trim().length<2||b.name.trim().length>100||!Number.isInteger(b.priceRub)||b.priceRub<0||!Number.isInteger(b.durationMinutes)||b.durationMinutes<10||b.durationMinutes>600)return fail("Проверьте название, цену и длительность услуги.",400);try{const r=await db.prepare("INSERT INTO services(name,price_rub,duration_minutes) VALUES(?,?,?) RETURNING id,name,price_rub,duration_minutes,is_active").bind(b.name.trim(),b.priceRub,b.durationMinutes).first();return out({service:r},201)}catch(e){if(String(e.message).includes("UNIQUE"))return fail("Услуга с таким названием уже есть.",409);throw e}}
x=p.match(/^\/api\/admin\/services\/(\d+)$/);if(x&&m==="DELETE"){const id=Number(x[1]);if(!Number.isSafeInteger(id)||id<1)return fail("Проверьте услугу.",400);const r=await db.prepare("UPDATE services SET is_active=0 WHERE id=? RETURNING id").bind(id).first();return r?out({ok:true}):fail("Услуга не найдена.",404)}
x=p.match(/^\/api\/admin\/services\/(\d+)$/);if(x&&m==="PATCH"){const id=Number(x[1]),b=await body(req)||{};if(!Number.isSafeInteger(id)||id<1||(b.name!==undefined&&(typeof b.name!=="string"||b.name.trim().length<2||b.name.trim().length>100))||(b.priceRub!==undefined&&(!Number.isInteger(b.priceRub)||b.priceRub<0))||(b.durationMinutes!==undefined&&(!Number.isInteger(b.durationMinutes)||b.durationMinutes<10||b.durationMinutes>600))||(b.isActive!==undefined&&typeof b.isActive!=="boolean")||!["name","priceRub","durationMinutes","isActive"].some(k=>b[k]!==undefined))return fail("Проверьте данные услуги.",400);const old=await db.prepare("SELECT id,name,price_rub,duration_minutes,is_active FROM services WHERE id=?").bind(id).first();if(!old)return fail("Услуга не найдена.",404);try{const r=await db.prepare("UPDATE services SET name=?,price_rub=?,duration_minutes=?,is_active=? WHERE id=? RETURNING id,name,price_rub,duration_minutes,is_active").bind(b.name===undefined?old.name:b.name.trim(),b.priceRub??old.price_rub,b.durationMinutes??old.duration_minutes,b.isActive===undefined?old.is_active:(b.isActive?1:0),id).first();return out({service:r})}catch(e){if(String(e.message).includes("UNIQUE"))return fail("Услуга с таким названием уже есть.",409);throw e}}
if(p==="/api/admin/clients"&&m==="POST"){const b=await body(req)||{},id=String(b.telegramUserId??""),name=b.clientName??"";if(!/^\d{1,20}$/.test(id)||!Number.isSafeInteger(Number(id))||typeof name!=="string"||name.trim().length>80)return fail("Укажите корректный Telegram ID и имя не длиннее 80 символов.",400);const r=await db.prepare("INSERT INTO allowed_clients(telegram_user_id,client_name,is_allowed) VALUES(?,?,1) ON CONFLICT(telegram_user_id) DO NOTHING RETURNING telegram_user_id,client_name,is_allowed,created_at").bind(id,name.trim()).first();if(!r)return fail("Клиент с таким Telegram ID уже существует. Измените его доступ отдельно.",409);return out({client:r},201)}
x=p.match(/^\/api\/admin\/clients\/(\d+)$/);if(x&&m==="PATCH"){const b=await body(req)||{};if(!Number.isSafeInteger(Number(x[1]))||typeof b.isAllowed!=="boolean")return fail("Проверьте Telegram ID и статус доступа.",400);const r=await db.prepare("UPDATE allowed_clients SET is_allowed=? WHERE telegram_user_id=? RETURNING telegram_user_id,client_name,is_allowed,created_at").bind(b.isAllowed?1:0,x[1]).first();return r?out({client:r}):fail("Клиент не найден.",404)}
if(p==="/api/admin/changes"&&m==="POST"){
 const b=await body(req)||{},ops=b.operations;
 if(!Array.isArray(ops)||ops.length>300)return fail("Слишком много изменений за один раз.",400);
 const statements=[];
 for(const op of ops){
  if(!op||typeof op!=="object"||typeof op.type!=="string")return fail("Некорректный формат изменений.",400);
  if(op.type==="service.create"){
   if(typeof op.name!=="string"||op.name.trim().length<2||op.name.trim().length>100||!Number.isInteger(op.priceRub)||op.priceRub<0||!Number.isInteger(op.durationMinutes)||op.durationMinutes<10||op.durationMinutes>600)return fail("Проверьте название, цену и длительность услуги.",400);
   statements.push(db.prepare("INSERT INTO services(name,price_rub,duration_minutes) VALUES(?,?,?)").bind(op.name.trim(),op.priceRub,op.durationMinutes));
  }else if(op.type==="service.update"){
   if(!Number.isSafeInteger(op.id)||op.id<1||typeof op.name!=="string"||op.name.trim().length<2||op.name.trim().length>100||!Number.isInteger(op.priceRub)||op.priceRub<0||!Number.isInteger(op.durationMinutes)||op.durationMinutes<10||op.durationMinutes>600||typeof op.isActive!=="boolean")return fail("Проверьте данные услуги.",400);
   statements.push(db.prepare("UPDATE services SET name=?,price_rub=?,duration_minutes=?,is_active=? WHERE id=?").bind(op.name.trim(),op.priceRub,op.durationMinutes,op.isActive?1:0,op.id));
  }else if(op.type==="service.deactivate"){
   if(!Number.isSafeInteger(op.id)||op.id<1)return fail("Проверьте услугу.",400);
   statements.push(db.prepare("UPDATE services SET is_active=0 WHERE id=?").bind(op.id));
  }else if(op.type==="weekly.set"){
   if(!Number.isInteger(op.weekday)||op.weekday<0||op.weekday>6||typeof op.isWorking!=="boolean"||(op.isWorking&&(!time(op.startTime)||!time(op.endTime)||op.startTime>=op.endTime))||(!op.isWorking&&(op.startTime!=null||op.endTime!=null)))return fail("Проверьте день и рабочие часы.",400);
   statements.push(db.prepare("INSERT INTO weekly_schedule(weekday,is_working,start_time,end_time) VALUES(?,?,?,?) ON CONFLICT(weekday) DO UPDATE SET is_working=excluded.is_working,start_time=excluded.start_time,end_time=excluded.end_time").bind(op.weekday,op.isWorking?1:0,op.isWorking?op.startTime:null,op.isWorking?op.endTime:null));
  }else if(op.type==="exception.set"){
   const d=new Date(String(op.date||"")+"T00:00:00Z");
   if(!/^\d{4}-\d{2}-\d{2}$/.test(op.date||"")||!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==op.date||typeof op.isWorking!=="boolean"||typeof (op.note??"")!=="string"||(op.note??"").length>160||(op.isWorking&&(!time(op.startTime)||!time(op.endTime)||op.startTime>=op.endTime))||(!op.isWorking&&(op.startTime!=null||op.endTime!=null)))return fail("Проверьте дату и часы исключения.",400);
   statements.push(db.prepare("INSERT INTO schedule_exceptions(exception_date,is_working,start_time,end_time,note) VALUES(?,?,?,?,?) ON CONFLICT(exception_date) DO UPDATE SET is_working=excluded.is_working,start_time=excluded.start_time,end_time=excluded.end_time,note=excluded.note").bind(op.date,op.isWorking?1:0,op.isWorking?op.startTime:null,op.isWorking?op.endTime:null,(op.note??"").trim()));
  }else if(op.type==="exception.delete"){
   const d=new Date(String(op.date||"")+"T00:00:00Z");
   if(!/^\d{4}-\d{2}-\d{2}$/.test(op.date||"")||!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==op.date)return fail("Проверьте дату.",400);
   statements.push(db.prepare("DELETE FROM schedule_exceptions WHERE exception_date=?").bind(op.date));
  }else if(op.type==="client.add"){
   const id=String(op.telegramUserId??"");
   if(!/^\d{1,20}$/.test(id)||!Number.isSafeInteger(Number(id))||typeof op.clientName!=="string"||op.clientName.trim().length>80)return fail("Укажите корректный Telegram ID и имя не длиннее 80 символов.",400);
   statements.push(db.prepare("INSERT INTO allowed_clients(telegram_user_id,client_name,is_allowed) VALUES(?,?,1) ON CONFLICT(telegram_user_id) DO NOTHING").bind(id,op.clientName.trim()));
  }else if(op.type==="client.access"){
   const id=String(op.telegramUserId??"");
   if(!/^\d{1,20}$/.test(id)||!Number.isSafeInteger(Number(id))||typeof op.isAllowed!=="boolean")return fail("Проверьте Telegram ID и статус доступа.",400);
   statements.push(db.prepare("UPDATE allowed_clients SET is_allowed=? WHERE telegram_user_id=?").bind(op.isAllowed?1:0,id));
  }else return fail("Неизвестный тип изменения.",400);
 }
 if(!statements.length)return out({ok:true,changes:0});
 await db.batch(statements);
 return out({ok:true,changes:statements.length});
}
return fail("Маршрут не найден.",404)}
async function notifyAdmins(env,message){
 const ids=[env.ADMIN_TELEGRAM_USER_ID,...String(env.ADMIN_TELEGRAM_USER_IDS||"").split(",")].map(x=>String(x||"").trim()).filter(Boolean);
 if(!env.TELEGRAM_BOT_TOKEN||!ids.length)return false;
 const results=await Promise.all(ids.map(async chat_id=>{try{const r=await fetch("https://api.telegram.org/bot"+env.TELEGRAM_BOT_TOKEN+"/sendMessage",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({chat_id,text:message,disable_web_page_preview:true})});return r.ok}catch{return false}}));
 return results.every(Boolean);
}
async function notifyClient(env,chatId,message){
 if(!env.TELEGRAM_BOT_TOKEN||!/^\\d{1,20}$/.test(String(chatId||"")))return false;
 try{const r=await fetch("https://api.telegram.org/bot"+env.TELEGRAM_BOT_TOKEN+"/sendMessage",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({chat_id:String(chatId),text:message,disable_web_page_preview:true})});return r.ok}catch{return false}
}
async function myBookings(req,env){
 const user=await verify(req.headers.get("X-Telegram-Init-Data"),env.TELEGRAM_BOT_TOKEN,Number(env.TELEGRAM_INIT_DATA_MAX_AGE||86400));
 if(!user)return fail("Откройте приложение через Telegram.",401);
 const q=await env.DB.prepare("SELECT b.id,b.client_name,b.starts_at,b.ends_at,b.status,s.name AS service_name FROM bookings b JOIN services s ON s.id=b.service_id WHERE b.telegram_user_id=? AND b.status IN ('pending','confirmed','rejected') ORDER BY b.starts_at DESC LIMIT 50").bind(String(user.id)).all();
 return out({bookings:q.results});
}
async function cancelBooking(req,env,id){
 const user=await verify(req.headers.get("X-Telegram-Init-Data"),env.TELEGRAM_BOT_TOKEN,Number(env.TELEGRAM_INIT_DATA_MAX_AGE||86400));
 if(!user)return fail("Откройте приложение через Telegram.",401);
 const r=await env.DB.prepare("UPDATE bookings SET status='cancelled' WHERE id=? AND telegram_user_id=? AND status IN ('pending','confirmed') RETURNING id,client_name,starts_at").bind(id,String(user.id)).first();
 if(!r)return fail("Запись не найдена или уже отменена.",404);
 const details=await env.DB.prepare("SELECT s.name FROM bookings b JOIN services s ON s.id=b.service_id WHERE b.id=?").bind(id).first();
 await notifyAdmins(env,"Отмена записи ALICE\nКлиент: "+r.client_name+"\nУслуга: "+(details?.name||"—")+"\nНачало: "+r.starts_at);
 return out({ok:true,booking:{id:r.id,status:"cancelled"}});
}
async function booking(req,env){
 if(env.BOOKING_ENABLED!=="true")return fail("Онлайн-запись временно закрыта.",423);
 const user=await verify(req.headers.get("X-Telegram-Init-Data"),env.TELEGRAM_BOT_TOKEN,Number(env.TELEGRAM_INIT_DATA_MAX_AGE||86400));
 if(!user)return fail("Откройте запись через Telegram.",401);
 const b=await body(req)||{},id=Number(b.serviceId),start=new Date(b.startsAt);
 if(!Number.isSafeInteger(id)||id<1||typeof b.name!=="string"||b.name.trim().length<2||b.name.trim().length>80||typeof b.phone!=="string"||b.phone.trim().length<7||b.phone.trim().length>30||typeof b.startsAt!=="string"||!Number.isFinite(start.getTime())||start.toISOString()!==b.startsAt)return fail("Проверьте услугу, имя, телефон и дату.",400);
 if(start.getTime()<=Date.now())return fail("Выберите время в будущем.",400);
 const db=env.DB,localStart=studioDateParts(start),localDate=studioDateKey(localStart),localMinute=localStart.hour*60+localStart.minute;
 if(localStart.second!==0)return fail("Выберите время с шагом 30 минут.",400);
 const service=await db.prepare("SELECT id,duration_minutes FROM services WHERE id=? AND is_active=1").bind(id).first();
 if(!service)return fail("Эта услуга сейчас недоступна.",400);
 const end=new Date(start.getTime()+service.duration_minutes*60000),localEnd=studioDateParts(end),endMinute=localEnd.hour*60+localEnd.minute;
 if(studioDateKey(localEnd)!==localDate||localEnd.second!==0||endMinute<=localMinute)return fail("Услуга должна полностью помещаться в рабочий день.",409);
 const clock=n=>String(Math.floor(n/60)).padStart(2,"0")+":"+String(n%60).padStart(2,"0");
 const startTime=clock(localMinute),endTime=clock(endMinute),startIso=start.toISOString(),endIso=end.toISOString();
 const sql="INSERT INTO bookings(id,service_id,client_name,client_phone,starts_at,ends_at,status,telegram_user_id) SELECT ?,?,?,?,?,?,'pending',? WHERE EXISTS(SELECT 1 FROM services WHERE id=? AND is_active=1 AND duration_minutes=?) AND (EXISTS(SELECT 1 FROM schedule_exceptions WHERE exception_date=? AND is_working=1 AND ? >= start_time AND ? <= end_time AND (? - (CAST(substr(start_time,1,2) AS INTEGER)*60+CAST(substr(start_time,4,2) AS INTEGER))) % 30=0) OR (NOT EXISTS(SELECT 1 FROM schedule_exceptions WHERE exception_date=?) AND EXISTS(SELECT 1 FROM weekly_schedule WHERE weekday=((CAST(strftime('%w',?) AS INTEGER)+6)%7) AND is_working=1 AND ? >= start_time AND ? <= end_time AND (? - (CAST(substr(start_time,1,2) AS INTEGER)*60+CAST(substr(start_time,4,2) AS INTEGER))) % 30=0))) AND NOT EXISTS(SELECT 1 FROM bookings WHERE status IN ('pending','confirmed') AND starts_at<? AND ends_at>?) RETURNING id,starts_at,ends_at,status";
 const r=await db.prepare(sql).bind(crypto.randomUUID(),id,b.name.trim(),b.phone.trim(),startIso,endIso,String(user.id),id,service.duration_minutes,localDate,startTime,endTime,localMinute,localDate,localDate,startTime,endTime,localMinute,endIso,startIso).first();
 if(r){
  const serviceName=await db.prepare("SELECT name FROM services WHERE id=?").bind(id).first();
  await notifyAdmins(env,"Новая запись ALICE\nКлиент: "+b.name.trim()+"\nТелефон: "+b.phone.trim()+"\nУслуга: "+(serviceName?.name||"—")+"\nВремя: "+startIso+"\nID: "+r.id);
  return out({booking:r},201);
}
 return fail("Выбранное время не входит в расписание или уже занято. Выберите другое.",409);
}
export default {async fetch(req,env){try{const u=new URL(req.url);if(req.method==="OPTIONS")return finish(new Response(null,{status:204}),req,env);let r;if(u.pathname==="/api/health"&&req.method==="GET")r=out({ok:true,service:"alice-nails-api"});else if(u.pathname==="/api/services"&&req.method==="GET"){const q=await env.DB.prepare("SELECT id,name,price_rub,duration_minutes FROM services WHERE is_active=1 ORDER BY id").all();r=out({services:q.results})}else if(u.pathname==="/api/availability"&&req.method==="GET"){const month=u.searchParams.get("month");if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month||""))r=fail("Укажите корректный месяц.",400);else{const bounds=localMonthBounds(month),last=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),1)).toISOString().slice(0,10);const [w,e,b]=await Promise.all([env.DB.prepare("SELECT weekday,is_working,start_time,end_time FROM weekly_schedule ORDER BY weekday").all(),env.DB.prepare("SELECT exception_date,is_working,start_time,end_time,note FROM schedule_exceptions WHERE exception_date>=? AND exception_date<? ORDER BY exception_date").bind(month+"-01",last).all(),env.DB.prepare("SELECT starts_at,ends_at FROM bookings WHERE status IN ('pending','confirmed') AND starts_at<? AND ends_at>?").bind(bounds.end,bounds.start).all()]);r=out({bookingEnabled:env.BOOKING_ENABLED==="true",weeklySchedule:w.results,exceptions:e.results,busy:b.results})}}else if(u.pathname.startsWith("/api/admin/"))r=await admin(req,env,u);else if(u.pathname==="/api/my-bookings"&&req.method==="GET")r=await myBookings(req,env);else if(u.pathname==="/api/bookings"&&req.method==="POST")r=await booking(req,env);else if((r=u.pathname.match(/^\/api\/bookings\/([A-Za-z0-9-]+)$/))&&req.method==="DELETE")r=await cancelBooking(req,env,r[1]);else r=fail("Маршрут не найден.",404);return finish(r,req,env)}catch(e){console.error("ALICE API error",e?.message||e);return finish(fail("Внутренняя ошибка сервера.",500),req,env)}}};