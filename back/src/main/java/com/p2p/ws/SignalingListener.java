package com.p2p.ws;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.p2p.model.*;
import com.p2p.room.RoomManager;

import io.helidon.websocket.WsListener;
import io.helidon.websocket.WsSession;

import java.lang.System.Logger;
import java.lang.System.Logger.Level;
import java.util.Set;

/**
 * WebSocket listener para el protocolo de señalización WebRTC.
 *
 * Responsabilidades:
 * - Validar y enrutar mensajes entrantes
 * - Reenviar OFFER/ANSWER/CANDIDATE sin deserializar el payload (privacy + low
 * latency)
 * - Gestionar progreso de transferencias
 *
 * Este listener es STATELESS: delega todo el estado a RoomManager.
 * Cada conexión se ejecuta en su propio Virtual Thread (Helidon).
 */
public final class SignalingListener implements WsListener {

    private static final Logger LOG = System.getLogger(SignalingListener.class.getName());

    private final ObjectMapper json;

    public SignalingListener(ObjectMapper json) {
        this.json = json;
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // WEBSOCKET LIFECYCLE
    // ═══════════════════════════════════════════════════════════════════════════

    @Override
    public void onOpen(WsSession session) {
        String sessionId = RoomManager.registerSession(session);
        LOG.log(Level.INFO, "🔌 Nueva conexión WebSocket: {0}", sessionId);
    }

    @Override
    public void onMessage(WsSession session, String text, boolean last) {
        SignalingEnvelope envelope;
        try {
            envelope = json.readValue(text, SignalingEnvelope.class);
        } catch (JsonProcessingException e) {
            LOG.log(Level.WARNING, "❌ JSON inválido de {0}: {1}",
                    RoomManager.getSessionId(session), e.getMessage());
            sendError(session, null, "Formato JSON inválido");
            return;
        }

        if (envelope.type() == null) {
            sendError(session, envelope.roomId(), "Falta el campo 'type'");
            return;
        }

        switch (envelope.type()) {
            case JOIN -> handleJoin(session, envelope);
            case OFFER, ANSWER, CANDIDATE -> handleForward(session, envelope, text);
            case LEAVE -> handleLeave(session);
            case TRANSFER_PROGRESS -> handleTransferProgress(session, envelope);
            default -> sendError(session, envelope.roomId(),
                    "Tipo de mensaje desconocido: " + envelope.type());
        }
    }

    @Override
    public void onClose(WsSession session, int status, String reason) {
        performCleanupAndNotify(session, "conexión cerrada (" + status + ")");
    }

    @Override
    public void onError(WsSession session, Throwable t) {
        LOG.log(Level.WARNING, "⚠️ Error en WebSocket {0}: {1}",
                RoomManager.getSessionId(session), t.getMessage());
        performCleanupAndNotify(session, "error: " + t.getMessage());
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // MESSAGE HANDLERS
    // ═══════════════════════════════════════════════════════════════════════════

    private void handleJoin(WsSession session, SignalingEnvelope envelope) {
        String roomId = envelope.roomId();

        if (roomId == null || roomId.isBlank()) {
            sendError(session, null, "Falta 'roomId' para JOIN");
            return;
        }

        if (RoomManager.getSessionRoom(session) != null) {
            sendError(session, roomId, "Ya estás en la sala: " + RoomManager.getSessionRoom(session));
            return;
        }

        // Token validation (API-driven auth)
        if (!RoomManager.consumeToken(roomId, envelope.token())) {
            sendErrorAndClose(session, roomId, "Invalid token. Join via API first.");
            return;
        }

        // Get room (must exist via API)
        Set<WsSession> room = RoomManager.getRoom(roomId);
        if (room == null) {
            sendErrorAndClose(session, roomId, "Room not found. Create it first.");
            return;
        }

        boolean isCreator = room.isEmpty();

        // Add session to room
        if (!RoomManager.addSessionToRoom(session, roomId)) {
            int max = RoomManager.getMaxPeers(roomId);
            sendErrorAndClose(session, roomId, "Room full (max " + max + " peers)");
            return;
        }

        int maxPeers = RoomManager.getMaxPeers(roomId);
        String sessionId = RoomManager.getSessionId(session);

        LOG.log(Level.INFO, "✅ Peer {0} se unió a sala {1} (total: {2} peers)",
                sessionId, roomId, room.size());

        // Send ROOM_INFO to the joining peer
        try {
            String roomInfo = json.writeValueAsString(
                    RoomInfoMessage.create(roomId, sessionId, maxPeers, room.size(), isCreator));
            session.send(roomInfo, true);
        } catch (Exception e) {
            LOG.log(Level.WARNING, "⚠️ Error enviando ROOM_INFO: {0}", e.getMessage());
        }

        // Notify new peer about existing peers
        for (WsSession existingPeer : room) {
            if (existingPeer != session) {
                String existingPeerId = RoomManager.getSessionId(existingPeer);
                try {
                    String msg = json.writeValueAsString(
                            ServerMessage.peerJoined(roomId, existingPeerId, room.size()));
                    session.send(msg, true);
                } catch (Exception e) {
                    LOG.log(Level.WARNING, "⚠️ Error notificando peer existente: {0}", e.getMessage());
                }
            }
        }

        // Notify existing peers about new peer
        notifyPeers(room, session, ServerMessage.peerJoined(roomId, sessionId, room.size()));
    }

    /**
     * Reenvía OFFER/ANSWER/CANDIDATE SIN deserializar el payload.
     * Esto es clave para privacidad y baja latencia: el servidor no inspecciona el
     * SDP/ICE.
     */
    private void handleForward(WsSession session, SignalingEnvelope envelope, String originalMessage) {
        String roomId = envelope.roomId();

        if (roomId == null || roomId.isBlank()) {
            sendError(session, null, "Falta 'roomId' para " + envelope.type());
            return;
        }

        String senderRoom = RoomManager.getSessionRoom(session);
        if (!roomId.equals(senderRoom)) {
            sendError(session, roomId, "No eres miembro de la sala: " + roomId);
            return;
        }

        Set<WsSession> room = RoomManager.getRoom(roomId);
        if (room == null || room.isEmpty()) {
            sendError(session, roomId, "Sala no encontrada o vacía");
            return;
        }

        // Inject peerId (Sender ID) logic
        String senderId = RoomManager.getSessionId(session);
        String forwardedMessage = originalMessage;

        try {
            // Parse to Map to inject peerId
            @SuppressWarnings("unchecked")
            java.util.Map<String, Object> msgMap = json.readValue(originalMessage, java.util.Map.class);
            msgMap.put("peerId", senderId);
            forwardedMessage = json.writeValueAsString(msgMap);
        } catch (Exception e) {
            LOG.log(Level.WARNING, "⚠️ Error inyectando peerId: {0}", e.getMessage());
            // Fallback to original if parsing fails (unlikely)
        }

        int forwarded = 0;
        for (WsSession peer : room) {
            if (peer != session) {
                try {
                    peer.send(forwardedMessage, true);
                    forwarded++;
                } catch (Exception e) {
                    LOG.log(Level.WARNING, "⚠️ Error al reenviar a peer: {0}", e.getMessage());
                }
            }
        }

        LOG.log(Level.DEBUG, "📨 {0} reenviado a {1} peer(s) en sala {2} (from {3})",
                envelope.type(), forwarded, roomId, senderId);
    }

    private void handleLeave(WsSession session) {
        performCleanupAndNotify(session, "solicitud explícita");
    }

    private void handleTransferProgress(WsSession session, SignalingEnvelope envelope) {
        String roomId = RoomManager.getSessionRoom(session);
        if (roomId == null)
            return;

        String sessionId = RoomManager.getSessionId(session);

        try {
            if (envelope.payload() != null) {
                String payloadJson = json.writeValueAsString(envelope.payload());
                TransferProgressData progress = json.readValue(payloadJson, TransferProgressData.class);

                TransferProgressData enriched = new TransferProgressData(
                        progress.fileName(), progress.fileSize(), progress.bytesTransferred(),
                        progress.percent(), progress.direction(), sessionId);

                RoomManager.updateTransferProgress(roomId, sessionId, enriched, json);
            }
        } catch (Exception e) {
            LOG.log(Level.DEBUG, "Error processing transfer progress: {0}", e.getMessage());
        }
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // UTILITIES
    // ═══════════════════════════════════════════════════════════════════════════

    private void notifyPeers(Set<WsSession> room, WsSession exclude, ServerMessage message) {
        String msgJson;
        try {
            msgJson = json.writeValueAsString(message);
        } catch (JsonProcessingException e) {
            LOG.log(Level.WARNING, "⚠️ Error serializando notificación: {0}", e.getMessage());
            return;
        }

        for (WsSession peer : room) {
            if (peer != exclude) {
                try {
                    peer.send(msgJson, true);
                } catch (Exception e) {
                    LOG.log(Level.WARNING, "⚠️ Error notificando a peer: {0}", e.getMessage());
                }
            }
        }
    }

    private void sendError(WsSession session, String roomId, String message) {
        try {
            String msgJson = json.writeValueAsString(ServerMessage.error(roomId, message));
            session.send(msgJson, true);
            LOG.log(Level.DEBUG, "❌ Error enviado a {0}: {1}",
                    RoomManager.getSessionId(session), message);
        } catch (Exception e) {
            LOG.log(Level.WARNING, "⚠️ Error enviando error: {0}", e.getMessage());
        }
    }

    /**
     * Sends an error and then forcefully closes the WebSocket.
     * Used for auth failures (invalid token, room not found, room full).
     */

    private void sendErrorAndClose(WsSession session, String roomId, String message) {
        sendError(session, roomId, message);
        try {
            session.close(4001, message);
        } catch (Exception e) {
            LOG.log(Level.WARNING, "⚠️ Error cerrando sesión: {0}", e.getMessage());
        }
    }

    private void performCleanupAndNotify(WsSession session, String reason) {
        String sessionId = RoomManager.getSessionId(session);
        // Clean up and get the room ID *before* it's gone from the session map check
        // Actually RoomManager.cleanupSession returns the roomId
        String roomId = RoomManager.cleanupSession(session);

        if (roomId != null) {
            LOG.log(Level.INFO, "👋 Peer {0} salió de sala {1} por {2}", sessionId, roomId, reason);

            Set<WsSession> room = RoomManager.getRoom(roomId);
            if (room != null && !room.isEmpty()) {
                // Notify remaining peers
                notifyPeers(room, null, ServerMessage.peerLeft(roomId, sessionId, room.size()));
            }
        }
    }
}
