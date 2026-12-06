// @ts-check
// Sends the rendered file to the vvv server, which writes it to the output path.

/**
 * POST the bytes to /__output.
 * The body is a Blob, not the bytes themselves: Chrome copies a byte-array body into the DevTools
 * Network.requestWillBeSent event twice, base64 and escaped, about 5.4 characters per byte,
 * and above about 100 MB that message is longer than the longest string Node can make,
 * so Playwright crashes reading it. Chrome leaves a Blob body out of the event.
 * @param {Uint8Array} bytes
 */
export async function postOutput(bytes) {
  const res = await fetch('/__output', { method: 'POST', body: new Blob([/** @type {Uint8Array<ArrayBuffer>} */ (bytes)]) });
  if (!res.ok) throw new Error(`saving the output failed: ${res.status} ${await res.text()}`);
}
