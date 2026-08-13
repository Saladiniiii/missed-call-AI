const pool = require("./db");

const SMS_SEGMENT_ESTIMATED_COST = Number(process.env.SMS_SEGMENT_ESTIMATED_COST || 0.0083);
const OPENAI_INPUT_COST_PER_MILLION = Number(
  process.env.OPENAI_INPUT_COST_PER_MILLION || 0.25
);
const OPENAI_OUTPUT_COST_PER_MILLION = Number(
  process.env.OPENAI_OUTPUT_COST_PER_MILLION || 2
);

function estimateSmsSegments(body, providerSegments) {
  const parsedProviderSegments = Number(providerSegments);

  if (Number.isFinite(parsedProviderSegments) && parsedProviderSegments > 0) {
    return parsedProviderSegments;
  }

  const text = String(body || "");

  if (text.length === 0) {
    return 1;
  }

  const isUnicode = /[^\x00-\x7F]/.test(text);
  const singleSegmentLimit = isUnicode ? 70 : 160;
  const multiSegmentLimit = isUnicode ? 67 : 153;

  if (text.length <= singleSegmentLimit) {
    return 1;
  }

  return Math.ceil(text.length / multiSegmentLimit);
}

function estimateSmsCost(segments) {
  return Number((Number(segments || 1) * SMS_SEGMENT_ESTIMATED_COST).toFixed(4));
}

function estimateOpenAiCost(usage) {
  const inputTokens = Number(usage?.input_tokens || 0);
  const outputTokens = Number(usage?.output_tokens || 0);
  const inputCost = (inputTokens / 1000000) * OPENAI_INPUT_COST_PER_MILLION;
  const outputCost = (outputTokens / 1000000) * OPENAI_OUTPUT_COST_PER_MILLION;

  return Number((inputCost + outputCost).toFixed(4));
}

async function recordUsageEvent({
  businessId,
  customerId = null,
  conversationId = null,
  leadId = null,
  eventType,
  provider = null,
  units = 1,
  estimatedCost = 0,
  metadata = {},
}) {
  try {
    await pool.query(
      `
      INSERT INTO usage_events
      (business_id, customer_id, conversation_id, lead_id, event_type, provider, units, estimated_cost, metadata)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        businessId,
        customerId,
        conversationId,
        leadId,
        eventType,
        provider,
        units,
        estimatedCost,
        JSON.stringify(metadata),
      ]
    );
  } catch (error) {
    console.error("Usage tracking error:", error.message);
  }
}

async function recordSmsUsage({
  businessId,
  customerId = null,
  conversationId = null,
  leadId = null,
  eventType,
  body,
  providerSegments,
  metadata = {},
}) {
  const segments = estimateSmsSegments(body, providerSegments);

  await recordUsageEvent({
    businessId,
    customerId,
    conversationId,
    leadId,
    eventType,
    provider: "twilio",
    units: segments,
    estimatedCost: estimateSmsCost(segments),
    metadata: {
      body_length: String(body || "").length,
      ...metadata,
    },
  });
}

async function recordOpenAiUsage({
  businessId,
  customerId = null,
  conversationId = null,
  leadId = null,
  usage = null,
  metadata = {},
}) {
  await recordUsageEvent({
    businessId,
    customerId,
    conversationId,
    leadId,
    eventType: "openai_reply",
    provider: "openai",
    units: 1,
    estimatedCost: estimateOpenAiCost(usage),
    metadata: {
      usage,
      ...metadata,
    },
  });
}

module.exports = {
  estimateSmsSegments,
  estimateSmsCost,
  estimateOpenAiCost,
  recordUsageEvent,
  recordSmsUsage,
  recordOpenAiUsage,
};
