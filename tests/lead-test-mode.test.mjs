import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

// Exercise private production helpers without changing their exports or loading UI dependencies.
function loadFunctions(path, names, globals = {}) {
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
  const functions = source.statements.filter((node) =>
    ts.isFunctionDeclaration(node) && node.name && names.includes(node.name.text),
  );
  assert.equal(functions.length, names.length);
  const code = ts.transpileModule(functions.map((node) => node.getText(source)).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  return vm.runInNewContext(`${code}\n({${names.join(",")}})`, { URL, ...globals });
}

const componentPath = "src/components/lead/LeadCapture.tsx";
const helperNames = ["hasTestToken", "isTruthyTestFlag", "isCurrentPageTestMode"];
const helpers = loadFunctions(componentPath, helperNames);

test("isolated test tokens are recognized with case and separator normalization", () => {
  for (const token of ["test", "teste", "testing", "homologacao", "staging", "sandbox"]) {
    for (const value of [token, `ads_${token.toUpperCase()}-2026`, `meta.${token}.campaign`]) {
      assert.equal(helpers.hasTestToken(value), true, value);
    }
  }
});

test("empty values and substrings inside other words are not test tokens", () => {
  for (const value of [null, "", "contest", "testemunho", "latest", "testing123", "pretest", "éteste", "testeção"]) {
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
  return loadFunctions(componentPath, helperNames, {
    window: { location: { href: `https://pisosdobosque.com/${search}` } },
    localStorage: { getItem() { throw new Error("Test mode must not read stored attribution"); } },
  }).isCurrentPageTestMode();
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