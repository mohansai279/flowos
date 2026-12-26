// github.js: talks to the official GitHub REST API.
import { decrypt, HttpError } from '../security.js';
import { query } from '../db.js';

export async function githubRequest(project, path) {
  const headers = { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'FlowOS' };
  if (project.github_token_enc) headers.authorization = `Bearer ${decrypt(project.github_token_enc)}`;
  const response = await fetch(`https://api.github.com${path}`, { headers, signal: AbortSignal.timeout(15_000) })
    .catch(() => { throw new HttpError(502, 'GitHub could not be reached.'); });
  if (!response.ok) throw new HttpError(502, `GitHub answered ${response.status}. Check the repository name and token.`);
  return response.json();
}

// Copies the latest pull requests into our database, so search and context can use them.
export async function syncPullRequests(project) {
  if (!project.github_repo) throw new HttpError(400, 'Connect a GitHub repository first.');
  const pulls = await githubRequest(project, `/repos/${project.github_repo}/pulls?state=all&sort=updated&direction=desc&per_page=50`);
  for (const pr of pulls) {
    await query(
      `INSERT INTO pull_requests (project_id, number, title, body, state, branch, author, url, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (project_id, number) DO UPDATE SET title=$3, body=$4, state=$5, branch=$6, author=$7, url=$8, updated_at=$9`,
      [project.id, pr.number, pr.title, pr.body || '', pr.merged_at ? 'merged' : pr.state,
        pr.head.ref, pr.user?.login || '', pr.html_url, pr.updated_at]);
  }
  return pulls.length;
}
