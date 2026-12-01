const { chromium } = require('playwright');
// End-to-end test against mock ChatGPT/Claude pages. Run: node tools/e2e-test.cjs (needs Playwright + Chromium).
const path = require('path');
const EXT = path.resolve(__dirname, '..');
const SP = require('fs').mkdtempSync(path.join(require('os').tmpdir(), 'tk-e2e-'));

const chatgptPage = (title) => `<!doctype html><html><head><title>${title}</title></head><body style="background:#fff">
<nav><a href="/c/abc123" aria-current="page">${title}</a></nav>
<main id="thread">
 <div data-message-author-role="user"><p>How do I write a python function to fix this bug in my api code?</p></div>
 <div data-message-author-role="assistant"><p>Here is a function that handles the error. Use try/except around the api call. The quokka keyword is unique.</p></div>
</main>
<form><div id="prompt-textarea" contenteditable="true" style="min-height:40px;border:1px solid #ccc;width:600px;margin-top:300px"></div>
<button type="button" data-testid="send-button" id="send">Send</button></form>
<script>
let n=0;
document.getElementById('send').onclick=()=>{
  const c=document.getElementById('prompt-textarea'); const t=c.innerText.trim(); if(!t) return;
  const u=document.createElement('div'); u.setAttribute('data-message-author-role','user'); u.textContent=t; thread.appendChild(u);
  c.innerHTML='';
  const stop=document.createElement('button'); stop.setAttribute('data-testid','stop-button'); stop.textContent='Stop'; document.body.appendChild(stop);
  setTimeout(()=>{ stop.remove(); const a=document.createElement('div'); a.setAttribute('data-message-author-role','assistant'); a.textContent='Reply '+(++n)+' to: '+t.slice(0,40); thread.appendChild(a); },900);
};
</script></body></html>`;

const claudePage = `<!doctype html><html><head><title>Planning a trip - Claude</title></head><body>
<div data-testid="user-message">Help me compare quokka habitats</div>
<div class="font-claude-response">Quokkas live on Rottnest Island.</div>
<div class="ProseMirror" contenteditable="true" style="min-height:40px;margin-top:200px;width:500px;border:1px solid #ccc"></div>
<button aria-label="Send message">Send</button></body></html>`;

(async () => {
  const ctx = await chromium.launchPersistentContext(path.join(SP, 'profile-' + Date.now()), {
    headless: true, channel: 'chromium',
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
    viewport: { width: 1280, height: 800 },
  });
  const errors = [];
  await ctx.route('https://chatgpt.com/**', (r) => r.fulfill({ contentType: 'text/html', body: chatgptPage('Python api bug fix') }));
  await ctx.route('https://claude.ai/**', (r) => r.fulfill({ contentType: 'text/html', body: claudePage }));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push('console: ' + m.text()));
  await page.goto('https://chatgpt.com/c/abc123');
  await page.waitForSelector('#threadkeeper-root', { state: 'attached', timeout: 10000 });
  console.log('overlay injected');
  const sr = (sel) => page.locator('#threadkeeper-root').locator(sel);

  // indexing
  await page.waitForTimeout(2500);
  let sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'));
  const store = async () => sw.evaluate(() => chrome.storage.local.get(null));
  let s = await store();
  console.log('chats indexed:', Object.keys(s.chats || {}), 'autoTags:', s.chats?.['chatgpt:abc123']?.autoTags);

  // panel + folder
  await sr('#tk-launch').click();
  await sr('[data-c="newfolder"]').click();
  await sr('input[name="name"]').fill('Client work');
  await sr('.tk-modal button[type="submit"]').click();
  await page.waitForTimeout(300);
  const fid = (await store()).folders[0].id;
  await sr('select[data-cur="folder"]').selectOption(fid);
  await sr('[data-cur="pin"]').click();
  await page.waitForTimeout(400);
  s = await store();
  console.log('folder:', s.folders[0].name, 'chat folder ok:', s.chats['chatgpt:abc123'].folderId === fid, 'pinned:', s.chats['chatgpt:abc123'].pinned);
  await page.screenshot({ path: path.join(SP, 'panel-chats.png') });

  // // prompt trigger with variables
  await sr('[data-a="close"]').click();
  await page.click('#prompt-textarea');
  await page.keyboard.type('Please //expl');
  await page.waitForTimeout(400);
  console.log('picker visible:', await sr('#tk-picker').isVisible(), 'items:', await sr('.tk-picker-item').count());
  await page.screenshot({ path: path.join(SP, 'picker.png') });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  await sr('textarea[name="v0"]').fill('recursion');
  await sr('.tk-modal button[type="submit"]').click();
  await page.waitForTimeout(300);
  console.log('composer after prompt:', JSON.stringify(await page.innerText('#prompt-textarea')));

  // send -> stats + chime path
  await page.click('#send');
  await page.waitForTimeout(2500);
  s = await store();
  console.log('stats today:', JSON.stringify(Object.values(s.stats.days)[0]));

  // chain via ..
  await page.click('#prompt-textarea');
  await page.keyboard.type('..');
  await page.waitForTimeout(400);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  await sr('textarea[name="v0"]').fill('freelance pricing');
  await sr('.tk-modal button[type="submit"]').click();
  await page.waitForTimeout(9000);
  const msgs = await page.locator('[data-message-author-role]').allInnerTexts();
  console.log('messages after chain:', msgs.length, msgs.slice(-6).map((m) => m.slice(0, 50)));

  // bookmark via hover toolbar
  await page.hover('[data-message-author-role="assistant"] >> nth=0');
  await page.waitForTimeout(200);
  await sr('[data-mb="bookmark"]').click();
  await page.waitForTimeout(300);
  console.log('bookmarks:', (await store()).bookmarks.length);

  // find in chat
  await page.keyboard.press('Alt+Shift+F');
  await page.keyboard.type('quokka');
  await page.waitForTimeout(400);
  console.log('find count:', await sr('#tk-find-count').innerText());
  await page.keyboard.press('Escape');

  // export md
  const [dl] = await Promise.all([page.waitForEvent('download'), (async () => { await sr('#tk-launch').click(); await sr('[data-tab="tools"]').click(); await sr('[data-t="export"][data-fmt="md"]').click(); })()]);
  const fs = require('fs'); const p = await dl.path();
  console.log('export file:', dl.suggestedFilename(), fs.readFileSync(p, 'utf8').split('\n').slice(0, 9).join(' | '));
  await page.screenshot({ path: path.join(SP, 'panel-tools.png') });

  // claude page index + cross-platform search + mention
  const p2 = await ctx.newPage();
  p2.on('pageerror', (e) => errors.push('claude pageerror: ' + e.message));
  await p2.goto('https://claude.ai/chat/xyz789');
  await p2.waitForTimeout(2800);
  s = await store();
  console.log('claude indexed title:', s.chats['claude:xyz789']?.title);
  await p2.keyboard.press('Control+Shift+Period');
  await p2.waitForTimeout(300);
  const sr2 = (sel) => p2.locator('#threadkeeper-root').locator(sel);
  await sr2('#s-q').fill('quokka');
  await sr2('#s-form button[type="submit"]').click();
  await p2.waitForTimeout(500);
  console.log('search groups:', await sr2('.res-plat').allInnerTexts());
  await p2.screenshot({ path: path.join(SP, 'search.png') });
  await sr2('[data-a="close"]').click();
  await p2.click('.ProseMirror');
  await p2.keyboard.type('Use this @@python');
  await p2.waitForTimeout(400);
  await p2.keyboard.press('Enter');
  await p2.waitForTimeout(400);
  console.log('mention inserted:', (await p2.innerText('.ProseMirror')).slice(0, 120).replace(/\n/g, ' / '));

  // palette
  await p2.keyboard.press('Control+Shift+K');
  await p2.waitForTimeout(300);
  console.log('palette items:', await sr2('#tk-pal-list .tk-picker-item').count());

  console.log('ERRORS:', errors.length ? errors : 'none');
  await ctx.close();
})().catch((e) => { console.error('TEST FAILED', e); process.exit(1); });
