// ---------- Element refs ----------
const userSelect = document.getElementById('user');
const orgSelect = document.getElementById('org');
const moduleSelect = document.getElementById('module');
const actionSelect = document.getElementById('action');
const configJson = document.getElementById('config-json');

const presetSelect = document.getElementById('preset-select');
const resetBtn = document.getElementById('reset-btn');

const resultCard = document.getElementById('result-card');
const resultStatus = document.getElementById('result-status');
const resultReason = document.getElementById('result-reason');
const resultJson = document.getElementById('result-json');
const metricTime = document.getElementById('metric-time');
const metricStatus = document.getElementById('metric-status');

const logEl = document.getElementById('log');
const clearLogBtn = document.getElementById('clear-log-btn');

let meta = null;

// ---------- Event log ----------
function logEvent(tag, message) {
  const row = document.createElement('div');
  row.className = 'log-row';
  const time = new Date().toLocaleTimeString();
  row.innerHTML = `
    <span class="log-time">${time}</span>
    <span class="log-tag ${tag}">${tag}</span>
    <span class="log-msg"></span>
  `;
  row.querySelector('.log-msg').textContent = message;
  logEl.appendChild(row);
  logEl.scrollTop = logEl.scrollHeight;
}

clearLogBtn.addEventListener('click', () => {
  logEl.innerHTML = '';
});

// ---------- Tabs ----------
for (const tab of document.querySelectorAll('.tab')) {
  tab.addEventListener('click', () => {
    for (const t of document.querySelectorAll('.tab')) t.classList.remove('active');
    for (const p of document.querySelectorAll('.pane')) p.classList.remove('active');
    tab.classList.add('active');
    document.getElementById(tab.dataset.pane).classList.add('active');
  });
}

// ---------- Data loading ----------
function fillSelect(select, values, labelFor) {
  select.innerHTML = '';
  for (const value of values) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = labelFor ? labelFor(value) : value;
    select.appendChild(option);
  }
}

function userLabel(userId) {
  const row = meta.users.find((u) => u.userId === userId);
  return `${userId} — ${row.roleName}, ${row.orgId}, ${row.departmentId ?? 'whole org'}`;
}

async function loadMeta() {
  const res = await fetch('/api/meta');
  meta = await res.json();

  const uniqueUserIds = Array.from(new Set(meta.users.map((u) => u.userId)));
  fillSelect(userSelect, uniqueUserIds, userLabel);
  fillSelect(orgSelect, meta.orgs);
  fillSelect(moduleSelect, meta.modules);
  fillSelect(actionSelect, meta.actions);
  fillPresets();
  renderDataLists();
}

// A handful of preset scenarios from the seeded blueprint matrix, for quick jumping.
const PRESETS = [
  {
    label: 'USER_A — department grant allow',
    userId: 'user-a',
    orgId: 'org-apple',
    moduleKey: 'digital_marketing',
    action: 'read',
  },
  {
    label: 'USER_X — whole-org admin allow',
    userId: 'user-x',
    orgId: 'org-apple',
    moduleKey: 'digital_marketing',
    action: 'read',
  },
  {
    label: 'USER_AA — no grant for role/department',
    userId: 'user-aa',
    orgId: 'org-apple',
    moduleKey: 'digital_marketing',
    action: 'read',
  },
  {
    label: 'USER_AAA — action not granted (delete)',
    userId: 'user-aaa',
    orgId: 'org-apple',
    moduleKey: 'digital_marketing',
    action: 'delete',
  },
];

function fillPresets() {
  presetSelect.innerHTML = '<option value="">Jump to preset scenario…</option>';
  PRESETS.forEach((preset, i) => {
    const option = document.createElement('option');
    option.value = String(i);
    option.textContent = preset.label;
    presetSelect.appendChild(option);
  });
}

presetSelect.addEventListener('change', () => {
  if (presetSelect.value === '') return;
  const preset = PRESETS[Number(presetSelect.value)];
  userSelect.value = preset.userId;
  orgSelect.value = preset.orgId;
  moduleSelect.value = preset.moduleKey;
  actionSelect.value = preset.action;
  logEvent('info', `preset applied: ${preset.label}`);
  void runScenario();
});

resetBtn.addEventListener('click', () => {
  window.location.reload();
});

// ---------- Scenario execution ----------
function currentInput() {
  return {
    userId: userSelect.value,
    orgId: orgSelect.value,
    moduleKey: moduleSelect.value,
    action: actionSelect.value,
  };
}

function renderConfig() {
  configJson.textContent = JSON.stringify(currentInput(), null, 2);
}

function renderResult(result, elapsedMs) {
  resultCard.className = `result-card glass ${result.allowed ? 'allowed' : 'denied'}`;
  resultStatus.textContent = result.allowed ? 'ALLOWED' : 'DENIED';
  resultReason.textContent = result.reason;
  resultJson.textContent = JSON.stringify(result, null, 2);
  metricTime.textContent = elapsedMs.toFixed(1);
  metricStatus.textContent = result.allowed ? 'OK' : 'DENY';
}

async function runScenario() {
  const input = currentInput();
  if (!input.userId || !input.orgId || !input.moduleKey || !input.action) return;
  renderConfig();

  const params = new URLSearchParams(input);
  const start = performance.now();
  const res = await fetch(`/api/scenario?${params}`);
  const result = await res.json();
  const elapsedMs = performance.now() - start;

  renderResult(result, elapsedMs);
  logEvent(
    result.allowed ? 'ok' : 'error',
    `${input.userId} → ${input.moduleKey}:${input.action} — ${result.reason}`
  );
}

for (const select of [userSelect, orgSelect, moduleSelect, actionSelect]) {
  select.addEventListener('change', () => void runScenario());
}

// ---------- Custom data forms ----------
function wireForm(formId, endpoint, toBody) {
  const form = document.getElementById(formId);
  const errorEl = document.querySelector(`.error-text[data-for="${formId}"]`);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    errorEl.textContent = '';
    const data = new FormData(form);
    const body = toBody(data);
    void fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
      .then((res) => res.json())
      .then((responseBody) => {
        if (responseBody.error) {
          errorEl.textContent = responseBody.error;
          logEvent('error', `${endpoint}: ${responseBody.error}`);
          return;
        }
        logEvent('ok', `${endpoint}: added ${JSON.stringify(body)}`);
        form.reset();
        return Promise.all([loadMeta(), runScenario()]);
      });
  });
}

wireForm('role-form', '/api/role', (data) => ({
  id: data.get('id'),
  name: data.get('name'),
  isAdmin: data.get('isAdmin') === 'on',
}));

wireForm('assignment-form', '/api/assignment', (data) => ({
  userId: data.get('userId'),
  roleId: data.get('roleId'),
  orgId: data.get('orgId'),
  departmentId: data.get('departmentId') || null,
}));

wireForm('grant-form', '/api/grant', (data) => ({
  roleId: data.get('roleId'),
  departmentId: data.get('departmentId'),
  moduleKey: data.get('moduleKey'),
  actions: String(data.get('actions'))
    .split(',')
    .map((a) => a.trim())
    .filter(Boolean),
}));

wireForm('module-form', '/api/module', (data) => ({ moduleKey: data.get('moduleKey') }));

// ---------- Data management (Manage data tab) ----------
async function callApi(endpoint, body) {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.json();
}

async function doRemove(endpoint, body, description) {
  const responseBody = await callApi(endpoint, body);
  if (responseBody.error) {
    logEvent('error', `${endpoint}: ${responseBody.error}`);
    return;
  }
  logEvent('ok', `removed ${description}`);
  await Promise.all([loadMeta(), runScenario()]);
}

function dataRow(label, onRemove) {
  const row = document.createElement('div');
  row.className = 'data-row';
  const labelEl = document.createElement('span');
  labelEl.className = 'data-label';
  labelEl.textContent = label;
  row.appendChild(labelEl);
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = 'Remove';
  btn.addEventListener('click', () => void onRemove());
  row.appendChild(btn);
  return row;
}

function renderList(containerId, items, renderRow) {
  const container = document.getElementById(containerId);
  container.innerHTML = '';
  if (items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = '(none)';
    container.appendChild(empty);
    return;
  }
  for (const item of items) container.appendChild(renderRow(item));
}

function renderDataLists() {
  if (!meta) return;

  renderList('modules-list', meta.modules, (moduleKey) =>
    dataRow(moduleKey, () => doRemove('/api/module/remove', { moduleKey }, `module ${moduleKey}`))
  );

  renderList('roles-list', meta.roles, (role) =>
    dataRow(`${role.id} — ${role.name}${role.isAdmin ? ' (admin)' : ''}`, () =>
      doRemove('/api/role/remove', { id: role.id }, `role ${role.id}`)
    )
  );

  renderList('assignments-list', meta.assignments, (a) =>
    dataRow(`${a.userId} — ${a.roleId}, ${a.orgId}, ${a.departmentId ?? 'whole org'}`, () =>
      doRemove('/api/assignment/remove', a, `assignment for ${a.userId}`)
    )
  );

  renderList('grants-list', meta.grants, (g) =>
    dataRow(`${g.roleId} / ${g.departmentId} / ${g.moduleKey} — [${g.actions.join(', ')}]`, () =>
      doRemove(
        '/api/grant/remove',
        { roleId: g.roleId, departmentId: g.departmentId, moduleKey: g.moduleKey },
        `grant ${g.roleId}/${g.departmentId}/${g.moduleKey}`
      )
    )
  );
}

// ---------- Boot ----------
logEvent('info', 'playground loaded');
await loadMeta();
await runScenario();
