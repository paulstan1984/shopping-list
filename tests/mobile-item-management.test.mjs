import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const candidates = [
  process.env.CHROME_PATH,
  process.env.EDGE_PATH,
  path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe'),
  path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Microsoft\\Edge\\Application\\msedge.exe'),
  path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Microsoft\\Edge\\Application\\msedge.exe'),
  process.env.CHROME_BIN,
  ...['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge']
    .map((name) => path.join(path.sep, 'usr', 'bin', name)),
].filter(Boolean);
const browserPath = candidates.find((candidate) => {
  return existsSync(candidate);
});

async function freePort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function waitFor(predicate, description, timeout = 15000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await predicate();
    if (result) return result;
    await delay(100);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

class DevtoolsPage {
  #socket;
  #nextId = 0;
  #pending = new Map();
  #onPaused;
  acceptDialog = false;
  dialogs = [];
  exceptions = [];

  constructor(socket, onPaused) {
    this.#socket = socket;
    this.#onPaused = onPaused;
    socket.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data);
      if (message.id) {
        const pending = this.#pending.get(message.id);
        if (!pending) return;
        this.#pending.delete(message.id);
        if (message.error) pending.reject(new Error(message.error.message));
        else pending.resolve(message.result);
      } else if (message.method === 'Fetch.requestPaused') {
        this.#onPaused(message.params).catch((error) => console.error(error));
      } else if (message.method === 'Page.javascriptDialogOpening') {
        this.dialogs.push(message.params.message);
        this.command('Page.handleJavaScriptDialog', { accept: this.acceptDialog }).catch((error) => console.error(error));
      } else if (message.method === 'Runtime.exceptionThrown') {
        this.exceptions.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
      }
    });
  }

  static async connect(url, onPaused) {
    const socket = new WebSocket(url);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    return new DevtoolsPage(socket, onPaused);
  }

  command(method, params = {}) {
    const id = ++this.#nextId;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const { result, exceptionDetails } = await this.command('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.text);
    return result.value;
  }
}

function makeFakeApi() {
  const api = {
    list: {
      id: 'test-list',
      householdId: 'test-household',
      name: 'Weekly',
      revision: 0,
      items: [],
      deleted: false,
    },
    otherList: {
      id: 'other-list',
      householdId: 'test-household',
      name: 'Other',
      revision: 0,
      items: [],
      deleted: false,
    },
    nextItemId: 0,
    extraLists: [],
    accounts: [{ id: 'existing', username: 'Existing', role: 'subuser' }],
    failNextMutation: null,
    failMutationNumber: 0,
    conflictNextMutation: false,
    delayNextMutation: 0,
    delayNextListRequest: 0,
    locale: 'ro',
    mutations: [],
    requests: [],
  };

  async function handle({ requestId, request }) {
    const url = new URL(request.url);
    const method = request.method;
    api.requests.push({ method, path: url.pathname, postData: request.postData });
    let status = 200;
    let payload = {};
    const body = request.postData ? JSON.parse(request.postData) : {};

    if (url.pathname === '/api/auth/setup') {
      payload = { available: false };
    } else if (url.pathname === '/api/auth/login' && method === 'POST') {
      payload = { user: { id: 'admin', username: body.username, role: 'admin', locale: api.locale }, csrfToken: 'test-token' };
    } else if (url.pathname === '/api/auth/credentials' && method === 'PATCH') {
      payload = { success: true };
    } else if (url.pathname === '/api/auth/session' && method === 'GET') {
      payload = { user: { id: 'primary', username: 'Tester', role: 'primary', locale: api.locale } };
    } else if (url.pathname === '/api/auth/session' && method === 'PATCH') {
      api.locale = body.locale;
      payload = { user: { id: 'primary', username: 'Tester', role: 'primary', locale: api.locale } };
    } else if (url.pathname === '/api/auth/session' && method === 'DELETE') {
      payload = { ok: true };
    } else if (url.pathname === '/api/users') {
      if (method === 'POST') api.accounts.push({ id: 'new-user', username: body.username, role: 'subuser' });
      payload = { users: structuredClone(api.accounts) };
    } else if (url.pathname === '/api/lists' && method === 'GET') {
      payload = structuredClone({ lists: [api.list, api.otherList, ...api.extraLists] });
      if (api.delayNextListRequest) {
        const milliseconds = api.delayNextListRequest;
        api.delayNextListRequest = 0;
        await delay(milliseconds);
      }
    } else if (url.pathname === '/api/lists' && method === 'POST') {
      const list = { id: 'new-list', householdId: 'test-household', name: body.name, revision: 0, items: [], deleted: false };
      api.extraLists.push(list);
      payload = { list };
    } else if (url.pathname === `/api/lists/${api.list.id}` && method === 'POST') {
      api.mutations.push(body.change);
      if (api.delayNextMutation) {
        const milliseconds = api.delayNextMutation;
        api.delayNextMutation = 0;
        await delay(milliseconds);
      }
      if (api.failNextMutation || api.failMutationNumber === api.mutations.length) {
        const error = api.failNextMutation || 'generic';
        api.failNextMutation = null;
        api.failMutationNumber = 0;
        status = error === 'conflict' ? 409 : 500;
        payload = error === 'conflict'
          ? { error, list: api.list }
          : { error };
      } else if (api.conflictNextMutation) {
        api.conflictNextMutation = false;
        api.list = { ...api.list, revision: api.list.revision + 1 };
        status = 409;
        payload = { error: 'conflict', list: api.list };
      } else if (body.revision !== api.list.revision) {
        status = 409;
        payload = { error: 'conflict', list: api.list };
      } else {
        const change = body.change;
        if (change.type === 'rename') {
          api.list = { ...api.list, name: change.name.trim() };
        } else if (change.type === 'add') {
          api.list = {
            ...api.list,
            items: [...api.list.items, {
              id: `item-${++api.nextItemId}`,
              name: change.name.trim(),
              quantity: change.quantity,
              unit: change.unit.trim(),
              bought: false,
            }],
          };
        } else if (change.type === 'edit') {
          api.list = {
            ...api.list,
            items: api.list.items.map((item) => item.id === change.id
              ? { ...item, name: change.name.trim(), quantity: change.quantity, unit: change.unit.trim() }
              : item),
          };
        } else if (change.type === 'remove') {
          api.list = { ...api.list, items: api.list.items.filter((item) => item.id !== change.id) };
        } else if (change.type === 'order') {
          api.list = { ...api.list, items: change.ids.map((id) => api.list.items.find((item) => item.id === id)) };
        } else if (change.type === 'bought') {
          api.list = {
            ...api.list,
            items: api.list.items.map((item) => item.id === change.id ? { ...item, bought: change.bought } : item),
          };
        }
        api.list = { ...api.list, revision: api.list.revision + 1 };
        payload = { list: api.list };
      }
    } else {
      status = 404;
      payload = { error: 'not_found' };
    }

    const headers = [{ name: 'Content-Type', value: 'application/json' }];
    if (url.pathname === '/api/auth/session' && method === 'GET') {
      headers.push({ name: 'Set-Cookie', value: 'shopping-csrf=test-token; Path=/; SameSite=Lax' });
    }
    await page.command('Fetch.fulfillRequest', {
      requestId,
      responseCode: status,
      responseHeaders: headers,
      body: Buffer.from(JSON.stringify(payload)).toString('base64'),
    });
  }

  let page;
  return {
    api,
    attachPage(value) { page = value; },
    handle,
  };
}

let server;
let browser;
let page;
let profilePath;
let appUrl;
let fake;

test('dedicated mobile item screen supports CRUD, conflict recovery, navigation, and localization', {
  skip: browserPath ? false : 'Chrome or Edge was not found; set CHROME_PATH or EDGE_PATH to run this browser regression.',
  timeout: 120000,
}, async (t) => {
  t.after(async () => {
    if (page) {
      try { await page.command('Browser.close'); } catch {}
    }
    if (browser && browser.exitCode === null) {
      browser.kill();
      await Promise.race([once(browser, 'exit'), delay(5000)]);
    }
    if (server && server.exitCode === null) {
      server.kill();
      await Promise.race([once(server, 'exit'), delay(5000)]);
    }
    if (profilePath) await rm(profilePath, { recursive: true, force: true });
  });

  const port = await freePort();
  appUrl = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [
    path.join(root, 'node_modules', 'astro', 'bin', 'astro.mjs'),
    'dev', '--host', '127.0.0.1', '--port', String(port), '--strictPort', '--ignore-lock',
  ], { cwd: root, stdio: 'ignore' });
  await waitFor(async () => {
    try {
      const response = await fetch(appUrl);
      return response.ok;
    } catch {
      return false;
    }
  }, 'Astro dev server', 60000);

  profilePath = await mkdtemp(path.join(tmpdir(), 'item-screen-browser-'));
  browser = spawn(browserPath, [
    '--headless=new',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-gpu',
    ...(process.env.CI && process.platform !== 'win32' ? ['--no-sandbox'] : []),
    '--remote-debugging-port=0',
    `--user-data-dir=${profilePath}`,
    'about:blank',
  ], { stdio: 'ignore' });

  const activePortPath = path.join(profilePath, 'DevToolsActivePort');
  const devtoolsPort = await waitFor(async () => {
    try {
      return Number((await readFile(activePortPath, 'utf8')).split(/\r?\n/)[0]);
    } catch {
      return false;
    }
  }, 'browser DevTools endpoint');
  const targets = await waitFor(async () => {
    const response = await fetch(`http://127.0.0.1:${devtoolsPort}/json/list`);
    return response.json();
  }, 'browser page target');
  const target = targets.find(({ type }) => type === 'page');
  assert.ok(target, 'browser should expose a page target');

  fake = makeFakeApi();
  page = await DevtoolsPage.connect(target.webSocketDebuggerUrl, fake.handle);
  fake.attachPage(page);
  await page.command('Page.enable');
  await page.command('Runtime.enable');
  await page.command('Emulation.setFocusEmulationEnabled', { enabled: true });
  await page.command('Network.enable');
  await page.command('Network.setBlockedURLs', { urls: ['ws://127.0.0.1:*/*'] });
  await page.command('Fetch.enable', {
    patterns: [{ urlPattern: '*/api/*', requestStage: 'Request' }],
  });
  await page.command('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.SpeechRecognition = class {
      constructor() { window.recognizer = this; }
      start() {}
      stop() { this.onend(); }
      abort() { this.aborted = true; this.onend(); }
    };
  ` });
  await page.command('Emulation.setDeviceMetricsOverride', {
    width: 390, height: 844, deviceScaleFactor: 1, mobile: true,
  });
  await page.command('Page.navigate', { url: appUrl });

  await waitFor(
    () => page.evaluate(`document.querySelector('#list-directory button')?.textContent === 'Weekly'`),
    'authenticated household list',
  );
  assert.equal(await page.evaluate(`document.querySelector('#header-username').textContent`), 'Tester');
  assert.equal(await page.evaluate(`document.querySelector('#header-user').hidden`), false);
  assert.match(await page.evaluate(`document.querySelector('#header-user').textContent`), /Autentificat ca/);
  assert.deepEqual(await page.evaluate(`Array.from(document.querySelectorAll('#list-directory button'), button => button.textContent)`), ['Weekly', 'Other', '+']);
  await page.evaluate(`document.querySelector('#list-directory .add-button').click()`);
  assert.equal(await page.evaluate(`document.querySelector('#create-list-dialog').open`), true);
  await page.evaluate(`document.querySelector('#new-list-name').value = 'New list'; document.querySelector('#create-list-form').requestSubmit()`);
  await waitFor(() => page.evaluate(`document.querySelector('#selected-list').open && document.querySelector('#selected-list-name').value === 'New list'`), 'new list details');
  assert.equal(await page.evaluate(`document.querySelector('#create-list-dialog').open`), false);
  await page.evaluate(`document.querySelector('#close-list').click()`);
  await waitFor(() => page.evaluate(`document.querySelector('#accounts-list li')?.textContent.includes('Existing')`), 'accounts');
  assert.equal(await page.evaluate(`document.querySelector('#accounts-list').nextElementSibling.id`), 'open-create-account');
  await page.evaluate(`document.querySelector('#open-create-account').click()`);
  assert.equal(await page.evaluate(`document.querySelector('#create-account-card').open`), true);
  await page.evaluate(`document.querySelector('#new-username').value = 'newuser'; document.querySelector('#new-password').value = 'long-password-123'; document.querySelector('#create-account-form').requestSubmit()`);
  await waitFor(() => page.evaluate(`document.querySelector('#accounts-list').textContent.includes('newuser')`), 'new account');
  assert.equal(await page.evaluate(`document.querySelector('#create-account-card').open`), false);
  await page.evaluate(`document.querySelector('#list-directory button').click()`);
  assert.equal(await page.evaluate(`document.querySelector('#selected-list').open`), true);
  assert.equal(await page.evaluate(`document.querySelectorAll('#selected-list .list-actions button').length`), 3);
  assert.equal(await page.evaluate(`document.querySelector('#rename-list-form button')`), null);
  await page.evaluate(`document.querySelector('#selected-list-name').focus(); document.querySelector('#selected-list-name').value = 'Escape rename'`);
  await page.command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await page.command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await waitFor(() => fake.api.list.name === 'Escape rename', 'rename saved on Escape');
  await waitFor(() => page.evaluate(`!document.querySelector('#selected-list').open && document.activeElement.dataset.listId === 'test-list'`), 'focus returned to list chip');
  await page.evaluate(`document.activeElement.click()`);
  await waitFor(() => page.evaluate(`!document.querySelector('#selected-list-name').disabled`), 'rename completed');
  await page.evaluate(`document.querySelector('#selected-list-name').focus(); document.querySelector('#selected-list-name').value = 'Renamed'; document.querySelector('#selected-list-name').blur()`);
  await waitFor(() => fake.api.list.name === 'Renamed', 'list renamed on blur');
  await waitFor(() => page.evaluate(`!document.querySelector('#selected-list-name').disabled`), 'rename completed');
  await page.evaluate(`document.querySelector('#selected-list-name').focus(); document.querySelector('#selected-list-name').value = 'Weekly'; document.querySelector('#selected-list-name').blur()`);
  await waitFor(() => fake.api.list.name === 'Weekly', 'list name restored');
  await waitFor(() => page.evaluate(`!document.querySelector('#selected-list-name').disabled`), 'rename completed');
  await page.evaluate(`document.querySelector('#manage-items').click()`);
  await waitFor(
    () => page.evaluate(`!document.querySelector('#items-view').hidden`),
    'item management screen',
  );
  assert.equal(await page.evaluate(`document.querySelector('#items-title').textContent`), 'Weekly');
  assert.equal(await page.evaluate(`document.documentElement.lang`), 'ro');
  assert.equal(await page.evaluate(`document.querySelector('#refresh-list, #items-refresh, #shopping-refresh')`), null);
  await page.command('Emulation.setDeviceMetricsOverride', {
    width: 320, height: 640, deviceScaleFactor: 1, mobile: true,
  });
  assert.equal(await page.evaluate(`document.querySelector('#selected-list').open`), false);
  assert.equal(await page.evaluate(`document.querySelector('#products-list').nextElementSibling.id`), 'open-add-product');
  assert.equal(await page.evaluate(`document.querySelector('#open-add-product').nextElementSibling.nextElementSibling.querySelector('h2').id`), 'voice-title');
  await page.evaluate(`document.querySelector('#open-add-product').click()`);
  assert.equal(await page.evaluate(`document.querySelector('#add-product-dialog').open`), true);
  assert.equal(await page.evaluate(`document.documentElement.scrollWidth <= document.documentElement.clientWidth`), true);
  assert.equal(await page.evaluate(`(() => {
    const name = document.querySelector('#product-name').getBoundingClientRect();
    const quantity = document.querySelector('#product-quantity').getBoundingClientRect();
    const unit = document.querySelector('#product-unit').getBoundingClientRect();
    return name.bottom <= quantity.top && quantity.right <= unit.left;
  })()`), true);
  await page.command('Emulation.setDeviceMetricsOverride', {
    width: 390, height: 844, deviceScaleFactor: 1, mobile: true,
  });

  await page.evaluate(`(() => {
    document.querySelector('#product-name').value = 'Oat milk';
    document.querySelector('#product-quantity').value = '2';
    document.querySelector('#product-unit').value = 'cartons';
    document.querySelector('#add-product-form').requestSubmit();
  })()`);
  try {
    await waitFor(
      () => page.evaluate(`document.querySelector('#products-list li input[name="name"]')?.value === 'Oat milk'`),
      'added item',
    );
    assert.equal(await page.evaluate(`document.querySelector('#add-product-dialog').open`), false);
  } catch (error) {
    const details = await page.evaluate(`({
      message: document.querySelector('#items-message')?.textContent,
      messageKey: document.querySelector('#items-message')?.dataset.messageKey,
      rows: document.querySelector('#products-list')?.innerText,
      viewHidden: document.querySelector('#items-view')?.hidden
    })`);
    throw new Error(`${error.message}; UI=${JSON.stringify(details)}; API=${JSON.stringify(fake.api.requests)}`);
  }
  assert.deepEqual(fake.api.mutations.at(-1), {
    type: 'add', name: 'Oat milk', quantity: 2, unit: 'cartons',
  });
  await waitFor(() => page.evaluate(`document.querySelector('#items-view').getAttribute('aria-busy') === 'false'`), 'add completion');

  await page.evaluate(`(() => {
    const input = document.querySelector('#products-list li input[name="name"]');
    input.focus();
    input.value = 'Draft';
    input.setSelectionRange(2, 2);
  })()`);
  fake.api.otherList = { ...fake.api.otherList, name: 'Updated elsewhere', revision: 1 };
  await waitFor(
    () => page.evaluate(`Array.from(document.querySelectorAll('#list-directory button')).some((button) => button.textContent === 'Updated elsewhere')`),
    'automatic list refresh',
  );
  assert.deepEqual(await page.evaluate(`(() => {
    const input = document.querySelector('#products-list li input[name="name"]');
    return { value: input.value, focused: document.activeElement === input, cursor: input.selectionStart };
  })()`), { value: 'Draft', focused: true, cursor: 2 });
  await page.evaluate(`(() => {
    const input = document.querySelector('#products-list li input[name="name"]');
    input.value = 'Oat milk';
    input.blur();
  })()`);
  fake.api.otherList = { ...fake.api.otherList, name: 'Other', revision: 2 };
  await page.evaluate(`window.dispatchEvent(new Event('online'))`);
  await waitFor(
    () => page.evaluate(`Array.from(document.querySelectorAll('#list-directory button')).some((button) => button.textContent === 'Other')`),
    'refresh after reconnect',
  );

  await page.command('Emulation.setDeviceMetricsOverride', {
    width: 320, height: 640, deviceScaleFactor: 1, mobile: true,
  });
  assert.equal(await page.evaluate(`(() => {
    const form = document.querySelector('#products-list li form');
    const controls = Array.from(form.children);
    const boxes = controls.map((element) => element.getBoundingClientRect());
    return form.firstElementChild.classList.contains('item-handle')
      && form.lastElementChild.classList.contains('item-remove')
      && !form.querySelector('input[type="checkbox"]')
      && !form.querySelector('button[type="submit"]')
      && boxes.every((box) => box.top < boxes[0].bottom && box.bottom > boxes[0].top)
      && boxes.every((box, index) => !index || boxes[index - 1].right <= box.left)
      && document.documentElement.scrollWidth <= document.documentElement.clientWidth;
  })()`), true);
  await page.command('Emulation.setDeviceMetricsOverride', {
    width: 390, height: 844, deviceScaleFactor: 1, mobile: true,
  });

  const revisionBeforeEdits = fake.api.list.revision;
  fake.api.delayNextMutation = 300;
  const blurEvents = await page.evaluate(`(() => {
    const form = document.querySelector('#products-list li form');
    const events = [];
    for (const input of [form.elements.name, form.elements.quantity, form.elements.unit]) {
      input.addEventListener('blur', () => events.push(input.name));
    }
    form.elements.name.focus();
    form.elements.name.value = 'Almond milk';
    form.elements.quantity.focus();
    form.elements.quantity.value = '3';
    form.elements.unit.focus();
    form.elements.unit.value = 'bottles';
    form.elements.name.focus();
    return events;
  })()`);
  assert.deepEqual(blurEvents, ['name', 'quantity', 'unit']);
  try {
    await waitFor(
      () => fake.api.list.revision === revisionBeforeEdits + 3 && page.evaluate(`document.querySelector('#items-view').getAttribute('aria-busy') === 'false'`),
      'queued blur saves',
    );
  } catch (error) {
    const state = await page.evaluate(`({
      message: document.querySelector('#items-message').textContent,
      busy: document.querySelector('#items-view').getAttribute('aria-busy'),
      active: document.activeElement?.outerHTML,
      form: document.querySelector('#products-list form')?.outerHTML,
      values: Array.from(document.querySelectorAll('#products-list input')).map((input) => ({name: input.name, value: input.value, initial: input.dataset.initialValue}))
    })`);
    throw new Error(`${error.message}; list=${JSON.stringify(fake.api.list)}; mutations=${JSON.stringify(fake.api.mutations)}; state=${JSON.stringify(state)}; exceptions=${JSON.stringify(page.exceptions)}`);
  }
  assert.deepEqual(fake.api.list.items[0], {
    id: 'item-1', name: 'Almond milk', quantity: 3, unit: 'bottles', bought: false,
  });
  assert.equal(await page.evaluate(`document.activeElement.name`), 'name');
  assert.match(await page.evaluate(`document.querySelector('#products-list .item-remove').getAttribute('aria-label')`), /Almond milk/);

  fake.api.delayNextMutation = 300;
  const beforeRevert = fake.api.mutations.length;
  await page.evaluate(`(() => {
    const form = document.querySelector('#products-list li form');
    form.elements.name.focus();
    form.elements.name.value = 'Temporary name';
    form.elements.quantity.focus();
    form.elements.name.focus();
    form.elements.name.value = 'Almond milk';
    form.elements.quantity.focus();
  })()`);
  await waitFor(() => fake.api.mutations.length === beforeRevert + 2 && fake.api.list.items[0].name === 'Almond milk', 'revert while save is pending');
  await waitFor(() => page.evaluate(`document.querySelector('#items-view').getAttribute('aria-busy') === 'false'`), 'revert completion');

  fake.api.failNextMutation = 'generic';
  await page.evaluate(`(() => {
    const unit = document.querySelector('#products-list li input[name="unit"]');
    unit.focus();
    unit.value = 'litres';
    unit.blur();
  })()`);
  await waitFor(() => page.evaluate(`document.querySelector('#items-message').dataset.messageKey === 'error_generic'`), 'failed blur save');
  assert.equal(await page.evaluate(`document.querySelector('#products-list li input[name="unit"]').value`), 'litres');
  assert.equal(fake.api.list.items[0].unit, 'bottles');
  await page.evaluate(`document.querySelector('#close-items').click(); document.querySelector('#open-shopping').click()`);
  assert.equal(await page.evaluate(`document.querySelectorAll('#shopping-products input[type="checkbox"]').length`), 1);
  await page.evaluate(`document.querySelector('#shopping-products li input[type="checkbox"]').click()`);
  await waitFor(() => fake.api.list.items[0].bought, 'checkbox after failed edit');
  await waitFor(() => page.evaluate(`document.querySelector('#shopping-message').dataset.messageKey === 'unsavedChanges'`), 'unsaved warning after another change');
  await page.evaluate(`document.querySelector('#shopping-products li input[type="checkbox"]').click()`);
  await waitFor(() => !fake.api.list.items[0].bought, 'checkbox reset after failed edit');
  await waitFor(() => page.evaluate(`document.querySelector('#items-view').getAttribute('aria-busy') === 'false'`), 'checkbox reset after failure');
  await page.evaluate(`document.querySelector('#close-shopping').click(); document.querySelector('#manage-items').click()`);
  assert.equal(await page.evaluate(`document.querySelector('#products-list li input[name="unit"]').value`), 'litres');
  await page.evaluate(`(() => {
    const unit = document.querySelector('#products-list li input[name="unit"]');
    unit.focus();
    unit.blur();
  })()`);
  await waitFor(() => fake.api.list.items[0].unit === 'litres', 'retried blur save');
  await waitFor(() => page.evaluate(`document.querySelector('#items-view').getAttribute('aria-busy') === 'false'`), 'retry completion');

  fake.api.delayNextMutation = 300;
  await page.evaluate(`(() => {
    const row = document.querySelector('#products-list li');
    const quantity = row.querySelector('input[name="quantity"]');
    quantity.focus();
    quantity.value = '5';
    quantity.blur();
    document.querySelector('#close-items').click();
    document.querySelector('#open-shopping').click();
    document.querySelector('#shopping-products li input[type="checkbox"]').click();
  })()`);
  await waitFor(() => fake.api.list.items[0].quantity === 5 && fake.api.list.items[0].bought, 'blur save followed by checkbox change');
  await waitFor(() => page.evaluate(`document.querySelector('#items-view').getAttribute('aria-busy') === 'false'`), 'checkbox completion');
  await page.evaluate(`document.querySelector('#shopping-products li input[type="checkbox"]').click()`);
  await waitFor(() => !fake.api.list.items[0].bought, 'checkbox reset');
  await waitFor(() => page.evaluate(`document.querySelector('#items-view').getAttribute('aria-busy') === 'false'`), 'checkbox reset completion');
  await page.evaluate(`document.querySelector('#close-shopping').click(); document.querySelector('#manage-items').click()`);

  const editCount = fake.api.mutations.length;
  await page.evaluate(`(() => {
    const quantity = document.querySelector('#products-list li input[name="quantity"]');
    quantity.focus();
    quantity.value = '0';
    quantity.blur();
  })()`);
  assert.equal(await page.evaluate(`document.querySelector('#products-list li input[name="quantity"]').getAttribute('aria-invalid')`), 'true');
  assert.equal(fake.api.mutations.length, editCount);
  await page.evaluate(`(() => {
    const quantity = document.querySelector('#products-list li input[name="quantity"]');
    quantity.focus();
    quantity.value = '5';
    quantity.blur();
  })()`);

  await page.evaluate(`(() => {
    document.querySelector('#product-name').value = 'Pear';
    document.querySelector('#product-quantity').value = '1';
    document.querySelector('#product-unit').value = '';
    document.querySelector('#add-product-form').requestSubmit();
  })()`);
  await waitFor(() => fake.api.list.items.length === 2, 'second item');
  await waitFor(() => page.evaluate(`document.querySelectorAll('#products-list li').length === 2 && document.querySelector('#items-view').getAttribute('aria-busy') === 'false'`), 'second row');
  await page.evaluate(`document.querySelectorAll('#products-list .item-handle')[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))`);
  await waitFor(() => fake.api.list.items[0].name === 'Pear', 'keyboard reorder');
  await waitFor(() => page.evaluate(`document.querySelector('#items-view').getAttribute('aria-busy') === 'false'`), 'keyboard reorder completion');

  const points = await page.evaluate(`(() => {
    const rows = document.querySelectorAll('#products-list li');
    rows[0].scrollIntoView({ block: 'center' });
    const handle = rows[0].querySelector('.item-handle').getBoundingClientRect();
    const target = rows[1].getBoundingClientRect();
    return { start: { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 },
      end: { x: target.x + target.width / 2, y: target.y + target.height / 2 } };
  })()`);
  await page.command('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [points.start] });
  await page.command('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [points.end] });
  await page.command('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await waitFor(() => fake.api.list.items[1].name === 'Pear', 'touch reorder');
  await waitFor(() => page.evaluate(`document.querySelector('#items-view').getAttribute('aria-busy') === 'false'`), 'touch reorder completion');
  page.acceptDialog = true;
  await page.evaluate(`document.querySelectorAll('#products-list .item-remove')[1].click()`);
  await waitFor(() => fake.api.list.items.length === 1, 'second item removed');
  await waitFor(() => page.evaluate(`document.querySelectorAll('#products-list li').length === 1 && document.querySelector('#items-view').getAttribute('aria-busy') === 'false'`), 'remove completion');
  page.acceptDialog = false;

  fake.api.failNextMutation = 'generic';
  await page.evaluate(`(() => {
    document.querySelector('#product-name').value = 'Yogurt';
    document.querySelector('#product-quantity').value = '1';
    document.querySelector('#add-product-form').requestSubmit();
  })()`);
  try {
    await waitFor(
      () => page.evaluate(`document.querySelector('#items-message').dataset.messageKey === 'error_generic'`),
      'localized API error',
    );
  } catch (error) {
    const details = await page.evaluate(`({
      message: document.querySelector('#items-message')?.textContent,
      messageKey: document.querySelector('#items-message')?.dataset.messageKey
    })`);
    throw new Error(`${error.message}; UI=${JSON.stringify(details)}; API=${JSON.stringify(fake.api.requests)}`);
  }
  assert.equal(await page.evaluate(`document.querySelector('#items-message').getAttribute('role')`), 'status');
  assert.equal(await page.evaluate(`document.querySelector('#product-name').value`), 'Yogurt');

  await page.evaluate(`(() => {
    document.querySelector('#products-list li input[name="name"]').value = 'Unsaved change';
    document.querySelector('#unbought-only').click();
  })()`);
  assert.equal(await page.evaluate(`document.querySelector('#products-list li input[name="name"]').value`), 'Unsaved change');

  fake.api.conflictNextMutation = true;
  await page.evaluate(`(() => {
    const input = document.querySelector('#products-list li input[name="name"]');
    input.focus();
    input.blur();
  })()`);
  await waitFor(
    () => page.evaluate(`document.querySelector('#items-message').dataset.messageKey === 'error_conflict'`),
    'revision conflict',
  );
  await waitFor(
    () => page.evaluate(`document.querySelector('#items-message').dataset.messageKey === 'unsavedChanges'`),
    'automatic conflict refresh',
  );
  assert.equal(await page.evaluate(`document.querySelector('#products-list li input[name="name"]').value`), 'Unsaved change');

  const removeItem = `document.querySelector('#products-list li button.danger').click()`;
  await page.evaluate(removeItem);
  assert.match(page.dialogs.at(-1), /Almond milk/);
  assert.equal(fake.api.list.items.length, 1);
  page.acceptDialog = true;
  await page.evaluate(removeItem);
  await waitFor(
    () => page.evaluate(`document.querySelector('#products-list li') === null`),
    'removed item',
  );
  assert.equal(fake.api.mutations.at(-1).type, 'remove');

  await page.evaluate(`document.querySelector('#close-items').click()`);
  await waitFor(
    () => page.evaluate(`!document.querySelector('#dashboard-view').hidden && document.querySelector('#items-view').hidden`),
    'return to selected list',
  );
  assert.equal(await page.evaluate(`document.activeElement.id`), 'manage-items');
  await page.evaluate(`Array.from(document.querySelectorAll('#list-directory button')).find((button) => button.textContent === 'Other').click()`);
  await page.evaluate(`document.querySelector('#manage-items').click()`);
  assert.equal(await page.evaluate(`document.querySelector('#product-name').value`), '');
  await page.evaluate(`document.querySelector('#close-items').click()`);
  await page.evaluate(`Array.from(document.querySelectorAll('#list-directory button')).find((button) => button.textContent === 'Weekly').click()`);
  await page.evaluate(`document.querySelector('#manage-items').click()`);
  assert.equal(await page.evaluate(`document.querySelector('#product-name').value`), 'Yogurt');
  await page.evaluate(`document.querySelector('#close-items').click()`);
  await page.evaluate(`document.querySelector('.language-switch').click()`);
  await waitFor(() => page.evaluate(`document.documentElement.lang === 'en'`), 'English locale');
  assert.match(await page.evaluate(`document.querySelector('#header-user').textContent`), /Signed in as/);
  assert.equal(await page.evaluate(`document.querySelector('#header-username').textContent`), 'Tester');
  assert.equal(await page.evaluate(`document.querySelector('#manage-items').textContent.trim()`), 'Products');
  await page.evaluate(`document.querySelector('#manage-items').click()`);
  await waitFor(() => page.evaluate(`!document.querySelector('#items-view').hidden`), 'reopened item screen');
  assert.equal(await page.evaluate(`document.querySelector('#close-items').textContent.trim()`), 'Back to list');
  fake.api.failNextMutation = 'generic';
  await page.evaluate(`(() => {
    document.querySelector('#product-name').value = 'Peanut butter';
    document.querySelector('#product-quantity').value = '1';
    document.querySelector('#add-product-form').requestSubmit();
  })()`);
  await waitFor(
    () => page.evaluate(`document.querySelector('#items-message').dataset.messageKey === 'error_generic'`),
    'English API error',
  );
  assert.equal(
    await page.evaluate(`document.querySelector('#items-message').textContent`),
    'Something went wrong. Please try again.',
  );
  fake.api.delayNextListRequest = 1000;
  await page.evaluate(`window.dispatchEvent(new Event('online'))`);
  await waitFor(() => fake.api.delayNextListRequest === 0, 'delayed refresh request');
  await page.evaluate(`document.querySelector('#add-product-form').requestSubmit()`);
  await waitFor(() => fake.api.list.items.some((item) => item.name === 'Peanut butter'), 'write during refresh');
  await delay(1200);
  assert.equal(await page.evaluate(`document.querySelector('#products-list li input[name="name"]')?.value`), 'Peanut butter');
  await page.evaluate(`document.querySelector('#close-items').click(); document.querySelector('#open-shopping').click()`);
  fake.api.list = {
    ...fake.api.list,
    revision: fake.api.list.revision + 1,
    items: fake.api.list.items.map((item) => ({ ...item, name: 'Updated remotely', bought: true })),
  };
  await page.evaluate(`window.dispatchEvent(new Event('online'))`);
  await waitFor(
    () => page.evaluate(`document.querySelector('#shopping-products li span')?.textContent === 'Updated remotely'`),
    'shopping view refresh',
  );
  assert.equal(await page.evaluate(`document.querySelector('#shopping-products li input').checked`), true);
  await page.evaluate(`document.querySelector('#close-shopping').click(); document.querySelector('#manage-items').click()`);
  assert.equal(await page.evaluate(`document.querySelector('#items-view').contains(document.querySelector('#voice-record')) && document.querySelector('#voice-record').getClientRects().length > 0`), true);
  await page.evaluate(`document.querySelector('#voice-record').click()`);
  assert.equal(await page.evaluate(`window.recognizer.lang`), 'en-US');
  assert.equal(await page.evaluate(`document.querySelector('#voice-add').disabled`), true);
  await page.evaluate(`window.recognizer.onerror({ error: 'not-allowed' }); window.recognizer.onend()`);
  assert.equal(await page.evaluate(`document.querySelector('#voice-message').dataset.messageKey`), 'voicePermission');
  await page.evaluate(`document.querySelector('#voice-record').click()`);
  await page.evaluate(`(() => {
    const result = [{ transcript: 'two kg apples and one liter milk' }];
    result.isFinal = true;
    window.recognizer.onresult({ resultIndex: 0, results: [result] });
    document.querySelector('#voice-record').click();
  })()`);
  assert.equal(await page.evaluate(`document.querySelector('#voice-transcript').value`), 'two kg apples and one liter milk');
  fake.api.failNextMutation = 'generic';
  await page.evaluate(`document.querySelector('#voice-add').click()`);
  await waitFor(() => page.evaluate(`document.querySelector('#items-message').dataset.messageKey === 'error_generic'`), 'voice save failure');
  assert.equal(await page.evaluate(`document.querySelector('#voice-transcript').value`), 'two kg apples and one liter milk');
  await page.evaluate(`document.querySelector('#voice-add').click()`);
  await waitFor(() => fake.api.list.items.some((item) => item.name === 'milk'), 'voice products saved');
  assert.deepEqual(fake.api.mutations.slice(-2), [
    { type: 'add', name: 'apples', quantity: 2, unit: 'kg' },
    { type: 'add', name: 'milk', quantity: 1, unit: 'liter' },
  ]);
  await waitFor(() => page.evaluate(`document.querySelector('#voice-transcript').value === ''`), 'voice transcript cleared');
  fake.api.failMutationNumber = fake.api.mutations.length + 2;
  fake.api.delayNextMutation = 300;
  await page.evaluate(`document.querySelector('#voice-transcript').value = 'bread and 3 eggs'; document.querySelector('#voice-add').click()`);
  assert.equal(await page.evaluate(`document.querySelector('#close-items').disabled && document.querySelector('#items-logout').disabled`), true);
  await waitFor(() => page.evaluate(`document.querySelector('#items-message').dataset.messageKey === 'error_generic' && !document.querySelector('#voice-add').disabled`), 'partial voice save failure');
  assert.equal(await page.evaluate(`document.querySelector('#voice-transcript').value`), '3 eggs');
  assert.equal(fake.api.list.items.filter((item) => item.name === 'bread').length, 1);
  await page.evaluate(`document.querySelector('#voice-add').click()`);
  await waitFor(() => page.evaluate(`document.querySelector('#voice-transcript').value === ''`), 'remaining voice product saved');
  assert.equal(fake.api.list.items.filter((item) => item.name === 'bread').length, 1);
  assert.equal(fake.api.list.items.find((item) => item.name === 'eggs').quantity, 3);
  await page.evaluate(`document.querySelector('#voice-record').click(); document.querySelector('#close-items').click()`);
  assert.equal(await page.evaluate(`window.recognizer.aborted`), true);
  await page.evaluate(`document.querySelector('#manage-items').click()`);
  await page.evaluate(`document.querySelector('#voice-record').click(); document.querySelector('.language-switch').click()`);
  assert.equal(await page.evaluate(`window.recognizer.aborted`), true);
  assert.equal(await page.evaluate(`document.querySelector('#voice-record').textContent`), 'Începe înregistrarea');
  await page.evaluate(`document.querySelector('#items-logout').click()`);
  await waitFor(
    () => page.evaluate(`!document.querySelector('#auth-view').hidden && document.querySelector('#items-view').hidden`),
    'sign out from item screen',
  );
  const requestsAtLogout = fake.api.requests.filter((request) => request.method === 'GET' && request.path === '/api/lists').length;
  await page.evaluate(`window.dispatchEvent(new Event('online'))`);
  await delay(200);
  assert.equal(fake.api.requests.filter((request) => request.method === 'GET' && request.path === '/api/lists').length, requestsAtLogout);
  assert.equal(await page.evaluate(`document.querySelector('#header-user').hidden`), true);
  assert.equal(await page.evaluate(`document.querySelector('#header-username').textContent`), '');

  const username = 'a'.repeat(32);
  await page.evaluate(`(() => {
    document.querySelector('#login-username').value = '${username}';
    document.querySelector('#login-password').value = 'example-password';
    document.querySelector('#login-form').requestSubmit();
  })()`);
  await waitFor(
    () => page.evaluate(`document.querySelector('#header-username').textContent === '${username}'`),
    'logged-in username in header',
  );
  await page.command('Emulation.setDeviceMetricsOverride', {
    width: 320, height: 640, deviceScaleFactor: 1, mobile: true,
  });
  assert.equal(await page.evaluate(`document.querySelector('#header-user').hidden`), false);
  assert.equal(await page.evaluate(`document.documentElement.scrollWidth <= document.documentElement.clientWidth`), true);
  await page.evaluate(`(() => {
    document.querySelector('#credentials-current-password').value = 'example-password';
    document.querySelector('#credentials-password').value = 'example-password';
    document.querySelector('#credentials-confirm-password').value = 'example-password';
    document.querySelector('#credentials-form').requestSubmit();
  })()`);
  await waitFor(
    () => page.evaluate(`!document.querySelector('#auth-view').hidden`),
    'sign out after credential change',
  );
  assert.equal(await page.evaluate(`document.querySelector('#header-user').hidden`), true);
  assert.equal(await page.evaluate(`document.querySelector('#header-username').textContent`), '');

  await page.command('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.nativeVoiceEvents = {};
    window.nativeVoiceCalls = [];
    window.Capacitor = {
      isNativePlatform: () => true,
      Plugins: { VoiceRecognition: {
        addListener(name, listener) {
          window.nativeVoiceEvents[name] = listener;
          return { remove() { delete window.nativeVoiceEvents[name]; } };
        },
        async start(options) { window.nativeVoiceCalls.push(['start', options.language]); },
        async stop() {
          window.nativeVoiceCalls.push(['stop']);
          window.nativeVoiceEvents.result({ text: 'două mere' });
          window.nativeVoiceEvents.end({});
        },
        async abort() { window.nativeVoiceCalls.push(['abort']); },
      } },
    };
  ` });
  await page.command('Page.navigate', { url: appUrl });
  await waitFor(() => page.evaluate(`document.querySelector('#list-directory button')?.textContent === 'Weekly'`), 'native app list');
  await page.evaluate(`document.querySelector('#list-directory button').click(); document.querySelector('#manage-items').click()`);
  assert.equal(await page.evaluate(`document.querySelector('#voice-record').getClientRects().length > 0`), true);
  await page.evaluate(`document.querySelector('#voice-record').click()`);
  await waitFor(() => page.evaluate(`window.nativeVoiceCalls.length === 1`), 'native voice start');
  assert.deepEqual(await page.evaluate(`window.nativeVoiceCalls`), [['start', 'ro-RO']]);
  await page.evaluate(`document.querySelector('#voice-record').click()`);
  await waitFor(() => page.evaluate(`document.querySelector('#voice-transcript').value === 'două mere'`), 'native voice transcript');
  await page.evaluate(`document.querySelector('#voice-add').click()`);
  await waitFor(() => fake.api.list.items.some((item) => item.name === 'mere' && item.quantity === 2), 'native voice product saved');
});
