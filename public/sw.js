self.addEventListener('push',event=>{
  let payload={};
  try{payload=event.data?.json()||{};}catch{}
  event.waitUntil(self.registration.showNotification(payload.title||'مرصد فرص قلبي',{
    body:payload.body||'رُصدت فرصة دعم جديدة. افتح المرصد للتحقق من التفاصيل.',
    icon:'/logo.jpg',
    badge:'/logo.jpg',
    dir:'rtl',
    lang:'ar',
    tag:`qalbi-opportunity-${Date.now()}`,
    data:{url:payload.url||'/opportunities.html'}
  }));
});
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  const target=new URL(event.notification.data?.url||'/opportunities.html',self.location.origin).href;
  event.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(windows=>{
    for(const client of windows){if(new URL(client.url).origin===self.location.origin&&'focus'in client)return client.navigate(target).then(()=>client.focus());}
    return clients.openWindow(target);
  }));
});
