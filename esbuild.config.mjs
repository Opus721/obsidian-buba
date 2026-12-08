// Plugin build: src/main.ts → main.js, component styles (*.css next to the code) → styles.css.
// The build number is the commit it was built from, baked into the code as __BUBA_COMMIT__. The public copy
//                                                                                                         
// built there, main.js is the released file byte for byte.
import { execSync } from 'node:child_process';
import { builtinModules } from 'node:module';
import fs from 'node:fs';
import esbuild from 'esbuild';
import { noticesBanner } from './tools/third-party.mjs';

const production = process.argv[2] === 'production';
const license = fs
  .readFileSync(new URL('./LICENSE', import.meta.url), 'utf8')
  .replace(/\r\n/g, '\n')
  .trimEnd();
const licenseBanner = `/*!\n${license}\n*/`;

function commit() {
  if (fs.existsSync('.build-commit')) return fs.readFileSync('.build-commit', 'utf8').trim();
  try {
    const quiet = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] };
    const sha = execSync('git rev-parse HEAD', quiet).trim();
    const dirty = execSync('git status --porcelain --untracked-files=no -- src', quiet).trim();
    return dirty ? `${sha}+dirty` : sha;
  } catch {
    return 'unknown';
  }
}

const context = await esbuild.context({
  entryPoints: { main: 'src/main.ts' },
  bundle: true,
  format: 'cjs',
  target: 'es2022',
  platform: 'browser',
  outdir: '.',
  external: [
    'obsidian',
    'electron',
    '@codemirror/*',
    '@lezer/*',
    ...builtinModules,
    ...builtinModules.map((name) => `node:${name}`),
  ],
  define: {
    __BUBA_COMMIT__: JSON.stringify(commit()),
    ...(production ? { 'process.env.NODE_ENV': '"production"' } : {}),
  },
  // Both source assets are downloaded individually. Keep their licence in each file.
  banner: { js: `${licenseBanner}\n${noticesBanner()}`, css: licenseBanner },
  sourcemap: production ? false : 'inline',
  // Production names are assigned only after a common comment-neutral bundle exists.
  minify: false,
  minifySyntax: production,
  minifyWhitespace: production,
  write: !production,
  legalComments: 'inline',
  treeShaking: true,
  logLevel: 'info',
});

if (production) {
  const bundled = await context.rebuild();
  await context.dispose();
  const outputs = await Promise.all(
    bundled.outputFiles.map(async (file) => {
      const css = file.path.endsWith('.css');
      const result = await esbuild.transform(file.text, {
        loader: css ? 'css' : 'js',
        target: 'es2022',
        format: css ? undefined : 'cjs',
        minify: true,
        treeShaking: true,
        legalComments: 'inline',
      });
      return { path: css ? 'styles.css' : 'main.js', code: result.code };
    }),
  );
  for (const file of outputs) fs.writeFileSync(file.path, file.code);
  if (!outputs.some((file) => file.path === 'styles.css')) fs.writeFileSync('styles.css', '');
} else {
  await context.watch();
}
