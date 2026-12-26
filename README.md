# FlowOS

One workspace for code, GitHub, terminal, tasks, docs and logs, connected by the task you are working on.

![FlowOS with a task open: related files, commits, docs and logs on the left, the editor and terminal on the right](docs/screenshots/task-context.jpg)

## Watch the full explanation

[![Watch on YouTube: 6 tools, 1 app. The full code explained from zero](docs/screenshots/video.jpg)](https://youtu.be/5GL9iZ2Oj3M)

47 minutes: a real bug fixed inside FlowOS, then the main backend and frontend code, part by part.

**Built with** React, Vite, Monaco, xterm.js, Node.js, Express, WebSockets, PostgreSQL, Git and Docker.

## What it does

- **Finds the context of a task.** Pick a task and FlowOS scores every file, commit, pull request, document and log against it, and shows the reason for each match.
- **Investigates errors.** A stack trace becomes the exact lines of code, the commit that last changed them, and the documents that explain the rule.
- **Suggests, and waits for approval.** A commit that says "fixes SHOP-2" creates a proposal to close the task. Nothing changes until a person approves it.
- **Searches everything at once.** Code, commits, pull requests, tasks, docs and logs in one list.
- **Remembers your desk.** Every task has its own saved windows, open files, unsaved drafts and terminal.

| Error investigation | Approvals | Search |
|---|---|---|
| ![Error linked to its code and commit](docs/screenshots/error-investigation.jpg) | ![Automation waiting for approval](docs/screenshots/approvals.jpg) | ![Results from every source](docs/screenshots/search.jpg) |

## Run it on your computer

You need Node.js 22 or newer and Git. On Windows, run these commands inside WSL2 Ubuntu.

```bash
cd backend && npm install && npm run seed     # prints the demo password
cd ../frontend && npm install && npm run build
cd ../backend && npm start                    # open http://localhost:4000
```

To change the screens and see them update at once, run `npm run dev` in both folders and open http://localhost:5173.

## Run it with Docker

```bash
cp .env.example .env      # fill in APP_SECRET and POSTGRES_PASSWORD (letters and numbers only)
docker compose up --build -d
docker compose exec app npm run seed          # optional demo project
```

Without the demo, the first person to sign up creates the first account. After that, sign up is closed unless `ALLOW_SIGNUP=true`.

## Put it online

`render.yaml` describes the whole setup for render.com: push this folder to your own GitHub repository, choose "New Blueprint" on Render, and set `APP_ORIGIN` to the address Render gives you. These are paid plans, because the project files need a disk. Any server with Docker also works; put it behind HTTPS and set `SECURE_COOKIES=true`.

Only invite people you trust. A developer in FlowOS can run commands on the server.

## Send logs from your own app

In Monitoring, press "New log key", then:

```bash
curl -X POST http://localhost:4000/api/ingest/logs \
  -H "Authorization: Bearer YOUR_KEY" -H "Content-Type: application/json" \
  -d '{"level":"error","message":"Payment failed","source":"my-app","stack":"at pay (/app/src/pay.js:10:5)"}'
```

## Where things are

| Folder | What it does |
|---|---|
| `backend/src/server.js` | Starts the server, middleware, WebSockets |
| `backend/src/routes/` | The API addresses |
| `backend/src/services/contextEngine.js` | Links a task to files, commits, pull requests, docs and logs |
| `backend/src/services/search.js` | Universal search |
| `backend/src/services/automation.js` | Suggestions, summaries, investigations, approvals |
| `backend/src/services/terminal.js` | Real shells that survive a refresh |
| `frontend/src/Desktop.jsx` | Windows, task switching, saved workspaces |
| `frontend/src/apps/` | One file per tool |

## Terminal safety

| `TERMINAL_MODE` | Meaning |
|---|---|
| `process` | A normal shell. In production each project runs as its own Linux user. |
| `docker` | Each shell runs in its own container with no network. Needs Docker on the machine that runs the backend. |
| `off` | No terminal. This is the default with Docker and on a real server. |

To turn it on with Docker, set `TERMINAL_MODE=process` in `.env`.

## Not included yet

- `git push`, and creating pull requests from FlowOS. Pull requests are read from GitHub.
- Terminals survive a page refresh, but not a server restart.
- Summaries and suggestions use fixed rules, not an AI model.

## Tests

```bash
cd backend && npm test
```
