'use strict';
let controller;
const status = document.getElementById('status');
async function request(invalidRP, conditional = false) {
  controller?.abort();
  const current = new AbortController();
  controller = current;
  status.textContent = invalidRP ? 'Checking invalid relying party rejection' : conditional ? 'Conditional request pending; no modal expected' : 'Waiting for native authentication';
  try {
    await navigator.credentials.get({signal: current.signal, ...(conditional ? {mediation: 'conditional'} : {}), publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rpId: invalidRP ? 'example.invalid' : location.hostname,
      timeout: 30000,
      userVerification: 'preferred',
      hints: ['hybrid']
    }});
    if (controller === current) status.textContent = 'Authentication completed; response discarded';
  } catch (error) {
    if (controller !== current) return;
    const known = new Set(['AbortError', 'NotAllowedError', 'SecurityError', 'NotSupportedError']);
    status.textContent = known.has(error.name) ? error.name : 'Authentication failed';
  } finally {
    if (controller === current) controller = undefined;
  }
}
document.getElementById('conditional').onclick = () => request(false, true);
document.getElementById('request').onclick = () => request(false);
document.getElementById('wrong-rp').onclick = () => request(true);
document.getElementById('abort').onclick = () => controller?.abort();
window.addEventListener('pagehide', () => controller?.abort());
