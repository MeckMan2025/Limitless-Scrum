# How team 9082's website and Limitless Scrum are deployed

Both run on the PV Robotics server, from **one** repository:
[team-website-9082](https://github.com/Pleasant-Valley-Robotics/team-website-9082).
Limitless Scrum's code lives in its own repository and is pulled into that one at a
pinned version.

The same file is in both repositories, `DEPLOYMENT.md`; keep them alike when you change one.

## The pieces

| | Team website | Limitless Scrum |
|---|---|---|
| **Code** | [Pleasant-Valley-Robotics/team-website-9082](https://github.com/Pleasant-Valley-Robotics/team-website-9082) | [MeckMan2025/Limitless-Scrum](https://github.com/MeckMan2025/Limitless-Scrum) |
| **Address** | `9082.firstpvrobotics.com/` | `9082.firstpvrobotics.com/scrum/` |
| **What runs** | ASP.NET (C#) site, container `web` | React app + Node back end, container `scrum` |
| **Data** | none | team 9082's PostgreSQL database (schema `scrum`), photos in the `scrum-uploads` volume |

Three files in **team-website-9082** decide everything:

- **`compose.yaml`** defines the two containers. `web` is built from that repository
  itself; `scrum` is built from Limitless-Scrum **at a tag**
  (`build: https://github.com/MeckMan2025/Limitless-Scrum.git#v1.2.0`).
- **`robotics.yml`** tells the server which address goes to which container:
  `/` to the website, `/scrum` to Scrum.
- **The server fills in the rest** at each release: ports and the database login. None of
  that is in the repository.

## How the server picks up changes

Nothing pushes to the server. Every minute it looks at team-website-9082:

- **`main` branch → preview** at `https://dev-9082.firstpvrobotics.com` (mentor password;
  its own database and accounts).
- **Newest `v*` tag → live** at `https://9082.firstpvrobotics.com` (public; Scrum still has
  its own sign-in).

If a new build fails its health check (`/healthz` on each container), the previous version
keeps running.

## Updating the website

1. Change files in team-website-9082 on a branch and open a pull request. `main` is
   protected, so GitHub's build check has to pass.
2. Merge it. About a minute later it is on the **preview**.
3. Make a release on GitHub with a new tag (e.g. `v3.4.0`). About a minute later it is **live**.

## Updating Limitless Scrum

One extra hop, because its code is in another repository, and every release has a
**What's New** entry: the popup the team sees once after each new version.

1. Add the new version's entry at the **top** of Limitless-Scrum's `src/data/changelog.js`
   (version, date, and a few sentences for the team about what they'll notice). Commit it
   to `main` with the changes it describes and push. **Nothing changes on the server yet.**
2. `npm run release` in Limitless-Scrum. It tags the commit `v<version>` from that entry,
   pushes the tag and makes the GitHub release. It refuses if the newest entry is already
   released, so there is no release without a new entry.
3. In team-website-9082, a pull request changing `#v1.2.0` to `#v1.3.0` in `compose.yaml`.
   Its check refuses a Limitless-Scrum tag whose newest What's New entry isn't that version.
4. Merge it (preview), then a release tag in team-website-9082 (live).

The same check runs on every Limitless-Scrum build (`npm run build`, the container the server
builds, GitHub) and on every `v*` tag pushed there (`scripts/check-changelog.mjs`).

Scrum's version (`v1.2.0`) and the website repository's version (`v3.4.0`) are separate
numbers. Every Scrum update is also a website release, even when the website itself didn't
change; the release titles say which, e.g. "v3.3.1: Limitless Scrum v1.2.0".

## Undoing a release

- Live: `sudo robotics-deploy back 9082 live` on the server puts the previous release back.
  This rolls the website **and** Scrum back together.
- The database is **not** rolled back. If a Scrum version changed how data is stored, the
  older code runs against the newer data.

## Seeing what's running

- `sudo robotics-deploy status 9082` on the server: the commit on preview and on live.
- `https://dev-9082.firstpvrobotics.com/_platform/`: what happened at the last release.
- Who changed or deleted what, the last 90 days (every write through the app's API; refused ones
  too): `sudo robotics-team docker 9082 exec live-scrum-1 node server/cli.js audit --table suggestions --since 2d`
  (`--rows` shows what deleted rows held; `--caller`, `--method`, `--json`). Each write is also one
  `audit ...` line in the app's log.
- Scrum accounts (the first account on a fresh database, `node server/cli.js create-user`; resets)
  and running it on a computer:
  [Limitless-Scrum/server/README.md](https://github.com/MeckMan2025/Limitless-Scrum/blob/main/server/README.md).
