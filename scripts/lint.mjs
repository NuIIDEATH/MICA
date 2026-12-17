import fs from 'node:fs';
import { Linter } from 'eslint';
import globals from 'globals';

const rules = Object.fromEntries([
  'no-undef', 'no-redeclare', 'no-unreachable', 'no-shadow',
  'no-dupe-keys', 'no-const-assign', 'no-dupe-args', 'no-duplicate-case',
  'no-unused-vars', 'no-use-before-define', 'no-func-assign', 'no-class-assign',
  'no-self-assign', 'no-self-compare', 'no-cond-assign', 'no-constant-condition',
  'no-dupe-else-if', 'no-fallthrough', 'no-unsafe-finally', 'no-unsafe-negation',
  'no-sparse-arrays', 'valid-typeof', 'use-isnan', 'array-callback-return',
  'getter-return', 'no-async-promise-executor', 'no-promise-executor-return', 'no-unreachable-loop',
].map(name => [name, 'error']));
// Deferred callbacks can refer to declarations later in the shared browser scope.
// Keep checking same-scope reads before initialization.
rules['no-use-before-define'] = ['error', { functions: false, variables: false, classes: false }];

const read = file => fs.readFileSync(file, 'utf8');
const linter = new Linter();
function lint(files, sourceType, globalsMap) {
  let start = 1;
  const offsets = [];
  let code = files.map(file => {
    offsets.push({ file, start });
    const text = read(file);
    start += text.split('\n').length;
    return text;
  }).join('\n');
  if (sourceType === 'script') {
    // HTML event attributes also call global functions, including in JS templates.
    const markup = read('src/MICA.html') + '\n' + code;
    const calls = new Set();
    for (const [, handler] of markup.matchAll(/\bon\w+="([^"\n]*)"/g)) {
      for (const [, name] of handler.matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)\s*\(/g)) {
        calls.add(name);
      }
    }
    const exported = [...code.matchAll(/^function\s+([\w$]+)\s*\(/gm)]
      .map(m => m[1]).filter(name => calls.has(name));
    code += '\n/* exported ' + exported.join(', ') + ' */';
  }
  const messages = linter.verify(code, {
    languageOptions: { sourceType, globals: globalsMap },
    rules,
  });
  for (const { line, column, message, ruleId } of messages) {
    const { file, start: first } = offsets.findLast(entry => entry.start <= line);
    const detail = message.replace(/upper scope on line (\d+)/, (_, n) => {
      const parent = offsets.findLast(entry => entry.start <= Number(n));
      return 'upper scope at ' + parent.file + ':' + (Number(n) - parent.start + 1);
    });
    console.error(file + ':' + (line - first + 1) + ':' + column, ruleId || 'parse', detail);
  }
  if (messages.length) process.exitCode = 1;
}

// Classic scripts share a global scope. Follow the same order as the HTML build.
const browser = [...read('src/MICA.html').matchAll(/<script src="\.\/(js\/[^/"]+\.js)"/g)].map(m => 'src/' + m[1]);
const scripts = fs.readdirSync('scripts').filter(f => f.endsWith('.mjs'));
const expected = fs.readdirSync('src/js').filter(f => f.endsWith('.js')).map(f => 'src/js/' + f);
if (!browser.length || browser.length !== expected.length || expected.some(file => !browser.includes(file))) {
  throw new Error('src/MICA.html must load each src/js/*.js file exactly once');
}
lint(browser, 'script', { ...globals.browser, fflate: 'readonly', Prism: 'readonly' });
for (const script of scripts) lint(['scripts/' + script], 'module', globals.nodeBuiltin);
console.log('ESLint checked', browser.length, 'browser scripts and', scripts.length, 'Node modules with', Object.keys(rules).length, 'rules.');
