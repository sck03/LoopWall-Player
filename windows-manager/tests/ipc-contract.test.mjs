import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

// Follow imports from the production entry. A string in a test or an unused file
// must not count as UI support. Resolve unions such as the APK policy commands.
const root = resolve(import.meta.dirname, "..");
const read = (path) => readFileSync(resolve(root, path), "utf8");
const config = ts.readConfigFile(resolve(root, "tsconfig.json"), ts.sys.readFile);
const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
const app = ts.createProgram([resolve(root, "src/main.tsx")], options);
const checker = app.getTypeChecker();
const api = app.getSourceFile(resolve(root, "src/api.ts"));
const calls = [];
const operations = new Set();

function literals(type) {
  return (type.isUnion() ? type.types : [type]).map((item) => {
    if (!item.isStringLiteral()) throw Error("Expected a finite IPC name: " + checker.typeToString(item));
    return item.value;
  });
}

function visit(node) {
  if (ts.isCallExpression(node)) {
    const decl = checker.getResolvedSignature(node)?.declaration;
    if (decl?.name?.getText() === "call" && decl.getSourceFile() === api) {
      const [command, args] = node.arguments;
      const keys = args ? checker.getTypeAtLocation(args).getProperties().map((p) => p.name) : [];
      for (const name of literals(checker.getTypeAtLocation(command))) calls.push({ name, keys });
    }
  }
  if (
    ts.isObjectLiteralExpression(node) &&
    checker.getContextualType(node)?.aliasSymbol?.name === "LibraryAction"
  ) {
    const op = checker.getTypeAtLocation(node).getProperty("op");
    for (const name of literals(checker.getTypeOfSymbolAtLocation(op, node))) operations.add(name);
  }
  ts.forEachChild(node, visit);
}
for (const source of app.getSourceFiles()) {
  if (!source.isDeclarationFile && !app.isSourceFileFromExternalLibrary(source)) visit(source);
}

// Only the two declaration forms used in lib.rs are supported. Cross-check the
// capability set so a new declaration form cannot silently escape the check.
const camel = (s) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
// Map each wire field to whether the caller may omit it.
function fields(body) {
  const result = {};
  for (const [full, key, type] of body.matchAll(/(?:#\[serde\(default\)\]\s*)?(\w+)\s*:(?!:)\s*([^,]+)/g)) {
    if (/^tauri::(?:State<|AppHandle\b)/.test(type)) continue; // Injected by Tauri
    result[key] = type.startsWith("Option<") || full.includes("#[serde(default)]");
  }
  return result;
}

it("matches reachable UI commands and argument keys to the Tauri desktop interface", () => {
  const permissions = JSON.parse(read("src-tauri/capabilities/main.json")).permissions;
  const allowed = new Set(
    permissions.filter((p) => p.startsWith("allow-")).map((p) => p.slice(6).replaceAll("-", "_")),
  );
  const commands = new Map();
  const signature = /(?:#\[tauri::command\]\s+(?:async\s+)?fn\s+|blocking_command!\()(\w+)\s*\(([^)]*)\)/g;
  for (const [, name, body] of read("src-tauri/src/lib.rs").matchAll(signature)) {
    commands.set(name, Object.entries(fields(body)).map(([key, optional]) => [camel(key), optional]));
  }
  expect(new Set(commands.keys())).toEqual(allowed);
  expect(new Set(calls.map((call) => call.name))).toEqual(allowed);
  for (const { name, keys } of calls) {
    const params = commands.get(name);
    const missing = params.filter(([key, optional]) => !optional && !keys.includes(key)).map(([key]) => key);
    const extra = keys.filter((key) => !params.some(([param]) => param === key));
    expect({ missing, extra }, name).toEqual({ missing: [], extra: [] });
  }
});

it("matches program operations and optional fields to the Rust Action enum", () => {
  const source = app.getSourceFile(resolve(root, "src/programs.ts"));
  const alias = source.statements.find((n) => ts.isTypeAliasDeclaration(n) && n.name.text === "LibraryAction");
  const actions = {};
  for (const member of checker.getTypeAtLocation(alias).types) {
    const op = member.getProperty("op");
    const keys = member.getProperties().filter((p) => p !== op);
    for (const name of literals(checker.getTypeOfSymbolAtLocation(op, alias))) {
      actions[name] = Object.fromEntries(keys.map((p) => [p.name, !!(p.flags & ts.SymbolFlags.Optional)]));
    }
  }
  const rust = read("src-tauri/src/programs/mod.rs");
  expect(rust).toMatch(/tag\s*=\s*"op".*rename_all\s*=\s*"camelCase"/s);
  const body = rust.match(/pub enum Action\s*\{([\s\S]*?)\n\}/)[1];
  const variants = {};
  for (const [, variant, args] of body.matchAll(/^\s*([A-Z]\w*)\s*(?:\{([^}]*)\})?,/gm)) {
    variants[variant[0].toLowerCase() + variant.slice(1)] = fields(args ?? "");
  }
  expect(actions).toEqual(variants);
  expect(operations).toEqual(new Set(Object.keys(variants)));
});
