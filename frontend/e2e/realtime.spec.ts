import { test, expect } from '@playwright/test';

test('committed DM and group messages refresh another browser without polling', async ({ browser }) => {
  const a = await browser.newContext();
  const b = await browser.newContext();
  try {
    for (const [context, name] of [[a, 'chen'], [b, 'shen']] as const) {
      expect((await context.request.post('/api/auth/login', { data: {
        email: name + '@example.test', password: 'CampusCrew-Dev-2026',
      }})).ok()).toBeTruthy();
      await context.addInitScript(() => {
        const original = window.setInterval.bind(window);
        window.setInterval = (fn, ms, ...args) => original(fn, ms === 10000 ? 3600000 : ms, ...args);
      });
    }
    const me = await (await a.request.get('/api/auth/me')).json();
    const peer = await (await b.request.get('/api/auth/me')).json();
    const page = await b.newPage();
    const opened = page.waitForEvent('websocket', ws => new URL(ws.url()).pathname === '/api/ws');
    await page.goto('/#/discover');
    const socket = await opened;
    const marker = '实时私信 ' + Date.now();
    const frame = socket.waitForEvent('framereceived', f => String(f.payload).includes('dm.changed'));
    expect((await a.request.post('/api/messages/' + peer.id, {data:{body:marker}})).ok()).toBeTruthy();
    await frame;
    await expect(page.locator('.bell .num')).toBeVisible({timeout:2500});
    await page.goto('/#/chats?peer=' + me.id);
    await expect(page.locator('.message').filter({hasText:marker})).toBeVisible();
    const next = marker + ' 第二条';
    await a.request.post('/api/messages/' + peer.id, {data:{body:next}});
    await expect(page.locator('.message').filter({hasText:next})).toHaveCount(1,{timeout:2500});
    const post = await (await a.request.post('/api/posts',{data:{title:'实时群聊测试',category:'课程项目',
      description:'验证组队群消息',deadline:new Date(Date.now()+86400000).toISOString(),roles:[{name:'开发',capacity:2}]}})).json();
    const application = await (await b.request.post('/api/posts/'+post.id+'/applications',{data:{role_id:post.roles[0].id,message:'申请'}})).json();
    expect((await a.request.post('/api/applications/'+application.id+'/decision',{data:{action:'accept',reason:'通过'}})).ok()).toBeTruthy();
    const groups = await (await b.request.get('/api/chats')).json();
    const chat = groups.find((g:{post_id:number})=>g.post_id===post.id);
    await page.goto('/#/chats?chat='+chat.id);
    await expect(page.getByLabel('群聊内容')).toBeVisible();
    await a.request.post('/api/chats/'+chat.id,{data:{body:'组队实时消息'}});
    await expect(page.locator('.message').filter({hasText:'组队实时消息'})).toHaveCount(1,{timeout:2500});
  } finally {
    await a.close(); await b.close();
  }
});

test('HTTP polling works during socket outage and reconnect catches up', async ({ browser }) => {
  test.setTimeout(50000);
  const receiver = await browser.newContext();
  const sender = await browser.newContext();
  try {
    for (const [context, name] of [[receiver, 'chen'], [sender, 'zhou']] as const) {
      expect((await context.request.post('/api/auth/login', {data:{
        email:name+'@example.test',password:'CampusCrew-Dev-2026',
      }})).ok()).toBeTruthy();
    }
    const peer = await (await sender.request.get('/api/auth/me')).json();
    const me = await (await receiver.request.get('/api/auth/me')).json();
    const page = await receiver.newPage();
    let allow = false;
    await page.routeWebSocket('**/api/ws', socket => {
      if (allow) socket.connectToServer();
      else socket.close({code: 1013});
    });
    await page.goto('/#/chats?peer='+peer.id);
    await expect(page.getByLabel('私信内容')).toBeVisible();
    const send = (body:string) => sender.request.post('/api/messages/'+me.id,{data:{body}});
    await send('轮询降级测试');
    await expect(page.locator('.message').filter({hasText:'轮询降级测试'})).toBeVisible({timeout:13000});
    const reopened = page.waitForResponse(r => r.url().includes('/api/messages/'+peer.id+'?after=0'));
    await send('重连补齐测试');
    allow = true;
    await reopened;
    await expect(page.locator('.message').filter({hasText:'重连补齐测试'})).toHaveCount(1);
  } finally { await receiver.close(); await sender.close(); }
});

test('an idle socket still receives a committed event', async ({ page }) => {
  // Longer than the documented reverse proxy timeout; protocol pings keep the tunnel alive.
  test.setTimeout(155000);
  const login = await page.request.post('/api/auth/login', {data:{
    email:'shen@example.test',password:'CampusCrew-Dev-2026',
  }});
  expect(login.ok()).toBeTruthy();
  const opened = page.waitForEvent('websocket', ws => new URL(ws.url()).pathname === '/api/ws');
  await page.goto('/#/discover');
  const socket = await opened;
  await new Promise(resolve => setTimeout(resolve, 121000));
  expect(socket.isClosed()).toBe(false);
  const received = socket.waitForEvent('framereceived', f => String(f.payload).includes('dm.changed'));
  expect((await page.request.post('/api/messages/2',{data:{body:'空闲连接测试'}})).ok()).toBeTruthy();
  await received;
});
