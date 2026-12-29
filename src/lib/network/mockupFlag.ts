// Network v2 clickable mockup. Hidden unless the flag is exactly 'true'
// and this is not the Vercel Production deployment.
// Read at request time. Never treat NODE_ENV as the gate: preview builds use production.
export function networkV2MockupLive(): boolean {
  if (process.env.VERCEL_ENV === 'production') return false;
  return process.env.NETWORK_V2_MOCKUP === 'true';
}
