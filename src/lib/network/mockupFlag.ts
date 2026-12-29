// Network v2 clickable mockup. Hidden unless this is exactly 'true'.
// Absent in Production. Local and Preview only when the flag is set on purpose.
export function networkV2MockupLive(): boolean {
  return process.env.NETWORK_V2_MOCKUP === 'true';
}
