'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('C:\\Users\\Irina\\AppData\\Local\\ZOTA-Monetization\\node_modules\\playwright');

const BASE = process.env.SAME_CALL_URL || 'https://127.0.0.1:8787';
const PLAYWRIGHT_BROWSERS_PATH = process.env.PLAYWRIGHT_BROWSERS_PATH;

async function newPage(browser, viewport, { permissions = ['microphone'], cookieToken } = {}) {
  const context = await browser.newContext({ viewport, permissions, ignoreHTTPSErrors:true });
  if (cookieToken) {
    await context.addCookies([{
      name:'__Host-session', value:cookieToken, url:BASE, httpOnly:true, secure:true, sameSite:'Lax',
    }]);
  }
  const page = await context.newPage();
  const errors=[];page.on('pageerror',error=>errors.push(error.message));page.on('console',message=>{if(message.type()==='error') errors.push(message.text());});
  return {context,page,errors};
}

async function noOverflow(page,label) {
  const dimensions=await page.evaluate(()=>({innerWidth:window.innerWidth,scrollWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth}));
  assert.ok(dimensions.scrollWidth <= dimensions.innerWidth + 1, `${label}: horizontal overflow ${JSON.stringify(dimensions)}`);
  const buttons=await page.locator('button:visible').evaluateAll(elements=>elements.map(element=>{const r=element.getBoundingClientRect();return {name:element.textContent?.trim()||element.getAttribute('aria-label')||element.id,width:r.width,height:r.height};}));
  assert.ok(buttons.every(button=>button.height >= 43.5), `${label}: small buttons ${JSON.stringify(buttons)}`);
}

async function testFree(browser,viewport,label) {
  const {context,page,errors}=await newPage(browser,viewport);await page.goto(BASE);
  await page.locator('#originalLine').waitFor();await noOverflow(page,label);assert.match(await page.locator('#originalLine').innerText(),/Bună ziua/);await noOverflow(page,`${label} sample call`);await page.locator('#endBtn').click();await page.locator('#sampleCall').waitFor();assert.equal(await page.locator('#sampleCall').isDisabled(),false);
  const locked=await page.locator('#savedTemplates').innerText();assert.match(locked,/Saved call templates/i);assert.match(locked,/Free calls are unchanged/i);assert.match(locked,/checkout isn’t configured/i);assert.match(locked,/no payment is requested/i);assert.doesNotMatch(locked,/\$\d/);assert.equal(await page.locator('#templateForm').isVisible(),false);
  await page.locator('#sampleCall').click();await page.locator('#originalLine').waitFor();assert.match(await page.locator('#originalLine').innerText(),/Bună ziua/);await noOverflow(page,`${label} sample call`);await page.locator('#endBtn').click();await page.locator('#sampleCall').waitFor();assert.equal(await page.locator('#sampleCall').isDisabled(),false);
  // Confusing-code failure is recoverable without leaving setup.
  await page.locator('#joinCall').click();assert.match(await page.locator('#connectionHelp').innerText(),/reply code/i);assert.match(await page.locator('#signalInputLabel').innerText(),/invite code/i);
  await page.locator('#signalInput').fill('not-a-valid-code');await page.locator('#applySignal').click();await page.locator('#setupStatus').filter({hasText:'Could not use that code'}).waitFor();assert.equal(await page.locator('#applySignal').isDisabled(),false);await noOverflow(page,`${label} error state`);await page.locator('#cancelSetup').click();assert.equal(await page.locator('#sampleCall').isDisabled(),false);
  assert.deepEqual(errors,[]);await context.close();
}

async function testRealCall(browser) {
  const host=await newPage(browser,{width:390,height:844});const guest=await newPage(browser,{width:1280,height:800});
  await host.page.goto(BASE);await guest.page.goto(BASE);
  await host.page.locator('#endBtn').click();await guest.page.locator('#endBtn').click();await host.page.locator('#sampleCall').waitFor();
  await host.page.locator('#myLang').selectOption('fr');await guest.page.locator('#myLang').selectOption('ro');
  await host.page.locator('#hostCall').click();await host.page.locator('#signalOutput').waitFor();await host.page.locator('#signalOutput').filter({hasText:''}).waitFor();await host.page.waitForFunction(()=>document.querySelector('#signalOutput').value.length>0);const invite=await host.page.locator('#signalOutput').inputValue();assert.ok(invite.length>10);await noOverflow(host.page,'phone real-call invite');await host.page.locator('#savedTemplates').scrollIntoViewIfNeeded();await noOverflow(host.page,'phone real-call scrolled');
  await guest.page.locator('#joinCall').click();await guest.page.locator('#signalInput').fill('invalid');await guest.page.locator('#applySignal').click();await guest.page.locator('#setupStatus').filter({hasText:'Could not use that code'}).waitFor();
  await guest.page.locator('#signalInput').fill(invite);await guest.page.locator('#applySignal').click();await guest.page.waitForFunction(()=>document.querySelector('#signalOutput').value.length>0);const reply=await guest.page.locator('#signalOutput').inputValue();assert.ok(reply.length>10);assert.match(await guest.page.locator('#signalOutputLabel').innerText(),/reply code/i);await noOverflow(guest.page,'desktop real-call reply');
  await host.page.locator('#signalInput').fill(reply);await host.page.locator('#applySignal').click();await host.page.waitForFunction(()=>document.querySelector('#callMessage')&&document.querySelector('#callMessage').offsetParent!==null);await guest.page.waitForFunction(()=>document.querySelector('#callMessage')&&document.querySelector('#callMessage').offsetParent!==null);await host.page.locator('#liveStatusText').filter({hasText:'Connected'}).waitFor();await guest.page.locator('#liveStatusText').filter({hasText:'Connected'}).waitFor();
  await guest.page.locator('#callMessage').fill('Bună ziua! Cum merge totul?');
  await guest.page.locator('#callMessage').press('Enter');await host.page.locator('#originalLine').filter({hasText:'Bună ziua'}).waitFor();assert.match(await host.page.locator('#originalLine').innerText(),/Bună ziua! Cum merge totul\?/);const translated=await host.page.locator('#translatedLine').innerText();assert.ok(translated.trim().length>0);await noOverflow(host.page,'phone real-call message');await noOverflow(guest.page,'desktop real-call message');await host.page.locator('#endBtn').click();await guest.page.locator('#endBtn').click();
  assert.deepEqual(host.errors,[]);assert.deepEqual(guest.errors,[]);await host.context.close();await guest.context.close();
}

async function testPremiumTemplates(browser,viewport,label) {
  const {context,page,errors}=await newPage(browser,viewport,{cookieToken:'e2e-premium-token'});await page.goto(BASE);
  await page.locator('#endBtn').click();await page.locator('#sampleCall').waitFor();
  await page.locator('#templateForm').waitFor({state:'visible'});await page.locator('#templatesAccess').filter({hasText:'Paid access active'}).waitFor();await noOverflow(page,`${label} premium setup`);
  const templateName=`Weekly check-in ${label} ${Date.now()}`;const templateMessage='What changed this week?';
  await page.locator('#templateName').fill(templateName);await page.locator('#templateMessage').fill(templateMessage);await page.locator('#templateLanguage').selectOption('en');await page.locator('#templateForm button[type="submit"]').click();await page.locator('#templateStatus').filter({hasText:'Template saved'}).waitFor();await page.locator('.template-card').filter({hasText:templateName}).waitFor();assert.match(await page.locator('.template-card').filter({hasText:templateName}).innerText(),/What changed this week\?/);await noOverflow(page,`${label} saved template`);
  await page.locator('.template-card').getByRole('button',{name:`Use template ${templateName}`}).click();assert.equal(await page.locator('#myLang').inputValue(),'en');assert.equal(await page.locator('#callMessage').inputValue(),'What changed this week?');assert.match(await page.locator('#templateStatus').innerText(),/Nothing is sent until you press Send/i);
  await page.reload();await page.locator('#endBtn').click();await page.locator('.template-card').filter({hasText:templateName}).waitFor();await page.locator('.template-card').getByRole('button',{name:`Delete template ${templateName}`}).click();await page.locator('#templateStatus').filter({hasText:'Template deleted'}).waitFor();
  await page.waitForFunction(name=>![...document.querySelectorAll('.template-card')].some(card=>card.textContent.includes(name)),templateName);
  assert.equal(await page.locator('.template-card').filter({hasText:templateName}).count(),0);
  assert.deepEqual(errors,[]);await context.close();
}

(async()=>{
  const browser=await chromium.launch({headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
  try {
    await testFree(browser,{width:390,height:844},'phone');await testFree(browser,{width:1280,height:800},'desktop');await testRealCall(browser);await testPremiumTemplates(browser,{width:390,height:844},'phone');await testPremiumTemplates(browser,{width:1280,height:800},'desktop');
    // Existing account controls retain their complete mobile flow.
    const {context,page}=await newPage(browser,{width:390,height:844},{cookieToken:'e2e-premium-token'});await page.goto(BASE+'/settings.html');await page.locator('[data-action="logout"]').waitFor({state:'visible'});await page.locator('[data-action="logout"]').click();await page.locator('#status').filter({hasText:'guest mode'}).waitFor();await noOverflow(page,'phone account settings');await context.close();
    console.log('Playwright phone + desktop free, real-call, premium template, failure, persistence and account flows passed.');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
