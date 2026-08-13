const OpenAI = require("openai");
require("dotenv").config();

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

const PROSPECT_MODEL = "gpt-5-mini";
const REPLY_CATEGORIES = [
  "Interested",
  "Wants More Info",
  "Needs Demo",
  "Follow Up Later",
  "Not Interested",
];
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

function formatProspect(prospect) {
  return `
Company: ${prospect.company_name || "Unknown"}
Contact: ${prospect.contact_name || "Unknown"}
Title: ${prospect.title || "Unknown"}
Email: ${prospect.email || "Unknown"}
Phone: ${prospect.phone || "Unknown"}
Website: ${prospect.website || "Unknown"}
Industry: ${prospect.industry || "Unknown"}
Location: ${prospect.location || "Unknown"}
Source: ${prospect.source || "Unknown"}
Pain points: ${prospect.pain_points || "Unknown"}
Notes: ${prospect.notes || "None"}
Status: ${prospect.status || "Not Contacted"}
  `.trim();
}

async function createStructuredResponse({ name, schema, input }) {
  const response = await openai.responses.create({
    model: PROSPECT_MODEL,
    text: {
      format: {
        type: "json_schema",
        name,
        strict: true,
        schema,
      },
    },
    input,
  });

  return {
    ...JSON.parse(response.output_text),
    usage: response.usage || null,
  };
}

async function scoreProspect(prospect) {
  return createStructuredResponse({
    name: "prospect_score",
    schema: {
      type: "object",
      additionalProperties: false,
      properties: {
        score: {
          type: "integer",
        },
        reasoning: {
          type: "string",
        },
        recommended_action: {
          type: "string",
        },
      },
      required: ["score", "reasoning", "recommended_action"],
    },
    input: `
You score sales prospects for Missed Call AI, a service that helps local service businesses recover missed calls with SMS follow-up.

Return JSON only. Score from 0 to 100.
Phase 1 scoring must use only the saved prospect fields and notes below.
Do not crawl the web, do not do automated research, and do not infer facts from outside this saved record.
Prefer prospects that are service businesses, likely receive phone leads, have urgent customer requests, and would benefit from automated SMS lead recovery.
Keep the reason concise and practical.

Prospect:
${formatProspect(prospect)}
    `,
  });
}

async function generateOutreachDrafts(prospect) {
  return createStructuredResponse({
    name: "prospect_outreach_drafts",
    schema: {
      type: "object",
      additionalProperties: false,
      properties: {
        email: {
          type: "object",
          additionalProperties: false,
          properties: {
            subject: {
              type: "string",
            },
            body: {
              type: "string",
            },
          },
          required: ["subject", "body"],
        },
        facebook_nextdoor: {
          type: "string",
        },
        follow_up: {
          type: "object",
          additionalProperties: false,
          properties: {
            subject: {
              type: "string",
            },
            body: {
              type: "string",
            },
          },
          required: ["subject", "body"],
        },
      },
      required: ["email", "facebook_nextdoor", "follow_up"],
    },
    input: `
Write outreach drafts for Missed Call AI.

Rules:
- Make it specific to the prospect.
- Cap each draft body at 120 words.
- Mention at least one real known business detail from the saved prospect record.
- Focus on missed-call recovery.
- Mention SMS follow-up only as the missed-call recovery mechanism.
- Avoid hype.
- Avoid software-sales tone.
- Avoid overpromising.
- Use a clear, low-pressure ask.
- Ask for a quick demo.
- Do not invent facts not in the prospect record.
- Do not crawl the web or do automated research.
- email is the first direct email draft.
- facebook_nextdoor is a short social DM style draft that works for Facebook or Nextdoor.
- follow_up is a polite follow-up email draft.

Prospect:
${formatProspect(prospect)}
    `,
  });
}

async function classifyReply({ prospect, replyText }) {
  return createStructuredResponse({
    name: "prospect_reply_classification",
    schema: {
      type: "object",
      additionalProperties: false,
      properties: {
        category: {
          type: "string",
          enum: REPLY_CATEGORIES,
        },
        suggested_response: {
          type: "string",
        },
      },
      required: ["category", "suggested_response"],
    },
    input: `
Classify this prospect reply for Missed Call AI.

Return JSON only. The category must be exactly one of:
${REPLY_CATEGORIES.join(", ")}

Write suggested_response for human copy and review only. Do not imply it will be sent automatically.
Keep the suggested response concise, practical, and low-pressure.
Do not crawl the web or do automated research.

Prospect:
${formatProspect(prospect)}

Reply:
${replyText || ""}
    `,
  });
}

module.exports = {
  PROSPECT_STATUSES,
  REPLY_CATEGORIES,
  scoreProspect,
  generateOutreachDrafts,
  classifyReply,
};
