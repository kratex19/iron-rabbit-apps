/** @jest-environment node */

// Exercise the actual worker and registration block with isolated browser
// stand-ins. No browser storage, real network, or running preview is touched.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { URL } = require("url");

const origin = "https://preview.app.github.dev";
const workerSource = fs.readFileSync(path.join(__dirname, "../public/service-worker.js"), "utf8");
const entrySource = fs.readFileSync(path.join(__dirname, "index.js"), "utf8");

function workerHarness() {
  const handlers = {};
  const cached = { status: 200, clone: () => cached };
  const network = { status: 200, clone: () => network };
  const fakeCache = {
    put: jest.fn().mockResolvedValue(undefined),
    keys: jest.fn().mockResolvedValue([]),
  };
  const caches = {
    match: jest.fn().mockResolvedValue(cached),
    open: jest.fn().mockResolvedValue(fakeCache),
  };
  const fetch = jest.fn().mockResolvedValue(network);
  const self = {
    location: { origin },
    addEventListener: (type, fn) => { handlers[type] = fn; },
  };

  vm.runInNewContext(workerSource, { self, caches, fetch, URL });
  const dispatch = (pathname, mode = "cors", accept = "application/javascript") => {
    const respondWith = jest.fn();
    handlers.fetch({
      request: {
        method: "GET",
        url: origin + pathname,
        mode,
        headers: { get: () => accept },
      },
      respondWith,
    });
    return respondWith;
  };
  return { dispatch, caches, fetch, cached, network };
}

test.each([
  "/static/js/bundle.js",
  "/static/js/bundle.js?refresh=1",
  "/main.123.hot-update.json",
  "/static/js/main.123.hot-update.js",
])("passes mutable Webpack assets through to the network: %s", pathname => {
  const harness = workerHarness();
  expect(harness.dispatch(pathname)).not.toHaveBeenCalled();
  expect(harness.caches.match).not.toHaveBeenCalled();
});

test("keeps production fingerprinted scripts cache-first", async () => {
  const harness = workerHarness();
  const response = harness.dispatch("/static/js/main.abcdef12.js");
  expect(response).toHaveBeenCalledTimes(1);
  await expect(response.mock.calls[0][0]).resolves.toBe(harness.cached);
  expect(harness.fetch).not.toHaveBeenCalled();
});

test("keeps HTML navigation network-first", async () => {
  const harness = workerHarness();
  const response = harness.dispatch("/", "navigate", "text/html");
  await expect(response.mock.calls[0][0]).resolves.toBe(harness.network);
  expect(harness.fetch).toHaveBeenCalledTimes(1);
});

async function registrationHarness(env, registration) {
  const serviceWorker = {
    getRegistration: jest.fn().mockResolvedValue(registration),
    register: jest.fn(),
  };
  const window = {
    location: { href: origin + "/" },
    addEventListener: jest.fn(),
  };
  const start = entrySource.indexOf("// Register the offline service worker");
  const end = entrySource.indexOf("// Development-only entry point", start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  vm.runInNewContext(entrySource.slice(start, end), {
    navigator: { serviceWorker },
    window,
    process: { env: { NODE_ENV: env } },
    URL,
    console,
  });
  await Promise.resolve();
  await Promise.resolve();
  return { serviceWorker, window };
}

test("development unregisters only the existing Iron Rabbit worker", async () => {
  const registration = {
    active: { scriptURL: origin + "/service-worker.js" },
    unregister: jest.fn().mockResolvedValue(true),
  };
  const { serviceWorker, window } = await registrationHarness("development", registration);
  expect(registration.unregister).toHaveBeenCalledTimes(1);
  expect(serviceWorker.register).not.toHaveBeenCalled();
  expect(window.addEventListener).not.toHaveBeenCalled();
});

test("development leaves unrelated workers untouched", async () => {
  const registration = {
    active: { scriptURL: origin + "/unrelated.js" },
    unregister: jest.fn(),
  };
  await registrationHarness("development", registration);
  expect(registration.unregister).not.toHaveBeenCalled();
});

test("production still schedules normal offline registration", async () => {
  const { serviceWorker, window } = await registrationHarness("production", undefined);
  expect(serviceWorker.getRegistration).not.toHaveBeenCalled();
  expect(window.addEventListener).toHaveBeenCalledWith("load", expect.any(Function));
});
