// git.js: runs the real git program and turns its text output into JavaScript objects.
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { promisify } from 'node:util';
import { makeProjectFolder, projectRoot, sandboxUser } from './files.js';
import { HttpError } from '../security.js';

const run = promisify(execFile);
const SEP = '\x1f'; // a character that never appears in normal text

// Arguments are passed as a list, never as one shell string, so nobody can inject commands.
export async function git(projectId, args, { env = {}, okCodes = [0] } = {}) {
  try {
    const { stdout } = await run('git', args, {
      cwd: projectRoot(projectId),
      ...sandboxUser(projectId),
      maxBuffer: 20 * 1024 * 1024,
      timeout: 20_000,
      env: { PATH: process.env.PATH, HOME: projectRoot(projectId), GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C.UTF-8', ...env },
    });
    return stdout;
  } catch (error) {
    if (okCodes.includes(error.code)) return error.stdout || '';
    throw new HttpError(400, (error.stderr || error.message).trim().split('\n').at(-1));
  }
}

export async function initRepo(projectId, name) {
  const root = projectRoot(projectId);
  await makeProjectFolder(projectId);
  await fs.writeFile(`${root}/README.md`, `# ${name}\n`);
  await chownAll(projectId);
  await git(projectId, ['init', '-q', '-b', 'main']);
  await git(projectId, ['add', '-A']);
  await commitStaged(projectId, 'Initial commit', { name: 'FlowOS', email: 'flowos@localhost' });
}

export async function cloneRepo(projectId, repo, token) {
  const root = projectRoot(projectId);
  await makeProjectFolder(projectId);
  // The token travels in environment variables, so it is not visible in the process list.
  const auth = token ? {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`,
  } : {};
  try {
    await run('git', ['clone', '-q', '--', `https://github.com/${repo}.git`, root], {
      timeout: 180_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...auth },
    });
  } catch {
    throw new HttpError(400, `Could not clone ${repo}. Check the name and the access token.`);
  }
  await chownAll(projectId);
}

async function chownAll(projectId) {
  const { uid, gid } = sandboxUser(projectId);
  if (uid) await run('chown', ['-R', `${uid}:${gid}`, projectRoot(projectId)]);
}

export async function listFiles(projectId) {
  const out = await git(projectId, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  return [...new Set(out.split('\0').filter(Boolean))].sort();
}

export async function log(projectId, limit = 200) {
  const out = await git(projectId, ['log', '--all', `-${limit}`, '--name-only',
    `--format=%x1e%H${'%x1f'}%an${'%x1f'}%aI${'%x1f'}%s${'%x1f'}%b${'%x1f'}`]).catch(() => '');
  return out.split('\x1e').slice(1).map((block) => {
    const [sha, author, date, subject, body, files] = block.split(SEP);
    return { sha, author, date, subject, body: body.trim(), files: files.trim().split('\n').filter(Boolean) };
  });
}

export async function showCommit(projectId, sha) {
  if (!/^[0-9a-f]{7,40}$/.test(sha)) throw new HttpError(400, 'Bad commit id.');
  return git(projectId, ['show', '--format=', '--patch', '--no-ext-diff', '--no-textconv', sha]);
}

export async function branches(projectId) {
  const out = await git(projectId, ['branch', '--format=%(refname:short)%1f%(HEAD)%1f%(committerdate:iso-strict)']);
  return out.trim().split('\n').filter(Boolean).map((line) => {
    const [name, head, date] = line.split(SEP);
    return { name, current: head === '*', date };
  });
}

export async function status(projectId) {
  const out = await git(projectId, ['status', '--porcelain=v1', '-z']);
  const parts = out.split('\0').filter(Boolean);
  const changes = [];
  for (let i = 0; i < parts.length; i++) {
    const code = parts[i].slice(0, 2);
    changes.push({ code: code.trim(), path: parts[i].slice(3) });
    if (code[0] === 'R') i++; // a rename lists the old name next; skip it
  }
  return changes;
}

const isBranchName = (name) => /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/.test(name) && !name.includes('..');
export async function createBranch(projectId, name) {
  if (!isBranchName(name)) throw new HttpError(400, 'Bad branch name.');
  await git(projectId, ['branch', name]);
}
export async function switchBranch(projectId, name) {
  if (!isBranchName(name)) throw new HttpError(400, 'Bad branch name.');
  await git(projectId, ['switch', name]);
}

export async function commitAll(projectId, message, user) {
  await git(projectId, ['add', '-A']);
  return commitStaged(projectId, message, user);
}
async function commitStaged(projectId, message, user) {
  await git(projectId, ['commit', '-q', '-m', message], { env: {
    GIT_AUTHOR_NAME: user.name, GIT_AUTHOR_EMAIL: user.email,
    GIT_COMMITTER_NAME: user.name, GIT_COMMITTER_EMAIL: user.email,
  } });
  return (await git(projectId, ['rev-parse', 'HEAD'])).trim();
}

export async function grep(projectId, text, limit = 40) {
  const out = await git(projectId,
    ['grep', '-n', '-I', '-i', '-F', '-z', '--untracked', '--max-count=5', '-e', text], { okCodes: [0, 1] });
  return out.split('\n').filter(Boolean).slice(0, limit).map((row) => {
    const [file, line, content] = row.split('\0');
    return { path: file, line: Number(line), text: content.trim().slice(0, 200) };
  });
}

// Who last changed this line, and in which commit?
export async function blame(projectId, file, line) {
  const out = await git(projectId, ['blame', '-L', `${line},${line}`, '--porcelain', '--', file]);
  const sha = out.slice(0, 40);
  if (/^0+$/.test(sha)) return null; // not committed yet
  return {
    sha,
    author: out.match(/^author (.*)$/m)?.[1] || '',
    subject: out.match(/^summary (.*)$/m)?.[1] || '',
  };
}
