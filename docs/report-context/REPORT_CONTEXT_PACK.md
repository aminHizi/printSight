# PrintSight — Engineering Internship Report Context Pack

## Author-provided context

- Project name: <...>
- Company / team / my role: <...>
- Internship duration and dates: <...>
- Supervisor(s): <...>
- Original brief / requirements given to me: <...>
- Methodology and tools actually used (Scrum, Kanban, Jira, etc.): <...>
- Anything else the writer should know: <...>

## Evidence boundary

This report context is based only on the `printSight` repository. The camera/printer-communication component is, according to the author, a separate part of the project. Its source code, algorithms, protocol implementation, deployment, tests, and measurements are **[NOT FOUND IN THIS REPOSITORY]** and were not analysed here. The dashboard refers to that external component as the **PrintGuard edge node**, described in comments as a separate Python service (`backend/routes/printguard.js:4-12`).

## 1. Project overview

PrintSight is a React single-page dashboard backed by an Express/Mongoose API. It lets an authenticated operator register/login, manage a personal fleet of 3D printers, connect Bambu Lab printers through the external edge component, view telemetry/detection information, send commands, inspect activity logs, and store notification preferences. The evidenced problem is centralized monitoring and intervention for printers; the repository is not printer firmware, a camera implementation, or a slicer.

### Feature status

| Feature | Status | Evidence |
|---|---|---|
| Cookie-JWT authentication | IMPLEMENTED | `backend/server.js:60-119`, `middleware/auth.js:4-20` |
| User-scoped fleet and logs | IMPLEMENTED | `server.js:120-250` |
| Generic printer creation | IMPLEMENTED | `server.js:129-158`, `ConnectPrinter.jsx:98-111` |
| Bambu verification/save workflow | IMPLEMENTED; external edge required | `routes/bambu.js:141-258` |
| Edge proxy and command relay | IMPLEMENTED; external edge required | `routes/printguard.js:41-130` |
| MQTT persistence of telemetry/incidents | IMPLEMENTED; broker/edge required | `mqtt/subscriber.js:33-167` |
| Direct browser live-MQTT data | PARTIAL | hook exists; actual broker/edge absent |
| Start/pause/resume/cancel state | IMPLEMENTED; physical command external | `server.js:263-338` |
| Notification preferences | IMPLEMENTED | `server.js:342-384` |
| Profile save/password change | NOT IMPLEMENTED | UI controls have no matching backend API |
| Password reset/help/legal links | NOT IMPLEMENTED | inert anchors in `Login.jsx`/`Footer.jsx` |

### Main user flows

1. **Authenticate — IMPLEMENTED.** Login posts credentials. The API verifies bcrypt password hashes, signs a one-hour JWT, and creates an HTTP-only cookie (`server.js:79-111`).
2. **View fleet — IMPLEMENTED.** `App` polls `/api/printers` and `/api/logs` every five seconds after a local `operator` is found (`App.jsx:85-132`).
3. **Add generic printer — IMPLEMENTED.** The Connect Node page posts a non-Bambu printer to `/api/addPrinter`.
4. **Connect Bambu — IMPLEMENTED, external dependency.** The dashboard validates fields, requests edge connection, polls every 700 ms, and persists the `Printer` only when the edge says `connected`.
5. **Monitor defects — PARTIAL.** `LiveDetection` polls detection data every two seconds and can switch methods 1–3. Detection/camera internals belong to the external component and are not present here.
6. **Control printer — IMPLEMENTED, external physical action.** State is stored in MongoDB and a command is forwarded only if the printer serial matches the edge-attached printer.

### Domain glossary

| Term | Meaning in code |
|---|---|
| User/operator | `User`; email and Mongo `_id`; default role `Standard Operator` |
| Printer | User-owned document, optionally Bambu-linked with `ip`, `serial`, hidden `accessCode` |
| Settings | One document per owner email, holding notification preferences |
| Log | Owner-scoped event/incident with printer name, code, severity, timestamp |
| PrintGuard edge | External component for printer/camera/detection, absent here |
| Telemetry | temperatures, state, progress, job and remaining time |
| Detection | externally supplied defect payload; confirmed events become Logs |

Relationships: `User (1) -> Printer (*)`; `User.email (1) -> Settings (0..1)`; `User.email (1) -> Log (*)`. `Log.printerName` is a string, not a reference.

## 2. Repository metrics and project-management evidence

| Measure | Result |
|---|---:|
| JavaScript lines | 1,372 |
| JSX lines | 3,156 |
| CSS lines | 71 |
| HTML lines | 15 |
| Mongoose models | 4 |
| Dashboard HTTP endpoints | 27: server 14, Bambu router 4, PrintGuard router 9 |
| UI routes | 6 |
| Test files | 0 |

`git log --all` shows 9 commits, all by `Amine <hizi.amin11@gmail.com>`. First commit: `2ac2292`, 2026-08-05; last: `3ebbbf8`, 2026-09-09. Eight commits appear in ISO week 2026-W32 and one in 2026-W37.

| Evidence-derived phase | Commits |
|---|---|
| Authentication, 5–6 Aug | `2ac2292` “authentification working”; `344996a` “login register are good” |
| Printer UI/persistence, 6–8 Aug | `cd7429b`, `81d73c7`, `830072e` |
| Log work, 9 Aug | `ab771ac`, `cd05767`, `88f8877` |
| Later change, 9 Sep | `3ebbbf8`; subject does not establish scope |

This is a proposed evidence-derived phase breakdown, not verified Scrum. Scrum, Kanban, Jira, ceremonies, sprint dates and issue tracking are **[NOT FOUND]**.

Detected tooling: npm, Vite/React, Tailwind/PostCSS, Oxlint, MongoDB Memory Server, Git. Docker, CI, issue templates and IDE configuration are **[NOT FOUND]**.

## 3. Analysis and design

Only an authenticated `Standard Operator` role is evidenced; no role-based access check exists. Visitors may register/login; `/api/logs`, `/api/telemetry`, and `/api/health` are public. PrintGuard is a system actor.

| Use case | Actor | Preconditions | Main flow / errors | Postcondition |
|---|---|---|---|---|
| Authenticate | Visitor | credentials | bcrypt/JWT; 400/401/500 | cookie + user JSON |
| Fleet management | Operator | valid JWT | user-scoped query/create/delete | Printer changed |
| Connect Bambu | Operator + edge | valid JWT and fields | edge check, 202/poll/save; 400/409/502/503 | saved only on edge success |
| Monitor defect | Operator + edge/broker | valid JWT | proxy/poll/MQTT; unavailable edge 503 | current data/error |
| Send command | Operator + edge | owned printer | state update; conditional relay | Printer + Log |
| Logs/settings | Operator | valid JWT | owner filter/upsert | JSON documents |

Non-functional evidence: request bodies are limited to 10 MB; Bambu IP, serial (6–32 alphanumeric), and code (max 32) are checked; CORS uses an explicit allowlist; the edge request timeout defaults to 8 seconds; backend MQTT reconnects every 5 seconds, browser MQTT every 3; no cache; client-side log pagination is 20 items/page; Morgan is imported but not mounted.

```mermaid
flowchart LR
  Operator --> UI[React dashboard]
  UI -->|cookie HTTP| API[Express API]
  API --> DB[(MongoDB)]
  API -->|HTTP| Edge[External PrintGuard edge]
  Edge -->|MQTT| Broker
  Broker --> UI
  Broker --> API
```

```mermaid
classDiagram
class User {email; password; name; role}
class Printer {userId; name; type; serial; accessCode; status; progress}
class Settings {owner; fullName; email; preferences}
class Log {owner; printerName; errorCode; message; severity; timestamp}
User "1" --> "*" Printer : userId
User "1" --> "0..1" Settings : email/owner
User "1" --> "*" Log : email/owner
```

```mermaid
sequenceDiagram
  participant UI as ConnectPrinter
  participant API as Bambu router
  participant E as External edge
  participant DB as MongoDB
  UI->>API: POST /bambu/connect
  API->>E: POST /api/printer/connect
  E-->>API: 202/check state
  API-->>UI: 202 connectionId
  loop every 700 ms
    UI->>API: GET /bambu/connect/:id
    API->>E: GET /api/printer
  end
  E-->>API: state=connected
  API->>DB: finish(): save Printer + Log
  API-->>UI: connected printer
```

```mermaid
sequenceDiagram
  participant UI as PrinterDetail
  participant API as server.js
  participant E as External edge
  participant DB as MongoDB
  UI->>API: POST /printers/:id/command
  API->>DB: find owned Printer
  API->>E: GET /api/printer
  opt matching connected serial
    API->>E: POST /api/control
  end
  API->>DB: save state and Log
  API-->>UI: printer + edge result
```

## 4. Architecture and technologies

**[INFERRED]** the repository uses a layered client/server architecture: React UI, Express route handlers, Mongoose persistence, and external edge/broker integration. Routes call models directly: there is no service or repository layer.

```text
printSight/
  backend/{config,middleware,models,mqtt,routes,scripts}/
  frontend/src/{components,pages,lib,assets}/
  frontend/{vite.config.js,tailwind.config.js}
  package.json
```

| Technology | Role | Declared version |
|---|---|---|
| Express | API | `^4.19.2` |
| Mongoose | MongoDB ODM | `^9.7.4` |
| React / React DOM | UI | `^19.2.7` |
| React Router DOM | SPA routes | `^6.22.3` |
| Vite | frontend tooling | `^8.1.1` |
| Tailwind CSS | styling | `^3.4.1` |
| MQTT | broker clients | `^5.15.2` |
| jsonwebtoken / bcrypt | authentication | `^9.0.3` / `^6.0.0` |
| mongodb-memory-server | local development database | `^11.2.0` |

Node version is **[NOT FOUND: no `engines` field]**. Concrete patterns: Router (`express.Router`); middleware (`authMiddleware`); proxy/adapter (`callEdge`); event-driven observer (MQTT callbacks); model/schema (Mongoose). Technology selection rationale is **[NOT FOUND]**.

| Link | Protocol / default port | Behaviour |
|---|---|---|
| Browser -> API | HTTP, Vite 3000 -> 5000 | `/api` proxy, cookies |
| API -> MongoDB | MongoDB | development port 27018 |
| API -> external edge | HTTP, 8080 | JSON, optional token, 8 s timeout, shaped 503 |
| Browser -> broker | MQTT-over-WebSocket, 9001 | `printguard/*`, reconnect 3 s |
| API -> broker | MQTT TCP, 1883 | reconnect 5 s |

## 5. Database

No SQL DDL/migrations exist. MongoDB schema is managed by Mongoose. The following model structure is **[DERIVED]**.

| Collection/model | Fields, constraints and indexes |
|---|---|
| `User` | `email`: String, required/unique/indexed; `password`, `name`: required String; `role`: default `Standard Operator`; timestamps |
| `Printer` | `userId`: required/indexed String; `name`,`type`: required; serial indexed; `accessCode` has `select:false`; temperatures/progress/spool numeric; `ams` Mixed; timestamps |
| `Log` | owner required/indexed; printerName/message required; errorCode default; severity default `INFO`; timestamp formatted String; timestamps |
| `Settings` | owner required/unique/indexed; fullName/email required; nested Boolean preferences; timestamps |

No `ref`, `populate`, cascade delete, compound index, enum, or explicit fetch configuration exists. Ownership is manually checked using `userId` or email. Deleting a User has no cascade in code. Queries are basic Mongoose find/update/delete methods; no aggregation is present. Log `search` is used as an unescaped regex (`server.js:184-208`).

```mermaid
erDiagram
 USER ||--o{ PRINTER : "_id -> userId (manual)"
 USER ||--o| SETTINGS : "email -> owner (manual)"
 USER ||--o{ LOG : "email -> owner (manual)"
```

## 6. API and implementation

| Method/path | Handler | Input -> output / status |
|---|---|---|
| POST `/api/auth/register` | server | email/name/password -> JSON 201; 400 |
| POST `/api/auth/login`, `/logout` | server | credentials -> cookie/user 200; login 400/401/500 |
| GET `/api/printers` | server | cookie -> printers 200/500 |
| POST `/api/addPrinter` | server | generic printer -> 201/400/500 |
| DELETE `/api/printers/:id` | server | owned ID -> 200/404/500 |
| POST `/api/printers/:id/command` | server | command/value -> printer 200/400/404/500 |
| POST/GET `/api/printers/bambu/connect[/:connectionId]` | Bambu router | connect/poll -> 202/200/400/404/409/502/503 |
| POST `/api/printers/:id/connect`, `/:id/disconnect` | Bambu router | reconnect/disconnect -> JSON |
| GET/POST `/api/logs` | server | filters/public ingest -> 200/201/400/500 |
| GET account; PUT/POST preferences | server | cookie/preferences -> settings |
| POST `/api/telemetry`; GET `/api/health` | server | public telemetry / liveness -> JSON |
| GET `/api/printguard/{config,status,printer,methods,detections,detection,telemetry}` | proxy | authenticated request -> edge/config JSON |
| POST `/api/printguard/{method,control}` | proxy | validated method/action -> edge JSON |

Key modules: `models/*.js` schema layer; `middleware/auth.js` JWT checks; `routes/bambu.js` pending connection `Map` (10-minute expiry, 150-second timeout); `routes/printguard.js` edge proxy; `mqtt/subscriber.js` telemetry/incident persistence; `server.js` application composition and primary endpoint handlers.

Representative excerpt, `backend/middleware/auth.js:4-20`:

```js
const token = req.cookies.token;
if (!token) return res.status(401).json({ success: false, message: 'Not authorized, no token' });
const decoded = jwt.verify(token, process.env.JWT_SECRET);
const user = await User.findById(decoded.id).select('-password');
if (!user) return res.status(401).json({ success: false, message: 'User no longer exists' });
req.user = user;
next();
```

Core MQTT pipeline: parse JSON -> require serial -> throttle telemetry by `TELEMETRY_WRITE_MS` (5,000 ms default) -> map/round fields -> update printers. For detection, only `stage === 'confirmed' && is_defect` opens/logs an incident; later non-confirmed data clears it (`mqtt/subscriber.js:56-94`).

Best report listings: JWT protection (`auth.js:4-20`); CORS (`server.js:32-46`); edge timeout (`printguard.js:41-80`); Bambu validation (`bambu.js:30-45`); verify-before-save (`bambu.js:103-139`); command relay (`server.js:277-335`); MQTT throttle and deduplication (`subscriber.js:56-94`); client MQTT subscriptions (`useEdgeMqtt.js:35-76`).

## 7. UI

| Route | Purpose / actions | Backend |
|---|---|---|
| `/login` | login/register; Reset key inert | auth endpoints |
| `/` | fleet cards, search, start/dismiss, summary | parent polls printers/logs; command post |
| `/connect` | generic/Bambu form, code visibility, file selection | Bambu flow or addPrinter |
| `/printer/:id` | telemetry/control/delete/Bambu panel; mock G-code console | config, command/delete/reconnect |
| `/errors` | filters/search/expand/client pagination/CSV export | GET logs; client CSV |
| `/settings` | preference/account/password visual controls | GET account, PUT preferences only |

Tailwind configuration defines light primary `#2563EB`, background `#F8FAFC`, error `#DC2626`; class-driven dark theme; Inter/Geist Sans/Outfit/Geist Mono fonts; sidebar 240 px and topbar 72 px (`tailwind.config.js:7-49`). Responsive `md:`/`lg:` classes are used. Navigation connects Dashboard, Activity Logs, Settings, Connect Node; unknown UI routes redirect to `/`.

Screenshot checklist (not captured): login; dashboard with data; Bambu connection-in-progress; printer detail with telemetry/detection; expanded error log; settings in light/dark mode. Capture only with safe demo data and operating external components.

## 8. External components and contracts

### External camera/printer component — [NOT FOUND IN THIS REPOSITORY]

The author confirms that camera communication is another project/component. The only local evidence is the dashboard integration contract:

| External endpoint | Dashboard usage |
|---|---|
| GET `/api/status`, `/api/printer`, `/api/methods`, `/api/detections`, `/api/detection`, `/api/telemetry` | proxied as `/api/printguard/*` |
| POST `/api/method` | `{method: 1|2|3}` |
| POST `/api/control` | action and reason |
| POST `/api/printer/connect` | `{ip, serial, access_code}` |
| POST `/api/printer/disconnect` | no body |
| `/video_feed`, `/video_feed/1..3` | direct browser video URLs |

The external component's camera driver, image pipeline, detection models, detection thresholds, codecs, temporary files, cleanup, authentication and error implementation are **[NOT FOUND]** here.

### MQTT integration — IMPLEMENTED locally

The backend subscribes to `printguard/telemetry`, `printguard/detection`, `printguard/event` through default `mqtt://localhost:1883`. The browser expects WebSocket MQTT at `ws://<page-host>:9001`. Invalid JSON is ignored and per-message errors are caught. Evidenced fields: telemetry `serial,nozzle_temp,nozzle_target,bed_temp,bed_target,progress,task_name,remaining_min,state`; detection `serial,stage,is_defect,defect,method_name,accuracy_pct,box_count,severity`; event `serial,event,reconnect,reason,automatic,sent,detail`.

## 9. Testing, robustness and security

No test/spec file and no `test` npm script exists: test count **0**, coverage **[NOT FOUND]**. All API, models, MQTT, hooks and UI are untested automatically.

Executed check: `npm.cmd run lint --prefix frontend` exited 0. Oxlint reports two warnings: unused `strokeDashoffset` in `Dashboard.jsx:28:9`, and unused `user` parameter in `TopNavBar.jsx:8:3`. An initial `npm run` was blocked by PowerShell's `npm.ps1` execution policy. No build was run because this task allowed creation only under `docs/report-context/`, while a Vite build emits an output directory. Performance is **NOT MEASURED**.

| Condition | Response |
|---|---|
| absent/invalid JWT | 401 JSON |
| missing auth fields | 400 |
| invalid credentials | 401 |
| invalid Bambu parameters | 400 with errors |
| edge busy / unauthorized / unavailable | 409 / 502 / 503 |
| absent or unowned printer | 404 |
| invalid command/method/action | 400 |
| database/handler error | typically 500, often exposes error text |

Strengths: bcrypt (10 rounds), HTTP-only Strict cookie, explicit CORS origins, hidden `accessCode` field, field validation, ownership checks, edge timeout. Gaps: no email/password-strength/rate limits; no JWT-secret startup check; token redundantly stored in `localStorage`; public log/telemetry writes; unescaped regex search/no server-side pagination; raw error exposure; no CSRF mechanism beyond SameSite; no numeric/state bounds; plaintext Bambu access code; no role enforcement; no tests.

Proposed, not executed: auth lifecycle; cross-user deletion; malformed Bambu data; edge timeout; connection success/failure/expiry; MQTT confirmed/cleared incident; CORS rejection; ingest misuse; regex edge cases.

## 10. Challenges supported by code

| Symptom/cause | Solution | Evidence |
|---|---|---|
| Browser cannot use MQTT TCP 1883 | broker WebSocket expectation, port 9001 | `useEdgeMqtt.js:7-15` |
| External edge may be unavailable | 8-second abort, shaped 503 | `printguard.js:41-80` |
| Bad credentials could create false connection | only save after edge connected | `bambu.js:9-16,189-205` |
| Poll overlap can double-save | remove pending attempt before await | `bambu.js:103-107` |
| High telemetry write frequency | five-second per-serial throttle | `subscriber.js:56-60` |
| Log per frame | `openIncident` deduplication | `subscriber.js:78-94` |
| Sending command to wrong printer | serial match before edge relay | `server.js:280-290` |
| Vite port variation | supports 3000 and 5173 origins | `server.js:29-43` |

No TODO/FIXME/HACK markers were found by text scan.

## 11. Limits and future work (proposed MoSCoW)

| Priority | Limitation | Improvement |
|---|---|---|
| Must | public ingest endpoints | authenticated edge credential, schema validation, rate limit |
| Must | plaintext access codes | encryption/secrets management |
| Must | no tests/CI | tests and CI pipeline |
| Must | profile/password UI not wired | authenticated update/password-change endpoints |
| Should | unbounded log query | database pagination, escaped regex/text index |
| Should | role stored but unused | RBAC policy/middleware |
| Should | external component not versioned here | versioned OpenAPI/MQTT contracts |
| Could | localStorage token redundancy | consistent cookie-only design |
| Could | email/name ownership strings | immutable references/migration |
| Could | mock/inert UI elements | implement, label, or remove |

## 12. Configuration, storage and commands

No `.env` file is present. Referenced variables: `PORT` (5000); `MONGODB_URI`; `JWT_SECRET`; `CORS_ORIGINS`; `MQTT_URL` (default `mqtt://localhost:1883`, `off` disables subscriber); `MQTT_BASE_TOPIC`; `MQTT_WS_URL`; `TELEMETRY_WRITE_MS` (5000); `PRINTGUARD_URL`/`PRINTGUARD_PUBLIC_URL` (8080 default); `PRINTGUARD_TOKEN` (**<REDACTED>**); `PRINTGUARD_TIMEOUT_MS` (8000); `MONGO_DEV_PORT` (27018); `NODE_ENV`.

Verified: `npm.cmd run lint --prefix frontend`. Declared but not executed: root `npm run dev`; backend `npm run dev`; frontend `npm run dev` on 3000. Development Mongo persists in `backend/.mongo-data` (`scripts/dev-server.js:20-46`). There is no backend file-upload/storage implementation; file selection UI does not demonstrate persistence.

Full dependencies and versions are declared in root, backend and frontend `package.json`; lockfiles exist but are not reproduced. Package manifests are the canonical source.

## 13. Remaining questions

- [ ] Replace author-context placeholders; provide company, requirements, roles, dates, supervisors.
- [ ] Provide the external camera/printer component source/version and its actual architecture, protocols, algorithms, dataset and metrics.
- [ ] Explain technology choices and team workflow.
- [ ] Confirm authorship of commits and scope of internship work.
- [ ] Provide acceptance criteria, deployment topology, secrets strategy and backups.
- [ ] Provide real test/performance results and screenshots.
- [ ] Provide bibliography, organization presentation, competitor analysis and acknowledgements.
- [ ] Confirm intended behaviour of role and notification preferences.
- [ ] Confirm whether public telemetry/log ingest is intentional or a temporary development design.

## Inconsistencies found

1. `frontend/README.md` is the generic Vite template, not PrintSight documentation.
2. `server.js` says some endpoints were never implemented, but code following the comment implements them; the comment is outdated.
3. Frontend writes a token to `localStorage`; backend auth only reads the cookie.
4. Frontend SSE telemetry is commented out and no matching SSE endpoint exists; polling/MQTT are used.
5. Settings displays account/password save controls but only preference persistence exists.
6. Connect Node exposes a file chooser but no upload storage flow exists.
7. UI contains mock G-code console/notification data and inert reset/help/legal links.
