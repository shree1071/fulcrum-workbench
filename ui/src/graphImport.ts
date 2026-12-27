import { discover } from './discover.ts';

function supported(path: string) {
  return (
    !/(^|\/)(node_modules|vendor|dist|build|\.git|\.github|testdata)(\/|$)/.test(path) &&
    /(^|\/)(package\.json|[^/]+\.ya?ml)$/.test(path)
  );
}

function checkSize(files: { size: number }[]) {
  if (!files.length) throw Error('No YAML or package.json manifests found.');
  if (
    files.length > 200 ||
    files.some((f) => f.size > 512000) ||
    files.reduce((sum, f) => sum + f.size, 0) > 4000000
  )
    throw Error('Select a smaller folder (200 manifests, 500 KB each, 4 MB total).');
}

export async function folderGraph(list: File[]) {
  const files = list.filter((f) => supported(f.webkitRelativePath));
  checkSize(files);
  return discover(
    await Promise.all(files.map(async (f) => ({ path: f.webkitRelativePath, text: await f.text() }))),
  );
}

async function github(url: string) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(15000),
    credentials: 'omit',
    cache: 'no-cache',
  });
  if (!res.ok)
    throw Error('GitHub returned ' + res.status + '. Check the public URL or choose a local folder.');
  return res;
}

export async function repoGraph(input: string) {
  const match = input
    .trim()
    .replace(/\/$/, '')
    .match(/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)(?:\/tree\/([\w.-]+)(?:\/(.+))?)?$/);
  if (!match) throw Error('Paste a public https://github.com/owner/repo or GitHub folder URL.');
  const [, owner, name, ref = 'HEAD', subdir] = match;
  const repo = owner + '/' + name.replace(/\.git$/, '');
  const tree = await (
    await github('https://api.github.com/repos/' + repo + '/git/trees/' + ref + '?recursive=1')
  ).json();
  if (tree.truncated) throw Error('Repository too large. Choose a local folder.');
  type BlobEntry = { path: string; size: number; type: string; mode: string };
  const files: BlobEntry[] = tree.tree.filter(
    (f: BlobEntry) =>
      f.type === 'blob' &&
      f.mode !== '120000' &&
      (!subdir || f.path.startsWith(decodeURIComponent(subdir) + '/')) &&
      supported(f.path),
  );
  checkSize(files);
  const data = [];
  for (let i = 0; i < files.length; i += 6) {
    data.push(
      ...(await Promise.all(
        files.slice(i, i + 6).map(async ({ path }) => {
          const raw = await github(
            'https://raw.githubusercontent.com/' +
              repo +
              '/' +
              tree.sha +
              '/' +
              path.split('/').map(encodeURIComponent).join('/'),
          );
          return { path, text: await raw.text() };
        }),
      )),
    );
  }
  return { ...discover(data), revision: /^[a-f0-9]{40}$/i.test(tree.sha) ? tree.sha : undefined };
}
