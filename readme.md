# Shopping list: initial application plan

This repository contains the initial application foundation and product plan
for a phone-first shared shopping list, delivered as an Astro web app on
Cloudflare, in Romanian (RO) and English (EN).

## Development

- `npm install` installs dependencies.
- `npm run dev` starts the local development server.
- `npm run build` creates a Cloudflare Worker build.
- `npm run preview` previews the build locally.
- `npm run deploy` builds and deploys the Worker.
- `npm test` runs the password and shopping-list operation tests.

To add products by voice, create or select a list, open **Manage items**, and
start recording. Say products separated by “and” (or “și” in Romanian), for
example “two kg apples and one liter milk”. Stop recording, review or edit the
recognized text, and choose **Add recognized products**. Quantities default to
one; commas and new lines also separate products. In a browser, speech
recognition requires a supported browser, microphone permission, and HTTPS
(or localhost). On Android, the app requests microphone permission and uses
an installed Android speech recognition service. Recognition may require an
internet connection. If recognition is unavailable, you can type or use
keyboard dictation in the recognized-products box. The recognition service may
receive the recording.

## Android app

The Android app is a Capacitor shell that loads the deployed web app. Install
Node.js 22 or newer, JDK 21, Android Studio and Android SDK 36. From `mobile/`,
run:

```sh
npm ci
export SHOPPING_LIST_APP_URL=https://your-deployed-host.example
npm run sync
npm run open:android
```

Replace the example with the actual HTTPS origin of your Cloudflare Worker or
custom domain (no path, credentials, query or fragment). The URL is embedded
when syncing; rerun `npm run sync` with the correct URL before every Android
Studio or Gradle build, including after changing environments. Deploy web
changes as well as installing a newly built APK when updating voice features.
Never use a placeholder URL for a release. To build a debug APK from the
command line, run `cd android && ./gradlew assembleDebug` after syncing. The app
needs an internet connection. Links to other hosts open outside the app;
cleartext traffic and mixed content are not enabled. Keep release signing keys
and passwords outside the repository.

## Deploy to Cloudflare

The app runs as a Cloudflare Worker, not a static Pages site. The account must
support Workers, D1, Durable Objects, KV and Images. The Worker is named
`shopping-list`; make sure that name does not belong to another app.

### GitHub Actions setup

1. In the intended Cloudflare account, create a D1 database named
   `shopping-list` (or use the existing intended database) and record its ID.
   For example, with Node.js 22.23.4 or newer, run `npm ci`,
   `npx cf auth login`, then `npx cf d1 create --name shopping-list`.
2. Create an account-scoped Cloudflare API token for deployment. Give it
   Workers Scripts Edit, D1 Edit and Workers KV Storage Edit permissions,
   scoped to the intended account; add Account Settings Read if needed for
   account discovery. The Worker deploy provisions the required KV namespace
   and Durable Object, and the Astro adapter adds the Images binding. Cloudflare
   may require additional permissions if account-specific resources or routes
   are configured.
3. In the GitHub repository, open **Settings → Secrets and variables →
   Actions**. Add these repository **secrets**:

   - `CLOUDFLARE_API_TOKEN`: the Cloudflare API token.
   - `ADMIN_SETUP_TOKEN`: a random value of at least 32 characters, used to
     create the first administrator.
   - `PASSWORD_PEPPER`: a different random value of at least 32 characters.

   Add these repository **variables** on the Variables tab:

   - `CLOUDFLARE_ACCOUNT_ID`: the intended Cloudflare account ID.
   - `CLOUDFLARE_D1_DATABASE_ID`: the ID of the `shopping-list` D1 database
     in that account.

   Never commit or share the secrets. Retain the pepper securely and keep it
   unchanged: changing or losing it makes existing password hashes
   unverifiable. The workflow sends the GitHub secret values to Cloudflare on
   every deployment, so keep GitHub and Cloudflare values in sync.
4. Merge the workflow into `master`. Pull requests run tests and build without
   deployment credentials. Pushes to `master` run tests and build, then
   serialize production deployments, verify the database, apply pending D1
   migrations and deploy the Worker with both application secrets. The workflow
   can also be started manually from the Actions tab on `master`. Protect
   `master` and restrict who can update repository secrets and run deployments.
   If Cloudflare returns an authentication error, replace the GitHub
   `CLOUDFLARE_API_TOKEN` secret with a valid, active API token (not a token ID
   or global API key) for the intended account and check its permissions and
   account restrictions. Check that both IDs above refer to that account, then
   rerun the deployment. Do not use interactive `cf auth login` in Actions.
5. After a successful deployment, visit the HTTPS Worker URL and complete the
   one-time administrator setup using `ADMIN_SETUP_TOKEN`. Configure a custom
   domain in Cloudflare if desired. Review migrations for compatibility and
   back up data before deploying: a failed Worker deployment does not undo
   already applied D1 migrations.

For manual deployment, run `npx cf d1 migrations apply <database-id> --dir
migrations` first. Supply both secrets in an ignored JSON or dotenv file with
`npm run deploy -- --secrets-file <path>` on the first deploy. Existing Worker
secrets are retained on later deployments without a secrets file. Remove any
temporary file after use.

## Accounts and first-time setup

The app stores accounts in the configured Cloudflare D1 database. Create a D1
database named `shopping-list`, bind it as `DB`, and apply all migrations
in `migrations/` before running or deploying the app. Apply D1
migrations with `cf d1 migrations apply <database-id> --dir migrations` (add
`--local` for a local D1 database). Set the
`ADMIN_SETUP_TOKEN` Worker secret to a randomly generated value of at least 32
characters; for local development, put it in the ignored `.dev.vars` file.
Set `PASSWORD_PEPPER` to a separate random secret of at least 32 characters.
Keep the pepper stable so stored password hashes remain verifiable; never
commit either secret.
The first visit displays administrator setup only while the database has no
administrator. After setup, administrators can create primary user accounts,
and primary users can create sub-user accounts. All users sign in with their
username and password.

Passwords are stored as salted PBKDF2-SHA-256 hashes and are never stored as
MD5. The first administrator chooses their username and password during
one-time setup. Administrators can create and disable primary accounts;
primary users can create and disable their own sub-user accounts. Disabling
an account invalidates its sessions. Administrators can update their own
username and password. New hashes use 100,000 iterations, the Cloudflare
Workers PBKDF2 limit. Existing unpeppered PBKDF2 hashes within this limit are
upgraded to peppered hashes after a successful sign-in. Hashes with higher
iteration counts cannot be verified on Workers and require credential reset
or migration in an environment that supports their iteration count. Invitations
and credential recovery are not configured; securely communicate initial
credentials to new users.

Primary users and their sub-users share household lists. They can create,
rename and delete lists; add, edit, check, remove and reorder products; and
filter bought products locally. List contents are stored in Durable Objects;
the D1 database holds the household list directory. Conflicting edits are
rejected and can be retried after the list refreshes. Open lists refresh
automatically every five seconds and when the app returns online or becomes
visible. Offline synchronization is not yet implemented.

Use the dedicated item-management screen to add, edit or remove products from
the selected list. Changes to item fields are saved when you leave a field.
Use the handle at the start of a row to drag an item, or its up and down arrow
keys to reorder it.

Open a selected list's shopping mode for a compact checklist showing product
names and quantities. The unbought-only filter is local to that view; use
“Back to list” to return to list management.

## Scope and assumptions

- An administrator creates primary user accounts; there is no public signup
  in the initial release.
- A primary user creates and manages sub-user accounts. As a starting policy,
  a primary user and their sub-users form a household and can access all of its
  lists. A user or sub-user can create a list. Cross-household sharing and
  per-list permissions are out of scope.
- List members can add, edit and remove products, set their quantities and
  bought status, and reorder them. A local filter shows all products or only
  unbought products without changing what other members see.
- All list changes, including quantity and order, appear for connected members
  without a refresh. The initial release includes offline browsing and editing
  and push notifications.
- The initial release includes an iOS app and app-store release as well as the
  Android wrapper.
- The default language is Romanian (RO); English (EN) is also supported. Units
  are optional free text.
- The MVP includes list renaming and deletion, and account deletion is a
  soft-delete. Audit events are not recorded. No additional data-retention
  policy is required.

## User experience

1. The admin creates a primary account and sends an email invitation for
   activation. The primary user signs in and creates sub-users with their own
   credentials. Administrators manage credential recovery.
2. A member opens the list overview, creates or selects a list, and adds a
   product with a name, positive quantity and optional unit. Duplicate names are
   allowed as separate items.
3. Members update quantities, check or uncheck bought items, delete products,
   and reorder items with a touch-friendly drag handle.
4. A member can switch to “unbought only”. Live updates continue in either view;
   items that become bought disappear from the filtered view immediately.
5. Show saving, disconnected, reconnecting and error states. Do not silently
   discard edits; explain conflicts and allow a user to retry.

Design for narrow screens first: large touch targets, readable contrast, safe
areas, keyboard-friendly forms and screen-reader labels. Keep add/check actions
easy to reach while walking through a store. Test on mobile browsers and within
the native wrapper, with desktop layouts as a secondary concern.

## Proposed architecture

- **Web:** Astro with the Cloudflare adapter and server-rendered authenticated
  routes on Cloudflare Workers. Use a small interactive client island for the
  list, drag-and-drop and live connection rather than making every page an SPA.
- **Accounts and directory:** Cloudflare D1 stores account identities,
  household relationships and a list directory. Use migrations, indexes and
  foreign keys; keep the directory a discoverability index, not the authority
  for list content or access.
- **List state and real time:** one Cloudflare Durable Object per list owns its
  membership, ordered items and monotonically increasing revision in durable
  storage. It serializes mutations and sends committed changes to authorized
  clients over WebSockets. The Astro/Worker API authenticates requests and
  routes them to the appropriate object; do not expose object IDs as authority.
- **Mobile:** follow the [sport-mentoring-app mobile wrapper](https://github.com/paulstan1984/sport-mentoring-app/tree/2faba204d10075e31e2d66f10f452389a2f938ac/mobile):
  Capacitor Android and iOS shells loading the hosted web app. Use HTTPS-only
  production navigation, restrict allowed origins and external links, and
  protect native signing credentials. Confirm store and platform requirements
  before release. Include push notifications in the initial release.

### Access and security

Each account has an individual identity and session. The admin can create and
disable primary accounts; primary users can create and disable their own
sub-users. Sub-users cannot administer accounts. Check authentication and
household/list membership on the server for every read, mutation and WebSocket
upgrade; never trust client-supplied roles or household IDs. Membership changes
must reach each affected list's Durable Object before removal is reported as
complete, and the object closes revoked members' sockets. Account disabling
must also invalidate sessions and close their existing sockets; define and test
failure/retry handling for partial household-wide revocation before release.

Use an established authentication library compatible with Workers, secure
HttpOnly/Secure/SameSite cookies, CSRF protection for cookie-authenticated
mutations, origin checks on WebSocket upgrades, rate limits and validated
inputs. Use a secure password setup/reset flow, never transmit initial
passwords in logs, and store secrets in Cloudflare's secret management. Apply
least privilege and avoid logging list contents or credentials. Account
deletion sets a deleted status and retains the account record; deleted
accounts cannot sign in and their active sessions are invalidated.

### Data and synchronization

Suggested entities:

| Entity | Important fields and relationships |
| --- | --- |
| Account | ID, role, status, deleted timestamp, locale; sub-user belongs to one primary account |
| Household | ID, primary owner; membership connects authorized accounts |
| List directory | list ID, household ID, name and creation metadata |
| List object | list ID, authorized members, name, revision, ordered items |
| Item | ID, name, quantity, optional unit, bought flag, position |

Create a list object with its initial membership before publishing it in the
directory; make creation and cleanup retryable if either step fails. Household
membership changes must be propagated to all household list objects, with
progress and retries tracked so partially completed changes are visible.
Treat the list object as authoritative if the directory and list disagree.

On opening a list, subscribe and obtain a consistent snapshot with its revision.
Each successful mutation is validated, applied and persisted with the next
revision before broadcasting an event containing that revision and the change.
Use client-generated operation IDs to deduplicate retries. Apply item edits
against an expected revision; reject stale writes with the current snapshot so
the client can reconcile or ask the user to retry. Reorders submit the intended
order against a revision, including when a filter is active; stale reorders
must be retried rather than silently overwriting concurrent changes.

When offline, allow browsing and editing; synchronize pending changes when
connectivity returns. Reconcile concurrent changes rather than silently
overwriting them. Push notifications announce relevant list changes without
exposing product names in notification previews.

On reconnect, missing or out-of-order events, or uncertain delivery, fetch a
fresh authoritative snapshot and resume from its revision. Acknowledgements
and broadcasts can arrive in either order; clients deduplicate by revision and
operation ID. This is near-real-time while connected, not a guarantee of
delivery during network outages. Make latency and reconnection behavior
observable without recording product names.

## Localization

Provide complete RO and EN translations for navigation, forms, errors, empty
states and accessibility labels. Store the chosen locale on the account,
provide a language switcher, and use locale-aware number formatting and input
parsing for quantities. Product names and units are user-entered and are not
automatically translated. Romanian is the default language. Units are entered
as free text and are not restricted to a localized list.

## Delivery milestones

1. **Foundation:** scaffold Astro/Cloudflare, separate development and
   production environments, migrations, deployment pipeline, localization,
   responsive shell and accessibility baseline.
2. **Identity and households:** admin provisioning, activation/sign-in,
   primary/sub-user management, session lifecycle and authorization tests.
3. **Lists:** list creation and directory, item CRUD, quantities, bought
   filtering and accessible ordering; persist through the list object.
4. **Collaboration:** WebSocket updates, revisions, conflict handling,
   reconnect/resnapshot, membership revocation and operational monitoring.
5. **Mobile and release:** Capacitor Android and iOS shells, device and network
   testing, app-store releases, release signing, backup/restore rehearsal and
   staged deployment.

## Acceptance and verification

- Admin-created users can sign in; only a primary user can manage their own
  sub-users. Other households and disabled accounts cannot read or modify lists.
- Both primary users and sub-users can create lists and perform all item
  operations; order persists after reload, and the unbought filter is local.
- Two authorized devices observe additions, removals, quantity, bought and order
  changes without refresh. Concurrent edits do not silently overwrite each
  other; reconnecting after missed events restores the authoritative state.
- Revoking access closes active connections and prevents later reads and writes,
  including after retries or partial failures.
- RO and EN cover all user-facing states, with RO as the default. Dragging works
  on touch and desktop at phone sizes.
- Lists can be renamed and deleted. Account deletion marks the account deleted
  without removing its record; deleted accounts cannot sign in and active
  sessions are invalidated. No audit events are recorded.
- Members can browse and edit while offline and synchronize safely on
  reconnect. Push notifications and both iOS and Android app-store releases are
  supported.
- Add unit tests for validation, permissions, ordering and translations;
  integration tests for persistence, concurrency, reconnect and revocation;
  and end-to-end tests across two browser sessions. Exercise real mobile devices
  and the Android wrapper, including poor connectivity and session expiry.

## Confirmed decisions and remaining clarification

- Every sub-user can access every list in their household; there is no
  cross-household sharing or per-list permission model.
- Use email invitations for account activation and administrator-managed
  credential recovery.
- Offline browsing/editing, push notifications, iOS and app-store releases are
  in the initial release.
- Romanian is the default language.
- Units are optional free text.
- List renaming/deletion are required. Account deletion is a soft-delete that
  retains the account record and prevents further sign-in; active sessions are
  invalidated.
- No audit events are recorded. Audit access and a separate data-retention
  policy are out of scope.