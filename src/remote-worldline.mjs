import { Worldline, hash } from './worldline.mjs';

const TRUSTED_SCHEMA = 'mondayid.worldline.snapshot.v0.4.0';
const LEGACY_SCHEMA = 'mondayid.worldline.snapshot.v0.3.0';

const parseValue = (value) => {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return value; }
};

export function externalEventToLocal(event = {}) {
  return {
    id: event.eventId || event.id,
    at: event.timestampIso || event.at,
    kind: event.kind || 'fact',
    subject: event.subject || event.eventId || event.id || 'external',
    payload: {
      predicate: event.predicate ?? null,
      value: parseValue(event.valueJson ?? event.payload ?? null),
      host: event.host ?? null
    },
    evidence: {
      sourceRef: event.sourceRef ?? null,
      verificationReceipt: event.verificationReceipt ?? null,
      writerKeyId: event.writerKeyId ?? null
    },
    epistemic: String(event.epistemicStatus || event.epistemic || 'observed').toLowerCase()
  };
}

const MAX_SNAPSHOT_BYTES = 2 * 1024 * 1024;

async function readBoundedSnapshot(response, signal) {
  const declared = Number(response.headers?.get('content-length'));
  if (declared > MAX_SNAPSHOT_BYTES) {
    void response.body?.cancel().catch(()=>{});
    throw new Error('WORLDLINE_RESPONSE_TOO_LARGE');
  }
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    const abort = () => { void reader.cancel().catch(()=>{}); };
    signal.addEventListener('abort', abort, {once:true});
    const chunks = [];
    let bytes = 0;
    try {
      for (;;) {
        signal.throwIfAborted();
        const {done,value} = await reader.read();
        signal.throwIfAborted();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > MAX_SNAPSHOT_BYTES) {
          void reader.cancel().catch(()=>{});
          throw new Error('WORLDLINE_RESPONSE_TOO_LARGE');
        }
        chunks.push(value);
      }
      return JSON.parse(Buffer.concat(chunks, bytes).toString('utf8'));
    } finally {
      signal.removeEventListener('abort',abort);
      reader.releaseLock();
    }
  }
  // Explicit injected adapters (e.g. local test fixtures) may expose json() only.
  const snapshot = await response.json();
  if (Buffer.byteLength(JSON.stringify(snapshot),'utf8') > MAX_SNAPSHOT_BYTES) {
    throw new Error('WORLDLINE_RESPONSE_TOO_LARGE');
  }
  return snapshot;
}

export async function fetchWorldlineSnapshot({
  baseUrl,
  limit = 10,
  trust = 'trusted',
  readerToken = process.env.MONDAYID_WORLDLINE_READ_TOKEN,
  fetchImpl = globalThis.fetch,
  timeoutMs = 10000
} = {}) {
  if (!baseUrl) return { ok:false, code:'NO_WORLDLINE_URL' };
  if (typeof fetchImpl !== 'function') return { ok:false, code:'NO_FETCH' };
  if (!['trusted','legacy'].includes(trust)) return { ok:false, code:'INVALID_TRUST_MODE' };
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) return {ok:false,code:'WORLDLINE_INVALID_LIMIT'};
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60000) return {ok:false,code:'WORLDLINE_INVALID_TIMEOUT'};
  const trusted = trust === 'trusted';
  let url;
  try {
    const base = new URL(baseUrl);
    if (base.protocol !== 'https:' || base.username || base.password) throw new Error('origin');
    url = new URL(trusted ? '/worldline/v4/snapshot' : '/worldline/snapshot', base);
  } catch {
    return {ok:false,code:'WORLDLINE_INVALID_URL'};
  }
  url.searchParams.set('limit', String(limit));
  const controller = new AbortController();
  let timer;
  const deadline = new Promise(resolve=>{
    timer=setTimeout(()=>{
      controller.abort();
      resolve({ok:false,code:'WORLDLINE_TIMEOUT'});
    },timeoutMs);
  });
  const request = (async()=>{
    let response;
    try {
      response = await fetchImpl(url,{redirect:'error',signal:controller.signal,
        ...(readerToken ? {headers:{authorization:`Bearer ${readerToken}`}} : {})});
    } catch {
      return {ok:false,code:controller.signal.aborted ? 'WORLDLINE_TIMEOUT' : 'WORLDLINE_FETCH_FAILED'};
    }
    if (controller.signal.aborted) return {ok:false,code:'WORLDLINE_TIMEOUT'};
    if (!response?.ok) {
      void response?.body?.cancel().catch(()=>{});
      return {ok:false, code:'WORLDLINE_HTTP_ERROR', status:response?.status ?? null};
    }
    let snapshot;
    try {
      snapshot = await readBoundedSnapshot(response,controller.signal);
    } catch(error) {
      return {ok:false,code:controller.signal.aborted ? 'WORLDLINE_TIMEOUT' :
        error?.message === 'WORLDLINE_RESPONSE_TOO_LARGE' ? 'WORLDLINE_RESPONSE_TOO_LARGE' : 'WORLDLINE_INVALID_JSON'};
    }
    const expectedSchema = trusted ? TRUSTED_SCHEMA : LEGACY_SCHEMA;
    const trustedMarkerOk = !trusted || snapshot?.trust === 'AUTHENTICATED_MACHINE_WRITER';
    if (snapshot?.schema !== expectedSchema || snapshot?.readOnly !== true ||
        !Array.isArray(snapshot?.events) || !trustedMarkerOk ||
        snapshot.events.length > limit ||
        snapshot.events.some(event=>!event || typeof event !== 'object' || Array.isArray(event))) {
      return {ok:false,code:'WORLDLINE_SCHEMA_MISMATCH',trust};
    }
    return {ok:true,trust,url:String(url),snapshot};
  })();
  try {return await Promise.race([request,deadline]);}
  finally {clearTimeout(timer);}
}

export function seedWorldlineFromSnapshot(snapshot, worldline = new Worldline()) {
  let revision = worldline.revision();
  let imported = 0;
  // Bind this receipt to the exact snapshot, not the number of local writes
  // made during a particular replay. Reject a changed snapshot under the
  // same receipt identity before it is allowed to add events.
  const receiptId = 'remote-snapshot:' + (snapshot?.generatedAtIso || 'unknown');
  const snapshotDigest = hash(snapshot ?? null);
  const previousReceipt = worldline.get(receiptId);
  if (previousReceipt && previousReceipt.payload?.snapshotDigest !== snapshotDigest) {
    return { ok:false, code:'IDEMPOTENCY_CONFLICT', eventId:receiptId, imported, worldline };
  }

  // The remote snapshot endpoint returns newest records first. Worldline
  // materialization is last-write-wins, so replay must be oldest -> newest.
  // Invalid/missing timestamps must never overwrite a dated verified record.
  const chronological = [...(snapshot?.events || [])].sort((a, b) => {
    const atA = Date.parse(a?.timestampIso || a?.at || '');
    const atB = Date.parse(b?.timestampIso || b?.at || '');
    const validA = Number.isFinite(atA);
    const validB = Number.isFinite(atB);
    if (validA !== validB) return validA ? 1 : -1;
    if (!validA) return 0;
    return atA - atB;
  });

  for (const external of chronological) {
    const local = externalEventToLocal(external);
    if (!local.id) continue;
    // Do not let an undated historical record acquire each reader's wall-clock time.
    if (!local.at) local.at = worldline.get(local.id)?.at || 'undated';
    const out = worldline.append(local, revision);
    if (!out.ok) return { ...out, imported, worldline };
    revision = out.revision;
    if (!out.duplicate) imported += 1;
  }

  const conflicts = snapshot?.conflictProbe?.conflicts || [];
  const trusted = snapshot?.schema === TRUSTED_SCHEMA && snapshot?.trust === 'AUTHENTICATED_MACHINE_WRITER';
  const receipt = worldline.append({
    id: receiptId,
    // Bind identity to snapshot time. Replay legacy receipts with their original timestamps.
    at: previousReceipt?.at || snapshot?.generatedAtIso || 'undated',
    kind: 'receipt',
    subject: 'remote-worldline-snapshot',
    payload: {
      schema: snapshot?.schema,
      generatedAtIso: snapshot?.generatedAtIso || null,
      imported:previousReceipt?.payload?.imported ?? imported,
      snapshotDigest,
      trust: snapshot?.trust || 'LEGACY_UNAUTHENTICATED_STREAM',
      trusted,
      conflictEventPresent: Boolean(snapshot?.conflictProbe?.event),
      conflictCount: conflicts.length
    },
    evidence: {
      transport: trusted ? 'http-trusted-machine-read' : 'http-legacy-readonly'
    },
    epistemic: 'verified'
  }, revision);

  if (!receipt.ok) return { ...receipt, imported, worldline };
  return { ok:true, imported, revision:receipt.revision, worldline };
}

export async function recoverWorldline(options = {}) {
  const fetched = await fetchWorldlineSnapshot(options);
  if (!fetched.ok) return fetched;
  const seeded = seedWorldlineFromSnapshot(fetched.snapshot, options.worldline || new Worldline());
  return { ...seeded, trust:fetched.trust, snapshot:fetched.snapshot, url:fetched.url };
}

export const worldlineSchemas = Object.freeze({
  trusted:TRUSTED_SCHEMA,
  legacy:LEGACY_SCHEMA
});
