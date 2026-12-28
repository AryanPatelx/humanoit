# Style checks the repository does not meet yet

Style findings [report without blocking](fork-compatibility.md#language-checks-items-5-6-and-9), except for the rules that block on new lines in the fork's own files. This page records the debt so that each fix can be planned as its own small change. Most of these files come from upstream, so weigh upstream compatibility before fixing them.

Measured on main commit `2792a85` with Oxlint 1.99.0 and Oxfmt 0.84.0 over 2559 tracked JS and TS files, with the path exceptions in `oxlint.json` ignored:

- Oxfmt would change **2510 files**.
- The Oxlint rules in [the style list](../scripts/qa/language/style.json) that have findings are in the table below. Listed rules that are not in the table are met.

The strict ESLint rules and type checking block, so they are not style and are not listed.

## Refresh the numbers

Run this from the root of a clean checkout with Node 24. It takes under a minute after the install. It stages two temporary files and removes them at the end. It prints the table rows. The Oxfmt count is the number of lines in `/tmp/oxfmt.txt`, and the file count is the number of NUL bytes in `/tmp/modules`.

```sh
set -e
npm ci --ignore-scripts --prefix scripts/qa/language
cp scripts/qa/language/audit.json tsconfig.json
node -e "const fs = require('node:fs'); const policy = require('./scripts/qa/language/oxlint.json'); delete policy.overrides; fs.writeFileSync('.humanoit-review.json', JSON.stringify(policy))"
git ls-files -z -- '*.js' '*.mjs' '*.cjs' '*.jsx' '*.ts' '*.mts' '*.cts' '*.tsx' > /tmp/modules
PATH="$PWD/scripts/qa/language/node_modules/.bin:$PATH" xargs -0 -s 1000000 -a /tmp/modules node scripts/qa/language/node_modules/oxlint/bin/oxlint --threads=4 --no-ignore --disable-nested-config --format=json --type-aware --config .humanoit-review.json -- > /tmp/oxlint.json || test $? -eq 123
xargs -0 -s 1000000 -a /tmp/modules node scripts/qa/language/node_modules/oxfmt/bin/oxfmt -c scripts/qa/language/format.mts --threads=4 --list-different -- > /tmp/oxfmt.txt || test $? -eq 123
node -e "
const style = new Set(require('./scripts/qa/language/style.json'))
const rules = new Map()
for (const {code, filename} of require('/tmp/oxlint.json').diagnostics) {
  if (!style.has(code)) continue
  const rule = rules.get(code) ?? {count: 0, files: new Set()}
  rule.count += 1
  rules.set(code, rule)
  rule.files.add(filename)
}
for (const [code, {count, files}] of [...rules].sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))) console.log('| \`' + code + '\` | ' + count + ' | ' + files.size + ' |')
"
rm tsconfig.json .humanoit-review.json
```

## Unmet Oxlint style rules

| Rule | Findings | Files |
| --- | ---: | ---: |
| `eslint(no-magic-numbers)` | 189578 | 2372 |
| `eslint(id-length)` | 57225 | 2260 |
| `eslint(one-var)` | 49603 | 2417 |
| `eslint(sort-keys)` | 12332 | 2174 |
| `eslint(no-ternary)` | 11638 | 1722 |
| `eslint(func-style)` | 9876 | 2089 |
| `eslint(sort-vars)` | 8646 | 1715 |
| `eslint(no-plusplus)` | 7565 | 1399 |
| `eslint(max-statements)` | 6447 | 2044 |
| `oxc(no-optional-chaining)` | 6309 | 1182 |
| `eslint(sort-imports)` | 6171 | 1797 |
| `eslint(capitalized-comments)` | 6157 | 1579 |
| `eslint(prefer-template)` | 5721 | 1246 |
| `import(no-relative-parent-imports)` | 5710 | 1682 |
| `import(no-named-export)` | 4478 | 1581 |
| `oxc(no-rest-spread-properties)` | 4328 | 1162 |
| `unicorn(no-null)` | 4104 | 1144 |
| `import(group-exports)` | 3813 | 980 |
| `oxc(no-async-await)` | 3604 | 951 |
| `unicorn(throw-new-error)` | 3126 | 802 |
| `unicorn(numeric-separators-style)` | 2484 | 716 |
| `eslint(no-continue)` | 2379 | 780 |
| `eslint(max-params)` | 2203 | 1003 |
| `eslint(init-declarations)` | 2178 | 704 |
| `unicorn(prefer-spread)` | 1789 | 727 |
| `eslint(no-undefined)` | 1762 | 744 |
| `import(exports-last)` | 1679 | 591 |
| `eslint(prefer-destructuring)` | 1417 | 707 |
| `eslint(no-multi-assign)` | 1295 | 476 |
| `eslint(max-lines-per-function)` | 1173 | 780 |
| `unicorn(no-await-expression-member)` | 1151 | 264 |
| `unicorn(explicit-length-check)` | 1057 | 552 |
| `unicorn(prefer-global-this)` | 828 | 233 |
| `eslint(vars-on-top)` | 822 | 2 |
| `eslint(complexity)` | 778 | 565 |
| `unicorn(max-nested-calls)` | 706 | 278 |
| `unicorn(consistent-function-scoping)` | 694 | 461 |
| `unicorn(no-zero-fractions)` | 652 | 250 |
| `unicorn(consistent-assert)` | 619 | 118 |
| `import(prefer-default-export)` | 568 | 568 |
| `typescript(dot-notation)` | 523 | 2 |
| `eslint(max-depth)` | 483 | 197 |
| `eslint(prefer-named-capture-group)` | 386 | 193 |
| `unicorn(number-literal-case)` | 376 | 126 |
| `eslint(no-underscore-dangle)` | 355 | 7 |
| `unicorn(catch-error-name)` | 334 | 153 |
| `unicorn(no-array-for-each)` | 304 | 201 |
| `import(newline-after-import)` | 242 | 230 |
| `promise(avoid-new)` | 241 | 170 |
| `eslint(no-negated-condition)` | 205 | 144 |
| `unicorn(no-negated-condition)` | 205 | 144 |
| `import(max-dependencies)` | 198 | 198 |
| `promise(prefer-await-to-then)` | 188 | 99 |
| `eslint(no-inline-comments)` | 187 | 107 |
| `unicorn(import-style)` | 181 | 181 |
| `import(no-namespace)` | 179 | 154 |
| `eslint(max-lines)` | 156 | 156 |
| `eslint(default-param-last)` | 113 | 73 |
| `unicorn(switch-case-braces)` | 101 | 16 |
| `unicorn(consistent-existence-index-check)` | 91 | 73 |
| `unicorn(prefer-modern-math-apis)` | 83 | 58 |
| `typescript(prefer-for-of)` | 63 | 45 |
| `unicorn(no-unreadable-array-destructuring)` | 59 | 33 |
| `unicorn(no-array-reduce)` | 56 | 50 |
| `promise(prefer-await-to-callbacks)` | 46 | 38 |
| `unicorn(prefer-export-from)` | 46 | 28 |
| `unicorn(filename-case)` | 38 | 38 |
| `unicorn(prefer-string-replace-all)` | 38 | 30 |
| `unicorn(prefer-string-raw)` | 35 | 16 |
| `unicorn(prefer-ternary)` | 35 | 26 |
| `unicorn(relative-url-style)` | 34 | 30 |
| `eslint(func-names)` | 32 | 25 |
| `unicorn(no-hex-escape)` | 30 | 11 |
| `unicorn(no-useless-undefined)` | 29 | 27 |
| `unicorn(no-typeof-undefined)` | 28 | 2 |
| `eslint(prefer-exponentiation-operator)` | 27 | 22 |
| `jsdoc(require-returns)` | 23 | 15 |
| `unicorn(prefer-optional-catch-binding)` | 22 | 2 |
| `jsdoc(require-param)` | 19 | 15 |
| `unicorn(prefer-import-meta-properties)` | 18 | 17 |
| `unicorn(prefer-query-selector)` | 18 | 10 |
| `unicorn(require-array-join-separator)` | 18 | 13 |
| `typescript(prefer-regexp-exec)` | 16 | 14 |
| `unicorn(escape-case)` | 16 | 13 |
| `unicorn(prefer-top-level-await)` | 14 | 12 |
| `eslint(class-methods-use-this)` | 13 | 11 |
| `unicorn(no-immediate-mutation)` | 13 | 13 |
| `unicorn(no-lonely-if)` | 13 | 11 |
| `eslint(max-classes-per-file)` | 12 | 12 |
| `typescript(explicit-member-accessibility)` | 12 | 1 |
| `typescript(prefer-string-starts-ends-with)` | 10 | 7 |
| `eslint(no-labels)` | 9 | 3 |
| `import(no-default-export)` | 9 | 9 |
| `unicorn(prefer-dom-node-append)` | 9 | 8 |
| `unicorn(prefer-dom-node-dataset)` | 9 | 6 |
| `unicorn(prefer-single-call)` | 9 | 9 |
| `eslint(no-lone-blocks)` | 8 | 2 |
| `jsdoc(require-param-description)` | 8 | 2 |
| `unicorn(prefer-native-coercion-functions)` | 8 | 6 |
| `unicorn(no-this-assignment)` | 7 | 5 |
| `jsdoc(require-property-description)` | 6 | 1 |
| `unicorn(no-magic-array-flat-depth)` | 6 | 6 |
| `unicorn(prefer-at)` | 6 | 6 |
| `eslint(logical-assignment-operators)` | 5 | 5 |
| `eslint(no-duplicate-imports)` | 5 | 5 |
| `eslint(no-lonely-if)` | 4 | 2 |
| `import(no-duplicates)` | 3 | 3 |
| `jsdoc(require-returns-description)` | 3 | 2 |
| `unicorn(prefer-negative-index)` | 3 | 3 |
| `unicorn(text-encoding-identifier-case)` | 3 | 3 |
| `eslint(arrow-body-style)` | 2 | 2 |
| `eslint(object-shorthand)` | 2 | 2 |
| `eslint(operator-assignment)` | 2 | 2 |
| `eslint(prefer-arrow-callback)` | 2 | 2 |
| `eslint(prefer-object-spread)` | 2 | 2 |
| `eslint(symbol-description)` | 2 | 2 |
| `import(consistent-type-specifier-style)` | 2 | 2 |
| `import(unambiguous)` | 2 | 2 |
| `unicorn(prefer-math-min-max)` | 2 | 2 |
| `unicorn(prefer-modern-dom-apis)` | 2 | 2 |
| `unicorn(prefer-type-error)` | 2 | 2 |
| `eslint(no-useless-concat)` | 1 | 1 |
| `import(no-anonymous-default-export)` | 1 | 1 |
| `promise(no-nesting)` | 1 | 1 |
| `typescript(array-type)` | 1 | 1 |
| `unicorn(prefer-array-index-of)` | 1 | 1 |
| `unicorn(prefer-array-some)` | 1 | 1 |
| `unicorn(prefer-event-target)` | 1 | 1 |
| `unicorn(prefer-response-static-json)` | 1 | 1 |
