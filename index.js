const express = require("express");
const path = require("path");
const session = require("express-session");
const MySQLStore = require("express-mysql-session")(session);
const bcrypt = require("bcryptjs");
const twilio = require("twilio");
const pool = require("./db");
const sendSms = require("./twilioClient");
const generateAIReply = require("./aiClient");
const prospectRoutes = require("./prospectRoutes");
const { recordOpenAiUsage, recordSmsUsage } = require("./usageTracker");
require("dotenv").config();

const app = express();
const PORT = process.env.PORT || 3000;
const REPLY_DELAY_MS = Number(process.env.REPLY_DELAY_MS) || 15000;
const CONVERSATION_TIMEOUT_HOURS = 24;
const OPT_OUT_KEYWORDS = new Set(["STOP", "QUIT", "END", "CANCEL", "UNSUBSCRIBE"]);
const LOGIN_MAX_FAILED_ATTEMPTS = 5;
const LOGIN_LOCKOUT_MS = 15 * 60 * 1000;
const pendingReplyTimers = new Map();
const loginAttempts = new Map();
const sessionStore = new MySQLStore({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  clearExpired: true,
  checkExpirationInterval: 15 * 60 * 1000,
  expiration: 24 * 60 * 60 * 1000,
  createDatabaseTable: true,
  endConnectionOnClose: true,
  schema: {
    tableName: "sessions",
    columnNames: {
      session_id: "session_id",
      expires: "expires",
      data: "data",
    },
  },
});
app.locals.sessionStore = sessionStore;

app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: false, limit: "2mb" }));
app.use(
  session({
    store: sessionStore,
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
    },
  })
);
app.use("/dashboard-assets", express.static(path.join(__dirname, "public")));

function requireLogin(req, res, next) {
  if (req.session?.isAuthenticated) {
    return next();
  }

  const isApiRequest = req.originalUrl?.startsWith("/api");

  if (!isApiRequest && req.accepts("html")) {
    return res.redirect("/login");
  }

  return res.status(401).json({ error: "Login required" });
}

app.use("/api", requireLogin, prospectRoutes);

function getLoginRateLimitKey(req) {
  return req.ip || req.socket?.remoteAddress || "unknown";
}

function getLoginRateLimit(req) {
  const key = getLoginRateLimitKey(req);
  const entry = loginAttempts.get(key);

  if (!entry) {
    return { key, locked: false };
  }

  if (entry.lockedUntil && entry.lockedUntil > Date.now()) {
    return {
      key,
      locked: true,
      retryAfterSeconds: Math.ceil((entry.lockedUntil - Date.now()) / 1000),
    };
  }

  if (entry.lockedUntil) {
    loginAttempts.delete(key);
  }

  return { key, locked: false };
}

function recordLoginFailure(key) {
  const entry = loginAttempts.get(key) || {
    failedAttempts: 0,
    lockedUntil: null,
  };

  entry.failedAttempts += 1;

  if (entry.failedAttempts >= LOGIN_MAX_FAILED_ATTEMPTS) {
    entry.lockedUntil = Date.now() + LOGIN_LOCKOUT_MS;
  }

  loginAttempts.set(key, entry);
}

function clearLoginFailures(key) {
  loginAttempts.delete(key);
}

function verifyTwilioSignature(req, res, next) {
  const webhookBaseUrl = process.env.PUBLIC_WEBHOOK_BASE_URL;
  const signature = req.headers["x-twilio-signature"];

  if (!process.env.TWILIO_AUTH_TOKEN || !webhookBaseUrl) {
    return res.status(500).send("Twilio signature verification is not configured");
  }

  const webhookUrl = `${webhookBaseUrl.replace(/\/$/, "")}${req.originalUrl}`;
  const isValid = twilio.validateRequest(
    process.env.TWILIO_AUTH_TOKEN,
    signature,
    webhookUrl,
    req.body
  );

  if (!isValid) {
    return res.status(403).send("Invalid Twilio signature");
  }

  next();
}

function hasLeadValue(value) {
  if (value === null || value === undefined) {
    return false;
  }

  const text = String(value).trim();

  if (!text) {
    return false;
  }

  return ![
    "unknown",
    "not collected",
    "not provided",
    "n/a",
    "none",
    "null",
    "test",
    "yes",
    "no",
    "hi",
    "hey",
    "ok",
    "okay",
    "thanks",
  ].includes(text.toLowerCase());
}

function keepLeadValue(nextValue, currentValue, fallbackValue = null) {
  if (hasLeadValue(nextValue)) {
    return nextValue;
  }

  if (hasLeadValue(currentValue)) {
    return currentValue;
  }

  return fallbackValue;
}

function isOptOutMessage(message) {
  return OPT_OUT_KEYWORDS.has(String(message || "").trim().toUpperCase());
}

function isHelpMessage(message) {
  return String(message || "").trim().toUpperCase() === "HELP";
}

function createHelpReply(business) {
  return `${business.name}: This SMS assistant helps collect your request so the owner can follow up. Reply STOP to opt out.`;
}

function isClosingMessage(message) {
  return /^(thanks|thank you|thx|ty|ok|okay|sounds good|great|perfect|no|no thanks|that's all|that is all)$/i.test(
    String(message || "").trim()
  );
}

function normalizeSmsRanges(reply) {
  return String(reply || "")
    .replace(/\bMon(?:day)?\s*[\u2014\u2013-]\s*Fri(?:day)?\b/gi, "Monday through Friday")
    .replace(/\bSat(?:urday)?\s*[\u2014\u2013-]\s*Sun(?:day)?\b/gi, "Saturday through Sunday")
    .replace(/\b(\d{1,2})\s*[\u2014\u2013-]\s*(\d{1,2})\s*(AM|PM)?\b/gi, (_, start, end, period) =>
      `${start} to ${end}${period ? ` ${period}` : ""}`
    );
}

function cleanSmsReply(reply) {
  const cleanedReply = normalizeSmsRanges(reply)
    .replace(/[—–-]+/g, ",")
    .replace(/\s+/g, " ")
    .replace(/\s+,/g, ",")
    .replace(/,\s*,/g, ",")
    .trim();

  return cleanedReply || "Thanks, I will pass this along to the owner.";
}

function cleanOutboundSmsReply(reply) {
  const cleanedReply = normalizeSmsRanges(reply)
    .replace(/[\u2014\u2013-]+/g, ",")
    .replace(/\s+/g, " ")
    .replace(/\s+,/g, ",")
    .replace(/,\s*,/g, ",")
    .trim();

  return cleanedReply || "Thanks, I will pass this along to the owner.";
}

function getErrorMessage(error) {
  if (!error) {
    return "Unknown error";
  }

  return String(error.message || error).slice(0, 240);
}

async function sendFailureAlert({
  type,
  businessId,
  customerId,
  conversationId,
  leadId,
  error,
}) {
  if (!process.env.ADMIN_ALERT_PHONE) {
    return;
  }

  const alertBody = `Missed Call AI Alert

Type: ${type}
Business ID: ${businessId || "Unknown"}
Customer ID: ${customerId || "Unknown"}
Conversation ID: ${conversationId || "Unknown"}
Lead ID: ${leadId || "Unknown"}
Error: ${getErrorMessage(error)}`;

  try {
    await sendSms(process.env.ADMIN_ALERT_PHONE, alertBody);
  } catch (alertError) {
    console.error("Admin failure alert failed:", alertError.message);
  }
}

function isUrgentValue(value) {
  return /\b(urgent|emergency|asap|flood|flooding|leaking badly|water everywhere|no heat|no ac|no a\/c)\b/i.test(
    String(value || "")
  );
}

function isLeadComplete(lead, { collectUrgency = true } = {}) {
  return (
    hasLeadValue(lead.name) &&
    hasLeadValue(lead.phone) &&
    hasLeadValue(lead.service_needed) &&
    (!collectUrgency || hasLeadValue(lead.urgency)) &&
    hasLeadValue(lead.appointment_time)
  );
}

function createFallbackAiResponse({ phone, message, collectUrgency = true }) {
  return {
    reply: "Thanks for reaching out. I will pass this to the owner so they can follow up.",
    lead: {
      name: null,
      phone,
      service_needed: message,
      urgency: null,
      appointment_time: null,
      summary: message,
      address_or_service_area: null,
      missing_fields: collectUrgency
        ? ["name", "urgency", "appointment_time"]
        : ["name", "appointment_time"],
      is_urgent: isUrgentValue(message),
      is_complete: false,
    },
  };
}

function shouldNotifyOwner({ isNewLead, wasUrgent, isUrgent, wasComplete, isComplete }) {
  return isNewLead || (!wasUrgent && isUrgent) || (!wasComplete && isComplete) || wasComplete;
}

async function findReusableConversationId(customerId) {
  const [conversations] = await pool.query(
    `
    SELECT
      conversations.id,
      conversations.created_at,
      COALESCE(MAX(messages.created_at), conversations.created_at) AS last_activity_at
    FROM conversations
    LEFT JOIN messages
    ON messages.conversation_id = conversations.id
    WHERE conversations.customer_id = ?
    AND conversations.status = 'active'
    GROUP BY conversations.id
    ORDER BY conversations.id DESC
    LIMIT 1
    `,
    [customerId]
  );

  if (conversations.length === 0) {
    return null;
  }

  const conversation = conversations[0];
  const lastActivityAt = new Date(conversation.last_activity_at);
  const inactiveHours = (Date.now() - lastActivityAt.getTime()) / (1000 * 60 * 60);

  if (inactiveHours >= CONVERSATION_TIMEOUT_HOURS) {
    await pool.query("UPDATE conversations SET status = 'closed' WHERE id = ?", [
      conversation.id,
    ]);

    return null;
  }

  return conversation.id;
}

async function markCustomerOptedOut(customerId) {
  await pool.query(
    `
    UPDATE customers
    SET opted_out = 1,
        opted_out_at = NOW()
    WHERE id = ?
    `,
    [customerId]
  );
}

async function clearPendingRepliesForCustomer(customerId) {
  const [conversations] = await pool.query(
    `
    SELECT id
    FROM conversations
    WHERE customer_id = ?
    AND status = 'active'
    `,
    [customerId]
  );

  conversations.forEach((conversation) => {
    const timer = pendingReplyTimers.get(conversation.id);

    if (timer) {
      clearTimeout(timer);
      pendingReplyTimers.delete(conversation.id);
    }
  });
}

async function processPendingReply({ conversationId, leadId, business_id, phone, message, isNewLead }) {
  try {
    const [customerRows] = await pool.query(
      `
      SELECT customers.id, customers.opted_out
      FROM conversations
      JOIN customers
      ON conversations.customer_id = customers.id
      WHERE conversations.id = ?
      `,
      [conversationId]
    );

    if (customerRows[0]?.opted_out) {
      return;
    }

    const customerId = customerRows[0]?.id || null;

    const [businessRows] = await pool.query(
      "SELECT * FROM businesses WHERE id = ?",
      [business_id]
    );

    const business = businessRows[0];
    const collectUrgency = business.collect_urgency !== 0;

    const [conversationMessages] = await pool.query(
      `
      SELECT *
      FROM messages
      WHERE conversation_id = ?
      ORDER BY created_at ASC
      `,
      [conversationId]
    );

    const [existingLeadRows] = await pool.query("SELECT * FROM leads WHERE id = ?", [leadId]);
    const existingLead = existingLeadRows[0] || {};

    if (isLeadComplete(existingLead, { collectUrgency }) && isClosingMessage(message)) {
      return;
    }

    let aiResponse;

    try {
      aiResponse = await generateAIReply({
        businessName: business.name,
        services: business.services,
        businessHours: business.business_hours,
        serviceArea: business.service_area,
        ownerPhone: business.owner_phone,
        needsAddress: Boolean(business.needs_address),
        collectUrgency,
        aiRules: business.ai_rules,
        customerPhone: phone,
        conversationHistory: conversationMessages,
      });
    } catch (error) {
      console.error("OpenAI reply error:", error.message);
      await sendFailureAlert({
        type: "OpenAI failure",
        businessId: business_id,
        customerId,
        conversationId,
        leadId,
        error,
      });
      aiResponse = createFallbackAiResponse({ phone, message, collectUrgency });
      aiResponse.openai_error = error.message;
    }

    await recordOpenAiUsage({
      businessId: business_id,
      customerId,
      conversationId,
      leadId,
      usage: aiResponse.usage,
      metadata: {
        model: "gpt-5-mini",
        fallback_used: Boolean(aiResponse.openai_error),
        error_message: aiResponse.openai_error || null,
        includes_lead_extraction: true,
      },
    });

    const aiReply = cleanOutboundSmsReply(aiResponse.reply);
    const lead = aiResponse.lead;

    const leadName = keepLeadValue(lead.name, existingLead.name);
    const leadPhone = keepLeadValue(lead.phone, existingLead.phone, phone);
    const leadService = keepLeadValue(lead.service_needed, existingLead.service_needed);
    const leadUrgency = keepLeadValue(lead.urgency, existingLead.urgency);
    const leadAppointmentTime = keepLeadValue(
      lead.appointment_time,
      existingLead.appointment_time
    );
    const leadSummary = keepLeadValue(lead.summary, existingLead.summary);
    const leadAddress = keepLeadValue(
      lead.address_or_service_area,
      existingLead.address_or_service_area
    );
    const wasUrgent = Boolean(existingLead.is_urgent) || isUrgentValue(existingLead.urgency);
    const leadIsUrgent = Boolean(lead.is_urgent) || wasUrgent || isUrgentValue(leadUrgency);
    const wasComplete =
      Boolean(existingLead.is_complete) || isLeadComplete(existingLead, { collectUrgency });
    const leadIsComplete =
      Boolean(lead.is_complete) ||
      wasComplete ||
      isLeadComplete(
        {
          name: leadName,
          phone: leadPhone,
          service_needed: leadService,
          urgency: leadUrgency,
          appointment_time: leadAppointmentTime,
        },
        { collectUrgency }
      );

    await pool.query(
      `
      UPDATE leads
      SET name = ?,
          phone = ?,
          service_needed = ?,
          urgency = ?,
          appointment_time = ?,
          summary = ?,
          address_or_service_area = ?,
          is_urgent = ?,
          is_complete = ?
      WHERE id = ?
      `,
      [
        leadName,
        leadPhone,
        leadService,
        leadUrgency,
        leadAppointmentTime,
        leadSummary,
        leadAddress,
        leadIsUrgent ? 1 : 0,
        leadIsComplete ? 1 : 0,
        leadId,
      ]
    );

    await pool.query(
      `
      INSERT INTO messages
      (conversation_id, sender, message)
      VALUES (?, 'ai', ?)
      `,
      [conversationId, aiReply]
    );

    let customerSmsResult;

    try {
      customerSmsResult = await sendSms(phone, aiReply);
    } catch (error) {
      await sendFailureAlert({
        type: "Customer SMS send failure",
        businessId: business_id,
        customerId,
        conversationId,
        leadId,
        error,
      });

      throw error;
    }

    await recordSmsUsage({
      businessId: business_id,
      customerId,
      conversationId,
      leadId,
      eventType: "sms_outbound_customer",
      body: aiReply,
      providerSegments: customerSmsResult.numSegments,
      metadata: {
        to: phone,
        sid: customerSmsResult.sid || null,
      },
    });

    const ownerNotificationTitle = leadIsUrgent ? "URGENT LEAD" : "New Lead";

    const ownerNotification = `
${ownerNotificationTitle}

Name: ${leadName || "Unknown"}
Phone: ${leadPhone || phone}
Issue: ${leadService || "Unknown"}
Urgency: ${leadUrgency || "Unknown"}
Preferred Time: ${leadAppointmentTime || "Unknown"}
Address or Area: ${leadAddress || "Unknown"}
Summary: ${leadSummary || "Unknown"}
Conversation ID: ${conversationId}
`;

    if (
      business.owner_phone &&
      shouldNotifyOwner({
        isNewLead,
        wasUrgent,
        isUrgent: leadIsUrgent,
        wasComplete,
        isComplete: leadIsComplete,
      })
    ) {
      let ownerSmsResult;

      try {
        ownerSmsResult = await sendSms(business.owner_phone, ownerNotification);
      } catch (error) {
        await sendFailureAlert({
          type: "Owner notification failure",
          businessId: business_id,
          customerId,
          conversationId,
          leadId,
          error,
        });

        throw error;
      }

      await recordSmsUsage({
        businessId: business_id,
        customerId,
        conversationId,
        leadId,
        eventType: "sms_outbound_owner",
        body: ownerNotification,
        providerSegments: ownerSmsResult.numSegments,
        metadata: {
          to: business.owner_phone,
          sid: ownerSmsResult.sid || null,
        },
      });
    }
  } catch (error) {
    console.error("Pending SMS reply error:", error.message);
    console.error("Twilio error code:", error.code);
    console.error("More info:", error.moreInfo);
  }
}

function schedulePendingReply(replyData) {
  const existingTimer = pendingReplyTimers.get(replyData.conversationId);

  if (existingTimer) {
    clearTimeout(existingTimer);
  }

  const timer = setTimeout(() => {
    pendingReplyTimers.delete(replyData.conversationId);
    processPendingReply(replyData);
  }, REPLY_DELAY_MS);

  pendingReplyTimers.set(replyData.conversationId, timer);
}

app.get("/", (req, res) => {
  res.send("Missed Call AI backend is running");
});

app.get("/login", (req, res) => {
  if (req.session?.isAuthenticated) {
    return res.redirect("/dashboard");
  }

  res.sendFile(path.join(__dirname, "public", "login.html"));
});

app.post("/login", async (req, res) => {
  const loginRateLimit = getLoginRateLimit(req);

  if (loginRateLimit.locked) {
    res.set("Retry-After", String(loginRateLimit.retryAfterSeconds));
    return res.status(429).send("Too many login attempts. Try again later.");
  }

  const { username, password } = req.body;
  const usernameMatches = username === process.env.ADMIN_USERNAME;
  const passwordMatches =
    process.env.ADMIN_PASSWORD_HASH &&
    (await bcrypt.compare(String(password || ""), process.env.ADMIN_PASSWORD_HASH));

  if (!usernameMatches || !passwordMatches) {
    recordLoginFailure(loginRateLimit.key);
    return res.status(401).sendFile(path.join(__dirname, "public", "login.html"));
  }

  clearLoginFailures(loginRateLimit.key);
  req.session.isAuthenticated = true;
  res.redirect("/dashboard");
});

app.post("/logout", requireLogin, (req, res) => {
  req.session.destroy(() => {
    res.redirect("/login");
  });
});

app.get("/dashboard", requireLogin, (req, res) => {
  res.sendFile(path.join(__dirname, "public", "dashboard.html"));
});

app.get("/api/dashboard", requireLogin, async (req, res) => {
  try {
    const [[stats]] = await pool.query(
      `
      SELECT
        (SELECT COUNT(*) FROM conversations) AS total_conversations,
        (SELECT COUNT(*) FROM leads) AS total_leads,
        (SELECT COUNT(*) FROM leads WHERE DATE(created_at) = CURDATE()) AS leads_today,
        (SELECT COUNT(*) FROM businesses) AS active_businesses
      `
    );

    const [leads] = await pool.query(
      `
      SELECT
        leads.*,
        customers.name AS customer_name,
        customers.phone AS customer_phone
      FROM leads
      LEFT JOIN customers
      ON leads.customer_id = customers.id
      ORDER BY leads.created_at DESC
      LIMIT 100
      `
    );

    const [conversations] = await pool.query(
      `
      SELECT
        conversations.id,
        conversations.status,
        conversations.created_at,
        customers.name AS customer_name,
        customers.phone AS customer_phone,
        latest_messages.message AS last_message,
        latest_messages.created_at AS last_message_at
      FROM conversations
      LEFT JOIN customers
      ON conversations.customer_id = customers.id
      LEFT JOIN (
        SELECT messages.*
        FROM messages
        JOIN (
          SELECT conversation_id, MAX(id) AS last_message_id
          FROM messages
          WHERE sender = 'customer'
          GROUP BY conversation_id
        ) latest
        ON messages.id = latest.last_message_id
      ) latest_messages
      ON conversations.id = latest_messages.conversation_id
      ORDER BY COALESCE(latest_messages.created_at, conversations.created_at) DESC
      LIMIT 100
      `
    );

    const [messages] = await pool.query(
      `
      SELECT *
      FROM messages
      ORDER BY created_at ASC
      `
    );

    const [businesses] = await pool.query("SELECT * FROM businesses ORDER BY id ASC");

    res.json({
      stats,
      leads,
      conversations,
      messages,
      businesses,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Dashboard data failed" });
  }
});

app.patch("/api/leads/:leadId/status", requireLogin, async (req, res) => {
  try {
    const leadId = req.params.leadId;
    const { status } = req.body;
    const allowedStatuses = ["New", "Contacted", "Closed"];

    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({ error: "Invalid status" });
    }

    await pool.query("UPDATE leads SET status = ? WHERE id = ?", [status, leadId]);

    res.json({ success: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Database error" });
  }
});

app.delete("/api/leads/:leadId", requireLogin, async (req, res) => {
  try {
    const leadId = req.params.leadId;
    const [[lead]] = await pool.query("SELECT * FROM leads WHERE id = ?", [leadId]);

    if (!lead) {
      return res.status(404).json({ error: "Lead not found" });
    }

    if (lead.conversation_id) {
      const timer = pendingReplyTimers.get(lead.conversation_id);

      if (timer) {
        clearTimeout(timer);
        pendingReplyTimers.delete(lead.conversation_id);
      }
    }

    await pool.query("DELETE FROM usage_events WHERE lead_id = ?", [leadId]);
    await pool.query("DELETE FROM leads WHERE id = ?", [leadId]);

    res.json({ success: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Lead deletion failed" });
  }
});

app.patch("/api/businesses/:businessId", requireLogin, async (req, res) => {
  try {
    const businessId = req.params.businessId;
    const {
      name,
      services,
      business_hours,
      service_area,
      ai_rules,
      owner_phone,
      needs_address,
      collect_urgency,
    } = req.body;

    await pool.query(
      `
      UPDATE businesses
      SET name = ?,
          services = ?,
          business_hours = ?,
          service_area = ?,
          ai_rules = ?,
          owner_phone = ?,
          needs_address = ?,
          collect_urgency = ?
      WHERE id = ?
      `,
      [
        name,
        services,
        business_hours,
        service_area,
        ai_rules,
        owner_phone,
        needs_address ? 1 : 0,
        Number(collect_urgency) ? 1 : 0,
        businessId,
      ]
    );

    res.json({ success: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Database error" });
  }
});

app.get("/businesses", requireLogin, async (req, res) => {
  try {
    const [rows] = await pool.query("SELECT * FROM businesses");
    res.json(rows);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Database error" });
  }
});

app.get("/customers", requireLogin, async (req, res) => {
  try {
    const [rows] = await pool.query("SELECT * FROM customers");
    res.json(rows);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Database error" });
  }
});

app.post("/customers", requireLogin, async (req, res) => {
  try {
    const { business_id, name, phone } = req.body;

    const [result] = await pool.query(
      `
      INSERT INTO customers
      (business_id, name, phone)
      VALUES (?, ?, ?)
      `,
      [business_id, name, phone]
    );

    res.json({
      success: true,
      customerId: result.insertId,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Database error" });
  }
});

app.get("/leads", requireLogin, async (req, res) => {
  try {
    const [rows] = await pool.query("SELECT * FROM leads");

    res.json(rows);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Database error" });
  }
});

app.post("/leads", requireLogin, async (req, res) => {
  try {
    const {
      customer_id,
      conversation_id,
      name,
      phone,
      service_needed,
      urgency,
      appointment_time,
      summary,
      address_or_service_area,
      is_urgent,
      is_complete,
      status,
    } = req.body;

    const [result] = await pool.query(
      `
      INSERT INTO leads
      (customer_id, conversation_id, name, phone, service_needed, urgency, appointment_time, summary, address_or_service_area, is_urgent, is_complete, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        customer_id,
        conversation_id,
        name,
        phone,
        service_needed,
        urgency,
        appointment_time,
        summary,
        address_or_service_area,
        is_urgent ? 1 : 0,
        is_complete ? 1 : 0,
        status,
      ]
    );

    res.json({
      success: true,
      leadId: result.insertId,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Database error" });
  }
});

app.get("/conversations", requireLogin, async (req, res) => {
  try {
    const [rows] = await pool.query("SELECT * FROM conversations");
    res.json(rows);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Database error" });
  }
});

app.delete("/api/conversations/:conversationId", requireLogin, async (req, res) => {
  try {
    const conversationId = req.params.conversationId;
    const [[conversation]] = await pool.query("SELECT * FROM conversations WHERE id = ?", [
      conversationId,
    ]);

    if (!conversation) {
      return res.status(404).json({ error: "Conversation not found" });
    }

    const timer = pendingReplyTimers.get(Number(conversationId));

    if (timer) {
      clearTimeout(timer);
      pendingReplyTimers.delete(Number(conversationId));
    }

    const [leads] = await pool.query("SELECT id FROM leads WHERE conversation_id = ?", [
      conversationId,
    ]);
    const leadIds = leads.map((lead) => lead.id);

    if (leadIds.length > 0) {
      await pool.query("DELETE FROM usage_events WHERE lead_id IN (?)", [leadIds]);
    }

    await pool.query("DELETE FROM usage_events WHERE conversation_id = ?", [conversationId]);
    await pool.query("DELETE FROM messages WHERE conversation_id = ?", [conversationId]);
    await pool.query("DELETE FROM leads WHERE conversation_id = ?", [conversationId]);
    await pool.query("DELETE FROM conversations WHERE id = ?", [conversationId]);

    res.json({ success: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Conversation deletion failed" });
  }
});

app.get("/messages", requireLogin, async (req, res) => {
  try {
    const [rows] = await pool.query("SELECT * FROM messages");
    res.json(rows);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Database error" });
  }
});

app.post("/messages", requireLogin, async (req, res) => {
  try {
    const { conversation_id, sender, message } = req.body;

    const [result] = await pool.query(
      `
      INSERT INTO messages
      (conversation_id, sender, message)
      VALUES (?, ?, ?)
      `,
      [conversation_id, sender, message]
    );

    res.json({
      success: true,
      messageId: result.insertId,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Database error" });
  }
});

app.post("/incoming-text", requireLogin, async (req, res) => {
  try {
    const { business_id, phone, message } = req.body;

    const [customers] = await pool.query(
      `
      SELECT *
      FROM customers
      WHERE business_id = ?
      AND phone = ?
      `,
      [business_id, phone]
    );

    let customerId;

    if (customers.length === 0) {
      const [newCustomer] = await pool.query(
        `
        INSERT INTO customers
        (business_id, phone)
        VALUES (?, ?)
        `,
        [business_id, phone]
      );

      customerId = newCustomer.insertId;
    } else {
      customerId = customers[0].id;
    }

    if (isOptOutMessage(message)) {
      await markCustomerOptedOut(customerId);
      await clearPendingRepliesForCustomer(customerId);
      await recordSmsUsage({
        businessId: business_id,
        customerId,
        eventType: "sms_inbound",
        body: message,
        providerSegments: req.body.NumSegments,
        metadata: {
          from: phone,
          to: req.body.To || null,
          sid: req.body.MessageSid || null,
          opt_out: true,
        },
      });
      return res.status(200).send("Customer opted out");
    }

    if (customers[0]?.opted_out) {
      await recordSmsUsage({
        businessId: business_id,
        customerId,
        eventType: "sms_inbound",
        body: message,
        providerSegments: req.body.NumSegments,
        metadata: {
          from: phone,
          to: req.body.To || null,
          sid: req.body.MessageSid || null,
          already_opted_out: true,
        },
      });
      return res.status(200).send("Customer opted out");
    }

    let conversationId = await findReusableConversationId(customerId);

    if (!conversationId) {
      const [newConversation] = await pool.query(
        `
        INSERT INTO conversations
        (customer_id, status)
        VALUES (?, 'active')
        `,
        [customerId]
      );

      conversationId = newConversation.insertId;
    }

    const [newMessage] = await pool.query(
      `
      INSERT INTO messages
      (conversation_id, sender, message)
      VALUES (?, 'customer', ?)
      `,
      [conversationId, message]
    );

    const aiReply =
      "Thanks for reaching out. Can I get your name and what service you need?";

    const [aiMessage] = await pool.query(
      `
      INSERT INTO messages
      (conversation_id, sender, message)
      VALUES (?, 'ai', ?)
      `,
      [conversationId, aiReply]
    );

    const ownerNotification = `
New lead for Business ${business_id}

Customer Phone: ${phone}

Message:
${message}

AI Reply:
${aiReply}
`;

    res.json({
      success: true,
      customerId,
      conversationId,
      customerMessageId: newMessage.insertId,
      aiMessageId: aiMessage.insertId,
      aiReply,
      ownerNotification,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Incoming text failed" });
  }
});

app.get("/messages/:conversationId", requireLogin, async (req, res) => {
  try {
    const conversationId = req.params.conversationId;

    const [rows] = await pool.query(
      `
      SELECT *
      FROM messages
      WHERE conversation_id = ?
      ORDER BY created_at ASC
      `,
      [conversationId]
    );

    res.json(rows);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Database error" });
  }
});

app.get("/conversation/:conversationId", requireLogin, async (req, res) => {
  try {
    const conversationId = req.params.conversationId;

    const [conversationRows] = await pool.query(
      `
      SELECT 
        conversations.id AS conversation_id,
        conversations.status,
        conversations.ai_summary,
        conversations.created_at AS conversation_created_at,
        customers.id AS customer_id,
        customers.name AS customer_name,
        customers.phone AS customer_phone
      FROM conversations
      JOIN customers
      ON conversations.customer_id = customers.id
      WHERE conversations.id = ?
      `,
      [conversationId]
    );

    if (conversationRows.length === 0) {
      return res.status(404).json({
        error: "Conversation not found",
      });
    }

    const [messages] = await pool.query(
      `
      SELECT id, sender, message, created_at
      FROM messages
      WHERE conversation_id = ?
      ORDER BY created_at ASC
      `,
      [conversationId]
    );

    res.json({
      conversation: conversationRows[0],
      messages,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Database error" });
  }
});

app.get("/customers/:customerId/conversations", requireLogin, async (req, res) => {
  try {
    const customerId = req.params.customerId;

    const [rows] = await pool.query(
      `
      SELECT *
      FROM conversations
      WHERE customer_id = ?
      ORDER BY created_at DESC
      `,
      [customerId]
    );

    res.json(rows);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Database error" });
  }
});

app.post("/incoming-sms", verifyTwilioSignature, async (req, res) => {
  try {
    const phone = req.body.From;
    const twilioNumber = req.body.To;
    const message = req.body.Body;

    const [businessRows] = await pool.query(
      `
      SELECT *
      FROM businesses
      WHERE business_phone = ?
      LIMIT 1
      `,
      [twilioNumber]
    );

    if (businessRows.length === 0) {
      return res.status(404).send("Business not found");
    }

    const business = businessRows[0];
    const business_id = business.id;

    const [customers] = await pool.query(
      `
      SELECT *
      FROM customers
      WHERE business_id = ?
      AND phone = ?
      `,
      [business_id, phone]
    );

    let customerId;

    if (customers.length === 0) {
      const [newCustomer] = await pool.query(
        `
        INSERT INTO customers
        (business_id, phone)
        VALUES (?, ?)
        `,
        [business_id, phone]
      );

      customerId = newCustomer.insertId;
    } else {
      customerId = customers[0].id;
    }

    if (isOptOutMessage(message)) {
      await markCustomerOptedOut(customerId);
      await clearPendingRepliesForCustomer(customerId);
      await recordSmsUsage({
        businessId: business_id,
        customerId,
        eventType: "sms_inbound",
        body: message,
        providerSegments: req.body.NumSegments,
        metadata: {
          from: phone,
          to: req.body.To || null,
          sid: req.body.MessageSid || null,
          opt_out: true,
        },
      });
      return res.status(200).send("Customer opted out");
    }

    if (customers[0]?.opted_out) {
      await recordSmsUsage({
        businessId: business_id,
        customerId,
        eventType: "sms_inbound",
        body: message,
        providerSegments: req.body.NumSegments,
        metadata: {
          from: phone,
          to: req.body.To || null,
          sid: req.body.MessageSid || null,
          already_opted_out: true,
        },
      });
      return res.status(200).send("Customer opted out");
    }

    if (isHelpMessage(message)) {
      const helpReply = createHelpReply(business);

      await recordSmsUsage({
        businessId: business_id,
        customerId,
        eventType: "sms_inbound",
        body: message,
        providerSegments: req.body.NumSegments,
        metadata: {
          from: phone,
          to: req.body.To || null,
          sid: req.body.MessageSid || null,
          help: true,
        },
      });

      let helpSmsResult;

      try {
        helpSmsResult = await sendSms(phone, helpReply);
      } catch (error) {
        await sendFailureAlert({
          type: "Customer SMS send failure",
          businessId: business_id,
          customerId,
          error,
        });

        throw error;
      }

      await recordSmsUsage({
        businessId: business_id,
        customerId,
        eventType: "sms_outbound_customer",
        body: helpReply,
        providerSegments: helpSmsResult.numSegments,
        metadata: {
          to: phone,
          sid: helpSmsResult.sid || null,
          help: true,
        },
      });

      return res.status(200).send("Help response sent");
    }

    let conversationId = await findReusableConversationId(customerId);

    if (!conversationId) {
      const [newConversation] = await pool.query(
        `
        INSERT INTO conversations
        (customer_id, status)
        VALUES (?, 'active')
        `,
        [customerId]
      );

      conversationId = newConversation.insertId;
    }

    const [newMessage] = await pool.query(
      `
      INSERT INTO messages
      (conversation_id, sender, message)
      VALUES (?, 'customer', ?)
      `,
      [conversationId, message]
    );

    const [existingLeads] = await pool.query(
      `
      SELECT id
      FROM leads
      WHERE conversation_id = ?
      ORDER BY id DESC
      LIMIT 1
      `,
      [conversationId]
    );

    let leadId;
    let isNewLead = false;

    if (existingLeads.length > 0) {
      leadId = existingLeads[0].id;
    } else {
      isNewLead = true;
      const [leadResult] = await pool.query(
        `
        INSERT INTO leads
        (customer_id, conversation_id, phone, service_needed, is_urgent, is_complete, status)
        VALUES (?, ?, ?, ?, ?, 0, 'New')
        `,
        [customerId, conversationId, phone, message, isUrgentValue(message) ? 1 : 0]
      );

      leadId = leadResult.insertId;
    }

    await recordSmsUsage({
      businessId: business_id,
      customerId,
      conversationId,
      leadId,
      eventType: "sms_inbound",
      body: message,
      providerSegments: req.body.NumSegments,
      metadata: {
        from: phone,
        to: req.body.To || null,
        sid: req.body.MessageSid || null,
      },
    });

    schedulePendingReply({
      conversationId,
      leadId,
      business_id,
      phone,
      message,
      isNewLead,
    });

    res.status(200).send("SMS received");
  } catch (error) {
    console.error("Incoming SMS error:", error.message);
    console.error("Twilio error code:", error.code);
    console.error("More info:", error.moreInfo);

    res.status(500).json({
      error: "SMS failed",
      message: error.message,
      code: error.code,
      moreInfo: error.moreInfo,
    });
  }
});

app.get("/leads/:leadId", requireLogin, async (req, res) => {
  try {
    const leadId = req.params.leadId;

    const [leadRows] = await pool.query(
      `
      SELECT
        leads.id AS lead_id,
        leads.customer_id,
        leads.conversation_id,
        leads.name,
        leads.phone,
        leads.service_needed,
        leads.urgency,
        leads.appointment_time,
        leads.summary,
        leads.address_or_service_area,
        leads.is_urgent,
        leads.is_complete,
        leads.status,
        leads.created_at AS lead_created_at,
        customers.phone AS customer_phone
      FROM leads
      JOIN customers
      ON leads.customer_id = customers.id
      WHERE leads.id = ?
      `,
      [leadId]
    );

    if (leadRows.length === 0) {
      return res.status(404).json({
        error: "Lead not found",
      });
    }

    const lead = leadRows[0];

    const [messages] = await pool.query(
      `
      SELECT id, sender, message, created_at
      FROM messages
      WHERE conversation_id = ?
      ORDER BY created_at ASC
      `,
      [lead.conversation_id]
    );

    res.json({
      lead,
      messages,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      error: "Database error",
    });
  }
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
}

module.exports = app;
