/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * P2P FILE TRANSFER - WebRTC Signaling Client with Backpressure Control
 * ═══════════════════════════════════════════════════════════════════════════════
 *
 * Features:
 * - WebRTC DataChannel for peer-to-peer file transfer
 * - Backpressure control using bufferedAmount (prevents browser crash on 5GB+ files)
 * - Chunked file transfer with progress tracking
 * - Automatic reconnection with exponential backoff
 *
 * ═══════════════════════════════════════════════════════════════════════════════
 */

// ─────────────────────────────────────────────────────────────────────────────────
// CONFIGURACIÓN
// ─────────────────────────────────────────────────────────────────────────────────
//
// Esta configuración se puede sobrescribir de dos formas:
// 1. Editando este archivo directamente
// 2. Definiendo window.P2P_CONFIG antes de cargar este script
//
// Ejemplo de sobrescritura:
//   <script>
//     window.P2P_CONFIG = { SIGNALING_URL: 'ws://mi-servidor.com/ws/signaling' };
//   </script>
//   <script src="signaling.js"></script>
// ─────────────────────────────────────────────────────────────────────────────────

const DEFAULT_CONFIG = {
    // ─────────────────────────────────────────────────────────────────────────
    // URL del servidor de señalización WebSocket
    // ─────────────────────────────────────────────────────────────────────────
    // En desarrollo: ws://localhost:5100/ws/signaling
    // En producción: ws://192.168.1.24:5100/ws/signaling
    //
    // NOTA: Usamos detección automática del host actual.
    // Si accedes a http://192.168.1.24:5080, construirá ws://192.168.1.24:5100
    SIGNALING_URL: `ws://${window.location.hostname}:5100/ws/signaling`,

    // ─────────────────────────────────────────────────────────────────────────
    // Servidores ICE (STUN/TURN) para NAT Traversal
    // ─────────────────────────────────────────────────────────────────────────
    // STUN: Descubre la IP pública del peer (gratuito, Google ofrece servidores públicos)
    // TURN: Relay de tráfico cuando no es posible conexión directa (necesita servidor propio)
    //
    // En tu red local (192.168.1.x), probablemente no necesites TURN.
    // Para conexiones a través de Internet, TURN es importante.
    ICE_SERVERS: [
        // Servidores STUN públicos de Google (gratuitos)
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },

        // Tu servidor Coturn local (192.168.1.24:5478)
        {
            urls: 'turn:192.168.1.24:5478',
            username: 'p2puser',
            credential: 'p2ppassword'
        }
    ],

    // ─────────────────────────────────────────────────────────────────────────
    // Umbrales de Backpressure (CRÍTICO para archivos grandes)
    // ─────────────────────────────────────────────────────────────────────────
    // ¿Qué es backpressure?
    // Cuando enviamos datos más rápido de lo que la red puede transmitir,
    // los datos se acumulan en un buffer. Si el buffer crece demasiado,
    // el navegador puede quedarse sin memoria y crashear.
    //
    // Solución: Monitorizamos bufferedAmount y pausamos cuando hay mucho buffer.
    //
    // BUFFER_HIGH_THRESHOLD: Pausar envío cuando el buffer supera este valor
    // BUFFER_LOW_THRESHOLD: Reanudar envío cuando el buffer baja de este valor
    BUFFER_HIGH_THRESHOLD: 1024 * 1024,      // 1MB
    BUFFER_LOW_THRESHOLD: 256 * 1024,        // 256KB

    // ─────────────────────────────────────────────────────────────────────────
    // Tamaño de chunk para transferencia de archivos
    // ─────────────────────────────────────────────────────────────────────────
    // Los archivos se envían en trozos (chunks) de este tamaño.
    // 64KB es un buen balance entre rendimiento y uso de memoria.
    CHUNK_SIZE: 64 * 1024,                   // 64KB

    // ─────────────────────────────────────────────────────────────────────────
    // Configuración de reconexión automática
    // ─────────────────────────────────────────────────────────────────────────
    // Si la conexión WebSocket se pierde, intentamos reconectar automáticamente.
    // Usamos "exponential backoff": cada intento espera más tiempo.
    // Ejemplo: 1s, 2s, 4s, 8s, 16s, 30s, 30s, 30s...
    RECONNECT_INITIAL_DELAY: 1000,           // 1 segundo
    RECONNECT_MAX_DELAY: 30000,              // 30 segundos máximo
    RECONNECT_MULTIPLIER: 2,                 // Multiplicador (2 = duplicar cada vez)
};

// Merge con configuración personalizada (si existe)
const CONFIG = { ...DEFAULT_CONFIG, ...(window.P2P_CONFIG || {}) };

// ─────────────────────────────────────────────────────────────────────────────────
// SIGNALING CLIENT
// ─────────────────────────────────────────────────────────────────────────────────

class SignalingClient {
    constructor(roomId) {
        this.roomId = roomId;
        this.ws = null;
        this.reconnectDelay = CONFIG.RECONNECT_INITIAL_DELAY;
        this.handlers = new Map();
        this.shouldReconnect = true;  // Control de reconexión
    }

    connect() {
        return new Promise((resolve, reject) => {
            this.shouldReconnect = true;
            this.ws = new WebSocket(CONFIG.SIGNALING_URL);

            this.ws.onopen = () => {
                console.log('[Signaling] Connected');
                this.reconnectDelay = CONFIG.RECONNECT_INITIAL_DELAY;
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
                if (this.shouldReconnect) {
                    this._scheduleReconnect();
                }
            };

            this.ws.onerror = (error) => {
                console.error('[Signaling] Error:', error);
                reject(error);
            };
        });
    }

    join() {
        this.send({ type: 'JOIN', roomId: this.roomId });
    }

    sendOffer(sdp) {
        this.send({ type: 'OFFER', roomId: this.roomId, payload: { sdp } });
    }

    sendAnswer(sdp) {
        this.send({ type: 'ANSWER', roomId: this.roomId, payload: { sdp } });
    }

    sendCandidate(candidate) {
        this.send({ type: 'CANDIDATE', roomId: this.roomId, payload: { candidate } });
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
        // Si recibimos un error de "Sala llena", paramos la reconexión
        if (message.type === 'ERROR' && message.message?.includes('llena')) {
            console.log('[Signaling] Room full - stopping reconnection');
            this.shouldReconnect = false;
        }

        const handler = this.handlers.get(message.type);
        if (handler) {
            handler(message);
        } else {
            console.log('[Signaling] Unhandled message:', message.type);
        }
    }

    _scheduleReconnect() {
        setTimeout(() => {
            console.log(`[Signaling] Reconnecting in ${this.reconnectDelay}ms...`);
            this.reconnectDelay = Math.min(
                this.reconnectDelay * CONFIG.RECONNECT_MULTIPLIER,
                CONFIG.RECONNECT_MAX_DELAY
            );
            this.connect().catch(() => {});
        }, this.reconnectDelay);
    }

    close() {
        this.shouldReconnect = false;  // Evitar reconexión al cerrar manualmente
        if (this.ws) {
            this.ws.close();
            this.ws = null;
        }
    }
}

// ─────────────────────────────────────────────────────────────────────────────────
// WEBRTC PEER CONNECTION
// ─────────────────────────────────────────────────────────────────────────────────

class P2PConnection {
    constructor(signaling, isInitiator = false) {
        this.signaling = signaling;
        this.isInitiator = isInitiator;
        this.pc = null;
        this.dataChannel = null;
        this.onFileReceived = null;
        this.onProgress = null;

        this._setupSignalingHandlers();
    }

    async initialize() {
        this.pc = new RTCPeerConnection({ iceServers: CONFIG.ICE_SERVERS });

        // ICE Candidate handling
        this.pc.onicecandidate = (event) => {
            if (event.candidate) {
                this.signaling.sendCandidate(event.candidate);
            }
        };

        // Connection state logging
        this.pc.onconnectionstatechange = () => {
            console.log('[WebRTC] Connection state:', this.pc.connectionState);
        };

        // DataChannel handling (for receiver)
        this.pc.ondatachannel = (event) => {
            console.log('[WebRTC] DataChannel received');
            this._setupDataChannel(event.channel);
        };

        // If initiator, create DataChannel and send offer
        if (this.isInitiator) {
            this.dataChannel = this.pc.createDataChannel('fileTransfer', {
                ordered: true,  // Guaranteed order for file integrity
            });
            this._setupDataChannel(this.dataChannel);

            const offer = await this.pc.createOffer();
            await this.pc.setLocalDescription(offer);
            this.signaling.sendOffer(offer);
        }
    }

    _setupSignalingHandlers() {
        this.signaling.on('OFFER', async (msg) => {
            if (!this.pc) await this.initialize();
            await this.pc.setRemoteDescription(new RTCSessionDescription(msg.payload.sdp));
            const answer = await this.pc.createAnswer();
            await this.pc.setLocalDescription(answer);
            this.signaling.sendAnswer(answer);
        });

        this.signaling.on('ANSWER', async (msg) => {
            await this.pc.setRemoteDescription(new RTCSessionDescription(msg.payload.sdp));
        });

        this.signaling.on('CANDIDATE', async (msg) => {
            try {
                await this.pc.addIceCandidate(new RTCIceCandidate(msg.payload.candidate));
            } catch (e) {
                console.error('[WebRTC] Error adding ICE candidate:', e);
            }
        });

        // NOTA: PEER_JOINED, PEER_LEFT y ERROR se manejan en index.html
        // No los registramos aquí para no sobrescribir esos handlers
    }

    _setupDataChannel(channel) {
        this.dataChannel = channel;
        this.dataChannel.binaryType = 'arraybuffer';

        this.dataChannel.onopen = () => {
            console.log('[DataChannel] Open');
        };

        this.dataChannel.onclose = () => {
            console.log('[DataChannel] Closed');
        };

        this.dataChannel.onerror = (error) => {
            console.error('[DataChannel] Error:', error);
        };

        // File receiving logic
        this._receiveBuffer = [];
        this._receiveMeta = null;

        this.dataChannel.onmessage = (event) => {
            this._handleDataChannelMessage(event.data);
        };
    }

    _handleDataChannelMessage(data) {
        if (typeof data === 'string') {
            // Metadata message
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
            // Binary chunk
            this._receiveBuffer.push(data);
            this._receivedBytes += data.byteLength;

            if (this.onProgress && this._receiveMeta) {
                this.onProgress({
                    type: 'receive',
                    name: this._receiveMeta.name,
                    loaded: this._receivedBytes,
                    total: this._receiveMeta.size,
                    percent: (this._receivedBytes / this._receiveMeta.size * 100).toFixed(1)
                });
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

        // Cleanup
        this._receiveBuffer = [];
        this._receiveMeta = null;
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // FILE SENDING WITH BACKPRESSURE CONTROL
    // ═══════════════════════════════════════════════════════════════════════════

    /**
     * Send a file with backpressure control.
     *
     * CRITICAL: Uses bufferedAmount to prevent browser crash on large files.
     * When the buffer exceeds BUFFER_HIGH_THRESHOLD, we pause sending.
     * When it drops below BUFFER_LOW_THRESHOLD, we resume.
     *
     * This allows sending 5GB+ files without crashing the browser.
     */
    async sendFile(file) {
        if (!this.dataChannel || this.dataChannel.readyState !== 'open') {
            throw new Error('DataChannel not open');
        }

        console.log(`[Send] Starting: ${file.name} (${this._formatSize(file.size)})`);

        // Send metadata first
        this.dataChannel.send(JSON.stringify({
            type: 'file-meta',
            name: file.name,
            size: file.size,
            mimeType: file.type || 'application/octet-stream'
        }));

        // Read and send file in chunks with backpressure control
        let offset = 0;
        const reader = file.stream().getReader();

        while (true) {
            // ─────────────────────────────────────────────────────────────────
            // BACKPRESSURE CHECK: Wait if buffer is full
            // ─────────────────────────────────────────────────────────────────
            await this._waitForBufferDrain();

            const { done, value } = await reader.read();
            if (done) break;

            // Send chunk (may need to split if larger than CHUNK_SIZE)
            for (let i = 0; i < value.length; i += CONFIG.CHUNK_SIZE) {
                await this._waitForBufferDrain();

                const chunk = value.slice(i, i + CONFIG.CHUNK_SIZE);
                this.dataChannel.send(chunk);
                offset += chunk.length;

                // Progress callback
                if (this.onProgress) {
                    this.onProgress({
                        type: 'send',
                        name: file.name,
                        loaded: offset,
                        total: file.size,
                        percent: (offset / file.size * 100).toFixed(1)
                    });
                }
            }
        }

        // Send end marker
        this.dataChannel.send(JSON.stringify({ type: 'file-end' }));
        console.log(`[Send] Complete: ${file.name}`);
    }

    /**
     * BACKPRESSURE IMPLEMENTATION
     *
     * Waits until the DataChannel buffer has enough space.
     * This is the key to preventing browser crashes on large files.
     */
    _waitForBufferDrain() {
        return new Promise((resolve) => {
            const check = () => {
                if (!this.dataChannel || this.dataChannel.readyState !== 'open') {
                    resolve(); // Channel closed, stop waiting
                    return;
                }

                if (this.dataChannel.bufferedAmount < CONFIG.BUFFER_HIGH_THRESHOLD) {
                    resolve();
                } else {
                    // Buffer is full, wait and check again
                    // Using bufferedamountlow event is more efficient but not always reliable
                    setTimeout(check, 10);
                }
            };
            check();
        });
    }

    /**
     * Alternative: Using bufferedamountlow event (more efficient)
     */
    _waitForBufferDrainEvent() {
        return new Promise((resolve) => {
            if (this.dataChannel.bufferedAmount < CONFIG.BUFFER_LOW_THRESHOLD) {
                resolve();
                return;
            }

            // Set threshold and wait for event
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
        }
        if (this.pc) {
            this.pc.close();
        }
        this.signaling.close();
    }
}

// ─────────────────────────────────────────────────────────────────────────────────
// USAGE EXAMPLE
// ─────────────────────────────────────────────────────────────────────────────────

/*
// Initialize connection
const roomId = 'my-room-123';
const signaling = new SignalingClient(roomId);

await signaling.connect();

const p2p = new P2PConnection(signaling, false);
await p2p.initialize();

// Set up callbacks
p2p.onProgress = (progress) => {
    console.log(`${progress.type}: ${progress.name} - ${progress.percent}%`);
    // Update UI progress bar here
};

p2p.onFileReceived = (file) => {
    console.log('File received:', file.name);
    // Create download link
    const url = URL.createObjectURL(file.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    a.click();
};

// Send a file (from file input)
const fileInput = document.getElementById('fileInput');
fileInput.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (file) {
        await p2p.sendFile(file);
    }
});
*/

// Export for module usage
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { SignalingClient, P2PConnection, CONFIG };
}

