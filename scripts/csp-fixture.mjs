import { once } from 'node:events';
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';

export const learner = { email: 'ogrenci-csp@example.test', password: 'test-odasi-2026' };
export const roomName = 'CSP matematik etüdü';
export const trackTitle = 'Yerel oynatıcı kontrolü';
export const youtubeOrigin = 'https://www.youtube-nocookie.com';

const user = {
  id: '00000000-0000-4000-8000-000000000001',
  email: learner.email,
  role: 'authenticated',
  aud: 'authenticated',
  app_metadata: {},
  user_metadata: {},
  email_confirmed_at: '2026-12-03T00:00:00.000Z',
  created_at: '2026-12-03T00:00:00.000Z',
};
const room = {
  id: '00000000-0000-4000-8000-000000000002',
  ownerId: user.id,
  name: roomName,
  subject: 'Matematik',
  capacity: 5,
  visibility: 'public',
  workMinutes: 25,
  breakMinutes: 5,
  status: 'waiting',
  inviteToken: null,
};
const track = {
  id: '00000000-0000-4000-8000-000000000003',
  provider: 'youtube',
  mediaId: 'M7lc1UVf-VE',
  title: trackTitle,
};

function fixtureSession() {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const expires_at = Math.floor(Date.now() / 1000) + 3600;
  const access_token = [encode({ typ: 'JWT', alg: 'HS256' }), encode({ sub: user.id, exp: expires_at }), 'fixture'].join('.');
  return { access_token, refresh_token: 'fixture', expires_at, expires_in: 3600, token_type: 'bearer', user };
}

async function readCredentials(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const { email, password } = JSON.parse(Buffer.concat(chunks).toString());
  return email === learner.email && password === learner.password;
}

export async function startFixture() {
  const origins = new Set();
  const counts = { logins: 0, realtime: 0 };
  const session = fixtureSession();
  let seated = false;
  const currentRoom = () => ({ ...room, participants: Number(seated), occupiedSeats: seated ? [1] : [], mySeat: seated ? 1 : null });
  const rpc = {
    etut_list_rooms: () => [currentRoom()],
    etut_join_room: () => { seated = true; return currentRoom(); },
    etut_leave_room: () => { seated = false; return null; },
    etut_get_profile: () => ({ username: 'ogrenci_csp', age: 18, noticeVersion: '2026-12-03', acknowledgedAt: user.created_at }),
    etut_is_admin: () => false,
    etut_get_round: () => ({ round: 0, startedAt: null, serverNow: Date.now(), workMinutes: 25, breakMinutes: 5 }),
    etut_get_playlist: () => ({ tracks: [track], selectedId: track.id, startedAt: Date.now(), serverNow: Date.now() }),
  };

  async function respond(request, response) {
    const { origin } = request.headers;
    if (origins.has(origin)) response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Access-Control-Allow-Headers', 'authorization, apikey, content-type, x-client-info, x-supabase-api-version');
    response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    if (request.method === 'OPTIONS') {
      response.writeHead(204).end();
      return;
    }
    response.setHeader('Content-Type', 'application/json');
    const { pathname, searchParams } = new URL(request.url, 'http://127.0.0.1');
    const send = (data, status = 200) => response.writeHead(status).end(JSON.stringify(data));

    if (request.method === 'POST' && pathname === '/auth/v1/token' && searchParams.get('grant_type') === 'password') {
      if (!await readCredentials(request)) return send({ message: 'Fixture login rejected' }, 401);
      counts.logins++;
      return send(session);
    }
    if (request.headers.authorization !== 'Bearer ' + session.access_token) {
      return send({ message: 'Fixture session required' }, 401);
    }
    if (pathname === '/auth/v1/user') return send(user);
    const action = pathname.split('/').at(-1);
    if (pathname.startsWith('/rest/v1/rpc/') && Object.hasOwn(rpc, action)) return send(rpc[action]());
    return send({ message: 'Fixture route not found' }, 404);
  }

  const server = createServer((request, response) => {
    void respond(request, response).catch(() => response.writeHead(500).end());
  });
  const sockets = new WebSocketServer({ server, path: '/realtime/v1/websocket' });
  sockets.on('connection', socket => socket.on('message', source => {
    const [joinRef, ref, topic, event, payload] = JSON.parse(source.toString());
    if (event === 'phx_join') counts.realtime++;
    if (!['phx_join', 'heartbeat', 'phx_leave'].includes(event)) return;
    const postgres_changes = payload?.config?.postgres_changes?.map((change, index) => ({ id: index + 1, ...change }));
    socket.send(JSON.stringify([joinRef, ref, topic, 'phx_reply', {
      status: 'ok', response: postgres_changes ? { postgres_changes } : {},
    }]));
  }));

  await once(server.listen(0, '127.0.0.1'), 'listening');
  return {
    origin: 'http://127.0.0.1:' + server.address().port,
    allowOrigin: origin => origins.add(origin),
    counts,
    async close() {
      for (const socket of sockets.clients) socket.terminate();
      await Promise.all([
        new Promise(resolve => sockets.close(resolve)),
        new Promise(resolve => server.close(resolve)),
      ]);
    },
  };
}
