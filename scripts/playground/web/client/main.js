const logEl = document.getElementById('log');

function log(message, kind = 'info') {
  const row = document.createElement('div');
  row.className = `log-row log-${kind}`;
  row.textContent = message;
  logEl.prepend(row);
}

document.getElementById('clear-log-btn').addEventListener('click', () => {
  logEl.innerHTML = '';
});

document.getElementById('reset-btn').addEventListener('click', () => {
  window.location.reload();
});

// ---------- Tabs ----------
for (const tab of document.querySelectorAll('.tab')) {
  tab.addEventListener('click', () => {
    for (const t of document.querySelectorAll('.tab')) t.classList.remove('active');
    for (const p of document.querySelectorAll('.pane')) p.classList.remove('active');
    for (const c of document.querySelectorAll('.canvas-pane')) c.classList.remove('active');
    tab.classList.add('active');
    document.getElementById(tab.dataset.pane).classList.add('active');
    document.getElementById(tab.dataset.canvas).classList.add('active');
  });
}

// ---------- API helpers ----------
async function postJson(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const payload = await res.json();
  if (!res.ok) throw new Error(payload.error ?? 'request failed');
  return payload;
}

async function getJson(path) {
  const res = await fetch(path);
  return res.json();
}

function setFormError(formId, message) {
  const el = document.querySelector(`.error-text[data-for="${formId}"]`);
  if (el) el.textContent = message ?? '';
}

function formToObject(form) {
  const data = new FormData(form);
  const obj = {};
  for (const [key, value] of data.entries()) obj[key] = value;
  for (const input of form.querySelectorAll('input[type="checkbox"]')) {
    obj[input.name] = input.checked;
  }
  return obj;
}

function nullIfBlank(value) {
  return value === '' || value === undefined ? null : value;
}

// ---------- Directory snapshot (refreshed after every mutation) ----------
let snapshot = null;

async function refresh() {
  snapshot = await getJson('/api/directory');
  renderLists();
  renderCatalogTableOptions();
  renderRunPickers();
}

function renderList(elId, items, renderItem, onRemove) {
  const el = document.getElementById(elId);
  el.innerHTML = '';
  if (items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-text';
    empty.textContent = 'none yet';
    el.appendChild(empty);
    return;
  }
  for (const item of items) {
    const row = document.createElement('div');
    row.className = 'data-row';
    const label = document.createElement('span');
    label.textContent = renderItem(item);
    row.appendChild(label);
    if (onRemove) {
      const btn = document.createElement('button');
      btn.className = 'btn-small';
      btn.type = 'button';
      btn.textContent = 'remove';
      btn.addEventListener('click', () => onRemove(item));
      row.appendChild(btn);
    }
    el.appendChild(row);
  }
}

function renderLists() {
  const d = snapshot;
  renderList(
    'users-list',
    d.directory.users,
    (u) => `${u.id} — ${u.name}`,
    (u) => runMutation('/api/user/remove', { id: u.id })
  );
  renderList(
    'orgs-list',
    d.directory.orgs,
    (o) => `${o.id} — ${o.name}`,
    (o) => runMutation('/api/org/remove', { id: o.id })
  );
  renderList(
    'departments-list',
    d.directory.departments,
    (dep) => `${dep.id} — ${dep.name}`,
    (dep) => runMutation('/api/department/remove', { id: dep.id })
  );
  renderList(
    'roles-list',
    d.roles,
    (r) => `${r.id} — ${r.name}${r.isAdmin ? ' (whole-org admin)' : ''}`,
    (r) => runMutation('/api/role/remove', { id: r.id })
  );
  renderList(
    'modules-list',
    d.modules,
    (m) => m,
    (m) => runMutation('/api/module/remove', { moduleKey: m })
  );
  renderList(
    'catalog-list',
    d.catalog,
    (c) => `${c.moduleKey}.${c.fieldKey} → ${c.tableName}.${c.columnName}`,
    (c) => runMutation('/api/catalog/remove', { id: c.id })
  );
  renderList(
    'grants-list',
    d.grants,
    (g) => `role=${g.roleId} dept=${g.departmentId} module=${g.moduleKey} actions=${g.actions.join(',')}`,
    (g) => runMutation('/api/grant/remove', g)
  );
  renderList(
    'assignments-list',
    d.assignments,
    (a) => `user=${a.userId} role=${a.roleId} org=${a.orgId} dept=${a.departmentId ?? '(whole org)'}`,
    (a) => runMutation('/api/assignment/remove', a)
  );
  renderList(
    'row-policies-list',
    d.rowPolicies,
    (p) =>
      `${p.id} — ${p.tableName} role=${p.roleId} org=${p.orgId ?? '*'} dept=${p.departmentId ?? '*'}` +
      (Object.keys(p.constraints ?? {}).length ? ` constraints=${JSON.stringify(p.constraints)}` : ''),
    (p) => runMutation('/api/constraint/row/remove', { id: p.id })
  );
  renderList(
    'column-policies-list',
    d.columnPolicies,
    (p) =>
      `${p.id} — ${p.tableName}.${p.columnName} role=${p.roleId} org=${p.orgId ?? '*'} dept=${
        p.departmentId ?? '*'
      } read=${p.canRead} write=${p.canWrite}`,
    (p) => runMutation('/api/constraint/column/remove', { id: p.id })
  );
}

function renderCatalogTableOptions() {
  const tableSelect = document.getElementById('catalog-table-select');
  const columnSelect = document.getElementById('catalog-column-select');
  const tables = Object.keys(snapshot.tables);
  const prevTable = tableSelect.value;
  tableSelect.innerHTML = tables.map((t) => `<option value="${t}">${t}</option>`).join('');
  if (tables.includes(prevTable)) tableSelect.value = prevTable;

  function fillColumns() {
    const exempt = new Set(snapshot.exemptColumns[tableSelect.value] ?? []);
    const columns = (snapshot.tables[tableSelect.value] ?? []).filter((c) => !exempt.has(c));
    columnSelect.innerHTML = columns.map((c) => `<option value="${c}">${c}</option>`).join('');
  }
  tableSelect.onchange = fillColumns;
  fillColumns();
}

function renderRunPickers() {
  const userSelect = document.getElementById('run-user');
  const orgSelect = document.getElementById('run-org');
  const moduleSelect = document.getElementById('run-module');
  const prevUser = userSelect.value;
  const prevOrg = orgSelect.value;
  const prevModule = moduleSelect.value;
  userSelect.innerHTML = snapshot.directory.users
    .map((u) => `<option value="${u.id}">${u.id} — ${u.name}</option>`)
    .join('');
  orgSelect.innerHTML = snapshot.directory.orgs
    .map((o) => `<option value="${o.id}">${o.id} — ${o.name}</option>`)
    .join('');
  moduleSelect.innerHTML = snapshot.modules.map((m) => `<option value="${m}">${m}</option>`).join('');
  if (snapshot.directory.users.some((u) => u.id === prevUser)) userSelect.value = prevUser;
  if (snapshot.directory.orgs.some((o) => o.id === prevOrg)) orgSelect.value = prevOrg;
  if (snapshot.modules.includes(prevModule)) moduleSelect.value = prevModule;
}

async function runMutation(path, body) {
  try {
    await postJson(path, body);
    log(`${path} ok`, 'ok');
    await refresh();
  } catch (err) {
    log(`${path} failed: ${err.message}`, 'error');
  }
}

// ---------- Setup forms ----------
function bindForm(formId, path, transform) {
  const form = document.getElementById(formId);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    setFormError(formId, '');
    const raw = formToObject(form);
    const body = transform ? transform(raw) : raw;
    try {
      await postJson(path, body);
      log(`${formId}: added`, 'ok');
      form.reset();
      await refresh();
    } catch (err) {
      setFormError(formId, err.message);
      log(`${formId} failed: ${err.message}`, 'error');
    }
  });
}

bindForm('user-form', '/api/user');
bindForm('org-form', '/api/org');
bindForm('department-form', '/api/department');
bindForm('module-form', '/api/module');
bindForm('role-form', '/api/role');
bindForm('catalog-form', '/api/catalog');

bindForm('grant-form', '/api/grant', (raw) => ({
  roleId: raw.roleId,
  departmentId: raw.departmentId,
  moduleKey: raw.moduleKey,
  actions: raw.actions
    .split(',')
    .map((a) => a.trim())
    .filter(Boolean),
}));

bindForm('assignment-form', '/api/assignment', (raw) => ({
  userId: raw.userId,
  roleId: raw.roleId,
  orgId: raw.orgId,
  departmentId: nullIfBlank(raw.departmentId),
}));

bindForm('scope-form', '/api/constraint/scope', (raw) => ({
  moduleKey: raw.moduleKey,
  roleId: raw.roleId,
  orgId: nullIfBlank(raw.orgId),
  departmentId: nullIfBlank(raw.departmentId),
}));

bindForm('row-constraint-form', '/api/constraint/row', (raw) => ({
  moduleKey: raw.moduleKey,
  roleId: raw.roleId,
  orgId: nullIfBlank(raw.orgId),
  departmentId: nullIfBlank(raw.departmentId),
  fields: [
    {
      fieldKey: raw.fieldKey,
      allowedValues: raw.allowedValues
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean),
    },
  ],
}));

bindForm('column-constraint-form', '/api/constraint/column', (raw) => ({
  moduleKey: raw.moduleKey,
  fieldKey: raw.fieldKey,
  roleId: raw.roleId,
  orgId: nullIfBlank(raw.orgId),
  departmentId: nullIfBlank(raw.departmentId),
  canRead: raw.canRead,
  canWrite: raw.canWrite,
}));

// ---------- Run ----------
document.getElementById('run-btn').addEventListener('click', async () => {
  const userId = document.getElementById('run-user').value;
  const orgId = document.getElementById('run-org').value;
  const moduleKey = document.getElementById('run-module').value;
  const resultEl = document.getElementById('run-result');
  if (!userId || !orgId || !moduleKey) {
    resultEl.innerHTML = '<p class="hint">Pick a user, org, and module first.</p>';
    return;
  }

  const params = new URLSearchParams({ userId, orgId, moduleKey });
  const result = await getJson(`/api/run?${params.toString()}`);
  log(
    `run: user=${userId} org=${orgId} module=${moduleKey} denied=${result.denied}`,
    result.denied ? 'error' : 'ok'
  );

  resultEl.innerHTML = '';

  const stepsTitle = document.createElement('p');
  stepsTitle.className = 'panel-title';
  stepsTitle.textContent = 'What happened';
  resultEl.appendChild(stepsTitle);

  const stepList = document.createElement('ol');
  stepList.className = 'step-list';
  for (const step of result.steps) {
    const li = document.createElement('li');
    li.className = step.ok ? 'step-ok' : 'step-fail';
    li.innerHTML = `<span class="step-mark">${step.ok ? '✓' : '✗'}</span> <strong>${step.label}</strong> — ${step.detail}`;
    stepList.appendChild(li);
  }
  resultEl.appendChild(stepList);

  const outputTitle = document.createElement('p');
  outputTitle.className = 'panel-title';
  outputTitle.textContent = 'Final output';
  resultEl.appendChild(outputTitle);

  if (result.denied || result.tables.length === 0) {
    const p = document.createElement('p');
    p.className = 'hint';
    p.textContent = result.denied
      ? 'Access denied — no data returned.'
      : 'No tables registered for this module yet.';
    resultEl.appendChild(p);
    return;
  }

  for (const table of result.tables) {
    const heading = document.createElement('p');
    heading.className = 'panel-subtitle';
    heading.textContent = table.tableName;
    resultEl.appendChild(heading);

    const tableEl = document.createElement('table');
    tableEl.className = 'result-table';
    const thead = document.createElement('thead');
    thead.innerHTML = `<tr>${table.fields.map((f) => `<th>${f}</th>`).join('')}</tr>`;
    tableEl.appendChild(thead);
    const tbody = document.createElement('tbody');
    for (const record of table.records) {
      const tr = document.createElement('tr');
      tr.innerHTML = table.fields
        .map((f) => `<td>${record[f] === null || record[f] === undefined ? '—' : record[f]}</td>`)
        .join('');
      tbody.appendChild(tr);
    }
    tableEl.appendChild(tbody);
    resultEl.appendChild(tableEl);
  }
});

refresh().catch((err) => log(`failed to load directory: ${err.message}`, 'error'));
