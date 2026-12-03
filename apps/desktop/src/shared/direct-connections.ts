/** What makes connections of its own, which the request guard never sees. A shared worker could hold one before it can be reached. */
export const DIRECT_CONNECTIONS = ["RTCPeerConnection", "webkitRTCPeerConnection", "WebTransport", "SharedWorker"];
