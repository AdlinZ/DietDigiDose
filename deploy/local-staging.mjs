// Explicit, disposable rehearsal. Never load a workspace .env or accept a target URL.
import assert from "node:assert/strict";
import { execFileSync, fork } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const host = "127.0.0.1";
const root = fileURLToPath(new URL("../", import.meta.url));
const server = join(root, "server");
const require = createRequire(join(server, "package.json"));
const secret = () => "Local9" + randomBytes(24).toString("hex");
const origins = ["https://web.example.invalid", "https://admin.example.invalid"];

async function listen(listener) {
  listener.listen(0, host);
  await once(listener, "listening");
  return listener.address().port;
}

// Use the real Express middleware. Never honor forwarding headers from a local client.
async function serve() {
  const { createApp } = await import("../server/src/app.ts");
  const app = await createApp();
  function handle(req, res) {
    for (const key of Object.keys(req.headers)) {
      if (key.startsWith("x-forwarded-")) delete req.headers[key];
    }
    app(req, res);
  }
  const tls = https.createServer({ key: readFileSync("key.pem"), cert: readFileSync("cert.pem") }, handle);
  const port = await listen(tls);
  const plain = http.createServer((req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") return handle(req, res);
    if (!req.url.startsWith("/")) return res.writeHead(400).end();
    res.writeHead(308, { location: `https://${host}:${port}${req.url}` });
    res.end();
  });
  process.on("disconnect", () => process.exit());
  process.send({ port, httpPort: await listen(plain) });
}

async function rehearse() {
  assert.equal(process.argv[2], "--local", "Pass --local to run the disposable rehearsal");
  assert.equal(process.argv.length, 3, "This drill does not accept a target");
  const loader = pathToFileURL(require.resolve("tsx")).href;
  const pgBin = process.env.PG_BIN;
  assert.ok(pgBin, "Set PG_BIN to the PostgreSQL 16 bin directory");
  const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  assert.match(sha, /^[0-9a-f]{40}$/);
  // pg reads PG* variables in the controller, including TLS and service files.
  for (const key of Object.keys(process.env)) {
    if (/^PG/i.test(key)) delete process.env[key];
  }
  const dir = mkdtempSync(join(tmpdir(), "ddd-local-"));
  const env = { PATH: process.env.PATH, TEMP: dir, TMP: dir, TMPDIR: dir, LANG: "C" };
  if (process.platform === "win32") env.SystemRoot = process.env.SystemRoot;
  function run(program, args, extra = {}) {
    try {
      return execFileSync(program, args, {
        cwd: dir, env: { ...env, ...extra }, windowsHide: true, timeout: 90000,
        encoding: "utf8", stdio: args.includes("start") ? "ignore" : ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      // Smoke failures and database diagnostics can contain credentials.
      throw new Error(`${program} failed (${error.code || error.status}); stage: ${stage}`);
    }
  }
  const pg = (name, args) => run(join(pgBin, name), args);
  const data = join(dir, "cluster");
  const admin = secret(), migration = secret(), runtime = secret();
  const initial = secret(), rotated = secret();
  const stopDb = () => pg("pg_ctl", ["-D", data, "-w", "stop", "-m", "fast"]);
  let stage = "preflight", running = false;
  try {
    const version = pg("postgres", ["--version"]).trim();
    assert.match(version, /PostgreSQL\) 16\./);
    run(process.env.OPENSSL_BIN || "openssl", ["req", "-x509", "-newkey", "ec",
      "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-days", "1", "-subj", "/CN=127.0.0.1",
      "-addext", "subjectAltName=IP:127.0.0.1", "-keyout", "key.pem", "-out", "cert.pem"]);
    const cert = readFileSync(join(dir, "cert.pem"));
    const socket = http.createServer();
    const port = await listen(socket);
    await new Promise(resolve => socket.close(resolve));
    const url = (role, password, db = "drill") => `postgresql://${role}:${password}@${host}:${port}/${db}`;
    const appEnv = {
      NODE_ENV: "production", DEPLOYMENT_ENV: "staging", DATABASE_DRIVER: "postgresql",
      DATABASE_URL: url("api", runtime), JWT_SECRET: secret(), ADMIN_INITIAL_PASSWORD: initial,
      CORS_ORIGINS: origins.join(","), TRUST_PROXY: "1", REQUIRE_HTTPS: "1",
      ENABLE_DEMO_SEED: "0", MEDIA_LOCAL_ROOT: join(dir, "media"), SERVER_GIT_SHA: sha,
    };
    const query = async (sql, params = [], db = "drill") => {
      const client = new (require("pg").Client)({ connectionString: url("bootstrap", admin, db) });
      await client.connect();
      try { return (await client.query(sql, params)).rows; }
      finally { await client.end(); }
    };
    stage = "initdb";
    writeFileSync(join(dir, "pw"), admin + "\n", { mode: 0o600 });
    pg("initdb", ["-D", data, "-U", "bootstrap", "--pwfile=pw", "--auth=scram-sha-256", "--no-locale", "-E", "UTF8"]);
    rmSync(join(dir, "pw"));
    function startDb() {
      pg("pg_ctl", ["-D", data, "-l", join(dir, "pg.log"), "-o", `-h ${host} -p ${port}`, "-w", "start"]);
      running = true;
    }
    startDb();
    await query(`CREATE ROLE migrator LOGIN PASSWORD '${migration}'; CREATE ROLE api LOGIN PASSWORD '${runtime}'`, [], "postgres");
    await query("CREATE DATABASE drill OWNER migrator", [], "postgres");
    stage = "Drizzle migrations";
    console.error(stage);
    run(process.execPath, ["--import", loader, join(server, "scripts/apply-postgres-schema.ts")],
      { DATABASE_MIGRATION_URL: url("migrator", migration) });
    await query(`REVOKE CREATE ON SCHEMA public FROM PUBLIC;
      GRANT USAGE ON SCHEMA public TO api;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO api;
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO api;
      INSERT INTO recipes(title, status, quality_status) VALUES ('Local rehearsal', 'approved', 'trusted')`);
    assert.equal((await query("SELECT id FROM users")).length, 0);
    await query("INSERT INTO users(username,password_hash,role,must_change_password) VALUES ('admin',$1,'admin',true)",
      [require("bcryptjs").hashSync(initial, 10)]);
    const [rights] = await query(`SELECT rolsuper, rolcreatedb, rolcreaterole,
      has_schema_privilege('api', 'public', 'CREATE') AS ddl,
      has_schema_privilege('api', 'drizzle', 'USAGE') AS migrations
      FROM pg_roles WHERE rolname='api'`);
    assert.deepEqual(rights, { rolsuper: false, rolcreatedb: false, rolcreaterole: false, ddl: false, migrations: false });
    const marker = async () => (await query("SELECT id,hash FROM drizzle.__drizzle_migrations ORDER BY id"));
    const migrations = await marker();
    assert.ok(migrations.length);
    const account = { identifier: "recovery@example.invalid", password: secret() };
    let inventoryId;
    for (const cycle of [1, 2]) {
      if (cycle === 2) {
        stopDb();
        running = false;
        startDb();
        assert.deepEqual(await marker(), migrations);
      }
      stage = "worker " + cycle;
      console.error(stage);
      run(process.execPath, ["--import", loader, join(server, "src/worker.ts"), "--once", "--task=plan-maintenance-dispatch"], appEnv);
      const runs = await query("SELECT id FROM worker_task_runs WHERE status='completed' AND failed_count=0");
      assert.equal(runs.length, cycle);
      stage = "api " + cycle;
      console.error(stage);
      const child = fork(fileURLToPath(import.meta.url), ["--serve"], {
        cwd: dir, env: { ...env, ...appEnv }, execArgv: ["--import", loader],
        windowsHide: true, stdio: ["ignore", "ignore", "ignore", "ipc"],
      });
      try {
        const [address] = await Promise.race([
          once(child, "message", { signal: AbortSignal.timeout(30000) }),
          once(child, "exit").then(() => { throw new Error("API stopped"); }),
        ]);
        const base = `https://${host}:${address.port}`;
        const plain = `http://${host}:${address.httpPort}`;
        const health = "/api/v1/health";
        const redirect = await fetch(plain + health, { redirect: "manual" });
        assert.equal(redirect.status, 308);
        assert.equal(redirect.headers.get("location"), base + health);
        const denied = await fetch(plain + health, { method: "POST", headers: { "x-forwarded-proto": "https" }, redirect: "error" });
        assert.equal(denied.status, 426);
        async function request(path, body, token, status = 200, origin) {
          const headers = { "content-type": "application/json" };
          if (token) headers.authorization = "Bearer " + token;
          if (origin) headers.origin = origin;
          return new Promise((resolve, reject) => {
            const req = https.request(base + "/api/v1/" + path, {
              method: body ? "POST" : "GET", ca: cert, rejectUnauthorized: true, headers, signal: AbortSignal.timeout(20000),
            }, res => {
              let raw = "";
              res.setEncoding("utf8").on("data", part => { raw += part; });
              res.on("end", () => {
                try {
                  assert.equal(res.statusCode, status, path + " HTTP " + res.statusCode);
                  if (origin) assert.equal(res.headers["access-control-allow-origin"], origins.includes(origin) ? origin : undefined);
                  resolve(JSON.parse(raw));
                } catch (error) { reject(error); }
              });
            });
            req.on("error", reject);
            req.end(body ? JSON.stringify(body) : undefined);
          });
        }
        for (const origin of [...origins, "https://unknown.example.invalid"]) {
          assert.equal((await request("health", null, null, 200, origin)).databaseDriver, "postgresql");
        }
        assert.equal((await request("version")).serverGitSha, sha);
        const login = password => ({ identifier: "admin", password });
        if (cycle === 1) {
          const adminLogin = await request("auth/login", login(initial));
          await request("auth/change-password", { currentPassword: initial, newPassword: rotated }, adminLogin.token);
          const user = await request("auth/register", { ...account, username: "Recovery" }, null, 201);
          const item = await request("inventory", { food_name: "Local", category: "其他", quantity: "2个", quantity_value: 2,
            quantity_unit: "piece", expiration_date: "2030-01-01", storage_location: "冷藏" }, user.token, 201);
          inventoryId = item.id;
          assert.ok(inventoryId);
        } else {
          await request("auth/login", login(initial), null, 401);
          assert.ok((await request("auth/login", login(rotated))).token);
          const user = await request("auth/login", account);
          const stock = await request("inventory", null, user.token);
          assert.ok(stock.some(item => item.id === inventoryId && item.quantity_value === 2));
        }
        stage = "smoke " + cycle;
        console.error(stage);
        const smoke = JSON.parse(run(process.execPath, [join(root, "deploy/staging-smoke.mjs")], {
          STAGING_BASE_URL: base, EXPECTED_SERVER_GIT_SHA: sha, NODE_EXTRA_CA_CERTS: join(dir, "cert.pem"),
        }));
        assert.equal(smoke.success, true);
        assert.equal(smoke.serverVersion.serverGitSha, sha);
        console.log(JSON.stringify({ cycle, sha, version, migrations: migrations.length, workers: runs.length,
          apiDDL: rights.ddl, adminRotated: cycle === 2, https: base, redirect: redirect.status, plaintext: denied.status, cors: true, recovered: cycle === 2,
          smoke: smoke.checks.map(c => c.name) }));
      } finally {
        if (child.exitCode === null && child.signalCode === null) {
          const done = once(child, "exit");
          child.kill();
          await done;
        }
      }
    }
  } finally {
    if (running) stopDb();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

if (process.argv[2] === "--serve" && process.send) await serve();
else await rehearse();
