function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Memverifikasi worker token terbatas (bukan deploy key Convex).
 * Mendukung dua token aktif sementara (`BLANCHEALTH_WORKER_TOKEN` dan
 * `BLANCHEALTH_WORKER_TOKEN_NEXT`) untuk rotasi tanpa downtime.
 */
export function verifyWorkerToken(request: Request): boolean {
  const auth = request.headers.get("authorization");
  if (!auth || !auth.startsWith("Bearer ")) {
    return false;
  }
  const presented = auth.slice("Bearer ".length).trim();
  if (!presented) return false;

  const current = process.env.BLANCHEALTH_WORKER_TOKEN?.trim();
  const next = process.env.BLANCHEALTH_WORKER_TOKEN_NEXT?.trim();

  if (current && constantTimeEqual(presented, current)) return true;
  if (next && constantTimeEqual(presented, next)) return true;
  return false;
}
