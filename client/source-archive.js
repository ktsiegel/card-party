import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

/** @param {string[]} args */
const git = (...args) =>
  execFileSync('git', args, { cwd: root, maxBuffer: Infinity, stdio: ['ignore', 'pipe', 'pipe'] });

/**
 * Adds the source of the commit being built to the site, as the GPL requires, and sets
 * import.meta.env.SOURCE_ARCHIVE to its URL. The URL is '#' in development, and in a build that
 * doesn't match a commit, because the archive would not be the source of what is served.
 *
 * @returns {import('vite').Plugin}
 */
export function sourceArchive() {
  let fileName = '';
  let archive = Buffer.alloc(0);
  let problem = '';

  return {
    name: 'source-archive',
    config(_, { command }) {
      if (command === 'build') {
        try {
          // A copy inside some other repository would otherwise archive that repository's commit.
          if (git('rev-parse', '--show-cdup').toString().trim()) throw new Error('This is not the top of a Git repository.');
          if (git('status', '--porcelain').length > 0) throw new Error('There are uncommitted changes.');
          const commit = git('rev-parse', 'HEAD').toString().trim();
          const name = `hanabi-source-${commit.slice(0, 12)}`;
          archive = git('archive', '--format=zip', `--prefix=${name}/`, commit);
          fileName = `${name}.zip`;
        } catch (error) {
          problem = error instanceof Error ? error.message.trim() : String(error);
        }
      }
      const url = fileName ? `/${fileName}` : '#';
      return { define: { 'import.meta.env.SOURCE_ARCHIVE': JSON.stringify(url) } };
    },
    generateBundle() {
      if (fileName) this.emitFile({ type: 'asset', fileName, source: archive });
      else this.warn(`Don't deploy this build: it has no source download. ${problem}`);
    },
  };
}
