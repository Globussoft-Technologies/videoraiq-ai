// Local-only browser verification of the 404 screen and render failures.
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
    let crash = false;
    let providerCrash = false;
    const consoleErrors = [];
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
      } else if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
        consoleErrors.push(...message.params.args.map(arg => arg.description ?? arg.value));
      } else if (message.method === 'Runtime.exceptionThrown') {
        consoleErrors.push(message.params.exceptionDetails.exception?.description);
      } else if (message.method === 'Fetch.requestPaused') {
        const { requestId, request } = message.params;
        try {
          if (providerCrash && request.url.includes('/src/context/AuthContext.jsx')) {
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
    const checkBlankCrash = async (errorText, label) => {
      for (let i = 0; i < 100 && !consoleErrors.some(error => String(error).includes(errorText)); i++) {
        await sleep(150);
      }
      assert.ok(consoleErrors.some(error => String(error).includes(errorText)), `${label} logged in DevTools`);
      await waitFor('document.querySelector("#root")?.innerText.trim() === "" && !document.querySelector(".vq-fallback, input")', label);
    };
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    await send('Network.setCacheDisabled', { cacheDisabled: true });
    await send('Fetch.enable', { patterns: [{ urlPattern: '*src/page/user/Users/UserForm.jsx*' }, { urlPattern: '*src/context/AuthContext.jsx*' }] });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('vq-theme', ${JSON.stringify(theme)}); } catch {}` });
    await send('Page.navigate', { url: `${base}/this-route-does-not-exist-fallback-test` });
    await waitFor('document.querySelector(".vq-fallback[data-state=not-found]")', '404 fallback');
    console.log('PASS: unknown URLs show the full-screen 404');
    await send('Page.navigate', { url: `${base}/admin-login` });
    await waitFor('document.querySelector("input") && !document.querySelector(".vq-fallback")', 'normal login');
    crash = true;
    await send('Page.reload');
    await checkBlankCrash('PRIVATE_TEST_ERROR', 'route render crash leaves the page blank');
    console.log('PASS: route render crash leaves the page blank');
    crash = false;
    await send('Page.reload');
    await waitFor('document.querySelector("input") && !document.querySelector(".vq-fallback")', 'manual reload');
    console.log('PASS: a manual reload renders the page once the error is gone');
    providerCrash = true;
    await send('Page.reload');
    await checkBlankCrash('PRIVATE_PROVIDER_ERROR', 'provider crash leaves the page blank');
    providerCrash = false;
    await send('Page.reload');
    await waitFor('document.querySelector("input") && !document.querySelector(".vq-fallback")', 'provider crash recovery');
    console.log('PASS: provider crash leaves the page blank and recovers on reload once the error is gone');
    console.log(`PASS: ${theme} theme and logo preserved on the 404 page`);
    await send('Browser.close').catch(() => {});
  } finally {
    ws?.close();
    if (chrome.exitCode === null) chrome.kill();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
