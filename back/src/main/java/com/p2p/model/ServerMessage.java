package com.p2p.model;

import com.fasterxml.jackson.annotation.JsonProperty;

/**
 * Mensajes que el servidor envía a los clientes (notificaciones y errores).
 */
public record ServerMessage(
        @JsonProperty("type") MessageType type,
        @JsonProperty("roomId") String roomId,
        @JsonProperty("message") String message,
        @JsonProperty("peerId") String peerId) {
    public static ServerMessage error(String roomId, String message) {
        return new ServerMessage(MessageType.ERROR, roomId, message, null);
    }

    public static ServerMessage peerJoined(String roomId, String peerId) {
        return new ServerMessage(MessageType.PEER_JOINED, roomId, "Peer joined", peerId);
    }

    public static ServerMessage peerLeft(String roomId, String peerId) {
        return new ServerMessage(MessageType.PEER_LEFT, roomId, "Peer left", peerId);
    }
}
