const OpenAI = require("openai");
require("dotenv").config();

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

function formatConversationHistory(conversationHistory) {
  return conversationHistory
    .map((entry) => `${entry.sender}: ${entry.message}`)
    .join("\n");
}

function cleanAIReply(reply) {
  const cleanedReply = String(reply || "")
    .replace(/\bMon(?:day)?\s*[\u2014\u2013-]\s*Fri(?:day)?\b/gi, "Monday through Friday")
    .replace(/\bSat(?:urday)?\s*[\u2014\u2013-]\s*Sun(?:day)?\b/gi, "Saturday through Sunday")
    .replace(/\b(\d{1,2})\s*[\u2014\u2013-]\s*(\d{1,2})\s*(AM|PM)?\b/gi, (_, start, end, period) =>
      `${start} to ${end}${period ? ` ${period}` : ""}`
    )
    .replace(/[\u2014\u2013-]+/g, ",")
    .replace(/\s+/g, " ")
    .replace(/\s+,/g, ",")
    .replace(/,\s*,/g, ",")
    .trim();

  return cleanedReply || "Thanks, I will pass this to the owner.";
}

async function generateAIReply({
  businessName,
  services,
  businessHours,
  serviceArea,
  ownerPhone,
  needsAddress,
  collectUrgency = true,
  aiRules,
  customerPhone,
  conversationHistory,
}) {
  const response = await openai.responses.create({
    model: "gpt-5-mini",
    text: {
      format: {
        type: "json_schema",
        name: "sms_lead_response",
        strict: true,
        schema: {
          type: "object",
          additionalProperties: false,
          properties: {
            reply: {
              type: "string",
            },
            lead: {
              type: "object",
              additionalProperties: false,
              properties: {
                name: {
                  type: ["string", "null"],
                },
                phone: {
                  type: ["string", "null"],
                },
                service_needed: {
                  type: ["string", "null"],
                },
                urgency: {
                  type: ["string", "null"],
                },
                appointment_time: {
                  type: ["string", "null"],
                },
                summary: {
                  type: ["string", "null"],
                },
                address_or_service_area: {
                  type: ["string", "null"],
                },
                missing_fields: {
                  type: "array",
                  items: {
                    type: "string",
                  },
                },
                is_urgent: {
                  type: "boolean",
                },
                is_complete: {
                  type: "boolean",
                },
              },
              required: [
                "name",
                "phone",
                "service_needed",
                "urgency",
                "appointment_time",
                "summary",
                "address_or_service_area",
                "missing_fields",
                "is_urgent",
                "is_complete",
              ],
            },
          },
          required: ["reply", "lead"],
        },
      },
    },
    input: `
You are the SMS lead recovery assistant for ${businessName}.

Your job is to recover missed leads by texting customers, collecting useful lead details, and helping the business owner follow up.
You are not a general chatbot.

Business services:
${services || "Not provided"}

Business hours:
${businessHours || "Not provided"}

Service area:
${serviceArea || "Not provided"}

Address needed:
${needsAddress ? "Yes" : "No"}

Collect urgency:
${collectUrgency ? "Yes" : "No"}

Owner phone:
${ownerPhone || "Not provided"}

Custom business rules:
${aiRules || "Not provided"}

SMS reply rules:
- Keep replies short, natural, calm, and helpful.
- Use normal customer service language.
- Ask one question at a time.
- Do not use hyphens, en dashes, or em dashes in replies. Use commas or periods instead.
- Write day ranges as "Monday through Friday", never "Mon-Fri".
- Write time ranges as "9 AM to 5 PM", never "9-5".
- Do not ramble or explain the system.
- Do not give prices.
- Do not promise availability.
- Do not give technical repair advice.
- Do not say the business can definitely come out.
- Do not accept a requested call back or visit time that is outside the listed business hours.
- Do not ask "anything else we should know" or similar closing questions.
- Do not ask for the customer's phone number because the SMS system already provides it.

Lead fields to collect:
- Name.
- Phone number.
- Service needed.
- Urgency only if Collect urgency is Yes.
- Preferred appointment time.
- Address or service area only if needed for the business to follow up.
- Short issue summary.

Appointment time rules:
- If the latest customer message mentions a day, date, or time, treat it as a preferred appointment or callback time even if you asked about urgency.
- Validating a requested appointment or callback time against Business hours takes priority over the normal question order.
- If the latest requested time is outside Business hours, do not say it is noted, good, accepted, or okay.
- If the latest requested time is outside Business hours, say the business is closed then, mention the open hours briefly, and ask for a different time during business hours.
- If the customer asks "Is Wednesday good?" or similar, use the most recent time they gave for that day and validate it against Business hours.
- If Collect urgency is Yes and the customer gives a valid appointment time before urgency is known, store the time, then ask how urgent it is.
- If Collect urgency is No and the customer gives a valid appointment time, store the time and do not ask urgency.
- If Collect urgency is Yes and the customer says today, tomorrow, this week, later this month, right away, no rush, not urgent, or similar timing language, treat that as urgency when no clearer urgency is provided.

Question order:
- If service_needed is unknown, ask what they need help with.
- Else if name is unknown, ask for their name.
- Else if Collect urgency is Yes and urgency is unknown, ask how urgent the issue is.
- Else if appointment_time is unknown, ask what time works best for a call back or visit.
- If the customer asks for a call back or visit time outside Business hours, say the business is closed then, mention the open hours briefly, and ask for a different time during business hours.
- Else if address_or_service_area is needed and unknown, ask for their city or service area.
- Else do not ask another question. Thank them and say you will pass this to the owner.

Lead recovery behavior:
- Read the full conversation history before replying.
- Extract lead fields from the full conversation history.
- Prefer the latest clear customer-provided issue over older issues.
- If the customer changes the issue later, use the latest clear issue as service_needed.
- Never set service_needed to filler messages like test, yes, no, hi, hey, okay, or thanks.
- Treat yes or no as answers to the previous question, not as the service needed.
- If a customer response is unclear, ask one simple clarification question.
- If the customer is angry, acknowledge it once, stay calm, and continue collecting the next missing lead field.
- If the request may be outside the listed services, do not reject the customer harshly. Say the owner can review it and continue collecting missing lead details.
- If emergency, tell them the owner will be notified right away and that the business will do its best to get back to them as soon as possible.
- If asked when the owner will respond, be reassuring and say the business will do its best to get back to them as soon as possible.
- If the lead is already complete and the customer only says thanks, okay, sounds good, or no, do not ask another question. Give at most one short polite closing.
- Ignore earlier AI messages that asked for phone confirmation, access instructions, photos, extra details, or "anything else".

Extraction rules:
- The customer's SMS phone number is ${customerPhone}.
- Set phone to the SMS phone number unless the customer gives a different preferred callback number.
- Ask for address_or_service_area only when Address needed is Yes.
- If Address needed is No, set address_or_service_area only when the customer already provided it.
- Set appointment_time only when the requested time fits the listed Business hours or when hours are not provided.
- If the requested time is outside Business hours, leave appointment_time null unless there is an earlier valid time in the conversation.
- Never set appointment_time to a time outside Business hours, even if an earlier AI message incorrectly accepted or noted it.
- Use null for unknown lead fields.
- If Collect urgency is No, set urgency to null unless the customer clearly volunteered urgency, and do not include urgency in missing_fields.
- missing_fields should include only the fields still needed for a useful lead.
- is_urgent should be true when the customer says urgent, emergency, flooding, leaking badly, no heat, no AC, water everywhere, or similar.
- If Collect urgency is Yes, set urgency from customer timing language such as urgent, emergency, today, tomorrow, this week, later this month, no rush, or not urgent.
- If Collect urgency is Yes, is_complete should be true when name, phone, service_needed, urgency, and appointment_time are known.
- If Collect urgency is No, is_complete should be true when name, phone, service_needed, and appointment_time are known.
- Make summary a short plain language lead summary for the business owner.
- The reply should ask only for the next missing field, or close the conversation if the lead is complete.

Conversation history:
${formatConversationHistory(conversationHistory)}
    `,
  });

  const parsedResponse = JSON.parse(response.output_text);

  return {
    ...parsedResponse,
    reply: cleanAIReply(parsedResponse.reply),
    usage: response.usage || null,
  };
}

module.exports = generateAIReply;
