const API = {
  claims: '/api/claims',
  stats: '/api/stats',
  schedule: '/api/schedule',
  memory: '/api/memory',
  reset: '/api/reset'
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function toast(message) {
  let box = $('.toast');
  if (!box) {
    box = document.createElement('div');
    box.className = 'toast';
    document.body.appendChild(box);
  }
  box.textContent = message;
  box.classList.add('show');
  setTimeout(() => box.classList.remove('show'), 2600);
}

async function request(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  if (!res.ok) {
    const error = await res.json().catch(() => ({ error: 'Request failed' }));
    throw new Error(error.error || 'Request failed');
  }
  return res.json();
}

function riskBadge(level) {
  const key = String(level || 'Low').toLowerCase();
  return `<span class="badge ${key}">${level || 'Low'}</span>`;
}

function statusBadge(status) {
  return `<span class="badge status">${status}</span>`;
}

function setActiveNav() {
  const path = window.location.pathname;
  $$('.nav a').forEach(link => {
    if (link.getAttribute('href') === path) link.classList.add('active');
  });
}


function formatPKR(num) {
  return new Intl.NumberFormat('en-PK', { style: 'currency', currency: 'PKR', maximumFractionDigits: 0 }).format(Number(num || 0));
}

function byRisk(a, b) {
  return Number(b.fraudScore || 0) - Number(a.fraudScore || 0);
}

function renderClaimRows(claims, withActions = false) {
  if (!claims.length) return '<tr><td colspan="9" class="empty">No claims found.</td></tr>';
  return claims.map(claim => `
    <tr>
      <td><b>${claim.id}</b><br><small>${new Date(claim.createdAt).toLocaleDateString()}</small></td>
      <td>${claim.patient}<br><small>${claim.policy}</small></td>
      <td>${claim.hospital}</td>
      <td>${claim.treatment}</td>
      <td>${formatPKR(claim.amount)}</td>
      <td>${claim.priority}</td>
      <td>${riskBadge(claim.riskLevel)}<br><small>Score: ${claim.fraudScore}</small></td>
      <td>${statusBadge(claim.status)}</td>
      ${withActions ? `<td class="actions">
        <button class="btn small success" data-action="Approved" data-id="${claim.id}">Approve</button>
        <button class="btn small warning" data-action="More Info Required" data-id="${claim.id}">Info</button>
        <button class="btn small danger" data-action="Rejected" data-id="${claim.id}">Reject</button>
      </td>` : ''}
    </tr>
  `).join('');
}

async function initDashboard() {
  $('#reset-data')?.addEventListener('click', async () => {
    await request(API.reset, { method: 'POST', body: JSON.stringify({}) });
    toast('Demo data restored');
    window.location.reload();
  }, { once: true });
  const [stats, claims] = await Promise.all([request(API.stats), request(API.claims)]);
  $('#metric-total').textContent = stats.total;
  $('#metric-queued').textContent = stats.queued;
  $('#metric-risk').textContent = `${stats.riskAverage}%`;
  $('#metric-memory').textContent = `${stats.memoryRequired} MB`;

  $('#recent-claims').innerHTML = renderClaimRows(claims.slice().reverse().slice(0, 6));

  const queue = claims.filter(c => ['Queued', 'Under Review', 'More Info Required'].includes(c.status));
  $('#process-queue').innerHTML = queue.length ? queue.map(c => `
    <div class="queue-item">
      <div><b>${c.id}</b><br><small>${c.patient} • Burst ${c.burstTime} ms • Priority ${c.priority}</small></div>
      ${riskBadge(c.riskLevel)}
    </div>`).join('') : '<div class="empty">Process queue is empty.</div>';

  const highRisk = claims.slice().sort(byRisk).slice(0, 4);
  $('#risk-list').innerHTML = highRisk.map(c => `
    <div class="queue-item">
      <div style="width:100%">
        <b>${c.id} — ${c.patient}</b>
        <div class="progress" style="margin-top:.5rem"><span style="width:${c.fraudScore}%"></span></div>
        <small>${c.riskLevel} risk • ${c.fraudScore}/100</small>
      </div>
    </div>`).join('');
}

async function initSubmitClaim() {
  const form = $('#claim-form');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const formData = new FormData(form);
    const payload = Object.fromEntries(formData.entries());
    ['amount', 'documents', 'priority', 'burstTime', 'memoryRequired'].forEach(key => payload[key] = Number(payload[key]));
    const claim = await request(API.claims, { method: 'POST', body: JSON.stringify(payload) });
    $('#claim-result').innerHTML = `
      <div class="os-panel">
        <h3>Claim Added to OS Process Queue</h3>
        <ul class="os-list">
          <li><span>Claim ID</span><b>${claim.id}</b></li>
          <li><span>CPU Burst Time</span><b>${claim.burstTime} ms</b></li>
          <li><span>Memory Required</span><b>${claim.memoryRequired} MB</b></li>
          <li><span>Fraud Risk</span><b>${claim.fraudScore}/100 — ${claim.riskLevel}</b></li>
          <li><span>Initial State</span><b>${claim.status}</b></li>
        </ul>
      </div>`;
    toast(`Claim ${claim.id} submitted successfully`);
    form.reset();
  });
}

async function initOfficerReview() {
  const claims = await request(API.claims);
  $('#review-table').innerHTML = renderClaimRows(claims.slice().sort(byRisk), true);
  $('#review-table').addEventListener('click', async event => {
    const btn = event.target.closest('button[data-action]');
    if (!btn) return;
    const id = btn.dataset.id;
    const status = btn.dataset.action;
    const comment = status === 'Approved'
      ? 'Approved by insurance officer after validation'
      : status === 'Rejected'
        ? 'Rejected by officer due to policy or fraud risk issue'
        : 'Additional documents requested by officer';
    await request(`${API.claims}/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, officerComment: comment, locked: false })
    });
    toast(`${id} updated to ${status}`);
    initOfficerReview();
  });
}

async function initTracking() {
  const claims = await request(API.claims);
  const render = list => {
    $('#tracking-results').innerHTML = list.length ? list.map(c => `
      <div class="card flat">
        <div class="topbar" style="margin:0">
          <div>
            <h3 style="margin-bottom:.2rem">${c.id} — ${c.patient}</h3>
            <p style="margin:0;color:var(--muted)">${c.hospital} • ${c.treatment}</p>
          </div>
          <div class="actions">${riskBadge(c.riskLevel)} ${statusBadge(c.status)}</div>
        </div>
        <div class="timeline" style="margin-top:1rem">
          <div class="step"><div class="dot">1</div><div><b>Submitted</b><p>Claim entered into process queue.</p></div></div>
          <div class="step"><div class="dot">2</div><div><b>Validated</b><p>Policy and eligibility checked.</p></div></div>
          <div class="step"><div class="dot">3</div><div><b>Fraud Score</b><p>${c.fraudScore}/100 — ${c.riskLevel} risk.</p></div></div>
          <div class="step"><div class="dot">4</div><div><b>Current Status</b><p>${c.status}. ${c.officerComment || ''}</p></div></div>
        </div>
      </div>`).join('') : '<div class="empty">No matching claim found.</div>';
  };
  render(claims);
  $('#tracking-search').addEventListener('input', event => {
    const q = event.target.value.toLowerCase().trim();
    const filtered = claims.filter(c => [c.id, c.patient, c.policy, c.hospital, c.status].some(v => String(v).toLowerCase().includes(q)));
    render(filtered);
  });
}

function renderGantt(segments) {
  const total = Math.max(...segments.map(s => s.end), 1);
  return `
    <div class="gantt">
      ${segments.map(seg => `
        <div class="gantt-seg" style="min-width:${Math.max(90, (seg.end - seg.start) / total * 680)}px">
          <b>${seg.id}</b>
          <small>${seg.start} → ${seg.end}</small>
        </div>`).join('')}
    </div>`;
}

function renderScheduleTable(summary) {
  return `
    <div class="table-wrap" style="margin-top:1rem">
      <table>
        <thead><tr><th>Claim</th><th>Patient</th><th>Priority</th><th>Burst</th><th>Start</th><th>Finish</th><th>Waiting</th><th>Turnaround</th></tr></thead>
        <tbody>${summary.map(s => `
          <tr><td><b>${s.id}</b></td><td>${s.patient}</td><td>${s.priority}</td><td>${s.burstTime}</td><td>${s.start}</td><td>${s.end}</td><td>${s.waitingTime}</td><td>${s.turnaroundTime}</td></tr>
        `).join('')}</tbody>
      </table>
    </div>`;
}

function renderMemory(result) {
  return `
    <div class="memory-grid">
      ${result.blocks.map(block => {
        const used = block.size - block.remaining;
        const percentage = Math.round((used / block.size) * 100);
        return `<div class="memory-block">
          <b>${block.id} — ${block.size} MB</b>
          <div class="progress" style="margin:.75rem 0"><span style="width:${percentage}%"></span></div>
          <small>Used ${used} MB • Free ${block.remaining} MB</small>
          ${block.allocations.length ? block.allocations.map(a => `<div class="alloc"><b>${a.id}</b><br>${a.patient}<br>${a.memoryRequired} MB • ${a.riskLevel}</div>`).join('') : '<div class="alloc">No allocation</div>'}
        </div>`;
      }).join('')}
    </div>
    ${result.failed.length ? `<div class="card flat" style="margin-top:1rem"><h3>Failed Allocations</h3>${result.failed.map(f => `<p>${f.id} — ${f.reason}</p>`).join('')}</div>` : ''}`;
}

async function initSimulation() {
  const runScheduling = async () => {
    const algorithm = $('#algorithm').value;
    const quantum = Number($('#quantum').value || 3);
    const result = await request(API.schedule, { method: 'POST', body: JSON.stringify({ algorithm, quantum }) });
    $('#schedule-output').innerHTML = `
      <div class="os-panel">
        <h3>CPU Scheduling Result</h3>
        <p style="color:var(--muted)">Average waiting time: <b>${result.avgWaiting}</b> ms • Average turnaround time: <b>${result.avgTurnaround}</b> ms</p>
        ${renderGantt(result.segments)}
        ${renderScheduleTable(result.summary)}
      </div>`;
  };

  const runMemory = async () => {
    const strategy = $('#memory-strategy').value;
    const blocks = $('#memory-blocks').value.split(',').map(v => Number(v.trim())).filter(Boolean);
    const result = await request(API.memory, { method: 'POST', body: JSON.stringify({ strategy, blocks }) });
    $('#memory-output').innerHTML = `
      <div class="os-panel">
        <h3>Memory Allocation Result — ${strategy}</h3>
        ${renderMemory(result)}
      </div>`;
  };

  $('#run-schedule').addEventListener('click', runScheduling);
  $('#run-memory').addEventListener('click', runMemory);
  await runScheduling();
  await runMemory();
}


function initLogin() {
  $('#login-btn')?.addEventListener('click', () => {
    const role = $('#role').value;
    localStorage.setItem('osCcpRole', role);
    window.location.href = '/dashboard';
  });
}

async function initDiagramsPreview() {
  const wrap = $('#diagram-preview');
  if (!wrap) return;
  const diagrams = [
    ['Use Case Diagram', '/diagrams/use_case_diagram.png'],
    ['System Architecture', '/diagrams/system_architecture.png'],
    ['Context Diagram', '/diagrams/context_diagram.png'],
    ['Parent DFD', '/diagrams/parent_dfd.png'],
    ['Child DFD', '/diagrams/child_dfd.png'],
    ['Agile Process Model', '/diagrams/agile_model.png']
  ];
  wrap.innerHTML = diagrams.map(([name, src]) => `<div class="card diagram-card"><h3>${name}</h3><img src="${src}" alt="${name}"></div>`).join('');
}

async function boot() {
  setActiveNav();
  initLogin();
  const page = document.body.dataset.page;
  try {
    if (page === 'dashboard') await initDashboard();
    if (page === 'submit') await initSubmitClaim();
    if (page === 'review') await initOfficerReview();
    if (page === 'tracking') await initTracking();
    if (page === 'simulation') await initSimulation();
    await initDiagramsPreview();
  } catch (error) {
    toast(error.message);
    console.error(error);
  }
}

document.addEventListener('DOMContentLoaded', boot);
