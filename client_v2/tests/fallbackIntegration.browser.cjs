// Local-only browser verification. Mocks health responses inside an isolated
// Chromium session; it never stops a service or changes backend data.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const base = process.env.FALLBACK_TEST_URL || 'http://localhost:5173';
  const theme = process.env.FALLBACK_TEST_THEME || 'dark';
  assert.ok(['dark', 'light'].includes(theme));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'vq-fallback-integration-'));
  const chrome = spawn(process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', '--no-first-run', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
  ], { windowsHide: true, stdio: 'ignore' });
  let ws;
  let send;
  try {
    let port;
    for (let i = 0; i < 80; i++) {
      try { port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; break; } catch {}
      await sleep(150);
    }
    assert.ok(port, 'Chromium debugging endpoint started');
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    ws = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let id = 0;
    const pending = new Map();
    let health = 'healthy';
    let crash = false;
    let providerCrash = false;
    let entrySyntaxError = false;
    let fallbackModuleUnavailable = false;
    let testDashboardPages = false;
    let requests = 0;
    send = (method, params = {}) => new Promise((resolve, reject) => {
      const next = ++id;
      const timeout = setTimeout(() => { pending.delete(next); reject(Error(`CDP timeout: ${method}`)); }, 15000);
      pending.set(next, { resolve, reject, timeout });
      ws.send(JSON.stringify({ id: next, method, params }));
    });
    ws.onmessage = async event => {
      const message = JSON.parse(event.data);
      if (pending.has(message.id)) {
        const item = pending.get(message.id); pending.delete(message.id); clearTimeout(item.timeout);
        message.error ? item.reject(Error(message.error.message)) : item.resolve(message.result);
      } else if (message.method === 'Fetch.requestPaused') {
        const { requestId, request } = message.params;
        try {
          if (new URL(request.url).pathname.endsWith('/health')) {
            requests++;
            const status = health === 'healthy' ? 200 : health === 'permission' ? 403 : 503;
            const body = health === 'healthy' ? { status: 'ok' } : health === 'maintenance' ? { code: 'MAINTENANCE_MODE' } : {};
            await send('Fetch.fulfillRequest', { requestId, responseCode: status, responseHeaders: [
              { name: 'Content-Type', value: 'application/json' }, { name: 'Access-Control-Allow-Origin', value: '*' },
            ], body: Buffer.from(JSON.stringify(body)).toString('base64') });
          } else if (entrySyntaxError && new URL(request.url).pathname === '/src/main.jsx') {
            await send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/javascript' }],
              body: Buffer.from('export const PRIVATE_SYNTAX_ERROR = ;').toString('base64') });
          } else if (fallbackModuleUnavailable && request.url.includes('/src/components/FallbackScreen.jsx')) {
            await send('Fetch.failRequest', { requestId, errorReason: 'Failed' });
          } else if (testDashboardPages && request.url.includes('/src/components/Auth/IsAuth.jsx')) {
            await send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/javascript' }],
              body: Buffer.from('export default function TestAuth({children}){return children;}').toString('base64') });
          } else if (testDashboardPages && request.url.includes('/src/hooks/useDetectionScheduleEvents.js')) {
            await send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/javascript' }],
              body: Buffer.from('export default function useDetectionScheduleEvents(){throw new TypeError("PRIVATE_SCHEDULE_ERROR");}').toString('base64') });
          } else if (testDashboardPages && request.url.includes('/src/page/user/EmailMonitoring/EmailMonitoringDashboard.jsx')) {
            await send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/javascript' }],
              body: Buffer.from('export default function BrokenPage(){throw new TypeError("PRIVATE_OUTLET_ERROR");}').toString('base64') });
          } else if (testDashboardPages && request.url.includes('/src/page/user/Configure/CameraSettings.jsx')) {
            await send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/javascript' }],
              body: Buffer.from('export default function HealthyPage(){return "Local healthy page fixture";}').toString('base64') });
          } else if (providerCrash && request.url.includes('/src/context/AuthContext.jsx')) {
            await send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/javascript' }],
              body: Buffer.from('export function AuthProvider(){throw new Error("PRIVATE_PROVIDER_ERROR");} export function useAuth(){return {};}').toString('base64') });
          } else if (crash && request.url.includes('/src/page/user/Users/UserForm.jsx')) {
            await send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/javascript' }],
              body: Buffer.from('export default function LocalTestCrash(){throw new Error("PRIVATE_TEST_ERROR");}').toString('base64') });
          } else await send('Fetch.continueRequest', { requestId });
        } catch (error) { if (ws.readyState === WebSocket.OPEN) console.error(error.message); }
      }
    };
    const evaluate = async expression => {
      const result = await send('Runtime.evaluate', { expression, returnByValue: true });
      if (result.exceptionDetails) throw Error(result.exceptionDetails.text);
      return result.result.value;
    };
    const waitFor = async (expression, label) => {
      for (let i = 0; i < 100; i++) {
        if (await evaluate(`Boolean(${expression})`)) {
          if (await evaluate('Boolean(document.querySelector(".vq-fallback"))')) {
            assert.equal(await evaluate('document.querySelector(".vq-fallback-screen").dataset.vqTheme'), theme);
            assert.equal(await evaluate('document.documentElement.dataset.vqTheme'), theme);
            const logos = await evaluate('[...document.querySelectorAll(".vq-fallback__logo")].filter(img=>getComputedStyle(img).display!=="none").map(img=>img.src)');
            assert.equal(logos.length, 1);
            assert.ok(logos[0].includes(theme === 'dark' ? 'logo-white' : 'logo-color'));
          }
          return;
        }
        await sleep(150);
      }
      const page = await evaluate('JSON.stringify({url:location.href,text:document.body.innerText.slice(0,1200)})');
      throw Error(`Timed out: ${label}; ${page}`);
    };
    const checkHealth = async () => {
      const previous = requests;
      await evaluate('window.dispatchEvent(new Event("focus"))');
      for (let i = 0; i < 40 && requests === previous; i++) await sleep(100);
      assert.ok(requests > previous, 'focus triggered a health probe');
      await sleep(150);
    };
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    await send('Network.setCacheDisabled', { cacheDisabled: true });
    await send('Fetch.enable', { patterns: [
      { urlPattern: '*/health' },
      { urlPattern: '*src/main.jsx*' },
      { urlPattern: '*src/components/FallbackScreen.jsx*' },
      { urlPattern: '*src/page/user/Users/UserForm.jsx*' },
      { urlPattern: '*src/context/AuthContext.jsx*' },
      { urlPattern: '*src/components/Auth/IsAuth.jsx*' },
      { urlPattern: '*src/hooks/useDetectionScheduleEvents.js*' },
      { urlPattern: '*src/page/user/EmailMonitoring/EmailMonitoringDashboard.jsx*' },
      { urlPattern: '*src/page/user/Configure/CameraSettings.jsx*' },
    ] });
    // Avoid a poll racing the intentionally sequenced focus checks.
    await send('Page.addScriptToEvaluateOnNewDocument', { source: 'const originalInterval=window.setInterval;window.setInterval=(fn,ms,...args)=>originalInterval(fn,ms===10000?600000:ms,...args);' });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('vq-theme', ${JSON.stringify(theme)}); } catch {}` });
    await send('Page.navigate', { url: `${base}/this-route-does-not-exist-fallback-test` });
    await waitFor('document.querySelector(".vq-fallback[data-state=not-found]")', '404 fallback');
    assert.equal(requests, 0, 'unknown URLs do not start health polling');
    console.log('PASS: unknown URLs show the full-screen 404');
    await send('Page.navigate', { url: `${base}/admin-login` });
    await waitFor('document.querySelector("input") && !document.querySelector(".vq-fallback")', 'normal login');
    await sleep(400);
    await evaluate('window.__fallbackDraftInput=document.querySelector("input");window.__fallbackDraftInput.value="local-test-draft"');
    health = 'unavailable';
    await checkHealth(); await checkHealth();
    assert.equal(await evaluate('Boolean(document.querySelector(".vq-fallback"))'), false, 'two failures are tolerated');
    await checkHealth();
    await waitFor('document.querySelector(".vq-fallback[data-state=unavailable]")', 'outage fallback');
    assert.equal(await evaluate('location.pathname'), '/admin-login');
    console.log('PASS: repeated health failures show service unavailable without redirecting');
    health = 'healthy'; await checkHealth();
    await waitFor('!document.querySelector(".vq-fallback")', 'outage recovery');
    assert.equal(await evaluate('document.querySelector("input")===window.__fallbackDraftInput && window.__fallbackDraftInput.value==="local-test-draft"'), true);
    console.log('PASS: recovery preserves the original page and draft');
    health = 'maintenance'; await checkHealth();
    await waitFor('document.querySelector(".vq-fallback[data-state=maintenance]")', 'maintenance fallback');
    health = 'healthy'; await checkHealth();
    await waitFor('!document.querySelector(".vq-fallback")', 'maintenance recovery');
    console.log('PASS: explicit maintenance and recovery');
    health = 'permission'; await checkHealth(); await checkHealth(); await checkHealth();
    assert.equal(await evaluate('Boolean(document.querySelector(".vq-fallback"))'), false);
    console.log('PASS: permission failures are not treated as service outages');
    health = 'healthy'; crash = true;
    await send('Page.reload');
    await waitFor('document.querySelector(".vq-fallback[data-state=error]")', 'rendering crash fallback');
    assert.equal(await evaluate('document.body.innerText.includes("PRIVATE_TEST_ERROR")'), false);
    console.log('PASS: rendering crash shows the generic error without exposing details');
    crash = false;
    await evaluate('document.querySelector(".vq-fallback__actions button").click()');
    await waitFor('document.querySelector("input") && !document.querySelector(".vq-fallback")', 'retry reload');
    console.log('PASS: Retry restores the original route after a crash');
    providerCrash = true;
    await send('Page.reload');
    await waitFor('document.querySelector(".vq-fallback[data-state=error]")', 'provider crash fallback');
    assert.equal(await evaluate('document.body.innerText.includes("PRIVATE_PROVIDER_ERROR")'), false);
    providerCrash = false;
    await evaluate('document.querySelector(".vq-fallback__actions button").click()');
    await waitFor('document.querySelector("input") && !document.querySelector(".vq-fallback")', 'provider crash recovery');
    console.log('PASS: crashes outside the router also show the fallback and recover on Retry');
    entrySyntaxError = true;
    await send('Page.reload');
    await waitFor('document.querySelector(".vq-fallback[data-state=error]")', 'entry syntax error fallback');
    assert.equal(await evaluate('document.body.innerText.includes("PRIVATE_SYNTAX_ERROR")'), false);
    fallbackModuleUnavailable = true;
    await send('Page.reload');
    await waitFor('document.querySelector("#root > main[role=alert] a")', 'startup fallback without React screen');
    entrySyntaxError = false;
    fallbackModuleUnavailable = false;
    await evaluate('document.querySelector("#root > main[role=alert] a").click()');
    await waitFor('document.querySelector("input") && !document.querySelector(".vq-fallback")', 'entry syntax error recovery');
    console.log('PASS: entry syntax errors show a retry screen even when the React fallback fails to load');
    await send('Page.navigate', { url: `${base}/dev/fallback-crash` });
    await waitFor('document.querySelector(".vq-fallback[data-state=error]")', 'intentional local crash route');
    assert.equal(await evaluate('location.pathname'), '/dev/fallback-crash');
    console.log('PASS: temporary development crash route reaches the real error fallback');
    testDashboardPages = true;
    await send('Page.navigate', { url: `${base}/email-monitoring` });
    await waitFor('document.body?.innerText.includes("This page could not be displayed.")', 'dashboard page error');
    assert.equal(await evaluate('Boolean(document.querySelector(".vq-fallback")) || /PRIVATE_OUTLET_ERROR|PRIVATE_SCHEDULE_ERROR/.test(document.body.innerText)'), false);
    assert.equal(await evaluate('Boolean(window.__testSidebar = document.querySelector("[data-tour=sidebar-nav]"))'), true);
    await evaluate('window.history.pushState(window.history.state, "", "/camera-settings"); window.dispatchEvent(new PopStateEvent("popstate"));');
    await waitFor('document.body?.innerText.includes("Local healthy page fixture")', 'healthy dashboard page after navigation');
    assert.equal(await evaluate('document.querySelector("[data-tour=sidebar-nav]") === window.__testSidebar && !document.body.innerText.includes("This page could not be displayed.")'), true);
    console.log('PASS: a broken dashboard page keeps the sidebar and clears its error when navigating to a healthy page');
    console.log(`PASS: ${theme} dashboard preference and logo preserved across every fallback state`);
    await send('Browser.close').catch(() => {});
  } finally {
    ws?.close();
    if (chrome.exitCode === null) chrome.kill();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
