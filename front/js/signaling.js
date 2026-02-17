/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * P2P FILE TRANSFER - WebRTC Signaling Client with Backpressure Control
 * ═══════════════════════════════════════════════════════════════════════════════
 *
 * Features:
 * - WebRTC DataChannel for peer-to-peer file transfer
 * - Token-based WebSocket authentication (API-driven)
 * - Backpressure control using bufferedAmount (prevents browser crash on 5GB+ files)
 * - Chunked file transfer with progress tracking
 * - Transfer progress reporting to server (for dashboard)
 *
 * ═══════════════════════════════════════════════════════════════════════════════
 */

// ─────────────────────────────────────────────────────────────────────────────────
// CONFIGURACIÓN
// ─────────────────────────────────────────────────────────────────────────────────
//
// Override by defining window.P2P_CONFIG before loading this script:
//
//   <script>
//     window.P2P_CONFIG = { SIGNALING_URL: 'ws://myserver.com/ws/signaling' };
//   </script>
//   <script src="signaling.js"></script>
// ─────────────────────────────────────────────────────────────────────────────────

const DEFAULT_CONFIG = {
    // URL del servidor de señalización WebSocket
    // Se ajusta dinámicamente al protocolo (ws/wss) y puerto actual (nginx:5080 o tunnel:443)
    SIGNALING_URL: `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/ws/signaling`,

    // URL del API REST del backend
    API_URL: window.location.origin,

    // ICE Servers (STUN/TURN) for NAT Traversal
    // Usamos solo Google STUN públicos porque el TURN local no es accesible desde internet
    ICE_SERVERS: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' }
    ],

    // Backpressure Thresholds (CRITICAL for large files)
    BUFFER_HIGH_THRESHOLD: 4 * 1024 * 1024,      // 4MB
    BUFFER_LOW_THRESHOLD: 1024 * 1024,           // 1MB

    // Chunk size for transfer
    CHUNK_SIZE: 64 * 1024,                    // 64KB

    // Progress report interval to server (ms)
    PROGRESS_REPORT_INTERVAL: 1000,           // 1s
};

// Merge with custom config
const CONFIG = { ...DEFAULT_CONFIG, ...(window.P2P_CONFIG || {}) };

// ─────────────────────────────────────────────────────────────────────────────────
// API CLIENT — Room creation/joining via REST
// ─────────────────────────────────────────────────────────────────────────────────

class RoomApiClient {
    /**
     * Create a new room via API.
     * @returns {Promise<{roomId, token, maxPeers}>}
     */
    static async createRoom(roomId, password, maxPeers = 2) {
        const res = await fetch(`${CONFIG.API_URL}/api/rooms`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ roomId, password, maxPeers })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Error creating room');
        return data;
    }

    /**
     * Join an existing room via API (validates password, returns token).
     * @returns {Promise<{roomId, token, currentPeers, maxPeers}>}
     */
    static async joinRoom(roomId, password) {
        const res = await fetch(`${CONFIG.API_URL}/api/rooms/${roomId}/join`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Error joining room');
        return data;
    }

    /**
     * List all rooms (optional search filter).
     * @returns {Promise<Array>}
     */
    static async listRooms(search = '') {
        const params = search ? `?search=${encodeURIComponent(search)}` : '';
        const res = await fetch(`${CONFIG.API_URL}/api/rooms${params}`);
        return res.json();
    }

    /**
     * Get info about a specific room.
     * @returns {Promise<Object>}
     */
    static async getRoom(roomId) {
        const res = await fetch(`${CONFIG.API_URL}/api/rooms/${roomId}`);
        return res.json();
    }
}

// ─────────────────────────────────────────────────────────────────────────────────
// SIGNALING CLIENT — WebSocket connection with token auth
// ─────────────────────────────────────────────────────────────────────────────────

class SignalingClient {
    constructor(roomId, token) {
        this.roomId = roomId;
        this.token = token;
        this.ws = null;
        this.handlers = new Map();
        this.isConnected = false;
        this._heartbeatInterval = null;
        this._lastProgressReport = 0;
    }

    connect() {
        return new Promise((resolve, reject) => {
            if (this.ws) this.ws.close();

            this.ws = new WebSocket(CONFIG.SIGNALING_URL);

            this.ws.onopen = () => {
                console.log('[Signaling] Connected');
                this.isConnected = true;
                this._startHeartbeat();
                this.join();
                resolve();
            };

            this.ws.onmessage = (event) => {
                try {
                    const message = JSON.parse(event.data);
                    console.log('[Signaling] Received:', message.type, message);
                    this._handleMessage(message);
                } catch (e) {
                    console.error('[Signaling] Invalid message:', e);
                }
            };

            this.ws.onclose = (event) => {
                console.log('[Signaling] Disconnected:', event.code, event.reason);
                this.isConnected = false;
                this._stopHeartbeat();
                const handler = this.handlers.get('DISCONNECTED');
                if (handler) handler({ code: event.code, reason: event.reason });
            };

            this.ws.onerror = (error) => {
                console.error('[Signaling] Error:', error);
                this.isConnected = false;
                this._stopHeartbeat();
                reject(error);
            };
        });
    }

    _startHeartbeat() {
        this._stopHeartbeat();
        // Ping every 30 seconds to keep Cloudflare/NAT alive
        this._heartbeatInterval = setInterval(() => {
            if (this.isConnected) {
                // Use CANDIDATE with null payload as a safe "No-Op" message
                // The server forwards it, peers ignore null candidates.
                // This keeps traffic flowing without backend changes.
                this.send({
                    type: 'CANDIDATE',
                    roomId: this.roomId,
                    payload: { candidate: null }
                });
            }
        }, 30000);
    }

    _stopHeartbeat() {
        if (this._heartbeatInterval) {
            clearInterval(this._heartbeatInterval);
            this._heartbeatInterval = null;
        }
    }

    join() {
        this.send({ type: 'JOIN', roomId: this.roomId, token: this.token });
    }

    sendOffer(sdp, targetPeerId) {
        this.send({ type: 'OFFER', roomId: this.roomId, payload: { sdp, target: targetPeerId } });
    }

    sendAnswer(sdp, targetPeerId) {
        this.send({ type: 'ANSWER', roomId: this.roomId, payload: { sdp, target: targetPeerId } });
    }

    sendCandidate(candidate, targetPeerId) {
        this.send({ type: 'CANDIDATE', roomId: this.roomId, payload: { candidate, target: targetPeerId } });
    }

    /**
     * Report transfer progress to server (throttled).
     */
    sendTransferProgress(progress) {
        const now = Date.now();
        if (now - this._lastProgressReport < CONFIG.PROGRESS_REPORT_INTERVAL
            && progress.percent < 100) {
            return; // Throttle
        }
        this._lastProgressReport = now;

        this.send({
            type: 'TRANSFER_PROGRESS',
            roomId: this.roomId,
            payload: {
                fileName: progress.name,
                fileSize: progress.total,
                bytesTransferred: progress.loaded,
                percent: parseFloat(progress.percent),
                direction: progress.type
            }
        });
    }

    send(message) {
        if (this.ws?.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify(message));
        }
    }

    on(type, handler) {
        this.handlers.set(type, handler);
    }

    _handleMessage(message) {
        const handler = this.handlers.get(message.type);
        if (handler) {
            handler(message);
        } else {
            console.log('[Signaling] Unhandled message:', message.type);
        }
    }

    close() {
        if (this.ws) {
            this.ws.close();
            this.ws = null;
        }
        this.isConnected = false;
        this._stopHeartbeat();
    }
}

// ─────────────────────────────────────────────────────────────────────────────────
// WEBRTC PEER CONNECTION
// ─────────────────────────────────────────────────────────────────────────────────

class P2PConnection {
    constructor(signaling, isInitiator = false, targetPeerId = null) {
        this.signaling = signaling;
        this.isInitiator = isInitiator;
        this.targetPeerId = targetPeerId;
        this.pc = null;
        this.dataChannel = null;
        this.onFileReceived = null;
        this.onProgress = null;
        // Signaling handlers are now managed externally by the controller (room-app.js)
    }

    // Handle incoming signals routed from room-app.js
    async handleSignal(msg) {
        if (!this.pc) await this.initialize();

        switch (msg.type) {
            case 'OFFER':
                if (this.isInitiator) {
                    console.log('[WebRTC] Ignoring OFFER - we are initiator');
                    return;
                }
                await this.pc.setRemoteDescription(new RTCSessionDescription(msg.payload.sdp));
                const answer = await this.pc.createAnswer();
                await this.pc.setLocalDescription(answer);
                this.signaling.sendAnswer(answer, this.targetPeerId);
                break;

            case 'ANSWER':
                await this.pc.setRemoteDescription(new RTCSessionDescription(msg.payload.sdp));
                break;

            case 'CANDIDATE':
                if (msg.payload.candidate) {
                    try {
                        await this.pc.addIceCandidate(new RTCIceCandidate(msg.payload.candidate));
                    } catch (e) {
                        console.error('[WebRTC] Error adding ICE candidate:', e);
                    }
                }
                break;
        }
    }

    async initialize() {
        this.pc = new RTCPeerConnection({ iceServers: CONFIG.ICE_SERVERS });

        // ICE Candidate handling
        this.pc.onicecandidate = (event) => {
            if (event.candidate) {
                this.signaling.sendCandidate(event.candidate, this.targetPeerId);
            }
        };

        // Connection state logging
        this.pc.onconnectionstatechange = () => {
            console.log(`[WebRTC] Connection state (${this.targetPeerId}):`, this.pc.connectionState);
            if (this.pc.connectionState === 'connected') {
                console.log(`[WebRTC] ✅ Connected to ${this.targetPeerId}!`);
            } else if (this.pc.connectionState === 'failed') {
                console.error(`[WebRTC] ❌ Connection failed to ${this.targetPeerId}`);
            }
        };

        this.pc.oniceconnectionstatechange = () => {
            console.log(`[WebRTC] ICE state (${this.targetPeerId}):`, this.pc.iceConnectionState);
        };

        // DataChannel handling (for receiver)
        this.pc.ondatachannel = (event) => {
            console.log(`[WebRTC] DataChannel received from ${this.targetPeerId}`);
            this._setupDataChannel(event.channel);
        };

        // If initiator, create DataChannel and send offer
        if (this.isInitiator) {
            await this._createDataChannelAndOffer();
        }
    }

    async becomeInitiator() {
        if (this.isInitiator) return;
        if (this.dataChannel && this.dataChannel.readyState === 'open') return;

        this.isInitiator = true;
        console.log(`[WebRTC] Initiating connection to ${this.targetPeerId}...`);
        await this._createDataChannelAndOffer();
    }

    async _createDataChannelAndOffer() {
        try {
            if (!this.dataChannel) {
                this.dataChannel = this.pc.createDataChannel('fileTransfer', { ordered: true });
                this._setupDataChannel(this.dataChannel);
            }

            const offer = await this.pc.createOffer();
            await this.pc.setLocalDescription(offer);
            this.signaling.sendOffer(offer, this.targetPeerId);
            console.log(`[WebRTC] Offer sent to ${this.targetPeerId}`);
        } catch (e) {
            console.error('[WebRTC] Error creating offer:', e);
        }
    }

    _setupDataChannel(channel) {
        this.dataChannel = channel;
        this.dataChannel.binaryType = 'arraybuffer';

        this.dataChannel.onopen = () => {
            console.log('[DataChannel] ✅ OPEN - Ready to transfer files!');
        };

        this.dataChannel.onclose = () => {
            console.log('[DataChannel] Closed');
        };

        this.dataChannel.onerror = (error) => {
            console.error('[DataChannel] Error:', error);
        };

        console.log(`[DataChannel] Created, initial state: ${channel.readyState}`);

        this._receiveBuffer = [];
        this._receiveMeta = null;

        this.dataChannel.onmessage = (event) => {
            this._handleDataChannelMessage(event.data);
        };
    }

    _handleDataChannelMessage(data) {
        if (typeof data === 'string') {
            const meta = JSON.parse(data);
            if (meta.type === 'file-meta') {
                this._receiveMeta = meta;
                this._receiveBuffer = [];
                this._receivedBytes = 0;
                console.log(`[Receive] Starting: ${meta.name} (${this._formatSize(meta.size)})`);
            } else if (meta.type === 'file-end') {
                this._finalizeReceive();
            }
        } else {
            this._receiveBuffer.push(data);
            this._receivedBytes += data.byteLength;

            if (this._receiveMeta) {
                const progress = {
                    type: 'receive',
                    name: this._receiveMeta.name,
                    loaded: this._receivedBytes,
                    total: this._receiveMeta.size,
                    percent: (this._receivedBytes / this._receiveMeta.size * 100).toFixed(1)
                };

                if (this.onProgress) this.onProgress(progress);

                // Report to server for dashboard
                this.signaling.sendTransferProgress(progress);
            }
        }
    }

    _finalizeReceive() {
        const blob = new Blob(this._receiveBuffer, { type: this._receiveMeta.mimeType });
        console.log(`[Receive] Complete: ${this._receiveMeta.name}`);

        if (this.onFileReceived) {
            this.onFileReceived({
                name: this._receiveMeta.name,
                size: this._receiveMeta.size,
                mimeType: this._receiveMeta.mimeType,
                blob: blob
            });
        }

        this._receiveBuffer = [];
        this._receiveMeta = null;
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // FILE SENDING WITH BACKPRESSURE CONTROL
    // ═══════════════════════════════════════════════════════════════════════════

    async sendFile(file) {
        if (!this.dataChannel || this.dataChannel.readyState !== 'open') {
            throw new Error('DataChannel not open');
        }

        console.log(`[Send] Starting: ${file.name} (${this._formatSize(file.size)})`);
        this.isCancelled = false; // Ensure fresh state

        // Send metadata first
        this.dataChannel.send(JSON.stringify({
            type: 'file-meta',
            name: file.name,
            size: file.size,
            mimeType: file.type || 'application/octet-stream'
        }));

        // Dynamic Buffer Optimization (Formula-based)
        // Balances memory usage vs throughput.
        // Rule: Use 2% of file size as buffer, clamped between 1MB and 16MB.
        const MIN_BUFFER = 1 * 1024 * 1024;   // 1MB
        const MAX_BUFFER = 16 * 1024 * 1024;  // 16MB
        const RATIO = 0.02;                   // 2%

        let bufferLimit = Math.floor(file.size * RATIO);
        if (bufferLimit < MIN_BUFFER) bufferLimit = MIN_BUFFER;
        if (bufferLimit > MAX_BUFFER) bufferLimit = MAX_BUFFER;

        console.log(`[Send] Optimization: Buffer Limit = ${this._formatSize(bufferLimit)} (for ${this._formatSize(file.size)})`);

        let offset = 0;
        const reader = file.stream().getReader();

        while (true) {
            await this._waitForBufferDrain(bufferLimit);

            const { done, value } = await reader.read();
            if (done || this.isCancelled) break;

            for (let i = 0; i < value.length; i += CONFIG.CHUNK_SIZE) {
                if (this.isCancelled) break;
                await this._waitForBufferDrain(bufferLimit);

                const chunk = value.slice(i, i + CONFIG.CHUNK_SIZE);
                this.dataChannel.send(chunk);
                offset += chunk.length;

                const progress = {
                    type: 'send',
                    name: file.name,
                    loaded: offset,
                    total: file.size,
                    percent: (offset / file.size * 100).toFixed(1)
                };

                if (this.onProgress) this.onProgress(progress);

                // Report to server for dashboard
                this.signaling.sendTransferProgress(progress);
            }
        }

        // Send end marker
        if (!this.isCancelled) {
            this.dataChannel.send(JSON.stringify({ type: 'file-end' }));
            console.log(`[Send] Complete: ${file.name}`);
        } else {
            console.log(`[Send] Cancelled: ${file.name}`);
        }
        this.isCancelled = false; // Reset for next transfer
    }

    cancelTransfer() {
        if (this.isCancelled) return;
        this.isCancelled = true;
        console.log('[Transfer] Cancelling...');

        // Notify peer
        if (this.dataChannel && this.dataChannel.readyState === 'open') {
            try {
                this.dataChannel.send(JSON.stringify({ type: 'file-cancel' }));
            } catch (e) {
                console.warn('[Transfer] Failed to send cancel signal', e);
            }
        }

        // Notify UI locally
        if (this.onProgress) {
            this.onProgress({ type: 'error', name: 'Transfer cancelled' });
        }
    }

    _handleDataChannelMessage(data) {
        if (typeof data === 'string') {
            const meta = JSON.parse(data);
            if (meta.type === 'file-meta') {
                this._receiveMeta = meta;
                this._receiveBuffer = [];
                this._receivedBytes = 0;
                this.isCancelled = false;
                console.log(`[Receive] Starting: ${meta.name} (${this._formatSize(meta.size)})`);
            } else if (meta.type === 'file-end') {
                this._finalizeReceive();
            } else if (meta.type === 'file-cancel') {
                console.log('[Receive] Transfer cancelled by peer');
                this._receiveBuffer = [];
                this._receiveMeta = null;
                this.isCancelled = true; // Stop any active transfer loop
                if (this.onProgress) {
                    this.onProgress({ type: 'error', name: 'Transfer cancelled by peer' });
                }
            }
        } else {
            if (this.isCancelled) return; // Ignore incoming chunks if cancelled

            this._receiveBuffer.push(data);
            this._receivedBytes += data.byteLength;

            if (this._receiveMeta) {
                const progress = {
                    type: 'receive',
                    name: this._receiveMeta.name,
                    loaded: this._receivedBytes,
                    total: this._receiveMeta.size,
                    percent: (this._receivedBytes / this._receiveMeta.size * 100).toFixed(1)
                };

                if (this.onProgress) this.onProgress(progress);

                // Report to server for dashboard
                this.signaling.sendTransferProgress(progress);
            }
        }
    }

    _waitForBufferDrain(limit = CONFIG.BUFFER_HIGH_THRESHOLD) {
        return new Promise((resolve) => {
            const check = () => {
                if (!this.dataChannel || this.dataChannel.readyState !== 'open') {
                    resolve();
                    return;
                }

                if (this.dataChannel.bufferedAmount < limit) {
                    resolve();
                } else {
                    setTimeout(check, 5); // Faster polling for smoother throughput
                }
            };
            check();
        });
    }

    _waitForBufferDrainEvent() {
        return new Promise((resolve) => {
            if (this.dataChannel.bufferedAmount < CONFIG.BUFFER_LOW_THRESHOLD) {
                resolve();
                return;
            }

            this.dataChannel.bufferedAmountLowThreshold = CONFIG.BUFFER_LOW_THRESHOLD;

            const onBufferLow = () => {
                this.dataChannel.removeEventListener('bufferedamountlow', onBufferLow);
                resolve();
            };

            this.dataChannel.addEventListener('bufferedamountlow', onBufferLow);
        });
    }

    _formatSize(bytes) {
        const units = ['B', 'KB', 'MB', 'GB', 'TB'];
        let i = 0;
        while (bytes >= 1024 && i < units.length - 1) {
            bytes /= 1024;
            i++;
        }
        return `${bytes.toFixed(1)} ${units[i]}`;
    }

    close() {
        if (this.dataChannel) {
            this.dataChannel.close();
            this.dataChannel = null;
        }
        if (this.pc) {
            this.pc.close();
            this.pc = null;
        }
    }
}

// Export for module usage
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { SignalingClient, P2PConnection, RoomApiClient, CONFIG };
}
