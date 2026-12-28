# ADR-026: Outside Module Screens Are Built on the Server

## Status

Accepted — 2026-12-28.

## Context

The one-command install runs the published container images. A module's
backend can be mounted into the backend container, but its screens are
TypeScript that Vite compiles into the frontend image
(`import.meta.glob` over `src/modules/*/module.ts` and `public.ts`), and the
release is compiled before anyone knows which outside modules a server will
have. The people an outside module is for will not move to the build from
source to get one.

Three things bound the choice: a small server (2 GB of memory, amd64 or
arm64), a module that has to survive an update, and the rule that only a
package which passed the installer's checks may put code in front of users.

Measured on amd64, building the frontend image of this release limited to two
CPUs:

| | |
|---|---|
| `npm ci`, then `vite build` | 24 s, then 8 s |
| Peak memory of the build | about 850 MB of its own; 1.7 GB with file cache |
| With a 1 GB limit and no swap | passes |
| With 768 MB or less | killed |
| Downloaded for the first build | the Node image (about 60 MB) and about 90 MB of packages |

The same build has not been timed on arm64.

## Decision

The server builds the frontend image itself, from the frontend files of the
checked-out release plus the screens of its outside modules.
`scripts/module.sh` does it in one command:

1. `module stage`, in a one-off backend container, runs every check an install
   runs (signature, revision, safety scan, import) and lays out the screens
   without changing a tree.
2. The image is built from a copy of `frontend/`, while the application keeps
   running.
3. Only after a successful build does `module install` or `upgrade` change the
   trees, pinned to the commit that was built.
4. `docker-compose.modules.yml` mounts the module trees into the backend and
   names the locally built frontend image, which Compose never pulls.

An update runs `module.sh rebuild` before any service changes. A module whose
screens no longer build is left out and named; one whose backend the release
refuses is named, and discovery leaves it out at start.

With less than 1 GB of free memory the command refuses before it changes
anything. A server without outside modules builds and downloads nothing.

### Alternatives considered

| Option | Why not |
|---|---|
| Load prebuilt screens at runtime | No memory cost on the server, but the shell and every module would have to share React, the router, the query client and the SDK at runtime (module federation or an import map), which makes the SDK's build output a compatibility promise across releases. Every author would ship built files, which the safety scan cannot read and which can differ from the source beside them. |
| Mount only the backend half | A module without its screens is not the module. |
| Build in CI for each set of modules | Needs a registry and an account per installation. |

## Consequences

Positive:

- A module written for the build from source works unchanged, its public pages
  included.
- What users get is compiled from the source that passed the checks.
- A screen that does not build stops the change while the old image serves.

Negative:

- A change to a module, and each update, takes minutes and about 1 GB of free
  memory. A 2 GB server running the application will usually not have it, and
  is refused.
- The first build downloads the Node image and the npm packages.
- One locally built image per release stays on the server until it is pruned.

## Risks

- The locally built image is in no registry. If it is removed while the stack
  is down, `up` fails until `module.sh rebuild` builds it again.
- A release can break a module's screens. The update leaves that module out
  rather than stopping, so a person can lose screens they use until the
  module's author publishes a version that builds.

## Implementation

- `scripts/module.sh`, `docker-compose.modules.yml`
- `backend/app/cli/module_packaging.py` (`stage_module`)
- `scripts/install.sh` (`update`), `Makefile` (`deploy`)

## References

- `DEPLOYMENT.md`, "Community modules"
- `MODULES_GUIDE.md`, "Install a community module"
