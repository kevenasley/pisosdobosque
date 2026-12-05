import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

// Exercise private production helpers without changing their exports or loading UI dependencies.
function loadFunctions(path, names, globals = {}) {
  const source = ts.createSourceFile(
    path,
    readFileSync(path, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const functions = source.statements.filter(
    (node) => ts.isFunctionDeclaration(node) && node.name && names.includes(node.name.text),
  );
  assert.equal(functions.length, names.length);
  const code = ts.transpileModule(functions.map((node) => node.getText(source)).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  return vm.runInNewContext(`${code}\n({${names.join(",")}})`, { URL, ...globals });
}

const componentPath = "src/components/lead/LeadCapture.tsx";
function loadMode(globals = {}) {
  const exports = {};
  const code = ts.transpileModule(readFileSync("src/lib/lead-test-mode.ts", "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  vm.runInNewContext(code, { URL, exports, ...globals });
  return exports;
}
const helpers = loadMode();

function tab(search = "", storageThrows = false) {
  const values = new Map();
  const window = {
    location: { href: `https://pisosdobosque.com/${search}`, origin: "https://pisosdobosque.com" },
    sessionStorage: {
      getItem(key) {
        if (storageThrows) throw Error("blocked");
        return values.get(key) ?? null;
      },
      setItem(key, value) {
        if (storageThrows) throw Error("blocked");
        values.set(key, value);
      },
      removeItem(key) {
        if (storageThrows) throw Error("blocked");
        values.delete(key);
      },
    },
    localStorage: {
      getItem() {
        throw Error("Must not read old attribution");
      },
    },
  };
  return { window, mode: loadMode({ window }) };
}

test("isolated test tokens are recognized with case and separator normalization", () => {
  for (const token of ["test", "teste", "testing", "homologacao", "staging", "sandbox"]) {
    for (const value of [token, `ads_${token.toUpperCase()}-2026`, `meta.${token}.campaign`]) {
      assert.equal(helpers.hasTestToken(value), true, value);
    }
  }
});

test("empty values and substrings inside other words are not test tokens", () => {
  for (const value of [
    null,
    "",
    "contest",
    "testemunho",
    "latest",
    "testing123",
    "pretest",
    "éteste",
    "testeção",
  ]) {
    assert.equal(helpers.hasTestToken(value), false, String(value));
  }
});

test("test flags accept only 1, true, yes and sim", () => {
  for (const value of ["1", "true", "yes", "sim", " TRUE ", "SIM"]) {
    assert.equal(helpers.isTruthyTestFlag(value), true, value);
  }
  for (const value of [null, "", "0", "false", "no", "test", "2"]) {
    assert.equal(helpers.isTruthyTestFlag(value), false, String(value));
  }
});

function pageMode(search) {
  return tab(search).mode.isCurrentPageTestMode();
}

test("each named flag enables test mode only with a truthy value", () => {
  for (const flag of ["test_mode", "is_test", "test", "teste"]) {
    for (const value of ["1", "true", "yes", "sim"]) {
      assert.equal(pageMode(`?${flag}=${value}`), true);
    }
    assert.equal(pageMode(`?${flag}=false`), false);
  }
});

test("all five current URL UTM fields detect test tokens", () => {
  for (const field of ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"]) {
    assert.equal(pageMode(`?${field}=meta_TEST-campaign`), true, field);
    assert.equal(pageMode(`?${field}=testemunho`), false, field);
  }
});

test("mode ignores storage, path, hash and unrelated URL parameters", () => {
  assert.equal(pageMode(""), false);
  assert.equal(pageMode("test?other=sandbox#test_mode=true"), false);
  assert.equal(pageMode("?utm_campaign=normal&test_mode=0"), false);
  assert.equal(helpers.isCurrentPageTestMode(), false);
});

test("lead body serializes boolean true and defaults all other values to false", () => {
  const { buildBody } = loadFunctions("src/lib/lead-client.ts", ["buildBody"]);
  assert.equal(buildBody({ is_test: true }).is_test, "true");
  assert.equal(buildBody({ is_test: false }).is_test, "false");
  assert.equal(buildBody({}).is_test, "false");
  assert.equal(buildBody({ is_test: "true" }).is_test, "false");
  assert.equal(buildBody({ attribution: { is_test: "true" } }).is_test, "false");
});

test("concrete test campaign and fictitious click ID are detected", () => {
  assert.equal(
    pageMode("?gclid=TEST_GCLID_15082026_001&utm_campaign=teste_tracking_15082026"),
    true,
  );
  for (const id of ["gclid", "gbraid", "wbraid", "fbclid", "msclkid"]) {
    assert.equal(pageMode(`?${id}=TEST_ID_001`), true, id);
    assert.equal(pageMode(`?${id}=contest123`), false, id);
  }
});

test("normal GCLID and normal UTMs never enable test mode", () => {
  assert.equal(
    pageMode(
      "?gclid=Cj0KCQiA123AbCdEf987&utm_source=google&utm_medium=cpc&utm_campaign=pisos_ofertas",
    ),
    false,
  );
});

test("internal navigation and reload preserve only this tab marker", () => {
  const { window, mode } = tab("?test_mode=1");
  assert.equal(mode.syncLeadTestMode(window.location.href, true), true);
  window.location.href = "https://pisosdobosque.com/painel";
  assert.equal(mode.syncLeadTestMode(window.location.href), true);
  assert.equal(mode.isCurrentPageTestMode(), true);
  assert.equal(loadMode({ window }).syncLeadTestMode(window.location.href), true);
  assert.equal(tab().mode.isCurrentPageTestMode(), false);
});

test("new real campaign replaces previous test mode and remains normal on internal navigation", () => {
  const { window, mode } = tab("?test_mode=1");
  assert.equal(mode.isCurrentPageTestMode(), true);
  window.location.href =
    "https://pisosdobosque.com/?gclid=Cj0KCQiA123AbCdEf987&utm_campaign=ofertas";
  assert.equal(mode.syncLeadTestMode(window.location.href), false);
  window.location.href = "https://pisosdobosque.com/painel";
  assert.equal(mode.isCurrentPageTestMode(), false);
});

test("new unmarked document entry and explicit false flag clear the test marker", () => {
  for (const next of ["https://pisosdobosque.com/", "https://pisosdobosque.com/?test_mode=0"]) {
    const { window, mode } = tab("?test_mode=1");
    assert.equal(mode.isCurrentPageTestMode(), true);
    window.location.href = next;
    assert.equal(mode.syncLeadTestMode(next, true), false);
  }
});

test("unavailable sessionStorage still preserves SPA marker and clears on real traffic", () => {
  const { window, mode } = tab("?test_mode=1", true);
  assert.equal(mode.isCurrentPageTestMode(), true);
  window.location.href = "https://pisosdobosque.com/painel";
  assert.equal(mode.isCurrentPageTestMode(), true);
  window.location.href = "https://pisosdobosque.com/?utm_campaign=ofertas";
  assert.equal(mode.isCurrentPageTestMode(), false);
});

test("test evidence wins over conflicting false flags and duplicate URL parameters", () => {
  assert.equal(pageMode("?test_mode=0&test_mode=1"), true);
  assert.equal(pageMode("?utm_campaign=normal&utm_campaign=teste_tracking"), true);
});

// Run the actual nested submit handlers with network/UI dependencies replaced, not rewritten.
async function exerciseHandler(handlerName, isTest) {
  const source = ts.createSourceFile(
    componentPath,
    readFileSync(componentPath, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  let handler;
  function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === handlerName) handler = node;
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.ok(handler);
  const code = ts.transpileModule(handler.getText(source), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const calls = [],
    events = [],
    submissions = [];
  const { buildBody } = loadFunctions("src/lib/lead-client.ts", ["buildBody"]);
  let done;
  const finished = new Promise((resolve) => {
    done = resolve;
  });
  const location = {};
  Object.defineProperty(location, "href", {
    get: () => "https://pisosdobosque.com/",
    set: (value) => done(value),
  });
  const noop = () => {};
  const globals = {
    window: { location, open: () => calls.push("whatsapp"), setTimeout: (callback) => callback() },
    navigator: { userAgent: "unit-test" },
    crypto: { randomUUID: () => "lead-id-fixed" },
    name: "Pessoa Teste",
    phone: "(51) 99999-9999",
    reason: "",
    message: undefined,
    ctaOrigin: "test",
    submitting: false,
    schema: {
      safeParse: () => ({
        success: true,
        data: { name: "Pessoa Teste", phone: "(51) 99999-9999" },
      }),
    },
    setErrors: noop,
    setSendError: noop,
    setSubmitting: noop,
    setSent: noop,
    setName: noop,
    setPhone: noop,
    setReason: noop,
    isCurrentPageTestMode: () => isTest,
    buildWhatsAppUrl: () => "https://wa.me/number",
    getRecaptchaToken: async () => {
      calls.push("recaptcha");
      return "token";
    },
    sha256Hex: async () => "hash",
    resolveGeo: async () => ({ city: "Cachoeirinha", region: "RS", country: "br", ip: "" }),
    readAttribution: () => ({ gclid: "Cj0KCQiA123AbCdEf987" }),
    trackGenerateLead: (args) => events.push(args),
    submitLeadClient: async (data, options) => {
      submissions.push({ body: buildBody(data), options });
      return { success: true };
    },
    console,
  };
  const handlerFn = vm.runInNewContext(`${code}\n${handlerName}`, globals);
  await handlerFn({ preventDefault: noop });
  const destination = await finished;
  assert.equal(calls[0], "whatsapp");
  assert.equal(events.length, 1);
  assert.equal(submissions.length, 1);
  assert.equal(events[0].extra.is_test, isTest ? "true" : "false");
  assert.equal(submissions[0].body.is_test, isTest ? "true" : "false");
  assert.equal(events[0].extra.lead_id, submissions[0].body.lead_id);
  assert.equal(submissions[0].body.gclid, "Cj0KCQiA123AbCdEf987");
  assert.equal(events[0].eventName, handlerName === "onSubmit" ? "generate_lead" : "lead_direct");
  assert.equal(
    destination,
    handlerName === "onSubmit" ? "/obrigado?src=form" : "/obrigado?src=direct",
  );
  if (handlerName === "goDirect") {
    assert.equal(submissions[0].options.keepalive, true);
    assert.equal(submissions[0].body.valor_conversao, "30");
  }
}

for (const handler of ["onSubmit", "goDirect"]) {
  for (const isTest of [true, false]) {
    test(`${handler} sends is_test=${isTest} in event and sheet payload without delaying WhatsApp`, () =>
      exerciseHandler(handler, isTest));
  }
}
