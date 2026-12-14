// Endpoint classes for the perf lab's k6 scripts. Each class sends its routes in a fixed rotation by the scenario's
// iteration number, so every segment of a run carries the same mix.
import http from 'k6/http'
import crypto from 'k6/crypto'
import exec from 'k6/execution'

const tokens = JSON.parse(open(__ENV.LAB_TOKENS))

export const uuid = text => {
  const h = crypto.md5(text, 'hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}
const sessionCookie = userID => crypto.sha256(`lab-session-${userID}`, 'base64rawurl')

// Every segment sends each class's routes in the same rotation, so a segment's latency does not depend on its mix.
const turn = () => exec.scenario.iterationInTest
const guest = { Authorization: `Bearer ${tokens.guest}` }
const bearer = entry => ({ Authorization: `Bearer ${entry.token}` })
const get = (base, route, path, headers, name) => http.get(base + path, { headers, tags: { name, route } })

// Fixed users per route keep each route's work the same in every segment: user-3 has about 840 logs at 10x.
// Logs 20501 to 70000 belong to users 2 to 60, none of them deleted; the seed deletes every 83rd log.
const liveLog = n => {
  const log = 20501 + (n * 7919) % 49500
  return log % 83 ? log : log + 1
}
const reader = tokens.users[1]
const contest = uuid('contest-1')
const learner = uuid('user-3')
const routes = {
  'anonymous-read': [
    ['log', () => `/immersion/logs/${uuid(`log-${liveLog(turn())}`)}`],
    ['profile', () => `/immersion/users/${learner}/profile`],
    ['user logs', () => `/immersion/users/${learner}/logs`],
    ['contest leaderboard', () => `/immersion/contests/${contest}/leaderboard`],
  ],
  'signed-in-read': [
    ['ongoing registrations', () => '/immersion/contests/ongoing-registrations'],
    ['contest registration', () => `/immersion/contests/${contest}/registration`],
  ],
}

export const classes = {
  'anonymous-read': base => {
    const [route, path] = routes['anonymous-read'][turn() % 4]
    return get(base, route, path(), guest, 'anonymous-read')
  },
  'signed-in-read': base => {
    const [route, path] = routes['signed-in-read'][turn() % 2]
    return get(base, route, path(), bearer(reader), 'signed-in-read')
  },
  write: base => {
    const writer = tokens.users[2 + (turn() % 8)]
    const body = JSON.stringify({ language_code: 'jpn', activity_id: 1, amount: 10, unit_key: 'pages', tags: [] })
    return http.post(`${base}/immersion/logs`, body, {
      headers: { ...bearer(writer), 'Content-Type': 'application/json' },
      tags: { name: 'write', route: 'create log' },
    })
  },
  identity: base => get(base, 'session', '/identity/session',
    { ...guest, Cookie: `tadoku_session=${sessionCookie(tokens.sessions[2 + (turn() % 8)])}` }, 'identity'),
  export: base => get(base, 'export', '/immersion/logs/export?format=csv', bearer(reader), 'export'),
}
