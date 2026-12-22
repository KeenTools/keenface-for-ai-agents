// SPDX-License-Identifier: Apache-2.0

// The peer is the immediate parent (or child) of this frame. This fixture
// deliberately supports only deployments with a known, non-opaque origin.
export function pinned(peer, origin) {
  if (!peer || peer === window || typeof origin !== 'string' ||
      !origin.startsWith('https://') || new URL(origin).origin !== origin) throw Error('Invalid peer')
  return {
    listen(receive, signal) {
      window.addEventListener('message', event => {
        if (event.source !== peer || event.origin !== origin || event.data?.jsonrpc !== '2.0') return
        receive(event.data)
      }, { signal })
    },
    send(message) { peer.postMessage(message, origin) },
  }
}
