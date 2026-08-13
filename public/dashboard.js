const state = {
  data: null,
  prospecting: null,
  page: "home",
  selectedConversationId: null,
  selectedProspectId: null,
  replyClassificationResult: null,
  importPreview: null,
};

const pageTitles = {
  home: "Dashboard",
  conversations: "Conversations",
  leads: "Leads",
  prospecting: "Prospecting",
  businesses: "Businesses",
};

const elements = {
  pageTitle: document.querySelector("#pageTitle"),
  lastUpdated: document.querySelector("#lastUpdated"),
  refreshButton: document.querySelector("#refreshButton"),
  activeBusinesses: document.querySelector("#activeBusinesses"),
  totalConversations: document.querySelector("#totalConversations"),
  totalLeads: document.querySelector("#totalLeads"),
  leadsToday: document.querySelector("#leadsToday"),
  recentLeads: document.querySelector("#recentLeads"),
  conversationsTable: document.querySelector("#conversationsTable"),
  selectedConversationBadge: document.querySelector("#selectedConversationBadge"),
  conversationLead: document.querySelector("#conversationLead"),
  conversationMessages: document.querySelector("#conversationMessages"),
  leadsTable: document.querySelector("#leadsTable"),
  prospectTotal: document.querySelector("#prospectTotal"),
  prospectContacted: document.querySelector("#prospectContacted"),
  prospectReplied: document.querySelector("#prospectReplied"),
  prospectInterested: document.querySelector("#prospectInterested"),
  prospectDemos: document.querySelector("#prospectDemos"),
  prospectActivePilots: document.querySelector("#prospectActivePilots"),
  prospectList: document.querySelector("#prospectList"),
  selectedProspectBadge: document.querySelector("#selectedProspectBadge"),
  prospectDetail: document.querySelector("#prospectDetail"),
  prospectStatus: document.querySelector("#prospectStatus"),
  scoreProspectButton: document.querySelector("#scoreProspectButton"),
  generateDraftButton: document.querySelector("#generateDraftButton"),
  deleteProspectButton: document.querySelector("#deleteProspectButton"),
  importSource: document.querySelector("#importSource"),
  importSourceLabel: document.querySelector("#importSourceLabel"),
  importFile: document.querySelector("#importFile"),
  importCsvText: document.querySelector("#importCsvText"),
  previewImportButton: document.querySelector("#previewImportButton"),
  importValidButton: document.querySelector("#importValidButton"),
  importStatus: document.querySelector("#importStatus"),
  importPreviewTable: document.querySelector("#importPreviewTable"),
  csvImportPanel: document.querySelector("#csvImportPanel"),
  manualProspectForm: document.querySelector("#manualProspectForm"),
  logActivityForm: document.querySelector("#logActivityForm"),
  classifyReplyForm: document.querySelector("#classifyReplyForm"),
  replyClassificationResult: document.querySelector("#replyClassificationResult"),
  followupForm: document.querySelector("#followupForm"),
  recentProspectActivity: document.querySelector("#recentProspectActivity"),
  dueFollowups: document.querySelector("#dueFollowups"),
  highestScoringProspects: document.querySelector("#highestScoringProspects"),
  businessForms: document.querySelector("#businessForms"),
};

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function formatDate(value) {
  if (!value) {
    return "Unknown";
  }

  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

function formatOutreachDrafts(drafts) {
  if (!drafts) {
    return "";
  }

  let parsedDrafts = drafts;

  if (typeof drafts === "string") {
    try {
      parsedDrafts = JSON.parse(drafts);
    } catch (error) {
      return drafts;
    }
  }

  const email = parsedDrafts.email || {};
  const followUp = parsedDrafts.follow_up || {};

  return [
    email.subject ? `Email Subject: ${email.subject}` : "",
    email.body ? `Email Body:\n${email.body}` : "",
    parsedDrafts.facebook_nextdoor
      ? `Facebook/Nextdoor:\n${parsedDrafts.facebook_nextdoor}`
      : "",
    followUp.subject ? `Follow-Up Subject: ${followUp.subject}` : "",
    followUp.body ? `Follow-Up Body:\n${followUp.body}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

function createEmptyProspectingData() {
  return {
    statuses: [
      "Not Contacted",
      "Draft Ready",
      "Contacted",
      "Follow Up Needed",
      "Interested",
      "Demo Scheduled",
      "Pilot Active",
      "Pilot Complete",
      "Not Interested",
    ],
    metrics: {
      total_prospects: 0,
      contacted: 0,
      replied: 0,
      interested: 0,
      demos_scheduled: 0,
      active_pilots: 0,
    },
    prospects: [],
    activity: [],
    recentActivity: [],
    dueFollowups: [],
    followups: [],
    highestScoringProspects: [],
  };
}

function normalizeStatus(status) {
  const value = String(status || "New").toLowerCase();

  if (value === "contacted") {
    return "Contacted";
  }

  if (value === "closed") {
    return "Closed";
  }

  return "New";
}

function hasDashboardValue(value) {
  if (value === null || value === undefined) {
    return false;
  }

  const text = String(value).trim().toLowerCase();

  return !["", "unknown", "not collected", "not provided", "n/a", "none", "null"].includes(
    text
  );
}

function leadScore(lead) {
  let score = 0;

  if (hasDashboardValue(lead.name)) {
    score += 4;
  }

  if (hasDashboardValue(lead.service_needed)) {
    score += ["test", "yes", "no", "hi", "hey"].includes(
      String(lead.service_needed).trim().toLowerCase()
    )
      ? 1
      : 4;
  }

  if (hasDashboardValue(lead.urgency)) {
    score += 2;
  }

  if (hasDashboardValue(lead.appointment_time)) {
    score += 2;
  }

  return score;
}

function renderPage() {
  document.querySelectorAll(".page").forEach((page) => {
    page.classList.toggle("active", page.id === `page-${state.page}`);
  });

  document.querySelectorAll(".nav-item").forEach((item) => {
    item.classList.toggle("active", item.dataset.page === state.page);
  });

  elements.pageTitle.textContent = pageTitles[state.page];
}

function renderHome() {
  const { stats, leads } = state.data;

  elements.activeBusinesses.textContent = stats.active_businesses || 0;
  elements.totalConversations.textContent = stats.total_conversations || 0;
  elements.totalLeads.textContent = stats.total_leads || 0;
  elements.leadsToday.textContent = stats.leads_today || 0;

  elements.recentLeads.innerHTML =
    leads
      .slice(0, 6)
      .map((lead) => `
        <div class="lead-card">
          <strong>${escapeHtml(lead.name || "Unknown")}</strong>
          <span>${escapeHtml(lead.service_needed || "Unknown service")}</span>
          <span>${escapeHtml(lead.urgency || "Unknown priority")}</span>
        </div>
      `)
      .join("") || `<div class="empty">No leads yet</div>`;
}

function getMessagesForConversation(conversationId) {
  return state.data.messages.filter(
    (message) => Number(message.conversation_id) === Number(conversationId)
  );
}

function getLeadForConversation(conversationId) {
  return state.data.leads
    .filter((lead) => Number(lead.conversation_id) === Number(conversationId))
    .sort((leadA, leadB) => {
      const scoreDifference = leadScore(leadB) - leadScore(leadA);

      if (scoreDifference !== 0) {
        return scoreDifference;
      }

      return Number(leadB.id) - Number(leadA.id);
    })[0];
}

function openConversation(conversationId) {
  state.selectedConversationId = conversationId;
  renderConversations();
  renderConversationDetail();
}

function renderConversations() {
  const conversations = state.data.conversations;

  if (!state.selectedConversationId && conversations.length > 0) {
    state.selectedConversationId = conversations[0].id;
  }

  elements.conversationsTable.innerHTML =
    conversations
      .map((conversation) => {
        const selected =
          Number(conversation.id) === Number(state.selectedConversationId) ? "selected" : "";

        return `
          <tr
            class="clickable ${selected}"
            data-conversation-id="${conversation.id}"
            tabindex="0"
            role="button"
            aria-label="Open conversation ${conversation.id}"
          >
            <td>${escapeHtml(conversation.customer_phone || "Unknown")}</td>
            <td class="wrap">${escapeHtml(conversation.last_message || "No messages yet")}</td>
            <td><span class="pill">${escapeHtml(conversation.status || "active")}</span></td>
            <td>${formatDate(conversation.last_message_at || conversation.created_at)}</td>
            <td>
              <button class="button danger small" type="button" data-delete-conversation-id="${conversation.id}">
                Delete
              </button>
            </td>
          </tr>
        `;
      })
      .join("") || `<tr><td colspan="5"><div class="empty">No conversations yet</div></td></tr>`;

  elements.conversationsTable.querySelectorAll("[data-conversation-id]").forEach((row) => {
    row.addEventListener("click", () => {
      openConversation(row.dataset.conversationId);
    });

    row.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openConversation(row.dataset.conversationId);
      }
    });
  });

  elements.conversationsTable.querySelectorAll("[data-delete-conversation-id]").forEach((button) => {
    button.addEventListener("click", async (event) => {
      event.stopPropagation();

      if (!window.confirm("Delete this conversation?")) {
        return;
      }

      try {
        await dashboardRequest(`/api/conversations/${button.dataset.deleteConversationId}`, {
          method: "DELETE",
        });
      } catch (error) {
        elements.lastUpdated.textContent = error.message;
        return;
      }

      if (Number(state.selectedConversationId) === Number(button.dataset.deleteConversationId)) {
        state.selectedConversationId = null;
      }

      await loadDashboard();
    });
  });

  renderConversationDetail();
}

function renderConversationDetail() {
  const conversationId = state.selectedConversationId;
  const lead = getLeadForConversation(conversationId);
  const messages = getMessagesForConversation(conversationId);

  elements.selectedConversationBadge.textContent = conversationId
    ? `Conversation ${conversationId}`
    : "None";

  elements.conversationLead.innerHTML = lead
    ? `
      <div class="lead-detail-grid">
        <span>Name</span><strong>${escapeHtml(lead.name || "Unknown")}</strong>
        <span>Phone</span><strong>${escapeHtml(lead.phone || lead.customer_phone || "Unknown")}</strong>
        <span>Service</span><strong>${escapeHtml(lead.service_needed || "Unknown")}</strong>
        <span>Urgency</span><strong>${escapeHtml(lead.urgency || "Unknown")}</strong>
        <span>Status</span><strong>${escapeHtml(normalizeStatus(lead.status))}</strong>
      </div>
    `
    : `<div class="empty">No lead extracted yet</div>`;

  elements.conversationMessages.innerHTML =
    messages
      .map((message) => `
        <div class="message ${message.sender === "ai" ? "ai" : "customer"}">
          <strong>${escapeHtml(message.sender)}</strong>
          <p>${escapeHtml(message.message)}</p>
          <span>${formatDate(message.created_at)}</span>
        </div>
      `)
      .join("") || `<div class="empty">No messages yet</div>`;
}

function renderLeads() {
  elements.leadsTable.innerHTML =
    state.data.leads
      .map((lead) => {
        const status = normalizeStatus(lead.status);

        return `
          <tr class="clickable" data-lead-conversation-id="${lead.conversation_id}">
            <td>${escapeHtml(lead.name || "Unknown")}</td>
            <td>${escapeHtml(lead.phone || lead.customer_phone || "Unknown")}</td>
            <td class="wrap">${escapeHtml(lead.service_needed || "Unknown")}</td>
            <td>${escapeHtml(lead.urgency || "Unknown")}</td>
            <td>
              <select data-lead-status="${lead.id}" aria-label="Lead status">
                <option value="New" ${status === "New" ? "selected" : ""}>New</option>
                <option value="Contacted" ${status === "Contacted" ? "selected" : ""}>Contacted</option>
                <option value="Closed" ${status === "Closed" ? "selected" : ""}>Closed</option>
              </select>
            </td>
            <td>
              <button class="button danger small" type="button" data-delete-lead-id="${lead.id}">
                Delete
              </button>
            </td>
          </tr>
        `;
      })
      .join("") || `<tr><td colspan="6"><div class="empty">No leads yet</div></td></tr>`;

  elements.leadsTable.querySelectorAll("[data-lead-conversation-id]").forEach((row) => {
    row.addEventListener("click", () => {
      state.selectedConversationId = row.dataset.leadConversationId;
      state.page = "conversations";
      renderConversations();
      renderPage();
    });
  });

  elements.leadsTable.querySelectorAll("[data-lead-status]").forEach((select) => {
    select.addEventListener("click", (event) => {
      event.stopPropagation();
    });

    select.addEventListener("change", async () => {
      await fetch(`/api/leads/${select.dataset.leadStatus}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: select.value }),
      });

      await loadDashboard();
    });
  });

  elements.leadsTable.querySelectorAll("[data-delete-lead-id]").forEach((button) => {
    button.addEventListener("click", async (event) => {
      event.stopPropagation();

      if (!window.confirm("Delete this lead?")) {
        return;
      }

      try {
        await dashboardRequest(`/api/leads/${button.dataset.deleteLeadId}`, {
          method: "DELETE",
        });
      } catch (error) {
        elements.lastUpdated.textContent = error.message;
        return;
      }

      await loadDashboard();
    });
  });
}

function getProspectingData() {
  return state.prospecting || createEmptyProspectingData();
}

function getSelectedProspect() {
  const prospecting = getProspectingData();
  return prospecting.prospects.find(
    (prospect) => Number(prospect.id) === Number(state.selectedProspectId)
  );
}

function getProspectActivity(prospectId) {
  return getProspectingData().activity.filter(
    (activity) => Number(activity.prospect_id) === Number(prospectId)
  );
}

function getProspectFollowups(prospectId) {
  return getProspectingData().followups.filter(
    (followup) => Number(followup.prospect_id) === Number(prospectId)
  );
}

async function openProspect(prospectId) {
  state.selectedProspectId = prospectId;
  state.replyClassificationResult = null;
  await loadProspecting();
  renderProspecting();
}

function renderProspectList() {
  const prospecting = getProspectingData();

  elements.prospectList.innerHTML =
    prospecting.prospects
      .map((prospect) => {
        const selected =
          Number(prospect.id) === Number(state.selectedProspectId) ? "selected" : "";

        return `
          <button class="prospect-list-item ${selected}" type="button" data-prospect-id="${prospect.id}">
            <strong>${escapeHtml(prospect.company_name)}</strong>
            <span>${escapeHtml(prospect.contact_name || "Unknown contact")}</span>
            <span>${escapeHtml(prospect.status || "Not Contacted")}</span>
            <span>${prospect.fit_score === null ? "No score" : `${escapeHtml(prospect.fit_score)}/100`}</span>
          </button>
        `;
      })
      .join("") || `<div class="empty">No prospects yet</div>`;

  elements.prospectList.querySelectorAll("[data-prospect-id]").forEach((button) => {
    button.addEventListener("click", () => {
      openProspect(button.dataset.prospectId);
    });
  });
}

function setProspectingControlsDisabled(disabled) {
  [
    elements.prospectStatus,
    elements.scoreProspectButton,
    elements.generateDraftButton,
    elements.deleteProspectButton,
    ...elements.logActivityForm.querySelectorAll("input, select, textarea, button"),
    ...elements.classifyReplyForm.querySelectorAll("input, select, textarea, button"),
    ...elements.followupForm.querySelectorAll("input, select, textarea, button"),
  ].forEach((element) => {
    element.disabled = disabled;
  });
}

function renderProspectStatus(prospect) {
  const prospecting = getProspectingData();

  elements.prospectStatus.innerHTML = prospecting.statuses
    .map((status) => `
      <option value="${escapeHtml(status)}" ${prospect?.status === status ? "selected" : ""}>
        ${escapeHtml(status)}
      </option>
    `)
    .join("");
}

function renderSelectedProspect() {
  const prospect = getSelectedProspect();
  const draftText = prospect ? formatOutreachDrafts(prospect.outreach_drafts) : "";

  elements.selectedProspectBadge.textContent = prospect
    ? `Prospect ${prospect.id}`
    : "None";
  renderProspectStatus(prospect);
  setProspectingControlsDisabled(!prospect);

  if (!prospect) {
    elements.prospectDetail.innerHTML = `<div class="empty">No prospect selected</div>`;
    renderReplyClassificationResult();
    return;
  }

  const activity = getProspectActivity(prospect.id).slice(0, 8);
  const followups = getProspectFollowups(prospect.id).slice(0, 8);

  elements.prospectDetail.innerHTML = `
    <div class="lead-detail-grid prospect-fields">
      <span>Company</span><strong>${escapeHtml(prospect.company_name)}</strong>
      <span>Contact</span><strong>${escapeHtml(prospect.contact_name || "Unknown")}</strong>
      <span>Title</span><strong>${escapeHtml(prospect.title || "Unknown")}</strong>
      <span>Email</span><strong>${escapeHtml(prospect.email || "Unknown")}</strong>
      <span>Phone</span><strong>${escapeHtml(prospect.phone || "Unknown")}</strong>
      <span>Website</span><strong>${escapeHtml(prospect.website || "Unknown")}</strong>
      <span>Source URL</span><strong>${escapeHtml(prospect.source_url || "Unknown")}</strong>
      <span>Industry</span><strong>${escapeHtml(prospect.industry || "Unknown")}</strong>
      <span>Location</span><strong>${escapeHtml(prospect.location || "Unknown")}</strong>
      <span>Source</span><strong>${escapeHtml(prospect.source || "Unknown")}</strong>
      <span>Score</span><strong>${prospect.fit_score === null ? "No score" : `${escapeHtml(prospect.fit_score)}/100`}</strong>
      <span>Pain Points</span><strong>${escapeHtml(prospect.pain_points || "Unknown")}</strong>
      <span>Notes</span><strong>${escapeHtml(prospect.notes || "None")}</strong>
      <span>Score Reasoning</span><strong>${escapeHtml(prospect.score_reasoning || "None")}</strong>
      <span>Recommended Action</span><strong>${escapeHtml(prospect.recommended_action || "None")}</strong>
    </div>
    ${
      draftText
        ? `<pre class="draft-block">${escapeHtml(draftText)}</pre>`
        : ""
    }
    <div class="detail-subsection">
      <h3>Activity</h3>
      ${
        activity
          .map((entry) => `
            <div class="compact-item">
              <strong>${escapeHtml(entry.summary || entry.activity_type)}</strong>
              <span>${escapeHtml(entry.activity_type)} ${entry.direction ? `, ${escapeHtml(entry.direction)}` : ""}</span>
              <span>${formatDate(entry.created_at)}</span>
            </div>
          `)
          .join("") || `<div class="empty">No activity yet</div>`
      }
    </div>
    <div class="detail-subsection">
      <h3>Follow-Ups</h3>
      ${
        followups
          .map((followup) => `
            <div class="compact-item">
              <strong>${escapeHtml(followup.task)}</strong>
              <span>${formatDate(followup.due_at)}</span>
              <span>${escapeHtml(followup.status || "Open")}</span>
            </div>
          `)
          .join("") || `<div class="empty">No follow-ups yet</div>`
      }
    </div>
  `;

  renderReplyClassificationResult();
}

function renderReplyClassificationResult() {
  const result = state.replyClassificationResult;

  if (!result || Number(result.prospectId) !== Number(state.selectedProspectId)) {
    elements.replyClassificationResult.className = "review-output empty";
    elements.replyClassificationResult.innerHTML = "No suggested reply yet";
    return;
  }

  elements.replyClassificationResult.className = "review-output";
  elements.replyClassificationResult.innerHTML = `
    <strong>${escapeHtml(result.category)}</strong>
    <p>${escapeHtml(result.suggested_response)}</p>
  `;
}

function renderCompactItems(container, items, renderItem, emptyText) {
  container.innerHTML =
    items.map(renderItem).join("") || `<div class="empty">${escapeHtml(emptyText)}</div>`;
}

function renderProspectingSidebars() {
  const prospecting = getProspectingData();

  renderCompactItems(
    elements.recentProspectActivity,
    prospecting.recentActivity,
    (activity) => `
      <div class="compact-item">
        <strong>${escapeHtml(activity.summary || activity.activity_type)}</strong>
        <span>${escapeHtml(activity.company_name || "Unknown company")}</span>
        <span>${formatDate(activity.created_at)}</span>
      </div>
    `,
    "No activity yet"
  );

  renderCompactItems(
    elements.dueFollowups,
    prospecting.dueFollowups,
    (followup) => `
      <div class="compact-item">
        <strong>${escapeHtml(followup.task)}</strong>
        <span>${escapeHtml(followup.company_name || "Unknown company")}</span>
        <span>${formatDate(followup.due_at)}</span>
      </div>
    `,
    "No due follow-ups"
  );

  renderCompactItems(
    elements.highestScoringProspects,
    prospecting.highestScoringProspects,
    (prospect) => `
      <button class="compact-item compact-button" type="button" data-high-score-prospect-id="${prospect.id}">
        <strong>${escapeHtml(prospect.company_name)}</strong>
        <span>${escapeHtml(prospect.status || "Not Contacted")}</span>
        <span>${escapeHtml(prospect.fit_score)}/100</span>
      </button>
    `,
    "No scored prospects"
  );

  elements.highestScoringProspects
    .querySelectorAll("[data-high-score-prospect-id]")
    .forEach((button) => {
      button.addEventListener("click", () => {
        openProspect(button.dataset.highScoreProspectId);
      });
    });
}

function renderProspecting() {
  const prospecting = getProspectingData();
  const metrics = prospecting.metrics;

  elements.prospectTotal.textContent = metrics.total_prospects || 0;
  elements.prospectContacted.textContent = metrics.contacted || 0;
  elements.prospectReplied.textContent = metrics.replied || 0;
  elements.prospectInterested.textContent = metrics.interested || 0;
  elements.prospectDemos.textContent = metrics.demos_scheduled || 0;
  elements.prospectActivePilots.textContent = metrics.active_pilots || 0;

  if (
    !state.selectedProspectId ||
    !prospecting.prospects.some((prospect) => Number(prospect.id) === Number(state.selectedProspectId))
  ) {
    state.selectedProspectId = prospecting.prospects[0]?.id || null;
  }

  renderProspectList();
  renderSelectedProspect();
  renderProspectingSidebars();
}

function renderImportMode() {
  const manualMode = elements.importSource.value === "Manual Entry";

  elements.csvImportPanel.hidden = manualMode;
  elements.manualProspectForm.hidden = !manualMode;
}

function getImportPayload() {
  return {
    source_type: elements.importSource.value,
    source_label: elements.importSourceLabel.value,
    csv_text: elements.importCsvText.value,
  };
}

function renderImportPreview() {
  const preview = state.importPreview;

  if (!preview) {
    elements.importStatus.className = "review-output empty";
    elements.importStatus.innerHTML = "No import preview yet";
    elements.importPreviewTable.innerHTML = "";
    elements.importValidButton.disabled = true;
    return;
  }

  elements.importStatus.className = "review-output";
  elements.importStatus.innerHTML = `
    <strong>${escapeHtml(preview.importable_count)} importable</strong>
    <p>${escapeHtml(preview.row_count)} rows, ${escapeHtml(preview.duplicate_count)} duplicates, ${escapeHtml(preview.invalid_count)} invalid</p>
  `;
  elements.importValidButton.disabled = Number(preview.importable_count) === 0;
  elements.importPreviewTable.innerHTML =
    preview.rows
      .map((row) => {
        const prospect = row.normalized_prospect || {};
        const mapped = row.mapped_fields || {};
        const issue =
          row.validation_errors?.join("; ") ||
          row.duplicate_match_reason ||
          "";

        return `
          <tr>
            <td>${escapeHtml(row.row_number)}</td>
            <td>${escapeHtml(mapped.business_name || prospect.company_name || "")}</td>
            <td>${escapeHtml(mapped.owner_name || prospect.contact_name || "")}</td>
            <td>${escapeHtml(prospect.email || mapped.email || "")}</td>
            <td>${escapeHtml(prospect.phone || mapped.phone || "")}</td>
            <td><span class="import-status ${escapeHtml(row.result_status)}">${escapeHtml(row.result_status)}</span></td>
            <td class="wrap">${escapeHtml(issue)}</td>
          </tr>
        `;
      })
      .join("") || `<tr><td colspan="7"><div class="empty">No rows found</div></td></tr>`;
}

function renderBusinesses() {
  elements.businessForms.innerHTML =
    state.data.businesses
      .map((business) => `
        <form class="business-form" data-business-id="${business.id}">
          <label>
            <span>Business Name</span>
            <input name="name" value="${escapeHtml(business.name || "")}">
          </label>
          <label>
            <span>Services</span>
            <textarea name="services" rows="3">${escapeHtml(business.services || "")}</textarea>
          </label>
          <label>
            <span>Hours</span>
            <input name="business_hours" value="${escapeHtml(business.business_hours || "")}">
          </label>
          <label>
            <span>Service Area</span>
            <input name="service_area" value="${escapeHtml(business.service_area || "")}">
          </label>
          <label>
            <span>Custom AI Rules</span>
            <textarea name="ai_rules" rows="5">${escapeHtml(business.ai_rules || "")}</textarea>
          </label>
          <label>
            <span>Owner Phone</span>
            <input name="owner_phone" value="${escapeHtml(business.owner_phone || "")}">
          </label>
          <label class="checkbox-label">
            <span>Needs Address</span>
            <input
              name="needs_address"
              type="checkbox"
              value="1"
              ${Number(business.needs_address) ? "checked" : ""}
            >
          </label>
          <label class="checkbox-label">
            <span>Collect Urgency</span>
            <input
              name="collect_urgency"
              type="checkbox"
              value="1"
              ${Number(business.collect_urgency) ? "checked" : ""}
            >
          </label>
          <button class="button" type="submit">Save Business</button>
        </form>
      `)
      .join("") || `<div class="empty">No businesses yet</div>`;

  elements.businessForms.querySelectorAll(".business-form").forEach((form) => {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();

      const formData = new FormData(form);
      const payload = Object.fromEntries(formData.entries());
      payload.needs_address = form.elements.needs_address.checked ? 1 : 0;
      payload.collect_urgency = form.elements.collect_urgency.checked ? 1 : 0;

      await fetch(`/api/businesses/${form.dataset.businessId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      await loadDashboard();
    });
  });
}

function renderDashboard() {
  renderHome();
  renderConversations();
  renderLeads();
  renderProspecting();
  renderImportMode();
  renderImportPreview();
  renderBusinesses();
  renderPage();
}

async function loadProspecting() {
  try {
    const [dashboardResponse, prospectsResponse] = await Promise.all([
      fetch("/api/prospects/dashboard"),
      fetch("/api/prospects"),
    ]);

    if (!dashboardResponse.ok || !prospectsResponse.ok) {
      throw new Error("Prospecting request failed");
    }

    const dashboard = await dashboardResponse.json();
    const prospectsPayload = await prospectsResponse.json();
    const prospects = prospectsPayload.prospects || [];

    if (
      !state.selectedProspectId ||
      !prospects.some((prospect) => Number(prospect.id) === Number(state.selectedProspectId))
    ) {
      state.selectedProspectId = prospects[0]?.id || null;
    }

    let selectedDetail = {
      activities: [],
      followups: [],
    };

    if (state.selectedProspectId) {
      const detailResponse = await fetch(`/api/prospects/${state.selectedProspectId}`);

      if (detailResponse.ok) {
        selectedDetail = await detailResponse.json();
      }
    }

    state.prospecting = {
      ...createEmptyProspectingData(),
      metrics: dashboard.metrics || createEmptyProspectingData().metrics,
      prospects,
      activity: selectedDetail.activities || [],
      recentActivity: dashboard.recent_activity || [],
      dueFollowups: dashboard.due_followups || [],
      followups: selectedDetail.followups || [],
      highestScoringProspects: dashboard.highest_scoring_prospects || [],
    };
  } catch (error) {
    state.prospecting = createEmptyProspectingData();
  }
}

async function prospectRequest(path, options = {}) {
  const response = await fetch(`/api${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(payload.error || "Prospecting request failed");
  }

  return payload;
}

async function dashboardRequest(path, options = {}) {
  const response = await fetch(path, options);
  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(payload.error || "Dashboard request failed");
  }

  return payload;
}

async function refreshProspectingAfterAction() {
  await loadProspecting();
  renderProspecting();
  elements.lastUpdated.textContent = `Updated ${new Date().toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  })}`;
}

function getSelectedProspectId() {
  const prospect = getSelectedProspect();
  return prospect?.id || null;
}

async function loadDashboard() {
  elements.refreshButton.disabled = true;

  try {
    const response = await fetch("/api/dashboard");

    if (!response.ok) {
      throw new Error("Dashboard request failed");
    }

    state.data = await response.json();
    await loadProspecting();
    elements.lastUpdated.textContent = `Updated ${new Date().toLocaleTimeString([], {
      hour: "numeric",
      minute: "2-digit",
    })}`;
    renderDashboard();
  } catch (error) {
    elements.lastUpdated.textContent = error.message;
  } finally {
    elements.refreshButton.disabled = false;
  }
}

document.querySelectorAll("[data-page]").forEach((button) => {
  button.addEventListener("click", () => {
    state.page = button.dataset.page;
    renderPage();
  });
});

elements.refreshButton.addEventListener("click", loadDashboard);

elements.importSource.addEventListener("change", () => {
  state.importPreview = null;
  renderImportMode();
  renderImportPreview();
});

elements.importFile.addEventListener("change", async () => {
  const file = elements.importFile.files[0];

  if (!file) {
    return;
  }

  elements.importSourceLabel.value = elements.importSourceLabel.value || file.name;
  elements.importCsvText.value = await file.text();
  state.importPreview = null;
  renderImportPreview();
});

elements.previewImportButton.addEventListener("click", async () => {
  elements.previewImportButton.disabled = true;

  try {
    state.importPreview = await prospectRequest("/prospects/import/preview", {
      method: "POST",
      body: JSON.stringify(getImportPayload()),
    });
    renderImportPreview();
  } catch (error) {
    elements.importStatus.className = "review-output empty";
    elements.importStatus.innerHTML = escapeHtml(error.message);
  } finally {
    elements.previewImportButton.disabled = false;
  }
});

elements.importValidButton.addEventListener("click", async () => {
  if (!state.importPreview) {
    return;
  }

  elements.importValidButton.disabled = true;

  try {
    const result = await prospectRequest("/prospects/import/commit", {
      method: "POST",
      body: JSON.stringify({
        source_type: state.importPreview.source_type,
        source_label: state.importPreview.source_label,
        rows: state.importPreview.rows,
      }),
    });
    state.importPreview = null;
    elements.importStatus.className = "review-output";
    elements.importStatus.innerHTML = `
      <strong>${escapeHtml(result.imported_count)} imported</strong>
      <p>${escapeHtml(result.skipped_duplicate_count)} duplicates skipped, ${escapeHtml(result.invalid_count)} invalid</p>
    `;
    elements.importPreviewTable.innerHTML = "";
    await loadProspecting();
    renderProspecting();
  } catch (error) {
    elements.importStatus.className = "review-output empty";
    elements.importStatus.innerHTML = escapeHtml(error.message);
  } finally {
    elements.importValidButton.disabled = false;
  }
});

elements.manualProspectForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  const formData = new FormData(elements.manualProspectForm);
  const payload = {
    ...Object.fromEntries(formData.entries()),
    source: "Manual",
    status: "Not Contacted",
  };

  try {
    await prospectRequest("/prospects", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    elements.manualProspectForm.reset();
    await loadDashboard();
  } catch (error) {
    elements.lastUpdated.textContent = error.message;
  }
});

elements.prospectStatus.addEventListener("change", async () => {
  const prospectId = getSelectedProspectId();

  if (!prospectId) {
    return;
  }

  try {
    await prospectRequest(`/prospects/${prospectId}`, {
      method: "PATCH",
      body: JSON.stringify({ status: elements.prospectStatus.value }),
    });
    await refreshProspectingAfterAction();
  } catch (error) {
    elements.lastUpdated.textContent = error.message;
  }
});

elements.scoreProspectButton.addEventListener("click", async () => {
  const prospectId = getSelectedProspectId();

  if (!prospectId) {
    return;
  }

  elements.scoreProspectButton.disabled = true;

  try {
    await prospectRequest(`/prospects/${prospectId}/score`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    await refreshProspectingAfterAction();
  } catch (error) {
    elements.lastUpdated.textContent = error.message;
  } finally {
    elements.scoreProspectButton.disabled = false;
  }
});

elements.generateDraftButton.addEventListener("click", async () => {
  const prospectId = getSelectedProspectId();

  if (!prospectId) {
    return;
  }

  elements.generateDraftButton.disabled = true;

  try {
    await prospectRequest(`/prospects/${prospectId}/outreach-drafts`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    await refreshProspectingAfterAction();
  } catch (error) {
    elements.lastUpdated.textContent = error.message;
  } finally {
    elements.generateDraftButton.disabled = false;
  }
});

elements.deleteProspectButton.addEventListener("click", async () => {
  const prospectId = getSelectedProspectId();

  if (!prospectId || !window.confirm("Delete this prospect?")) {
    return;
  }

  elements.deleteProspectButton.disabled = true;

  try {
    await prospectRequest(`/prospects/${prospectId}`, {
      method: "DELETE",
    });
    state.selectedProspectId = null;
    state.replyClassificationResult = null;
    await refreshProspectingAfterAction();
  } catch (error) {
    elements.lastUpdated.textContent = error.message;
  } finally {
    elements.deleteProspectButton.disabled = false;
  }
});

elements.logActivityForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const prospectId = getSelectedProspectId();

  if (!prospectId) {
    return;
  }

  const formData = new FormData(elements.logActivityForm);
  const payload = Object.fromEntries(formData.entries());

  try {
    await prospectRequest(`/prospects/${prospectId}/activity`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    elements.logActivityForm.reset();
    await refreshProspectingAfterAction();
  } catch (error) {
    elements.lastUpdated.textContent = error.message;
  }
});

elements.classifyReplyForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const prospectId = getSelectedProspectId();

  if (!prospectId) {
    return;
  }

  const formData = new FormData(elements.classifyReplyForm);
  const payload = Object.fromEntries(formData.entries());

  try {
    const result = await prospectRequest(`/prospects/${prospectId}/reply-classification`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    state.replyClassificationResult = {
      prospectId,
      category: result.category,
      suggested_response: result.suggested_response,
    };
    elements.classifyReplyForm.reset();
    renderReplyClassificationResult();
    elements.lastUpdated.textContent = `Updated ${new Date().toLocaleTimeString([], {
      hour: "numeric",
      minute: "2-digit",
    })}`;
  } catch (error) {
    elements.lastUpdated.textContent = error.message;
  }
});

elements.followupForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const prospectId = getSelectedProspectId();

  if (!prospectId) {
    return;
  }

  const formData = new FormData(elements.followupForm);
  const payload = Object.fromEntries(formData.entries());

  try {
    await prospectRequest(`/prospects/${prospectId}/followups`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    elements.followupForm.reset();
    await refreshProspectingAfterAction();
  } catch (error) {
    elements.lastUpdated.textContent = error.message;
  }
});

loadDashboard();
