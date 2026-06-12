const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const DATA_FILE = path.join(ROOT, 'data', 'claims.json');

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

function send(res, status, data, type = 'application/json; charset=utf-8') {
  res.writeHead(status, {
    'Content-Type': type,
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  if (typeof data === 'string' || Buffer.isBuffer(data)) {
    res.end(data);
  } else {
    res.end(JSON.stringify(data, null, 2));
  }
}

function notFound(res) {
  send(res, 404, { error: 'Route not found' });
}

function readClaims() {
  if (!fs.existsSync(DATA_FILE)) return [];
  const raw = fs.readFileSync(DATA_FILE, 'utf8');
  try {
    return JSON.parse(raw);
  } catch (error) {
    return [];
  }
}

function writeClaims(claims) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(claims, null, 2));
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk.toString();
      if (body.length > 1_000_000) {
        req.destroy();
        reject(new Error('Request body too large'));
      }
    });
    req.on('end', () => {
      if (!body.trim()) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch (error) {
        reject(new Error('Invalid JSON body'));
      }
    });
  });
}

function serveFile(res, filePath) {
  if (!filePath.startsWith(ROOT)) return notFound(res);
  fs.readFile(filePath, (error, content) => {
    if (error) return notFound(res);
    const ext = path.extname(filePath).toLowerCase();
    send(res, 200, content, mimeTypes[ext] || 'application/octet-stream');
  });
}

function calculateFraudScore(claim, existingClaims = []) {
  let score = 10;
  const amount = Number(claim.amount || 0);
  const docs = Number(claim.documents || 0);
  const burst = Number(claim.burstTime || 1);
  const memory = Number(claim.memoryRequired || 64);

  if (amount > 100000) score += 18;
  if (amount > 200000) score += 22;
  if (amount > 350000) score += 18;
  if (docs < 3) score += 16;
  if (docs > 6) score += 8;
  if (burst > 8) score += 8;
  if (memory > 300) score += 7;

  const duplicateLike = existingClaims.some(item =>
    item.patient?.toLowerCase() === String(claim.patient || '').toLowerCase() &&
    item.treatment?.toLowerCase() === String(claim.treatment || '').toLowerCase()
  );
  if (duplicateLike) score += 20;

  score = Math.max(0, Math.min(100, score));
  let riskLevel = 'Low';
  if (score >= 80) riskLevel = 'Critical';
  else if (score >= 65) riskLevel = 'High';
  else if (score >= 40) riskLevel = 'Medium';

  return { fraudScore: score, riskLevel };
}

function createClaimId(claims) {
  const numbers = claims
    .map(c => Number(String(c.id || '').replace(/\D/g, '')))
    .filter(Boolean);
  const next = numbers.length ? Math.max(...numbers) + 1 : 1001;
  return `CLM-${next}`;
}

function getActiveClaims(claims) {
  return claims.filter(c => !['Rejected'].includes(c.status));
}

function simulateFCFS(claims) {
  let time = 0;
  return claims
    .slice()
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
    .map(claim => {
      const burst = Number(claim.burstTime || 1);
      const start = time;
      const end = time + burst;
      time = end;
      return {
        id: claim.id,
        patient: claim.patient,
        priority: claim.priority,
        burstTime: burst,
        start,
        end,
        waitingTime: start,
        turnaroundTime: end
      };
    });
}

function simulatePriority(claims) {
  let time = 0;
  return claims
    .slice()
    .sort((a, b) => Number(a.priority || 5) - Number(b.priority || 5) || new Date(a.createdAt) - new Date(b.createdAt))
    .map(claim => {
      const burst = Number(claim.burstTime || 1);
      const start = time;
      const end = time + burst;
      time = end;
      return {
        id: claim.id,
        patient: claim.patient,
        priority: claim.priority,
        burstTime: burst,
        start,
        end,
        waitingTime: start,
        turnaroundTime: end
      };
    });
}

function simulateRoundRobin(claims, quantum = 3) {
  const queue = claims.map(c => ({ ...c, remaining: Number(c.burstTime || 1), firstStart: null, finish: 0 }));
  const segments = [];
  let time = 0;
  while (queue.some(c => c.remaining > 0)) {
    for (const claim of queue) {
      if (claim.remaining <= 0) continue;
      if (claim.firstStart === null) claim.firstStart = time;
      const slice = Math.min(quantum, claim.remaining);
      const start = time;
      const end = time + slice;
      segments.push({
        id: claim.id,
        patient: claim.patient,
        priority: claim.priority,
        burstTime: Number(claim.burstTime || 1),
        start,
        end,
        slice,
        remainingAfter: claim.remaining - slice
      });
      claim.remaining -= slice;
      time = end;
      if (claim.remaining === 0) claim.finish = time;
    }
  }

  const summary = queue.map(claim => {
    const burst = Number(claim.burstTime || 1);
    const turnaroundTime = claim.finish;
    return {
      id: claim.id,
      patient: claim.patient,
      priority: claim.priority,
      burstTime: burst,
      start: claim.firstStart,
      end: claim.finish,
      waitingTime: Math.max(0, turnaroundTime - burst),
      turnaroundTime
    };
  });

  return { segments, summary };
}

function simulateMemory(claims, strategy = 'firstFit', blocks = [128, 256, 512, 1024]) {
  const memoryBlocks = blocks.map((size, index) => ({ id: `B${index + 1}`, size: Number(size), remaining: Number(size), allocations: [] }));
  const failed = [];

  for (const claim of claims) {
    const required = Number(claim.memoryRequired || 64);
    let selectedIndex = -1;

    if (strategy === 'bestFit') {
      let bestWaste = Infinity;
      memoryBlocks.forEach((block, index) => {
        const waste = block.remaining - required;
        if (waste >= 0 && waste < bestWaste) {
          bestWaste = waste;
          selectedIndex = index;
        }
      });
    } else if (strategy === 'worstFit') {
      let largestRemaining = -1;
      memoryBlocks.forEach((block, index) => {
        if (block.remaining >= required && block.remaining > largestRemaining) {
          largestRemaining = block.remaining;
          selectedIndex = index;
        }
      });
    } else {
      selectedIndex = memoryBlocks.findIndex(block => block.remaining >= required);
    }

    if (selectedIndex === -1) {
      failed.push({ id: claim.id, patient: claim.patient, memoryRequired: required, reason: 'Not enough contiguous memory' });
    } else {
      memoryBlocks[selectedIndex].allocations.push({
        id: claim.id,
        patient: claim.patient,
        memoryRequired: required,
        riskLevel: claim.riskLevel
      });
      memoryBlocks[selectedIndex].remaining -= required;
    }
  }

  return { strategy, blocks: memoryBlocks, failed };
}

function stats(claims) {
  const total = claims.length;
  const queued = claims.filter(c => c.status === 'Queued').length;
  const review = claims.filter(c => c.status === 'Under Review').length;
  const approved = claims.filter(c => c.status === 'Approved').length;
  const rejected = claims.filter(c => c.status === 'Rejected').length;
  const riskAverage = total ? Math.round(claims.reduce((sum, c) => sum + Number(c.fraudScore || 0), 0) / total) : 0;
  const memoryRequired = claims.reduce((sum, c) => sum + Number(c.memoryRequired || 0), 0);
  const totalBurst = claims.reduce((sum, c) => sum + Number(c.burstTime || 0), 0);
  return { total, queued, review, approved, rejected, riskAverage, memoryRequired, totalBurst };
}

async function handleApi(req, res, urlObj) {
  const pathname = urlObj.pathname;

  if (req.method === 'GET' && pathname === '/api/claims') {
    return send(res, 200, readClaims());
  }

  if (req.method === 'GET' && pathname === '/api/stats') {
    const claims = readClaims();
    return send(res, 200, stats(claims));
  }

  if (req.method === 'POST' && pathname === '/api/claims') {
    const body = await parseBody(req);
    const claims = readClaims();
    const risk = calculateFraudScore(body, claims);
    const claim = {
      id: createClaimId(claims),
      patient: body.patient || 'Unknown Patient',
      policy: body.policy || 'POL-0000',
      hospital: body.hospital || 'Unspecified Hospital',
      treatment: body.treatment || 'General Treatment',
      amount: Number(body.amount || 0),
      documents: Number(body.documents || 0),
      priority: Number(body.priority || 3),
      burstTime: Number(body.burstTime || 4),
      memoryRequired: Number(body.memoryRequired || 128),
      status: 'Queued',
      fraudScore: risk.fraudScore,
      riskLevel: risk.riskLevel,
      locked: false,
      officerComment: 'New claim submitted and placed in process queue',
      createdAt: new Date().toISOString()
    };
    claims.push(claim);
    writeClaims(claims);
    return send(res, 201, claim);
  }

  if (req.method === 'PATCH' && pathname.startsWith('/api/claims/')) {
    const id = decodeURIComponent(pathname.split('/').pop());
    const body = await parseBody(req);
    const claims = readClaims();
    const index = claims.findIndex(c => c.id === id);
    if (index === -1) return send(res, 404, { error: 'Claim not found' });
    claims[index] = {
      ...claims[index],
      status: body.status || claims[index].status,
      officerComment: body.officerComment || claims[index].officerComment,
      locked: typeof body.locked === 'boolean' ? body.locked : claims[index].locked,
      updatedAt: new Date().toISOString()
    };
    writeClaims(claims);
    return send(res, 200, claims[index]);
  }

  if (req.method === 'POST' && pathname === '/api/schedule') {
    const body = await parseBody(req);
    const algorithm = body.algorithm || 'fcfs';
    const claims = getActiveClaims(readClaims());
    let result;
    if (algorithm === 'priority') result = { segments: simulatePriority(claims), summary: simulatePriority(claims) };
    else if (algorithm === 'roundRobin') {
      const rr = simulateRoundRobin(claims, Number(body.quantum || 3));
      result = { segments: rr.segments, summary: rr.summary };
    } else result = { segments: simulateFCFS(claims), summary: simulateFCFS(claims) };

    const summary = result.summary || result.segments;
    const avgWaiting = summary.length ? Number((summary.reduce((s, c) => s + c.waitingTime, 0) / summary.length).toFixed(2)) : 0;
    const avgTurnaround = summary.length ? Number((summary.reduce((s, c) => s + c.turnaroundTime, 0) / summary.length).toFixed(2)) : 0;
    return send(res, 200, { algorithm, avgWaiting, avgTurnaround, ...result });
  }

  if (req.method === 'POST' && pathname === '/api/memory') {
    const body = await parseBody(req);
    const blocks = Array.isArray(body.blocks) && body.blocks.length ? body.blocks : [128, 256, 512, 1024];
    const strategy = body.strategy || 'firstFit';
    const claims = getActiveClaims(readClaims());
    return send(res, 200, simulateMemory(claims, strategy, blocks));
  }

  if (req.method === 'POST' && pathname === '/api/reset') {
    const sample = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'sample-claims.json'), 'utf8'));
    writeClaims(sample);
    return send(res, 200, { message: 'Sample data restored', total: sample.length });
  }

  return notFound(res);
}

const routeToFile = {
  '/': 'views/login.html',
  '/login': 'views/login.html',
  '/dashboard': 'views/dashboard.html',
  '/submit-claim': 'views/submit-claim.html',
  '/officer-review': 'views/officer-review.html',
  '/tracking': 'views/tracking.html',
  '/os-simulation': 'views/os-simulation.html'
};

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'OPTIONS') return send(res, 204, '');
    const urlObj = new URL(req.url, `http://${req.headers.host}`);
    const pathname = urlObj.pathname;

    if (pathname.startsWith('/api/')) {
      return await handleApi(req, res, urlObj);
    }

    if (routeToFile[pathname]) {
      return serveFile(res, path.join(ROOT, routeToFile[pathname]));
    }

    if (pathname.startsWith('/public/')) {
      return serveFile(res, path.join(ROOT, pathname));
    }

    if (pathname.startsWith('/diagrams/')) {
      return serveFile(res, path.join(ROOT, pathname));
    }

    return notFound(res);
  } catch (error) {
    return send(res, 500, { error: error.message || 'Internal Server Error' });
  }
});

server.listen(PORT, () => {
  console.log(`OS CCP Health Claim System running at http://localhost:${PORT}`);
});
