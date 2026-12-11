const URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const PASS = process.env.TRIP_PASSCODE || '';

async function redis(cmds) {
  const r = await fetch(URL + '/pipeline', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmds),
  });
  if (!r.ok) throw new Error('redis ' + r.status);
  return r.json();
}

function toObj(v) {
  if (Array.isArray(v)) {
    const o = {};
    for (let i = 0; i < v.length; i += 2) o[v[i]] = v[i + 1];
    return o;
  }
  return v && typeof v === 'object' ? v : {};
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!URL || !TOKEN) return res.status(503).json({ error: 'storage' });
  if (PASS && req.headers['x-passcode'] !== PASS) return res.status(401).json({ error: 'passcode' });
  try {
    if (req.method === 'GET') {
      const have = String(req.query && req.query.rev != null ? req.query.rev : '');
      const [rv] = await redis([['GET', 'fk:rev']]);
      const rev = String(rv.result == null ? '0' : rv.result);
      if (have === rev) return res.status(200).json({ rev, same: true });
      const [a, b, m] = await redis([['HGETALL', 'fk:cells'], ['HGETALL', 'fk:places'], ['HGETALL', 'fk:memos']]);
      return res.status(200).json({ rev, cells: toObj(a.result), places: toObj(b.result), memos: toObj(m.result) });
    }
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
      const ops = Array.isArray(body.ops) ? body.ops.slice(0, 200) : [];
      const cmds = [];
      for (const o of ops) {
        const h = o.t === 'cell' ? 'fk:cells' : o.t === 'place' ? 'fk:places' : o.t === 'memo' ? 'fk:memos' : null;
        if (!h || typeof o.k !== 'string' || o.k.length > 80) continue;
        if (o.v == null) cmds.push(['HDEL', h, o.k]);
        else {
          const v = typeof o.v === 'string' ? o.v : JSON.stringify(o.v);
          if (v.length <= (o.t === 'place' ? 200000 : o.t === 'memo' ? 40000 : 4000)) cmds.push(['HSET', h, o.k, v]);
        }
      }
      if (cmds.length) {
        cmds.push(['INCR', 'fk:rev']);
        await redis(cmds);
      }
      return res.status(200).json({ ok: true, n: cmds.length });
    }
    return res.status(405).end();
  } catch (e) {
    return res.status(500).json({ error: 'server' });
  }
};
