// Notices of the imported runtime package graphs, with versions and complete licence texts from node_modules.
// The plugin browser parser graph is embedded at the top of main.js; shared parser notices are also exported
// for service/import bundles. THIRD_PARTY_LICENSES.md records both graphs without claiming Node APIs run in the plugin.
//   node tools/third-party.mjs --write   regenerate THIRD_PARTY_LICENSES.md
//   node tools/third-party.mjs --check   fail if THIRD_PARTY_LICENSES.md is stale or a built main.js lacks a notice
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const root = path.resolve(import.meta.dirname, '..');
const NOTICES_FILE = path.join(root, 'THIRD_PARTY_LICENSES.md');
const LICENSE_FILES = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'LICENCE', 'license', 'LICENSE-MIT.txt'];
// These shared parser packages are consumed by the Node tools and the plugin's outgoing privacy projection.
const NODE_RUNTIME = new Set(['markdown-it']);

/** Bundled packages with their licence texts, sorted by name. Throws if a package has no licence file. */
function collectNotices(names) {
  if (!names.length) return [];
  // Follow the actual import graph, not package.json dependencies: e.g. markdown-it's argparse is
  // used by its own CLI, never by Buba. Dev/optional dependencies not imported by an entry stay out.
  const { metafile } = buildSync({
    absWorkingDir: root,
    stdin: {
      contents: names
        .map((name, index) => `export * as package${index} from ${JSON.stringify(name)};`)
        .join('\n'),
      resolveDir: root,
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    metafile: true,
    logLevel: 'silent',
  });
  return inputNotices(Object.keys(metafile.inputs));
}

function inputNotices(inputs, base = root) {
  const packages = new Map();
  for (const input of inputs) {
    if (!input.split('/').includes('node_modules')) continue;
    let dir = path.dirname(path.resolve(base, input));
    while (dir !== path.dirname(dir)) {
      const file = path.join(dir, 'package.json');
      const meta = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
      if (meta?.name && meta?.version) {
        packages.set(`${meta.name}@${meta.version}`, { dir, meta });
        break;
      }
      dir = path.dirname(dir);
    }
  }
  return [...packages.values()]
    .sort((a, b) => a.meta.name.localeCompare(b.meta.name))
    .map(({ dir, meta }) => {
      const file = LICENSE_FILES.map((entry) => path.join(dir, entry)).find((entry) => fs.existsSync(entry));
      if (!file) throw new Error(`${meta.name}: no licence file in ${dir}`);
      const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n').trim();
      return { name: meta.name, version: meta.version, license: meta.license, text };
    });
}

/** Licences of packages with actual bytes in a particular standalone artifact. */
export function bundleNotices(metafile, base = root) {
  const inputs = new Set();
  for (const output of Object.values(metafile.outputs))
    for (const [input, info] of Object.entries(output.inputs)) if (info.bytesInOutput > 0) inputs.add(input);
  return inputNotices([...inputs], base);
}

export function notices() {
  const { dependencies = {} } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  return collectNotices(Object.keys(dependencies));
}

/** Shared parser notices for Node bundles; the browser entry has no Node runtime imports. */
export function nodeNotices() {
  return collectNotices([...NODE_RUNTIME]);
}

/** THIRD_PARTY_LICENSES.md as it should be. */
export function noticesMarkdown(list = notices(), nodeList = nodeNotices()) {
  const parts = (packages) =>
    packages
      .map(
        ({ name, version, license, text }) =>
          `### ${name} ${version} (${license})\n\n\`\`\`text\n${text}\n\`\`\`\n`,
      )
      .join('\n');
  return (
    '# Third-party licences\n\n## Obsidian plugin\n\nThese packages are bundled into `main.js`; the same notices appear at its top.\n\n' +
    parts(list) +
    '\n## Node service and import tools\n\nThe same pinned CommonMark parser is also used by the plugin outgoing privacy projection. ' +
    'Standalone Node bundles must include these notices (`noticesBanner(nodeNotices())`); source installations use `npm ci`.\n\n' +
    parts(nodeList)
  );
}

/** Legal comment for the top of main.js; esbuild keeps `/*!` comments in a minified build. */
export function noticesBanner(list = notices()) {
  const body = list
    .map(({ name, version, license, text }) => `${name} ${version} (${license})\n\n${text}`)
    .join('\n\n---\n\n')
    .replace(/\*\//g, '* /');
  return `/*! Buba bundles third-party code. Licences:\n\n${body}\n*/`;
}

function check() {
  const problems = [];
  const list = notices();
  const current = fs.existsSync(NOTICES_FILE)
    ? fs.readFileSync(NOTICES_FILE, 'utf8').replace(/\r\n/g, '\n')
    : '';
  if (current !== noticesMarkdown(list))
    problems.push('THIRD_PARTY_LICENSES.md is stale: run node tools/third-party.mjs --write');
  const built = path.join(root, 'main.js');
  if (fs.existsSync(built)) {
    const js = fs.readFileSync(built, 'utf8');
    for (const { name, text } of list)
      if (!js.includes(text)) problems.push(`main.js has no licence notice of ${name}`);
  }
  for (const problem of problems) console.error(problem);
  if (problems.length) process.exit(1);
  console.log(`Third-party notices in order: ${list.map(({ name }) => name).join(', ')}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--write')) {
    fs.writeFileSync(NOTICES_FILE, noticesMarkdown());
    console.log(`Written ${path.relative(root, NOTICES_FILE)}`);
  } else if (process.argv.includes('--check')) check();
  else {
    console.error('Usage: node tools/third-party.mjs --write | --check');
    process.exit(2);
  }
}
