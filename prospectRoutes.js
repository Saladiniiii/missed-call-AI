const express = require("express");
const { parse } = require("csv-parse/sync");
const pool = require("./db");
const {
  PROSPECT_STATUSES,
  classifyReply,
  generateOutreachDrafts,
  scoreProspect,
} = require("./prospectAiClient");

const router = express.Router();

const PROSPECT_WRITE_FIELDS = [
  "business_id",
  "company_name",
  "contact_name",
  "title",
  "email",
  "phone",
  "website",
  "source_url",
  "industry",
  "location",
  "source",
  "pain_points",
  "notes",
  "status",
];

const FOLLOWUP_WRITE_FIELDS = ["due_at", "task", "status", "notes", "completed_at"];
const FOLLOWUP_STATUSES = ["Open", "Completed"];
const IMPORT_SOURCE_TYPES = ["CSV", "Google Maps Export"];
const REPLY_CATEGORY_STATUS_MAP = {
  Interested: "Interested",
  "Wants More Info": "Follow Up Needed",
  "Needs Demo": "Demo Scheduled",
  "Follow Up Later": "Follow Up Needed",
  "Not Interested": "Not Interested",
};

const IMPORT_FIELD_ALIASES = {
  company_name: [
    "business_name",
    "business name",
    "company_name",
    "company name",
    "company",
    "title",
    "name",
    "business",
  ],
  contact_name: [
    "owner_name",
    "owner name",
    "contact_name",
    "contact name",
    "contact",
    "owner",
    "person",
    "full name",
  ],
  title: ["job_title", "job title", "role", "position"],
  email: ["email", "email address", "e-mail"],
  phone: ["phone", "phone number", "phoneUnformatted", "phone unformatted", "telephone", "main phone"],
  website: ["website", "site", "domain"],
  source_url: ["source_url", "source url", "url", "placeUrl", "place url", "googleMapsUrl", "google maps url", "mapsUrl", "maps url"],
  industry: ["business_type", "business type", "categoryName", "category name", "category", "categories", "industry", "type"],
  location: ["city", "locality", "location", "service area"],
  source: ["source"],
  pain_points: ["pain_points", "pain points", "pain point", "needs", "problem"],
  notes: ["notes", "note", "description", "details", "comments"],
};

const GOOGLE_MAPS_NOTE_FIELDS = [
  { label: "Address", aliases: ["address", "full address"] },
  { label: "Rating", aliases: ["rating"] },
  { label: "Review Count", aliases: ["reviewsCount", "reviews count", "review count", "reviews"] },
  { label: "Category", aliases: ["categoryName", "category name", "category", "categories"] },
  { label: "Hours", aliases: ["openingHours", "opening hours", "hours"] },
];

const KNOWN_IMPORT_HEADERS = new Set(
  Object.values(IMPORT_FIELD_ALIASES)
    .flat()
    .concat(GOOGLE_MAPS_NOTE_FIELDS.flatMap((field) => field.aliases))
    .map((header) => normalizeHeader(header))
);

function isAllowedProspectStatus(status) {
  return PROSPECT_STATUSES.includes(status);
}

function normalizeText(value) {
  const text = String(value || "").trim();
  return text || null;
}

function normalizeImportSourceType(value) {
  return IMPORT_SOURCE_TYPES.includes(value) ? value : "CSV";
}

function normalizeHeader(value) {
  return String(value || "")
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
}

function getAliasedEntry(row, aliases) {
  const normalizedAliases = new Set(aliases.map(normalizeHeader));
  let emptyMatch = null;

  for (const [key, value] of Object.entries(row)) {
    if (normalizedAliases.has(normalizeHeader(key))) {
      const normalizedValue = normalizeText(value);

      if (!normalizedValue) {
        emptyMatch = emptyMatch || { key, value: null };
        continue;
      }

      return {
        key,
        value: normalizedValue,
      };
    }
  }

  return emptyMatch;
}

function getAliasedValue(row, aliases) {
  return getAliasedEntry(row, aliases)?.value || null;
}

function getImportMetadata(row) {
  return Object.entries(row).reduce((metadata, [key, value]) => {
    const normalizedKey = normalizeHeader(key);
    const normalizedValue = normalizeText(value);

    if (!KNOWN_IMPORT_HEADERS.has(normalizedKey) && normalizedValue) {
      metadata[key] = normalizedValue;
    }

    return metadata;
  }, {});
}

function buildImportNotes(row, baseNotes) {
  const notes = [];

  if (baseNotes) {
    notes.push(baseNotes);
  }

  GOOGLE_MAPS_NOTE_FIELDS.forEach((field) => {
    const entry = getAliasedEntry(row, field.aliases);

    if (entry?.value) {
      notes.push(`${field.label}: ${entry.value}`);
    }
  });

  return notes.join("; ").slice(0, 2000) || null;
}

function getImportSourceFallback(sourceType, sourceLabel) {
  return sourceType === "Google Maps Export" ? sourceLabel : null;
}

function getImportNotes({ row, sourceType, baseNotes }) {
  if (sourceType === "Google Maps Export") {
    return buildImportNotes(row, baseNotes);
  }

  return baseNotes || null;
}

function normalizeImportedProspect(row, { sourceType, sourceLabel }) {
  const source =
    getAliasedValue(row, IMPORT_FIELD_ALIASES.source) ||
    getImportSourceFallback(sourceType, sourceLabel);
  const prospect = {
    company_name: getAliasedValue(row, IMPORT_FIELD_ALIASES.company_name),
    contact_name: getAliasedValue(row, IMPORT_FIELD_ALIASES.contact_name),
    title: getAliasedValue(row, IMPORT_FIELD_ALIASES.title),
    email: getAliasedValue(row, IMPORT_FIELD_ALIASES.email),
    phone: getAliasedValue(row, IMPORT_FIELD_ALIASES.phone),
    website: getAliasedValue(row, IMPORT_FIELD_ALIASES.website),
    source_url: getAliasedValue(row, IMPORT_FIELD_ALIASES.source_url),
    industry: getAliasedValue(row, IMPORT_FIELD_ALIASES.industry),
    location: getAliasedValue(row, IMPORT_FIELD_ALIASES.location),
    pain_points: getAliasedValue(row, IMPORT_FIELD_ALIASES.pain_points),
    notes: getImportNotes({
      row,
      sourceType,
      baseNotes: getAliasedValue(row, IMPORT_FIELD_ALIASES.notes),
    }),
    source,
    status: "Not Contacted",
  };

  return prospect;
}

function normalizeReviewedProspect(input, { sourceType, sourceLabel }) {
  return {
    company_name: normalizeText(input.company_name ?? input.business_name),
    contact_name: normalizeText(input.contact_name ?? input.owner_name),
    title: normalizeText(input.title),
    email: normalizeText(input.email),
    phone: normalizeText(input.phone),
    website: normalizeText(input.website),
    source_url: normalizeText(input.source_url),
    industry: normalizeText(input.industry ?? input.business_type),
    location: normalizeText(input.location ?? input.city),
    source: normalizeText(input.source) || getImportSourceFallback(sourceType, sourceLabel),
    pain_points: normalizeText(input.pain_points),
    notes: normalizeText(input.notes),
    status: "Not Contacted",
  };
}

function toImportMappedFields(prospect) {
  return {
    business_name: prospect.company_name,
    business_type: prospect.industry,
    owner_name: prospect.contact_name,
    email: prospect.email,
    phone: prospect.phone,
    city: prospect.location,
    website: prospect.website,
    source: prospect.source,
    source_url: prospect.source_url,
    notes: prospect.notes,
  };
}

function validateImportedProspect(prospect) {
  const errors = [];

  if (!prospect.company_name) {
    errors.push("Business name is required");
  }

  if (!prospect.phone && !prospect.email && !prospect.website && !prospect.source_url) {
    errors.push("At least one phone, email, website, or source URL is required");
  }

  return errors;
}

function normalizeLookupValue(value) {
  const text = normalizeText(value);
  return text ? text.toLowerCase().replace(/\s+/g, " ") : null;
}

function normalizePhoneDigits(value) {
  const digits = String(value || "").replace(/\D/g, "");
  return digits || null;
}

function normalizeWebsiteHostname(value) {
  const text = normalizeText(value);

  if (!text) {
    return null;
  }

  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;

  try {
    const url = new URL(candidate);
    return url.hostname.toLowerCase().replace(/^www\./, "") || null;
  } catch (error) {
    return text
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .split(/[/?#]/)[0]
      .replace(/^www\./, "") || null;
  }
}

function getDuplicateChecks(prospect) {
  const checks = [];

  if (prospect.email) {
    checks.push({
      key: `email:${prospect.email.toLowerCase()}`,
      reason: "Matched email",
      type: "email",
    });
  }

  if (prospect.phone) {
    const phoneDigits = normalizePhoneDigits(prospect.phone);

    if (phoneDigits) {
      checks.push({
        key: `phone:${phoneDigits}`,
        reason: "Matched phone",
        type: "phone",
      });
    }
  }

  if (prospect.website) {
    const hostname = normalizeWebsiteHostname(prospect.website);

    if (hostname) {
      checks.push({
        key: `website:${hostname}`,
        reason: "Matched website",
        type: "website",
      });
    }
  }

  if (prospect.company_name && prospect.location) {
    checks.push({
      key: `company_location:${normalizeLookupValue(prospect.company_name)}|${normalizeLookupValue(prospect.location)}`,
      reason: "Matched company and location",
      type: "company_location",
    });
  }

  return checks;
}

function markImportRowSeen(prospect, seen, rowNumber) {
  getDuplicateChecks(prospect).forEach((check) => {
    if (!seen.has(check.key)) {
      seen.set(check.key, rowNumber);
    }
  });
}

function findSeenImportDuplicate(prospect, seen) {
  for (const check of getDuplicateChecks(prospect)) {
    if (seen.has(check.key)) {
      return {
        prospect_id: null,
        reason: `${check.reason} within import row ${seen.get(check.key)}`,
      };
    }
  }

  return null;
}

async function findDuplicateProspect(prospect) {
  if (prospect.email) {
    const [rows] = await pool.query(
      "SELECT id FROM prospects WHERE LOWER(email) = ? LIMIT 1",
      [prospect.email.toLowerCase()]
    );

    if (rows[0]) {
      return { prospectId: rows[0].id, reason: "Matched email" };
    }
  }

  if (prospect.phone) {
    const phoneDigits = normalizePhoneDigits(prospect.phone);

    if (phoneDigits) {
      const [rows] = await pool.query(
        "SELECT id, phone FROM prospects WHERE phone IS NOT NULL AND phone <> ''"
      );
      const duplicate = rows.find((row) => normalizePhoneDigits(row.phone) === phoneDigits);

      if (duplicate) {
        return { prospectId: duplicate.id, reason: "Matched phone" };
      }
    }
  }

  if (prospect.website) {
    const hostname = normalizeWebsiteHostname(prospect.website);

    if (hostname) {
      const [rows] = await pool.query(
        "SELECT id, website FROM prospects WHERE website IS NOT NULL AND website <> ''"
      );
      const duplicate = rows.find((row) => normalizeWebsiteHostname(row.website) === hostname);

      if (duplicate) {
        return { prospectId: duplicate.id, reason: "Matched website" };
      }
    }
  }

  if (prospect.company_name && prospect.location) {
    const companyName = normalizeLookupValue(prospect.company_name);
    const location = normalizeLookupValue(prospect.location);
    const [rows] = await pool.query(
      "SELECT id, company_name, location FROM prospects WHERE company_name IS NOT NULL AND location IS NOT NULL"
    );
    const duplicate = rows.find((row) =>
      normalizeLookupValue(row.company_name) === companyName &&
      normalizeLookupValue(row.location) === location
    );

    if (duplicate) {
      return { prospectId: duplicate.id, reason: "Matched company and location" };
    }
  }

  return null;
}

async function evaluateImportRows(importRows) {
  const seen = new Map();
  const previewRows = [];

  for (const row of importRows) {
    const normalizedProspect = row.normalized_prospect;
    const errors = validateImportedProspect(normalizedProspect);
    let duplicate = errors.length ? null : findSeenImportDuplicate(normalizedProspect, seen);

    if (!errors.length && !duplicate) {
      duplicate = await findDuplicateProspect(normalizedProspect);
    }

    if (!errors.length && !duplicate) {
      markImportRowSeen(normalizedProspect, seen, row.row_number);
    }

    const resultStatus = errors.length
      ? "invalid"
      : duplicate
        ? "duplicate"
        : "importable";

    previewRows.push({
      row_number: row.row_number,
      raw_row: row.raw_row,
      row_metadata: row.row_metadata || {},
      normalized_prospect: normalizedProspect,
      mapped_fields: toImportMappedFields(normalizedProspect),
      result_status: resultStatus,
      validation_errors: errors,
      duplicate_match_reason: duplicate?.reason || null,
      duplicate_prospect_id: duplicate?.prospectId || null,
    });
  }

  return previewRows;
}

async function parseImportRows({ sourceType, sourceLabel, csvText }) {
  const rows = parse(String(csvText || ""), {
    columns: true,
    skip_empty_lines: true,
    trim: true,
    bom: true,
  });
  const normalizedSourceLabel = normalizeText(sourceLabel) || sourceType;
  const importRows = rows.map((row, index) => ({
    row_number: index + 2,
    raw_row: row,
    row_metadata: getImportMetadata(row),
    normalized_prospect: normalizeImportedProspect(row, {
      sourceType,
      sourceLabel: normalizedSourceLabel,
    }),
  }));

  return evaluateImportRows(importRows);
}

async function prepareReviewedImportRows({ sourceType, sourceLabel, rows }) {
  const normalizedSourceLabel = normalizeText(sourceLabel) || sourceType;
  const importRows = rows.map((row, index) => {
    const input = row.normalized_prospect || row.mapped_fields || row;

    return {
      row_number: Number(row.row_number) || index + 1,
      raw_row: row.raw_row || row,
      row_metadata: row.row_metadata || {},
      normalized_prospect: normalizeReviewedProspect(input, {
        sourceType,
        sourceLabel: normalizedSourceLabel,
      }),
    };
  });

  return evaluateImportRows(importRows);
}

async function insertProspect(prospect) {
  const fields = PROSPECT_WRITE_FIELDS.filter((field) =>
    Object.prototype.hasOwnProperty.call(prospect, field)
  );
  const placeholders = fields.map(() => "?").join(", ");
  const [result] = await pool.query(
    `
    INSERT INTO prospects
    (${fields.join(", ")})
    VALUES (${placeholders})
    `,
    fields.map((field) => prospect[field])
  );

  return result.insertId;
}

function normalizeLimit(value, fallback = 100) {
  const numberValue = Number(value);

  if (!Number.isInteger(numberValue) || numberValue < 1 || numberValue > 500) {
    return fallback;
  }

  return numberValue;
}

function normalizeDateTime(value) {
  const text = String(value || "").trim();

  if (!text) {
    return null;
  }

  const date = new Date(text);

  if (Number.isNaN(date.getTime())) {
    return null;
  }

  const mysqlDateTime = text.replace("T", " ");

  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(mysqlDateTime)) {
    return `${mysqlDateTime}:00`;
  }

  return mysqlDateTime;
}

function clampScore(score) {
  const numberValue = Number(score);

  if (!Number.isFinite(numberValue)) {
    return null;
  }

  return Math.max(0, Math.min(100, Math.round(numberValue)));
}

function capWords(value, maxWords) {
  const words = String(value || "").trim().split(/\s+/).filter(Boolean);

  if (words.length <= maxWords) {
    return words.join(" ");
  }

  return `${words.slice(0, maxWords).join(" ")}...`;
}

function capDraftWords(drafts) {
  return {
    email: {
      subject: drafts.email?.subject || "",
      body: capWords(drafts.email?.body, 120),
    },
    facebook_nextdoor: capWords(drafts.facebook_nextdoor, 120),
    follow_up: {
      subject: drafts.follow_up?.subject || "",
      body: capWords(drafts.follow_up?.body, 120),
    },
  };
}

function normalizeProspectField(field, value) {
  if (field === "business_id") {
    return value === "" || value === undefined ? null : value;
  }

  if (field === "status") {
    return value || "Not Contacted";
  }

  return normalizeText(value);
}

function normalizeFollowupField(field, value) {
  if (field === "due_at" || field === "completed_at") {
    return normalizeDateTime(value);
  }

  if (field === "status") {
    return value || "Open";
  }

  return normalizeText(value);
}

async function getProspect(prospectId) {
  const [rows] = await pool.query("SELECT * FROM prospects WHERE id = ?", [prospectId]);
  return rows[0] || null;
}

async function getFollowup(followupId) {
  const [rows] = await pool.query("SELECT * FROM followups WHERE id = ?", [followupId]);
  return rows[0] || null;
}

async function recordActivity({
  prospectId,
  activityType,
  direction = null,
  summary = null,
  body = null,
  metadata = null,
}) {
  const [result] = await pool.query(
    `
    INSERT INTO outreach_activity
    (prospect_id, activity_type, direction, summary, body, metadata)
    VALUES (?, ?, ?, ?, ?, ?)
    `,
    [
      prospectId,
      activityType,
      direction,
      summary,
      body,
      metadata ? JSON.stringify(metadata) : null,
    ]
  );

  return result.insertId;
}

async function getProspectDetail(prospectId) {
  const prospect = await getProspect(prospectId);

  if (!prospect) {
    return null;
  }

  const [activities] = await pool.query(
    `
    SELECT *
    FROM outreach_activity
    WHERE prospect_id = ?
    ORDER BY created_at DESC, id DESC
    `,
    [prospectId]
  );

  const [followups] = await pool.query(
    `
    SELECT *
    FROM followups
    WHERE prospect_id = ?
    ORDER BY due_at ASC, id ASC
    `,
    [prospectId]
  );

  return {
    prospect,
    activities,
    followups,
  };
}

router.get("/prospects/dashboard", async (req, res) => {
  try {
    const [[metrics]] = await pool.query(
      `
      SELECT
        COUNT(*) AS total_prospects,
        SUM(CASE
          WHEN status IN (
            'Contacted',
            'Follow Up Needed',
            'Interested',
            'Demo Scheduled',
            'Pilot Active',
            'Pilot Complete',
            'Not Interested'
          ) THEN 1 ELSE 0
        END) AS contacted,
        SUM(CASE
          WHEN EXISTS (
            SELECT 1
            FROM outreach_activity
            WHERE outreach_activity.prospect_id = prospects.id
            AND outreach_activity.activity_type IN ('reply', 'reply_classified')
          ) THEN 1 ELSE 0
        END) AS replied,
        SUM(CASE WHEN status = 'Interested' THEN 1 ELSE 0 END) AS interested,
        SUM(CASE WHEN status = 'Demo Scheduled' THEN 1 ELSE 0 END) AS demos_scheduled,
        SUM(CASE WHEN status = 'Pilot Active' THEN 1 ELSE 0 END) AS active_pilots
      FROM prospects
      `
    );

    const [recentActivity] = await pool.query(
      `
      SELECT
        outreach_activity.*,
        prospects.company_name
      FROM outreach_activity
      JOIN prospects
      ON outreach_activity.prospect_id = prospects.id
      ORDER BY outreach_activity.created_at DESC, outreach_activity.id DESC
      LIMIT 12
      `
    );

    const [dueFollowups] = await pool.query(
      `
      SELECT
        followups.*,
        prospects.company_name,
        prospects.contact_name
      FROM followups
      JOIN prospects
      ON followups.prospect_id = prospects.id
      WHERE followups.status = 'Open'
      AND followups.due_at <= DATE_ADD(NOW(), INTERVAL 7 DAY)
      ORDER BY followups.due_at ASC, followups.id ASC
      LIMIT 50
      `
    );

    const [highestScoringProspects] = await pool.query(
      `
      SELECT *
      FROM prospects
      WHERE fit_score IS NOT NULL
      ORDER BY fit_score DESC, updated_at DESC, id DESC
      LIMIT 10
      `
    );

    res.json({
      metrics: {
        total_prospects: Number(metrics.total_prospects) || 0,
        contacted: Number(metrics.contacted) || 0,
        replied: Number(metrics.replied) || 0,
        interested: Number(metrics.interested) || 0,
        demos_scheduled: Number(metrics.demos_scheduled) || 0,
        active_pilots: Number(metrics.active_pilots) || 0,
      },
      recent_activity: recentActivity,
      due_followups: dueFollowups,
      highest_scoring_prospects: highestScoringProspects,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Prospect dashboard failed" });
  }
});

router.get("/prospects", async (req, res) => {
  try {
    const limit = normalizeLimit(req.query.limit);
    const where = [];
    const params = [];

    if (req.query.status) {
      if (!isAllowedProspectStatus(req.query.status)) {
        return res.status(400).json({ error: "Invalid prospect status" });
      }

      where.push("status = ?");
      params.push(req.query.status);
    }

    if (req.query.search) {
      const search = `%${String(req.query.search).trim()}%`;
      where.push(`
        (
          company_name LIKE ?
          OR contact_name LIKE ?
          OR email LIKE ?
          OR phone LIKE ?
          OR website LIKE ?
          OR source_url LIKE ?
          OR industry LIKE ?
          OR location LIKE ?
          OR source LIKE ?
          OR pain_points LIKE ?
          OR notes LIKE ?
        )
      `);
      params.push(search, search, search, search, search, search, search, search, search, search, search);
    }

    const whereClause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const [prospects] = await pool.query(
      `
      SELECT *
      FROM prospects
      ${whereClause}
      ORDER BY updated_at DESC, id DESC
      LIMIT ?
      `,
      [...params, limit]
    );

    res.json({ prospects });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Prospect list failed" });
  }
});

router.post("/prospects", async (req, res) => {
  try {
    const payload = {};

    PROSPECT_WRITE_FIELDS.forEach((field) => {
      if (Object.prototype.hasOwnProperty.call(req.body, field)) {
        payload[field] = normalizeProspectField(field, req.body[field]);
      }
    });

    payload.status = payload.status || "Not Contacted";

    if (!payload.company_name) {
      return res.status(400).json({ error: "Company name is required" });
    }

    if (!isAllowedProspectStatus(payload.status)) {
      return res.status(400).json({ error: "Invalid prospect status" });
    }

    const fields = Object.keys(payload);
    const placeholders = fields.map(() => "?").join(", ");
    const [result] = await pool.query(
      `
      INSERT INTO prospects
      (${fields.join(", ")})
      VALUES (${placeholders})
      `,
      fields.map((field) => payload[field])
    );
    const prospect = await getProspect(result.insertId);

    res.status(201).json({ prospect });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Prospect creation failed" });
  }
});

router.post("/prospects/import/preview", async (req, res) => {
  try {
    const sourceType = normalizeImportSourceType(req.body.source_type);
    const sourceLabel = normalizeText(req.body.source_label) || sourceType;
    const csvText = normalizeText(req.body.csv_text);

    if (!csvText) {
      return res.status(400).json({ error: "CSV text is required" });
    }

    const rows = await parseImportRows({ sourceType, sourceLabel, csvText });

    res.json({
      source_type: sourceType,
      source_label: sourceLabel,
      row_count: rows.length,
      importable_count: rows.filter((row) => row.result_status === "importable").length,
      duplicate_count: rows.filter((row) => row.result_status === "duplicate").length,
      invalid_count: rows.filter((row) => row.result_status === "invalid").length,
      rows,
    });
  } catch (error) {
    console.error(error);
    res.status(400).json({ error: "CSV preview failed" });
  }
});

router.post("/prospects/import/commit", async (req, res) => {
  try {
    const sourceType = normalizeImportSourceType(req.body.source_type);
    const sourceLabel = normalizeText(req.body.source_label) || sourceType;
    const reviewedRows = Array.isArray(req.body.rows) ? req.body.rows : [];

    if (reviewedRows.length === 0) {
      return res.status(400).json({ error: "Reviewed import rows are required" });
    }

    const rows = await prepareReviewedImportRows({
      sourceType,
      sourceLabel,
      rows: reviewedRows,
    });
    const [batchResult] = await pool.query(
      `
      INSERT INTO prospect_import_batches
      (source_type, source_label, row_count, imported_count, skipped_duplicate_count, invalid_count)
      VALUES (?, ?, ?, 0, 0, 0)
      `,
      [sourceType, sourceLabel, rows.length]
    );
    const batchId = batchResult.insertId;
    let importedCount = 0;
    let skippedDuplicateCount = 0;
    let invalidCount = 0;

    for (const row of rows) {
      let resultStatus = row.result_status;
      let linkedProspectId = row.duplicate_prospect_id || null;
      let errorMessage = row.validation_errors.join("; ") || null;

      if (row.result_status === "importable") {
        linkedProspectId = await insertProspect(row.normalized_prospect);
        resultStatus = "imported";
        importedCount += 1;
      } else if (row.result_status === "duplicate") {
        resultStatus = "skipped_duplicate";
        skippedDuplicateCount += 1;
      } else {
        invalidCount += 1;
      }

      await pool.query(
        `
        INSERT INTO prospect_import_rows
        (batch_id, \`row_number\`, raw_row_json, normalized_prospect_json, result_status, duplicate_match_reason, error_message, linked_prospect_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `,
        [
          batchId,
          row.row_number,
          JSON.stringify(row.raw_row),
          JSON.stringify(row.normalized_prospect),
          resultStatus,
          row.duplicate_match_reason,
          errorMessage,
          linkedProspectId,
        ]
      );
    }

    await pool.query(
      `
      UPDATE prospect_import_batches
      SET imported_count = ?,
          skipped_duplicate_count = ?,
          invalid_count = ?
      WHERE id = ?
      `,
      [importedCount, skippedDuplicateCount, invalidCount, batchId]
    );

    res.status(201).json({
      batch_id: batchId,
      row_count: rows.length,
      imported_count: importedCount,
      skipped_duplicate_count: skippedDuplicateCount,
      invalid_count: invalidCount,
    });
  } catch (error) {
    console.error(error);
    res.status(400).json({ error: "Prospect import failed" });
  }
});

router.get("/prospects/imports", async (req, res) => {
  try {
    const limit = normalizeLimit(req.query.limit, 50);
    const [batches] = await pool.query(
      `
      SELECT *
      FROM prospect_import_batches
      ORDER BY created_at DESC, id DESC
      LIMIT ?
      `,
      [limit]
    );

    res.json({ batches });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Import history failed" });
  }
});

router.get("/prospects/imports/:id", async (req, res) => {
  try {
    const [[batch]] = await pool.query(
      "SELECT * FROM prospect_import_batches WHERE id = ?",
      [req.params.id]
    );

    if (!batch) {
      return res.status(404).json({ error: "Import batch not found" });
    }

    const [rows] = await pool.query(
      `
      SELECT *
      FROM prospect_import_rows
      WHERE batch_id = ?
      ORDER BY \`row_number\` ASC, id ASC
      `,
      [req.params.id]
    );

    res.json({ batch, rows });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Import batch detail failed" });
  }
});

router.get("/prospects/:id", async (req, res) => {
  try {
    const detail = await getProspectDetail(req.params.id);

    if (!detail) {
      return res.status(404).json({ error: "Prospect not found" });
    }

    res.json(detail);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Prospect detail failed" });
  }
});

router.patch("/prospects/:id", async (req, res) => {
  try {
    const prospectId = req.params.id;
    const prospect = await getProspect(prospectId);

    if (!prospect) {
      return res.status(404).json({ error: "Prospect not found" });
    }

    const updates = {};

    PROSPECT_WRITE_FIELDS.forEach((field) => {
      if (Object.prototype.hasOwnProperty.call(req.body, field)) {
        updates[field] = normalizeProspectField(field, req.body[field]);
      }
    });

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: "No prospect fields provided" });
    }

    if (Object.prototype.hasOwnProperty.call(updates, "company_name") && !updates.company_name) {
      return res.status(400).json({ error: "Company name is required" });
    }

    if (updates.status && !isAllowedProspectStatus(updates.status)) {
      return res.status(400).json({ error: "Invalid prospect status" });
    }

    const setClause = Object.keys(updates).map((field) => `${field} = ?`).join(", ");
    await pool.query(
      `
      UPDATE prospects
      SET ${setClause}
      WHERE id = ?
      `,
      [...Object.keys(updates).map((field) => updates[field]), prospectId]
    );

    if (updates.status && updates.status !== prospect.status) {
      await recordActivity({
        prospectId,
        activityType: "status_update",
        summary: `Status changed from ${prospect.status || "Not Contacted"} to ${updates.status}`,
        metadata: {
          previous_status: prospect.status || null,
          next_status: updates.status,
        },
      });
    }

    const updatedProspect = await getProspect(prospectId);
    res.json({ prospect: updatedProspect });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Prospect update failed" });
  }
});

router.delete("/prospects/:id", async (req, res) => {
  try {
    const prospectId = req.params.id;
    const prospect = await getProspect(prospectId);

    if (!prospect) {
      return res.status(404).json({ error: "Prospect not found" });
    }

    await pool.query(
      "UPDATE prospect_import_rows SET linked_prospect_id = NULL WHERE linked_prospect_id = ?",
      [prospectId]
    );
    await pool.query("DELETE FROM followups WHERE prospect_id = ?", [prospectId]);
    await pool.query("DELETE FROM outreach_activity WHERE prospect_id = ?", [prospectId]);
    await pool.query("DELETE FROM prospects WHERE id = ?", [prospectId]);

    res.json({ success: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Prospect deletion failed" });
  }
});

router.post("/prospects/:id/score", async (req, res) => {
  try {
    const prospectId = req.params.id;
    const prospect = await getProspect(prospectId);

    if (!prospect) {
      return res.status(404).json({ error: "Prospect not found" });
    }

    const aiResult = await scoreProspect(prospect);
    const score = clampScore(aiResult.score);

    await pool.query(
      `
      UPDATE prospects
      SET fit_score = ?,
          score_reasoning = ?,
          recommended_action = ?
      WHERE id = ?
      `,
      [score, aiResult.reasoning, aiResult.recommended_action, prospectId]
    );

    await recordActivity({
      prospectId,
      activityType: "score",
      summary: `Scored ${score}`,
      body: aiResult.reasoning,
      metadata: {
        recommended_action: aiResult.recommended_action,
      },
    });

    res.json({
      score,
      reasoning: aiResult.reasoning,
      recommended_action: aiResult.recommended_action,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Prospect scoring failed" });
  }
});

router.post("/prospects/:id/outreach-drafts", async (req, res) => {
  try {
    const prospectId = req.params.id;
    const prospect = await getProspect(prospectId);

    if (!prospect) {
      return res.status(404).json({ error: "Prospect not found" });
    }

    const drafts = capDraftWords(await generateOutreachDrafts(prospect));
    const nextStatus = prospect.status === "Not Contacted" ? "Draft Ready" : prospect.status;

    await pool.query(
      `
      UPDATE prospects
      SET outreach_drafts = ?,
          status = ?
      WHERE id = ?
      `,
      [
        JSON.stringify(drafts),
        nextStatus,
        prospectId,
      ]
    );

    res.json({
      email: drafts.email,
      facebook_nextdoor: drafts.facebook_nextdoor,
      follow_up: drafts.follow_up,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Outreach draft generation failed" });
  }
});

router.post("/prospects/:id/reply-classification", async (req, res) => {
  try {
    const prospectId = req.params.id;
    const replyText = normalizeText(req.body.reply_text);
    const prospect = await getProspect(prospectId);

    if (!prospect) {
      return res.status(404).json({ error: "Prospect not found" });
    }

    if (!replyText) {
      return res.status(400).json({ error: "Reply text is required" });
    }

    const aiResult = await classifyReply({ prospect, replyText });
    const nextStatus = REPLY_CATEGORY_STATUS_MAP[aiResult.category] || prospect.status;

    await pool.query("UPDATE prospects SET status = ? WHERE id = ?", [
      nextStatus,
      prospectId,
    ]);

    await recordActivity({
      prospectId,
      activityType: "reply_classified",
      direction: "inbound",
      summary: aiResult.category,
      body: replyText,
      metadata: {
        suggested_response: aiResult.suggested_response,
        previous_status: prospect.status,
        next_status: nextStatus,
      },
    });

    res.json({
      category: aiResult.category,
      suggested_response: aiResult.suggested_response,
      status: nextStatus,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Reply classification failed" });
  }
});

router.post("/prospects/:id/activity", async (req, res) => {
  try {
    const prospectId = req.params.id;
    const prospect = await getProspect(prospectId);

    if (!prospect) {
      return res.status(404).json({ error: "Prospect not found" });
    }

    const activityType = normalizeText(req.body.activity_type) || "note";
    const direction = normalizeText(req.body.direction);
    const summary = normalizeText(req.body.summary);
    const body = normalizeText(req.body.body);

    if (!summary && !body) {
      return res.status(400).json({ error: "Activity summary or body is required" });
    }

    const activityId = await recordActivity({
      prospectId,
      activityType,
      direction,
      summary,
      body,
      metadata: req.body.metadata || null,
    });

    res.status(201).json({ activity_id: activityId });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Activity logging failed" });
  }
});

router.post("/prospects/:id/followups", async (req, res) => {
  try {
    const prospectId = req.params.id;
    const prospect = await getProspect(prospectId);

    if (!prospect) {
      return res.status(404).json({ error: "Prospect not found" });
    }

    const task = normalizeText(req.body.task);
    const dueAt = normalizeDateTime(req.body.due_at);
    const notes = normalizeText(req.body.notes);

    if (!task || !dueAt) {
      return res.status(400).json({ error: "Follow-up task and due date are required" });
    }

    const [result] = await pool.query(
      `
      INSERT INTO followups
      (prospect_id, due_at, task, notes)
      VALUES (?, ?, ?, ?)
      `,
      [prospectId, dueAt, task, notes]
    );
    const followup = await getFollowup(result.insertId);

    res.status(201).json({ followup });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Follow-up creation failed" });
  }
});

router.patch("/followups/:id", async (req, res) => {
  try {
    const followupId = req.params.id;
    const followup = await getFollowup(followupId);

    if (!followup) {
      return res.status(404).json({ error: "Follow-up not found" });
    }

    const updates = {};

    FOLLOWUP_WRITE_FIELDS.forEach((field) => {
      if (Object.prototype.hasOwnProperty.call(req.body, field)) {
        updates[field] = normalizeFollowupField(field, req.body[field]);
      }
    });

    if (req.body.complete) {
      updates.status = "Completed";
      updates.completed_at = normalizeDateTime(req.body.completed_at) || new Date();
    }

    if (updates.status && !FOLLOWUP_STATUSES.includes(updates.status)) {
      return res.status(400).json({ error: "Invalid follow-up status" });
    }

    if (updates.status === "Completed" && !updates.completed_at) {
      updates.completed_at = new Date();
    }

    if (updates.status === "Open") {
      updates.completed_at = null;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: "No follow-up fields provided" });
    }

    const setClause = Object.keys(updates).map((field) => `${field} = ?`).join(", ");
    await pool.query(
      `
      UPDATE followups
      SET ${setClause}
      WHERE id = ?
      `,
      [...Object.keys(updates).map((field) => updates[field]), followupId]
    );

    const updatedFollowup = await getFollowup(followupId);
    res.json({ followup: updatedFollowup });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Follow-up update failed" });
  }
});

module.exports = router;
