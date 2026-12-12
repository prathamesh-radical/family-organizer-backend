const http = require('http');

function request(method, path, {token, body} = {}) {
  const payload = body ? JSON.stringify(body) : null;
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '193.203.166.175',
        port: 3000,
        path: `/api${path}`,
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(payload ? {'Content-Length': Buffer.byteLength(payload)} : {}),
          ...(token ? {Authorization: `Bearer ${token}`} : {}),
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          let json = {};
          try {
            json = JSON.parse(data || '{}');
          } catch {
            json = {raw: data};
          }
          resolve({status: res.statusCode, json});
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function step(name, fn) {
  try {
    const result = await fn();
    console.log(`PASS  ${name}`);
    return result;
  } catch (error) {
    console.log(`FAIL  ${name}: ${error.message}`);
    throw error;
  }
}

async function main() {
  const email = `mobile_test_${Date.now()}@famly.test`;
  const password = 'password123';

  await step('health', async () => {
    const res = await request('GET', '/health');
    if (res.status !== 200) throw new Error(`status ${res.status}`);
  });

  const registered = await step('register', async () => {
    const res = await request('POST', '/auth/register', {
      body: {name: 'Mobile Tester', email, password},
    });
    if (res.status !== 201 || !res.json.data?.token) throw new Error(JSON.stringify(res.json));
    return res.json.data;
  });

  let token = registered.token;

  await step('login existing', async () => {
    const res = await request('POST', '/auth/login', {
      body: {email: 'rahul2@famly.test', password: 'password123'},
    });
    if (res.status !== 200 || !res.json.data?.token) throw new Error(JSON.stringify(res.json));
    token = res.json.data.token;
    return res.json.data.user;
  });

  await step('me / profile patch', async () => {
    const res = await request('PATCH', '/auth/me', {
      token,
      body: {avatar_color: '#123B64', avatar_emoji: '🌟'},
    });
    if (res.status !== 200) throw new Error(JSON.stringify(res.json));
  });

  const family = await step('family me', async () => {
    const res = await request('GET', '/families/me', {token});
    if (res.status !== 200 || !res.json.data?.id) throw new Error(JSON.stringify(res.json));
    return res.json.data;
  });

  const task = await step('create task', async () => {
    const res = await request('POST', '/tasks', {
      token,
      body: {
        title: 'Mobile E2E chore',
        category: 'chores',
        due_date: new Date().toISOString().slice(0, 10),
        due_time: '18:00',
        assigned_to: family.members?.[0]?.id || null,
      },
    });
    if (![200, 201].includes(res.status) || !res.json.data?.id) throw new Error(JSON.stringify(res.json));
    return res.json.data;
  });

  await step('dashboard', async () => {
    const res = await request('GET', '/dashboard', {token});
    if (res.status !== 200) throw new Error(JSON.stringify(res.json));
  });

  await step('tasks list', async () => {
    const res = await request('GET', '/tasks?filter=all', {token});
    if (res.status !== 200) throw new Error(JSON.stringify(res.json));
  });

  await step('task detail + comment', async () => {
    const detail = await request('GET', `/tasks/${task.id}`, {token});
    if (detail.status !== 200) throw new Error(JSON.stringify(detail.json));
    const comment = await request('POST', `/tasks/${task.id}/comments`, {
      token,
      body: {comment: 'From mobile e2e'},
    });
    if (![200, 201].includes(comment.status)) throw new Error(JSON.stringify(comment.json));
  });

  await step('lists grocery', async () => {
    const res = await request('GET', '/lists/grocery', {token});
    if (res.status !== 200) throw new Error(JSON.stringify(res.json));
    const add = await request('POST', '/lists/grocery/items', {
      token,
      body: {name: 'Mobile milk'},
    });
    if (![200, 201].includes(add.status)) throw new Error(JSON.stringify(add.json));
  });

  await step('calendar', async () => {
    const now = new Date();
    const res = await request(
      'GET',
      `/calendar?year=${now.getFullYear()}&month=${now.getMonth() + 1}`,
      {token}
    );
    if (res.status !== 200 || !res.json.data?.items) throw new Error(JSON.stringify(res.json));
  });

  await step('kids', async () => {
    const res = await request('GET', '/kids', {token});
    if (res.status !== 200) throw new Error(JSON.stringify(res.json));
  });

  await step('summary', async () => {
    const res = await request('GET', '/summary/weekly', {token});
    if (res.status !== 200) throw new Error(JSON.stringify(res.json));
  });

  await step('ai plan', async () => {
    const res = await request('POST', '/ai/plan', {token, body: {}});
    if (![200, 201].includes(res.status)) throw new Error(JSON.stringify(res.json));
  });

  await step('sync status', async () => {
    const res = await request('GET', '/calendar/sync', {token});
    if (res.status !== 200) throw new Error(JSON.stringify(res.json));
  });

  await step('settings', async () => {
    const res = await request('GET', '/settings', {token});
    if (res.status !== 200) throw new Error(JSON.stringify(res.json));
  });

  await step('notifications', async () => {
    const res = await request('GET', '/notifications', {token});
    if (res.status !== 200) throw new Error(JSON.stringify(res.json));
  });

  await step('complete task', async () => {
    const res = await request('PATCH', `/tasks/${task.id}`, {
      token,
      body: {status: 'done'},
    });
    if (res.status !== 200) throw new Error(JSON.stringify(res.json));
  });

  console.log('\nAll mobile API flows passed.');
}

main().catch((error) => {
  console.error('\nStopped on error:', error.message);
  process.exit(1);
});
