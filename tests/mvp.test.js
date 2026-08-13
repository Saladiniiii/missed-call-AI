const assert = require("node:assert/strict");
const test = require("node:test");
const twilio = require("twilio");

process.env.NODE_ENV = "test";
process.env.REPLY_DELAY_MS = "75";
process.env.TWILIO_AUTH_TOKEN = process.env.TWILIO_AUTH_TOKEN || "test_auth_token";
process.env.ADMIN_ALERT_PHONE = process.env.ADMIN_ALERT_PHONE || "+15550009999";

const TEST_OWNER_PHONE = "+15550000000";
const TEST_BUSINESS_PHONE = "+15551112222";
const testPhones = new Set();
const twilioCalls = [];
const aiCalls = [];

let aiHandler = defaultAiHandler;
let twilioHandler = defaultTwilioHandler;

require.cache[require.resolve("../twilioClient")] = {
  exports: async (to, body) => twilioHandler(to, body),
};

require.cache[require.resolve("../aiClient")] = {
  exports: async (input) => {
    aiCalls.push(input);
    return aiHandler(input);
  },
};

const app = require("../index");
const pool = require("../db");

let server;
let baseUrl;
let originalBusiness = null;
let createdBusiness = false;
let phoneCounter = 0;

function defaultLead(input, overrides = {}) {
  return {
    name: "MVP Test Customer",
    phone: input.customerPhone,
    service_needed: "Water heater leaking",
    urgency: "Medium",
    appointment_time: "Today afternoon",
    summary: "Customer needs help with a leaking water heater.",
    address_or_service_area: null,
    missing_fields: [],
    is_urgent: false,
    is_complete: true,
    ...overrides,
  };
}

async function defaultAiHandler(input) {
  return {
    reply: "Thanks, I will pass this to the owner.",
    lead: defaultLead(input),
  };
}

async function defaultTwilioHandler(to, body) {
  twilioCalls.push({ to, body });

  if (!to) {
    throw new Error("Mock Twilio missing recipient");
  }

  return { sid: "SM_MOCK_TEST" };
}

function resetMocks() {
  twilioCalls.length = 0;
  aiCalls.length = 0;
  aiHandler = defaultAiHandler;
  twilioHandler = defaultTwilioHandler;
}

function createTestPhone() {
  phoneCounter += 1;
  const phone = `+1555${String(Date.now()).slice(-6)}${String(phoneCounter).padStart(2, "0")}`;
  testPhones.add(phone);
  return phone;
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(assertion, timeoutMs = 4000) {
  const startedAt = Date.now();
  let lastError;

  while (Date.now() - startedAt < timeoutMs) {
    try {
      return await assertion();
    } catch (error) {
      lastError = error;
      await wait(50);
    }
  }

  throw lastError;
}

async function postIncomingSms(phone, body) {
  const webhookUrl = `${baseUrl}/incoming-sms`;
  const params = {
    From: phone,
    To: TEST_BUSINESS_PHONE,
    Body: body,
  };
  const signature = twilio.getExpectedTwilioSignature(
    process.env.TWILIO_AUTH_TOKEN,
    webhookUrl,
    params
  );

  return fetch(`${baseUrl}/incoming-sms`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "X-Twilio-Signature": signature,
    },
    body: new URLSearchParams(params),
  });
}

async function getRecords(phone) {
  const [customers] = await pool.query("SELECT * FROM customers WHERE phone = ?", [phone]);
  const customer = customers[0] || null;

  if (!customer) {
    return {
      customer: null,
      conversations: [],
      conversation: null,
      messages: [],
      leads: [],
      lead: null,
      usageEvents: [],
    };
  }

  const [conversations] = await pool.query(
    "SELECT * FROM conversations WHERE customer_id = ? ORDER BY id ASC",
    [customer.id]
  );
  const conversation = conversations[conversations.length - 1] || null;

  if (!conversation) {
    const [usageEvents] = await pool.query(
      "SELECT * FROM usage_events WHERE customer_id = ? ORDER BY id ASC",
      [customer.id]
    );

    return {
      customer,
      conversations,
      conversation: null,
      messages: [],
      leads: [],
      lead: null,
      usageEvents,
    };
  }

  const [messages] = await pool.query(
    "SELECT * FROM messages WHERE conversation_id = ? ORDER BY id ASC",
    [conversation.id]
  );
  const [leads] = await pool.query("SELECT * FROM leads WHERE conversation_id = ?", [
    conversation.id,
  ]);
  const [usageEvents] = await pool.query(
    "SELECT * FROM usage_events WHERE customer_id = ? OR conversation_id = ? ORDER BY id ASC",
    [customer.id, conversation.id]
  );

  return {
    customer,
    conversations,
    conversation,
    messages,
    leads,
    lead: leads[0] || null,
    usageEvents,
  };
}

async function cleanupPhone(phone) {
  const [customers] = await pool.query("SELECT id FROM customers WHERE phone = ?", [phone]);

  if (customers.length === 0) {
    return;
  }

  const customerIds = customers.map((customer) => customer.id);
  const [conversations] = await pool.query(
    "SELECT id FROM conversations WHERE customer_id IN (?)",
    [customerIds]
  );
  const conversationIds = conversations.map((conversation) => conversation.id);

  if (conversationIds.length > 0) {
    await pool.query("DELETE FROM usage_events WHERE conversation_id IN (?)", [conversationIds]);
    await pool.query("DELETE FROM messages WHERE conversation_id IN (?)", [conversationIds]);
    await pool.query("DELETE FROM leads WHERE conversation_id IN (?)", [conversationIds]);
    await pool.query("DELETE FROM conversations WHERE id IN (?)", [conversationIds]);
  }

  await pool.query("DELETE FROM usage_events WHERE customer_id IN (?)", [customerIds]);
  await pool.query("DELETE FROM customers WHERE id IN (?)", [customerIds]);
}

async function cleanupTestData() {
  for (const phone of testPhones) {
    await cleanupPhone(phone);
  }
}

async function ensureBusinessExists() {
  const [rows] = await pool.query("SELECT * FROM businesses WHERE id = 1");

  if (rows.length === 0) {
    createdBusiness = true;
    await pool.query(
      `
      INSERT INTO businesses
      (id, name, owner_phone, business_phone, services, business_hours, service_area, ai_rules, needs_address, collect_urgency)
      VALUES (1, 'MVP Test Business', ?, ?, 'Water heaters, leak repair', 'Test hours', 'Test area', 'Test AI rules', 0, 1)
      `,
      [TEST_OWNER_PHONE, TEST_BUSINESS_PHONE]
    );
    return;
  }

  originalBusiness = rows[0];
}

async function configureBusiness({
  ownerPhone = TEST_OWNER_PHONE,
  needsAddress = 0,
  collectUrgency = 1,
} = {}) {
  await pool.query(
    `
    UPDATE businesses
    SET name = 'MVP Test Business',
        owner_phone = ?,
        business_phone = ?,
        services = 'Water heaters, leak repair, drain cleaning',
        business_hours = 'Monday Friday 8am to 5pm',
        service_area = 'Test service area',
        ai_rules = 'Test AI rules',
        needs_address = ?,
        collect_urgency = ?
    WHERE id = 1
    `,
    [ownerPhone, TEST_BUSINESS_PHONE, needsAddress ? 1 : 0, collectUrgency ? 1 : 0]
  );
}

async function restoreBusiness() {
  if (createdBusiness) {
    await pool.query("DELETE FROM businesses WHERE id = 1");
    return;
  }

  if (!originalBusiness) {
    return;
  }

  await pool.query(
    `
    UPDATE businesses
    SET name = ?,
        owner_phone = ?,
        business_phone = ?,
        services = ?,
        business_hours = ?,
        service_area = ?,
        ai_rules = ?,
        needs_address = ?,
        collect_urgency = ?
    WHERE id = 1
    `,
    [
      originalBusiness.name,
      originalBusiness.owner_phone,
      originalBusiness.business_phone,
      originalBusiness.services,
      originalBusiness.business_hours,
      originalBusiness.service_area,
      originalBusiness.ai_rules,
      originalBusiness.needs_address,
      originalBusiness.collect_urgency,
    ]
  );
}

async function assertBasicRecords(phone, expected = {}) {
  return waitFor(async () => {
    const records = await getRecords(phone);

    assert.ok(records.customer);
    assert.equal(records.conversations.length, expected.conversations || 1);
    assert.ok(records.conversation);
    assert.ok(records.lead);
    assert.equal(records.messages.filter((message) => message.sender === "customer").length, expected.customerMessages || 1);
    assert.equal(records.messages.filter((message) => message.sender === "ai").length, expected.aiMessages || 1);
    assert.ok(records.usageEvents.some((event) => event.event_type === "sms_inbound"));
    assert.ok(records.usageEvents.some((event) => event.event_type === "openai_reply"));

    if (expected.smsOutboundCustomer !== false) {
      assert.ok(records.usageEvents.some((event) => event.event_type === "sms_outbound_customer"));
    }

    return records;
  });
}

test.before(async () => {
  await ensureBusinessExists();
  await configureBusiness();

  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  process.env.PUBLIC_WEBHOOK_BASE_URL = baseUrl;
});

test.beforeEach(async () => {
  resetMocks();
  await configureBusiness();
});

test.after(async () => {
  await cleanupTestData();
  await restoreBusiness();
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  await app.locals.sessionStore.close();
  await pool.end();
});

test("1. Normal lead", async () => {
  const phone = createTestPhone();

  aiHandler = async (input) => ({
    reply: "Thanks, I will pass this to the owner.",
    lead: defaultLead(input, {
      name: "Normal Test",
      service_needed: "Water heater repair",
      urgency: "Medium",
      appointment_time: "Tomorrow morning",
      is_urgent: false,
      is_complete: true,
    }),
  });

  const response = await postIncomingSms(phone, "My water heater broke");
  assert.equal(response.status, 200);

  const records = await assertBasicRecords(phone);
  assert.equal(records.lead.name, "Normal Test");
  assert.equal(records.lead.service_needed, "Water heater repair");
  assert.equal(Number(records.lead.is_complete), 1);
  assert.equal(aiCalls.length, 1);
  assert.equal(twilioCalls.length, 2);
});

test("2. Urgent lead", async () => {
  const phone = createTestPhone();

  aiHandler = async (input) => ({
    reply: "I understand. I will notify the owner right away.",
    lead: defaultLead(input, {
      name: "Urgent Test",
      service_needed: "Pipe leaking badly",
      urgency: "Emergency",
      appointment_time: "As soon as possible",
      summary: "Customer has a pipe leaking badly and needs urgent help.",
      is_urgent: true,
      is_complete: true,
    }),
  });

  await postIncomingSms(phone, "Water is leaking badly and this is an emergency");

  const records = await assertBasicRecords(phone);
  assert.equal(Number(records.lead.is_urgent), 1);
  assert.ok(twilioCalls.some((call) => call.body.includes("URGENT LEAD")));
});

test("3. Angry customer", async () => {
  const phone = createTestPhone();

  aiHandler = async (input) => ({
    reply: "I am sorry about that. What service do you need help with?",
    lead: defaultLead(input, {
      name: null,
      service_needed: null,
      urgency: "Upset customer",
      appointment_time: null,
      summary: "Customer is upset after calling and not getting an answer.",
      missing_fields: ["name", "service_needed", "appointment_time"],
      is_complete: false,
    }),
  });

  await postIncomingSms(phone, "I called twice and nobody answered");

  const records = await assertBasicRecords(phone);
  assert.equal(records.lead.summary, "Customer is upset after calling and not getting an answer.");
  assert.ok(twilioCalls.some((call) => call.to === phone && call.body.includes("sorry")));
});

test("4. Outside service request", async () => {
  const phone = createTestPhone();

  aiHandler = async (input) => ({
    reply: "Thanks, I will pass that to the owner so they can review it.",
    lead: defaultLead(input, {
      name: "Outside Test",
      service_needed: "AC repair",
      urgency: "Medium",
      appointment_time: "Today",
      summary: "Customer asked for AC repair, which may be outside listed services.",
      is_complete: true,
    }),
  });

  await postIncomingSms(phone, "My AC stopped working");

  const records = await assertBasicRecords(phone);
  assert.equal(records.lead.service_needed, "AC repair");
  assert.ok(twilioCalls.some((call) => call.to === phone && call.body.includes("owner")));
});

test("5. Fast replies", async () => {
  const phone = createTestPhone();

  aiHandler = async (input) => {
    assert.equal(input.conversationHistory.filter((message) => message.sender === "customer").length, 3);

    return {
      reply: "Thanks, I will pass this to the owner.",
      lead: defaultLead(input, {
        name: "Fast Reply Test",
        service_needed: "Sink leaking",
        urgency: "High",
        appointment_time: "Today",
        summary: "Customer sent multiple quick texts about an urgent sink leak.",
        is_urgent: true,
        is_complete: true,
      }),
    };
  };

  await postIncomingSms(phone, "Hi");
  await postIncomingSms(phone, "My sink is leaking");
  await postIncomingSms(phone, "It is urgent");

  const records = await assertBasicRecords(phone, { customerMessages: 3, aiMessages: 1 });
  assert.equal(aiCalls.length, 1);
  assert.equal(records.messages.length, 4);
  assert.equal(records.lead.service_needed, "Sink leaking");
});

test("6. One-word unclear replies", async () => {
  const phone = createTestPhone();

  aiHandler = async (input) => ({
    reply: "What service do you need help with?",
    lead: defaultLead(input, {
      name: null,
      service_needed: null,
      urgency: null,
      appointment_time: null,
      summary: null,
      missing_fields: ["name", "service_needed", "urgency", "appointment_time"],
      is_urgent: false,
      is_complete: false,
    }),
  });

  await postIncomingSms(phone, "Yes");

  const records = await assertBasicRecords(phone);
  assert.equal(records.lead.service_needed, null);
  assert.equal(Number(records.lead.is_complete), 0);
  assert.ok(twilioCalls.some((call) => call.to === phone && call.body.includes("service")));
});

test("7. OpenAI failure fallback", async () => {
  const phone = createTestPhone();

  aiHandler = async () => {
    throw new Error("Mock OpenAI failure");
  };

  await postIncomingSms(phone, "My drain is clogged");

  const records = await assertBasicRecords(phone);
  assert.equal(records.lead.service_needed, "My drain is clogged");
  assert.equal(records.messages[1].message, "Thanks for reaching out. I will pass this to the owner so they can follow up.");
  assert.equal(aiCalls.length, 1);
  assert.ok(twilioCalls.length >= 2);
  assert.ok(
    twilioCalls.some(
      (call) => call.to === process.env.ADMIN_ALERT_PHONE && call.body.includes("OpenAI failure")
    )
  );
});

test("8. Twilio failure handling", async () => {
  const phone = createTestPhone();

  twilioHandler = async (to, body) => {
    twilioCalls.push({ to, body });
    throw new Error("Mock Twilio failure");
  };

  await postIncomingSms(phone, "My toilet is leaking");

  const records = await assertBasicRecords(phone, { smsOutboundCustomer: false });
  assert.equal(records.lead.service_needed, "Water heater leaking");
  assert.equal(twilioCalls.length, 2);
  assert.equal(twilioCalls[1].to, process.env.ADMIN_ALERT_PHONE);
  assert.ok(twilioCalls[1].body.includes("Customer SMS send failure"));
});

test("9. Missing owner phone", async () => {
  const phone = createTestPhone();
  await configureBusiness({ ownerPhone: "" });

  await postIncomingSms(phone, "I need help with a leak");

  const records = await assertBasicRecords(phone);
  assert.ok(records.lead);
  assert.equal(twilioCalls.length, 1);
  assert.equal(twilioCalls[0].to, phone);
});

test("10. Conversation memory", async () => {
  const phone = createTestPhone();
  let callCount = 0;

  aiHandler = async (input) => {
    callCount += 1;

    if (callCount === 1) {
      assert.equal(input.conversationHistory.length, 1);

      return {
        reply: "I can help with that. What is your name?",
        lead: defaultLead(input, {
          name: null,
          service_needed: "AC stopped working",
          urgency: null,
          appointment_time: null,
          summary: "Customer says AC stopped working.",
          missing_fields: ["name", "urgency", "appointment_time"],
          is_complete: false,
        }),
      };
    }

    assert.ok(
      input.conversationHistory.some((message) => message.message === "My AC stopped working")
    );
    assert.ok(
      input.conversationHistory.some((message) => message.message === "I can help with that. What is your name?")
    );
    assert.ok(input.conversationHistory.some((message) => message.message === "John Smith"));

    return {
      reply: "Thanks John, how urgent is the issue?",
      lead: defaultLead(input, {
        name: "John Smith",
        service_needed: "AC stopped working",
        urgency: null,
        appointment_time: null,
        summary: "John Smith says the AC stopped working.",
        missing_fields: ["urgency", "appointment_time"],
        is_complete: false,
      }),
    };
  };

  await postIncomingSms(phone, "My AC stopped working");
  await waitFor(() => assert.equal(aiCalls.length, 1));
  await postIncomingSms(phone, "John Smith");

  const records = await assertBasicRecords(phone, { customerMessages: 2, aiMessages: 2 });
  assert.equal(aiCalls.length, 2);
  assert.equal(records.lead.name, "John Smith");
  assert.equal(records.lead.service_needed, "AC stopped working");
});

test("11. Lead extraction completeness", async () => {
  const phone = createTestPhone();
  await configureBusiness({ needsAddress: 1 });

  aiHandler = async (input) => ({
    reply: "Thanks Complete Test, I will pass this to the owner.",
    lead: defaultLead(input, {
      name: "Complete Test",
      service_needed: "Drain cleaning",
      urgency: "High",
      appointment_time: "Tomorrow at 9 AM",
      address_or_service_area: "Orlando FL",
      summary: "Complete Test needs drain cleaning in Orlando tomorrow at 9 AM.",
      is_urgent: true,
      is_complete: true,
    }),
  });

  await postIncomingSms(
    phone,
    "My name is Complete Test. I need drain cleaning in Orlando tomorrow at 9 AM. It is urgent."
  );

  const records = await assertBasicRecords(phone);
  assert.equal(records.lead.name, "Complete Test");
  assert.equal(records.lead.phone, phone);
  assert.equal(records.lead.service_needed, "Drain cleaning");
  assert.equal(records.lead.urgency, "High");
  assert.equal(records.lead.appointment_time, "Tomorrow at 9 AM");
  assert.equal(records.lead.address_or_service_area, "Orlando FL");
  assert.equal(Number(records.lead.is_urgent), 1);
  assert.equal(Number(records.lead.is_complete), 1);

  await postIncomingSms(phone, "Thank you");
  await wait(250);

  const updatedRecords = await getRecords(phone);
  assert.equal(aiCalls.length, 1);
  assert.equal(twilioCalls.filter((call) => call.to === phone).length, 1);
  assert.equal(
    updatedRecords.messages.filter((message) => message.sender === "customer").length,
    2
  );
  assert.equal(updatedRecords.messages.filter((message) => message.sender === "ai").length, 1);
});

test("12. Collect urgency disabled", async () => {
  const phone = createTestPhone();
  await configureBusiness({ collectUrgency: 0 });

  aiHandler = async (input) => {
    assert.equal(input.collectUrgency, false);

    return {
      reply: "Thanks, I will pass this to the owner.",
      lead: defaultLead(input, {
        name: "No Urgency Test",
        service_needed: "Range training",
        urgency: null,
        appointment_time: "Wednesday at 2 PM",
        summary: "No Urgency Test wants range training Wednesday at 2 PM.",
        missing_fields: [],
        is_urgent: false,
        is_complete: true,
      }),
    };
  };

  await postIncomingSms(phone, "I want range training Wednesday at 2 PM");

  const records = await assertBasicRecords(phone);
  assert.equal(records.lead.name, "No Urgency Test");
  assert.equal(records.lead.service_needed, "Range training");
  assert.equal(records.lead.urgency, null);
  assert.equal(records.lead.appointment_time, "Wednesday at 2 PM");
  assert.equal(Number(records.lead.is_complete), 1);
});

test("13. HELP response", async () => {
  const phone = createTestPhone();

  const response = await postIncomingSms(phone, "HELP");
  assert.equal(response.status, 200);

  const records = await waitFor(async () => {
    const currentRecords = await getRecords(phone);
    assert.ok(currentRecords.customer);
    assert.equal(currentRecords.conversations.length, 0);
    assert.equal(currentRecords.leads.length, 0);
    assert.ok(currentRecords.usageEvents.some((event) => event.event_type === "sms_inbound"));
    assert.ok(
      currentRecords.usageEvents.some(
        (event) => event.event_type === "sms_outbound_customer"
      )
    );
    return currentRecords;
  });

  assert.equal(aiCalls.length, 0);
  assert.equal(twilioCalls.length, 1);
  assert.equal(twilioCalls[0].to, phone);
  assert.ok(twilioCalls[0].body.includes("MVP Test Business"));
  assert.ok(twilioCalls[0].body.includes("Reply STOP to opt out"));
  assert.equal(records.messages.length, 0);
});
