import { once } from 'node:events';
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';

export const learner = { email: 'ogrenci-csp@example.test', password: 'test-odasi-2026' };
export const updatedPassword = 'yenilenen-test-odasi-2026';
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

function fixtureSession(token = 'fixture') {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const expires_at = Math.floor(Date.now() / 1000) + 3600;
  const access_token = [encode({ typ: 'JWT', alg: 'HS256' }), encode({ sub: user.id, exp: expires_at }), token].join('.');
  return { access_token, refresh_token: token, expires_at, expires_in: 3600, token_type: 'bearer', user };
}

async function readJson(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString());
}

export async function startFixture() {
  const origins = new Set();
  const counts = { logins: 0, realtime: 0, recoveries: 0, passwordUpdates: 0 };
  const session = fixtureSession();
  const recoverySession = fixtureSession('fixture-recovery');
  let recoveryUrl = null;
  let password = learner.password;
  let seated = false;
  let startedAt = null;
  const currentRoom = () => ({ ...room, participants: Number(seated), occupiedSeats: seated ? [1] : [], mySeat: seated ? 1 : null });
  const progress = {
    targetMinutes: 60, todayMinutes: 35, weekStart: '2026-12-28', myRank: 2, myPoints: 20,
    leaderboard: [
      { rank: 1, label: 'Öğrenci 02468ACE', points: 32, isMe: false },
      { rank: 2, label: 'Öğrenci 1234ABCD', points: 20, isMe: true },
      { rank: 2, label: 'Öğrenci 87654321', points: 20, isMe: false },
      { rank: 3, label: 'Öğrenci 13579BDF', points: 10, isMe: false },
    ],
    feedback: [{ tag: 'focused', count: 3 }, { tag: 'helpful', count: 1 }],
  };
  const rpc = {
    etut_get_progress: () => progress,
    etut_set_goal: ({ p_target_minutes }) => {
      progress.targetMinutes = p_target_minutes;
      return progress;
    },
    etut_list_room_directory: () => ({
      publicPage: { rooms: [currentRoom()], nextCursor: null },
      privatePage: { rooms: [], nextCursor: null },
      activeRoom: seated ? currentRoom() : null,
    }),
    etut_join_room: () => {
      seated = true;
      startedAt ??= Date.now();
      return currentRoom();
    },
    etut_leave_room: () => { seated = false; return null; },
    etut_get_profile: () => ({ username: 'ogrenci_csp', age: 18, noticeVersion: '2026-12-03', acknowledgedAt: user.created_at }),
    etut_is_admin: () => false,
    etut_get_round: () => ({ round: 0, startedAt: null, serverNow: Date.now(), workMinutes: 25, breakMinutes: 5 }),
    etut_get_playlist: () => ({ tracks: [track], selectedId: track.id, startedAt, serverNow: Date.now() }),
  };

  async function respond(request, response) {
    const { origin } = request.headers;
    if (origins.has(origin)) response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Access-Control-Allow-Headers', 'authorization, apikey, content-type, x-client-info, x-supabase-api-version');
    response.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
    if (request.method === 'OPTIONS') {
      response.writeHead(204).end();
      return;
    }
    response.setHeader('Content-Type', 'application/json');
    const { pathname, searchParams } = new URL(request.url, 'http://127.0.0.1');
    const send = (data, status = 200) => response.writeHead(status).end(JSON.stringify(data));

    if (request.method === 'POST' && pathname === '/auth/v1/token' && searchParams.get('grant_type') === 'password') {
      const credentials = await readJson(request);
      if (credentials.email !== learner.email || credentials.password !== password) {
        return send({ message: 'Fixture login rejected' }, 401);
      }
      counts.logins++;
      return send(session);
    }
    if (request.method === 'POST' && pathname === '/auth/v1/recover') {
      const { email } = await readJson(request);
      const redirectTo = searchParams.get('redirect_to');
      const redirect = URL.canParse(redirectTo) ? new URL(redirectTo) : null;
      if (email !== learner.email || redirect?.pathname !== '/sifre-yenile' || !origins.has(redirect.origin)) {
        return send({ message: 'Fixture recovery rejected' }, 400);
      }
      const { access_token, refresh_token, expires_at, expires_in, token_type } = recoverySession;
      redirect.hash = new URLSearchParams({
        access_token, refresh_token, expires_at, expires_in, token_type, type: 'recovery',
      }).toString();
      recoveryUrl = redirect.href;
      counts.recoveries++;
      return send({});
    }

    const authorization = request.headers.authorization;
    const isRecovery = recoveryUrl !== null && authorization === 'Bearer ' + recoverySession.access_token;
    if (!isRecovery && authorization !== 'Bearer ' + session.access_token) {
      return send({ message: 'Fixture session required' }, 401);
    }
    if (pathname === '/auth/v1/user' && request.method === 'GET') return send(user);
    if (pathname === '/auth/v1/user' && request.method === 'PUT') {
      const change = await readJson(request);
      if (!isRecovery || change.password !== updatedPassword) {
        return send({ message: 'Fixture password update rejected' }, 400);
      }
      password = change.password;
      counts.passwordUpdates++;
      return send(user);
    }
    const action = pathname.split('/').at(-1);
    if (pathname.startsWith('/rest/v1/rpc/') && Object.hasOwn(rpc, action)) {
      const args = action === 'etut_set_goal' ? await readJson(request) : undefined;
      return send(rpc[action](args));
    }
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
    recoveryUrl: () => recoveryUrl,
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
