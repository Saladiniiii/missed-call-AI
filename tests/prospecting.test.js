const assert = require("node:assert/strict");
const test = require("node:test");
const bcrypt = require("bcryptjs");

process.env.NODE_ENV = "test";
process.env.ADMIN_USERNAME = "prospecting_test_admin";
process.env.ADMIN_PASSWORD_HASH = bcrypt.hashSync("prospecting_test_password", 4);
process.env.SESSION_SECRET = process.env.SESSION_SECRET || "prospecting_test_secret";

const TEST_SOURCE_PREFIX = "prospecting_test";
const TEST_SOURCE = `${TEST_SOURCE_PREFIX}_${Date.now()}`;
const twilioCalls = [];
const prospectAiCalls = {
  score: [],
  drafts: [],
  classify: [],
};

let scoreHandler = defaultScoreHandler;
let draftHandler = defaultDraftHandler;
let classifyHandler = defaultClassifyHandler;

const PROSPECT_STATUSES = [
  "Not Contacted",
  "Draft Ready",
  "Contacted",
  "Follow Up Needed",
  "Interested",
  "Demo Scheduled",
  "Pilot Active",
  "Pilot Complete",
  "Not Interested",
];

const REPLY_CATEGORIES = [
  "Interested",
  "Wants More Info",
  "Needs Demo",
  "Follow Up Later",
  "Not Interested",
];

require.cache[require.resolve("../twilioClient")] = {
  exports: async (to, body) => {
    twilioCalls.push({ to, body });
    return { sid: "SM_PROSPECTING_TEST" };
  },
};

require.cache[require.resolve("../aiClient")] = {
  exports: async () => {
    throw new Error("SMS AI client should not be used by prospecting tests");
  },
};

require.cache[require.resolve("../prospectAiClient")] = {
  exports: {
    PROSPECT_STATUSES,
    REPLY_CATEGORIES,
    scoreProspect: async (prospect) => {
      prospectAiCalls.score.push(prospect);
      return scoreHandler(prospect);
    },
    generateOutreachDrafts: async (prospect) => {
      prospectAiCalls.drafts.push(prospect);
      return draftHandler(prospect);
    },
    classifyReply: async (input) => {
      prospectAiCalls.classify.push(input);
      return classifyHandler(input);
    },
  },
};

const app = require("../index");
const pool = require("../db");

let server;
let baseUrl;
let sessionCookie;

async function defaultScoreHandler() {
  return {
    score: 87,
    reasoning: "Strong fit because the saved notes mention missed emergency calls.",
    recommended_action: "Ask for a quick demo.",
  };
}

async function defaultDraftHandler(prospect) {
  return {
    email: {
      subject: "Quick missed-call demo",
      body: `Hi ${prospect.contact_name || "there"}, I saw ${prospect.company_name} handles urgent service calls. Missed Call AI helps recover missed calls with quick SMS follow-up. Would a quick demo be useful?`,
    },
    facebook_nextdoor: `${prospect.company_name} can recover missed calls with quick SMS follow-up. Open to a quick demo?`,
    follow_up: {
      subject: "Following up",
      body: `Hi ${prospect.contact_name || "there"}, checking whether missed-call recovery would be worth a quick demo for ${prospect.company_name}.`,
    },
  };
}

async function defaultClassifyHandler() {
  return {
    category: "Needs Demo",
    suggested_response: "Happy to show you. Would tomorrow afternoon work for a quick demo?",
  };
}

function resetMocks() {
  twilioCalls.length = 0;
  prospectAiCalls.score.length = 0;
  prospectAiCalls.drafts.length = 0;
  prospectAiCalls.classify.length = 0;
  scoreHandler = defaultScoreHandler;
  draftHandler = defaultDraftHandler;
  classifyHandler = defaultClassifyHandler;
}

async function login() {
  const response = await fetch(`${baseUrl}/login`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      username: process.env.ADMIN_USERNAME,
      password: "prospecting_test_password",
    }),
  });

  assert.equal(response.status, 302);
  sessionCookie = response.headers.get("set-cookie").split(";")[0];
}

async function api(path, { method = "GET", body } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Cookie: sessionCookie,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));

  return { response, payload };
}

async function previewImport(csvText, overrides = {}) {
  return api("/api/prospects/import/preview", {
    method: "POST",
    body: {
      source_type: "CSV",
      source_label: `${TEST_SOURCE}_import`,
      csv_text: csvText,
      ...overrides,
    },
  });
}

async function commitImport(rows, overrides = {}) {
  return api("/api/prospects/import/commit", {
    method: "POST",
    body: {
      source_type: "CSV",
      source_label: `${TEST_SOURCE}_import`,
      rows,
      ...overrides,
    },
  });
}

async function createProspect(overrides = {}) {
  const payload = {
    company_name: `Prospecting Test ${Date.now()} ${Math.random()}`,
    contact_name: "Test Owner",
    title: "Owner",
    email: "owner@example.com",
    phone: "+15550109999",
    website: "https://example.com",
    source_url: null,
    industry: "Plumbing",
    location: "Orlando, FL",
    source: TEST_SOURCE,
    pain_points: "Missed emergency calls after hours",
    notes: "Small team that gets phone leads.",
    status: "Not Contacted",
    ...overrides,
  };

  const { response, payload: result } = await api("/api/prospects", {
    method: "POST",
    body: payload,
  });

  assert.equal(response.status, 201);
  assert.ok(result.prospect.id);
  return result.prospect;
}

async function createConversationLeadFixture() {
  const phone = `+1555${String(Date.now()).slice(-7)}${String(Math.floor(Math.random() * 100)).padStart(2, "0")}`;
  const [customerResult] = await pool.query(
    "INSERT INTO customers (business_id, phone) VALUES (?, ?)",
    [null, phone]
  );
  const [conversationResult] = await pool.query(
    "INSERT INTO conversations (customer_id, status) VALUES (?, 'active')",
    [customerResult.insertId]
  );
  const [messageResult] = await pool.query(
    "INSERT INTO messages (conversation_id, sender, message) VALUES (?, 'customer', 'Delete test message')",
    [conversationResult.insertId]
  );
  const [leadResult] = await pool.query(
    "INSERT INTO leads (customer_id, conversation_id, phone, service_needed, status) VALUES (?, ?, ?, 'Delete test service', 'New')",
    [customerResult.insertId, conversationResult.insertId, phone]
  );

  return {
    customerId: customerResult.insertId,
    conversationId: conversationResult.insertId,
    messageId: messageResult.insertId,
    leadId: leadResult.insertId,
    phone,
  };
}

async function getProspectDetail(prospectId) {
  const { response, payload } = await api(`/api/prospects/${prospectId}`);
  assert.equal(response.status, 200);
  return payload;
}

async function dashboardMetrics() {
  const { response, payload } = await api("/api/prospects/dashboard");
  assert.equal(response.status, 200);
  return payload.metrics;
}

function metricDelta(after, before, key) {
  return Number(after[key] || 0) - Number(before[key] || 0);
}

async function ensureColumn(tableName, columnName, columnDefinition) {
  const [[column]] = await pool.query(
    `
    SELECT COUNT(*) AS column_count
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = ?
    AND COLUMN_NAME = ?
    `,
    [tableName, columnName]
  );

  if (Number(column.column_count) === 0) {
    await pool.query(`ALTER TABLE ${tableName} ADD COLUMN ${columnDefinition}`);
  }
}

async function ensureProspectingSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS prospects (
      id INT NOT NULL AUTO_INCREMENT,
      business_id INT DEFAULT NULL,
      company_name VARCHAR(255) NOT NULL,
      contact_name VARCHAR(255) DEFAULT NULL,
      title VARCHAR(255) DEFAULT NULL,
      email VARCHAR(255) DEFAULT NULL,
      phone VARCHAR(25) DEFAULT NULL,
      website VARCHAR(255) DEFAULT NULL,
      source_url VARCHAR(500) DEFAULT NULL,
      industry VARCHAR(255) DEFAULT NULL,
      location VARCHAR(255) DEFAULT NULL,
      source VARCHAR(255) DEFAULT NULL,
      pain_points TEXT,
      notes TEXT,
      status VARCHAR(50) DEFAULT 'Not Contacted',
      fit_score INT DEFAULT NULL,
      score_reasoning TEXT,
      recommended_action TEXT,
      outreach_drafts JSON DEFAULT NULL,
      created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY status (status),
      KEY fit_score (fit_score)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await ensureColumn("prospects", "fit_score", "fit_score INT DEFAULT NULL");
  await ensureColumn("prospects", "score_reasoning", "score_reasoning TEXT");
  await ensureColumn("prospects", "recommended_action", "recommended_action TEXT");
  await ensureColumn("prospects", "outreach_drafts", "outreach_drafts JSON DEFAULT NULL");
  await ensureColumn("prospects", "source_url", "source_url VARCHAR(500) DEFAULT NULL");

  await pool.query(`
    CREATE TABLE IF NOT EXISTS outreach_activity (
      id INT NOT NULL AUTO_INCREMENT,
      prospect_id INT NOT NULL,
      activity_type VARCHAR(50) NOT NULL,
      direction VARCHAR(20) DEFAULT NULL,
      summary TEXT,
      body TEXT,
      metadata JSON DEFAULT NULL,
      created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY prospect_id (prospect_id),
      KEY activity_type (activity_type),
      KEY created_at (created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS followups (
      id INT NOT NULL AUTO_INCREMENT,
      prospect_id INT NOT NULL,
      due_at DATETIME NOT NULL,
      task VARCHAR(255) NOT NULL,
      status VARCHAR(50) DEFAULT 'Open',
      notes TEXT,
      created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
      completed_at DATETIME DEFAULT NULL,
      PRIMARY KEY (id),
      KEY prospect_id (prospect_id),
      KEY status (status),
      KEY due_at (due_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS prospect_import_batches (
      id INT NOT NULL AUTO_INCREMENT,
      source_type VARCHAR(50) NOT NULL,
      source_label VARCHAR(255) DEFAULT NULL,
      row_count INT DEFAULT 0,
      imported_count INT DEFAULT 0,
      skipped_duplicate_count INT DEFAULT 0,
      invalid_count INT DEFAULT 0,
      created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY source_type (source_type),
      KEY created_at (created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS prospect_import_rows (
      id INT NOT NULL AUTO_INCREMENT,
      batch_id INT NOT NULL,
      \`row_number\` INT NOT NULL,
      raw_row_json JSON DEFAULT NULL,
      normalized_prospect_json JSON DEFAULT NULL,
      result_status VARCHAR(50) NOT NULL,
      duplicate_match_reason VARCHAR(255) DEFAULT NULL,
      error_message TEXT,
      linked_prospect_id INT DEFAULT NULL,
      PRIMARY KEY (id),
      KEY batch_id (batch_id),
      KEY result_status (result_status),
      KEY linked_prospect_id (linked_prospect_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
}

async function cleanupProspectingTestData() {
  const [batches] = await pool.query(
    "SELECT id FROM prospect_import_batches WHERE source_label LIKE ?",
    [`${TEST_SOURCE_PREFIX}_%`]
  );
  const batchIds = batches.map((batch) => batch.id);
  const [prospects] = await pool.query(
    "SELECT id FROM prospects WHERE source LIKE ?",
    [`${TEST_SOURCE_PREFIX}_%`]
  );
  const prospectIds = prospects.map((prospect) => prospect.id);

  if (batchIds.length > 0) {
    await pool.query("DELETE FROM prospect_import_rows WHERE batch_id IN (?)", [batchIds]);
    await pool.query("DELETE FROM prospect_import_batches WHERE id IN (?)", [batchIds]);
  }

  if (prospectIds.length > 0) {
    await pool.query("DELETE FROM prospect_import_rows WHERE linked_prospect_id IN (?)", [prospectIds]);
    await pool.query("DELETE FROM followups WHERE prospect_id IN (?)", [prospectIds]);
    await pool.query("DELETE FROM outreach_activity WHERE prospect_id IN (?)", [prospectIds]);
    await pool.query("DELETE FROM prospects WHERE id IN (?)", [prospectIds]);
  }
}

test.before(async () => {
  await ensureProspectingSchema();
  await cleanupProspectingTestData();
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  await login();
});

test.beforeEach(resetMocks);

test.after(async () => {
  await cleanupProspectingTestData();
  if (server) {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
  if (app.locals.sessionStore) {
    await app.locals.sessionStore.close();
  }
  await pool.end();
});

test("prospect create, list, update, and status validation", async () => {
  const prospect = await createProspect({
    company_name: "Prospecting Test Create List Update",
    status: "Not Contacted",
  });

  const listBySearch = await api("/api/prospects?search=Create%20List%20Update");
  assert.equal(listBySearch.response.status, 200);
  assert.ok(
    listBySearch.payload.prospects.some((listed) => Number(listed.id) === Number(prospect.id))
  );

  const listByStatus = await api("/api/prospects?status=Not%20Contacted");
  assert.equal(listByStatus.response.status, 200);
  assert.ok(
    listByStatus.payload.prospects.some((listed) => Number(listed.id) === Number(prospect.id))
  );

  const update = await api(`/api/prospects/${prospect.id}`, {
    method: "PATCH",
    body: {
      notes: "Updated test notes",
      status: "Contacted",
    },
  });

  assert.equal(update.response.status, 200);
  assert.equal(update.payload.prospect.notes, "Updated test notes");
  assert.equal(update.payload.prospect.status, "Contacted");

  const detail = await getProspectDetail(prospect.id);
  assert.ok(
    detail.activities.some((activity) => activity.activity_type === "status_update")
  );

  const invalidStatus = await api(`/api/prospects/${prospect.id}`, {
    method: "PATCH",
    body: {
      status: "Bad Status",
    },
  });

  assert.equal(invalidStatus.response.status, 400);
});

test("dashboard metrics count contacted, replied, interested, demos, and active pilots", async () => {
  const before = await dashboardMetrics();
  const contacted = await createProspect({ status: "Contacted" });
  await createProspect({ status: "Interested" });
  await createProspect({ status: "Demo Scheduled" });
  await createProspect({ status: "Pilot Active" });

  const replyActivity = await api(`/api/prospects/${contacted.id}/activity`, {
    method: "POST",
    body: {
      activity_type: "reply",
      direction: "inbound",
      summary: "Prospect replied",
      body: "Can you send details?",
    },
  });
  assert.equal(replyActivity.response.status, 201);

  const after = await dashboardMetrics();

  assert.equal(metricDelta(after, before, "contacted"), 4);
  assert.equal(metricDelta(after, before, "replied"), 1);
  assert.equal(metricDelta(after, before, "interested"), 1);
  assert.equal(metricDelta(after, before, "demos_scheduled"), 1);
  assert.equal(metricDelta(after, before, "active_pilots"), 1);
});

test("AI scoring updates fit_score and records reasoning as activity", async () => {
  const prospect = await createProspect();

  scoreHandler = async () => ({
    score: 93,
    reasoning: "Saved notes show urgent missed calls and high lead value.",
    recommended_action: "Generate a draft and ask for a quick demo.",
  });

  const score = await api(`/api/prospects/${prospect.id}/score`, {
    method: "POST",
    body: {},
  });

  assert.equal(score.response.status, 200);
  assert.equal(score.payload.score, 93);
  assert.equal(score.payload.reasoning, "Saved notes show urgent missed calls and high lead value.");
  assert.equal(prospectAiCalls.score.length, 1);

  const detail = await getProspectDetail(prospect.id);
  assert.equal(Number(detail.prospect.fit_score), 93);
  assert.equal(
    detail.prospect.score_reasoning,
    "Saved notes show urgent missed calls and high lead value."
  );
  assert.ok(
    detail.activities.some(
      (activity) =>
        activity.activity_type === "score" &&
        activity.body === "Saved notes show urgent missed calls and high lead value."
    )
  );
});

test("draft generation returns all draft types and never invokes Twilio", async () => {
  const prospect = await createProspect({ status: "Not Contacted" });

  const drafts = await api(`/api/prospects/${prospect.id}/outreach-drafts`, {
    method: "POST",
    body: {},
  });

  assert.equal(drafts.response.status, 200);
  assert.ok(drafts.payload.email.subject);
  assert.ok(drafts.payload.email.body);
  assert.ok(drafts.payload.facebook_nextdoor);
  assert.ok(drafts.payload.follow_up.subject);
  assert.ok(drafts.payload.follow_up.body);
  assert.equal(prospectAiCalls.drafts.length, 1);
  assert.equal(twilioCalls.length, 0);

  const detail = await getProspectDetail(prospect.id);
  assert.equal(detail.prospect.status, "Draft Ready");
  assert.ok(detail.prospect.outreach_drafts);
});

test("reply classification maps status and returns suggested next response", async () => {
  const prospect = await createProspect({ status: "Contacted" });

  classifyHandler = async () => ({
    category: "Needs Demo",
    suggested_response: "Happy to show you. Would tomorrow afternoon work for a quick demo?",
  });

  const classification = await api(`/api/prospects/${prospect.id}/reply-classification`, {
    method: "POST",
    body: {
      reply_text: "Can you show me how it works?",
    },
  });

  assert.equal(classification.response.status, 200);
  assert.equal(classification.payload.category, "Needs Demo");
  assert.equal(
    classification.payload.suggested_response,
    "Happy to show you. Would tomorrow afternoon work for a quick demo?"
  );
  assert.equal(classification.payload.status, "Demo Scheduled");

  const detail = await getProspectDetail(prospect.id);
  assert.equal(detail.prospect.status, "Demo Scheduled");
  assert.ok(
    detail.activities.some(
      (activity) =>
        activity.activity_type === "reply_classified" &&
        activity.summary === "Needs Demo"
    )
  );
});

test("due follow-up creation and completion", async () => {
  const prospect = await createProspect();
  const dueAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 16);

  const created = await api(`/api/prospects/${prospect.id}/followups`, {
    method: "POST",
    body: {
      task: "Send demo times",
      due_at: dueAt,
      notes: "Prospect asked for options.",
    },
  });

  assert.equal(created.response.status, 201);
  assert.equal(created.payload.followup.status, "Open");
  assert.equal(created.payload.followup.task, "Send demo times");

  const completed = await api(`/api/followups/${created.payload.followup.id}`, {
    method: "PATCH",
    body: {
      complete: true,
    },
  });

  assert.equal(completed.response.status, 200);
  assert.equal(completed.payload.followup.status, "Completed");
  assert.ok(completed.payload.followup.completed_at);
});

test("prospect deletion removes the prospect from the dashboard data", async () => {
  const prospect = await createProspect();

  const deleted = await api(`/api/prospects/${prospect.id}`, {
    method: "DELETE",
  });

  assert.equal(deleted.response.status, 200);

  const detail = await api(`/api/prospects/${prospect.id}`);
  assert.equal(detail.response.status, 404);
});

test("lead deletion removes the selected lead only", async () => {
  const fixture = await createConversationLeadFixture();

  const deleted = await api(`/api/leads/${fixture.leadId}`, {
    method: "DELETE",
  });

  assert.equal(deleted.response.status, 200);

  const [[leadCount]] = await pool.query("SELECT COUNT(*) AS count FROM leads WHERE id = ?", [
    fixture.leadId,
  ]);
  const [[conversationCount]] = await pool.query(
    "SELECT COUNT(*) AS count FROM conversations WHERE id = ?",
    [fixture.conversationId]
  );

  assert.equal(Number(leadCount.count), 0);
  assert.equal(Number(conversationCount.count), 1);

  await pool.query("DELETE FROM messages WHERE conversation_id = ?", [fixture.conversationId]);
  await pool.query("DELETE FROM conversations WHERE id = ?", [fixture.conversationId]);
  await pool.query("DELETE FROM customers WHERE id = ?", [fixture.customerId]);
});

test("conversation deletion removes its messages and leads", async () => {
  const fixture = await createConversationLeadFixture();

  const deleted = await api(`/api/conversations/${fixture.conversationId}`, {
    method: "DELETE",
  });

  assert.equal(deleted.response.status, 200);

  const [[conversationCount]] = await pool.query(
    "SELECT COUNT(*) AS count FROM conversations WHERE id = ?",
    [fixture.conversationId]
  );
  const [[messageCount]] = await pool.query("SELECT COUNT(*) AS count FROM messages WHERE id = ?", [
    fixture.messageId,
  ]);
  const [[leadCount]] = await pool.query("SELECT COUNT(*) AS count FROM leads WHERE id = ?", [
    fixture.leadId,
  ]);

  assert.equal(Number(conversationCount.count), 0);
  assert.equal(Number(messageCount.count), 0);
  assert.equal(Number(leadCount.count), 0);

  await pool.query("DELETE FROM customers WHERE id = ?", [fixture.customerId]);
});

test("import preview parses quoted commas, blank cells, and alternate header names", async () => {
  const unique = Date.now();
  const csvText = [
    "business_name,owner_name,email,phone,city,website,source_url,notes,customTier",
    `"A, Plus Plumbing",Jamie,jamie.${unique}@example.com,,Orlando,https://aplus-${unique}.example.com,https://maps.example.com/aplus,"Quoted, note",Priority`,
  ].join("\n");

  const { response, payload } = await previewImport(csvText, {
    source_label: `${TEST_SOURCE}_quoted`,
  });

  assert.equal(response.status, 200);
  assert.equal(payload.row_count, 1);
  assert.equal(payload.importable_count, 1);
  assert.equal(payload.rows[0].result_status, "importable");
  assert.equal(payload.rows[0].normalized_prospect.company_name, "A, Plus Plumbing");
  assert.equal(payload.rows[0].normalized_prospect.contact_name, "Jamie");
  assert.equal(payload.rows[0].normalized_prospect.phone, null);
  assert.equal(payload.rows[0].normalized_prospect.source_url, "https://maps.example.com/aplus");
  assert.equal(payload.rows[0].normalized_prospect.notes, "Quoted, note");
  assert.equal(payload.rows[0].normalized_prospect.source, null);
  assert.equal(payload.rows[0].row_metadata.customTier, "Priority");
  assert.equal(payload.rows[0].mapped_fields.business_name, "A, Plus Plumbing");
});

test("plain CSV import preserves the user's exact prospect fields without enrichment", async () => {
  const unique = Date.now();
  const csvText = [
    "business_name,business_type,owner_name,email,phone,city,website,source,source_url,notes",
    `"M&M Electric of Central Florida ${unique}","Electrician","Misael Gomez","","","Orlando","https://www.mmelectriccfl-${unique}.example.com","Company website","https://www.mmelectriccfl-${unique}.example.com","Founder-led electrical contractor; likely benefits from after-hours missed-call capture."`,
    `"Nick's Electrical LLC ${unique}","Electrician","","customer.success.${unique}@necelectrical-inc.example.com","321-393-${String(unique).slice(-4)}","Orlando","https://www.nickselectricalllc-${unique}.example.com","Company website","https://www.nickselectricalllc-${unique}.example.com","Local operator serving homeowners; inbound calls are important lead source."`,
    `"Mr. Electric of Orlando ${unique}","Electrician","","","","Orlando","https://mrelectric-${unique}.example.com/orlando","Company website","https://mrelectric-${unique}.example.com/orlando","Locally owned operation handling service calls and emergencies."`,
  ].join("\n");

  const { response, payload } = await previewImport(csvText, {
    source_label: `${TEST_SOURCE}_exact_csv`,
  });

  assert.equal(response.status, 200);
  assert.equal(payload.row_count, 3);
  assert.equal(payload.importable_count, 3);

  const first = payload.rows[0].normalized_prospect;
  assert.equal(first.company_name, `M&M Electric of Central Florida ${unique}`);
  assert.equal(first.industry, "Electrician");
  assert.equal(first.contact_name, "Misael Gomez");
  assert.equal(first.email, null);
  assert.equal(first.phone, null);
  assert.equal(first.location, "Orlando");
  assert.equal(first.website, `https://www.mmelectriccfl-${unique}.example.com`);
  assert.equal(first.source, "Company website");
  assert.equal(first.source_url, `https://www.mmelectriccfl-${unique}.example.com`);
  assert.equal(
    first.notes,
    "Founder-led electrical contractor; likely benefits from after-hours missed-call capture."
  );
  assert.equal(first.status, "Not Contacted");

  const second = payload.rows[1].normalized_prospect;
  assert.equal(second.contact_name, null);
  assert.equal(second.email, `customer.success.${unique}@necelectrical-inc.example.com`);
  assert.equal(second.phone, `321-393-${String(unique).slice(-4)}`);

  const third = payload.rows[2].normalized_prospect;
  assert.equal(third.contact_name, null);
  assert.equal(third.email, null);
  assert.equal(third.phone, null);
  assert.equal(third.website, `https://mrelectric-${unique}.example.com/orlando`);
});

test("Google Maps export preview maps common column names and appends useful fields to notes", async () => {
  const unique = Date.now();
  const phone = `+1555${String(unique).slice(-7)}`;
  const csvText = [
    "title,categoryName,phoneUnformatted,site,placeUrl,locality,address,rating,reviewsCount,openingHours",
    `Roofer ${unique},Roofing,${phone},https://roofer-${unique}.example.com,https://maps.example.com/roofer,Tampa,"1 Main St, Tampa, FL",4.8,120,"Mon-Fri 8-5"`,
  ].join("\n");

  const { response, payload } = await previewImport(csvText, {
    source_type: "Google Maps Export",
    source_label: `${TEST_SOURCE}_maps`,
  });
  const prospect = payload.rows[0].normalized_prospect;

  assert.equal(response.status, 200);
  assert.equal(payload.importable_count, 1);
  assert.equal(prospect.company_name, `Roofer ${unique}`);
  assert.equal(prospect.industry, "Roofing");
  assert.equal(prospect.phone, phone);
  assert.equal(prospect.website, `https://roofer-${unique}.example.com`);
  assert.equal(prospect.source_url, "https://maps.example.com/roofer");
  assert.equal(prospect.location, "Tampa");
  assert.match(prospect.notes, /Address: 1 Main St, Tampa, FL/);
  assert.match(prospect.notes, /Rating: 4.8/);
  assert.match(prospect.notes, /Review Count: 120/);
  assert.match(prospect.notes, /Category: Roofing/);
  assert.match(prospect.notes, /Hours: Mon-Fri 8-5/);
});

test("import validation rejects missing business name or actionable reference", async () => {
  const csvText = [
    "business_name,email,phone,website,source_url",
    ",nameless@example.com,,,https://maps.example.com/nameless",
    "No Contact,,,,",
  ].join("\n");

  const { response, payload } = await previewImport(csvText, {
    source_label: `${TEST_SOURCE}_invalid`,
  });

  assert.equal(response.status, 200);
  assert.equal(payload.importable_count, 0);
  assert.equal(payload.invalid_count, 2);
  assert.ok(payload.rows[0].validation_errors.includes("Business name is required"));
  assert.ok(
    payload.rows[1].validation_errors.includes(
      "At least one phone, email, website, or source URL is required"
    )
  );
});

test("import preview detects duplicates by email, phone, website, and business name plus city", async () => {
  const unique = Date.now();
  const duplicateEmail = `duplicate.email.${unique}@example.com`;
  const duplicateHost = `duplicate-${unique}.example.com`;
  const duplicateBusiness = `Duplicate City Co ${unique}`;

  await createProspect({
    company_name: `Email Duplicate ${unique}`,
    email: duplicateEmail,
    phone: null,
    website: null,
  });
  await createProspect({
    company_name: `Phone Duplicate ${unique}`,
    email: null,
    phone: "(555) 222-3333",
    website: null,
  });
  await createProspect({
    company_name: `Website Duplicate ${unique}`,
    email: null,
    phone: null,
    website: `https://www.${duplicateHost}/booking`,
  });
  await createProspect({
    company_name: duplicateBusiness,
    email: null,
    phone: null,
    website: null,
    location: "Tampa",
  });

  const csvText = [
    "business_name,email,phone,website,city,source_url",
    `Email Row,${duplicateEmail},,,,https://maps.example.com/email`,
    "Phone Row,,5552223333,,,https://maps.example.com/phone",
    `Website Row,,,http://${duplicateHost}/other,,https://maps.example.com/website`,
    `${duplicateBusiness.toLowerCase()},,,,Tampa,https://maps.example.com/company`,
  ].join("\n");

  const { response, payload } = await previewImport(csvText, {
    source_label: `${TEST_SOURCE}_duplicates`,
  });
  const reasons = payload.rows.map((row) => row.duplicate_match_reason);

  assert.equal(response.status, 200);
  assert.equal(payload.duplicate_count, 4);
  assert.ok(reasons.some((reason) => /Matched email/.test(reason)));
  assert.ok(reasons.some((reason) => /Matched phone/.test(reason)));
  assert.ok(reasons.some((reason) => /Matched website/.test(reason)));
  assert.ok(reasons.some((reason) => /Matched company and location/.test(reason)));
});

test("import commit inserts only valid non-duplicate prospects and records skipped rows", async () => {
  const unique = Date.now();
  const duplicateEmail = `commit.duplicate.${unique}@example.com`;
  const validEmail = `commit.valid.${unique}@example.com`;

  await createProspect({
    company_name: `Commit Existing ${unique}`,
    email: duplicateEmail,
    phone: null,
    website: null,
  });

  const preview = await previewImport(
    [
      "business_name,email,source_url,source",
      `Commit Valid ${unique},${validEmail},https://maps.example.com/valid,${TEST_SOURCE}_commit`,
      `Commit Duplicate ${unique},${duplicateEmail},https://maps.example.com/duplicate,${TEST_SOURCE}_commit`,
      `,missing@example.com,https://maps.example.com/missing,${TEST_SOURCE}_commit`,
    ].join("\n"),
    {
      source_label: `${TEST_SOURCE}_commit`,
    }
  );

  assert.equal(preview.response.status, 200);
  assert.equal(preview.payload.importable_count, 1);
  assert.equal(preview.payload.duplicate_count, 1);
  assert.equal(preview.payload.invalid_count, 1);

  const commit = await commitImport(preview.payload.rows, {
    source_label: `${TEST_SOURCE}_commit`,
  });

  assert.equal(commit.response.status, 201);
  assert.equal(commit.payload.imported_count, 1);
  assert.equal(commit.payload.skipped_duplicate_count, 1);
  assert.equal(commit.payload.invalid_count, 1);

  const [[inserted]] = await pool.query(
    "SELECT * FROM prospects WHERE email = ?",
    [validEmail]
  );
  assert.equal(inserted.company_name, `Commit Valid ${unique}`);
  assert.equal(inserted.status, "Not Contacted");
  assert.equal(inserted.fit_score, null);

  const history = await api(`/api/prospects/imports/${commit.payload.batch_id}`);
  assert.equal(history.response.status, 200);
  assert.equal(history.payload.batch.imported_count, 1);
  assert.deepEqual(
    history.payload.rows.map((row) => row.result_status),
    ["imported", "skipped_duplicate", "invalid"]
  );

  const list = await api("/api/prospects/imports");
  assert.equal(list.response.status, 200);
  assert.ok(
    list.payload.batches.some((batch) => Number(batch.id) === Number(commit.payload.batch_id))
  );
});

test("imports do not call Twilio or OpenAI", async () => {
  const unique = Date.now();
  const preview = await previewImport(
    [
      "business_name,email,source_url,source",
      `No AI Import ${unique},no-ai-${unique}@example.com,https://maps.example.com/no-ai,${TEST_SOURCE}_no_ai`,
    ].join("\n"),
    {
      source_label: `${TEST_SOURCE}_no_ai`,
    }
  );

  assert.equal(preview.response.status, 200);

  const commit = await commitImport(preview.payload.rows, {
    source_label: `${TEST_SOURCE}_no_ai`,
  });

  assert.equal(commit.response.status, 201);
  assert.equal(twilioCalls.length, 0);
  assert.equal(prospectAiCalls.score.length, 0);
  assert.equal(prospectAiCalls.drafts.length, 0);
  assert.equal(prospectAiCalls.classify.length, 0);
});

test("authenticated access is required for import preview, commit, and history", async () => {
  const previewResponse = await fetch(`${baseUrl}/api/prospects/import/preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      source_type: "CSV",
      csv_text: "business_name,email\nUnauthorized,unauthorized@example.com",
    }),
  });
  const commitResponse = await fetch(`${baseUrl}/api/prospects/import/commit`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      source_type: "CSV",
      rows: [],
    }),
  });
  const historyResponse = await fetch(`${baseUrl}/api/prospects/imports`);

  assert.equal(previewResponse.status, 401);
  assert.equal(commitResponse.status, 401);
  assert.equal(historyResponse.status, 401);
});
